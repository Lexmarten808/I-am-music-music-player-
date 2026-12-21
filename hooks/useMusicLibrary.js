import { useEffect, useState, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import songLibraryService from '../services/songLibraryService';

const LAST_FOLDER_KEY = 'last_music_folder';

export default function useMusicLibrary() {
  const [songs, setSongs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(null);
  const [error, setError] = useState(null);
  const [lastFolder, setLastFolder] = useState(null);

  const reload = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const cachedSongs = await songLibraryService.loadFromCache();
      setSongs(cachedSongs);
      return cachedSongs;
    } catch (e) {
      setError(e?.message || 'Could not load cached music library.');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const scanFolder = useCallback(async (folderUri, onUpdate) => {
    setError(null);
    setScanning(true);
    setScanProgress({ completedFiles: 0, totalFiles: 0 });
    try {
      setLastFolder(folderUri);
      const updatedSongs = await songLibraryService.scanFolder(folderUri, (list, progress) => {
        const normalized = Array.isArray(list) ? list : [];
        setSongs(normalized);
        if (progress) setScanProgress(progress);
        onUpdate?.(normalized);
      });
      if (!updatedSongs.length) {
        setError('No supported MP3 or WAV files were found in the selected folder.');
      }
      setSongs(updatedSongs);
      return updatedSongs;
    } catch (e) {
      setError(e?.message || 'Failed to scan selected music folder.');
      return [];
    } finally {
      setScanning(false);
      setScanProgress(null);
    }
  }, []);

  const loadCover = useCallback(async (songOrId) => {
    return songLibraryService.loadCoverOnDemand(songOrId);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    const restore = async () => {
      setLoading(true);
      setError(null);
      try {
        const savedFolder = await AsyncStorage.getItem(LAST_FOLDER_KEY);
        if (savedFolder) setLastFolder(savedFolder);

        const cachedSongs = await songLibraryService.loadFromCache();
        if (cachedSongs.length) {
          setSongs(cachedSongs);
          return;
        }

        if (savedFolder) {
          setScanning(true);
          setScanProgress({ completedFiles: 0, totalFiles: 0 });
          const restoredSongs = await songLibraryService.scanFolder(savedFolder, (list, progress) => {
            setSongs(Array.isArray(list) ? list : []);
            if (progress) setScanProgress(progress);
          });
          setSongs(restoredSongs);
        }
      } catch (e) {
        setError(e?.message || 'Could not restore music library.');
      } finally {
        setScanning(false);
        setScanProgress(null);
        setLoading(false);
      }
    };

    restore();
  }, []);

  return {
    songs,
    loading,
    scanning,
    scanProgress,
    error,
    lastFolder,
    scanFolder,
    reload,
    loadCover,
    setSongs,
    clearError,
  };
}
