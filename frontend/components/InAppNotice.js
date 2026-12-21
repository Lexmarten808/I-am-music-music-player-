import React, { useEffect } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors, radii, spacing, typography } from '../theme';

function InAppNotice({ notice, onDismiss }) {
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(onDismiss, notice.variant === 'error' ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [notice, onDismiss]);

  if (!notice) return null;
  const isError = notice.variant === 'error';

  return (
    <View pointerEvents="box-none" style={styles.position}>
      <View style={[styles.notice, isError ? styles.error : styles.success]}>
        <MaterialIcons
          name={isError ? 'error-outline' : 'check-circle-outline'}
          size={20}
          color={isError ? colors.error : colors.accentBright}
        />
        <Text style={styles.message}>{notice.message}</Text>
        {notice.actionLabel && notice.onAction ? (
          <TouchableOpacity onPress={notice.onAction} accessibilityRole="button">
            <Text style={styles.action}>{notice.actionLabel}</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Dismiss notification">
          <MaterialIcons name="close" size={18} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  position: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.md,
    right: spacing.md,
    zIndex: 5,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  error: {
    backgroundColor: colors.errorBg,
    borderColor: colors.error,
  },
  success: {
    backgroundColor: colors.surface,
    borderColor: colors.accent,
  },
  message: {
    ...typography.caption,
    flex: 1,
    color: colors.textPrimary,
  },
  action: {
    ...typography.caption,
    color: colors.accentBright,
  },
});

export default InAppNotice;
