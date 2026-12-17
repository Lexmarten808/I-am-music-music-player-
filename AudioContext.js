// React core and hooks used to create a context and run side effects.
import React, { createContext, useEffect } from 'react';
// Expo Audio API used to configure global audio behavior.
import { setAudioModeAsync } from 'expo-audio';

// Create a context object for audio-related app state.
export const AudioContext = createContext();

// Context provider component that configures audio on mount.
export function AudioProvider({ children }) {
  useEffect(() => {
    // Async setup function to configure audio mode once.
    const setupAudio = async () => {
      try {
        // Apply global audio configuration for background playback.
        await setAudioModeAsync({
          // Keep playback running when app is in background.
          shouldPlayInBackground: true,
          // Ensure silent mode does not mute playback on iOS.
          playsInSilentMode: true,
          // Request exclusive focus for lock screen controls/background playback.
          interruptionMode: 'doNotMix',
          // Do not route audio through earpiece on Android.
          shouldRouteThroughEarpiece: false,
        });
        // Log success for debugging in development.
        console.log('Audio mode configured for background playback');
      } catch (e) {
        // Log any errors so misconfiguration is visible.
        console.error('Error setting audio mode:', e);
      }
    };
    
    // Invoke the async setup once after the component mounts.
    setupAudio();
  }, []);

  // Provide the context to children; value can be expanded later.
  return (
    <AudioContext.Provider value={{}}>
      {/* Render all nested components inside the provider. */}
      {children}
    </AudioContext.Provider>
  );
}
