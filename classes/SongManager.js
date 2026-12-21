// Buffer polyfill for binary chunk decoding in metadata extraction.
import { Buffer } from 'buffer';
// Legacy FileSystem API (provides StorageAccessFramework and SAF-compatible readAsStringAsync).
import * as LegacyFileSystem from 'expo-file-system/legacy';
// ID3 tag parser for extracting metadata from MP3/WAV files.
import jsmediatags from 'jsmediatags/dist/jsmediatags.min.js';
// Song class for creating song instances.
import Song from './Song';
// Persistent storage for remembering the last selected folder.
import AsyncStorage from '@react-native-async-storage/async-storage';

if (typeof globalThis.Buffer !== 'function') {
  globalThis.Buffer = Buffer;
}

// Storage key for persisting the last selected folder URI.
const LAST_FOLDER_KEY = 'last_music_folder';

// Start with a smaller prefix, then extend to the declared ID3v2 tag size.
const START_CHUNK = 16 * 1024;
const ID3_HEADER_BYTES = 10;
// Upper bound for ID3v2 header reads (prevents OOM on oversized/corrupt tags).
const MAX_ID3V2_BYTES = 2 * 1024 * 1024;
// ID3v1 tags are always stored in the final 128 bytes of an audio file.
const ID3V1_BYTES = 128;
// Number of songs persisted per SQLite transaction batch.
const DB_BATCH_SIZE = 50;
const DEFAULT_SCAN_CONCURRENCY = 4;
const MAX_SCAN_CONCURRENCY = 8;
const DEFAULT_ARTWORK_CONCURRENCY = 1;
const FILE_OPERATION_TIMEOUT_MS = 20000;
const BASIC_TAGS = ['title', 'artist', 'album'];
const ARTWORK_TAGS = ['picture'];
const SCAN_FINGERPRINTS_KEY = 'music_scan_fingerprints';
// Storage Access Framework and FileSystem APIs from expo-file-system/legacy.
const SAF = LegacyFileSystem.StorageAccessFramework;
const FS = LegacyFileSystem;

function now() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function boundedConcurrency(value, fallback, max = MAX_SCAN_CONCURRENCY) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.max(1, Math.min(max, Math.floor(parsed)))
    : fallback;
}

function boundedTimeout(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.max(1000, Math.min(120000, Math.floor(parsed)))
    : fallback;
}

