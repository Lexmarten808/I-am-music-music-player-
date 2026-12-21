import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, StyleSheet, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import useMusicLibrary from '../hooks/useMusicLibrary';
import usePlayerControls from '../hooks/usePlayerControls';
import usePlaylists from '../hooks/usePlaylists';
import { usePlaybackState } from './PlaybackContext';
import HeaderBar from './components/HeaderBar';
import BottomTabBar from './components/BottomTabBar';
import MiniPlayerBar from './components/MiniPlayerBar';
import NowPlayingModal from './components/NowPlayingModal';
import LibraryScreen from './screens/LibraryScreen';
import PlaylistsScreen from './screens/PlaylistsScreen';
import FoldersScreen from './screens/FoldersScreen';
import SettingsScreen from './screens/SettingsScreen';
import { colors } from './theme';

const TAB_TITLES = {
  library: 'I am music',
  playlists: 'Playlists',
  folders: 'Music Folders',
  settings: 'Settings',
};

export default function MainScreen() {
  const [activeTab, setActiveTab] = useState('library');
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [playbackContext, setPlaybackContext] = useState(null);

  const tabFade = useRef(new Animated.Value(1)).current;
  const songsRef = useRef([]);
  const indexByIdRef = useRef(new Map());
  const activeIndexRef = useRef(-1);
  const shuffleRef = useRef(false);
  const repeatModeRef = useRef('off');
  const historyRef = useRef([]);
  const handleNextRef = useRef(null);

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
  } = usePlaylists();

  const { songById, indexById } = useMemo(() => {
    const byId = new Map();
    const idxById = new Map();
    for (let i = 0; i < songs.length; i++) {
      const idStr = String(songs[i].id);
      byId.set(idStr, songs[i]);
      idxById.set(idStr, i);
    }
    return { songById: byId, indexById: idxById };
  }, [songs]);

  const favoriteSet = useMemo(() => {
    const fav = playlists.find(p => p.id === 'favorites');
    return new Set((fav?.songIds || []).map(String));
  }, [playlists]);

  const currentSong =
    playback.activeSongId != null ? songById.get(String(playback.activeSongId)) || null : null;

  const derivedIndex =
    playback.activeSongId != null ? (indexById.get(String(playback.activeSongId)) ?? -1) : -1;

  songsRef.current = songs;
  indexByIdRef.current = indexById;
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

  const playSongAtIndex = useCallback(
    async (index) => {
      const list = songsRef.current;
      const target = list[index];
      if (!target) return;
      playbackActions.setIndex(index);
      bindSongCallbacks(target);
      await player.loadAndPlay(target).catch(() => {});
    },
    [bindSongCallbacks, playbackActions, player]
  );

  const handleSelectSong = useCallback(
    async (song, contextLabel) => {
      if (!song) return;
      setPlaybackContext(
        contextLabel ? { songId: String(song.id), label: contextLabel } : null
      );
      const idx = indexByIdRef.current.get(String(song.id)) ?? -1;
      if (idx >= 0 && idx === activeIndexRef.current) {
        player.toggle(song).catch(() => {});
        return;
      }
      if (idx >= 0) {
        playbackActions.setIndex(idx);
      }
      bindSongCallbacks(song);
      player.loadAndPlay(song).catch(() => {});
    },
    [bindSongCallbacks, playbackActions, player]
  );

  const handleNext = useCallback(
    async (fromQueueEnd = false) => {
      const list = songsRef.current;
      if (!list.length) return;

      const curIdx = activeIndexRef.current;
      let nextIndex;

      if (shuffleRef.current) {
        if (list.length === 1) {
          nextIndex = 0;
        } else {
          do {
            nextIndex = Math.floor(Math.random() * list.length);
          } while (nextIndex === curIdx);
        }
        if (curIdx >= 0) {
          playbackActions.pushHistory(curIdx);
        }
      } else {
        if (fromQueueEnd && repeatModeRef.current === 'off' && curIdx === list.length - 1) {
          return;
        }
        nextIndex = curIdx >= 0 ? (curIdx + 1) % list.length : 0;
      }

      await playSongAtIndex(nextIndex);
    },
    [playSongAtIndex, playbackActions]
  );

  const handlePrev = useCallback(async () => {
    const list = songsRef.current;
    if (!list.length) return;

    const curIdx = activeIndexRef.current;
    let prevIndex;

    if (shuffleRef.current && historyRef.current.length) {
      prevIndex = historyRef.current[historyRef.current.length - 1];
      playbackActions.popHistory();
    } else if (curIdx <= 0) {
      prevIndex = list.length - 1;
    } else {
      prevIndex = curIdx - 1;
    }

    await playSongAtIndex(prevIndex);
  }, [playSongAtIndex, playbackActions]);

  handleNextRef.current = handleNext;

  const handleShufflePlay = useCallback(async () => {
    const list = songsRef.current;
    if (!list.length) return;
    if (!shuffleRef.current) {
      playbackActions.setShuffle(true);
    }
    const randomIdx = Math.floor(Math.random() * list.length);
    await playSongAtIndex(randomIdx);
  }, [playSongAtIndex, playbackActions]);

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

  const handleRescanFolder = useCallback(async () => {
    if (!lastFolder) return;
    await scanFolder(lastFolder);
  }, [lastFolder, scanFolder]);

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
            playlists={playlists}
            activeSongId={playback.activeSongId}
            isPlaying={playback.isPlaying}
            favoriteSet={favoriteSet}
            onCreatePlaylist={createPlaylist}
            onDeletePlaylist={deletePlaylist}
            onToggleSongInPlaylist={toggleSongInPlaylist}
            onToggleFavorite={handleToggleFavorite}
            onSelectSong={handleSelectSong}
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
        onToggleShuffle={playbackActions.toggleShuffle}
        onCycleRepeat={playbackActions.cycleRepeat}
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
