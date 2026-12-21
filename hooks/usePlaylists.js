import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const PLAYLISTS_STORAGE_KEY = 'iammusic_playlists_v1';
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
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(PLAYLISTS_STORAGE_KEY);
        if (!active) return;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length) {
            const hasFav = parsed.some(p => p.id === FAVORITES_ID);
            setPlaylists(hasFav ? parsed : [DEFAULT_PLAYLISTS[0], ...parsed]);
          }
        }
      } catch {
        // Keep defaults on storage parse failure
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const persist = useCallback((nextPlaylists) => {
    AsyncStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(nextPlaylists)).catch(() => {});
  }, []);

  const createPlaylist = useCallback(
    (name) => {
      const trimmed = String(name || '').trim();
      if (!trimmed) return null;
      const newPlaylist = {
        id: `pl_${Date.now()}`,
        name: trimmed,
        songIds: [],
        isSystem: false,
        createdAt: Date.now(),
      };
      setPlaylists(prev => {
        const next = [...prev, newPlaylist];
        persist(next);
        return next;
      });
      return newPlaylist;
    },
    [persist]
  );

  const deletePlaylist = useCallback(
    (playlistId) => {
      if (playlistId === FAVORITES_ID) return;
      setPlaylists(prev => {
        const next = prev.filter(p => p.id !== playlistId);
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const toggleSongInPlaylist = useCallback(
    (playlistId, songId) => {
      const idStr = String(songId);
      setPlaylists(prev => {
        const next = prev.map(p => {
          if (p.id !== playlistId) return p;
          const exists = p.songIds.includes(idStr);
          return {
            ...p,
            songIds: exists ? p.songIds.filter(id => id !== idStr) : [...p.songIds, idStr],
          };
        });
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const addSongsToPlaylist = useCallback(
    (playlistId, songIds) => {
      const incoming = songIds.map(String);
      setPlaylists(prev => {
        const next = prev.map(p => {
          if (p.id !== playlistId) return p;
          const set = new Set(p.songIds);
          for (const id of incoming) set.add(id);
          return { ...p, songIds: Array.from(set) };
        });
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const isFavorite = useCallback(
    (songId) => {
      const fav = playlists.find(p => p.id === FAVORITES_ID);
      return fav ? fav.songIds.includes(String(songId)) : false;
    },
    [playlists]
  );

  const toggleFavorite = useCallback(
    (songId) => toggleSongInPlaylist(FAVORITES_ID, songId),
    [toggleSongInPlaylist]
  );

  return {
    playlists,
    loaded,
    createPlaylist,
    deletePlaylist,
    toggleSongInPlaylist,
    addSongsToPlaylist,
    isFavorite,
    toggleFavorite,
  };
}
