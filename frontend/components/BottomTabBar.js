import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '../../utils/safeArea';
import { colors, radii, spacing, typography } from '../theme';

const TABS = [
  { key: 'library', label: 'Library', icon: 'library-music' },
  { key: 'playlists', label: 'Playlists', icon: 'queue-music' },
  { key: 'folders', label: 'Folders', icon: 'folder-open' },
  { key: 'manager', label: 'Files', icon: 'drive-file-move' },
  { key: 'settings', label: 'Settings', icon: 'tune' },
];

function BottomTabBar({ activeTab, onSelectTab }) {
  const insets = useSafeInsets();

  return (
    <View
      style={[
        styles.container,
        { paddingBottom: Math.max(insets.bottom, spacing.md) },
      ]}
    >
      <View style={styles.row}>
        {TABS.map(tab => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tabButton}
              activeOpacity={0.75}
              onPress={() => onSelectTab(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <View style={[styles.iconPill, active && styles.iconPillActive]}>
                <MaterialIcons
                  name={tab.icon}
                  size={21}
                  color={active ? colors.accentBright : colors.textMuted}
                />
              </View>
              <Text style={[styles.label, active && styles.labelActive]} numberOfLines={1}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surfaceTabBar,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    gap: 3,
  },
  iconPill: {
    width: 48,
    height: 30,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: colors.accentMuted,
  },
  label: {
    ...typography.micro,
    color: colors.textMuted,
  },
  labelActive: {
    color: colors.accentBright,
  },
});

export default React.memo(BottomTabBar);
