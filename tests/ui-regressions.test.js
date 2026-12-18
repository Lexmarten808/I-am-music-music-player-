const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');

function loadModule(relativePath, mocks) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  const code = babel.transformSync(source, {
    plugins: [
      '@babel/plugin-transform-modules-commonjs',
      '@babel/plugin-transform-react-jsx',
    ],
  }).code;
  const loadedModule = { exports: {} };
  const mockedRequire = name => {
    if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
    throw new Error(`Unexpected dependency in test: ${name}`);
  };
  new Function('require', 'module', 'exports', code)(
    mockedRequire,
    loadedModule,
    loadedModule.exports
  );
  return loadedModule.exports;
}

function makeReactMock() {
  const hookValues = [];
  let hookIndex = 0;
  const nextHookValue = (initialValue) => {
    const index = hookIndex++;
    if (!(index in hookValues)) hookValues[index] = initialValue;
    return hookValues[index];
  };
  const react = {
    createContext: () => ({ Provider: 'Provider' }),
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children,
    }),
    beginRender: () => { hookIndex = 0; },
    useCallback: callback => callback,
    useContext: () => null,
    useEffect: effect => effect(),
    useMemo: callback => callback(),
    useReducer: (_reducer, initialState) => [initialState, () => {}],
    useRef: initialValue => nextHookValue({ current: initialValue }),
    useState: initialValue => [nextHookValue(initialValue), () => {}],
    memo: component => component,
  };
  return {
    __esModule: true,
    default: react,
    ...react,
  };
}

function waitForTimeout(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test('visible-row metadata loading waits until scanning finishes', async () => {
  let metadataLoads = 0;
  const react = makeReactMock();
  const LibraryScreen = loadModule('frontend/screens/LibraryScreen.js', {
    react,
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      FlatList: 'FlatList',
      Platform: { OS: 'android' },
      StyleSheet: { create: styles => styles },
      Text: 'Text',
      TextInput: 'TextInput',
      TouchableOpacity: 'TouchableOpacity',
      View: 'View',
    },
    '@expo/vector-icons': { MaterialIcons: 'MaterialIcons' },
    '../SongItem': { __esModule: true, default: 'SongItem' },
    '../theme': {
      colors: {},
      layout: { songItemHeight: 1 },
      radii: {},
      spacing: {},
      typography: {},
    },
  }).default;

  const props = {
    songs: [],
    loading: false,
    favoriteSet: new Set(),
    onLoadCover: async () => {
      metadataLoads += 1;
      return { title: 'Title', artist: 'Artist', album: 'Album', cover: 'file://cover.jpg' };
    },
  };

  react.default.beginRender();
  const tree = LibraryScreen({
    ...props,
    scanning: true,
    onBatchMetadataLoaded: () => {},
  });
  const flatList = tree.children.find(child => child?.type === 'FlatList');

  flatList.props.onViewableItemsChanged({
    viewableItems: [{ item: { id: 'song-1', artist: 'Loading...' } }],
  });
  await waitForTimeout(180);
  assert.equal(metadataLoads, 0);

  react.default.beginRender();
  LibraryScreen({
    ...props,
    scanning: false,
    onBatchMetadataLoaded: () => {},
  });
  await waitForTimeout(0);
  assert.equal(metadataLoads, 1);
});

test('playback startup subscribes before querying and hydrates active track state', async () => {
  const callOrder = [];
  const callbacks = new Map();
  const actions = [];
  const event = {
    PlaybackActiveTrackChanged: 'active-track',
    PlaybackState: 'playback-state',
  };
  const player = {
    addEventListener(name, callback) {
      callOrder.push(`listen:${name}`);
      callbacks.set(name, callback);
      return { remove() {} };
    },
    getActiveTrack() {
      callOrder.push('query:track');
      return Promise.resolve({ id: 'content://library/active.mp3' });
    },
    getPlaybackState() {
      callOrder.push('query:state');
      return Promise.resolve({ state: 'playing' });
    },
  };
  const react = makeReactMock();
  react.useReducer = (_reducer, initialState) => [
    initialState,
    action => actions.push(action),
  ];

  const playbackModule = loadModule('frontend/PlaybackContext.js', {
    react,
    'react-native-track-player': {
      __esModule: true,
      default: player,
      Event: event,
      State: { Playing: 'playing' },
    },
    '../services/playerService': {
      __esModule: true,
      default: { onActiveSongChange: () => () => {} },
    },
  });

  playbackModule.PlaybackProvider({ children: null });
  await waitForTimeout(0);

  assert.deepEqual(callOrder.slice(0, 4), [
    'listen:active-track',
    'listen:playback-state',
    'query:track',
    'query:state',
  ]);
  assert.ok(actions.some(action =>
    action.type === 'SET_ACTIVE_SONG_ID' &&
    action.payload === 'content://library/active.mp3'
  ));
  assert.ok(actions.some(action =>
    action.type === 'SET_PLAYING' && action.payload === true
  ));
});

