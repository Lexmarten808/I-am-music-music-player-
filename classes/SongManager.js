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

// Metadata chunk sizes and safety bounds for efficient tag reading.
// 128 KB from the start of the file (covers most ID3v2 tags).
const START_CHUNK = 128 * 1024;
// Upper bound for ID3v2 header reads (prevents OOM on oversized/corrupt tags).
const MAX_ID3V2_BYTES = 2 * 1024 * 1024;
// ID3v1 tags are always stored in the final 128 bytes of an audio file.
const ID3V1_BYTES = 128;
// Number of concurrent workers for metadata extraction (Android safe limit).
const CONCURRENCY = 4;
// Number of songs persisted per SQLite transaction batch.
const DB_BATCH_SIZE = 50;
// Storage Access Framework and FileSystem APIs from expo-file-system/legacy.
const SAF = LegacyFileSystem.StorageAccessFramework;
const FS = LegacyFileSystem;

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

async function writeBase64ArtworkToCache(cacheKey, base64, formatOrMime) {
  try {
    if (!base64) return null;
    const cacheDir = getCacheDirectory();
    if (!cacheDir) return null;

    const ext = String(formatOrMime || '').toLowerCase().includes('png') ? 'png' : 'jpg';
    const filePath = `${cacheDir}cover_${hashString(cacheKey || 'artwork')}.${ext}`;

    const info = await FS.getInfoAsync(filePath);
    if (!info?.exists) {
      await FS.writeAsStringAsync(filePath, base64, {
        encoding: FS.EncodingType.Base64,
      });
    }
    return filePath;
  } catch (e) {
    console.warn('writeBase64ArtworkToCache failed:', e);
    return null;
  }
}

async function cacheArtworkFromPicture(cacheKey, picture) {
  if (!picture?.data) return null;
  const base64 = Buffer.from(picture.data).toString('base64');
  return writeBase64ArtworkToCache(cacheKey, base64, picture.format);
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
  if (!buf || buf.length < 10) return 0;
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return 0;
  const syncSafe =
    ((buf[6] & 0x7f) << 21) |
    ((buf[7] & 0x7f) << 14) |
    ((buf[8] & 0x7f) << 7) |
    (buf[9] & 0x7f);
  const footerSize = (buf[5] & 0x10) ? 10 : 0;
  return 10 + syncSafe + footerSize;
}

function decodeFilename(uri) {
  const raw = String(uri || '').split('%2F').pop() || 'Unknown Title';
  try {
    return decodeURIComponent(raw).replace(/\.(mp3|wav|Y2meta|.app)$/i, '');
  } catch {
    return raw.replace(/\.(mp3|wav|Y2meta|.app)$/i, '');
  }
}

// Main class for managing song library: scanning folders, extracting metadata, and caching.
export default class SongManager {
  // --- Constructor ---
  constructor(dbManager) {
    // Database manager for persisting song metadata.
    this.db = dbManager;
    // Array of all songs discovered in the current folder scan.
    this.allSongs = [];
    // Callback function invoked when the song list updates (for UI refresh).
    this._onUpdate = null;
    // In-memory cache mapping song IDs to their metadata for fast lookups.
    this._metadataCache = new Map();
    // In-flight single-flight deduplication map for concurrent metadata requests.
    this._inFlightTags = new Map();
    // Flag indicating whether a scan is currently in progress.
    this._isScanning = false;
    // Token to invalidate stale scans if a new scan starts.
    this._scanToken = 0;
    // Timestamp of the last UI update (throttles frequent updates).
    this._lastUiUpdateAt = 0;
    // Callback for song change events.
    this._onSongChange = null;
  }

