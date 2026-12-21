import React, { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import TrackPlayer, { Event, State } from 'react-native-track-player';
import playerService from '../services/playerService';

const initialState = {
  activeSongId: null,
  isPlaying: false,
  currentIndex: -1,
  isShuffle: false,
  repeatMode: 'off', // 'off' | 'all' | 'one'
  history: [],
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_ACTIVE_SONG_ID':
      if (String(state.activeSongId) === String(action.payload) && (state.activeSongId == null) === (action.payload == null)) {
        return state;
      }
      return { ...state, activeSongId: action.payload };
    case 'SET_PLAYING': {
      const next = !!action.payload;
      return state.isPlaying === next ? state : { ...state, isPlaying: next };
    }
    case 'SET_INDEX':
      return state.currentIndex === action.payload ? state : { ...state, currentIndex: action.payload };
    case 'TOGGLE_SHUFFLE':
      return { ...state, isShuffle: !state.isShuffle };
    case 'SET_SHUFFLE': {
      const next = !!action.payload;
      return state.isShuffle === next ? state : { ...state, isShuffle: next };
    }
    case 'SET_REPEAT_MODE': {
      const next = ['off', 'all', 'one'].includes(action.payload) ? action.payload : 'off';
      return state.repeatMode === next ? state : { ...state, repeatMode: next };
    }
    case 'CYCLE_REPEAT': {
      const next =
        state.repeatMode === 'off' ? 'all' : state.repeatMode === 'all' ? 'one' : 'off';
      return { ...state, repeatMode: next };
    }
    case 'PUSH_HISTORY':
      return { ...state, history: state.history.concat(action.payload) };
    case 'POP_HISTORY':
      return { ...state, history: state.history.slice(0, -1) };
    case 'CLEAR_HISTORY':
      return state.history.length ? { ...state, history: [] } : state;
    case 'RESET':
      return { ...initialState };
    default:
      return state;
  }
}

const PlaybackStateContext = createContext(null);
const PlaybackProgressContext = createContext(null);

