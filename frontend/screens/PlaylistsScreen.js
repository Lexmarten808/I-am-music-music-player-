import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  PanResponder,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '../../utils/safeArea';
import SongItem from '../SongItem';
import ArtworkImage from '../components/ArtworkImage';
import musicFileManagerService from '../../services/musicFileManagerService';
import { colors, layout, radii, spacing, typography } from '../theme';

async function listDirectoryContents(uri) {
  const contents = [];
  let offset = 0;
  let hasMore = true;
  while (hasMore) {
    const page = await musicFileManagerService.listDirectory(uri, {
      offset,
      limit: 100,
      sort: 'name',
    });
    contents.push(...page.items);
    hasMore = page.hasMore;
    offset += page.items.length;
    if (!page.items.length) break;
  }
  return contents;
}

async function collectLibrarySongIdsInFolder(rootUri, songIdByUri) {
  const pending = [rootUri];
  const visited = new Set();
  const found = new Set();
  while (pending.length) {
    const directoryUri = pending.pop();
    if (!directoryUri || visited.has(directoryUri)) continue;
    visited.add(directoryUri);
    const entries = await listDirectoryContents(directoryUri);
    for (const entry of entries) {
      if (entry.isDirectory) {
        pending.push(entry.uri);
      } else if (entry.isSupportedMusicFile || String(entry.mimeType || '').startsWith('audio/')) {
        const id = songIdByUri.get(entry.uri);
        if (id) found.add(id);
      }
    }
  }
  return Array.from(found);
}

function DraggableSongItem({
  item,
  index,
  totalCount,
  isActive,
  isPlaying,
  isFavorite,
  isDragging,
  onPress,
  onToggleFavorite,
  onDragStart,
  onDragTo,
  onDragEnd,
}) {
  const propsRef = useRef(null);
  propsRef.current = {
    item,
    index,
    totalCount,
    onDragStart,
    onDragTo,
    onDragEnd,
  };
  const draggingRef = useRef(false);
  const activeResponderRef = useRef(false);
  const suppressPressRef = useRef(false);
  const startIndexRef = useRef(index);
  const targetIndexRef = useRef(index);
  const panHandlers = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_event, gesture) =>
      draggingRef.current && Math.abs(gesture.dy) > 3,
    onMoveShouldSetPanResponder: (_event, gesture) =>
      draggingRef.current && Math.abs(gesture.dy) > 3,
    onPanResponderGrant: () => {
      activeResponderRef.current = true;
    },
    onPanResponderMove: (_event, gesture) => {
      if (!draggingRef.current) return;
      const current = propsRef.current;
      const target = Math.max(
        0,
        Math.min(
          current.totalCount - 1,
          startIndexRef.current + Math.round(gesture.dy / layout.songItemHeight)
        )
      );
      if (target === targetIndexRef.current) return;
      targetIndexRef.current = target;
      current.onDragTo(current.item.id, target);
    },
    onPanResponderRelease: () => {
      activeResponderRef.current = false;
      if (draggingRef.current) {
        draggingRef.current = false;
        propsRef.current.onDragEnd();
      }
      setTimeout(() => {
        suppressPressRef.current = false;
      }, 0);
    },
    onPanResponderTerminate: () => {
      activeResponderRef.current = false;
      if (draggingRef.current) {
        draggingRef.current = false;
        propsRef.current.onDragEnd();
      }
      setTimeout(() => {
        suppressPressRef.current = false;
      }, 0);
    },
    onPanResponderTerminationRequest: () => false,
  }), []);

  const beginDrag = () => {
    draggingRef.current = true;
    suppressPressRef.current = true;
    startIndexRef.current = index;
    targetIndexRef.current = index;
    onDragStart(item.id, index);
  };
  const finishHoldWithoutMove = () => {
    if (!draggingRef.current || activeResponderRef.current) return;
    draggingRef.current = false;
    onDragEnd();
    setTimeout(() => {
      suppressPressRef.current = false;
    }, 0);
  };
  const handlePress = () => {
    if (suppressPressRef.current) {
      suppressPressRef.current = false;
      return;
    }
    onPress();
  };

  return (
    <View
      {...panHandlers.panHandlers}
      style={[styles.trackItem, isDragging && styles.draggingTrack]}
    >
      <SongItem
        item={item}
        title={item.title}
        artist={item.artist}
        cover={item.cover}
        isActive={isActive}
        isPlaying={isPlaying}
        isFavorite={isFavorite}
        onPress={handlePress}
        onLongPress={beginDrag}
        onPressOut={finishHoldWithoutMove}
        onToggleFavorite={onToggleFavorite}
      />
    </View>
  );
}

