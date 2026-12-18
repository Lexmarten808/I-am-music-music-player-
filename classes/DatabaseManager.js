import * as SQLite from 'expo-sqlite';

const UPSERT_SONG_SQL =
  `INSERT INTO songs (id, title, artist, album, uri, duration, cover)
   VALUES (?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(id) DO UPDATE SET
     title = CASE
       WHEN excluded.title IS NOT NULL AND TRIM(excluded.title) <> ''
         AND LOWER(excluded.title) NOT IN ('unknown title', 'unkwown title', 'loading...')
         THEN excluded.title
       WHEN songs.title IS NULL OR TRIM(songs.title) = '' THEN excluded.title
       ELSE songs.title
     END,
     artist = CASE
       WHEN excluded.artist IS NOT NULL AND TRIM(excluded.artist) <> ''
         AND LOWER(excluded.artist) NOT IN ('unknown artist', 'loading...')
         THEN excluded.artist
       WHEN songs.artist IS NULL OR TRIM(songs.artist) = '' THEN excluded.artist
       ELSE songs.artist
     END,
     album = CASE
       WHEN excluded.album IS NOT NULL AND TRIM(excluded.album) <> ''
         AND LOWER(excluded.album) NOT IN ('unknown album', 'loading...')
         THEN excluded.album
       WHEN songs.album IS NULL OR TRIM(songs.album) = '' THEN excluded.album
       ELSE songs.album
     END,
     uri = CASE
       WHEN excluded.uri IS NOT NULL AND TRIM(excluded.uri) <> '' THEN excluded.uri
       ELSE songs.uri
     END,
     duration = CASE
       WHEN excluded.duration > 0 THEN excluded.duration
       ELSE songs.duration
     END,
     cover = CASE
       WHEN excluded.cover IS NOT NULL AND TRIM(excluded.cover) <> '' THEN excluded.cover
       ELSE songs.cover
     END;`;

function toSongRecord(song) {
  return {
    id: String(song.id || song.uri || `id_${Date.now()}`),
    title: String(song.title || 'Unknown Title'),
    artist: String(song.artist || 'Unknown Artist'),
    album: String(song.album || 'Unknown Album'),
    uri: String(song.uri || ''),
    duration: Number(song.duration || 0),
    cover: song.cover || null,
  };
}

function toSongParams(song) {
  const record = toSongRecord(song);
  return [
    record.id,
    record.title,
    record.artist,
    record.album,
    record.uri,
    record.duration,
    record.cover,
  ];
}

// Helper that abstracts opening the SQLite database across different runtimes.
// Some SDKs provide `openDatabaseAsync`, others only `openDatabase`.
async function openDatabase(databaseName) {
  const options = { useNewConnection: true };
  if (typeof SQLite.openDatabaseAsync === 'function') {
    return await SQLite.openDatabaseAsync(databaseName, options);
  }
  if (typeof SQLite.openDatabase === 'function') {
    return SQLite.openDatabase(databaseName, options);
  }
  throw new Error('No compatible SQLite open function found');
}

// DatabaseManager: persistent storage wrapper around expo-sqlite.
// Responsibilities:
// - Initialize the songs table and expose initialization status.
// - Provide `saveSong`, `saveSongsBatch`, `getAllSongs`, and `getSongById`.
// - Propagate persistence failures rather than hiding them behind volatile storage.
export default class DatabaseManager {
  constructor() {
    // The underlying persistent SQLite handle.
    this.db = null;
    this.initializationError = null;
    this.isPersistent = false;
    // Serialized queue for write operations to prevent transaction contention.
    this._writeQueue = Promise.resolve();
    // Promise that resolves when initialization completes.
    this._ready = this._init();
  }

  _enqueueWrite(task) {
    const run = this._writeQueue.then(task, task);
    this._writeQueue = run.catch(() => {});
    return run;
  }

  async _ensureReady() {
    const initialized = await this._ready;
    if (initialized && this.db) return;

    const error = new Error(
      'SQLite is unavailable; music library data was not persisted.'
    );
    if (this.initializationError) error.cause = this.initializationError;
    throw error;
  }

  async getPersistenceStatus() {
    const initialized = await this._ready;
    return {
      ready: initialized,
      persistent: initialized && !!this.db,
      error: this.initializationError?.message || null,
    };
  }

