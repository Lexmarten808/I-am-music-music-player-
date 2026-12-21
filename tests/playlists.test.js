const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');

function makeSqliteAdapter() {
  const sqlite = new DatabaseSync(':memory:');
  const adapter = {
    runAsync: async (sql, params = []) => sqlite.prepare(sql).run(...params),
    getAllAsync: async (sql, params = []) =>
      sqlite.prepare(sql).all(...params).map(row => ({ ...row })),
    getFirstAsync: async (sql, params = []) => {
      const row = sqlite.prepare(sql).get(...params);
      return row ? { ...row } : null;
    },
    withExclusiveTransactionAsync: async callback => {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await callback(adapter);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => sqlite.close(),
  };
  return adapter;
}

function loadDatabaseManager(adapter) {
  const source = fs.readFileSync(
    path.join(root, 'classes/DatabaseManager.js'),
    'utf8'
  );
  const code = babel.transformSync(source, {
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const loadedModule = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    name => {
      if (name === 'expo-sqlite') {
        return { openDatabaseAsync: async () => adapter };
      }
      throw new Error(`Unexpected dependency in test: ${name}`);
    },
    loadedModule,
    loadedModule.exports
  );
  return new loadedModule.exports.default();
}

const song = (id, uri = id) => ({
  id,
  uri,
  title: `Title ${id}`,
  artist: 'Artist',
  album: 'Album',
  duration: 120,
});

test('SQLite playlists migrate idempotently and preserve unique ordered membership', async () => {
  const adapter = makeSqliteAdapter();
  const manager = loadDatabaseManager(adapter);
  try {
    await manager.getPersistenceStatus();
    await manager.saveSongsBatch([song('one'), song('two'), song('three')]);
    const legacy = [
      { id: 'favorites', name: 'Favorites', songIds: ['one', 'one', 'two'] },
      { id: 'legacy', name: 'Road songs', createdAt: 100, songIds: ['two', 'one', 'two'] },
    ];

    assert.equal(await manager.migrateLegacyPlaylists(legacy), true);
    assert.equal(await manager.migrateLegacyPlaylists(legacy), false);
    let playlists = await manager.getPlaylists();
    assert.deepEqual(
      playlists.find(playlist => playlist.id === 'legacy').songIds,
      ['two', 'one']
    );
    assert.deepEqual(
      playlists.find(playlist => playlist.id === 'favorites').songIds,
      ['one', 'two']
    );

    const created = await manager.createPlaylist(' Evening drive ');
    assert.equal(created.name, 'Evening drive');
    await manager.addSongsToPlaylist(created.id, ['three', 'one', 'three']);
    await manager.reorderPlaylistSongs(created.id, ['one', 'three']);
    assert.deepEqual(
      (await manager.getPlaylists()).find(playlist => playlist.id === created.id).songIds,
      ['one', 'three']
    );
    await assert.rejects(
      manager.reorderPlaylistSongs(created.id, ['one', 'one']),
      /only appear once/
    );
    await manager.renamePlaylist(created.id, 'Night drive');
    assert.equal(
      (await manager.getPlaylists()).find(playlist => playlist.id === created.id).name,
      'Night drive'
    );
    await manager.deletePlaylist(created.id);
    assert.equal(
      (await manager.getPlaylists()).some(playlist => playlist.id === created.id),
      false
    );
    await manager.deletePlaylist('legacy');
    assert.equal(await manager.migrateLegacyPlaylists(legacy), false);
    assert.equal(
      (await manager.getPlaylists()).some(playlist => playlist.id === 'legacy'),
      false
    );
    await assert.rejects(manager.deletePlaylist('favorites'), /cannot be deleted/);
    assert.deepEqual(
      (await manager.getAllSongs()).map(record => record.id),
      ['one', 'two', 'three']
    );
  } finally {
    adapter.close();
  }
});

test('moving and deleting songs keeps playlist and persisted playback queues consistent', async () => {
  const adapter = makeSqliteAdapter();
  const manager = loadDatabaseManager(adapter);
  try {
    await manager.getPersistenceStatus();
    await manager.saveSongsBatch([song('old-uri'), song('other-uri')]);
    await manager.migrateLegacyPlaylists([
      { id: 'mix', name: 'Mix', songIds: ['old-uri', 'other-uri'] },
    ]);
    await manager.savePlaybackQueueState({
      playlistId: 'mix',
      queueSongIds: ['old-uri', 'other-uri'],
      currentSongId: 'old-uri',
      isShuffle: true,
      repeatMode: 'all',
    });

    await manager.moveSongUri('old-uri', 'new-uri');
    assert.deepEqual(await manager.getPlaybackQueueState(), {
      playlistId: 'mix',
      queueSongIds: ['new-uri', 'other-uri'],
      currentSongId: 'new-uri',
      isShuffle: true,
      repeatMode: 'all',
    });
    assert.deepEqual(
      (await manager.getPlaylists()).find(playlist => playlist.id === 'mix').songIds,
      ['new-uri', 'other-uri']
    );

    await manager.deleteSong('other-uri');
    assert.deepEqual(
      (await manager.getPlaylists()).find(playlist => playlist.id === 'mix').songIds,
      ['new-uri']
    );
    assert.deepEqual(await manager.getPlaybackQueueState(), {
      playlistId: 'mix',
      queueSongIds: ['new-uri'],
      currentSongId: 'new-uri',
      isShuffle: true,
      repeatMode: 'all',
    });
    await manager.deletePlaylist('mix');
    assert.deepEqual(await manager.getPlaybackQueueState(), {
      playlistId: null,
      queueSongIds: [],
      currentSongId: null,
      isShuffle: false,
      repeatMode: 'off',
    });
  } finally {
    adapter.close();
  }
});

test('a failed storage deletion can restore the song, playlist position and active queue', async () => {
  const adapter = makeSqliteAdapter();
  const manager = loadDatabaseManager(adapter);
  try {
    await manager.getPersistenceStatus();
    const records = [song('first'), song('deleted'), song('last')];
    await manager.saveSongsBatch(records);
    await manager.migrateLegacyPlaylists([
      { id: 'ordered', name: 'Ordered', songIds: ['first', 'deleted', 'last'] },
    ]);
    const memberships = await manager.getSongPlaylistMembership('deleted');
    const playbackState = {
      playlistId: 'ordered',
      queueSongIds: ['first', 'deleted', 'last'],
      currentSongId: 'deleted',
      isShuffle: false,
      repeatMode: 'off',
    };
    await manager.savePlaybackQueueState(playbackState);
    await manager.deleteSong('deleted');
    assert.deepEqual(
      (await manager.getPlaylists()).find(playlist => playlist.id === 'ordered').songIds,
      ['first', 'last']
    );

    await manager.restoreDeletedSong(records[1], memberships, playbackState);
    assert.deepEqual(
      (await manager.getPlaylists()).find(playlist => playlist.id === 'ordered').songIds,
      ['first', 'deleted', 'last']
    );
    assert.deepEqual(await manager.getPlaybackQueueState(), playbackState);
    assert.ok(await manager.getSongById('deleted'));
  } finally {
    adapter.close();
  }
});
