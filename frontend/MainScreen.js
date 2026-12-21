import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, StyleSheet, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import useMusicLibrary from '../hooks/useMusicLibrary';
import usePlayerControls from '../hooks/usePlayerControls';
import usePlaylists from '../hooks/usePlaylists';
import Song from '../classes/Song';
import { usePlaybackState } from './PlaybackContext';
import HeaderBar from './components/HeaderBar';
import BottomTabBar from './components/BottomTabBar';
import MiniPlayerBar from './components/MiniPlayerBar';
import NowPlayingModal from './components/NowPlayingModal';
import LibraryScreen from './screens/LibraryScreen';
import PlaylistsScreen from './screens/PlaylistsScreen';
import FoldersScreen from './screens/FoldersScreen';
import MusicFileManagerScreen from './screens/MusicFileManagerScreen';
import SettingsScreen from './screens/SettingsScreen';
import { colors } from './theme';

const TAB_TITLES = {
  library: 'I am music',
  playlists: 'Playlists',
  folders: 'Music Folders',
  manager: 'Music File Manager',
  settings: 'Settings',
};

function shuffleSongs(songs) {
  const shuffled = [...songs];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

export default function MainScreen() {
  const [activeTab, setActiveTab] = useState('library');
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [playbackContext, setPlaybackContext] = useState(null);
  const [playbackQueueIds, setPlaybackQueueIds] = useState(null);
  const [activePlaylistId, setActivePlaylistId] = useState(null);

  const tabFade = useRef(new Animated.Value(1)).current;
  const songsRef = useRef([]);
  const activeIndexRef = useRef(-1);
  const shuffleRef = useRef(false);
  const repeatModeRef = useRef('off');
  const historyRef = useRef([]);
  const handleNextRef = useRef(null);
  const managerNavigationRef = useRef(null);
  const playbackQueueRef = useRef([]);
  const activePlaylistIdRef = useRef(null);
  const playlistsRef = useRef([]);
  const playbackRestoreCompletedRef = useRef(false);

  const { state: playback, actions: playbackActions } = usePlaybackState();
  const {
    songs,
    loading,
    scanning,
    scanProgress,
    error,
    lastFolder,
    scanFolder,
    reload,
    loadCover,
    setSongs,
    clearError,
  } = useMusicLibrary();
  const player = usePlayerControls();
  const {
    playlists,
    createPlaylist,
    deletePlaylist,
    toggleSongInPlaylist,
    isFavorite,
    toggleFavorite,
    replaceSongId,
    removeSongFromPlaylists,
    renamePlaylist,
    addSongsToPlaylist,
    removeSongFromPlaylist,
    reorderPlaylistSongs,
    loaded: playlistsLoaded,
    error: playlistError,
    clearError: clearPlaylistError,
    playbackQueueState,
    savePlaybackQueue,
  } = usePlaylists();

  const songById = useMemo(() => {
    const byId = new Map();
    for (const song of songs) {
      byId.set(String(song.id), song);
    }
    return byId;
  }, [songs]);

  const playbackQueue = useMemo(() => {
    if (!Array.isArray(playbackQueueIds)) return songs;
    return playbackQueueIds
      .map(id => songById.get(String(id)))
      .filter(Boolean);
  }, [playbackQueueIds, songById, songs]);

  const favoriteSet = useMemo(() => {
    const fav = playlists.find(p => p.id === 'favorites');
    return new Set((fav?.songIds || []).map(String));
  }, [playlists]);

  const currentSong =
    playback.activeSongId != null ? songById.get(String(playback.activeSongId)) || null : null;

  const derivedIndex =
    playback.activeSongId != null
      ? playbackQueue.findIndex(song => String(song.id) === String(playback.activeSongId))
      : -1;

  songsRef.current = songs;
  playbackQueueRef.current = playbackQueue;
  activePlaylistIdRef.current = activePlaylistId;
  playlistsRef.current = playlists;
  activeIndexRef.current = derivedIndex;
  shuffleRef.current = playback.isShuffle;
  repeatModeRef.current = playback.repeatMode;
  historyRef.current = playback.history;

  useEffect(() => {
    if (playback.currentIndex !== derivedIndex) {
      playbackActions.setIndex(derivedIndex);
    }
  }, [derivedIndex, playback.currentIndex, playbackActions]);

  // Subtle fade transition when switching navigation tabs
  const handleSelectTab = useCallback(
    (nextTab) => {
      if (nextTab === activeTab) return;
      tabFade.setValue(0.86);
      setActiveTab(nextTab);
      Animated.timing(tabFade, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }).start();
    },
    [activeTab, tabFade]
  );

  // Android back button closes full player first, then returns to Library tab
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isPlayerOpen) {
        setIsPlayerOpen(false);
        return true;
      }
      if (activeTab === 'manager' && managerNavigationRef.current?.goBack()) {
        return true;
      }
      if (activeTab !== 'library') {
        handleSelectTab('library');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [isPlayerOpen, activeTab, handleSelectTab]);

  const bindSongCallbacks = useCallback(
    (song) => {
      if (!song) return;
      if (typeof song.setOnEnded === 'function') {
        song.setOnEnded(async () => {
          if (repeatModeRef.current === 'one') {
            await player.seek(song, 0).catch(() => {});
            await player.play(song).catch(() => {});
            return;
          }
          if (handleNextRef.current) {
            await handleNextRef.current(true);
          }
        });
      }
    },
    [player]
  );

  const activatePlaybackQueue = useCallback(async (
    queue,
    playlistId,
    isShuffle,
    currentSongId
  ) => {
    const uniqueQueue = Array.from(new Map(
      (queue || [])
        .filter(song => song?.id && song?.uri)
        .map(song => [String(song.id), song])
    ).values());
    await player.setQueue(uniqueQueue);
    await player.setRepeatMode(repeatModeRef.current);
    shuffleRef.current = isShuffle;
    const ids = uniqueQueue.map(song => String(song.id));
    playbackQueueRef.current = uniqueQueue;
    activePlaylistIdRef.current = playlistId || null;
    setPlaybackQueueIds(ids);
    setActivePlaylistId(playlistId || null);
    playbackActions.clearHistory();
    playbackActions.setShuffle(isShuffle);
    playbackActions.setIndex(
      currentSongId ? ids.indexOf(String(currentSongId)) : -1
    );
    playbackRestoreCompletedRef.current = true;
    await savePlaybackQueue({
      playlistId: playlistId || null,
      queueSongIds: ids,
      currentSongId: currentSongId || null,
      isShuffle,
      repeatMode: repeatModeRef.current,
    });
    return uniqueQueue;
  }, [playbackActions, player.setQueue, savePlaybackQueue]);

  const playSongAtIndex = useCallback(async index => {
    const list = playbackQueueRef.current;
    const target = list[index];
    if (!target) return;
    playbackActions.setIndex(index);
    bindSongCallbacks(target);
    const activePlaylistId = activePlaylistIdRef.current;
    const activePlaylist = playlistsRef.current.find(
      playlist => playlist.id === activePlaylistId
    );
    setPlaybackContext(
      activePlaylist
        ? { songId: String(target.id), label: activePlaylist.name }
        : null
    );
    await player.loadAndPlay(target).catch(playbackError => {
      console.error('Could not play the selected track:', playbackError);
    });
  }, [bindSongCallbacks, playbackActions, player.loadAndPlay]);

  const handleSelectSong = useCallback(async song => {
    if (!song) return;
    const queue = songsRef.current.some(item => String(item.id) === String(song.id))
      ? songsRef.current
      : [...songsRef.current, song];
    try {
      await activatePlaybackQueue(queue, null, false, song.id);
      setPlaybackContext(null);
      const currentIndex = activeIndexRef.current;
      if (String(playback.activeSongId) === String(song.id) && currentIndex >= 0) {
        await player.toggle(song);
        return;
      }
      const targetIndex = playbackQueueRef.current.findIndex(
        item => String(item.id) === String(song.id)
      );
      await playSongAtIndex(targetIndex);
    } catch (playbackError) {
      console.error('Could not prepare the library playback queue:', playbackError);
    }
  }, [
    activatePlaybackQueue,
    playback.activeSongId,
    playSongAtIndex,
    player.toggle,
  ]);

  const playPlaylist = useCallback(async (
    playlistId,
    playlistSongs,
    startIndex = 0,
    isShuffle = false
  ) => {
    const orderedQueue = isShuffle ? shuffleSongs(playlistSongs) : playlistSongs;
    if (!orderedQueue.length) return;
    const targetIndex = isShuffle
      ? 0
      : Math.max(0, Math.min(startIndex, orderedQueue.length - 1));
    const target = orderedQueue[targetIndex];
    try {
      await activatePlaybackQueue(
        orderedQueue,
        playlistId,
        isShuffle,
        target?.id
      );
      await playSongAtIndex(targetIndex);
    } catch (playbackError) {
      console.error('Could not start playlist playback:', playbackError);
    }
  }, [activatePlaybackQueue, playSongAtIndex]);

  const handleSelectPlaylistSong = useCallback((playlistId, playlistSongs, index) => {
    const song = playlistSongs[index];
    if (!song) return;
    if (
      activePlaylistIdRef.current === playlistId &&
      String(playback.activeSongId) === String(song.id)
    ) {
      player.toggle(song).catch(playbackError => {
        console.error('Could not toggle playlist playback:', playbackError);
      });
      return;
    }
    playPlaylist(playlistId, playlistSongs, index);
  }, [playPlaylist, playback.activeSongId, player.toggle]);

  const handleNext = useCallback(async (fromQueueEnd = false) => {
    const list = playbackQueueRef.current;
    if (!list.length) return;
    const currentIndex = activeIndexRef.current;
    if (currentIndex < 0) {
      if (fromQueueEnd && repeatModeRef.current === 'off') {
        playbackActions.setPlaying(false);
        return;
      }
      await playSongAtIndex(0);
      return;
    }
    if (shuffleRef.current) playbackActions.pushHistory(currentIndex);
    let nextIndex = currentIndex + 1;
    if (nextIndex >= list.length) {
      if (repeatModeRef.current !== 'all') {
        if (fromQueueEnd) playbackActions.setPlaying(false);
        return;
      }
      nextIndex = 0;
    }
    if (nextIndex === currentIndex) {
      const song = list[nextIndex];
      await player.seek(song, 0);
      await player.play(song);
      return;
    }
    await playSongAtIndex(nextIndex);
  }, [playSongAtIndex, playbackActions, player.play, player.seek]);

  const handlePrev = useCallback(async () => {
    const list = playbackQueueRef.current;
    if (!list.length) return;
    const currentIndex = activeIndexRef.current;
    let previousIndex;
    if (shuffleRef.current && historyRef.current.length) {
      previousIndex = historyRef.current[historyRef.current.length - 1];
      playbackActions.popHistory();
    } else if (currentIndex <= 0) {
      previousIndex = list.length - 1;
    } else {
      previousIndex = currentIndex - 1;
    }
    await playSongAtIndex(previousIndex);
  }, [playSongAtIndex, playbackActions]);

  handleNextRef.current = handleNext;

  const handleShufflePlay = useCallback(async () => {
    const queue = shuffleSongs(songsRef.current);
    if (!queue.length) return;
    try {
      await activatePlaybackQueue(queue, null, true, queue[0].id);
      await playSongAtIndex(0);
    } catch (playbackError) {
      console.error('Could not start shuffled playback:', playbackError);
    }
  }, [activatePlaybackQueue, playSongAtIndex]);

  const handleToggleShuffle = useCallback(async () => {
    const currentQueue = playbackQueueRef.current;
    if (!currentQueue.length) {
      playbackActions.toggleShuffle();
      return;
    }
    const enableShuffle = !shuffleRef.current;
    const currentSongId = playback.activeSongId;
    let nextQueue;
    if (enableShuffle) {
      const current = currentQueue.find(song =>
        String(song.id) === String(currentSongId)
      );
      const remaining = currentQueue.filter(song =>
        String(song.id) !== String(currentSongId)
      );
      nextQueue = current ? [current, ...shuffleSongs(remaining)] : shuffleSongs(currentQueue);
    } else {
      const playlist = playlistsRef.current.find(
        item => item.id === activePlaylistIdRef.current
      );
      nextQueue = playlist
        ? playlist.songIds.map(id => songById.get(String(id))).filter(Boolean)
        : songsRef.current;
    }
    try {
      await activatePlaybackQueue(
        nextQueue,
        activePlaylistIdRef.current,
        enableShuffle,
        currentSongId
      );
    } catch (playbackError) {
      console.error('Could not update shuffle order:', playbackError);
    }
  }, [
    activatePlaybackQueue,
    playback.activeSongId,
    playbackActions,
    songById,
  ]);

  const handleCycleRepeat = useCallback(() => {
    const nextMode = playback.repeatMode === 'off'
      ? 'all'
      : playback.repeatMode === 'all' ? 'one' : 'off';
    playbackActions.setRepeatMode(nextMode);
    player.setRepeatMode(nextMode).catch(repeatError => {
      console.error('Could not apply repeat mode:', repeatError);
    });
  }, [playback.repeatMode, playbackActions, player.setRepeatMode]);

  useEffect(() => {
    if (!playlistsLoaded || loading || playbackRestoreCompletedRef.current || !songs.length) {
      return;
    }

    const savedState = playbackQueueState;
    const savedPlaylist = savedState?.playlistId
      ? playlists.find(playlist => playlist.id === savedState.playlistId)
      : null;
    const playlistId = savedPlaylist?.id || null;
    const availableIds = new Set(songs.map(song => String(song.id)));
    let orderedIds = Array.isArray(savedState?.queueSongIds)
      ? savedState.queueSongIds.map(String).filter(id => availableIds.has(id))
      : [];

    if (savedPlaylist) {
      const membership = savedPlaylist.songIds
        .map(String)
        .filter(id => availableIds.has(id));
      const membershipSet = new Set(membership);
      orderedIds = [
        ...orderedIds.filter(id => membershipSet.has(id)),
        ...membership.filter(id => !orderedIds.includes(id)),
      ];
    } else {
      orderedIds = [
        ...orderedIds,
        ...songs
          .map(song => String(song.id))
          .filter(id => !orderedIds.includes(id)),
      ];
    }

    const queue = orderedIds.map(id => songById.get(id)).filter(Boolean);
    if (!queue.length) return;
    playbackRestoreCompletedRef.current = true;
    playbackQueueRef.current = queue;
    activePlaylistIdRef.current = playlistId;
    setPlaybackQueueIds(orderedIds);
    setActivePlaylistId(playlistId);
    playbackActions.setShuffle(!!savedState?.isShuffle);
    shuffleRef.current = !!savedState?.isShuffle;
    playbackActions.setRepeatMode(savedState?.repeatMode || 'off');
    playbackActions.clearHistory();
    player.restoreQueue(queue, savedState?.currentSongId || playback.activeSongId)
      .then(() => player.setRepeatMode(savedState?.repeatMode || 'off'))
      .then(() => savePlaybackQueue({
        playlistId,
        queueSongIds: orderedIds,
        currentSongId: savedState?.currentSongId || playback.activeSongId,
        isShuffle: !!savedState?.isShuffle,
        repeatMode: savedState?.repeatMode || 'off',
      }))
      .catch(restoreError => {
        console.error('Could not restore the saved playback queue:', restoreError);
      });
  }, [
    loading,
    playback.activeSongId,
    playbackActions,
    playbackQueueState,
    player.restoreQueue,
    player.setRepeatMode,
    playlists,
    playlistsLoaded,
    savePlaybackQueue,
    songById,
    songs,
  ]);

  useEffect(() => {
    if (!playbackRestoreCompletedRef.current || !activePlaylistId) return;
    const playlist = playlists.find(item => item.id === activePlaylistId);
    if (!playlist) {
      const queue = songsRef.current;
      const queueIds = queue.map(song => String(song.id));
      playbackQueueRef.current = queue;
      activePlaylistIdRef.current = null;
      setActivePlaylistId(null);
      setPlaybackQueueIds(queueIds);
      player.setQueue(queue)
        .then(() => savePlaybackQueue({
          playlistId: null,
          queueSongIds: queueIds,
          currentSongId: playback.activeSongId,
          isShuffle: false,
          repeatMode: repeatModeRef.current,
        }))
        .catch(queueError => console.error('Could not replace the deleted playlist queue:', queueError));
      playbackActions.setShuffle(false);
      playbackActions.clearHistory();
      return;
    }

    const availableIds = playlist.songIds
      .map(String)
      .filter(id => songById.has(id));
    const availableSet = new Set(availableIds);
    const currentIds = playbackQueueRef.current.map(song => String(song.id));
    const isShuffle = shuffleRef.current;
    const nextIds = isShuffle
      ? [
          ...currentIds.filter(id => availableSet.has(id)),
          ...availableIds.filter(id => !currentIds.includes(id)),
        ]
      : availableIds;
    if (nextIds.length === currentIds.length &&
      nextIds.every((id, index) => id === currentIds[index])
    ) return;

    const queue = nextIds.map(id => songById.get(id)).filter(Boolean);
    playbackQueueRef.current = queue;
    setPlaybackQueueIds(nextIds);
    playbackActions.clearHistory();
    player.setQueue(queue)
      .then(() => savePlaybackQueue({
        playlistId: playlist.id,
        queueSongIds: nextIds,
        currentSongId: playback.activeSongId,
        isShuffle,
        repeatMode: repeatModeRef.current,
      }))
      .catch(queueError => console.error('Could not synchronize the active playlist queue:', queueError));
  }, [
    activePlaylistId,
    playback.activeSongId,
    playback.isShuffle,
    playbackActions,
    player.setQueue,
    playlists,
    savePlaybackQueue,
    songById,
  ]);

  useEffect(() => {
    if (!playbackRestoreCompletedRef.current || !playbackQueueIds) return;
    savePlaybackQueue({
      playlistId: activePlaylistId,
      queueSongIds: playbackQueueIds,
      currentSongId: playback.activeSongId,
      isShuffle: playback.isShuffle,
      repeatMode: playback.repeatMode,
    });
  }, [
    activePlaylistId,
    playback.activeSongId,
    playback.isShuffle,
    playback.repeatMode,
    playbackQueueIds,
    savePlaybackQueue,
  ]);

  const handleToggleCurrent = useCallback(() => {
    if (!currentSong) return;
    player.toggle(currentSong).catch(() => {});
  }, [currentSong, player]);

  const handleSeek = useCallback(
    async (song, position) => {
      await player.seek(song, position).catch(() => {});
    },
    [player]
  );

  const handlePickFolder = useCallback(async () => {
    const permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (permissions?.granted && permissions.directoryUri) {
      await scanFolder(permissions.directoryUri);
      handleSelectTab('library');
    }
  }, [scanFolder, handleSelectTab]);

  const handleChooseManagerFolder = useCallback(async () => {
    try {
      const permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(lastFolder);
      if (!permissions?.granted || !permissions.directoryUri) return;
      handleSelectTab('manager');
      scanFolder(permissions.directoryUri);
    } catch (folderError) {
      console.error('Could not select the music directory:', folderError);
    }
  }, [handleSelectTab, lastFolder, scanFolder]);

  const handleManagerLibraryChanged = useCallback(async (oldUri, updatedSong) => {
    const oldId = String(oldUri);
    const newId = String(updatedSong?.id || updatedSong?.uri || oldId);
    if (updatedSong && newId !== oldId) replaceSongId(oldId, newId);
    if (!updatedSong) removeSongFromPlaylists(oldId);

    const previousSong = songsRef.current.find(song =>
      String(song.id) === oldId || String(song.uri) === oldId
    );
    const replacementSong = updatedSong && previousSong
      ? new Song({ ...previousSong, ...updatedSong, id: newId, uri: newId })
      : null;
    const nextQueue = playbackQueueRef.current
      .map(song => String(song.id) === oldId || String(song.uri) === oldId
        ? replacementSong
        : song)
      .filter(Boolean);
    playbackQueueRef.current = nextQueue;
    setPlaybackQueueIds(previous => (
      Array.isArray(previous) ? nextQueue.map(song => String(song.id)) : previous
    ));

    if (String(playback.activeSongId) === oldId) {
      if (replacementSong && newId !== oldId) {
        bindSongCallbacks(replacementSong);
        playbackActions.setActiveSongId(newId);
      } else if (!updatedSong) {
        if (previousSong) player.stop(previousSong).catch(() => {});
        playbackActions.setActiveSongId(null);
        playbackActions.setPlaying(false);
        playbackActions.setIndex(-1);
      }
    }

    setSongs(previous => {
      const index = previous.findIndex(song =>
        String(song.id) === oldId || String(song.uri) === oldId
      );
      if (index < 0) return previous;
      if (!updatedSong) return previous.filter((_, songIndex) => songIndex !== index);
      return previous.map((song, songIndex) =>
        songIndex === index
          ? replacementSong || new Song({ ...song, ...updatedSong, id: newId })
          : song
      );
    });

    try {
      await player.setQueue(nextQueue);
      await player.setRepeatMode(repeatModeRef.current);
      if (
        replacementSong &&
        newId !== oldId &&
        String(playback.activeSongId) === oldId
      ) {
        await player.loadAndPlay(replacementSong);
      }
    } catch (queueError) {
      console.error('Could not synchronize playback after a file change:', queueError);
    }
  }, [
    bindSongCallbacks,
    playback.activeSongId,
    playbackActions,
    player,
    removeSongFromPlaylists,
    replaceSongId,
    setSongs,
  ]);

  const handleRescanFolder = useCallback(async () => {
    if (!lastFolder) return;
    await scanFolder(lastFolder);
  }, [lastFolder, scanFolder]);

  const handleRefreshManagedLibrary = useCallback(async () => {
    if (lastFolder) {
      await scanFolder(lastFolder);
    } else {
      await reload();
    }
  }, [lastFolder, reload, scanFolder]);

  const handleBatchMetadataLoaded = useCallback(() => {
    setSongs(prev => [...prev]);
  }, [setSongs]);

  const handleToggleFavorite = useCallback(
    (song) => {
      if (!song?.id) return;
      toggleFavorite(song.id);
    },
    [toggleFavorite]
  );

  const handleOpenFolders = useCallback(() => handleSelectTab('folders'), [handleSelectTab]);

  return (
    <View style={styles.container}>
      <HeaderBar title={TAB_TITLES[activeTab]} />

      <Animated.View style={[styles.screenStage, { opacity: tabFade }]}>
        {activeTab === 'library' && (
          <LibraryScreen
            songs={songs}
            loading={loading}
            scanning={scanning}
            scanProgress={scanProgress}
            error={error}
            activeSongId={playback.activeSongId}
            isPlaying={playback.isPlaying}
            favoriteSet={favoriteSet}
            onSelectSong={handleSelectSong}
            onToggleFavorite={handleToggleFavorite}
            onShufflePlay={handleShufflePlay}
            onOpenFolders={handleOpenFolders}
            onClearError={clearError}
            onLoadCover={loadCover}
            onBatchMetadataLoaded={handleBatchMetadataLoaded}
          />
        )}

        {activeTab === 'playlists' && (
          <PlaylistsScreen
            songs={songs}
            libraryRootUri={lastFolder}
            playlists={playlists}
            activeSongId={playback.activeSongId}
            isPlaying={playback.isPlaying}
            favoriteSet={favoriteSet}
            onCreatePlaylist={createPlaylist}
            onDeletePlaylist={deletePlaylist}
            onRenamePlaylist={renamePlaylist}
            onToggleSongInPlaylist={toggleSongInPlaylist}
            onToggleFavorite={handleToggleFavorite}
            onReorderPlaylistSongs={reorderPlaylistSongs}
            onRemoveSongFromPlaylist={removeSongFromPlaylist}
            onAddSongsToPlaylist={addSongsToPlaylist}
            onPlayPlaylist={playPlaylist}
            onSelectPlaylistSong={handleSelectPlaylistSong}
            onShufflePlaylist={(playlistId, playlistSongs) =>
              playPlaylist(playlistId, playlistSongs, 0, true)}
            error={playlistError}
            onClearError={clearPlaylistError}
          />
        )}

        {activeTab === 'folders' && (
          <FoldersScreen
            lastFolder={lastFolder}
            songCount={songs.length}
            scanning={scanning}
            scanProgress={scanProgress}
            error={error}
            onPickFolder={handlePickFolder}
            onRescanFolder={handleRescanFolder}
          />
        )}

        {activeTab === 'manager' && (
          <MusicFileManagerScreen
            rootUri={lastFolder}
            songs={songs}
            onChooseFolder={handleChooseManagerFolder}
            onLibraryChanged={handleManagerLibraryChanged}
            onRefreshLibrary={handleRefreshManagedLibrary}
            navigationRef={managerNavigationRef}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            songCount={songs.length}
            playlistCount={playlists.length}
            lastFolder={lastFolder}
            onReloadCache={reload}
            onOpenFolders={handleOpenFolders}
          />
        )}
      </Animated.View>

      <MiniPlayerBar
        song={currentSong}
        isPlaying={playback.isPlaying}
        onPressOpen={() => setIsPlayerOpen(true)}
        onPressPrevious={handlePrev}
        onPressToggle={handleToggleCurrent}
        onPressNext={handleNext}
      />

      <BottomTabBar activeTab={activeTab} onSelectTab={handleSelectTab} />

      <NowPlayingModal
        visible={isPlayerOpen && !!currentSong}
        song={currentSong}
        isPlaying={playback.isPlaying}
        contextLabel={
          playbackContext?.songId === String(currentSong?.id)
            ? playbackContext.label
            : null
        }
        isShuffle={playback.isShuffle}
        repeatMode={playback.repeatMode}
        isFavorite={currentSong ? isFavorite(currentSong.id) : false}
        onClose={() => setIsPlayerOpen(false)}
        onTogglePlay={handleToggleCurrent}
        onNext={() => handleNext(false)}
        onPrev={handlePrev}
        onSeek={handleSeek}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={handleCycleRepeat}
        onToggleFavorite={handleToggleFavorite}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  screenStage: {
    flex: 1,
  },
});
