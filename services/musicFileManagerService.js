import { NativeModules, Platform } from 'react-native';

const nativeManager = NativeModules.MusicFileManager;
const PAGE_SIZE = 100;
const CACHE_TTL_MS = 10000;
const MAX_CACHED_DIRECTORIES = 20;
const directoryCache = new Map();
const directoryLoads = new Map();
let cacheGeneration = 0;

function requireAndroidManager() {
  if (Platform.OS !== 'android' || !nativeManager) {
    throw new Error('The music file manager is available on Android only.');
  }
  return nativeManager;
}

function invalidateDirectoryCache() {
  cacheGeneration += 1;
  directoryCache.clear();
  directoryLoads.clear();
}

function cacheDirectory(uri, entries) {
  directoryCache.delete(uri);
  directoryCache.set(uri, { entries, loadedAt: Date.now() });
  if (directoryCache.size > MAX_CACHED_DIRECTORIES) {
    directoryCache.delete(directoryCache.keys().next().value);
  }
}

const musicFileManagerService = {
  async listDirectory(uri, {
    offset = 0,
    limit = PAGE_SIZE,
    query = '',
    sort = 'name',
    refresh = false,
    metadataByUri,
  } = {}) {
    let cached = directoryCache.get(uri);
    if (refresh || !cached || Date.now() - cached.loadedAt > CACHE_TTL_MS) {
      let pending = directoryLoads.get(uri);
      if (!pending) {
        const generation = cacheGeneration;
        const request = requireAndroidManager().listDirectory(uri)
          .then(entries => {
            const normalized = Array.isArray(entries) ? entries : [];
            if (generation === cacheGeneration) {
              cacheDirectory(uri, normalized);
            }
            return normalized;
          })
          .finally(() => {
            if (directoryLoads.get(uri) === request) directoryLoads.delete(uri);
          });
        directoryLoads.set(uri, request);
        pending = request;
      }
      const entries = await pending;
      cached = { entries, loadedAt: Date.now() };
    }

    const normalizedQuery = String(query).trim().toLocaleLowerCase();
    const filtered = cached.entries.filter(entry => {
      if (!normalizedQuery) return true;
      const metadata = metadataByUri?.get(entry.uri);
      return [entry.name, metadata?.title, metadata?.artist, metadata?.album]
        .some(value => String(value || '').toLocaleLowerCase().includes(normalizedQuery));
    });
    filtered.sort((left, right) => {
      if (left.isDirectory !== right.isDirectory) return left.isDirectory ? -1 : 1;
      if (sort === 'newest') return (Number(right.lastModified) || 0) - (Number(left.lastModified) || 0)
        || String(left.name).localeCompare(String(right.name));
      if (sort === 'largest') return (Number(right.size) || 0) - (Number(left.size) || 0)
        || String(left.name).localeCompare(String(right.name));
      return String(left.name).localeCompare(String(right.name));
    });

    const start = Math.max(0, Number(offset) || 0);
    const pageSize = Math.max(1, Number(limit) || PAGE_SIZE);
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      hasMore: start + pageSize < filtered.length,
    };
  },

  invalidateDirectoryCache,

  async getFileInfo(uri) {
    return requireAndroidManager().getFileInfo(uri);
  },

  async createFolder(parentUri, name) {
    const result = await requireAndroidManager().createFolder(parentUri, name);
    invalidateDirectoryCache();
    return result;
  },

  async renameFile(uri, parentUri, name) {
    const result = await requireAndroidManager().renameFile(uri, parentUri, name);
    invalidateDirectoryCache();
    return result;
  },

  async moveFile(uri, sourceParentUri, targetParentUri) {
    const result = await requireAndroidManager().moveFile(uri, sourceParentUri, targetParentUri);
    invalidateDirectoryCache();
    return result;
  },

  async deleteFile(uri) {
    const result = await requireAndroidManager().deleteFile(uri);
    invalidateDirectoryCache();
    return result;
  },

  async readMp3Metadata(uri) {
    return requireAndroidManager().readMp3Metadata(uri);
  },

  async writeMp3Metadata(uri, metadata, artworkUri) {
    const result = await requireAndroidManager().writeMp3Metadata(
      uri,
      metadata.title,
      metadata.artist,
      metadata.album,
      artworkUri || null
    );
    invalidateDirectoryCache();
    return result;
  },
};

export default musicFileManagerService;
