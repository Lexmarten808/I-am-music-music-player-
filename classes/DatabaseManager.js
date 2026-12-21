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
      const createSongs = `CREATE TABLE IF NOT EXISTS songs (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT,
        artist TEXT,
        album TEXT,
        uri TEXT,
        duration REAL,
        cover TEXT
      );`;
      const createExclusions = `CREATE TABLE IF NOT EXISTS library_exclusions (
        uri TEXT PRIMARY KEY NOT NULL
      );`;
      const createPlaylists = `CREATE TABLE IF NOT EXISTS playlists (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        is_system INTEGER NOT NULL DEFAULT 0
      );`;
      const createPlaylistSongs = `CREATE TABLE IF NOT EXISTS playlist_songs (
        playlist_id TEXT NOT NULL,
        song_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, song_id),
        UNIQUE (playlist_id, position),
        FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
        FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
      );`;
      const createPlaybackState = `CREATE TABLE IF NOT EXISTS playback_state (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        playlist_id TEXT,
        queue_song_ids TEXT NOT NULL DEFAULT '[]',
        current_song_id TEXT,
        is_shuffle INTEGER NOT NULL DEFAULT 0,
        repeat_mode TEXT NOT NULL DEFAULT 'off',
        updated_at INTEGER NOT NULL
      );`;
      const createAppSettings = `CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );`;
      const createPlaylistOrderIndex = `CREATE INDEX IF NOT EXISTS
        idx_playlist_songs_order ON playlist_songs(playlist_id, position);`;
      const seedFavorites = `INSERT OR IGNORE INTO playlists
        (id, name, created_at, is_system) VALUES ('favorites', 'Favorites', 0, 1);`;
      const schemaStatements = [
        createSongs,
        createExclusions,
        createPlaylists,
        createPlaylistSongs,
        createPlaybackState,
        createAppSettings,
        createPlaylistOrderIndex,
        seedFavorites,
      ];

      // Enable WAL mode when supported to improve concurrent read/write throughput.
      if (typeof this.db.execAsync === 'function') {
        try {
          await this.db.execAsync(
            'PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;'
          );
        } catch (error) {
          console.warn('SQLite optimization pragma failed:', error);
        }
      } else if (typeof this.db.runAsync === 'function') {
        await this.db.runAsync('PRAGMA foreign_keys = ON;', []);
      }

      // Preferred async API (some wrappers add `runAsync`).
      if (typeof this.db.runAsync === 'function') {
        for (const statement of schemaStatements) {
          await this.db.runAsync(statement, []);
        }
        console.log('Database initialized with runAsync');
        this.isPersistent = true;
        return true;
      }

      // Alternative async exec API.
      if (typeof this.db.execAsync === 'function') {
        await this.db.execAsync(schemaStatements.join('\n'));
        console.log('Database initialized with execAsync');
        this.isPersistent = true;
        return true;
      }

      // Classic callback-based transaction API from expo-sqlite.
      if (this.db.transaction) {
        await new Promise((res, rej) => this.db.transaction(
          tx => {
            for (const statement of schemaStatements) {
              tx.executeSql(statement);
            }
          },
          rej,
          () => res(true)
        ));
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

  async _runTransaction(task) {
    if (typeof this.db.withExclusiveTransactionAsync === 'function') {
      return this.db.withExclusiveTransactionAsync(task);
    }
    if (typeof this.db.withTransactionAsync === 'function') {
      return this.db.withTransactionAsync(() => task(this.db));
    }
    if (typeof this.db.transaction === 'function') {
      return new Promise((resolve, reject) => {
        this.db.transaction(
          tx => task({
            runAsync: (sql, params = []) => new Promise((res, rej) =>
              tx.executeSql(sql, params, () => res(true), (_, error) => rej(error))
            ),
            getAllAsync: (sql, params = []) => new Promise((res, rej) =>
              tx.executeSql(
                sql,
                params,
                (_, result) => {
                  const rows = [];
                  for (let i = 0; i < result.rows.length; i++) rows.push(result.rows.item(i));
                  res(rows);
                },
                (_, error) => rej(error)
              )
            ),
          }),
          reject,
          resolve
        );
      });
    }
    throw new Error('SQLite transactions are unavailable');
  }

  async _runOnTransaction(tx, sql, params = []) {
    if (typeof tx.runAsync === 'function') {
      return tx.runAsync(sql, params);
    }
    if (typeof tx.execAsync === 'function') {
      return tx.execAsync(sql, params);
    }
    if (typeof tx.executeSql === 'function') {
      return new Promise((resolve, reject) =>
        tx.executeSql(sql, params, () => resolve(true), (_, error) => reject(error))
      );
    }
    throw new Error('No usable SQLite transaction write API');
  }

  async _queryOnTransaction(tx, sql, params = []) {
    if (typeof tx.getAllAsync === 'function') {
      return tx.getAllAsync(sql, params);
    }
    if (typeof tx.executeSql === 'function') {
      return new Promise((resolve, reject) =>
        tx.executeSql(
          sql,
          params,
          (_, result) => {
            const rows = [];
            for (let i = 0; i < result.rows.length; i++) rows.push(result.rows.item(i));
            resolve(rows);
          },
          (_, error) => reject(error)
        )
      );
    }
    throw new Error('No usable SQLite transaction read API');
  }

  async _queryAll(sql, params = []) {
    await this._ensureReady();
    if (typeof this.db.getAllAsync === 'function') {
      return this.db.getAllAsync(sql, params);
    }
    if (typeof this.db.execAsync === 'function') {
      const result = await this.db.execAsync(sql, params);
      if (result?.rows && typeof result.rows.length === 'number') {
        const rows = [];
        for (let i = 0; i < result.rows.length; i++) rows.push(result.rows.item(i));
        return rows;
      }
      if (Array.isArray(result)) {
        const first = result[0];
        if (first?.rows && typeof first.rows.length === 'number') {
          const rows = [];
          for (let i = 0; i < first.rows.length; i++) rows.push(first.rows.item(i));
          return rows;
        }
        if (Array.isArray(first)) return first;
      }
      return [];
    }
    if (typeof this.db.transaction === 'function') {
      return this._queryOnTransaction(this.db, sql, params);
    }
    throw new Error('No usable SQLite read API');
  }

  async _normalizePlaylistOrder(tx, playlistId) {
    const rows = await this._queryOnTransaction(
      tx,
      'SELECT song_id FROM playlist_songs WHERE playlist_id = ? ORDER BY position, song_id',
      [playlistId]
    );
    for (let index = 0; index < rows.length; index++) {
      await this._runOnTransaction(
        tx,
        'UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?',
        [-(index + 1), playlistId, rows[index].song_id]
      );
    }
    for (let index = 0; index < rows.length; index++) {
      await this._runOnTransaction(
        tx,
        'UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?',
        [index, playlistId, rows[index].song_id]
      );
    }
  }

  async _updateSavedQueueSongId(tx, oldId, newId) {
    const rows = await this._queryOnTransaction(
      tx,
      'SELECT queue_song_ids, current_song_id FROM playback_state WHERE id = 1'
    );
    if (!rows.length) return;
    let queueSongIds;
    try {
      queueSongIds = JSON.parse(rows[0].queue_song_ids || '[]');
    } catch (error) {
      throw new Error(`Saved playback queue could not be updated: ${error.message}`);
    }
    const nextIds = Array.from(new Set(
      (Array.isArray(queueSongIds) ? queueSongIds : [])
        .map(String)
        .filter(id => id !== oldId || newId)
        .map(id => id === oldId ? newId : id)
    ));
    const currentSongId = rows[0].current_song_id === oldId
      ? newId
      : rows[0].current_song_id;
    await this._runOnTransaction(
      tx,
      'UPDATE playback_state SET queue_song_ids = ?, current_song_id = ?, updated_at = ? WHERE id = 1',
      [JSON.stringify(nextIds), currentSongId, Date.now()]
    );
  }

  async migrateLegacyPlaylists(legacyPlaylists = []) {
    await this._ensureReady();
    const legacy = Array.isArray(legacyPlaylists) ? legacyPlaylists : [];
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      const markers = await this._queryOnTransaction(
        tx,
        'SELECT value FROM app_settings WHERE key = ?',
        ['legacy_playlists_v1_migrated']
      );
      await this._runOnTransaction(
        tx,
        `INSERT OR IGNORE INTO playlists (id, name, created_at, is_system)
         VALUES ('favorites', 'Favorites', 0, 1)`
      );
      if (markers.length) return false;

      for (const playlist of legacy) {
        const id = String(playlist?.id || '').trim();
        const name = String(playlist?.name || '').trim();
        if (!id || !name) continue;
        await this._runOnTransaction(
          tx,
          'INSERT OR IGNORE INTO playlists (id, name, created_at, is_system) VALUES (?, ?, ?, ?)',
          [id, name, Number(playlist.createdAt) || Date.now(), id === 'favorites' ? 1 : 0]
        );
        const songIds = Array.isArray(playlist.songIds) ? playlist.songIds : [];
        for (let position = 0; position < songIds.length; position++) {
          const songId = String(songIds[position] || '');
          if (!songId) continue;
          await this._runOnTransaction(
            tx,
            `INSERT OR IGNORE INTO playlist_songs (playlist_id, song_id, position)
             SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM songs WHERE id = ?)`,
            [id, songId, position, songId]
          );
        }
        await this._normalizePlaylistOrder(tx, id);
      }

      await this._runOnTransaction(
        tx,
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)',
        ['legacy_playlists_v1_migrated', '1']
      );
      return true;
    }));
  }

  async getPlaylists() {
    const rows = await this._queryAll(
      `SELECT p.id, p.name, p.created_at, p.is_system,
              ps.song_id, ps.position
       FROM playlists p
       LEFT JOIN playlist_songs ps ON ps.playlist_id = p.id
       ORDER BY p.is_system DESC, p.created_at, p.id, ps.position, ps.song_id`
    );
    const playlists = new Map();
    for (const row of rows) {
      let playlist = playlists.get(row.id);
      if (!playlist) {
        playlist = {
          id: row.id,
          name: row.name,
          createdAt: Number(row.created_at) || 0,
          isSystem: !!row.is_system,
          songIds: [],
        };
        playlists.set(row.id, playlist);
      }
      if (row.song_id != null) playlist.songIds.push(String(row.song_id));
    }
    return Array.from(playlists.values());
  }

  async getSongPlaylistMembership(songId) {
    const rows = await this._queryAll(
      'SELECT playlist_id, position FROM playlist_songs WHERE song_id = ? ORDER BY playlist_id',
      [String(songId)]
    );
    return rows.map(row => ({
      playlistId: String(row.playlist_id),
      position: Number(row.position) || 0,
    }));
  }

  async createPlaylist(name) {
    await this._ensureReady();
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new TypeError('Enter a playlist name.');
    const now = Date.now();
    const id = `pl_${now}_${Math.random().toString(36).slice(2, 8)}`;
    return this._enqueueWrite(async () => {
      await this._runTransaction(tx => this._runOnTransaction(
        tx,
        'INSERT INTO playlists (id, name, created_at, is_system) VALUES (?, ?, ?, 0)',
        [id, trimmed, now]
      ));
      return { id, name: trimmed, createdAt: now, isSystem: false, songIds: [] };
    });
  }

  async renamePlaylist(playlistId, name) {
    await this._ensureReady();
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new TypeError('Enter a playlist name.');
    if (playlistId === 'favorites') throw new Error('Favorites cannot be renamed.');
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      const result = await this._runOnTransaction(
        tx,
        'UPDATE playlists SET name = ? WHERE id = ? AND is_system = 0',
        [trimmed, playlistId]
      );
      if (result?.changes === 0) throw new Error('The playlist no longer exists.');
      return true;
    }));
  }

  async deletePlaylist(playlistId) {
    await this._ensureReady();
    if (!playlistId || playlistId === 'favorites') {
      throw new Error('Favorites cannot be deleted.');
    }
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._runOnTransaction(tx, 'DELETE FROM playlist_songs WHERE playlist_id = ?', [playlistId]);
      await this._runOnTransaction(tx, 'DELETE FROM playlists WHERE id = ? AND is_system = 0', [playlistId]);
      await this._runOnTransaction(
        tx,
        `UPDATE playback_state
         SET playlist_id = NULL, queue_song_ids = '[]', current_song_id = NULL,
             is_shuffle = 0, repeat_mode = 'off', updated_at = ?
         WHERE id = 1 AND playlist_id = ?`,
        [Date.now(), playlistId]
      );
      return true;
    }));
  }

  async addSongToPlaylist(playlistId, songId) {
    await this._ensureReady();
    if (!playlistId || !songId) throw new TypeError('A playlist and song are required.');
    const id = String(songId);
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._addSongToPlaylistOnTransaction(tx, playlistId, id);
      return true;
    }));
  }

  async _addSongToPlaylistOnTransaction(tx, playlistId, songId) {
    const playlist = await this._queryOnTransaction(
      tx,
      'SELECT id FROM playlists WHERE id = ?',
      [playlistId]
    );
    if (!playlist.length) throw new Error('The playlist no longer exists.');
    const song = await this._queryOnTransaction(
      tx,
      'SELECT id FROM songs WHERE id = ?',
      [songId]
    );
    if (!song.length) throw new Error('This song is no longer in the music library.');
    await this._runOnTransaction(
      tx,
      `INSERT OR IGNORE INTO playlist_songs (playlist_id, song_id, position)
       SELECT ?, ?, COALESCE(MAX(position), -1) + 1
       FROM playlist_songs WHERE playlist_id = ?`,
      [playlistId, songId, playlistId]
    );
  }

  async addSongsToPlaylist(playlistId, songIds) {
    await this._ensureReady();
    if (!Array.isArray(songIds)) throw new TypeError('A list of songs is required.');
    const uniqueIds = Array.from(new Set(songIds.map(String)));
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      for (const songId of uniqueIds) {
        await this._addSongToPlaylistOnTransaction(tx, playlistId, songId);
      }
      return true;
    }));
  }

  async toggleSongInPlaylist(playlistId, songId) {
    await this._ensureReady();
    const id = String(songId);
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      const membership = await this._queryOnTransaction(
        tx,
        'SELECT song_id FROM playlist_songs WHERE playlist_id = ? AND song_id = ?',
        [playlistId, id]
      );
      if (membership.length) {
        await this._runOnTransaction(
          tx,
          'DELETE FROM playlist_songs WHERE playlist_id = ? AND song_id = ?',
          [playlistId, id]
        );
        await this._normalizePlaylistOrder(tx, playlistId);
        return false;
      }
      await this._addSongToPlaylistOnTransaction(tx, playlistId, id);
      return true;
    }));
  }

  async removeSongFromPlaylist(playlistId, songId) {
    await this._ensureReady();
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._runOnTransaction(
        tx,
        'DELETE FROM playlist_songs WHERE playlist_id = ? AND song_id = ?',
        [playlistId, String(songId)]
      );
      await this._normalizePlaylistOrder(tx, playlistId);
      return true;
    }));
  }

  async reorderPlaylistSongs(playlistId, songIds) {
    await this._ensureReady();
    if (!Array.isArray(songIds)) throw new TypeError('A playlist order is required.');
    const requestedIds = songIds.map(String);
    if (new Set(requestedIds).size !== requestedIds.length) {
      throw new Error('A song can only appear once in a playlist.');
    }
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      const rows = await this._queryOnTransaction(
        tx,
        'SELECT song_id FROM playlist_songs WHERE playlist_id = ? ORDER BY position, song_id',
        [playlistId]
      );
      const existingIds = rows.map(row => String(row.song_id));
      if (existingIds.length !== requestedIds.length ||
        existingIds.some(id => !requestedIds.includes(id))
      ) {
        throw new Error('The playlist changed before its order could be saved. Refresh and retry.');
      }
      for (let index = 0; index < existingIds.length; index++) {
        await this._runOnTransaction(
          tx,
          'UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?',
          [-(index + 1), playlistId, existingIds[index]]
        );
      }
      for (let index = 0; index < requestedIds.length; index++) {
        await this._runOnTransaction(
          tx,
          'UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?',
          [index, playlistId, requestedIds[index]]
        );
      }
      return true;
    }));
  }

  async getPlaybackQueueState() {
    const rows = await this._queryAll(
      'SELECT playlist_id, queue_song_ids, current_song_id, is_shuffle, repeat_mode FROM playback_state WHERE id = 1'
    );
    if (!rows.length) return null;
    let queueSongIds;
    try {
      queueSongIds = JSON.parse(rows[0].queue_song_ids || '[]');
    } catch (error) {
      throw new Error(`Saved playback queue is invalid: ${error.message}`);
    }
    return {
      playlistId: rows[0].playlist_id || null,
      queueSongIds: Array.isArray(queueSongIds) ? queueSongIds.map(String) : [],
      currentSongId: rows[0].current_song_id || null,
      isShuffle: !!rows[0].is_shuffle,
      repeatMode: ['off', 'all', 'one'].includes(rows[0].repeat_mode) ? rows[0].repeat_mode : 'off',
    };
  }

  async savePlaybackQueueState(state) {
    await this._ensureReady();
    const queueSongIds = Array.from(new Set((state?.queueSongIds || []).map(String)));
    const repeatMode = ['off', 'all', 'one'].includes(state?.repeatMode)
      ? state.repeatMode
      : 'off';
    return this._enqueueWrite(() => this._runTransaction(tx => this._runOnTransaction(
      tx,
      `INSERT OR REPLACE INTO playback_state
       (id, playlist_id, queue_song_ids, current_song_id, is_shuffle, repeat_mode, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?)`,
      [
        state?.playlistId || null,
        JSON.stringify(queueSongIds),
        state?.currentSongId || null,
        state?.isShuffle ? 1 : 0,
        repeatMode,
        Date.now(),
      ]
    )));
  }

  async moveSongUri(oldUri, newUri) {
    await this._ensureReady();
    if (!oldUri || !newUri) throw new TypeError('Both song URIs are required');
    if (oldUri === newUri) return true;

    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._runOnTransaction(
        tx,
        `INSERT INTO songs (id, title, artist, album, uri, duration, cover)
         SELECT ?, title, artist, album, ?, duration, cover FROM songs WHERE id = ?
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           artist = excluded.artist,
           album = excluded.album,
           uri = excluded.uri,
           duration = excluded.duration,
           cover = excluded.cover`,
        [newUri, newUri, oldUri]
      );
      await this._runOnTransaction(
        tx,
        `UPDATE playlist_songs
         SET song_id = ?
         WHERE song_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM playlist_songs existing
             WHERE existing.playlist_id = playlist_songs.playlist_id
               AND existing.song_id = ?
           )`,
        [newUri, oldUri, newUri]
      );
      await this._runOnTransaction(tx, 'DELETE FROM playlist_songs WHERE song_id = ?', [oldUri]);
      await this._updateSavedQueueSongId(tx, oldUri, newUri);
      await this._runOnTransaction(tx, 'DELETE FROM songs WHERE id = ?', [oldUri]);
      await this._runOnTransaction(
        tx,
        'INSERT OR IGNORE INTO library_exclusions (uri) SELECT ? WHERE EXISTS (SELECT 1 FROM library_exclusions WHERE uri = ?)',
        [newUri, oldUri]
      );
      await this._runOnTransaction(
        tx,
        'DELETE FROM library_exclusions WHERE uri = ?',
        [oldUri]
      );
      return true;
    }));
  }

  async deleteSong(id) {
    await this._ensureReady();
    if (!id) throw new TypeError('A song ID is required');
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._runOnTransaction(tx, 'DELETE FROM playlist_songs WHERE song_id = ?', [id]);
      await this._updateSavedQueueSongId(tx, String(id), null);
      await this._runOnTransaction(tx, 'DELETE FROM songs WHERE id = ?', [id]);
      return true;
    }));
  }

  async restoreDeletedSong(song, memberships = [], playbackState = null) {
    await this._ensureReady();
    if (!song?.id) throw new TypeError('A saved song record is required.');
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._runOnTransaction(
        tx,
        `INSERT INTO songs (id, title, artist, album, uri, duration, cover)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           artist = excluded.artist,
           album = excluded.album,
           uri = excluded.uri,
           duration = excluded.duration,
           cover = excluded.cover`,
        toSongParams(song)
      );

      for (const membership of memberships) {
        const playlistId = String(membership?.playlistId || '');
        if (!playlistId) continue;
        const playlist = await this._queryOnTransaction(
          tx,
          'SELECT id FROM playlists WHERE id = ?',
          [playlistId]
        );
        if (!playlist.length) continue;

        const existing = await this._queryOnTransaction(
          tx,
          'SELECT song_id FROM playlist_songs WHERE playlist_id = ? ORDER BY position, song_id',
          [playlistId]
        );
        if (existing.some(row => String(row.song_id) === String(song.id))) continue;

        const insertionIndex = Math.max(
          0,
          Math.min(Number(membership.position) || 0, existing.length)
        );
        for (let index = 0; index < existing.length; index++) {
          await this._runOnTransaction(
            tx,
            'UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?',
            [-(index + 1), playlistId, existing[index].song_id]
          );
        }
        for (let index = 0; index < existing.length; index++) {
          await this._runOnTransaction(
            tx,
            'UPDATE playlist_songs SET position = ? WHERE playlist_id = ? AND song_id = ?',
            [index >= insertionIndex ? index + 1 : index, playlistId, existing[index].song_id]
          );
        }
        await this._runOnTransaction(
          tx,
          'INSERT INTO playlist_songs (playlist_id, song_id, position) VALUES (?, ?, ?)',
          [playlistId, String(song.id), insertionIndex]
        );
      }

      if (playbackState) {
        const queueSongIds = Array.from(new Set(
          (playbackState.queueSongIds || []).map(String)
        ));
        await this._runOnTransaction(
          tx,
          `INSERT OR REPLACE INTO playback_state
           (id, playlist_id, queue_song_ids, current_song_id, is_shuffle, repeat_mode, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?)`,
          [
            playbackState.playlistId || null,
            JSON.stringify(queueSongIds),
            playbackState.currentSongId || null,
            playbackState.isShuffle ? 1 : 0,
            ['off', 'all', 'one'].includes(playbackState.repeatMode)
              ? playbackState.repeatMode
              : 'off',
            Date.now(),
          ]
        );
      }
      return true;
    }));
  }

  async removeSongFromLibrary(id, uri) {
    await this._ensureReady();
    if (!id || !uri) throw new TypeError('A song ID and URI are required');
    return this._enqueueWrite(() => this._runTransaction(async tx => {
      await this._runOnTransaction(
        tx,
        'INSERT OR IGNORE INTO library_exclusions (uri) VALUES (?)',
        [uri]
      );
      await this._runOnTransaction(tx, 'DELETE FROM playlist_songs WHERE song_id = ?', [id]);
      await this._updateSavedQueueSongId(tx, String(id), null);
      await this._runOnTransaction(tx, 'DELETE FROM songs WHERE id = ?', [id]);
      return true;
    }));
  }

  async getExcludedSongUris() {
    await this._ensureReady();
    if (typeof this.db.getAllAsync === 'function') {
      const rows = await this.db.getAllAsync('SELECT uri FROM library_exclusions');
      return rows.map(row => row.uri);
    }
    if (typeof this.db.transaction === 'function') {
      return new Promise((resolve, reject) =>
        this.db.transaction(tx =>
          tx.executeSql(
            'SELECT uri FROM library_exclusions',
            [],
            (_, result) => {
              const uris = [];
              for (let i = 0; i < result.rows.length; i++) {
                uris.push(result.rows.item(i).uri);
              }
              resolve(uris);
            },
            (_, error) => reject(error)
          )
        )
      );
    }
    throw new Error('No usable SQLite read API');
  }
}