function PlaylistArtwork({ songs, size, fallbackIcon }) {
  const sourceCovers = songs.map(song => song?.cover).filter(Boolean).slice(0, 4);
  const covers = sourceCovers.length === 2
    ? [...sourceCovers, ...sourceCovers]
    : sourceCovers.length === 3
      ? [...sourceCovers, sourceCovers[0]]
      : sourceCovers;
  if (!covers.length) {
    return (
      <View style={[styles.playlistIconBox, { width: size, height: size }]}>
        <MaterialIcons
          name={fallbackIcon}
          size={Math.round(size * 0.44)}
          color={colors.accentBright}
        />
      </View>
    );
  }
  if (covers.length === 1) {
    return <ArtworkImage uri={covers[0]} size={size} borderRadius={radii.sm} />;
  }
  return (
    <View style={[styles.collage, { width: size, height: size }]}>
      {covers.map((cover, index) => (
        <ArtworkImage
          key={`${index}:${cover}`}
          uri={cover}
          size={size / 2}
          borderRadius={0}
        />
      ))}
    </View>
  );
}

function PlaylistsScreen({
  songs,
  libraryRootUri,
  playlists,
  activeSongId,
  isPlaying,
  favoriteSet,
  onCreatePlaylist,
  onDeletePlaylist,
  onRenamePlaylist,
  onToggleSongInPlaylist,
  onToggleFavorite,
  onReorderPlaylistSongs,
  onRemoveSongFromPlaylist,
  onAddSongsToPlaylist,
  onPlayPlaylist,
  onSelectPlaylistSong,
  onShufflePlaylist,
  error,
  onClearError,
}) {
  const insets = useSafeInsets();
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null);
  const [newName, setNewName] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderPath, setFolderPath] = useState([]);
  const [folderDirectories, setFolderDirectories] = useState([]);
  const [folderLoading, setFolderLoading] = useState(false);
  const [folderAdding, setFolderAdding] = useState(false);
  const [folderError, setFolderError] = useState(null);
  const [pickerMessage, setPickerMessage] = useState(null);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameName, setRenameName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [songMenuTarget, setSongMenuTarget] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [dragOrder, setDragOrder] = useState(null);
  const [draggingSongId, setDraggingSongId] = useState(null);
  const [working, setWorking] = useState(false);
  const dragOrderRef = useRef(null);

  const songMap = useMemo(() => {
    const map = new Map();
    for (const song of songs) map.set(String(song.id), song);
    return map;
  }, [songs]);
  const songIdByUri = useMemo(() => {
    const map = new Map();
    for (const song of songs) map.set(String(song.uri), String(song.id));
    return map;
  }, [songs]);

  const selectedPlaylist = useMemo(
    () => playlists.find(playlist => playlist.id === selectedPlaylistId) || null,
    [playlists, selectedPlaylistId]
  );

  const selectedSongs = useMemo(() => {
    if (!selectedPlaylist) return [];
    const ids = dragOrder || selectedPlaylist.songIds;
    return ids
      .map(id => songMap.get(String(id)))
      .filter(Boolean);
  }, [dragOrder, selectedPlaylist, songMap]);

  useEffect(() => {
    dragOrderRef.current = null;
    setDragOrder(null);
    setDraggingSongId(null);
  }, [selectedPlaylistId]);

  const handleCreate = async () => {
    if (working) return;
    setWorking(true);
    try {
      const created = await onCreatePlaylist(newName);
      if (created) {
        setNewName('');
        setShowCreate(false);
        setSelectedPlaylistId(created.id);
      }
    } finally {
      setWorking(false);
    }
  };

  const handleRename = async () => {
    if (!renameTarget || working) return;
    setWorking(true);
    try {
      if (await onRenamePlaylist(renameTarget.id, renameName)) {
        setRenameTarget(null);
        setRenameName('');
      }
    } finally {
      setWorking(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || working) return;
    setWorking(true);
    try {
      if (await onDeletePlaylist(deleteTarget.id)) {
        if (selectedPlaylistId === deleteTarget.id) setSelectedPlaylistId(null);
        setDeleteTarget(null);
      }
    } finally {
      setWorking(false);
    }
  };

  const beginSongDrag = songId => {
    const ids = selectedPlaylist.songIds.map(String);
    dragOrderRef.current = ids;
    setDragOrder(ids);
    setDraggingSongId(String(songId));
  };

  const moveSongDuringDrag = (songId, targetIndex) => {
    const currentIds = dragOrderRef.current;
    if (!currentIds) return;
    const currentIndex = currentIds.indexOf(String(songId));
    if (currentIndex < 0 || targetIndex === currentIndex) return;
    const nextIds = [...currentIds];
    nextIds.splice(currentIndex, 1);
    nextIds.splice(targetIndex, 0, String(songId));
    dragOrderRef.current = nextIds;
    setDragOrder(nextIds);
  };

  const finishSongDrag = async () => {
    const orderedIds = dragOrderRef.current;
    dragOrderRef.current = null;
    setDraggingSongId(null);
    if (!orderedIds) return;
    const originalIds = selectedPlaylist.songIds.map(String);
    if (orderedIds.length === originalIds.length &&
      orderedIds.every((id, index) => id === originalIds[index])
    ) {
      setDragOrder(null);
      return;
    }
    try {
      await onReorderPlaylistSongs(selectedPlaylist.id, orderedIds);
    } catch (reorderError) {
      console.error('Could not save the playlist order:', reorderError);
    } finally {
      setDragOrder(null);
    }
  };

  const handleRemoveSong = async () => {
    if (!removeTarget || working) return;
    setWorking(true);
    try {
      if (await onRemoveSongFromPlaylist(selectedPlaylist.id, removeTarget.id)) {
        setRemoveTarget(null);
      }
    } finally {
      setWorking(false);
    }
  };

  const loadFolderDirectories = async uri => {
    setFolderLoading(true);
    setFolderError(null);
    try {
      const entries = await listDirectoryContents(uri);
      setFolderDirectories(entries.filter(entry => entry.isDirectory));
    } catch (loadError) {
      setFolderError(loadError?.message || 'Could not open this music folder.');
      setFolderDirectories([]);
    } finally {
      setFolderLoading(false);
    }
  };

  const openFolderPicker = async () => {
    if (!libraryRootUri) {
      setFolderError('Choose a music folder in the Library before browsing folders.');
      setShowFolderPicker(true);
      return;
    }
    const rootPath = [{ uri: libraryRootUri, name: 'Music library' }];
    setFolderPath(rootPath);
    setShowFolderPicker(true);
    await loadFolderDirectories(libraryRootUri);
  };

  const navigateFolder = async directory => {
    const nextPath = [...folderPath, {
      uri: directory.uri,
      name: directory.name,
    }];
    setFolderPath(nextPath);
    await loadFolderDirectories(directory.uri);
  };

  const navigateToFolderBreadcrumb = async index => {
    const nextPath = folderPath.slice(0, index + 1);
    setFolderPath(nextPath);
    await loadFolderDirectories(nextPath[nextPath.length - 1].uri);
  };

  const addAllLibrarySongs = async () => {
    if (!selectedPlaylist || working) return;
    setWorking(true);
    try {
      const ids = songs.map(song => String(song.id));
      const added = await onAddSongsToPlaylist(selectedPlaylist.id, ids);
      if (added) {
        const existing = new Set(selectedPlaylist.songIds.map(String));
        const count = ids.filter(id => !existing.has(id)).length;
        setPickerMessage(count
          ? `Added ${count} ${count === 1 ? 'song' : 'songs'} from your library.`
          : 'All library songs are already in this playlist.');
      }
    } finally {
      setWorking(false);
    }
  };

  const addCurrentFolderSongs = async () => {
    const folder = folderPath[folderPath.length - 1];
    if (!folder || folderAdding) return;
    setFolderAdding(true);
    setFolderError(null);
    try {
      const ids = await collectLibrarySongIdsInFolder(folder.uri, songIdByUri);
      if (!ids.length) {
        setFolderError('No songs from this folder are currently in your library.');
        return;
      }
      const added = await onAddSongsToPlaylist(selectedPlaylist.id, ids);
      if (!added) {
        setFolderError(error || 'Could not add songs from this folder.');
        return;
      }
      const existing = new Set(selectedPlaylist.songIds.map(String));
      const count = ids.filter(id => !existing.has(id)).length;
      setPickerMessage(count
        ? `Added ${count} ${count === 1 ? 'song' : 'songs'} from ${folder.name}.`
        : 'All library songs in this folder are already in this playlist.');
      setShowFolderPicker(false);
    } catch (addError) {
      setFolderError(addError?.message || 'Could not add songs from this folder.');
    } finally {
      setFolderAdding(false);
    }
  };

  const errorBanner = error ? (
    <View style={styles.errorBanner}>
      <Text style={styles.errorText}>{error}</Text>
      <TouchableOpacity onPress={onClearError} hitSlop={8}>
        <MaterialIcons name="close" size={18} color={colors.textPrimary} />
      </TouchableOpacity>
    </View>
  ) : null;

  if (selectedPlaylist) {
    return (
      <View style={styles.container}>
        {errorBanner}
        <View style={styles.detailHeader}>
          <TouchableOpacity
            onPress={() => setSelectedPlaylistId(null)}
            style={styles.backBtn}
            activeOpacity={0.75}
          >
            <MaterialIcons name="arrow-back" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <PlaylistArtwork
            songs={selectedSongs}
            size={46}
            fallbackIcon={selectedPlaylist.isSystem ? 'favorite' : 'queue-music'}
          />
          <View style={styles.detailMeta}>
            <Text style={styles.detailTitle} numberOfLines={1}>{selectedPlaylist.name}</Text>
            <Text style={styles.detailCount}>
              {selectedSongs.length} {selectedSongs.length === 1 ? 'track' : 'tracks'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => onPlayPlaylist(selectedPlaylist.id, selectedSongs, 0)}
            style={styles.headerAction}
            disabled={!selectedSongs.length}
            activeOpacity={0.8}
          >
            <MaterialIcons name="play-arrow" size={19} color={colors.textOnAccent} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onShufflePlaylist(selectedPlaylist.id, selectedSongs)}
            style={styles.headerAction}
            disabled={!selectedSongs.length}
            activeOpacity={0.8}
            accessibilityLabel="Shuffle playlist"
          >
            <MaterialIcons name="shuffle" size={18} color={colors.textOnAccent} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setPickerMessage(null);
              setShowPicker(true);
            }}
            style={styles.addTracksBtn}
            activeOpacity={0.8}
          >
            <MaterialIcons name="add" size={18} color={colors.textOnAccent} />
          </TouchableOpacity>
        </View>

        {!selectedPlaylist.isSystem && (
          <TouchableOpacity
            onPress={() => {
              setRenameName(selectedPlaylist.name);
              setRenameTarget(selectedPlaylist);
            }}
            style={styles.renameLink}
          >
            <MaterialIcons name="edit" size={15} color={colors.accentBright} />
            <Text style={styles.renameLinkText}>Rename playlist</Text>
          </TouchableOpacity>
        )}

        <FlatList
          data={selectedSongs}
          keyExtractor={(item, index) => String(item?.id || index)}
          getItemLayout={(_data, index) => ({
            length: layout.songItemHeight + 4,
            offset: (layout.songItemHeight + 4) * index,
            index,
          })}
          renderItem={({ item, index }) => {
            const id = String(item.id);
            const active = activeSongId != null && String(activeSongId) === id;
            return (
              <View style={styles.trackRow}>
                <DraggableSongItem
                  item={item}
                  index={index}
                  totalCount={selectedSongs.length}
                  isActive={active}
                  isPlaying={active && isPlaying}
                  isFavorite={favoriteSet?.has(id) ?? false}
                  isDragging={draggingSongId === id}
                  onPress={() => onSelectPlaylistSong(
                    selectedPlaylist.id,
                    selectedSongs,
                    index
                  )}
                  onToggleFavorite={onToggleFavorite}
                  onDragStart={beginSongDrag}
                  onDragTo={moveSongDuringDrag}
                  onDragEnd={finishSongDrag}
                />
                <TouchableOpacity
                  style={styles.songMenuButton}
                  onPress={() => setSongMenuTarget(item)}
                  accessibilityLabel={`More options for ${item.title}`}
                  hitSlop={8}
                >
                  <MaterialIcons name="more-vert" size={22} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            );
          }}
          contentContainerStyle={selectedSongs.length ? styles.listContent : styles.emptyContainer}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <MaterialIcons name="queue-music" size={34} color={colors.accentBright} />
              <Text style={styles.emptyTitle}>This playlist is empty</Text>
              <Text style={styles.emptyBody}>
                {selectedPlaylist.id === 'favorites'
                  ? 'Heart songs in your Library to add them to Favorites.'
                  : 'Tap "+ Tracks" above or heart songs in your Library to populate it.'}
              </Text>
            </View>
          }
        />

        <Modal
          visible={showPicker}
          animationType="slide"
          statusBarTranslucent
          onRequestClose={() => setShowPicker(false)}
        >
          <View
            style={[
              styles.modalContainer,
              {
                paddingTop: insets.top + spacing.sm,
                paddingBottom: Math.max(insets.bottom, spacing.md),
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Add to {selectedPlaylist.name}</Text>
              <View style={styles.pickerHeaderActions}>
                <TouchableOpacity
                  onPress={addAllLibrarySongs}
                  style={styles.iconButton}
                  disabled={working || !songs.length}
                  accessibilityLabel="Add all library songs"
                >
                  {working
                    ? <ActivityIndicator size="small" color={colors.accentBright} />
                    : <MaterialIcons name="playlist-add" size={23} color={colors.accentBright} />}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={openFolderPicker}
                  style={styles.iconButton}
                  accessibilityLabel="Browse music folders"
                >
                  <MaterialIcons name="create-new-folder" size={21} color={colors.accentBright} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setShowPicker(false)}
                  style={styles.iconButton}
                  accessibilityLabel="Done adding songs"
                >
                  <MaterialIcons name="done" size={21} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>
            {!!pickerMessage && (
              <Text style={styles.pickerMessage}>{pickerMessage}</Text>
            )}
            {!!error && <Text style={styles.folderError}>{error}</Text>}
            <FlatList
              data={songs}
              keyExtractor={(item, index) => String(item?.id || index)}
              renderItem={({ item }) => {
                const inList = selectedPlaylist.songIds.includes(String(item.id));
                return (
                  <TouchableOpacity
                    style={styles.pickerRow}
                    activeOpacity={0.75}
                    onPress={() => onToggleSongInPlaylist(selectedPlaylist.id, item.id)}
                  >
                    <ArtworkImage uri={item.cover} size={42} borderRadius={radii.xs} />
                    <View style={styles.pickerInfo}>
                      <Text style={styles.pickerTitle} numberOfLines={1}>{item.title}</Text>
                      <Text style={styles.pickerArtist} numberOfLines={1}>{item.artist}</Text>
                    </View>
                    <MaterialIcons
                      name={inList ? 'check-circle' : 'add-circle-outline'}
                      size={22}
                      color={inList ? colors.accentBright : colors.textMuted}
                    />
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </Modal>

        <Modal
          visible={showFolderPicker}
          animationType="slide"
          statusBarTranslucent
          onRequestClose={() => setShowFolderPicker(false)}
        >
          <View
            style={[
              styles.modalContainer,
              {
                paddingTop: insets.top + spacing.sm,
                paddingBottom: Math.max(insets.bottom, spacing.md),
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {folderPath[folderPath.length - 1]?.name || 'Browse folders'}
              </Text>
              <View style={styles.pickerHeaderActions}>
                <TouchableOpacity
                  onPress={addCurrentFolderSongs}
                  style={styles.iconButton}
                  disabled={folderAdding || folderLoading || !folderPath.length}
                  accessibilityLabel="Add all library songs in this folder"
                >
                  {folderAdding
                    ? <ActivityIndicator size="small" color={colors.accentBright} />
                    : <MaterialIcons name="playlist-add" size={23} color={colors.accentBright} />}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setShowFolderPicker(false)}
                  style={styles.iconButton}
                  accessibilityLabel="Close folder browser"
                >
                  <MaterialIcons name="close" size={21} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.breadcrumbs}>
              {folderPath.map((folder, index) => (
                <TouchableOpacity
                  key={folder.uri}
                  onPress={() => navigateToFolderBreadcrumb(index)}
                  style={styles.breadcrumb}
                >
                  <Text
                    style={[
                      styles.breadcrumbText,
                      index === folderPath.length - 1 && styles.currentBreadcrumb,
                    ]}
                    numberOfLines={1}
                  >
                    {folder.name}
                  </Text>
                  {index < folderPath.length - 1 && (
                    <MaterialIcons name="chevron-right" size={17} color={colors.textMuted} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
            {!!folderError && <Text style={styles.folderError}>{folderError}</Text>}
            <Text style={styles.folderHint}>
              Adds matching songs already indexed in your library, including subfolders.
            </Text>
            {folderLoading ? (
              <View style={styles.folderLoading}>
                <ActivityIndicator color={colors.accentBright} />
              </View>
            ) : (
              <FlatList
                data={folderDirectories}
                keyExtractor={folder => folder.uri}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.folderRow}
                    onPress={() => navigateFolder(item)}
                  >
                    <MaterialIcons name="folder" size={21} color={colors.accentBright} />
                    <Text style={styles.folderName} numberOfLines={1}>{item.name}</Text>
                    <MaterialIcons name="chevron-right" size={21} color={colors.textMuted} />
                  </TouchableOpacity>
                )}
                ListEmptyComponent={
                  <Text style={styles.emptyFolderText}>
                    {folderError ? '' : 'No subfolders here. Use the add button to include this folder.'}
                  </Text>
                }
              />
            )}
          </View>
        </Modal>

        <Modal
          visible={!!songMenuTarget}
          transparent
          animationType="fade"
          onRequestClose={() => setSongMenuTarget(null)}
        >
          <View style={styles.dialogBackdrop}>
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle} numberOfLines={1}>{songMenuTarget?.title}</Text>
              <TouchableOpacity
                style={styles.menuOption}
                onPress={() => {
                  const index = selectedSongs.findIndex(
                    song => String(song.id) === String(songMenuTarget?.id)
                  );
                  setSongMenuTarget(null);
                  if (index >= 0) {
                    onSelectPlaylistSong(selectedPlaylist.id, selectedSongs, index);
                  }
                }}
              >
                <MaterialIcons name="play-arrow" size={21} color={colors.accentBright} />
                <Text style={styles.menuOptionText}>Play song</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.menuOption}
                onPress={() => {
                  setRemoveTarget(songMenuTarget);
                  setSongMenuTarget(null);
                }}
              >
                <MaterialIcons name="remove-circle-outline" size={20} color={colors.error} />
                <Text style={[styles.menuOptionText, styles.destructiveText]}>
                  Remove from playlist
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setSongMenuTarget(null)}
                style={styles.iconButton}
                accessibilityLabel="Close song options"
              >
                <MaterialIcons name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        <Modal
          visible={!!removeTarget}
          transparent
          animationType="fade"
          onRequestClose={() => setRemoveTarget(null)}
        >
          <View style={styles.dialogBackdrop}>
            <View style={styles.dialog}>
              <Text style={styles.dialogTitle}>Remove song from playlist?</Text>
              <Text style={styles.dialogBody}>
                "{removeTarget?.title}" will be removed from "{selectedPlaylist.name}". The music file stays in your library and storage.
              </Text>
              <View style={styles.dialogActions}>
                <TouchableOpacity
                  onPress={() => setRemoveTarget(null)}
                  style={styles.dialogCancelButton}
                  accessibilityLabel="Cancel removing song"
                >
                  <Text style={styles.dialogCancel}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleRemoveSong}
                  style={styles.dangerButton}
                  disabled={working}
                >
                  {working
                    ? <ActivityIndicator size="small" color={colors.textPrimary} />
                    : <Text style={styles.saveBtnText}>Remove</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        <RenamePlaylistDialog
          target={renameTarget}
          value={renameName}
          onChange={setRenameName}
          onSave={handleRename}
          working={working}
          onClose={() => setRenameTarget(null)}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {errorBanner}
      <View style={styles.topRow}>
        <Text style={styles.sectionLabel}>YOUR COLLECTIONS</Text>
        <TouchableOpacity
          onPress={() => setShowCreate(value => !value)}
          activeOpacity={0.8}
          style={styles.createPill}
        >
          <MaterialIcons name={showCreate ? 'close' : 'add'} size={17} color={colors.textOnAccent} />
          <Text style={styles.createPillText}>{showCreate ? 'Cancel' : 'New Playlist'}</Text>
        </TouchableOpacity>
      </View>

      {showCreate && (
        <View style={styles.createBox}>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="Playlist name (e.g. Late Night)"
            placeholderTextColor={colors.textMuted}
            style={styles.createInput}
            autoFocus
            onSubmitEditing={handleCreate}
          />
          <TouchableOpacity
            onPress={handleCreate}
            style={styles.saveBtn}
            activeOpacity={0.85}
            disabled={working}
          >
            {working
              ? <ActivityIndicator size="small" color={colors.textOnAccent} />
              : <Text style={styles.saveBtnText}>Create</Text>}
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        data={playlists}
        keyExtractor={playlist => playlist.id}
        contentContainerStyle={styles.cardsList}
        renderItem={({ item }) => {
          const validCount = item.songIds.filter(id => songMap.has(String(id))).length;
          const playlistSongs = item.songIds
            .map(id => songMap.get(String(id)))
            .filter(Boolean);
          return (
            <View style={styles.playlistCard}>
              <TouchableOpacity
                style={styles.playlistOpen}
                activeOpacity={0.8}
                onPress={() => setSelectedPlaylistId(item.id)}
              >
                <PlaylistArtwork
                  songs={playlistSongs}
                  size={54}
                  fallbackIcon={item.isSystem ? 'favorite' : 'queue-music'}
                />
                <View style={styles.playlistMeta}>
                  <Text style={styles.playlistTitle} numberOfLines={1}>{item.name}</Text>
                  <Text style={styles.playlistSub}>
                    {validCount} {validCount === 1 ? 'track' : 'tracks'}
                  </Text>
                  {item.id === 'favorites' && validCount === 0 && (
                    <Text style={styles.favoriteHint}>Heart songs in Library to add them here.</Text>
                  )}
                </View>
                <MaterialIcons name="chevron-right" size={22} color={colors.textMuted} />
              </TouchableOpacity>
              <View style={styles.cardActions}>
                <TouchableOpacity
                  onPress={() => onPlayPlaylist(item.id, playlistSongs, 0)}
                  disabled={!playlistSongs.length}
                  style={styles.smallAction}
                  accessibilityLabel={`Play ${item.name}`}
                >
                  <MaterialIcons name="play-arrow" size={20} color={colors.accentBright} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => onShufflePlaylist(item.id, playlistSongs)}
                  disabled={!playlistSongs.length}
                  style={styles.smallAction}
                  accessibilityLabel={`Shuffle ${item.name}`}
                >
                  <MaterialIcons name="shuffle" size={18} color={colors.accentBright} />
                </TouchableOpacity>
                {!item.isSystem && (
                  <>
                    <TouchableOpacity
                      onPress={() => {
                        setRenameName(item.name);
                        setRenameTarget(item);
                      }}
                      style={styles.smallAction}
                      accessibilityLabel={`Rename ${item.name}`}
                    >
                      <MaterialIcons name="edit" size={18} color={colors.textMuted} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setDeleteTarget(item)}
                      style={styles.smallAction}
                      accessibilityLabel={`Delete ${item.name}`}
                    >
                      <MaterialIcons name="delete-outline" size={19} color={colors.textMuted} />
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          );
        }}
      />

      <RenamePlaylistDialog
        target={renameTarget}
        value={renameName}
        onChange={setRenameName}
        onSave={handleRename}
        working={working}
        onClose={() => setRenameTarget(null)}
      />
      <Modal
        visible={!!deleteTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteTarget(null)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>Delete playlist?</Text>
            <Text style={styles.dialogBody}>
              "{deleteTarget?.name}" and its song order will be removed. Your music files will not be deleted.
            </Text>
            <View style={styles.dialogActions}>
              <TouchableOpacity onPress={() => setDeleteTarget(null)} style={styles.dialogCancelButton}>
                <Text style={styles.dialogCancel}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleDelete} style={styles.dangerButton} disabled={working}>
                {working
                  ? <ActivityIndicator size="small" color={colors.textPrimary} />
                  : <Text style={styles.saveBtnText}>Delete</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function RenamePlaylistDialog({ target, value, onChange, onSave, working, onClose }) {
  const inputRef = useRef(null);
  return (
    <Modal
      visible={!!target}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      onShow={() => inputRef.current?.focus()}
    >
      <View style={styles.dialogBackdrop}>
        <View style={styles.dialog}>
          <Text style={styles.dialogTitle}>Rename "{target?.name}"</Text>
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={onChange}
            placeholder="Playlist name"
            placeholderTextColor={colors.textMuted}
            style={styles.renameInput}
            autoFocus
            selectTextOnFocus
            selectionColor={colors.accentBright}
            onSubmitEditing={onSave}
          />
          <View style={styles.dialogActions}>
            <TouchableOpacity onPress={onClose} style={styles.dialogCancelButton}>
              <Text style={styles.dialogCancel}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onSave} style={styles.dialogSaveButton} disabled={working}>
              {working
                ? <ActivityIndicator size="small" color={colors.textOnAccent} />
                : <Text style={styles.saveBtnText}>Save</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  sectionLabel: {
    ...typography.micro,
    letterSpacing: 1.2,
    color: colors.textMuted,
  },
  createPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.pill,
  },
  createPillText: {
    ...typography.caption,
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  createBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    padding: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderAccent,
  },
  createInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  saveBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
    minWidth: 70,
    alignItems: 'center',
  },
  saveBtnText: {
    ...typography.caption,
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  cardsList: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  playlistCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  playlistOpen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  playlistIconBox: {
    borderRadius: radii.sm,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collage: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    overflow: 'hidden',
    borderRadius: radii.sm,
    backgroundColor: colors.accentMuted,
  },
  playlistMeta: {
    flex: 1,
  },
  playlistTitle: {
    ...typography.sectionTitle,
  },
  playlistSub: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  favoriteHint: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: spacing.xs,
  },
  cardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  smallAction: {
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  backBtn: {
    width: 36,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailMeta: {
    flex: 1,
    minWidth: 50,
  },
  detailTitle: {
    ...typography.sectionTitle,
  },
  detailCount: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  headerAction: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 34,
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
  },
  addTracksBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
  },
  renameLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 4,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
  },
  renameLinkText: {
    ...typography.caption,
    color: colors.accentBright,
  },
  listContent: {
    paddingBottom: spacing.md,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: spacing.md,
  },
  trackItem: {
    flex: 1,
  },
  draggingTrack: {
    backgroundColor: colors.surfaceHover,
    opacity: 0.86,
    zIndex: 2,
  },
  songMenuButton: {
    width: 38,
    height: layout.songItemHeight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: {
    ...typography.sectionTitle,
  },
  emptyBody: {
    ...typography.body,
    textAlign: 'center',
  },
  modalContainer: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    ...typography.sectionTitle,
    flex: 1,
  },
  pickerHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
  },
  pickerMessage: {
    ...typography.caption,
    color: colors.success,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  breadcrumbs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  breadcrumb: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
  },
  breadcrumbText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  currentBreadcrumb: {
    color: colors.accentBright,
  },
  folderHint: {
    ...typography.caption,
    color: colors.textMuted,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  folderError: {
    ...typography.caption,
    color: colors.error,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  folderLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  folderName: {
    ...typography.body,
    flex: 1,
  },
  emptyFolderText: {
    ...typography.caption,
    textAlign: 'center',
    padding: spacing.xl,
  },
  renameInput: {
    width: '100%',
    minHeight: 48,
    color: colors.textPrimary,
    fontSize: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.borderAccent,
    backgroundColor: colors.bgSecondary,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  pickerInfo: {
    flex: 1,
  },
  pickerTitle: {
    ...typography.trackTitle,
    fontSize: 14,
  },
  pickerArtist: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.errorBg,
  },
  errorText: {
    ...typography.caption,
    color: colors.textPrimary,
    flex: 1,
  },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.borderAccent,
    padding: spacing.lg,
    gap: spacing.md,
  },
  dialogTitle: {
    ...typography.sectionTitle,
  },
  dialogBody: {
    ...typography.body,
    color: colors.textSecondary,
  },
  menuOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  menuOptionText: {
    ...typography.body,
    color: colors.textPrimary,
  },
  destructiveText: {
    color: colors.error,
  },
  dialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dialogCancelButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  dialogCancel: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  dialogSaveButton: {
    minWidth: 72,
    alignItems: 'center',
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  },
  dangerButton: {
    minWidth: 72,
    alignItems: 'center',
    backgroundColor: colors.error,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  },
});

export default React.memo(PlaylistsScreen);
