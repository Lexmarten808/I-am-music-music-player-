import { useCallback } from 'react';
import playerService from '../services/playerService';

export default function usePlayerControls() {
  const loadAndPlay = useCallback(async (song) => {
    if (!song) return;
    await playerService.play(song);
  }, []);

  const play = useCallback((song) => (song ? playerService.play(song) : Promise.resolve()), []);
  const pause = useCallback((song) => (song ? playerService.pause(song) : Promise.resolve()), []);
  const toggle = useCallback((song) => (song ? playerService.togglePlayPause(song) : Promise.resolve()), []);
  const stop = useCallback((song) => (song ? playerService.stop(song) : Promise.resolve()), []);
  const seek = useCallback(
    (song, position) => (song ? playerService.seek(song, position) : Promise.resolve()),
    []
  );
  const setQueue = useCallback(songs => playerService.setPlaybackQueue(songs), []);
  const restoreQueue = useCallback(
    (songs, currentSongId) => playerService.restorePlaybackQueue(songs, currentSongId),
    []
  );
  const setRepeatMode = useCallback(
    mode => playerService.setRepeatMode(mode),
    []
  );

  return {
    loadAndPlay,
    play,
    pause,
    toggle,
    stop,
    seek,
    setQueue,
    restoreQueue,
    setRepeatMode,
  };
}
