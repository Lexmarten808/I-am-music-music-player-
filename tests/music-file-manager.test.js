const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');

function loadModule(relativePath, mocks) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  const code = babel.transformSync(source, {
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  const loadedModule = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    name => {
      if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
      throw new Error(`Unexpected dependency in test: ${name}`);
    },
    loadedModule,
    loadedModule.exports
  );
  return loadedModule.exports;
}

test('directory navigation stays rooted and breadcrumbs/back return to visited parents', () => {
  const navigation = loadModule('services/musicFileManagerNavigation.js', {});
  const rootPath = [{ uri: 'tree://selected', name: 'Selected music' }];
  const childPath = navigation.enterDirectory(rootPath, {
    uri: 'tree://selected/child',
    name: 'Child',
    isDirectory: true,
  });
  const grandchildPath = navigation.enterDirectory(childPath, {
    uri: 'tree://selected/child/grandchild',
    name: 'Grandchild',
    isDirectory: true,
  });

  assert.equal(navigation.enterDirectory(grandchildPath, {
    uri: 'tree://outside',
    name: 'Outside',
    isDirectory: false,
  }), grandchildPath);
  assert.deepEqual(navigation.navigateToBreadcrumb(grandchildPath, 1), childPath);
  assert.deepEqual(navigation.navigateToParent(grandchildPath), childPath);
  assert.deepEqual(navigation.navigateToParent(rootPath), rootPath);
});

test('large directory listings are cached, sorted, searchable, and paginated', async () => {
  const entries = Array.from({ length: 1205 }, (_, index) => ({
    name: `track-${String(index).padStart(4, '0')}.mp3`,
    uri: `content://music/${index}`,
    isDirectory: false,
    isSupportedMusicFile: true,
    size: index,
    lastModified: index,
  }));
  entries.push({
    name: 'Album folder',
    uri: 'content://music/album',
    isDirectory: true,
    size: 0,
    lastModified: 1,
  });
  let nativeListings = 0;
  const service = loadModule('services/musicFileManagerService.js', {
    'react-native': {
      NativeModules: {
        MusicFileManager: {
          listDirectory: async () => {
            nativeListings += 1;
            return entries;
          },
        },
      },
      Platform: { OS: 'android' },
    },
  }).default;

  const firstPage = await service.listDirectory('content://music/root');
  const secondPage = await service.listDirectory('content://music/root', {
    offset: 100,
    limit: 100,
  });
  const matchingPage = await service.listDirectory('content://music/root', {
    query: 'track-1199',
    limit: 20,
  });

  assert.equal(nativeListings, 1);
  assert.equal(firstPage.items.length, 100);
  assert.equal(firstPage.items[0].name, 'Album folder');
  assert.equal(firstPage.hasMore, true);
  assert.equal(secondPage.items[0].name, 'track-0099.mp3');
  assert.deepEqual(matchingPage.items.map(item => item.name), ['track-1199.mp3']);
  assert.equal(matchingPage.total, 1);
});

test('concurrent directory loads are deduplicated and invalidation prevents stale cache reuse', async () => {
  let nativeListings = 0;
  let resolveInitial;
  let currentEntries = [{ name: 'before.mp3', uri: 'content://music/before.mp3' }];
  const service = loadModule('services/musicFileManagerService.js', {
    'react-native': {
      NativeModules: {
        MusicFileManager: {
          listDirectory: () => {
            nativeListings += 1;
            if (nativeListings === 1) {
              return new Promise(resolve => { resolveInitial = resolve; });
            }
            return Promise.resolve(currentEntries);
          },
          createFolder: async () => {
            currentEntries = [{ name: 'after.mp3', uri: 'content://music/after.mp3' }];
            return 'content://music/new-folder';
          },
        },
      },
      Platform: { OS: 'android' },
    },
  }).default;

  const firstRequest = service.listDirectory('content://music/root');
  const secondRequest = service.listDirectory('content://music/root');
  assert.equal(nativeListings, 1);

  await service.createFolder('content://music/root', 'new-folder');
  resolveInitial([{ name: 'stale.mp3', uri: 'content://music/stale.mp3' }]);
  await Promise.all([firstRequest, secondRequest]);

  const refreshed = await service.listDirectory('content://music/root');
  assert.equal(nativeListings, 2);
  assert.deepEqual(refreshed.items.map(item => item.name), ['after.mp3']);
});
