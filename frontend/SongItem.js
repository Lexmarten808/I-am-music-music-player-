import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import ArtworkImage from './components/ArtworkImage';
import { colors, layout, radii, spacing, typography } from './theme';

function SongItem({
  item,
  title,
  artist,
  cover,
  isActive = false,
  isPlaying = false,
  isFavorite = false,
  onPress,
  onLongPress,
  onPressOut,
  onToggleFavorite,
}) {
  const displayTitle = title ?? item?.title ?? 'Unknown Title';
  const displayArtist = artist ?? item?.artist ?? 'Unknown Artist';
  const displayCover = cover ?? item?.cover ?? null;

  return (
    <TouchableOpacity
      onPress={() => onPress?.(item)}
      onLongPress={onLongPress}
      onPressOut={onPressOut}
      activeOpacity={0.72}
      style={[styles.row, isActive && styles.rowActive]}
    >
      <ArtworkImage uri={displayCover} size={48} borderRadius={radii.sm} />

      <View style={styles.info}>
        <Text
          style={[styles.title, isActive && styles.titleActive]}
          numberOfLines={1}
        >
          {displayTitle}
        </Text>
        <View style={styles.metaRow}>
          {isActive && (
            <MaterialIcons
              name={isPlaying ? 'graphic-eq' : 'pause-circle-filled'}
              size={14}
              color={colors.accentBright}
              style={styles.activeIcon}
            />
          )}
          <Text
            style={[styles.artist, isActive && styles.artistActive]}
            numberOfLines={1}
          >
            {displayArtist}
          </Text>
        </View>
      </View>

      {typeof onToggleFavorite === 'function' && (
        <TouchableOpacity
          onPress={() => onToggleFavorite(item)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          activeOpacity={0.7}
          style={styles.actionBtn}
        >
          <MaterialIcons
            name={isFavorite ? 'favorite' : 'favorite-border'}
            size={19}
            color={isFavorite ? colors.accentBright : colors.textMuted}
          />
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    height: layout.songItemHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.bgPrimary,
  },
  rowActive: {
    backgroundColor: colors.accentSubtle,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
    paddingLeft: spacing.lg - 3,
  },
  info: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    ...typography.trackTitle,
  },
  titleActive: {
    color: colors.accentSoft,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
  },
  activeIcon: {
    marginRight: 5,
  },
  artist: {
    ...typography.trackArtist,
    flex: 1,
  },
  artistActive: {
    color: colors.textPrimary,
  },
  actionBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
  },
});

export default React.memo(SongItem);
