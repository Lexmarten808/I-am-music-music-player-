import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import songLibraryService from '../services/songLibraryService';

const LEGACY_PLAYLISTS_STORAGE_KEY = 'iammusic_playlists_v1';
const FAVORITES_ID = 'favorites';

const DEFAULT_PLAYLISTS = [
  {
    id: FAVORITES_ID,
    name: 'Favorites',
    songIds: [],
    isSystem: true,
    createdAt: 0,
  },
];

export default function usePlaylists() {
  const [playlists, setPlaylists] = useState(DEFAULT_PLAYLISTS);
  const [playbackQueueState, setPlaybackQueueState] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);

  const reportError = useCallback((operationError) => {
    const message = operationError?.message || 'Playlist data could not be saved.';
    setError(message);
    console.error('Playlist persistence failed:', operationError);
  }, []);

  const refreshPlaylists = useCallback(async () => {
    const savedPlaylists = await songLibraryService.getPlaylists();
    setPlaylists(savedPlaylists);
    return savedPlaylists;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      let legacyAvailable = false;
      let legacyPlaylists = [];
      let legacyRaw = null;
      let legacyReadError = null;
      try {
        legacyRaw = await AsyncStorage.getItem(LEGACY_PLAYLISTS_STORAGE_KEY);
        legacyAvailable = true;
        if (legacyRaw) {
          const parsed = JSON.parse(legacyRaw);
          if (Array.isArray(parsed)) legacyPlaylists = parsed;
          else throw new Error('Stored playlists have an unexpected format.');
        }
      } catch (loadError) {
        legacyReadError = loadError;
      }

      try {
        let cleanupError = null;
        if (legacyAvailable) {
          await songLibraryService.migrateLegacyPlaylists(legacyPlaylists);
          if (legacyRaw) {
            try {
              await AsyncStorage.removeItem(LEGACY_PLAYLISTS_STORAGE_KEY);
            } catch (removeError) {
              cleanupError = removeError;
            }
          }
        }
        const [savedPlaylists, savedQueueState] = await Promise.all([
          songLibraryService.getPlaylists(),
          songLibraryService.getPlaybackQueueState(),
        ]);
        if (!active) return;
        setPlaylists(savedPlaylists);
        setPlaybackQueueState(savedQueueState);
        setError(legacyReadError
          ? `Legacy playlists could not be read: ${legacyReadError.message}`
          : cleanupError
            ? `Playlists were imported, but old local data could not be cleaned up: ${cleanupError.message}`
            : null);
      } catch (loadError) {
        if (active) reportError(loadError);
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [reportError]);

  const mutate = useCallback(async (operation, fallback = false) => {
    if (!loaded) {
      setError('Playlists are still loading. Try again shortly.');
      return fallback;
    }
    setError(null);
    try {
      const result = await operation();
      try {
        await refreshPlaylists();
      } catch (refreshError) {
        reportError(new Error(
          `The playlist change was saved, but the list could not refresh: ${refreshError.message}`
        ));
      }
      return result;
    } catch (operationError) {
      reportError(operationError);
      return fallback;
    }
  }, [loaded, refreshPlaylists, reportError]);

  const createPlaylist = useCallback(
    name => mutate(() => songLibraryService.createPlaylist(name), null),
    [mutate]
  );
  const renamePlaylist = useCallback(
    (playlistId, name) => mutate(async () => {
      await songLibraryService.renamePlaylist(playlistId, name);
      return true;
    }, false),
    [mutate]
  );
  const deletePlaylist = useCallback(
    playlistId => mutate(async () => {
      await songLibraryService.deletePlaylist(playlistId);
      return true;
    }, false),
    [mutate]
  );
  const toggleSongInPlaylist = useCallback(
    (playlistId, songId) => mutate(
      () => songLibraryService.toggleSongInPlaylist(playlistId, songId),
      false
    ),
    [mutate]
  );
  const addSongsToPlaylist = useCallback(
    (playlistId, songIds) => mutate(async () => {
      await songLibraryService.addSongsToPlaylist(playlistId, songIds);
      return true;
    }, false),
    [mutate]
  );
  const removeSongFromPlaylist = useCallback(
    (playlistId, songId) => mutate(async () => {
      await songLibraryService.removeSongFromPlaylist(playlistId, songId);
      return true;
    }, false),
    [mutate]
  );
  const reorderPlaylistSongs = useCallback(
    (playlistId, songIds) => mutate(async () => {
      await songLibraryService.reorderPlaylistSongs(playlistId, songIds);
      return true;
    }, false),
    [mutate]
  );

  const replaceSongId = useCallback(async () => {
    await mutate(refreshPlaylists, false);
  }, [mutate, refreshPlaylists]);

  const removeSongFromPlaylists = useCallback(async () => {
    await mutate(refreshPlaylists, false);
  }, [mutate, refreshPlaylists]);

  const savePlaybackQueue = useCallback(async state => {
    try {
      await songLibraryService.savePlaybackQueueState(state);
      setPlaybackQueueState({
        playlistId: state?.playlistId || null,
        queueSongIds: Array.from(new Set((state?.queueSongIds || []).map(String))),
        currentSongId: state?.currentSongId || null,
        isShuffle: !!state?.isShuffle,
        repeatMode: ['off', 'all', 'one'].includes(state?.repeatMode)
          ? state.repeatMode
          : 'off',
      });
    } catch (saveError) {
      reportError(saveError);
    }
  }, [reportError]);

  const isFavorite = useCallback(
    songId => {
      const favorites = playlists.find(playlist => playlist.id === FAVORITES_ID);
      return favorites ? favorites.songIds.includes(String(songId)) : false;
    },
    [playlists]
  );

  const toggleFavorite = useCallback(
    songId => toggleSongInPlaylist(FAVORITES_ID, songId),
    [toggleSongInPlaylist]
  );

  return {
    playlists,
    loaded,
    error,
    clearError: () => setError(null),
    playbackQueueState,
    savePlaybackQueue,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    toggleSongInPlaylist,
    addSongsToPlaylist,
    removeSongFromPlaylist,
    reorderPlaylistSongs,
    replaceSongId,
    removeSongFromPlaylists,
    isFavorite,
    toggleFavorite,
    refreshPlaylists,
  };
}
