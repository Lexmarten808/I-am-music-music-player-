import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import musicFileManagerService from '../../services/musicFileManagerService';
import { enterDirectory, navigateToBreadcrumb, navigateToParent } from '../../services/musicFileManagerNavigation';
import songLibraryService from '../../services/songLibraryService';
import AppDialog from '../components/AppDialog';
import InAppNotice from '../components/InAppNotice';
import { colors, radii, spacing, typography } from '../theme';

const SORT_MODES = ['name', 'newest', 'largest'];
const PAGE_SIZE = 100;

function formatSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function folderLabel(uri) {
  if (!uri) return 'Music';
  const documentId = uri.match(/\/(?:document|tree)\/([^/?#]+)/)?.[1];
  const encodedName = documentId?.split('%2F').pop();
  try {
    return decodeURIComponent(encodedName || documentId || 'Music').split(':').pop() || 'Music';
  } catch {
    return 'Music';
  }
}

function MusicFileManagerScreen({
  rootUri,
  songs,
  onChooseFolder,
  onLibraryChanged,
  onRefreshLibrary,
  navigationRef,
}) {
  const [path, setPath] = useState([]);
  const [entries, setEntries] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [fileInfo, setFileInfo] = useState(null);
  const [infoLoading, setInfoLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState('name');
  const [form, setForm] = useState(null);
  const [formValue, setFormValue] = useState('');
  const [metadataForm, setMetadataForm] = useState(null);
  const [metadataValues, setMetadataValues] = useState(null);
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [artworkUri, setArtworkUri] = useState(null);
  const [moveItem, setMoveItem] = useState(null);
  const [movePath, setMovePath] = useState([]);
  const [moveEntries, setMoveEntries] = useState([]);
  const [moveHasMore, setMoveHasMore] = useState(false);
  const [moveLoading, setMoveLoading] = useState(false);
  const [contextItem, setContextItem] = useState(null);
  const directoryRequestId = useRef(0);
  const loadingMoreRef = useRef(false);
  const moveRequestId = useRef(0);

  const current = path[path.length - 1] || null;
  const currentUri = current?.uri || null;
  const songByUri = useMemo(() => {
    const map = new Map();
    for (const song of songs || []) {
      if (song?.uri) map.set(String(song.uri), song);
    }
    return map;
  }, [songs]);

  const refresh = useCallback(async (uri = rootUri, force = false) => {
    const requestId = ++directoryRequestId.current;
    if (!uri) {
      setEntries([]);
      setHasMore(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const page = await musicFileManagerService.listDirectory(uri, {
        offset: 0,
        limit: PAGE_SIZE,
        query,
        sort: sortMode,
        refresh: force,
        metadataByUri: songByUri,
      });
      if (requestId !== directoryRequestId.current) return;
      setEntries(page.items);
      setHasMore(page.hasMore);
    } catch (loadError) {
      if (requestId !== directoryRequestId.current) return;
      setError(loadError?.message || 'Could not read this folder. Re-select it to restore access.');
      setEntries([]);
      setHasMore(false);
    } finally {
      if (requestId === directoryRequestId.current) setLoading(false);
    }
  }, [query, rootUri, songByUri, sortMode]);

  useEffect(() => {
    if (!rootUri) {
      setPath([]);
      setEntries([]);
      return;
    }
    const root = { uri: rootUri, name: folderLabel(rootUri) };
    setPath([root]);
  }, [rootUri]);

  useEffect(() => {
    if (currentUri) refresh(currentUri);
  }, [currentUri, refresh]);

  const sortedEntries = entries;

  const loadMore = useCallback(async () => {
    if (!currentUri || !hasMore || loading || loadingMoreRef.current) return;
    const requestId = directoryRequestId.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await musicFileManagerService.listDirectory(currentUri, {
        offset: entries.length,
        limit: PAGE_SIZE,
        query,
        sort: sortMode,
        metadataByUri: songByUri,
      });
      if (requestId !== directoryRequestId.current) return;
      setEntries(current => {
        const existing = new Set(current.map(entry => entry.uri));
        return [...current, ...page.items.filter(entry => !existing.has(entry.uri))];
      });
      setHasMore(page.hasMore);
    } catch (loadError) {
      if (requestId === directoryRequestId.current) {
        setNotice({
          variant: 'error',
          message: loadError?.message || 'Could not load more items. Check folder access and retry.',
        });
      }
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [currentUri, entries.length, hasMore, loading, query, songByUri, sortMode]);

  const showError = useCallback((actionError) => {
    const message = actionError?.message ||
      'The operation could not be completed. Check the selected folder permission and try again.';
    setNotice({ variant: 'error', message });
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  const confirmPendingAction = useCallback(() => {
    const action = confirmation?.onConfirm;
    setConfirmation(null);
    if (action) action();
  }, [confirmation]);

  const navigateInto = useCallback((entry) => {
    setPath(currentPath => enterDirectory(currentPath, entry));
    setQuery('');
  }, []);

  const navigateTo = useCallback((index) => {
    setPath(currentPath => navigateToBreadcrumb(currentPath, index));
    setQuery('');
  }, []);

  useEffect(() => {
    if (!navigationRef) return undefined;
    navigationRef.current = {
      goBack: () => {
        if (path.length <= 1) return false;
        setPath(currentPath => navigateToParent(currentPath));
        setQuery('');
        return true;
      },
    };
    return () => {
      if (navigationRef.current?.goBack) navigationRef.current = null;
    };
  }, [navigationRef, path.length]);

  const submitFolder = useCallback(async () => {
    const name = formValue.trim();
    if (!name || !currentUri) return;
    setBusy(true);
    try {
      await musicFileManagerService.createFolder(currentUri, name);
      setForm(null);
      setFormValue('');
      setNotice({ variant: 'success', message: `Created “${name}”.` });
      await refresh(currentUri, true);
    } catch (createError) {
      showError(createError);
    } finally {
      setBusy(false);
    }
  }, [currentUri, formValue, refresh, showError]);

  const submitRename = useCallback(async () => {
    if (!form?.item || !currentUri) return;
    setBusy(true);
    try {
      const newUri = await musicFileManagerService.renameFile(
        form.item.uri,
        currentUri,
        formValue
      );
      try {
        await songLibraryService.moveSongUri(form.item.uri, newUri);
      } catch (syncError) {
        try {
          await musicFileManagerService.renameFile(
            newUri,
            currentUri,
            form.item.name.replace(/\.[^.]+$/, '')
          );
        } catch (rollbackError) {
          throw new Error(`The file was renamed, but library synchronization and rollback failed: ${rollbackError.message}`);
        }
        throw syncError;
      }
      onLibraryChanged?.(form.item.uri, { uri: newUri, id: newUri });
      setForm(null);
      setFormValue('');
      setNotice({ variant: 'success', message: `Renamed “${form.item.name}”.` });
      await refresh(currentUri, true);
      await onRefreshLibrary?.();
    } catch (renameError) {
      showError(renameError);
    } finally {
      setBusy(false);
    }
  }, [currentUri, form, formValue, onLibraryChanged, onRefreshLibrary, refresh, showError]);

  const chooseArtwork = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/jpeg', 'image/png'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (!result.canceled && result.assets?.[0]?.uri) {
        setArtworkUri(result.assets[0].uri);
      }
    } catch (pickerError) {
      showError(pickerError);
    }
  }, [showError]);

  const beginMetadataEdit = useCallback(async (item) => {
    setMetadataForm({ item });
    setMetadataValues(null);
    setArtworkUri(null);
    setMetadataLoading(true);
    try {
      const embedded = await musicFileManagerService.readMp3Metadata(item.uri);
      setMetadataValues({
        title: embedded.title || item.name.replace(/\.[^.]+$/, ''),
        artist: embedded.artist || '',
        album: embedded.album || '',
      });
    } catch (readError) {
      setMetadataForm(null);
      showError(readError);
    } finally {
      setMetadataLoading(false);
    }
  }, [showError]);

  const submitMetadata = useCallback(async () => {
    if (!metadataForm?.item || !metadataValues) return;
    setBusy(true);
    let existing = null;
    let databaseUpdated = false;
    try {
      existing = await songLibraryService.getSongById(metadataForm.item.uri);
      const updatedSong = {
        ...(existing || {}),
        id: metadataForm.item.uri,
        uri: metadataForm.item.uri,
        ...metadataValues,
      };
      await songLibraryService.saveSong(updatedSong);
      databaseUpdated = true;
      await musicFileManagerService.writeMp3Metadata(
        metadataForm.item.uri,
        metadataValues,
        artworkUri
      );
      databaseUpdated = false;
      if (artworkUri) {
        const refreshed = await songLibraryService.refreshArtworkOnDemand(updatedSong);
        if (refreshed) Object.assign(updatedSong, refreshed);
      }
      onLibraryChanged?.(metadataForm.item.uri, updatedSong);
      setMetadataForm(null);
      setArtworkUri(null);
      setNotice({ variant: 'success', message: 'Embedded MP3 metadata saved and verified.' });
      await refresh(currentUri, true);
      await onRefreshLibrary?.();
    } catch (metadataError) {
      let reportedError = metadataError;
      if (databaseUpdated) {
        try {
          if (existing) await songLibraryService.saveSong(existing);
          else await songLibraryService.deleteSong(metadataForm.item.uri);
        } catch (restoreError) {
          console.error('Could not restore the library entry after metadata save failed:', restoreError);
          reportedError = new Error(
            `${metadataError.message}; database rollback failed: ${restoreError.message}`
          );
        }
      }
      showError(reportedError);
    } finally {
      setBusy(false);
    }
  }, [
    artworkUri,
    currentUri,
    metadataForm,
    metadataValues,
    onLibraryChanged,
    onRefreshLibrary,
    refresh,
    showError,
  ]);

  const loadMoveDirectory = useCallback(async (uri, nextPath) => {
    const requestId = ++moveRequestId.current;
    setMovePath(nextPath);
    setMoveLoading(true);
    try {
      const page = await musicFileManagerService.listDirectory(uri, {
        offset: 0,
        limit: PAGE_SIZE,
        sort: 'name',
      });
      if (requestId !== moveRequestId.current) return;
      setMoveEntries(page.items);
      setMoveHasMore(page.hasMore);
    } catch (moveError) {
      if (requestId === moveRequestId.current) showError(moveError);
    } finally {
      if (requestId === moveRequestId.current) setMoveLoading(false);
    }
  }, [showError]);

  const beginMove = useCallback(async (item) => {
    if (!rootUri) return;
    setMoveItem(item);
    await loadMoveDirectory(rootUri, [{ uri: rootUri, name: folderLabel(rootUri) }]);
  }, [loadMoveDirectory, rootUri]);

  const moveInto = useCallback(async (entry) => {
    if (!entry.isDirectory) return;
    await loadMoveDirectory(entry.uri, [...movePath, { uri: entry.uri, name: entry.name }]);
  }, [loadMoveDirectory, movePath]);

  const loadMoreMoveFolders = useCallback(async () => {
    const uri = movePath[movePath.length - 1]?.uri;
    if (!uri || !moveHasMore || moveLoading) return;
    const requestId = moveRequestId.current;
    setMoveLoading(true);
    try {
      const page = await musicFileManagerService.listDirectory(uri, {
        offset: moveEntries.length,
        limit: PAGE_SIZE,
        sort: 'name',
      });
      if (requestId !== moveRequestId.current) return;
      setMoveEntries(current => [...current, ...page.items]);
      setMoveHasMore(page.hasMore);
    } catch (moveError) {
      if (requestId === moveRequestId.current) showError(moveError);
    } finally {
      if (requestId === moveRequestId.current) setMoveLoading(false);
    }
  }, [moveEntries.length, moveHasMore, moveLoading, movePath, showError]);

  const performMove = useCallback(() => {
    if (!moveItem || !currentUri || !movePath.length) return;
    const targetUri = movePath[movePath.length - 1].uri;
    if (targetUri === currentUri) {
      setNotice({ variant: 'error', message: 'Choose a different destination folder before moving this file.' });
      return;
    }
    setConfirmation({
      title: 'Move music file?',
      message: `Move “${moveItem.name}” to ${movePath[movePath.length - 1].name}?`,
      confirmLabel: 'Move',
      onConfirm: async () => {
        setBusy(true);
        try {
          const movedUri = await musicFileManagerService.moveFile(
            moveItem.uri,
            currentUri,
            targetUri
          );
          try {
            await songLibraryService.moveSongUri(moveItem.uri, movedUri);
          } catch (syncError) {
            try {
              await musicFileManagerService.moveFile(
                movedUri,
                targetUri,
                currentUri
              );
            } catch (rollbackError) {
              throw new Error(`The file was moved, but library synchronization and rollback failed: ${rollbackError.message}`);
            }
            throw syncError;
          }
          onLibraryChanged?.(moveItem.uri, { uri: movedUri, id: movedUri });
          setMoveItem(null);
          setNotice({ variant: 'success', message: `Moved “${moveItem.name}”.` });
          await refresh(currentUri, true);
          await onRefreshLibrary?.();
        } catch (moveError) {
          showError(moveError);
        } finally {
          setBusy(false);
        }
      },
    });
  }, [currentUri, moveItem, movePath, onLibraryChanged, onRefreshLibrary, refresh, showError]);

  const removeFromLibrary = useCallback((item) => {
    setConfirmation({
      title: 'Remove from library?',
      message: `“${item.name}” will stay on storage. This only hides it from the app library.`,
      confirmLabel: 'Remove',
      onConfirm: async () => {
        setBusy(true);
        try {
          await songLibraryService.removeSongFromLibrary(item.uri, item.uri);
          onLibraryChanged?.(item.uri, null);
          await onRefreshLibrary?.();
          await refresh(currentUri, true);
          setNotice({ variant: 'success', message: 'Removed from the library; the storage file is unchanged.' });
        } catch (removeError) {
          showError(removeError);
        } finally {
          setBusy(false);
        }
      },
    });
  }, [currentUri, onLibraryChanged, onRefreshLibrary, refresh, showError]);

  const deleteOriginal = useCallback((item) => {
    setConfirmation({
      title: 'Delete music file?',
      message: `“${item.name}” will be deleted from storage. This is different from removing it from the library.`,
      confirmLabel: 'Delete file',
      destructive: true,
      onConfirm: async () => {
        setBusy(true);
        let record = null;
        let memberships = [];
        let playbackState = null;
        let fileDeleted = false;
        try {
          record = await songLibraryService.getSongById(item.uri);
          if (record) {
            [memberships, playbackState] = await Promise.all([
              songLibraryService.getSongPlaylistMembership(item.uri),
              songLibraryService.getPlaybackQueueState(),
            ]);
            await songLibraryService.deleteSong(item.uri);
          }
          const deletionResult = await musicFileManagerService.deleteFile(item.uri);
          if (!deletionResult) {
            throw new Error('The storage provider did not confirm file deletion.');
          }
          fileDeleted = true;
          onLibraryChanged?.(item.uri, null);
          await refresh(currentUri, true);
          await onRefreshLibrary?.();
          setNotice({ variant: 'success', message: 'Music file deleted from storage.' });
        } catch (deleteError) {
          let reportedError = deleteError;
          if (record && !fileDeleted) {
            try {
              await songLibraryService.restoreDeletedSong(
                record,
                memberships,
                playbackState
              );
            } catch (restoreError) {
              reportedError = new Error(
                `${deleteError.message}; restoring the library entry and playlist membership also failed: ${restoreError.message}`
              );
            }
          }
          if (fileDeleted) {
            onLibraryChanged?.(item.uri, null);
            reportedError = new Error(
              `The file was deleted, but the library could not finish refreshing: ${deleteError.message}. Rescan the music folder to synchronize it.`
            );
          }
          showError(reportedError);
        } finally {
          setBusy(false);
        }
      },
    });
  }, [currentUri, onLibraryChanged, onRefreshLibrary, refresh, showError]);

  const performFileAction = useCallback((action) => {
    const item = contextItem;
    setContextItem(null);
    if (!item) return;
    if (action === 'info') {
      setFileInfo({ item, details: null });
      setInfoLoading(true);
      musicFileManagerService.getFileInfo(item.uri)
        .then(details => setFileInfo(current => current?.item.uri === item.uri ? { item, details } : current))
        .catch(showError)
        .finally(() => setInfoLoading(false));
    } else if (action === 'rename') {
      setForm({ type: 'rename', item });
      setFormValue(item.name.replace(/\.[^.]+$/, ''));
    } else if (action === 'move') {
      beginMove(item);
    } else if (action === 'metadata') {
      beginMetadataEdit(item);
    } else if (action === 'remove') {
      removeFromLibrary(item);
    } else if (action === 'delete') {
      deleteOriginal(item);
    }
  }, [beginMetadataEdit, beginMove, contextItem, deleteOriginal, removeFromLibrary, showError]);

  const openFileMenu = useCallback(item => setContextItem(item), []);

  const renderEntry = useCallback(({ item }) => {
    const song = songByUri.get(item.uri);
    const supported = item.isSupportedMusicFile ??
      /\.(mp3|wav)$/i.test(item.name);
    return (
      <TouchableOpacity
        style={styles.entry}
        activeOpacity={0.75}
        onPress={() => item.isDirectory ? navigateInto(item) : openFileMenu(item)}
        onLongPress={() => !item.isDirectory && openFileMenu(item)}
        accessibilityRole="button"
        accessibilityLabel={item.isDirectory ? `Open folder ${item.name}` : `Actions for ${item.name}`}
      >
        <View style={[styles.entryIcon, item.isDirectory && styles.folderIcon]}>
          <MaterialIcons
            name={item.isDirectory ? 'folder' : 'music-note'}
            size={22}
            color={item.isDirectory ? colors.accentBright : colors.textSecondary}
          />
        </View>
        <View style={styles.entryText}>
          <Text style={styles.entryName} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.entryDetails} numberOfLines={1}>
            {item.isDirectory
              ? 'Music folder'
              : supported
                ? `${song?.artist || formatSize(item.size)}${song?.album ? ` · ${song.album}` : ''}`
                : 'Audio file · file operations unavailable'}
          </Text>
        </View>
        {item.isDirectory ? (
          <MaterialIcons name="chevron-right" size={22} color={colors.textMuted} />
        ) : (
          <TouchableOpacity
            style={styles.moreButton}
            onPress={() => openFileMenu(item)}
            accessibilityRole="button"
            accessibilityLabel={`More actions for ${item.name}`}
          >
            <MaterialIcons name="more-vert" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    );
  }, [navigateInto, openFileMenu, songByUri]);

  if (Platform.OS !== 'android') {
    return (
      <View style={styles.centerState}>
        <MaterialIcons name="phone-android" size={40} color={colors.textMuted} />
        <Text style={styles.stateTitle}>Android file access required</Text>
        <Text style={styles.stateText}>The SAF music file manager is currently available on Android.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {!rootUri ? (
        <View style={styles.centerState}>
          <MaterialIcons name="folder-open" size={42} color={colors.accentBright} />
          <Text style={styles.stateTitle}>Choose a music folder</Text>
          <Text style={styles.stateText}>Browse audio files and folders inside a directory you grant access to.</Text>
          <TouchableOpacity style={styles.primaryButton} onPress={onChooseFolder}>
            <Text style={styles.primaryButtonText}>Select music directory</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <View style={styles.toolbar}>
            <View style={styles.toolbarActions}>
              <TouchableOpacity style={styles.outlineButton} onPress={onChooseFolder}>
                <MaterialIcons name="folder-open" size={17} color={colors.accentBright} />
                <Text style={styles.outlineButtonText}>Change folder</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconButton} onPress={() => refresh(currentUri, true)}>
                <MaterialIcons name="refresh" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconButton}
                onPress={() => setForm({ type: 'folder' })}
                accessibilityLabel="Create folder"
              >
                <MaterialIcons name="create-new-folder" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.breadcrumbs}>
              {path.map((folder, index) => (
                <TouchableOpacity key={`${folder.uri}:${index}`} onPress={() => navigateTo(index)}>
                  <Text style={[styles.crumb, index === path.length - 1 && styles.crumbActive]}>
                    {index ? ` / ${folder.name}` : folder.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={styles.searchRow}>
              <MaterialIcons name="search" size={19} color={colors.textMuted} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search this folder"
                placeholderTextColor={colors.textMuted}
                style={styles.searchInput}
                returnKeyType="search"
                autoCorrect={false}
              />
              <TouchableOpacity
                onPress={() => setSortMode(mode => SORT_MODES[(SORT_MODES.indexOf(mode) + 1) % SORT_MODES.length])}
                accessibilityRole="button"
                accessibilityLabel={`Sort by ${sortMode}`}
              >
                <MaterialIcons name="sort" size={20} color={colors.accentBright} />
              </TouchableOpacity>
              <Text style={styles.sortLabel}>{sortMode === 'name' ? 'Name' : sortMode === 'newest' ? 'Recent' : 'Size'}</Text>
            </View>
          </View>

          {!!error && (
            <View style={styles.errorBanner}>
              <MaterialIcons name="error-outline" size={18} color={colors.error} />
              <Text style={styles.errorText}>{error} Android only allows access within the directory you selected.</Text>
              <TouchableOpacity onPress={() => refresh(currentUri, true)} accessibilityRole="button">
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onChooseFolder} accessibilityRole="button">
                <Text style={styles.retryText}>Choose folder</Text>
              </TouchableOpacity>
            </View>
          )}

          {loading || busy ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.accentBright} />
              <Text style={styles.stateText}>{busy ? 'Updating music storage…' : 'Loading folder…'}</Text>
            </View>
          ) : (
            <FlatList
              data={sortedEntries}
              keyExtractor={item => item.uri}
              renderItem={renderEntry}
              onEndReached={loadMore}
              onEndReachedThreshold={0.45}
              ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.listFooter} color={colors.accentBright} /> : null}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={sortedEntries.length ? styles.list : styles.emptyList}
              ListEmptyComponent={
                <View style={styles.emptyState}>
                  <MaterialIcons name="music-off" size={38} color={colors.textMuted} />
                  <Text style={styles.stateTitle}>No audio files or folders here</Text>
                  <Text style={styles.stateText}>Audio files and folders appear here whether or not they are in your library. Unsupported formats are browse-only.</Text>
                </View>
              }
            />
          )}
        </>
      )}

      <Modal visible={!!form} transparent animationType="fade" onRequestClose={() => setForm(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>{form?.type === 'folder' ? 'Create music folder' : 'Rename music file'}</Text>
            <TextInput
              value={formValue}
              onChangeText={setFormValue}
              placeholder={form?.type === 'folder' ? 'Folder name' : 'File name'}
              placeholderTextColor={colors.textMuted}
              style={styles.dialogInput}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              onSubmitEditing={form?.type === 'folder' ? submitFolder : submitRename}
            />
            <View style={styles.dialogActions}>
              <TouchableOpacity onPress={() => setForm(null)} style={styles.dialogButton}>
                <Text style={styles.outlineButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={form?.type === 'folder' ? submitFolder : submitRename}
                disabled={!formValue.trim() || busy}
                style={[styles.primaryButton, (!formValue.trim() || busy) && styles.disabled]}
              >
                <Text style={styles.primaryButtonText}>{form?.type === 'folder' ? 'Create' : 'Rename'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!contextItem} transparent animationType="fade" onRequestClose={() => setContextItem(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle} numberOfLines={1}>{contextItem?.name}</Text>
            {[
              ['info', 'File information', 'info-outline'],
              ...((contextItem?.isSupportedMusicFile ?? /\.(mp3|wav)$/i.test(contextItem?.name || ''))
                ? [
                    ['rename', 'Rename', 'drive-file-rename-outline'],
                    ['move', 'Move to folder', 'drive-file-move'],
                    ['remove', 'Remove from library only', 'remove-circle-outline'],
                    ['delete', 'Delete actual music file', 'delete-outline'],
                  ]
                : []),
              ...(contextItem?.name.toLowerCase().endsWith('.mp3')
                ? [['metadata', 'Edit metadata / artwork', 'edit']]
                : []),
            ].map(([action, label, icon]) => (
              <TouchableOpacity
                key={action}
                style={styles.actionRow}
                onPress={() => performFileAction(action)}
              >
                <MaterialIcons
                  name={icon}
                  size={20}
                  color={action === 'delete' ? colors.error : colors.textSecondary}
                />
                <Text style={[styles.actionText, action === 'delete' && styles.destructiveText]}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setContextItem(null)} style={styles.dialogButton}>
              <Text style={styles.outlineButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={!!metadataForm} transparent animationType="fade" onRequestClose={() => setMetadataForm(null)}>
        <View style={styles.modalBackdrop}>
          <ScrollView contentContainerStyle={styles.metadataDialogWrap} keyboardShouldPersistTaps="handled">
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>Edit embedded MP3 metadata</Text>
              {metadataLoading ? (
                <ActivityIndicator color={colors.accentBright} />
              ) : (
                <>
                  {['title', 'artist', 'album'].map(field => (
                    <View key={field} style={styles.metadataField}>
                      <Text style={styles.fieldLabel}>{field[0].toUpperCase() + field.slice(1)}</Text>
                      <TextInput
                        value={metadataValues?.[field] || ''}
                        onChangeText={value => setMetadataValues(current => ({ ...current, [field]: value }))}
                        placeholder={field[0].toUpperCase() + field.slice(1)}
                        placeholderTextColor={colors.textMuted}
                        style={styles.dialogInput}
                      />
                    </View>
                  ))}
                  <TouchableOpacity style={styles.outlineButton} onPress={chooseArtwork}>
                    <MaterialIcons name="image" size={18} color={colors.accentBright} />
                    <Text style={styles.outlineButtonText}>{artworkUri ? 'Artwork selected' : 'Replace embedded artwork'}</Text>
                  </TouchableOpacity>
                  <Text style={styles.fieldHint}>Writes ID3 tags to the MP3 file. WAV metadata is not modified.</Text>
                </>
              )}
              <View style={styles.dialogActions}>
                <TouchableOpacity onPress={() => setMetadataForm(null)} style={styles.dialogButton}>
                  <Text style={styles.outlineButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={submitMetadata} disabled={busy || metadataLoading || !metadataValues} style={[styles.primaryButton, (busy || metadataLoading || !metadataValues) && styles.disabled]}>
                  <Text style={styles.primaryButtonText}>{metadataLoading ? 'Reading tags' : 'Save to file'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={!!moveItem} transparent animationType="slide" onRequestClose={() => setMoveItem(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.dialog, styles.moveDialog]}>
            <Text style={styles.dialogTitle}>Move “{moveItem?.name}”</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {movePath.map((folder, index) => (
                <TouchableOpacity
                  key={`${folder.uri}:${index}`}
                  onPress={async () => {
                    const nextPath = movePath.slice(0, index + 1);
                    await loadMoveDirectory(folder.uri, nextPath);
                  }}
                >
                  <Text style={[styles.crumb, index === movePath.length - 1 && styles.crumbActive]}>
                    {index ? ` / ${folder.name}` : folder.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {moveLoading ? (
              <ActivityIndicator color={colors.accentBright} />
            ) : (
              <FlatList
                data={moveEntries.filter(entry => entry.isDirectory)}
                keyExtractor={item => item.uri}
                style={styles.moveList}
                onEndReached={loadMoreMoveFolders}
                onEndReachedThreshold={0.4}
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.moveFolder} onPress={() => moveInto(item)}>
                    <MaterialIcons name="folder" size={20} color={colors.accentBright} />
                    <Text style={styles.entryName}>{item.name}</Text>
                    <MaterialIcons name="chevron-right" size={20} color={colors.textMuted} />
                  </TouchableOpacity>
                )}
              />
            )}
            <View style={styles.dialogActions}>
              <TouchableOpacity onPress={() => setMoveItem(null)} style={styles.dialogButton}>
                <Text style={styles.outlineButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={performMove} style={styles.primaryButton}>
                <Text style={styles.primaryButtonText}>Choose destination</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <AppDialog
        visible={!!confirmation}
        title={confirmation?.title}
        message={confirmation?.message}
        confirmLabel={confirmation?.confirmLabel}
        cancelLabel="Cancel"
        destructive={confirmation?.destructive}
        onCancel={() => setConfirmation(null)}
        onConfirm={confirmPendingAction}
      />
      <AppDialog
        visible={!!fileInfo}
        title={fileInfo?.item.name}
        message={infoLoading
          ? 'Loading file details…'
          : fileInfo?.details
            ? `Size: ${formatSize(fileInfo.details.size)}\nModified: ${fileInfo.details.lastModified ? new Date(fileInfo.details.lastModified).toLocaleString() : 'Unknown'}\nFormat: ${fileInfo.details.mimeType || fileInfo.item.mimeType || 'Audio'}\nProvider advertises write support: ${fileInfo.details.providerSupportsWrite ? 'Yes' : 'No'}\nSupported file operations: ${fileInfo.item.isSupportedMusicFile ? 'MP3/WAV file operations' : 'Browse only'}\nEmbedded metadata editing: ${fileInfo.item.name.toLowerCase().endsWith('.mp3') ? 'MP3' : 'Not supported for this format'}`
            : 'File details are unavailable.'}
        confirmLabel="Close"
        onConfirm={() => setFileInfo(null)}
      />
      <InAppNotice notice={notice} onDismiss={dismissNotice} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgPrimary },
  toolbar: { padding: spacing.lg, gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  toolbarActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm },
  outlineButton: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  outlineButtonText: { ...typography.caption, color: colors.textPrimary },
  iconButton: { height: 38, width: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: colors.surface },
  breadcrumbs: { maxHeight: 28 },
  crumb: { ...typography.caption, color: colors.textMuted },
  crumbActive: { color: colors.accentBright },
  searchRow: { height: 42, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md },
  searchInput: { flex: 1, color: colors.textPrimary, fontSize: 14, paddingVertical: 0 },
  sortLabel: { ...typography.micro, color: colors.accentBright },
  list: { paddingBottom: spacing.md },
  entry: { minHeight: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  entryIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: colors.surface },
  folderIcon: { backgroundColor: colors.accentMuted },
  entryText: { flex: 1 },
  entryName: { ...typography.trackTitle, fontSize: 14 },
  entryDetails: { ...typography.caption, marginTop: 3 },
  moreButton: { width: 38, height: 40, alignItems: 'center', justifyContent: 'center' },
  errorBanner: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', margin: spacing.md, padding: spacing.md, backgroundColor: colors.errorBg, borderRadius: radii.md },
  errorText: { ...typography.caption, color: colors.error, flex: 1 },
  retryText: { ...typography.micro, color: colors.accentBright },
  listFooter: { paddingVertical: spacing.lg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl, gap: spacing.md },
  emptyList: { flexGrow: 1, justifyContent: 'center' },
  emptyState: { alignItems: 'center', padding: spacing.xxl, gap: spacing.md },
  stateTitle: { ...typography.sectionTitle, textAlign: 'center' },
  stateText: { ...typography.body, textAlign: 'center', lineHeight: 20 },
  primaryButton: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent, borderRadius: radii.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  primaryButtonText: { ...typography.trackTitle, color: colors.textOnAccent, fontSize: 14 },
  modalBackdrop: { flex: 1, backgroundColor: colors.bgOverlay, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  dialog: { width: '100%', maxWidth: 460, backgroundColor: colors.bgModal, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, padding: spacing.lg, gap: spacing.md },
  dialogTitle: { ...typography.sectionTitle },
  dialogInput: { minHeight: 44, color: colors.textPrimary, borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  dialogButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  actionRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  actionText: { ...typography.body, color: colors.textPrimary },
  destructiveText: { color: colors.error },
  disabled: { opacity: 0.55 },
  metadataDialogWrap: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: spacing.xl },
  metadataField: { gap: spacing.xs },
  fieldLabel: { ...typography.caption, color: colors.textSecondary },
  fieldHint: { ...typography.micro, lineHeight: 16 },
  moveDialog: { height: '75%' },
  moveList: { flex: 1, minHeight: 120 },
  moveFolder: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
});

export default React.memo(MusicFileManagerScreen);
