import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '../../utils/safeArea';
import { colors, layout, radii, spacing, typography } from '../theme';

function SettingsRow({ icon, title, subtitle, onPress, badge }) {
  const Wrapper = onPress ? TouchableOpacity : View;
  return (
    <Wrapper
      onPress={onPress}
      activeOpacity={0.75}
      style={styles.row}
    >
      <View style={styles.rowIcon}>
        <MaterialIcons name={icon} size={20} color={colors.accentBright} />
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowTitle}>{title}</Text>
        {!!subtitle && <Text style={styles.rowSub}>{subtitle}</Text>}
      </View>
      {!!badge && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      )}
      {onPress && <MaterialIcons name="chevron-right" size={20} color={colors.textMuted} />}
    </Wrapper>
  );
}

function SettingsScreen({
  songCount,
  playlistCount,
  lastFolder,
  onReloadCache,
  onOpenFolders,
}) {
  const insets = useSafeInsets();

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        {
          paddingBottom:
            layout.miniPlayerHeight +
            layout.tabBarHeight +
            Math.max(insets.bottom, spacing.md),
        },
      ]}
    >
      <Text style={styles.sectionLabel}>LIBRARY</Text>
      <View style={styles.group}>
        <SettingsRow
          icon="library-music"
          title="Indexed Tracks"
          subtitle={`${songCount} offline songs stored in SQLite cache`}
        />
        <View style={styles.divider} />
        <SettingsRow
          icon="queue-music"
          title="Playlists"
          subtitle={`${playlistCount} local ${playlistCount === 1 ? 'collection' : 'collections'}`}
        />
        <View style={styles.divider} />
        <SettingsRow
          icon="refresh"
          title="Reload Cached Library"
          subtitle="Refresh track list from local SQLite database"
          onPress={onReloadCache}
        />
        <View style={styles.divider} />
        <SettingsRow
          icon="folder-open"
          title="Music Folder Source"
          subtitle={lastFolder ? 'Folder configured — tap to manage or rescan' : 'No folder selected yet'}
          onPress={onOpenFolders}
        />
      </View>

      <Text style={styles.sectionLabel}>PLAYBACK & SYSTEM</Text>
      <View style={styles.group}>
        <SettingsRow
          icon="play-circle-outline"
          title="Background Audio Service"
          subtitle="MediaSession notification & lock-screen controls active"
          badge="Active"
        />
        <View style={styles.divider} />
        <SettingsRow
          icon="palette"
          title="Theme"
          subtitle="Obsidian Dark with Purple Accent"
          badge="Dark"
        />
      </View>

      <Text style={styles.sectionLabel}>ABOUT</Text>
      <View style={styles.group}>
        <SettingsRow
          icon="graphic-eq"
          title="I am music"
          subtitle="Offline mobile music player • v0.1.0"
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  sectionLabel: {
    ...typography.micro,
    letterSpacing: 1.2,
    color: colors.textMuted,
    marginTop: spacing.xs,
  },
  group: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
  },
  rowTitle: {
    ...typography.trackTitle,
    fontSize: 14,
  },
  rowSub: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  badge: {
    backgroundColor: colors.accentMuted,
    borderWidth: 1,
    borderColor: colors.borderAccent,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  badgeText: {
    ...typography.micro,
    color: colors.accentSoft,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: 64,
  },
});

export default React.memo(SettingsScreen);
