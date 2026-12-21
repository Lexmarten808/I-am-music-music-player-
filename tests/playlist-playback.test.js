const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');

function loadSongModule(player) {
  const source = fs.readFileSync(path.join(root, 'classes/Song.js'), 'utf8');
  const code = babel.transformSync(source, {
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const loadedModule = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    name => {
      if (name === 'react-native-track-player') {
        return {
          __esModule: true,
          default: player,
          Capability: {},
          Event: {
            PlaybackState: 'playback-state',
            PlaybackProgressUpdated: 'progress',
            PlaybackQueueEnded: 'queue-ended',
            PlaybackActiveTrackChanged: 'track-changed',
          },
          RepeatMode: { Off: 0, Track: 1, Queue: 2 },
          State: { Playing: 'playing', Paused: 'paused', None: 'none' },
        };
      }
      if (name === 'expo-file-system/legacy') {
        return { cacheDirectory: 'file://cache/' };
      }
      throw new Error(`Unexpected dependency in test: ${name}`);
    },
    loadedModule,
    loadedModule.exports
  );
  return loadedModule.exports.default;
}

function makeTrackPlayer() {
  let queue = [];
  let activeTrack;
  let playbackState = 'paused';
  const calls = [];
  const listeners = new Map();
  return {
    calls,
    listeners,
    setupPlayer: async () => {},
    updateOptions: async () => {},
    addEventListener(name, callback) {
      listeners.set(name, callback);
      return { remove() {} };
    },
    getQueue: async () => queue.map(track => ({ ...track })),
    getActiveTrack: async () => activeTrack ? { ...activeTrack } : undefined,
    getPlaybackState: async () => ({ state: playbackState }),
    reset: async () => {
      calls.push(['reset']);
      queue = [];
      activeTrack = undefined;
    },
    add: async tracks => {
      calls.push(['add', tracks.map(track => track.id)]);
      queue = tracks.map(track => ({ ...track }));
    },
    skip: async index => {
      calls.push(['skip', index]);
      activeTrack = queue[index];
    },
    play: async () => {
      calls.push(['play']);
      playbackState = 'playing';
    },
    pause: async () => {
      playbackState = 'paused';
    },
    stop: async () => {
      playbackState = 'none';
      activeTrack = undefined;
    },
    seekTo: async () => {},
    setRepeatMode: async mode => {
      calls.push(['repeat', mode]);
    },
  };
}

const makeSong = (id, uri = `file://${id}.mp3`) => ({
  id,
  uri,
  title: `Title ${id}`,
  artist: 'Artist',
  album: 'Album',
});

test('restores a saved playlist queue after a JS restart and continues playback in its order', async () => {
  const player = makeTrackPlayer();
  const Song = loadSongModule(player);
  const songs = [new Song(makeSong('a')), new Song(makeSong('b')), new Song(makeSong('c'))];
  const activeChanges = [];
  Song.onActiveSongChange((id, isPlaying) => activeChanges.push([id, isPlaying]));

  await Song.restorePlaybackQueue(songs, 'b');

  assert.deepEqual(player.calls.filter(([name]) => name === 'add'), [
    ['add', ['a', 'b', 'c']],
  ]);
  assert.deepEqual(player.calls.filter(([name]) => name === 'skip'), [['skip', 1]]);
  assert.equal(Song.getSongById('b').isPlaying, false);

  await Song.setRepeatMode('all');
  await songs[2].play();

  assert.deepEqual(player.calls.filter(([name]) => name === 'skip'), [
    ['skip', 1],
    ['skip', 2],
  ]);
  assert.ok(activeChanges.some(([id]) => id === 'b'));
  assert.deepEqual(player.calls.find(([name]) => name === 'repeat'), ['repeat', 2]);
  assert.deepEqual(await player.getActiveTrack(), {
    id: 'c',
    url: 'file://c.mp3',
    title: 'Title c',
    artist: 'Artist',
    album: 'Album',
    artwork: undefined,
    duration: undefined,
  });
});
