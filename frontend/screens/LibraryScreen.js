import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import SongItem from '../SongItem';
import { colors, layout, radii, spacing, typography } from '../theme';

function LibraryScreen({
  songs,
  loading,
  scanning,
  scanProgress,
  error,
  activeSongId,
  isPlaying,
  favoriteSet,
  onSelectSong,
  onToggleFavorite,
  onShufflePlay,
  onOpenFolders,
  onClearError,
  onLoadCover,
  onBatchMetadataLoaded,
}) {
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  const loadingRef = useRef(new Set());
  const viewBufferRef = useRef(null);
  const pendingVisibleRef = useRef([]);
  const scanningRef = useRef(scanning);
  scanningRef.current = scanning;

  const filteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      s =>
        (s.title && s.title.toLowerCase().includes(q)) ||
        (s.artist && s.artist.toLowerCase().includes(q)) ||
        (s.album && s.album.toLowerCase().includes(q))
    );
  }, [songs, query]);
  const progressTotal = Math.max(0, Number(scanProgress?.totalFiles) || 0);
  const progressCompleted = Math.min(
    progressTotal,
    Math.max(0, Number(scanProgress?.completedFiles) || 0)
  );
  const progressPercent = progressTotal
    ? (progressCompleted / progressTotal) * 100
    : 0;

  const processVisibleItems = useCallback(async () => {
    if (scanningRef.current) return;

    const items = pendingVisibleRef.current.splice(0, pendingVisibleRef.current.length);
    const toLoad = [];
    for (const entry of items) {
      const item = entry?.item;
      if (!item || loadingRef.current.has(item.id)) continue;
      if (item.artist === 'Loading...') {
        loadingRef.current.add(item.id);
        toLoad.push(item);
      }
    }
    if (!toLoad.length) return;

    let anyUpdated = false;
    await Promise.all(
      toLoad.map(async (item) => {
        try {
          const meta = await onLoadCover?.(item);
          if (meta) {
            item.title = meta.title;
            item.artist = meta.artist;
            item.album = meta.album;
            item.cover = meta.cover;
            anyUpdated = true;
          }
        } catch {
          // Non-fatal
        } finally {
          loadingRef.current.delete(item.id);
        }
      })
    );

    if (anyUpdated) {
      onBatchMetadataLoaded?.();
    }
  }, [onLoadCover, onBatchMetadataLoaded]);

  const processVisibleItemsRef = useRef(processVisibleItems);
  processVisibleItemsRef.current = processVisibleItems;

  useEffect(() => {
    if (!scanning && pendingVisibleRef.current.length) {
      processVisibleItemsRef.current();
    }
  }, [scanning]);

  const onViewableItemsChanged = useRef(({ viewableItems }) => {
    pendingVisibleRef.current = pendingVisibleRef.current.concat(viewableItems);
    if (scanningRef.current) return;

    if (viewBufferRef.current) clearTimeout(viewBufferRef.current);
    viewBufferRef.current = setTimeout(() => {
      viewBufferRef.current = null;
      processVisibleItemsRef.current();
    }, 150);
  }).current;

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 65 }).current;

  const getItemLayout = useCallback(
    (_data, index) => ({
      length: layout.songItemHeight,
      offset: layout.songItemHeight * index,
      index,
    }),
    []
  );

  const keyExtractor = useCallback(
    (item, index) => (item?.id ? String(item.id) : String(index)),
    []
  );

  const renderItem = useCallback(
    ({ item }) => {
      const idStr = String(item.id);
      const isActive = activeSongId != null && String(activeSongId) === idStr;
      return (
        <SongItem
          item={item}
          title={item.title}
          artist={item.artist}
          cover={item.cover}
          isActive={isActive}
          isPlaying={isActive && isPlaying}
          isFavorite={favoriteSet?.has(idStr) ?? false}
          onPress={onSelectSong}
          onToggleFavorite={onToggleFavorite}
        />
      );
    },
    [activeSongId, isPlaying, favoriteSet, onSelectSong, onToggleFavorite]
  );

  const renderEmpty = () => {
    if (loading || scanning) {
      return (
        <View style={styles.stateCard}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.stateTitle}>Loading your library</Text>
          <Text style={styles.stateBody}>
            Reading local tracks and artwork cache...
          </Text>
        </View>
      );
    }

    if (query.trim()) {
      return (
        <View style={styles.stateCard}>
          <MaterialIcons name="search-off" size={40} color={colors.textMuted} />
          <Text style={styles.stateTitle}>No matching tracks</Text>
          <Text style={styles.stateBody}>
            Try another song title, artist, or album name.
          </Text>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setQuery('')}>
            <Text style={styles.secondaryBtnText}>Clear search</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={styles.stateCard}>
        <View style={styles.emptyIconWrap}>
          <MaterialIcons name="library-music" size={34} color={colors.accentBright} />
        </View>
        <Text style={styles.stateTitle}>No offline music loaded</Text>
        <Text style={styles.stateBody}>
          Choose a folder on your device containing MP3 or WAV files to build your library.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={onOpenFolders} activeOpacity={0.85}>
          <MaterialIcons name="folder-open" size={18} color={colors.textOnAccent} />
          <Text style={styles.primaryBtnText}>Select Music Folder</Text>
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Search + Quick Actions */}
      <View style={styles.controlsHeader}>
        <View style={[styles.searchBox, searchFocused && styles.searchBoxFocused]}>
          <MaterialIcons name="search" size={19} color={colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            placeholder="Search songs, artists, albums"
            placeholderTextColor={colors.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
            autoCorrect={false}
          />
          {!!query && (
            <TouchableOpacity
              onPress={() => setQuery('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <MaterialIcons name="close" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.summaryRow}>
          <Text style={styles.countText}>
            {filteredSongs.length} {filteredSongs.length === 1 ? 'track' : 'tracks'}
            {query.trim() ? ` of ${songs.length}` : ''}
          </Text>

          <TouchableOpacity
            onPress={onShufflePlay}
            disabled={!filteredSongs.length}
            activeOpacity={0.8}
            style={[styles.shufflePill, !filteredSongs.length && styles.disabledPill]}
          >
            <MaterialIcons name="shuffle" size={16} color={colors.accentSoft} />
            <Text style={styles.shuffleText}>Shuffle</Text>
          </TouchableOpacity>
        </View>

        {scanning && (
          <View style={styles.bannerInfo}>
            <View style={styles.bannerInfoHeader}>
              <ActivityIndicator size="small" color={colors.accentBright} />
              <Text style={styles.bannerInfoText}>
                Scanning metadata {progressCompleted} / {progressTotal} tracks
              </Text>
            </View>
            <View style={styles.scanProgressTrack}>
              <View
                style={[styles.scanProgressFill, { width: `${progressPercent}%` }]}
              />
            </View>
          </View>
        )}

        {!!error && (
          <View style={styles.bannerError}>
            <MaterialIcons name="error-outline" size={18} color={colors.error} />
            <Text style={styles.bannerErrorText} numberOfLines={2}>
              {error}
            </Text>
            <TouchableOpacity onPress={onClearError} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <MaterialIcons name="close" size={18} color={colors.error} />
            </TouchableOpacity>
          </View>
        )}
      </View>

      <FlatList
        data={filteredSongs}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        getItemLayout={getItemLayout}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={9}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={
          filteredSongs.length === 0 ? styles.emptyContainer : styles.listContent
        }
        ListEmptyComponent={renderEmpty}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  controlsHeader: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.bgPrimary,
  },
  searchBox: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  searchBoxFocused: {
    borderColor: colors.accent,
  },
  searchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14,
    paddingVertical: 0,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  countText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  shufflePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
    borderWidth: 1,
    borderColor: colors.borderAccent,
  },
  disabledPill: {
    opacity: 0.4,
  },
  shuffleText: {
    ...typography.caption,
    color: colors.accentSoft,
    fontWeight: '600',
  },
  bannerInfo: {
    gap: spacing.sm,
    backgroundColor: colors.accentSubtle,
    borderWidth: 1,
    borderColor: colors.borderAccent,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  bannerInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  bannerInfoText: {
    ...typography.caption,
    color: colors.accentSoft,
    flex: 1,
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
  bannerError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.errorBg,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  bannerErrorText: {
    ...typography.caption,
    color: colors.error,
    flex: 1,
  },
  listContent: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.md,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  stateCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
    gap: spacing.md,
  },
  emptyIconWrap: {
    width: 64,
    height: 64,
    borderRadius: radii.pill,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateTitle: {
    ...typography.sectionTitle,
    textAlign: 'center',
  },
  stateBody: {
    ...typography.body,
    textAlign: 'center',
    color: colors.textSecondary,
    lineHeight: 20,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radii.pill,
    marginTop: spacing.xs,
  },
  primaryBtnText: {
    ...typography.trackTitle,
    color: colors.textOnAccent,
    fontSize: 14,
  },
  secondaryBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceHover,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryBtnText: {
    ...typography.caption,
    color: colors.textPrimary,
  },
});

export default React.memo(LibraryScreen);
