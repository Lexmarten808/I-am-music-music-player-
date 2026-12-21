import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Dimensions,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '../../utils/safeArea';
import ArtworkImage from './ArtworkImage';
import SeekBar from './SeekBar';
import { colors, radii, shadows, spacing, typography } from '../theme';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const ARTWORK_SIZE = Math.min(SCREEN_WIDTH - 64, SCREEN_HEIGHT * 0.38, 320);

function getNowPlayingContext(song) {
  const album = String(song?.album || '').trim();
  const title = String(song?.title || '').trim();
  if (
    album &&
    album.toLowerCase() !== 'unknown album' &&
    album.toLowerCase() !== title.toLowerCase()
  ) {
    return album;
  }

  try {
    const uri = decodeURIComponent(String(song?.uri || ''));
    const treePath = uri.match(/\/(?:tree|document)\/([^?#]+)/i)?.[1];
    const path = (treePath || uri.replace(/^content:\/\/[^/]+\//i, ''))
      .replace(/^[^:]+:/, '');
    const parts = path.split(/[\\/]/).filter(Boolean);
    if (parts.length > 1) return parts[parts.length - 2];
    if (parts.length === 1 && parts[0] !== title) return parts[0];
  } catch {
    // Fall back to the library label when the URI cannot be decoded.
  }

  return 'Offline Library';
}

function NowPlayingModal({
  visible,
  song,
  isPlaying,
  contextLabel,
  isShuffle,
  repeatMode,
  isFavorite,
  onClose,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
}) {
  const insets = useSafeInsets();
  const artworkScale = useRef(new Animated.Value(isPlaying ? 1 : 0.94)).current;
  const slideAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(artworkScale, {
      toValue: isPlaying ? 1 : 0.94,
      useNativeDriver: true,
      tension: 120,
      friction: 14,
    }).start();
  }, [isPlaying, artworkScale]);

  useEffect(() => {
    if (visible) {
      slideAnim.setValue(0);
      Animated.timing(slideAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: true,
      }).start();
    }
  }, [visible, slideAnim]);

  if (!song) return null;

  const repeatIcon = repeatMode === 'one' ? 'repeat-one' : 'repeat';
  const repeatActive = repeatMode !== 'off';

  const translateY = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [28, 0],
  });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Animated.View
        style={[
          styles.container,
          {
            paddingTop: insets.top + spacing.sm,
            paddingBottom: Math.max(insets.bottom, spacing.xl),
            opacity: slideAnim,
            transform: [{ translateY }],
          },
        ]}
      >
        {/* Top dismiss bar */}
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.75}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Close full player"
            style={styles.topIconBtn}
          >
            <MaterialIcons name="keyboard-arrow-down" size={28} color={colors.textPrimary} />
          </TouchableOpacity>

          <View style={styles.topLabelWrap}>
            <Text style={styles.topKicker}>NOW PLAYING</Text>
            <Text style={styles.topAlbum} numberOfLines={1}>
              {contextLabel || getNowPlayingContext(song)}
            </Text>
          </View>

          <TouchableOpacity
            onPress={() => onToggleFavorite?.(song)}
            activeOpacity={0.75}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            style={styles.topIconBtn}
          >
            <MaterialIcons
              name={isFavorite ? 'favorite' : 'favorite-border'}
              size={22}
              color={isFavorite ? colors.accentBright : colors.textSecondary}
            />
          </TouchableOpacity>
        </View>

        {/* Hero Artwork */}
        <View style={styles.artworkStage}>
          <Animated.View
            style={[
              styles.artworkShadowWrap,
              { transform: [{ scale: artworkScale }] },
            ]}
          >
            <ArtworkImage
              uri={song.cover}
              size={ARTWORK_SIZE}
              borderRadius={radii.xl}
              iconSize={84}
              style={styles.artworkBorder}
            />
          </Animated.View>
        </View>

        {/* Track Title & Artist */}
        <View style={styles.metaSection}>
          <Text style={styles.trackTitle} numberOfLines={2}>
            {song.title || 'Unknown Title'}
          </Text>
          <Text style={styles.trackArtist} numberOfLines={1}>
            {song.artist || 'Unknown Artist'}
          </Text>
        </View>

        {/* Interactive Seek Bar (kept well above Android bottom gesture area) */}
        <View style={styles.seekSection}>
          <SeekBar
            fallbackDuration={song.duration}
            onSeek={(pos) => onSeek?.(song, pos)}
          />
        </View>

        {/* Transport Controls */}
        <View style={styles.controlsRow}>
          <TouchableOpacity
            onPress={onToggleShuffle}
            activeOpacity={0.75}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Toggle shuffle"
            style={[styles.modeBtn, isShuffle && styles.modeBtnActive]}
          >
            <MaterialIcons
              name="shuffle"
              size={22}
              color={isShuffle ? colors.accentBright : colors.textMuted}
            />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onPrev}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Previous track"
            style={styles.skipBtn}
          >
            <MaterialIcons name="skip-previous" size={34} color={colors.textPrimary} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onTogglePlay}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
            style={styles.primaryPlayBtn}
          >
            <MaterialIcons
              name={isPlaying ? 'pause' : 'play-arrow'}
              size={38}
              color={colors.textOnAccent}
            />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onNext}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Next track"
            style={styles.skipBtn}
          >
            <MaterialIcons name="skip-next" size={34} color={colors.textPrimary} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onCycleRepeat}
            activeOpacity={0.75}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel={`Repeat mode ${repeatMode}`}
            style={[styles.modeBtn, repeatActive && styles.modeBtnActive]}
          >
            <MaterialIcons
              name={repeatIcon}
              size={22}
              color={repeatActive ? colors.accentBright : colors.textMuted}
            />
          </TouchableOpacity>
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgModal,
    paddingHorizontal: spacing.xl,
    justifyContent: 'space-between',
  },
  topBar: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  topIconBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topLabelWrap: {
    flex: 1,
    alignItems: 'center',
  },
  topKicker: {
    ...typography.micro,
    letterSpacing: 1.4,
    color: colors.accentBright,
  },
  topAlbum: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  artworkStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
  },
  artworkShadowWrap: {
    borderRadius: radii.xl,
    ...shadows.artwork,
  },
  artworkBorder: {
    borderWidth: 1,
    borderColor: colors.borderAccent,
  },
  metaSection: {
    marginBottom: spacing.lg,
  },
  trackTitle: {
    ...typography.display,
    fontSize: 23,
    lineHeight: 29,
  },
  trackArtist: {
    ...typography.sectionTitle,
    fontWeight: '500',
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  seekSection: {
    marginBottom: spacing.lg,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.md,
  },
  modeBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: {
    backgroundColor: colors.accentMuted,
  },
  skipBtn: {
    width: 54,
    height: 54,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryPlayBtn: {
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.accentButton,
  },
});

export default React.memo(NowPlayingModal);
