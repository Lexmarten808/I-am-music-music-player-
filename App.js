import React from 'react';
import { StatusBar } from 'react-native';
import MainScreen from './frontend/MainScreen';
import { AudioProvider } from './AudioContext';
import { PlaybackProvider } from './frontend/PlaybackContext';
import { SafeAreaWrapper } from './utils/safeArea';
import { colors } from './frontend/theme';

export default function App() {
  return (
    <SafeAreaWrapper>
      <StatusBar
        barStyle="light-content"
        backgroundColor={colors.bgPrimary}
        translucent
      />
      <AudioProvider>
        <PlaybackProvider>
          <MainScreen />
        </PlaybackProvider>
      </AudioProvider>
    </SafeAreaWrapper>
  );
}