function withTimeout(promise, timeoutMs, operation) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${operation} timed out`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function isUsefulMetadata(value, placeholders = []) {
  return typeof value === 'string' &&
    value.trim().length > 0 &&
    !placeholders.includes(value.trim().toLowerCase());
}

function hasReusableTitle(title, uri) {
  const normalizedTitle = String(title || '').trim().toLowerCase();
  const filenameTitle = decodeFilename(uri).trim().toLowerCase();
  return isUsefulMetadata(title, ['unknown title', 'unkwown title', 'loading...']) &&
    normalizedTitle !== filenameTitle;
}

function hasReusableMetadata(record) {
  return !!record &&
    hasReusableTitle(record.title, record.uri || record.id) &&
    isUsefulMetadata(record.artist, ['unknown artist', 'loading...']) &&
    isUsefulMetadata(record.album, ['unknown album', 'loading...']);
}

function createFingerprint(info) {
  const size = Number.isFinite(info?.size) && info.size > 0 ? info.size : null;
  const modificationTime =
    Number.isFinite(info?.modificationTime) && info.modificationTime > 0
      ? info.modificationTime
      : null;
  return size !== null || modificationTime !== null
    ? { size, modificationTime }
    : null;
}

function compareFingerprints(previous, current) {
  if (!previous || !current) return null;

  if (
    Number.isFinite(previous.size) &&
    Number.isFinite(current.size) &&
    previous.size !== current.size
  ) {
    return false;
  }
  if (
    Number.isFinite(previous.modificationTime) &&
    Number.isFinite(current.modificationTime) &&
    previous.modificationTime !== current.modificationTime
  ) {
    return false;
  }

  return (
    (Number.isFinite(previous.size) && Number.isFinite(current.size)) ||
    (Number.isFinite(previous.modificationTime) && Number.isFinite(current.modificationTime))
  ) ? true : null;
}

function hashString(value) {
  let hash = 0x811c9dc5;
  const input = String(value || '');
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

function getCacheDirectory() {
  if (!FS?.cacheDirectory) return null;
  return FS.cacheDirectory.endsWith('/') ? FS.cacheDirectory : `${FS.cacheDirectory}/`;
}

async function writeBase64ArtworkToCache(
  cacheKey,
  base64,
  formatOrMime,
  overwrite = false,
  timeoutMs = FILE_OPERATION_TIMEOUT_MS
) {
  try {
    if (!base64) return null;
    const cacheDir = getCacheDirectory();
    if (!cacheDir) return null;

    const ext = String(formatOrMime || '').toLowerCase().includes('png') ? 'png' : 'jpg';
    const filePath = `${cacheDir}cover_${hashString(cacheKey || 'artwork')}.${ext}`;

    if (!overwrite) {
      const info = await withTimeout(
        FS.getInfoAsync(filePath),
        timeoutMs,
        'Artwork cache lookup'
      );
      if (info?.exists) return filePath;
    }
    await withTimeout(
      FS.writeAsStringAsync(filePath, base64, {
        encoding: FS.EncodingType.Base64,
      }),
      timeoutMs,
      'Artwork cache write'
    );
    return filePath;
  } catch (e) {
    console.warn('writeBase64ArtworkToCache failed:', e);
    return null;
  }
}

async function cacheArtworkFromPicture(cacheKey, picture, overwrite, timeoutMs, metrics) {
  if (!picture?.data) return null;
  const conversionStartedAt = now();
  const base64 = Buffer.from(picture.data).toString('base64');
  if (metrics) metrics.metadataConversionMs += now() - conversionStartedAt;
  return writeBase64ArtworkToCache(
    cacheKey,
    base64,
    picture.format,
    overwrite,
    timeoutMs
  );
}

async function cacheArtworkFromDataUri(cacheKey, coverUri) {
  if (!coverUri || typeof coverUri !== 'string' || !coverUri.startsWith('data:image/')) {
    return coverUri || null;
  }
  const semiIdx = coverUri.indexOf(';');
  const commaIdx = coverUri.indexOf(',');
  if (commaIdx < 0) return null;
  const mime = semiIdx > 5 ? coverUri.substring(5, semiIdx) : 'image/jpeg';
  const base64 = coverUri.slice(commaIdx + 1);
  if (!base64) return null;
  return (await writeBase64ArtworkToCache(cacheKey, base64, mime)) || coverUri;
}

function getId3v2TotalSize(buf) {
  if (!buf || buf.length < ID3_HEADER_BYTES) return 0;
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return 0;
  const syncSafe =
    ((buf[6] & 0x7f) << 21) |
    ((buf[7] & 0x7f) << 14) |
    ((buf[8] & 0x7f) << 7) |
    (buf[9] & 0x7f);
  const footerSize = (buf[5] & 0x10) ? 10 : 0;
  return ID3_HEADER_BYTES + syncSafe + footerSize;
}

function hasId3v2PictureFrame(buffer) {
  const totalSize = getId3v2TotalSize(buffer);
  if (!totalSize || buffer.length < ID3_HEADER_BYTES) return false;

  const version = buffer[3];
  if (version < 2 || version > 4) return false;
  const end = Math.min(buffer.length, totalSize);
  const idLength = version === 2 ? 3 : 4;
  const headerLength = version === 2 ? 6 : 10;
  let offset = ID3_HEADER_BYTES;

  if (buffer[5] & 0x40) {
    if (version === 4) {
      if (offset + 4 > end) return false;
      const extendedSize =
        ((buffer[offset] & 0x7f) << 21) |
        ((buffer[offset + 1] & 0x7f) << 14) |
        ((buffer[offset + 2] & 0x7f) << 7) |
        (buffer[offset + 3] & 0x7f);
      offset += extendedSize;
    } else if (version === 3) {
      if (offset + 4 > end) return false;
      const extendedSize =
        (buffer[offset] << 24) |
        (buffer[offset + 1] << 16) |
        (buffer[offset + 2] << 8) |
        buffer[offset + 3];
      offset += (extendedSize >>> 0) + 4;
    }
  }

  while (offset + headerLength <= end) {
    const frameId = buffer.toString('ascii', offset, offset + idLength);
    if (!/^[A-Z0-9]+$/.test(frameId)) return false;

    let frameSize;
    if (version === 2) {
      frameSize =
        (buffer[offset + 3] << 16) |
        (buffer[offset + 4] << 8) |
        buffer[offset + 5];
    } else if (version === 4) {
      frameSize =
        ((buffer[offset + 4] & 0x7f) << 21) |
        ((buffer[offset + 5] & 0x7f) << 14) |
        ((buffer[offset + 6] & 0x7f) << 7) |
        (buffer[offset + 7] & 0x7f);
    } else {
      frameSize =
        (buffer[offset + 4] << 24) |
        (buffer[offset + 5] << 16) |
        (buffer[offset + 6] << 8) |
        buffer[offset + 7];
      frameSize >>>= 0;
    }

    if (frameId === 'APIC' || frameId === 'PIC') return true;
    if (!frameSize) return false;
    offset += headerLength + frameSize;
  }
  return false;
}

function fingerprintStorageKey(folderUri) {
  return `${SCAN_FINGERPRINTS_KEY}:${encodeURIComponent(folderUri)}`;
}

function decodeFilename(uri) {
  const raw = String(uri || '').split(/(?:%2f|\/)/i).pop() || 'Unknown Title';
  try {
    return decodeURIComponent(raw).replace(/\.(mp3|wav|Y2meta|.app)$/i, '');
  } catch {
    return raw.replace(/\.(mp3|wav|Y2meta|.app)$/i, '');
  }
}

// Main class for managing song library: scanning folders, extracting metadata, and caching.
export default class SongManager {
  // --- Constructor ---
  constructor(dbManager, options = {}) {
    // Database manager for persisting song metadata.
    this.db = dbManager;
    this.scanConcurrency = boundedConcurrency(
      options.scanConcurrency,
      DEFAULT_SCAN_CONCURRENCY
    );
    this.artworkConcurrency = boundedConcurrency(
      options.artworkConcurrency,
      DEFAULT_ARTWORK_CONCURRENCY,
      2
    );
    this.fileOperationTimeoutMs = boundedTimeout(
      options.fileOperationTimeoutMs,
      FILE_OPERATION_TIMEOUT_MS
    );
    // Array of all songs discovered in the current folder scan.
    this.allSongs = [];
    // Callback function invoked when the song list updates (for UI refresh).
    this._onUpdate = null;
    // In-memory cache mapping song IDs to their metadata for fast lookups.
    this._metadataCache = new Map();
    // In-flight single-flight deduplication map for concurrent metadata requests.
    this._inFlightTags = new Map();
    this._inFlightArtwork = new Map();
    // Flag indicating whether a scan is currently in progress.
    this._isScanning = false;
    this._activeScanMetrics = null;
    // Token to invalidate stale scans if a new scan starts.
    this._scanToken = 0;
    // Timestamp of the last UI update (throttles frequent updates).
    this._lastUiUpdateAt = 0;
    // Callback for song change events.
    this._onSongChange = null;
    this.lastScanStats = null;
  }

  setScanConcurrency(scanConcurrency, artworkConcurrency = this.artworkConcurrency) {
    this.scanConcurrency = boundedConcurrency(
      scanConcurrency,
      this.scanConcurrency
    );
    this.artworkConcurrency = boundedConcurrency(
      artworkConcurrency,
      this.artworkConcurrency,
      2
    );
  }

  hasIncompleteMetadata(song) {
    return !hasReusableMetadata(song);
  }

  async _loadFingerprints(folderUri, metrics) {
    const startedAt = now();
    try {
      const raw = await AsyncStorage.getItem(fingerprintStorageKey(folderUri));
      if (!raw) return {};
      const stored = JSON.parse(raw);
      return stored?.folderUri === folderUri && stored.files && typeof stored.files === 'object'
        ? stored.files
        : {};
    } catch (error) {
      console.warn('Music scan fingerprint load failed:', error);
      metrics.fingerprintStorageFailures += 1;
      return {};
    } finally {
      metrics.fingerprintStorageMs += now() - startedAt;
    }
  }

  async _saveFingerprints(folderUri, files, metrics) {
    const startedAt = now();
    try {
      await AsyncStorage.setItem(
        fingerprintStorageKey(folderUri),
        JSON.stringify({ folderUri, files })
      );
      metrics.fingerprintsStored = Object.keys(files).length;
    } catch (error) {
      console.warn('Music scan fingerprint save failed:', error);
      metrics.fingerprintStorageFailures += 1;
    } finally {
      metrics.fingerprintStorageMs += now() - startedAt;
    }
  }

  _finishScanMetrics(metrics, phase = 'complete') {
    const { startedAt, ...stats } = metrics;
    stats.totalScanMs = now() - startedAt;
    stats.phase = phase;
    stats.timingScope = 'Cumulative worker-stage durations; parallel stages can overlap.';
    this.lastScanStats = { ...stats };
    if (this._activeScanMetrics === metrics) this._activeScanMetrics = null;
    console.info('[MusicScan] performance', this.lastScanStats);
  }

  // --- Folder Scanning ---
  // Displays cached records immediately, then checks file fingerprints and processes changed files.
  async scanFolder(folderUri, onUpdate) {
    const metrics = {
      startedAt: now(),
      folderDiscoveryMs: 0,
      libraryLookupMs: 0,
      fingerprintStorageMs: 0,
      fileInfoMs: 0,
      metadataReadMs: 0,
      metadataConversionMs: 0,
      metadataProcessingMs: 0,
      metadataParseMs: 0,
      artworkMs: 0,
      databaseWriteMs: 0,
      basicMetadataScanMs: 0,
      totalScanMs: 0,
      discoveredFiles: 0,
      completedFiles: 0,
      processedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      fileInfoFailures: 0,
      readFailures: 0,
      metadataConversionFailures: 0,
      parseFailures: 0,
      artworkFailures: 0,
      databaseWriteFailures: 0,
      artworkDatabaseWriteFailures: 0,
      fingerprintStorageFailures: 0,
      fileReadOperations: 0,
      databaseWriteBatches: 0,
      bytesRead: 0,
      artworkFilesProcessed: 0,
      fingerprintsStored: 0,
      fileFilterMs: 0,
    };

    try {
      // Check if StorageAccessFramework is available.
      if (!SAF?.readDirectoryAsync) {
        throw new Error('StorageAccessFramework is not available in this runtime');
      }
      // Mark scanning as in progress.
      this._isScanning = true;
      this._activeScanMetrics = metrics;
      // Increment scan token to invalidate any stale background jobs.
      const scanToken = ++this._scanToken;
      // Save the folder URI for auto-load on next app launch.
      await AsyncStorage.setItem(LAST_FOLDER_KEY, folderUri);

      const [files, cachedRecords, previousFingerprints, excludedUris] = await Promise.all([
        (async () => {
          const startedAt = now();
          try {
            return await SAF.readDirectoryAsync(folderUri);
          } finally {
            metrics.folderDiscoveryMs += now() - startedAt;
          }
        })(),
        (async () => {
          const startedAt = now();
          try {
            return await this.db.getAllSongs();
          } finally {
            metrics.libraryLookupMs += now() - startedAt;
          }
        })(),
        this._loadFingerprints(folderUri, metrics),
        this.db.getExcludedSongUris?.() || Promise.resolve([]),
      ]);

      // Filter to only MP3 and WAV audio files.
      const filterStartedAt = now();
      const excludedSet = new Set(excludedUris || []);
      const audioFiles = files.filter(
        f => typeof f === 'string' &&
          !excludedSet.has(f) &&
          (f.toLowerCase().endsWith('.mp3') || f.toLowerCase().endsWith('.wav'))
      );
      metrics.fileFilterMs += now() - filterStartedAt;
      metrics.discoveredFiles = audioFiles.length;

      const existingByUri = new Map();
      for (const record of cachedRecords || []) {
        const uri = String(record?.uri || record?.id || '');
        if (uri) existingByUri.set(uri, record);
      }

      this._metadataCache.clear();
      const songs = audioFiles.map(uri => {
        const name = decodeFilename(uri);
        const existing = existingByUri.get(uri);
        const song = new Song(existing
          ? {
              ...existing,
              id: existing.id || uri,
              uri,
            }
          : {
              id: uri,
              title: name,
              artist: 'Loading...',
              uri,
            });
        if (existing && hasReusableMetadata(existing)) {
          this._metadataCache.set(song.id, {
            title: song.title,
            artist: song.artist,
            album: song.album,
            cover: song.cover,
          });
        }
        return song;
      });
      // Store all songs in the instance.
      this.allSongs = songs;
      // Reset current playback index.
      this.currentIndex = 0;
      // Store the UI update callback for later notifications.
      this._onUpdate = onUpdate;
      // Notify UI with the initial song list (songs will have "Loading..." as artist initially).
      this._onUpdate?.([...this.allSongs], {
        completedFiles: metrics.completedFiles,
        totalFiles: metrics.discoveredFiles,
      });

      if (!songs.length) {
        this._isScanning = false;
        this._finishScanMetrics(metrics, 'complete');
        return songs;
      }

      // Keep the initial list responsive, but don't finish scanning until basic
      // metadata and its SQLite batches have been persisted.
      this._scanPromise = this.processMetadatosEnLotes(songs, scanToken, {
        folderUri,
        existingByUri,
        previousFingerprints,
        metrics,
      });
      await this._scanPromise;

      return songs;
    } catch (e) {
      console.error('scanFolder error:', e);
      this._isScanning = false;
      metrics.failedFiles += 1;
      this._finishScanMetrics(metrics, 'failed');
      throw e;
    }
  }

  // --- Metadata Validation ---
  // Checks if metadata has a resolved artist (ID3v1 fallback only supplies text tags, never cover art).
  isMetaIncomplete(meta) {
    return (
      !meta ||
      !meta.artist ||
      meta.artist === 'Unknown Artist'
    );
  }

  // --- UI Update Throttling ---
  // Throttles UI updates to avoid excessive re-renders; allows forcing immediate update.
  _notifyUpdate(force = false) {
    // Skip if no update callback is set.
    if (!this._onUpdate) return;
    // Get current timestamp.
    const now = Date.now();
    // If not forced and within throttle window (250ms), skip update.
    if (!force && now - this._lastUiUpdateAt < 250) return;
    // Update timestamp for next throttle check.
    this._lastUiUpdateAt = now;
    // Invoke callback with a shallow copy of the songs array.
    const metrics = this._activeScanMetrics;
    this._onUpdate(
      [...this.allSongs],
      metrics
        ? {
            completedFiles: metrics.completedFiles,
            totalFiles: metrics.discoveredFiles,
          }
        : null
    );
  }

  // --- Bounded Metadata Extraction from Files ---
  async readByteRange(uri, position, size, metrics) {
    if (!uri || position < 0 || !size || size <= 0 || size > MAX_ID3V2_BYTES) {
      return null;
    }
    const chunks = [];
    let bytesCollected = 0;
    let attempts = 0;

    while (bytesCollected < size && attempts < 8) {
      const readStartedAt = now();
      const requested = size - bytesCollected;
      let base64;
      if (metrics) metrics.fileReadOperations += 1;
      try {
        base64 = await withTimeout(
          FS.readAsStringAsync(uri, {
            encoding: FS.EncodingType.Base64,
            length: requested,
            position: position + bytesCollected,
          }),
          this.fileOperationTimeoutMs,
          'SAF range read'
        );
      } catch (error) {
        if (metrics) metrics.readFailures += 1;
        if (metrics) metrics.bytesRead += bytesCollected;
        return bytesCollected
          ? Buffer.concat(chunks, bytesCollected)
          : null;
      } finally {
        if (metrics) metrics.metadataReadMs += now() - readStartedAt;
      }

      if (!base64) break;
      const conversionStartedAt = now();
      let chunk;
      try {
        chunk = Buffer.from(base64, 'base64');
      } catch (error) {
        if (metrics) metrics.metadataConversionFailures += 1;
        if (metrics) metrics.bytesRead += bytesCollected;
        return bytesCollected
          ? Buffer.concat(chunks, bytesCollected)
          : null;
      } finally {
        if (metrics) metrics.metadataConversionMs += now() - conversionStartedAt;
      }
      if (!chunk.length) break;
      chunks.push(chunk);
      bytesCollected += chunk.length;
      attempts += 1;
      if (chunk.length < requested) continue;
    }

    if (!bytesCollected) {
      if (metrics) metrics.readFailures += 1;
      return null;
    }
    if (metrics) metrics.bytesRead += bytesCollected;
    return chunks.length === 1
      ? chunks[0]
      : Buffer.concat(chunks, bytesCollected);
  }

  // Selective parsing skips decoding excluded frames such as ID3v2 APIC.
  async parseBufferTags(buffer, tagsToRead = BASIC_TAGS, metrics) {
    if (!buffer || buffer.length === 0) return null;
    const startedAt = now();
    try {
      const parsed = await withTimeout(
        new Promise((resolve, reject) => {
          new jsmediatags.Reader(buffer)
            .setTagsToRead(tagsToRead)
            .read({
              onSuccess: tag => resolve(tag?.tags || null),
              onError: reject,
            });
        }),
        this.fileOperationTimeoutMs,
        'jsmediatags parse'
      );
      return {
        title: parsed?.title || null,
        artist: parsed?.artist || null,
        album: parsed?.album || null,
        hasTitle: !!parsed?.title,
        hasArtist: !!parsed?.artist,
        hasAlbum: !!parsed?.album,
        picture: tagsToRead.includes('picture') ? parsed?.picture || null : null,
      };
    } catch (error) {
      if (metrics) metrics.parseFailures += 1;
      return null;
    } finally {
      if (metrics) metrics.metadataParseMs += now() - startedAt;
    }
  }

  async readChunk(uri, fileName, position, size, cacheKey = uri, metrics) {
    const buffer = await this.readByteRange(uri, position, size, metrics);
    if (!buffer) return null;
    const parsed = await this.parseBufferTags(
      buffer,
      [...BASIC_TAGS, 'picture'],
      metrics
    );
    if (!parsed) return null;
    const cover = parsed.picture
      ? await cacheArtworkFromPicture(
          cacheKey,
          parsed.picture,
          false,
          this.fileOperationTimeoutMs,
          metrics
        )
      : null;
    return {
      title: parsed.title || fileName,
      artist: parsed.artist || 'Unknown Artist',
      album: parsed.album || 'Unknown Album',
      cover,
    };
  }

  // Reads a small prefix and extends only when the ID3v2 header requires it.
  async readHeaderBuffer(uri, metrics) {
    const initialBuf = await this.readByteRange(uri, 0, START_CHUNK, metrics);
    if (!initialBuf || initialBuf.length === 0) {
      return { buffer: null, isId3v2: false, limited: false };
    }

    let tagBuffer = initialBuf;
    const id3v2Size = getId3v2TotalSize(initialBuf);
    if (id3v2Size > MAX_ID3V2_BYTES) {
      return { buffer: null, isId3v2: true, limited: true };
    }
    if (id3v2Size > initialBuf.length) {
      const remaining = await this.readByteRange(
        uri,
        initialBuf.length,
        id3v2Size - initialBuf.length,
        metrics
      );
      if (!remaining || remaining.length !== id3v2Size - initialBuf.length) {
        return { buffer: null, isId3v2: true, limited: false };
      }
      tagBuffer = Buffer.concat([initialBuf, remaining]);
    }

    return {
      buffer: tagBuffer,
      isId3v2: id3v2Size > 0,
      limited: false,
    };
  }

  async readHeaderTags(uri, tagsToRead = BASIC_TAGS, metrics) {
    const header = await this.readHeaderBuffer(uri, metrics);
    if (!header.buffer) return null;
    const parsed = await this.parseBufferTags(header.buffer, tagsToRead, metrics);
    return {
      ...(parsed || {}),
      hasArtwork:
        header.isId3v2 && hasId3v2PictureFrame(header.buffer),
      artworkKnown: true,
    };
  }

  async readFromEnd(uri, metrics, fileInfo) {
    const shouldMeasureInfo = !fileInfo;
    const infoStartedAt = now();
    try {
      const info = fileInfo || await withTimeout(
          FS.getInfoAsync(uri),
          this.fileOperationTimeoutMs,
          'SAF file info lookup'
        );
      if (!info?.exists || !info?.size || info.size < ID3V1_BYTES) return null;

      const pos = info.size - ID3V1_BYTES;
      const tailBuf = await this.readByteRange(uri, pos, ID3V1_BYTES, metrics);
      if (!tailBuf || tailBuf.length < ID3V1_BYTES) return null;

      // ID3v1 always begins with ASCII "TAG".
      if (tailBuf[0] !== 0x54 || tailBuf[1] !== 0x41 || tailBuf[2] !== 0x47) {
        return null;
      }

      return this.parseBufferTags(tailBuf, BASIC_TAGS, metrics);
    } catch (error) {
      if (metrics) metrics.fileInfoFailures += 1;
      return null;
    } finally {
      if (metrics && shouldMeasureInfo) metrics.fileInfoMs += now() - infoStartedAt;
    }
  }

  async getTags(uri, fileName, songId = uri, metrics, fileInfo) {
    const startMeta = await this.readHeaderTags(uri, BASIC_TAGS, metrics);
    const endMeta = this.isMetaIncomplete(startMeta)
      ? await this.readFromEnd(uri, metrics, fileInfo)
      : null;

    return {
      title: startMeta?.title || endMeta?.title || fileName,
      artist: startMeta?.artist || endMeta?.artist || 'Unknown Artist',
      album: startMeta?.album || endMeta?.album || 'Unknown Album',
      hasTitle: !!(startMeta?.title || endMeta?.title),
      hasArtist: !!(startMeta?.artist || endMeta?.artist),
      hasAlbum: !!(startMeta?.album || endMeta?.album),
      hasArtwork: !!startMeta?.hasArtwork,
      artworkKnown: !!startMeta?.artworkKnown,
    };
  }

  async getArtwork(uri, songId, metrics, overwrite = false) {
    const startedAt = now();
    try {
      const header = await this.readHeaderBuffer(uri, metrics);
      if (!header.buffer) {
        return { cover: null, successful: header.limited };
      }
      if (!header.isId3v2) {
        return { cover: null, successful: true };
      }
      const parsed = await this.parseBufferTags(
        header.buffer,
        ARTWORK_TAGS,
        metrics
      );
      if (!parsed) return { cover: null, successful: false };
      const cover = parsed.picture
        ? await cacheArtworkFromPicture(
            songId || uri,
            parsed.picture,
            overwrite,
            this.fileOperationTimeoutMs,
            metrics
          )
        : null;
      return {
        cover,
        successful: !parsed.picture || !!cover,
      };
    } catch (error) {
      return { cover: null, successful: false };
    } finally {
      if (metrics) metrics.artworkMs += now() - startedAt;
    }
  }

  _extractTagsDeduplicated(songId, uri, title, metrics, fileInfo) {
    const key = String(songId || uri);
    if (this._inFlightTags.has(key)) {
      return this._inFlightTags.get(key);
    }

    const task = this.getTags(uri, title, songId, metrics, fileInfo).finally(() => {
      this._inFlightTags.delete(key);
    });
    this._inFlightTags.set(key, task);
    return task;
  }

  _extractArtworkDeduplicated(
    songId,
    uri,
    metrics,
    overwrite = false,
    cacheAlreadyChecked = false
  ) {
    const key = String(songId || uri);
    if (this._inFlightArtwork.has(key)) {
      return this._inFlightArtwork.get(key);
    }
    const task = (async () => {
      if (!overwrite && !cacheAlreadyChecked) {
        const cachedCover = await this._resolveCachedArtwork(songId, null, metrics);
        if (cachedCover) return { cover: cachedCover, successful: true };
      }
      return this.getArtwork(uri, songId, metrics, overwrite);
    })().finally(() => {
      this._inFlightArtwork.delete(key);
    });
    this._inFlightArtwork.set(key, task);
    return task;
  }

  async _persistBatch(batch, metrics, failureMetric = 'databaseWriteFailures') {
    if (!batch?.length) return true;
    if (!this.db) throw new Error('Database manager is unavailable');
    const startedAt = now();
    try {
      if (typeof this.db.saveSongsBatch === 'function') {
        const saved = await this.db.saveSongsBatch(batch);
        if (saved !== true) {
          throw new Error('Database batch did not confirm persistent storage');
        }
        return true;
      }

      for (const item of batch) {
        const saved = await this.db.saveSong(item);
        if (saved !== true) {
          throw new Error('Database save did not confirm persistent storage');
        }
      }
      return true;
    } catch (error) {
      if (metrics) metrics[failureMetric] += 1;
      throw error;
    } finally {
      if (metrics) {
        metrics.databaseWriteMs += now() - startedAt;
        metrics.databaseWriteBatches += 1;
      }
    }
  }

  async _resolveCachedArtwork(songId, cover, metrics) {
    const startedAt = now();
    try {
      if (typeof cover === 'string' && cover.startsWith('data:image/')) {
        return cover;
      }
      if (cover && !cover.startsWith('file://')) {
        return cover;
      }

      const candidates = cover ? [cover] : [];
      const cacheDir = getCacheDirectory();
      if (cacheDir) {
        candidates.push(
          `${cacheDir}cover_${hashString(songId || 'artwork')}.jpg`,
          `${cacheDir}cover_${hashString(songId || 'artwork')}.png`
        );
      }
      for (const candidate of new Set(candidates)) {
        const info = await withTimeout(
          FS.getInfoAsync(candidate),
          this.fileOperationTimeoutMs,
          'Artwork cache validation'
        );
        if (info?.exists) return candidate;
      }
      return null;
    } catch (error) {
      console.warn('Artwork cache validation failed:', error);
      return null;
    } finally {
      if (metrics) metrics.artworkMs += now() - startedAt;
    }
  }

  // --- Concurrent Metadata Processing ---
  // Processes changed metadata first, then handles artwork with a separate worker pool.
  async processMetadatosEnLotes(songs, scanToken = this._scanToken, context = {}) {
    const {
      folderUri,
      existingByUri = new Map(),
      previousFingerprints = {},
      metrics,
    } = context;
    let index = 0;
    const token = scanToken;
    const pendingDbBatch = [];
    const artworkJobs = [];
    const fingerprints = {};
    let basicPersistenceError = null;

    const flushDbBatch = async (force = false) => {
      while (pendingDbBatch.length >= DB_BATCH_SIZE || (force && pendingDbBatch.length)) {
        if (basicPersistenceError) throw basicPersistenceError;
        const chunk = pendingDbBatch.splice(0, DB_BATCH_SIZE);
        try {
          await this._persistBatch(chunk, metrics);
        } catch (error) {
          basicPersistenceError = error;
          throw error;
        }
      }
    };

    const worker = async () => {
      while (index < songs.length && !basicPersistenceError) {
        const song = songs[index++];
        if (token !== this._scanToken || basicPersistenceError) return;

        const uri = String(song.uri || song.id);
        const existing = existingByUri.get(uri);
        const previousFingerprint = previousFingerprints[uri];
        const infoStartedAt = now();
        let currentFingerprint = null;
        let fileInfo = null;
        try {
          fileInfo = await withTimeout(
            FS.getInfoAsync(uri),
            this.fileOperationTimeoutMs,
            'SAF file info lookup'
          );
          currentFingerprint = createFingerprint(fileInfo);
        } catch (error) {
          metrics.fileInfoFailures += 1;
        } finally {
          metrics.fileInfoMs += now() - infoStartedAt;
        }

        if (token !== this._scanToken || basicPersistenceError) return;
        const fingerprintComparison = compareFingerprints(
          previousFingerprint,
          currentFingerprint
        );
        const unchanged = !!existing &&
          hasReusableMetadata(existing) &&
          fingerprintComparison !== false;
        const fingerprint = {
          ...(currentFingerprint || {
            size: previousFingerprint?.size ?? null,
            modificationTime: previousFingerprint?.modificationTime ?? null,
          }),
          artworkChecked:
            fingerprintComparison === false
              ? false
              : previousFingerprint?.artworkChecked === true,
        };
        fingerprints[uri] = fingerprint;

        try {
          if (unchanged) {
            metrics.skippedFiles += 1;
            const cachedArtwork = fingerprint.artworkChecked && !existing.cover
              ? null
              : await this._resolveCachedArtwork(song.id, existing.cover, metrics);
            if (cachedArtwork && cachedArtwork !== song.cover) {
              song.setCover(cachedArtwork);
              pendingDbBatch.push({
                ...existing,
                id: song.id,
                uri,
                cover: cachedArtwork,
              });
            }
            if (
              !cachedArtwork &&
              (
                !fingerprint.artworkChecked ||
                existing.cover?.startsWith('file://')
              )
            ) {
              artworkJobs.push({ song, fingerprint, overwrite: false });
            } else if (cachedArtwork) {
              fingerprint.artworkChecked = true;
            }
            this._metadataCache.set(song.id, {
              title: song.title,
              artist: song.artist,
              album: song.album,
              cover: cachedArtwork || song.cover || null,
            });
            await flushDbBatch(false);
            metrics.completedFiles += 1;
            this._notifyUpdate();
            continue;
          }

          metrics.processedFiles += 1;
          const meta = await this._extractTagsDeduplicated(
            song.id,
            uri,
            song.title,
            metrics,
            fileInfo
          );
          if (token !== this._scanToken || basicPersistenceError) return;

          if (!meta?.hasTitle && !meta?.hasArtist && !meta?.hasAlbum) {
            metrics.failedFiles += 1;
          }
          const processingStartedAt = now();
          const extractedTitle = meta?.hasTitle &&
            isUsefulMetadata(meta.title, ['unknown title', 'unkwown title', 'loading...'])
              ? meta.title
              : null;
          const existingTitle = hasReusableTitle(existing?.title, uri)
            ? existing.title
            : null;
          const title = extractedTitle || existingTitle || meta?.title || decodeFilename(uri);
          const artist = meta?.hasArtist &&
            isUsefulMetadata(meta.artist, ['unknown artist', 'loading...'])
              ? meta.artist
              : isUsefulMetadata(existing?.artist, ['unknown artist', 'loading...'])
                ? existing.artist
                : meta?.artist || 'Unknown Artist';
          const album = meta?.hasAlbum &&
            isUsefulMetadata(meta.album, ['unknown album', 'loading...'])
              ? meta.album
              : isUsefulMetadata(existing?.album, ['unknown album', 'loading...'])
                ? existing.album
                : meta?.album || 'Unknown Album';
          const duration = Number(existing?.duration) > 0
            ? Number(existing.duration)
            : Number(song.duration) > 0
              ? Number(song.duration)
              : 0;
          const cover = existing?.cover || song.cover || null;
          metrics.metadataProcessingMs += now() - processingStartedAt;

          song.setTitle(title);
          song.setArtist(artist);
          song.setAlbum(album);
          song.setDuration(duration);
          song.setCover(cover);
          this._metadataCache.set(song.id, { title, artist, album, cover });

          pendingDbBatch.push({
            id: song.id,
            title,
            artist,
            album,
            uri,
            duration,
            cover,
          });

          const fileChanged = fingerprintComparison === false;
          const cachedArtwork = fileChanged
            ? null
            : await this._resolveCachedArtwork(song.id, cover, metrics);
          if (cachedArtwork) {
            song.setCover(cachedArtwork);
            fingerprint.artworkChecked = true;
            if (cachedArtwork !== cover) {
              pendingDbBatch.push({
                id: song.id,
                title,
                artist,
                album,
                uri,
                duration,
                cover: cachedArtwork,
              });
            }
          } else if (meta?.hasArtwork || !meta?.artworkKnown) {
            artworkJobs.push({ song, fingerprint, overwrite: fileChanged });
          } else {
            fingerprint.artworkChecked = true;
          }

          await flushDbBatch(false);
          Song.updateTrackMetadata(song).catch(error => {
            console.error('Music scan track metadata update failed:', error);
          });
          metrics.completedFiles += 1;
          this._notifyUpdate();
        } catch (error) {
          if (basicPersistenceError) return;
          metrics.failedFiles += 1;
          metrics.completedFiles += 1;
          this._notifyUpdate();
          console.warn(`Music scan failed for ${decodeFilename(uri)}:`, error);
        }
      }
    };

    try {
      await Promise.all(
        Array.from(
          { length: Math.min(this.scanConcurrency, songs.length) },
          worker
        )
      );
      if (basicPersistenceError) throw basicPersistenceError;
      await flushDbBatch(true);
      if (token !== this._scanToken) return;

      metrics.basicMetadataScanMs = now() - metrics.startedAt;
      this._isScanning = false;
      this._notifyUpdate(true);
      console.info('[MusicScan] basic metadata ready', {
        elapsedMs: metrics.basicMetadataScanMs,
        discoveredFiles: metrics.discoveredFiles,
        processedFiles: metrics.processedFiles,
        skippedFiles: metrics.skippedFiles,
        failedFiles: metrics.failedFiles,
        bytesRead: metrics.bytesRead,
      });
      this._finishScanMetrics(metrics, 'basic-metadata');
      this._artworkPromise = this._processArtworkJobs(
        artworkJobs,
        fingerprints,
        folderUri,
        token,
        metrics
      );
    } catch (error) {
      if (token === this._scanToken) {
        this._isScanning = false;
        this._notifyUpdate(true);
      }
      throw error;
    }
  }

  async _processArtworkJobs(artworkJobs, fingerprints, folderUri, token, metrics) {
    let artworkIndex = 0;
    let artworkPersistenceError = null;
    const pendingArtworkDbBatch = [];
    const flushArtworkBatch = async (force = false) => {
      while (
        pendingArtworkDbBatch.length >= DB_BATCH_SIZE ||
        (force && pendingArtworkDbBatch.length)
      ) {
        if (artworkPersistenceError) throw artworkPersistenceError;
        const chunk = pendingArtworkDbBatch.splice(0, DB_BATCH_SIZE);
        try {
          await this._persistBatch(
            chunk,
            metrics,
            'artworkDatabaseWriteFailures'
          );
        } catch (error) {
          artworkPersistenceError = error;
          throw error;
        }
      }
    };

    const artworkWorker = async () => {
      while (artworkIndex < artworkJobs.length && !artworkPersistenceError) {
        const job = artworkJobs[artworkIndex++];
        if (token !== this._scanToken || artworkPersistenceError) return;
        let result;
        try {
          result = await this._extractArtworkDeduplicated(
            job.song.id,
            job.song.uri,
            metrics,
            job.overwrite,
            true
          );
          if (token !== this._scanToken) return;
          metrics.artworkFilesProcessed += 1;
          if (!result.successful) metrics.artworkFailures += 1;
          job.fingerprint.artworkChecked = result.successful;
        } catch (error) {
          metrics.artworkFailures += 1;
          console.warn(`Music artwork extraction failed for ${job.song.title}:`, error);
          continue;
        }

        if (result.cover) {
          job.song.setCover(result.cover);
          const metadata = this._metadataCache.get(job.song.id);
          if (metadata) metadata.cover = result.cover;
          pendingArtworkDbBatch.push({
            id: job.song.id,
            title: job.song.title,
            artist: job.song.artist,
            album: job.song.album,
            uri: job.song.uri,
            duration: job.song.duration,
            cover: result.cover,
          });
          Song.updateTrackMetadata(job.song).catch(error => {
            console.error('Music scan artwork track update failed:', error);
          });
          this._notifyUpdate();
        }
        try {
          await flushArtworkBatch(false);
        } catch (error) {
          if (!artworkPersistenceError) artworkPersistenceError = error;
          return;
        }
      }
    };

    try {
      await Promise.all(
        Array.from(
          { length: Math.min(this.artworkConcurrency, artworkJobs.length) },
          artworkWorker
        )
      );
      if (artworkPersistenceError) throw artworkPersistenceError;
      await flushArtworkBatch(true);
      if (token === this._scanToken) {
        await this._saveFingerprints(folderUri, fingerprints, metrics);
      }
    } catch (error) {
      console.error('Music scan artwork persistence failed:', error);
    } finally {
      if (token === this._scanToken) this._finishScanMetrics(metrics, 'complete');
    }
  }

  // Migrates any legacy base64 data:image/ artwork rows to file-based cache URIs in the background
  // without blocking initial library load or altering existing database schema/records.
  async _migrateLegacyArtworkCache(songs) {
    const legacySongs = songs.filter(
      s => typeof s?.cover === 'string' && s.cover.startsWith('data:image/')
    );
    if (!legacySongs.length) return;

    const CHUNK_SIZE = 20;
    for (let i = 0; i < legacySongs.length; i += CHUNK_SIZE) {
      const slice = legacySongs.slice(i, i + CHUNK_SIZE);
      const updatedBatch = [];

      for (const song of slice) {
        const cacheKey = song.id || song.uri || song.title || 'artwork';
        const fileUri = await cacheArtworkFromDataUri(cacheKey, song.cover);
        if (fileUri && fileUri !== song.cover) {
          song.setCover(fileUri);
          this._metadataCache.set(song.id, {
            title: song.title,
            artist: song.artist,
            album: song.album,
            cover: fileUri
          });
          updatedBatch.push({
            id: song.id,
            title: song.title,
            artist: song.artist,
            album: song.album,
            uri: song.uri,
            duration: song.duration,
            cover: fileUri
          });
        }
      }

      if (updatedBatch.length) {
        await this._persistBatch(updatedBatch).catch(error => {
          console.error('Legacy artwork cache migration failed to persist:', error);
        });
      }
    }
  }

  // --- Cache Loading ---
  // Loads previously scanned songs from the database.
  async loadFromCache(onUpdate) {
    // Retrieve all songs from the database.
    const cached = await this.db.getAllSongs();
    // If songs found, convert them to Song instances and notify UI.
    if (cached && cached.length) {
      this.allSongs = cached.map(s => new Song(s));
      for (const song of this.allSongs) {
        if (song.artist && song.artist !== 'Loading...') {
          this._metadataCache.set(song.id, {
            title: song.title,
            artist: song.artist,
            album: song.album,
            cover: song.cover
          });
        }
      }
      onUpdate?.([...this.allSongs]);
      this._migrateLegacyArtworkCache(this.allSongs).catch(error => {
        console.error('Legacy artwork cache migration failed:', error);
      });
      return this.allSongs;
    }
    // Return empty array if no cached songs.
    return [];
  }

  // --- Event Listeners ---
  // Registers a callback for song change events.
  setOnSongChange(callback) {
    this._onSongChange = callback;
  }

  // --- On-Demand Metadata Loading ---
  // Loads metadata for a single song (useful for UI list scrolling).
  // Uses multi-tier caching: memory → DB → deduplicated file extraction.
  async loadCoverOnDemand(song) {
    if (this._isScanning) return null;

    try {
      // Tier 1: Check in-memory cache first (fastest, <1ms).
      if (this._metadataCache.has(song.id)) {
        const cached = this._metadataCache.get(song.id);
        // Return if cached and not a placeholder.
        if (cached && cached.artist !== 'Loading...') {
          let coverUri = await cacheArtworkFromDataUri(song.id || song.uri, cached.cover);
          if (!coverUri && !this._isScanning) {
            const artwork = await this._extractArtworkDeduplicated(
              song.id,
              song.uri
            );
            coverUri = artwork.cover;
          }

          if (coverUri !== cached.cover) {
            cached.cover = coverUri;
            song.setCover(coverUri);
            if (!this._isScanning) {
              this.db?.saveSong({
                id: song.id,
                title: cached.title,
                artist: cached.artist,
                album: cached.album,
                uri: song.uri,
                duration: song.duration,
                cover: coverUri,
              }).catch(error => {
                console.error('Cached artwork update failed to persist:', error);
              });
            }
          }
          return {
            id: song.id,
            title: cached.title,
            artist: cached.artist,
            album: cached.album,
            uri: song.uri,
            cover: coverUri
          };
        }
      }

      // Tier 2: Check database if not currently scanning (fast if DB is responsive).
      if (!this._isScanning) {
        const dbCached = await this.db.getSongById(song.id);
        if (dbCached && dbCached.artist && dbCached.artist !== 'Loading...') {
          let coverUri = await cacheArtworkFromDataUri(song.id || song.uri, dbCached.cover);
          if (!coverUri) {
            const artwork = await this._extractArtworkDeduplicated(
              song.id,
              song.uri
            );
            coverUri = artwork.cover;
          }
          const normalized = {
            title: dbCached.title,
            artist: dbCached.artist,
            album: dbCached.album,
            cover: coverUri
          };
          // Populate memory cache for next lookup.
          this._metadataCache.set(song.id, normalized);
          if (coverUri !== dbCached.cover) {
            song.setCover(coverUri);
            this.db?.saveSong({ ...dbCached, cover: coverUri }).catch(error => {
              console.error('Cached artwork update failed to persist:', error);
            });
          }
          return { ...dbCached, cover: coverUri };
        }
      }

      // Tier 3: Extract tags from file (deduplicated with any concurrent scan worker).
      const meta = await this._extractTagsDeduplicated(song.id, song.uri, song.title);
      const artwork = this._isScanning
        ? { cover: null }
        : await this._extractArtworkDeduplicated(song.id, song.uri);

      // Merge extracted metadata with fallbacks.
      const merged = {
        title: meta?.hasTitle && isUsefulMetadata(meta.title)
          ? meta.title
          : song.title || meta?.title,
        artist: meta?.hasArtist && isUsefulMetadata(meta.artist, ['unknown artist'])
          ? meta.artist
          : song.artist || meta?.artist || 'Unknown Artist',
        album: meta?.hasAlbum && isUsefulMetadata(meta.album, ['unknown album'])
          ? meta.album
          : song.album || meta?.album || 'Unknown Album',
        cover: artwork.cover || song.cover || null,
      };

      // Update Song object with new metadata.
      song.setTitle(merged.title);
      song.setArtist(merged.artist);
      song.setAlbum(merged.album);
      song.setCover(merged.cover);

      // Prepare payload for return and persistence.
      const result = {
        id: song.id,
        title: merged.title,
        artist: merged.artist,
        album: merged.album,
        uri: song.uri,
        duration: song.duration,
        cover: merged.cover
      };

      // Tier 4: Cache in memory for next lookup.
      this._metadataCache.set(song.id, merged);

      // Note: Do NOT update Track Player notification from here.
      // Notification metadata should only update when the song becomes the active track.

      // Tier 5: Persist to database asynchronously unless a scan batch is already handling persistence.
      if (!this._isScanning) {
        this.db?.saveSong(result).catch(error => {
          console.error('On-demand metadata failed to persist:', error);
        });
      }

      return result;
    } catch (e) {
      // Log error and return null on failure.
      console.warn("Error en loadCoverOnDemand:", e);
      return null;
    }
  }

  async refreshArtworkOnDemand(song) {
    if (!song?.uri || !song?.id) throw new TypeError('A saved music file is required');
    const artwork = await this.getArtwork(song.uri, song.id, null, true);
    if (!artwork.successful) {
      throw new Error('The embedded artwork could not be read after the file was updated.');
    }
    const updated = { ...song, cover: artwork.cover || null };
    await this.db.saveSong(updated);
    this._metadataCache.set(song.id, {
      title: updated.title,
      artist: updated.artist,
      album: updated.album,
      cover: updated.cover,
    });
    return updated;
  }

}

