import React from 'react';
import { Platform, StatusBar, UIManager } from 'react-native';
import {
  SafeAreaProvider as NativeSafeAreaProvider,
  useSafeAreaInsets as useNativeSafeAreaInsets,
} from 'react-native-safe-area-context';

// Detect whether the running native binary includes RNCSafeAreaProvider.
// This allows graceful fallback if JS is loaded inside an older dev-client APK
// before a native rebuild.
const hasNativeSafeArea =
  Platform.OS === 'web' ||
  Boolean(UIManager.getViewManagerConfig && UIManager.getViewManagerConfig('RNCSafeAreaProvider'));

function getFallbackInsets() {
  const top = Platform.OS === 'android' ? Math.max(StatusBar.currentHeight || 0, 24) : 44;
  const bottom = Platform.OS === 'android' ? 20 : 34;
  return { top, bottom, left: 0, right: 0 };
}

export function SafeAreaWrapper({ children }) {
  if (!hasNativeSafeArea || !NativeSafeAreaProvider) {
    return <>{children}</>;
  }
  return <NativeSafeAreaProvider>{children}</NativeSafeAreaProvider>;
}

export function useSafeInsets() {
  const fallback = getFallbackInsets();
  if (!hasNativeSafeArea || typeof useNativeSafeAreaInsets !== 'function') {
    return fallback;
  }

  try {
    const insets = useNativeSafeAreaInsets();
    return {
      top: Math.max(insets?.top || 0, Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0),
      bottom: insets?.bottom ?? fallback.bottom,
      left: insets?.left ?? 0,
      right: insets?.right ?? 0,
    };
  } catch {
    return fallback;
  }
}