  // --- Folder Scanning ---
  // Fast initial scan: reads directory structure, filters audio files, and starts background metadata extraction.
  async scanFolder(folderUri, onUpdate) {
    try {
      // Check if StorageAccessFramework is available.
      if (!SAF?.readDirectoryAsync) {
        throw new Error('StorageAccessFramework is not available in this runtime');
      }
      // Clear old cached metadata to start fresh.
      this._metadataCache.clear();
      // Mark scanning as in progress.
      this._isScanning = true;
      // Increment scan token to invalidate any stale background jobs.
      const scanToken = ++this._scanToken;
      // Save the folder URI for auto-load on next app launch.
      await AsyncStorage.setItem(LAST_FOLDER_KEY, folderUri);
      // Read all files and folders in the selected directory.
      const files = await SAF.readDirectoryAsync(folderUri);
      // Filter to only MP3 and WAV audio files.
      const audioFiles = files.filter(
        f => f.toLowerCase().endsWith('.mp3') || f.toLowerCase().endsWith('.wav')
      );
      // If no audio files found, throw an error.
      if (!audioFiles.length) throw new Error('No audio files');

      // Create Song instances from audio file URIs with placeholder metadata.
      const songs = audioFiles.map(uri => {
        const name = decodeFilename(uri);
        return new Song({
          id: uri,
          title: name,
          artist: 'Loading...',
          uri
        });
      });
      // Store all songs in the instance.
      this.allSongs = songs;
      // Reset current playback index.
      this.currentIndex = 0;
      // Store the UI update callback for later notifications.
      this._onUpdate = onUpdate;
      // Notify UI with the initial song list (songs will have "Loading..." as artist initially).
      this._onUpdate?.([...this.allSongs]);

      // Start background metadata extraction in parallel workers.
      this.processMetadatosEnLotes(songs, scanToken);

      return songs;
    } catch (e) {
      // Log errors and return empty list if scan fails.
      console.error('scanFolder error:', e);
      return [];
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
    this._onUpdate([...this.allSongs]);
  }

  // --- Bounded Metadata Extraction from Files ---
  // Reads a strictly bounded byte range as a Buffer. Never falls back to reading the entire file.
  async readByteRange(uri, position, size) {
    if (!uri || position < 0 || !size || size <= 0 || size > MAX_ID3V2_BYTES) {
      return null;
    }
    try {
      const base64 = await FS.readAsStringAsync(uri, {
        encoding: FS.EncodingType.Base64,
        length: size,
        position
      });
      if (!base64) return null;
      return Buffer.from(base64, 'base64');
    } catch {
      return null;
    }
  }

  // Parses tags from a Buffer using jsmediatags and writes embedded artwork to file cache.
  async parseBufferTags(buffer, fileName, cacheKey) {
    if (!buffer || buffer.length === 0) return null;
    try {
      const parsed = await new Promise(resolve => {
        jsmediatags.read(buffer, {
          onSuccess: tag => resolve(tag?.tags || null),
          onError: () => resolve(null)
        });
      });
      if (!parsed) return null;

      let cover = null;
      if (parsed.picture) {
        cover = await cacheArtworkFromPicture(cacheKey, parsed.picture);
      }

      return {
        title: parsed.title || fileName,
        artist: parsed.artist || 'Unknown Artist',
        album: parsed.album || 'Unknown Album',
        cover
      };
    } catch {
      return null;
    }
  }

  // Reads metadata (title, artist, album, cover) from a bounded chunk of a file.
  async readChunk(uri, fileName, position, size, cacheKey = uri) {
    const buffer = await this.readByteRange(uri, position, size);
    if (!buffer) return null;
    return this.parseBufferTags(buffer, fileName, cacheKey);
  }

  // Reads ID3v2 / header metadata, extending up to MAX_ID3V2_BYTES only if an ID3v2 header declares a larger tag.
  async readHeaderTags(uri, fileName, cacheKey) {
    const initialBuf = await this.readByteRange(uri, 0, START_CHUNK);
    if (!initialBuf || initialBuf.length === 0) return null;

    let tagBuffer = initialBuf;
    const id3v2Size = getId3v2TotalSize(initialBuf);
    if (id3v2Size > initialBuf.length && id3v2Size <= MAX_ID3V2_BYTES) {
      const remaining = await this.readByteRange(
        uri,
        initialBuf.length,
        id3v2Size - initialBuf.length
      );
      if (remaining && remaining.length > 0) {
        tagBuffer = Buffer.concat([initialBuf, remaining]);
      }
    }

    return this.parseBufferTags(tagBuffer, fileName, cacheKey);
  }

  // Reads ID3v1 metadata from the last 128 bytes of a file.
  async readFromEnd(uri, fileName) {
    try {
      const info = await FS.getInfoAsync(uri);
      if (!info?.exists || !info?.size || info.size < ID3V1_BYTES) return null;

      const pos = info.size - ID3V1_BYTES;
      const tailBuf = await this.readByteRange(uri, pos, ID3V1_BYTES);
      if (!tailBuf || tailBuf.length < ID3V1_BYTES) return null;

      // ID3v1 always begins with ASCII "TAG".
      if (tailBuf[0] !== 0x54 || tailBuf[1] !== 0x41 || tailBuf[2] !== 0x47) {
        return null;
      }

      return this.parseBufferTags(tailBuf, fileName, uri);
    } catch {
      return null;
    }
  }

  // --- Smart Metadata Reading ---
  // Intelligent tag reading: tries header chunk first, falls back to 128-byte ID3v1 tail if artist is missing.
  async getTags(uri, fileName, songId = uri) {
    const cacheKey = songId || uri || fileName;
    // Step 1: Try reading from the start (covers ID3v2 with artwork, MP4, FLAC).
    const startMeta = await this.readHeaderTags(uri, fileName, cacheKey);
    if (startMeta && !this.isMetaIncomplete(startMeta)) return startMeta;

    // Step 2: Try reading the 128-byte ID3v1 tail as fallback for text tags.
    const endMeta = await this.readFromEnd(uri, fileName);
    if (endMeta && !this.isMetaIncomplete(endMeta)) {
      return {
        title: startMeta?.title || endMeta.title || fileName,
        artist: endMeta.artist || 'Unknown Artist',
        album: startMeta?.album || endMeta.album || 'Unknown Album',
        cover: startMeta?.cover || null
      };
    }

    // Step 3: Merge the best data from both attempts, preferring start chunk.
    return {
      title: startMeta?.title || endMeta?.title || fileName,
      artist: startMeta?.artist || endMeta?.artist || 'Unknown Artist',
      album: startMeta?.album || endMeta?.album || 'Unknown Album',
      cover: startMeta?.cover || null
    };
  }

  // Single-flight deduplication so background workers and on-demand scroll never parse the same file concurrently.
  _extractTagsDeduplicated(songId, uri, title) {
    const key = String(songId || uri);
    if (this._inFlightTags.has(key)) {
      return this._inFlightTags.get(key);
    }

    const task = this.getTags(uri, title, songId).finally(() => {
      this._inFlightTags.delete(key);
    });
    this._inFlightTags.set(key, task);
    return task;
  }

  async _persistBatch(batch) {
    if (!batch?.length || !this.db) return;
    if (typeof this.db.saveSongsBatch === 'function') {
      await this.db.saveSongsBatch(batch);
      return;
    }
    for (const item of batch) {
      await this.db.saveSong(item);
    }
  }

  // --- Concurrent Metadata Processing ---
  // Processes metadata for all songs using multiple workers; updates UI progressively and batches DB writes.
  async processMetadatosEnLotes(songs, scanToken = this._scanToken) {
    // Shared index for work distribution among workers.
    let index = 0;
    // Capture scan token to invalidate stale jobs if a new scan starts.
    const token = scanToken;
    // Pending records waiting to be flushed in a single SQLite transaction.
    const pendingDbBatch = [];

    const flushBatch = async (force = false) => {
      if (!force && pendingDbBatch.length < DB_BATCH_SIZE) return;
      if (!pendingDbBatch.length) return;
      const chunk = pendingDbBatch.splice(0, force ? pendingDbBatch.length : DB_BATCH_SIZE);
      await this._persistBatch(chunk).catch(() => {});
    };

    // Worker function: processes songs concurrently.
    const worker = async () => {
      // Keep processing songs until the queue is empty.
      while (index < songs.length) {
        // Atomic increment-and-get to avoid duplicate processing.
        const i = index++;
        const song = songs[i];

        // If a new scan has started, stop this worker to avoid stale processing.
        if (token !== this._scanToken) return;

        // Reuse cached metadata if loadCoverOnDemand already extracted it ahead of this worker.
        let meta = this._metadataCache.get(song.id);
        if (!meta || meta.artist === 'Loading...') {
          meta = await this._extractTagsDeduplicated(song.id, song.uri, song.title);
        }

        // Check again if the scan is still valid.
        if (token !== this._scanToken) return;

        // Merge extracted metadata with fallbacks to original song data.
        const merged = {
          title: meta?.title || song.title,
          artist: meta?.artist || song.artist || 'Unknown Artist',
          album: meta?.album || song.album || 'Unknown Album',
          cover: meta?.cover || (song.cover && !song.cover.startsWith('data:image/') ? song.cover : null)
        };

        // Update the Song object with extracted metadata.
        song.setTitle(merged.title);
        song.setArtist(merged.artist);
        song.setAlbum(merged.album);
        song.setCover(merged.cover);

        // Update Track Player notification if this song is currently playing.
        Song.updateTrackMetadata(song).catch(() => {});

        // Cache metadata in memory for fast subsequent lookups.
        this._metadataCache.set(song.id, merged);

        // Queue payload for batched SQLite transaction.
        pendingDbBatch.push({
          id: song.id,
          title: merged.title,
          artist: merged.artist,
          album: merged.album,
          uri: song.uri,
          duration: song.duration,
          cover: merged.cover
        });

        await flushBatch(false);
        // Update UI with progress.
        this._notifyUpdate();
      }
    };

    try {
      // Start CONCURRENCY number of workers processing in parallel.
      await Promise.all(
        Array.from({ length: CONCURRENCY }, worker)
      );
    } finally {
      await flushBatch(true);
      // Clean up after all workers complete (even if scan was cancelled).
      if (token === this._scanToken) {
        // Mark scan as complete.
        this._isScanning = false;
        // Force final UI update.
        this._notifyUpdate(true);
      }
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
        await this._persistBatch(updatedBatch).catch(() => {});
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
      this._migrateLegacyArtworkCache(this.allSongs).catch(() => {});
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
    try {
      // Tier 1: Check in-memory cache first (fastest, <1ms).
      if (this._metadataCache.has(song.id)) {
        const cached = this._metadataCache.get(song.id);
        // Return if cached and not a placeholder.
        if (cached && cached.artist !== 'Loading...') {
          const coverUri = await cacheArtworkFromDataUri(song.id || song.uri, cached.cover);
          if (coverUri !== cached.cover) {
            cached.cover = coverUri;
            song.setCover(coverUri);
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
          const coverUri = await cacheArtworkFromDataUri(song.id || song.uri, dbCached.cover);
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
            this.db?.saveSong({ ...dbCached, cover: coverUri }).catch(() => {});
          }
          return { ...dbCached, cover: coverUri };
        }
      }

      // Tier 3: Extract tags from file (deduplicated with any concurrent scan worker).
      const meta = await this._extractTagsDeduplicated(song.id, song.uri, song.title);

      // Merge extracted metadata with fallbacks.
      const merged = {
        title: meta?.title || song.title,
        artist: meta?.artist || song.artist || 'Unknown Artist',
        album: meta?.album || song.album || 'Unknown Album',
        cover: meta?.cover || (song.cover && !song.cover.startsWith('data:image/') ? song.cover : null)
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
        this.db?.saveSong(result).catch(() => {});
      }

      return result;
    } catch (e) {
      // Log error and return null on failure.
      console.warn("Error en loadCoverOnDemand:", e);
      return null;
    }
  }

}