  // Initialize the persistent DB and create the `songs` table.
  async _init() {
    try {
      this.db = await openDatabase('music_player.db');
      const create = `CREATE TABLE IF NOT EXISTS songs (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT,
        artist TEXT,
        album TEXT,
        uri TEXT,
        duration REAL,
        cover TEXT
      );`;

      // Enable WAL mode when supported to improve concurrent read/write throughput.
      if (typeof this.db.execAsync === 'function') {
        try {
          await this.db.execAsync('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
        } catch (error) {
          console.warn('SQLite optimization pragma failed:', error);
        }
      }

      // Preferred async API (some wrappers add `runAsync`).
      if (typeof this.db.runAsync === 'function') {
        await this.db.runAsync(create, []);
        console.log('Database initialized with runAsync');
        this.isPersistent = true;
        return true;
      }

      // Alternative async exec API.
      if (typeof this.db.execAsync === 'function') {
        await this.db.execAsync(create);
        console.log('Database initialized with execAsync');
        this.isPersistent = true;
        return true;
      }

      // Classic callback-based transaction API from expo-sqlite.
      if (this.db.transaction) {
        await new Promise((res, rej) =>
          this.db.transaction(tx => tx.executeSql(create, [], () => res(true), (_, err) => rej(err)))
        );
        console.log('Database initialized with transaction/executeSql');
        this.isPersistent = true;
        return true;
      }

      throw new Error('No usable DB init API');
    } catch (error) {
      this.initializationError = error;
      this.isPersistent = false;
      console.error('SQLite initialization failed; persistence unavailable:', error);
      return false;
    }
  }

  async _writeSingleSong(song) {
    const params = toSongParams(song);

    if (typeof this.db.runAsync === 'function') {
      await this.db.runAsync(UPSERT_SONG_SQL, params);
      return;
    }

    if (typeof this.db.execAsync === 'function') {
      await this.db.execAsync(UPSERT_SONG_SQL, params);
      return;
    }

    if (this.db.transaction) {
      await new Promise((res, rej) =>
        this.db.transaction(tx =>
          tx.executeSql(UPSERT_SONG_SQL, params, () => res(true), (_, err) => rej(err))
        )
      );
      return;
    }

    throw new Error('No usable DB write API');
  }

  // Save or update a single song record in persistent SQLite storage.
  async saveSong(song) {
    await this._ensureReady();
    if (!song) throw new TypeError('Cannot persist an empty song record');

    return this._enqueueWrite(async () => {
      try {
        await this._writeSingleSong(song);
        return true;
      } catch (error) {
        console.error('DB Save Error:', error && (error.message || error));
        throw error;
      }
    });
  }

  // Save or update multiple song records in a single SQLite transaction.
  async saveSongsBatch(songs) {
    await this._ensureReady();
    const validSongs = Array.isArray(songs) ? songs.filter(Boolean) : [];
    if (!validSongs.length) return true;

    return this._enqueueWrite(async () => {
      try {
        if (typeof this.db.withExclusiveTransactionAsync === 'function') {
          await this.db.withExclusiveTransactionAsync(async (txn) => {
            if (typeof txn.prepareAsync === 'function') {
              const stmt = await txn.prepareAsync(UPSERT_SONG_SQL);
              try {
                for (const song of validSongs) {
                  await stmt.executeAsync(toSongParams(song));
                }
              } finally {
                await stmt.finalizeAsync();
              }
            } else {
              for (const song of validSongs) {
                await txn.runAsync(UPSERT_SONG_SQL, toSongParams(song));
              }
            }
          });
          return true;
        }

        if (typeof this.db.withTransactionAsync === 'function') {
          await this.db.withTransactionAsync(async () => {
            if (typeof this.db.prepareAsync === 'function') {
              const stmt = await this.db.prepareAsync(UPSERT_SONG_SQL);
              try {
                for (const song of validSongs) {
                  await stmt.executeAsync(toSongParams(song));
                }
              } finally {
                await stmt.finalizeAsync();
              }
            } else {
              for (const song of validSongs) {
                await this.db.runAsync(UPSERT_SONG_SQL, toSongParams(song));
              }
            }
          });
          return true;
        }

        if (this.db.transaction) {
          await new Promise((res, rej) =>
            this.db.transaction(
              tx => {
                for (const song of validSongs) {
                  tx.executeSql(UPSERT_SONG_SQL, toSongParams(song));
                }
              },
              err => rej(err),
              () => res(true)
            )
          );
          return true;
        }

        for (const song of validSongs) {
          await this._writeSingleSong(song);
        }
        return true;
      } catch (error) {
        console.error('DB Batch Save Error:', error && (error.message || error));
        throw error;
      }
    });
  }

  // Retrieve all songs from persistent SQLite storage.
  async getAllSongs() {
    await this._ensureReady();
    try {
      // If DB wrapper provides a helper, use it.
      if (typeof this.db.getAllAsync === 'function') {
        return await this.db.getAllAsync('SELECT * FROM songs');
      }

      // Exec style (may return different shapes depending on wrapper).
      if (typeof this.db.execAsync === 'function') {
        const res = await this.db.execAsync('SELECT * FROM songs');
        if (!res) return [];

        // Handle several possible return shapes (rows object, array of rows, etc.).
        if (res.rows && typeof res.rows.length === 'number') {
          const rows = [];
          for (let i = 0; i < res.rows.length; i++) rows.push(res.rows.item(i));
          return rows;
        }

        if (Array.isArray(res) && res.length > 0) {
          const first = res[0];
          if (first && first.rows && typeof first.rows.length === 'number') {
            const rows = [];
            for (let i = 0; i < first.rows.length; i++) rows.push(first.rows.item(i));
            return rows;
          }
          if (Array.isArray(first)) return first;
        }
      }

      // runAsync may return rows or arrays depending on shim implementation.
      if (typeof this.db.runAsync === 'function') {
        const maybe = await this.db.runAsync('SELECT * FROM songs', []);
        if (Array.isArray(maybe)) return maybe;
        if (maybe && maybe.rows && typeof maybe.rows.length === 'number') {
          const rows = [];
          for (let i = 0; i < maybe.rows.length; i++) rows.push(maybe.rows.item(i));
          return rows;
        }
      }

      // Finally, fallback to callback-based transaction API.
      if (this.db.transaction) {
        const res = await new Promise((res, rej) =>
          this.db.transaction(tx => tx.executeSql('SELECT * FROM songs', [], (_, r) => res(r), (_, e) => rej(e)))
        );
        const rows = [];
        for (let i = 0; i < res.rows.length; i++) rows.push(res.rows.item(i));
        return rows;
      }

      throw new Error('No usable DB read API');
    } catch (error) {
      console.error('Error getting songs:', error);
      throw error;
    }
  }

  // Retrieve a single song by id. Tries multiple APIs and shapes like getAllSongs.
  async getSongById(id) {
    await this._ensureReady();
    try {
      if (typeof this.db.getFirstAsync === 'function') {
        return await this.db.getFirstAsync('SELECT * FROM songs WHERE id = ?', [id]);
      }

      if (typeof this.db.getAllAsync === 'function') {
        const results = await this.db.getAllAsync('SELECT * FROM songs WHERE id = ?', [id]);
        return results && results.length > 0 ? results[0] : null;
      }

      if (typeof this.db.execAsync === 'function') {
        const res = await this.db.execAsync('SELECT * FROM songs WHERE id = ?', [id]);
        if (!res) return null;
        if (res.rows && typeof res.rows.length === 'number' && res.rows.length > 0) {
          return res.rows.item(0);
        }
        if (Array.isArray(res) && res.length > 0) {
          const first = res[0];
          if (first && first.rows && typeof first.rows.length === 'number' && first.rows.length > 0) {
            return first.rows.item(0);
          }
          if (Array.isArray(first) && first.length > 0) return first[0];
        }
      }

      if (typeof this.db.runAsync === 'function') {
        const maybe = await this.db.runAsync('SELECT * FROM songs WHERE id = ?', [id]);
        if (Array.isArray(maybe) && maybe.length > 0) return maybe[0];
        if (maybe && maybe.rows && typeof maybe.rows.length === 'number' && maybe.rows.length > 0) {
          return maybe.rows.item(0);
        }
      }

      if (this.db.transaction) {
        const res = await new Promise((res, rej) =>
          this.db.transaction(tx => tx.executeSql('SELECT * FROM songs WHERE id = ?', [id], (_, r) => res(r), (_, e) => rej(e)))
        );
        if (res.rows.length > 0) return res.rows.item(0);
      }

      return null;
    } catch (error) {
      console.error('Error getting song by id:', error);
      throw error;
    }
  }
}
