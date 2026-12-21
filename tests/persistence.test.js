const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');

function loadDefaultModule(relativePath, mocks) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  const code = babel.transformSync(source, {
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const module = { exports: {} };
  const mockedRequire = name => {
    if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
    throw new Error(`Unexpected dependency in test: ${name}`);
  };
  new Function('require', 'module', 'exports', code)(
    mockedRequire,
    module,
    module.exports
  );
  return module.exports.default;
}

function makeSqlite(rows = new Map(), options = {}) {
  const write = params => {
    if (options.failWrites) throw new Error('test write failure');
    const [id, title, artist, album, uri, duration, cover] = params;
    rows.set(id, { id, title, artist, album, uri, duration, cover });
  };
  const db = {
    runAsync: async () => true,
    withExclusiveTransactionAsync: async callback => callback({
      prepareAsync: async () => ({
        executeAsync: async params => write(params),
        finalizeAsync: async () => {},
      }),
    }),
    getAllAsync: async query => {
      if (query === 'SELECT * FROM songs') return Array.from(rows.values());
      const id = query.params?.[0];
      return rows.has(id) ? [rows.get(id)] : [];
    },
    getFirstAsync: async (_query, params) => rows.get(params[0]) || null,
  };
  return db;
}

function makeDatabaseManager(openDatabaseAsync) {
  const DatabaseManager = loadDefaultModule('classes/DatabaseManager.js', {
    'expo-sqlite': { openDatabaseAsync },
  });
  return new DatabaseManager();
}

const folderUri = 'content://music/tree';
const songUri = 'content://music/tree/song.mp3';
const fingerprintKey = `music_scan_fingerprints:${encodeURIComponent(folderUri)}`;

function makeSongManager({ records = [], storageValues = new Map(), saveSongsBatch } = {}) {
  const songs = new Map(records.map(record => [record.id, { ...record }]));
  const storage = {
    getItem: async key => storageValues.get(key) || null,
    setItem: async (key, value) => storageValues.set(key, value),
  };
  const fileSystem = {
    StorageAccessFramework: {
      readDirectoryAsync: async () => [songUri],
    },
    EncodingType: { Base64: 'base64' },
    getInfoAsync: async () => ({
      exists: true,
      size: 128,
      modificationTime: 500,
    }),
  };
  class FakeSong {
    constructor(values) {
      Object.assign(this, {
        duration: 0,
        cover: null,
      }, values);
    }

    setTitle(value) { this.title = value; }
    setArtist(value) { this.artist = value; }
    setAlbum(value) { this.album = value; }
    setDuration(value) { this.duration = value; }
    setCover(value) { this.cover = value; }
    static async updateTrackMetadata() {}
  }
  const SongManager = loadDefaultModule('classes/SongManager.js', {
    buffer: require('node:buffer'),
    'expo-file-system/legacy': fileSystem,
    'jsmediatags/dist/jsmediatags.min.js': { Reader: class {} },
    './Song': FakeSong,
    '@react-native-async-storage/async-storage': storage,
  });
  const db = {
    getAllSongs: async () => Array.from(songs.values()),
    saveSongsBatch: saveSongsBatch || (async batch => {
      for (const record of batch) {
        songs.set(record.id, { ...songs.get(record.id), ...record });
      }
      return true;
    }),
  };
  return {
    manager: new SongManager(db, { scanConcurrency: 1, artworkConcurrency: 1 }),
    db,
    songs,
    storageValues,
  };
}

test('SQLite initialization failure is observable and never falls back to memory', async () => {
  const manager = makeDatabaseManager(async () => {
    throw new Error('SQLite unavailable');
  });

  assert.deepEqual(await manager.getPersistenceStatus(), {
    ready: false,
    persistent: false,
    error: 'SQLite unavailable',
  });
  await assert.rejects(manager.saveSongsBatch([{ id: 'song' }]), /SQLite is unavailable/);
  assert.equal('_memorySongs' in manager, false);
});

test('failed SQLite batch writes reject instead of reporting success', async () => {
  const db = makeSqlite(new Map(), { failWrites: true });
  const manager = makeDatabaseManager(async () => db);

  await assert.rejects(
    manager.saveSongsBatch([{ id: songUri, uri: songUri, title: 'Title' }]),
    /test write failure/
  );
});

test('successful SQLite batch writes are readable after transaction completion', async () => {
  const rows = new Map();
  const manager = makeDatabaseManager(async () => makeSqlite(rows));
  const record = {
    id: songUri,
    uri: songUri,
    title: 'Persisted title',
    artist: 'Persisted artist',
    album: 'Persisted album',
    duration: 42,
    cover: 'file://cover.jpg',
  };

  assert.equal(await manager.saveSongsBatch([record]), true);
  assert.deepEqual(await manager.getAllSongs(), [record]);
  assert.deepEqual(await manager.getPersistenceStatus(), {
    ready: true,
    persistent: true,
    error: null,
  });
});

test('file URI changes, exclusions, and removals are written transactionally', async () => {
  const statements = [];
  const database = {
    runAsync: async () => true,
    withExclusiveTransactionAsync: async callback => callback({
      runAsync: async (sql, params = []) => {
        statements.push({ sql, params });
        return true;
      },
      getAllAsync: async sql => {
        assert.equal(
          sql,
          'SELECT queue_song_ids, current_song_id FROM playback_state WHERE id = 1'
        );
        return [];
      },
    }),
    getAllAsync: async sql => {
      assert.equal(sql, 'SELECT uri FROM library_exclusions');
      return [{ uri: songUri }];
    },
  };
  const manager = makeDatabaseManager(async () => database);

  await manager.moveSongUri(songUri, 'content://music/tree/renamed.mp3');
  await manager.removeSongFromLibrary('content://music/tree/renamed.mp3', 'content://music/tree/renamed.mp3');
  await manager.deleteSong('content://music/tree/renamed.mp3');
  assert.deepEqual(await manager.getExcludedSongUris(), [songUri]);

  assert.ok(statements.some(statement => statement.sql.includes('INSERT INTO songs') &&
    statement.params[0] === 'content://music/tree/renamed.mp3'));
  assert.ok(statements.some(statement => statement.sql.includes('INSERT OR IGNORE INTO library_exclusions')));
  assert.ok(statements.some(statement => statement.sql === 'DELETE FROM library_exclusions WHERE uri = ?'));
  assert.ok(statements.some(statement => statement.sql === 'DELETE FROM songs WHERE id = ?'));
});

test('one independent SQLite connection is reused and kept open for manager operations', async () => {
  const db = makeSqlite();
  const openCalls = [];
  let closeCalls = 0;
  db.closeAsync = async () => {
    closeCalls += 1;
  };
  const manager = makeDatabaseManager(async (...args) => {
    openCalls.push(args);
    return db;
  });

  await manager.getPersistenceStatus();
  await manager.getAllSongs();
  await manager.saveSongsBatch([{
    id: songUri,
    uri: songUri,
    title: 'Persisted title',
  }]);
  await manager.getSongById(songUri);

  assert.deepEqual(openCalls, [[
    'music_player.db',
    { useNewConnection: true },
  ]]);
  assert.equal(manager.db, db);
  assert.equal(closeCalls, 0);
});

test('legacy SQLite open path also requests an independent connection', async () => {
  let openArgs;
  const DatabaseManager = loadDefaultModule('classes/DatabaseManager.js', {
    'expo-sqlite': {
      openDatabase: (...args) => {
        openArgs = args;
        return makeSqlite();
      },
    },
  });
  const manager = new DatabaseManager();

  await manager.getPersistenceStatus();

  assert.deepEqual(openArgs, [
    'music_player.db',
    { useNewConnection: true },
  ]);
});

test('scan completion waits for basic metadata batch persistence', async () => {
  let releaseWrite;
  let writeStarted = false;
  const writeGate = new Promise(resolve => { releaseWrite = resolve; });
  const { manager, songs } = makeSongManager({
    saveSongsBatch: async batch => {
      writeStarted = true;
      await writeGate;
      for (const record of batch) songs.set(record.id, record);
      return true;
    },
  });
  manager._extractTagsDeduplicated = async () => ({
    title: 'Extracted title',
    artist: 'Extracted artist',
    album: 'Extracted album',
    hasTitle: true,
    hasArtist: true,
    hasAlbum: true,
    hasArtwork: false,
    artworkKnown: true,
  });
  manager._resolveCachedArtwork = async () => null;
  manager._extractArtworkDeduplicated = async () => {
    throw new Error('Artwork should not run for a tag without a picture');
  };

  let scanResolved = false;
  const scan = manager.scanFolder(folderUri).then(result => {
    scanResolved = true;
    return result;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writeStarted, true);
  assert.equal(scanResolved, false);

  releaseWrite();
  const result = await scan;
  assert.equal(result[0].title, 'Extracted title');
  assert.equal(scanResolved, true);
});

test('on-demand metadata loading does not compete with an active scan', async () => {
  const { manager } = makeSongManager();
  let metadataExtractions = 0;
  manager._isScanning = true;
  manager._extractTagsDeduplicated = async () => {
    metadataExtractions += 1;
    return null;
  };

  const result = await manager.loadCoverOnDemand({
    id: songUri,
    uri: songUri,
    title: 'song',
  });

  assert.equal(result, null);
  assert.equal(metadataExtractions, 0);
});

test('a failed basic metadata batch rejects the scan and is counted', async () => {
  const { manager } = makeSongManager({
    saveSongsBatch: async () => {
      throw new Error('test persistence failure');
    },
  });
  manager._extractTagsDeduplicated = async () => ({
    title: 'Extracted title',
    artist: 'Extracted artist',
    album: 'Extracted album',
    hasTitle: true,
    hasArtist: true,
    hasAlbum: true,
    hasArtwork: false,
    artworkKnown: true,
  });
  manager._resolveCachedArtwork = async () => null;

  await assert.rejects(manager.scanFolder(folderUri), /test persistence failure/);
  assert.equal(manager.lastScanStats.databaseWriteFailures, 1);
  assert.equal(manager.lastScanStats.phase, 'failed');
});

test('artwork continues after basic metadata persistence completes', async () => {
  let releaseArtwork;
  let artworkStarted = false;
  const artworkGate = new Promise(resolve => { releaseArtwork = resolve; });
  const { manager } = makeSongManager();
  manager._extractTagsDeduplicated = async () => ({
    title: 'Extracted title',
    artist: 'Extracted artist',
    album: 'Extracted album',
    hasTitle: true,
    hasArtist: true,
    hasAlbum: true,
    hasArtwork: true,
    artworkKnown: true,
  });
  manager._resolveCachedArtwork = async () => null;
  manager._extractArtworkDeduplicated = async () => {
    artworkStarted = true;
    await artworkGate;
    return { successful: true, cover: 'file://extracted-cover.jpg' };
  };

  await manager.scanFolder(folderUri);
  assert.equal(artworkStarted, true);
  assert.equal(manager.lastScanStats.phase, 'basic-metadata');

  releaseArtwork();
  await manager._artworkPromise;
  assert.equal(manager.lastScanStats.phase, 'complete');
});

test('placeholder records are reprocessed while unchanged complete records are skipped', async () => {
  const storageValues = new Map([
    [fingerprintKey, JSON.stringify({
      folderUri,
      files: {
        [songUri]: { size: 128, modificationTime: 500, artworkChecked: true },
      },
    })],
  ]);
  const incomplete = {
    id: songUri,
    uri: songUri,
    title: 'song',
    artist: 'Unknown Artist',
    album: 'Unknown Album',
    duration: 35,
    cover: 'file://cached-cover.jpg',
  };
  const { manager, songs } = makeSongManager({
    records: [incomplete],
    storageValues,
  });
  let metadataReads = 0;
  let artworkReads = 0;
  manager._extractTagsDeduplicated = async () => {
    metadataReads += 1;
    return {
      title: 'Recovered title',
      artist: 'Recovered artist',
      album: 'Recovered album',
      hasTitle: true,
      hasArtist: true,
      hasAlbum: true,
      hasArtwork: false,
      artworkKnown: true,
    };
  };
  manager._resolveCachedArtwork = async () => 'file://cached-cover.jpg';
  manager._extractArtworkDeduplicated = async () => {
    artworkReads += 1;
    return { successful: true, cover: null };
  };

  const progressUpdates = [];
  await manager.scanFolder(folderUri, (_songs, progress) => {
    progressUpdates.push(progress);
  });
  assert.deepEqual(progressUpdates[0], { completedFiles: 0, totalFiles: 1 });
  assert.ok(progressUpdates.some(progress =>
    progress?.completedFiles === 1 && progress.totalFiles === 1
  ));
  assert.equal(metadataReads, 1);
  assert.equal(artworkReads, 0);
  assert.equal(songs.get(songUri).title, 'Recovered title');
  assert.equal(songs.get(songUri).artist, 'Recovered artist');

  await manager.scanFolder(folderUri);
  assert.equal(metadataReads, 1);
  assert.equal(manager.lastScanStats.skippedFiles, 1);
});

test('valid existing metadata survives a failed extraction', async () => {
  const existing = {
    id: songUri,
    uri: songUri,
    title: 'Curated title',
    artist: 'Known artist',
    album: 'Unknown Album',
    duration: 35,
    cover: 'file://cached-cover.jpg',
  };
  const { manager, songs } = makeSongManager({ records: [existing] });
  manager._extractTagsDeduplicated = async () => ({
    title: 'song',
    artist: 'Unknown Artist',
    album: 'Unknown Album',
    hasTitle: false,
    hasArtist: false,
    hasAlbum: false,
    hasArtwork: false,
    artworkKnown: true,
  });
  manager._resolveCachedArtwork = async () => 'file://cached-cover.jpg';

  await manager.scanFolder(folderUri);
  const persisted = songs.get(songUri);
  assert.equal(persisted.title, 'Curated title');
  assert.equal(persisted.artist, 'Known artist');
  assert.equal(persisted.duration, 35);
  assert.equal(persisted.cover, 'file://cached-cover.jpg');
});

test('filename-only and placeholder metadata are incomplete', () => {
  const { manager } = makeSongManager();

  assert.equal(manager.hasIncompleteMetadata({
    uri: songUri,
    title: 'song',
    artist: 'Artist',
    album: 'Album',
  }), true);
  assert.equal(manager.hasIncompleteMetadata({
    uri: songUri,
    title: 'Real title',
    artist: 'Unknown Artist',
    album: 'Album',
  }), true);
  assert.equal(manager.hasIncompleteMetadata({
    uri: songUri,
    title: 'Real title',
    artist: 'Artist',
    album: 'Unknown Album',
  }), true);
  assert.equal(manager.hasIncompleteMetadata({
    uri: songUri,
    title: 'Real title',
    artist: 'Artist',
    album: 'Album',
  }), false);
});

test('excluded music files remain out of the library after rescanning', async () => {
  const { manager } = makeSongManager();
  manager.db.getExcludedSongUris = async () => [songUri];
  manager._extractTagsDeduplicated = async () => {
    throw new Error('Excluded files must not be reprocessed');
  };

  const result = await manager.scanFolder(folderUri);
  assert.deepEqual(result, []);
  assert.equal(manager.lastScanStats.discoveredFiles, 0);
});
