import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePlaybackProgress } from '../PlaybackContext';
import { colors, radii, spacing, typography } from '../theme';

function formatTime(seconds) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function SeekBar({ fallbackDuration = 0, onSeek }) {
  const { position, duration } = usePlaybackProgress();
  const effectiveDuration = duration > 0 ? duration : fallbackDuration || 0;

  const [isSeeking, setIsSeeking] = useState(false);
  const [dragPos, setDragPos] = useState(0);

  const trackWidthRef = useRef(0);
  const dragPosRef = useRef(0);

  useEffect(() => {
    if (!isSeeking) {
      setDragPos(position || 0);
    }
  }, [position, isSeeking]);

  const computePosition = (locationX) => {
    if (!effectiveDuration || trackWidthRef.current <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, locationX / trackWidthRef.current));
    return ratio * effectiveDuration;
  };

  const handleGrant = (evt) => {
    if (!effectiveDuration || trackWidthRef.current <= 0) return;
    const nextPos = computePosition(evt.nativeEvent.locationX);
    dragPosRef.current = nextPos;
    setDragPos(nextPos);
    setIsSeeking(true);
  };

  const handleMove = (evt) => {
    if (!effectiveDuration || trackWidthRef.current <= 0) return;
    const nextPos = computePosition(evt.nativeEvent.locationX);
    dragPosRef.current = nextPos;
    setDragPos(nextPos);
  };

  const handleRelease = async () => {
    if (!isSeeking) return;
    const finalPos = dragPosRef.current;
    setIsSeeking(false);
    if (effectiveDuration > 0 && typeof onSeek === 'function') {
      await onSeek(finalPos);
    }
  };

  const displayPos = isSeeking ? dragPos : position;
  const pct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (displayPos / effectiveDuration) * 100))
      : 0;

  return (
    <View style={styles.wrapper}>
      <View
        style={styles.touchArea}
        onLayout={(e) => {
          trackWidthRef.current = e.nativeEvent.layout.width;
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={handleGrant}
        onResponderMove={handleMove}
        onResponderRelease={handleRelease}
        onResponderTerminate={handleRelease}
      >
        <View style={styles.track} pointerEvents="none" />
        <View style={[styles.fill, { width: `${pct}%` }]} pointerEvents="none" />
        <View
          style={[
            styles.thumb,
            isSeeking && styles.thumbActive,
            { left: `${pct}%` },
          ]}
          pointerEvents="none"
        />
      </View>

      <View style={styles.timesRow}>
        <Text style={styles.timeText}>{formatTime(displayPos)}</Text>
        <Text style={styles.timeText}>{formatTime(effectiveDuration)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  touchArea: {
    height: 36,
    justifyContent: 'center',
  },
  track: {
    height: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceHover,
    width: '100%',
  },
  fill: {
    position: 'absolute',
    left: 0,
    height: 5,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  thumb: {
    position: 'absolute',
    width: 15,
    height: 15,
    marginLeft: -7.5,
    borderRadius: radii.pill,
    backgroundColor: colors.textPrimary,
    borderWidth: 3,
    borderColor: colors.accent,
  },
  thumbActive: {
    transform: [{ scale: 1.25 }],
    borderColor: colors.accentBright,
  },
  timesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  timeText: {
    ...typography.caption,
    ...typography.tabular,
    color: colors.textSecondary,
  },
});

export default React.memo(SeekBar);
