import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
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
import { colors, layout, radii, spacing, typography } from '../theme';

function PlaylistsScreen({
  songs,
  playlists,
  activeSongId,
  isPlaying,
  favoriteSet,
  onCreatePlaylist,
  onDeletePlaylist,
  onToggleSongInPlaylist,
  onToggleFavorite,
  onSelectSong,
}) {
  const insets = useSafeInsets();
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null);
  const [newName, setNewName] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const songMap = useMemo(() => {
    const map = new Map();
    for (const s of songs) map.set(String(s.id), s);
    return map;
  }, [songs]);

  const selectedPlaylist = useMemo(
    () => playlists.find(p => p.id === selectedPlaylistId) || null,
    [playlists, selectedPlaylistId]
  );

  const selectedSongs = useMemo(() => {
    if (!selectedPlaylist) return [];
    return selectedPlaylist.songIds.map(id => songMap.get(String(id))).filter(Boolean);
  }, [selectedPlaylist, songMap]);

  const handleCreate = () => {
    const created = onCreatePlaylist(newName);
    if (created) {
      setNewName('');
      setShowCreate(false);
      setSelectedPlaylistId(created.id);
    }
  };

  if (selectedPlaylist) {
    const coverUri = selectedSongs[0]?.cover || null;
    return (
      <View style={styles.container}>
        <View style={styles.detailHeader}>
          <TouchableOpacity
            onPress={() => setSelectedPlaylistId(null)}
            style={styles.backBtn}
            activeOpacity={0.75}
          >
            <MaterialIcons name="arrow-back" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <ArtworkImage uri={coverUri} size={46} borderRadius={radii.sm} />
          <View style={styles.detailMeta}>
            <Text style={styles.detailTitle} numberOfLines={1}>
              {selectedPlaylist.name}
            </Text>
            <Text style={styles.detailCount}>
              {selectedSongs.length} {selectedSongs.length === 1 ? 'track' : 'tracks'}
            </Text>
          </View>

          <TouchableOpacity
            onPress={() => setShowPicker(true)}
            style={styles.addTracksBtn}
            activeOpacity={0.8}
          >
            <MaterialIcons name="add" size={18} color={colors.textOnAccent} />
            <Text style={styles.addTracksText}>Tracks</Text>
          </TouchableOpacity>
        </View>

        <FlatList
          data={selectedSongs}
          keyExtractor={(item, idx) => (item?.id ? String(item.id) : String(idx))}
          getItemLayout={(_d, index) => ({
            length: layout.songItemHeight,
            offset: layout.songItemHeight * index,
            index,
          })}
          renderItem={({ item }) => {
            const idStr = String(item.id);
            const active = activeSongId != null && String(activeSongId) === idStr;
            return (
              <SongItem
                item={item}
                title={item.title}
                artist={item.artist}
                cover={item.cover}
                isActive={active}
                isPlaying={active && isPlaying}
                isFavorite={favoriteSet?.has(idStr) ?? false}
                onPress={(song) => onSelectSong?.(song, selectedPlaylist.name)}
                onToggleFavorite={onToggleFavorite}
              />
            );
          }}
          contentContainerStyle={
            selectedSongs.length === 0 ? styles.emptyContainer : styles.listContent
          }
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

        {/* Song Picker Modal */}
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
              <TouchableOpacity
                onPress={() => setShowPicker(false)}
                style={styles.doneBtn}
                activeOpacity={0.8}
              >
                <Text style={styles.doneText}>Done</Text>
              </TouchableOpacity>
            </View>

            <FlatList
              data={songs}
              keyExtractor={(item, idx) => (item?.id ? String(item.id) : String(idx))}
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
                      <Text style={styles.pickerTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.pickerArtist} numberOfLines={1}>
                        {item.artist}
                      </Text>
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
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <Text style={styles.sectionLabel}>YOUR COLLECTIONS</Text>
        <TouchableOpacity
          onPress={() => setShowCreate(v => !v)}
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
          <TouchableOpacity onPress={handleCreate} style={styles.saveBtn} activeOpacity={0.85}>
            <Text style={styles.saveBtnText}>Create</Text>
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        data={playlists}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.cardsList}
        renderItem={({ item }) => {
          const validCount = item.songIds.filter(id => songMap.has(String(id))).length;
          const firstSong = item.songIds.map(id => songMap.get(String(id))).find(Boolean);
          return (
            <TouchableOpacity
              style={styles.playlistCard}
              activeOpacity={0.8}
              onPress={() => setSelectedPlaylistId(item.id)}
            >
              {firstSong?.cover ? (
                <ArtworkImage uri={firstSong.cover} size={54} borderRadius={radii.sm} />
              ) : (
                <View style={styles.playlistIconBox}>
                  <MaterialIcons
                    name={item.isSystem ? 'favorite' : 'queue-music'}
                    size={24}
                    color={colors.accentBright}
                  />
                </View>
              )}

              <View style={styles.playlistMeta}>
                <Text style={styles.playlistTitle} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.playlistSub}>
                  {validCount} {validCount === 1 ? 'track' : 'tracks'}
                </Text>
                {item.id === 'favorites' && validCount === 0 && (
                  <Text style={styles.favoriteHint}>
                    Heart songs in Library to add them here.
                  </Text>
                )}
              </View>

              {!item.isSystem && (
                <TouchableOpacity
                  onPress={() => onDeletePlaylist(item.id)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={styles.deleteBtn}
                >
                  <MaterialIcons name="delete-outline" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              )}
              <MaterialIcons name="chevron-right" size={22} color={colors.textMuted} />
            </TouchableOpacity>
          );
        }}
      />
    </View>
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
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  playlistIconBox: {
    width: 54,
    height: 54,
    borderRadius: radii.sm,
    backgroundColor: colors.accentMuted,
    alignItems: 'center',
    justifyContent: 'center',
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
  deleteBtn: {
    padding: spacing.xs,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  backBtn: {
    width: 38,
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
  },
  detailTitle: {
    ...typography.sectionTitle,
  },
  detailCount: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  addTracksBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.pill,
  },
  addTracksText: {
    ...typography.caption,
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  listContent: {
    paddingBottom: spacing.md,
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
  doneBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
  },
  doneText: {
    ...typography.caption,
    color: colors.textOnAccent,
    fontWeight: '700',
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
});

export default React.memo(PlaylistsScreen);
