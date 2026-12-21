import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { colors, radii, shadows, spacing, typography } from '../theme';

function formatFolderName(uri) {
  if (!uri) return 'No folder selected';
  try {
    const decoded = decodeURIComponent(uri);
    const treePath = decoded.match(/\/(?:tree|document)\/([^?#]+)/i)?.[1];
    const path = (treePath || decoded.replace(/^content:\/\/[^/]+\//i, ''))
      .replace(/^[^:]+:/, '');
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts.join(' / ') || decoded;
  } catch {
    return uri;
  }
}

function FoldersScreen({
  lastFolder,
  songCount,
  scanning,
  error,
  scanProgress,
  onPickFolder,
  onRescanFolder,
}) {
  const folderName = formatFolderName(lastFolder);
  const [showRawUri, setShowRawUri] = useState(false);
  const progressTotal = Math.max(0, Number(scanProgress?.totalFiles) || 0);
  const progressCompleted = Math.min(
    progressTotal,
    Math.max(0, Number(scanProgress?.completedFiles) || 0)
  );
  const progressPercent = progressTotal
    ? (progressCompleted / progressTotal) * 100
    : 0;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.sectionLabel}>STORAGE & SAF DIRECTORY</Text>

      <View style={styles.card}>
        <View style={styles.cardTop}>
          <View style={styles.iconCircle}>
            <MaterialIcons name="folder" size={26} color={colors.accentBright} />
          </View>
          <View style={styles.folderMeta}>
            <Text style={styles.folderName} numberOfLines={1}>
              {folderName}
            </Text>
            <Text style={styles.folderSub}>
              {songCount} {songCount === 1 ? 'audio track' : 'audio tracks'} indexed
            </Text>
          </View>
        </View>

        {!!lastFolder && (
          <View>
            <TouchableOpacity
              onPress={() => setShowRawUri(value => !value)}
              accessibilityRole="button"
              accessibilityLabel={showRawUri ? 'Hide raw folder URI' : 'Show raw folder URI'}
              style={styles.uriToggle}
            >
              <Text style={styles.uriToggleText}>
                {showRawUri ? 'Hide raw SAF URI' : 'Show raw SAF URI'}
              </Text>
              <MaterialIcons
                name={showRawUri ? 'expand-less' : 'expand-more'}
                size={18}
                color={colors.textMuted}
              />
            </TouchableOpacity>
            {showRawUri && (
              <Text style={styles.uriText} selectable>
                {lastFolder}
              </Text>
            )}
          </View>
        )}

        <View style={styles.actionsRow}>
          <TouchableOpacity
            onPress={onPickFolder}
            disabled={scanning}
            activeOpacity={0.85}
            style={[styles.primaryBtn, scanning && styles.disabled]}
          >
            <MaterialIcons name="create-new-folder" size={18} color={colors.textOnAccent} />
            <Text style={styles.primaryBtnText}>
              {lastFolder ? 'Change Folder' : 'Select Music Folder'}
            </Text>
          </TouchableOpacity>

          {!!lastFolder && (
            <TouchableOpacity
              onPress={onRescanFolder}
              disabled={scanning}
              activeOpacity={0.8}
              style={[styles.secondaryBtn, scanning && styles.disabled]}
            >
              {scanning ? (
                <ActivityIndicator size="small" color={colors.accentBright} />
              ) : (
                <MaterialIcons name="refresh" size={19} color={colors.textPrimary} />
              )}
              <Text style={styles.secondaryBtnText}>
                {scanning ? 'Scanning' : 'Rescan'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {scanning && (
          <View style={styles.scanProgress}>
            <Text style={styles.scanProgressText}>
              {progressCompleted} / {progressTotal} tracks
            </Text>
            <View style={styles.scanProgressTrack}>
              <View
                style={[styles.scanProgressFill, { width: `${progressPercent}%` }]}
              />
            </View>
          </View>
        )}
      </View>

      {!!error && (
        <View style={styles.errorBox}>
          <MaterialIcons name="error-outline" size={19} color={colors.error} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <View style={styles.infoCard}>
        <MaterialIcons name="info-outline" size={19} color={colors.accentBright} />
        <View style={styles.infoTextWrap}>
          <Text style={styles.infoTitle}>Supported Local Audio</Text>
          <Text style={styles.infoBody}>
            The library reads MP3 and WAV files through Android SAF. Use Files to manage granted folders; embedded tag and artwork writing is supported for MP3 only.
          </Text>
        </View>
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
    gap: spacing.lg,
  },
  sectionLabel: {
    ...typography.micro,
    letterSpacing: 1.2,
    color: colors.textMuted,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderMeta: {
    flex: 1,
  },
  folderName: {
    ...typography.sectionTitle,
  },
  folderSub: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  uriText: {
    ...typography.caption,
    color: colors.textMuted,
    backgroundColor: colors.bgPrimary,
    padding: spacing.sm,
    borderRadius: radii.sm,
  },
  uriToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  uriToggleText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  scanProgress: {
    gap: spacing.xs,
  },
  scanProgressText: {
    ...typography.caption,
    color: colors.accentSoft,
  },
  scanProgressTrack: {
    height: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceHover,
    overflow: 'hidden',
  },
  scanProgressFill: {
    height: '100%',
    backgroundColor: colors.accentBright,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  primaryBtnText: {
    ...typography.trackTitle,
    fontSize: 14,
    color: colors.textOnAccent,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surfaceHover,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
  },
  secondaryBtnText: {
    ...typography.trackTitle,
    fontSize: 14,
  },
  disabled: {
    opacity: 0.6,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.errorBg,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  errorText: {
    ...typography.caption,
    color: colors.error,
    flex: 1,
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    backgroundColor: colors.bgElevated,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.lg,
  },
  infoTextWrap: {
    flex: 1,
    gap: 4,
  },
  infoTitle: {
    ...typography.trackTitle,
    fontSize: 14,
  },
  infoBody: {
    ...typography.body,
    fontSize: 13,
    lineHeight: 19,
  },
});

export default React.memo(FoldersScreen);
