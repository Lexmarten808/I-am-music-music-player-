import React from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors, radii, spacing, typography } from '../theme';

function AppDialog({
  visible,
  title,
  message,
  confirmLabel = 'OK',
  cancelLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel || onConfirm}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <Text style={styles.title}>{title}</Text>
          {!!message && <Text style={styles.message}>{message}</Text>}
          {busy ? <ActivityIndicator color={colors.accentBright} /> : null}
          <View style={styles.actions}>
            {cancelLabel ? (
              <TouchableOpacity onPress={onCancel} disabled={busy} style={styles.button}>
                <Text style={styles.cancelText}>{cancelLabel}</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity onPress={onConfirm} disabled={busy} style={[styles.button, styles.confirmButton, destructive && styles.destructive]}>
              <Text style={[styles.confirmText, destructive && styles.destructiveText]}>
                {busy ? 'Please wait…' : confirmLabel}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
    backgroundColor: colors.bgOverlay,
  },
  dialog: {
    width: '100%',
    maxWidth: 460,
    gap: spacing.md,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.bgModal,
  },
  title: typography.sectionTitle,
  message: {
    ...typography.body,
    color: colors.textSecondary,
    lineHeight: 21,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  button: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  confirmButton: {
    borderRadius: radii.md,
    backgroundColor: colors.accent,
  },
  destructive: {
    backgroundColor: colors.errorBg,
  },
  cancelText: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  confirmText: {
    ...typography.caption,
    color: colors.textOnAccent,
  },
  destructiveText: {
    color: colors.error,
  },
});

export default AppDialog;
