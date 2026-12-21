import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { usePlaybackProgress } from '../PlaybackContext';
import ArtworkImage from './ArtworkImage';
import { colors, layout, radii, shadows, spacing, typography } from '../theme';

// Isolated progress line so 1s playback ticks only re-render this 2px indicator,
// never MiniPlayerBar's artwork/labels or the song list.
const MiniPlayerProgressLine = React.memo(function MiniPlayerProgressLine({ fallbackDuration = 0 }) {
  const { position, duration } = usePlaybackProgress();
  const total = duration > 0 ? duration : fallbackDuration || 0;
  const pct = total > 0 ? Math.min(100, Math.max(0, (position / total) * 100)) : 0;

  return (
    <View style={styles.progressTrack} pointerEvents="none">
      <View style={[styles.progressFill, { width: `${pct}%` }]} />
    </View>
  );
});

function MiniPlayerBar({
  song,
  isPlaying,
  onPressOpen,
  onPressPrevious,
  onPressToggle,
  onPressNext,
}) {
  if (!song) return null;

  return (
    <View style={styles.outerWrap}>
      <TouchableOpacity
        activeOpacity={0.86}
        onPress={onPressOpen}
        accessibilityRole="button"
        accessibilityLabel={`Open player for ${song.title}`}
        style={styles.card}
      >
        <View style={styles.contentRow}>
          <ArtworkImage uri={song.cover} size={44} borderRadius={radii.sm} />

          <View style={styles.meta}>
            <Text style={styles.title} numberOfLines={1}>
              {song.title || 'Unknown Title'}
            </Text>
            <Text style={styles.artist} numberOfLines={1}>
              {song.artist || 'Unknown Artist'}
            </Text>
          </View>

          <TouchableOpacity
            onPress={(event) => {
              event?.stopPropagation?.();
              onPressPrevious?.();
            }}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Previous track"
            style={styles.skipButton}
          >
            <MaterialIcons name="skip-previous" size={22} color={colors.textPrimary} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={(e) => {
              e?.stopPropagation?.();
              onPressToggle?.();
            }}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
            style={styles.playButton}
          >
            <MaterialIcons
              name={isPlaying ? 'pause' : 'play-arrow'}
              size={24}
              color={colors.textOnAccent}
            />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={(event) => {
              event?.stopPropagation?.();
              onPressNext?.();
            }}
            activeOpacity={0.75}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Next track"
            style={styles.skipButton}
          >
            <MaterialIcons name="skip-next" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <MiniPlayerProgressLine fallbackDuration={song.duration} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    backgroundColor: colors.bgPrimary,
  },
  card: {
    height: layout.miniPlayerHeight,
    backgroundColor: colors.surfaceMiniPlayer,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderAccent,
    overflow: 'hidden',
    justifyContent: 'space-between',
    ...shadows.miniPlayer,
  },
  contentRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  meta: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    ...typography.trackTitle,
    fontSize: 14,
  },
  artist: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  playButton: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipButton: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: colors.surfaceHover,
  },
  progressFill: {
    height: 2.5,
    backgroundColor: colors.accentBright,
  },
});

export default React.memo(MiniPlayerBar);
