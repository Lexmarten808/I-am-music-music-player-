// High-level service for loading and scanning the music library.
import DatabaseManager from '../classes/DatabaseManager';
import SongManager from '../classes/SongManager';
import Song from '../classes/Song';

let dbInstance = null;
let songManagerInstance = null;

function getDb() {
  if (!dbInstance) {
    dbInstance = new DatabaseManager();
  }
  return dbInstance;
}

function getSongManager() {
  if (!songManagerInstance) {
    songManagerInstance = new SongManager(getDb());
  }
  return songManagerInstance;
}

function toSongInstance(song) {
  if (!song) return null;
  if (song instanceof Song) return song;
  return new Song(song);
}

const songLibraryService = {
  async scanFolder(folderUri, onUpdate) {
    const songs = await getSongManager().scanFolder(folderUri, onUpdate);
    return Array.isArray(songs) ? songs.map(toSongInstance).filter(Boolean) : [];
  },

  async loadFromCache(onUpdate) {
    const songs = await getSongManager().loadFromCache(onUpdate);
    return Array.isArray(songs) ? songs.map(toSongInstance).filter(Boolean) : [];
  },

  async getAllSongs() {
    const songs = await getDb().getAllSongs();
    return Array.isArray(songs) ? songs.map(toSongInstance).filter(Boolean) : [];
  },

  hasIncompleteMetadata(song) {
    return getSongManager().hasIncompleteMetadata(song);
  },

  async getSongById(id) {
    const song = await getDb().getSongById(id);
    return toSongInstance(song);
  },

  async saveSong(song) {
    return getDb().saveSong(song);
  },

  async moveSongUri(oldUri, newUri) {
    return getDb().moveSongUri(oldUri, newUri);
  },

  async deleteSong(id) {
    return getDb().deleteSong(id);
  },

  async getSongPlaylistMembership(id) {
    return getDb().getSongPlaylistMembership(id);
  },

  async restoreDeletedSong(song, memberships, playbackState) {
    return getDb().restoreDeletedSong(song, memberships, playbackState);
  },

  async removeSongFromLibrary(id, uri) {
    return getDb().removeSongFromLibrary(id, uri);
  },

  async migrateLegacyPlaylists(legacyPlaylists) {
    return getDb().migrateLegacyPlaylists(legacyPlaylists);
  },

  async getPlaylists() {
    return getDb().getPlaylists();
  },

  async createPlaylist(name) {
    return getDb().createPlaylist(name);
  },

  async renamePlaylist(playlistId, name) {
    return getDb().renamePlaylist(playlistId, name);
  },

  async deletePlaylist(playlistId) {
    return getDb().deletePlaylist(playlistId);
  },

  async addSongToPlaylist(playlistId, songId) {
    return getDb().addSongToPlaylist(playlistId, songId);
  },

  async addSongsToPlaylist(playlistId, songIds) {
    return getDb().addSongsToPlaylist(playlistId, songIds);
  },

  async removeSongFromPlaylist(playlistId, songId) {
    return getDb().removeSongFromPlaylist(playlistId, songId);
  },

  async toggleSongInPlaylist(playlistId, songId) {
    return getDb().toggleSongInPlaylist(playlistId, songId);
  },

  async reorderPlaylistSongs(playlistId, songIds) {
    return getDb().reorderPlaylistSongs(playlistId, songIds);
  },

  async getPlaybackQueueState() {
    return getDb().getPlaybackQueueState();
  },

  async savePlaybackQueueState(state) {
    return getDb().savePlaybackQueueState(state);
  },

  async loadCoverOnDemand(song) {
    const songInstance = typeof song === 'string' ? await this.getSongById(song) : toSongInstance(song);
    if (!songInstance) return null;
    return getSongManager().loadCoverOnDemand(songInstance);
  },

  async refreshArtworkOnDemand(song) {
    return getSongManager().refreshArtworkOnDemand(song);
  },

  configureScanConcurrency(metadataWorkers, artworkWorkers) {
    getSongManager().setScanConcurrency(metadataWorkers, artworkWorkers);
  },

  getLastScanStats() {
    const stats = getSongManager().lastScanStats;
    return stats ? { ...stats } : null;
  },

  getPersistenceStatus() {
    return getDb().getPersistenceStatus();
  },

  getDb,
  getSongManager,
};

export default songLibraryService;