test('a newer playback event wins over an in-flight startup query', async () => {
  let resolveTrack;
  let resolveState;
  const callbacks = new Map();
  const actions = [];
  const event = {
    PlaybackActiveTrackChanged: 'active-track',
    PlaybackState: 'playback-state',
  };
  const player = {
    addEventListener(name, callback) {
      callbacks.set(name, callback);
      return { remove() {} };
    },
    getActiveTrack: () => new Promise(resolve => { resolveTrack = resolve; }),
    getPlaybackState: () => new Promise(resolve => { resolveState = resolve; }),
  };
  const react = makeReactMock();
  react.useReducer = (_reducer, initialState) => [
    initialState,
    action => actions.push(action),
  ];
  const playbackModule = loadModule('frontend/PlaybackContext.js', {
    react,
    'react-native-track-player': {
      __esModule: true,
      default: player,
      Event: event,
      State: { Playing: 'playing' },
    },
    '../services/playerService': {
      __esModule: true,
      default: { onActiveSongChange: () => () => {} },
    },
  });

  playbackModule.PlaybackProvider({ children: null });
  callbacks.get(event.PlaybackActiveTrackChanged)({
    track: { id: 'content://library/newer.mp3' },
  });
  resolveTrack({ id: 'content://library/stale.mp3' });
  resolveState({ state: 'playing' });
  await waitForTimeout(0);

  assert.ok(actions.some(action =>
    action.type === 'SET_ACTIVE_SONG_ID' &&
    action.payload === 'content://library/newer.mp3'
  ));
  assert.equal(actions.some(action =>
    action.type === 'SET_ACTIVE_SONG_ID' &&
    action.payload === 'content://library/stale.mp3'
  ), false);
});

test('a playback-state event does not block active-track hydration or get overwritten', async () => {
  let resolveTrack;
  let resolveState;
  const callbacks = new Map();
  const actions = [];
  const event = {
    PlaybackActiveTrackChanged: 'active-track',
    PlaybackState: 'playback-state',
  };
  const player = {
    addEventListener(name, callback) {
      callbacks.set(name, callback);
      return { remove() {} };
    },
    getActiveTrack: () => new Promise(resolve => { resolveTrack = resolve; }),
    getPlaybackState: () => new Promise(resolve => { resolveState = resolve; }),
  };
  const react = makeReactMock();
  react.useReducer = (_reducer, initialState) => [
    initialState,
    action => actions.push(action),
  ];
  const playbackModule = loadModule('frontend/PlaybackContext.js', {
    react,
    'react-native-track-player': {
      __esModule: true,
      default: player,
      Event: event,
      State: { Playing: 'playing' },
    },
    '../services/playerService': {
      __esModule: true,
      default: { onActiveSongChange: () => () => {} },
    },
  });

  playbackModule.PlaybackProvider({ children: null });
  callbacks.get(event.PlaybackState)({ state: 'playing' });
  resolveTrack({ id: 'content://library/current.mp3' });
  resolveState({ state: 'none' });
  await waitForTimeout(0);

  assert.ok(actions.some(action =>
    action.type === 'SET_ACTIVE_SONG_ID' &&
    action.payload === 'content://library/current.mp3'
  ));
  assert.ok(actions.some(action =>
    action.type === 'SET_PLAYING' && action.payload === true
  ));
  assert.equal(actions.some(action =>
    action.type === 'SET_PLAYING' && action.payload === false
  ), false);
});

test('playback startup clears state when no track is loaded', async () => {
  const actions = [];
  const react = makeReactMock();
  react.useReducer = (_reducer, initialState) => [
    initialState,
    action => actions.push(action),
  ];
  const playbackModule = loadModule('frontend/PlaybackContext.js', {
    react,
    'react-native-track-player': {
      __esModule: true,
      default: {
        addEventListener: () => ({ remove() {} }),
        getActiveTrack: async () => undefined,
        getPlaybackState: async () => ({ state: 'none' }),
      },
      Event: {
        PlaybackActiveTrackChanged: 'active-track',
        PlaybackState: 'playback-state',
      },
      State: { Playing: 'playing' },
    },
    '../services/playerService': {
      __esModule: true,
      default: { onActiveSongChange: () => () => {} },
    },
  });

  playbackModule.PlaybackProvider({ children: null });
  await waitForTimeout(0);

  assert.ok(actions.some(action =>
    action.type === 'SET_ACTIVE_SONG_ID' && action.payload === null
  ));
  assert.ok(actions.some(action =>
    action.type === 'SET_PLAYING' && action.payload === false
  ));
});