export function PlaybackProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [progress, setProgress] = useState({ position: 0, duration: 0 });

  const activeSongIdRef = useRef(state.activeSongId);
  const isPlayingRef = useRef(state.isPlaying);
  const playbackEventVersionRef = useRef({ activeTrack: 0, playbackState: 0 });
  activeSongIdRef.current = state.activeSongId;
  isPlayingRef.current = state.isPlaying;

  useEffect(() => {
    let mounted = true;

    const clearActiveTrack = () => {
      dispatch({ type: 'SET_ACTIVE_SONG_ID', payload: null });
      dispatch({ type: 'SET_INDEX', payload: -1 });
      dispatch({ type: 'SET_PLAYING', payload: false });
      setProgress({ position: 0, duration: 0 });
    };

    const activeTrackSubscription = TrackPlayer.addEventListener(
      Event.PlaybackActiveTrackChanged,
      ({ track }) => {
        playbackEventVersionRef.current.activeTrack += 1;
        if (!track?.id) {
          playbackEventVersionRef.current.playbackState += 1;
          clearActiveTrack();
          return;
        }
        dispatch({ type: 'SET_ACTIVE_SONG_ID', payload: String(track.id) });
      }
    );

    const playbackStateSubscription = TrackPlayer.addEventListener(
      Event.PlaybackState,
      ({ state: playbackState }) => {
        playbackEventVersionRef.current.playbackState += 1;
        dispatch({
          type: 'SET_PLAYING',
          payload: playbackState === State.Playing,
        });
      }
    );

    const unsubscribe = playerService.onActiveSongChange((songId, playing, position, duration) => {
      if (!songId) {
        playbackEventVersionRef.current.activeTrack += 1;
        playbackEventVersionRef.current.playbackState += 1;
        clearActiveTrack();
        return;
      }

      playbackEventVersionRef.current.activeTrack += 1;
      if (typeof playing === 'boolean') {
        playbackEventVersionRef.current.playbackState += 1;
      }

      const nextId = String(songId);
      if (String(activeSongIdRef.current) !== nextId) {
        dispatch({ type: 'SET_ACTIVE_SONG_ID', payload: nextId });
      }
      if (typeof playing === 'boolean' && isPlayingRef.current !== playing) {
        dispatch({ type: 'SET_PLAYING', payload: playing });
      }

      if (typeof position === 'number' || typeof duration === 'number') {
        setProgress(prev => {
          const nextPos = typeof position === 'number' ? Math.max(0, position) : prev.position;
          const nextDur = typeof duration === 'number' && duration > 0 ? duration : prev.duration;
          if (prev.position === nextPos && prev.duration === nextDur) return prev;
          return { position: nextPos, duration: nextDur };
        });
      }
    });

    const queryEventVersion = { ...playbackEventVersionRef.current };
    const syncCurrentTrack = async () => {
      const [track, playbackState] = await Promise.all([
        TrackPlayer.getActiveTrack().catch(() => undefined),
        TrackPlayer.getPlaybackState().catch(() => undefined),
      ]);

      if (!mounted) return;

      const activeTrackChanged =
        playbackEventVersionRef.current.activeTrack !== queryEventVersion.activeTrack;
      const playbackStateChanged =
        playbackEventVersionRef.current.playbackState !== queryEventVersion.playbackState;

      if (!activeTrackChanged) {
        if (!track?.id) {
          dispatch({ type: 'SET_ACTIVE_SONG_ID', payload: null });
          dispatch({ type: 'SET_INDEX', payload: -1 });
        } else {
          dispatch({ type: 'SET_ACTIVE_SONG_ID', payload: String(track.id) });
        }
      }

      if (!activeTrackChanged && !playbackStateChanged) {
        dispatch({
          type: 'SET_PLAYING',
          payload: !!track?.id && playbackState?.state === State.Playing,
        });
      }
      if (!track?.id && !activeTrackChanged && !playbackStateChanged) {
        setProgress({ position: 0, duration: 0 });
      }
    };

    syncCurrentTrack();

    return () => {
      mounted = false;
      activeTrackSubscription.remove();
      playbackStateSubscription.remove();
      unsubscribe();
    };
  }, []);

  const actions = useMemo(
    () => ({
      setActiveSongId: (id) => dispatch({ type: 'SET_ACTIVE_SONG_ID', payload: id ? String(id) : null }),
      setPlaying: (value) => dispatch({ type: 'SET_PLAYING', payload: value }),
      setIndex: (index) => dispatch({ type: 'SET_INDEX', payload: index }),
      toggleShuffle: () => dispatch({ type: 'TOGGLE_SHUFFLE' }),
      setShuffle: (value) => dispatch({ type: 'SET_SHUFFLE', payload: value }),
      setRepeatMode: (value) => dispatch({ type: 'SET_REPEAT_MODE', payload: value }),
      cycleRepeat: () => dispatch({ type: 'CYCLE_REPEAT' }),
      pushHistory: (index) => dispatch({ type: 'PUSH_HISTORY', payload: index }),
      popHistory: () => dispatch({ type: 'POP_HISTORY' }),
      clearHistory: () => dispatch({ type: 'CLEAR_HISTORY' }),
      setPosition: (position) =>
        setProgress(prev => {
          const nextPos = Math.max(0, position || 0);
          return prev.position === nextPos ? prev : { ...prev, position: nextPos };
        }),
      setDuration: (duration) =>
        setProgress(prev => {
          const nextDur = Math.max(0, duration || 0);
          return prev.duration === nextDur ? prev : { ...prev, duration: nextDur };
        }),
      reset: () => {
        dispatch({ type: 'RESET' });
        setProgress({ position: 0, duration: 0 });
      },
    }),
    []
  );

  const stateValue = useMemo(() => ({ state, actions }), [state, actions]);
  const progressValue = useMemo(
    () => ({
      position: progress.position,
      duration: progress.duration,
      setPosition: actions.setPosition,
      setDuration: actions.setDuration,
    }),
    [progress.position, progress.duration, actions.setPosition, actions.setDuration]
  );

  return (
    <PlaybackStateContext.Provider value={stateValue}>
      <PlaybackProgressContext.Provider value={progressValue}>
        {children}
      </PlaybackProgressContext.Provider>
    </PlaybackStateContext.Provider>
  );
}

export function usePlaybackState() {
  const value = useContext(PlaybackStateContext);
  if (!value) {
    throw new Error('usePlaybackState must be used inside PlaybackProvider');
  }
  return value;
}

export function usePlaybackProgress() {
  const value = useContext(PlaybackProgressContext);
  if (!value) {
    throw new Error('usePlaybackProgress must be used inside PlaybackProvider');
  }
  return value;
}

// Backward-compatible hook (prefer usePlaybackState / usePlaybackProgress separately).
export function usePlayback() {
  const { state, actions } = usePlaybackState();
  const { position, duration } = usePlaybackProgress();
  return {
    state: { ...state, position, duration },
    actions,
  };
}

export default PlaybackStateContext;
