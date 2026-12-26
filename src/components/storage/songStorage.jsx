// Client-side song storage — records namespaced per signed-in account
// through recordStore. Sign-in tokens stay on their own global keys, and a
// backup never saves or loads them.

import { boundAccount, changeRecords, getRecord, readSaved, setRecord, removeRecord } from './recordStore';
import { arePlays, asPart, isText, LOAD_RECORDS, playsAsJson, replacePlays } from './playStore';
import { readBoxSongs, waitingRemoval } from './recoveryBox';

const STORAGE_KEY = 'spotify_songs_v2';
const HISTORY_KEY = 'spotify_history_v2';
const SESSION_KEY = 'spotify_session_v3';
const PLAYLISTS_KEY = 'spotify_playlists_cache';
const REMOVALS_KEY = 'removals';
const BOX_ID_KEY = 'recovery_box_id';

// ========== THE SHAPE OF A WHOLE BACKUP ==========
// What the app reads back from a file exportBackup wrote. A part not named here
// is never a reason to refuse the file.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isFinite(value) && value >= 0;
// The app keeps a row whose track came with no id, so a backup may hold one.
const isSong = (row) => isObject(row) && (row.spotify_id === null || typeof row.spotify_id === 'string');
const isDecision = (row) => isSong(row) && typeof row.action === 'string';
const isRemoval = (row) =>
  isObject(row) && typeof row.id === 'string' && typeof row.track?.spotify_id === 'string' &&
  typeof row.membership_snapshot?.liked === 'boolean' &&
  Array.isArray(row.membership_snapshot.playlists) && row.membership_snapshot.playlists.every((p) => typeof p?.id === 'string');
const isSwitch = (value) => value === 'true' || value === 'false';
const isListOf = (isOne) => (value) => Array.isArray(value) && value.every(isOne);

// Every part of a file: the record it is saved from and loaded into, and what it may hold. The earlier forms hold these at most.
const EARLIER_PARTS = {
  songs: [STORAGE_KEY, (data) => isObject(data) && isListOf(isSong)(data.songs) && isCount(data.nextOffset) && isCount(data.totalSpotifyLikes)],
  history: [HISTORY_KEY, isListOf(isDecision)],
  session: [SESSION_KEY, (session) => isObject(session) && isCount(session.accumulated_time_ms)],
  removals: [REMOVALS_KEY, isListOf(isRemoval)],
  recoveryBoxId: [BOX_ID_KEY, isText]
};
// The others are named as their records. Not in a file: the saved playlists, which are read again, and the mark that the earlier records came over.
const PARTS = { ...EARLIER_PARTS, ...Object.fromEntries(Object.entries({
  is_dry_run: isSwitch, remove_from_playlists: isSwitch, spotify_default_star_playlist: isText, review_sort_order: isText,
  cleander_onboarded: isText, notified_playlist_removal: isText, notified_like_date: isText,
  cleander_milestones_shown: isListOf(Number.isFinite), history_door_offered: (value) => value === true, ...LOAD_RECORDS
}).map(([name, isRight]) => [name, [name, isRight]])) };

const FORM = 4; // the version of a file saved now. It holds every part, null for a record that is not there, the plays and the account's id.
const isNone = (part, value) => value == null || part === 'session' && isObject(value) && value.accumulated_time_ms == null; // not held: an earlier file's session may be there with no time spent in it
const isWholeEarlier = (backup) => Object.entries(EARLIER_PARTS).every(([part, [, isRight]]) =>
  isRight(backup[part]) || isNone(part, backup[part]) && part !== 'songs' && part !== 'history');
const isWhole = async (backup) => Boolean(backup.accountId) && isText(backup.accountId) && await asPart('the check', () => arePlays(backup.plays)) &&
  Object.entries(PARTS).every(([part, [, isRight]]) => backup[part] === null || isRight(backup[part]));

const refusal = (message) => Object.assign(new Error(`${message} Nothing was changed.`), { forUser: true });

// ========== CHANGES TO A LIST ==========
// Each is made to the list as the database holds it, so what another tab saved meanwhile stays.

const NO_SONGS = { songs: [], nextOffset: 0, totalSpotifyLikes: 0, lastSync: null };
const changeData = (change) => changeRecords({ [STORAGE_KEY]: (data) => ({ ...NO_SONGS, ...data, ...change(data || NO_SONGS) }) });
const changeList = (name, change) => changeRecords({ [name]: (rows) => change(rows || []) });
const changeTracks = (playlistId, change) => changeList(PLAYLISTS_KEY, (lists) =>
  lists.map((list) => list.id === playlistId ? { ...list, trackIds: change(list.trackIds) } : list));
const without = (rows, spotifyId) => rows.filter((row) => row.spotify_id !== spotifyId);
// The one save of a song's way between the queue and the history: every list it changes, or none.
const moveSong = ({ rows, songs, lists }) => changeRecords({
  [HISTORY_KEY]: (held) => rows(held || []),
  ...(lists && { [PLAYLISTS_KEY]: (held) => lists(held || []) }),
  [STORAGE_KEY]: (data) => ({ ...NO_SONGS, ...data, songs: songs(data?.songs || []) })
});

// The time spent until now: what was counted before, and the time since its last save. Neither is less than none, though a clock was set back.
const timeOf = (session) => Math.max(0, session?.accumulated_time_ms ?? 0) + (session?.session_start_time ? Math.max(0, Date.now() - session.session_start_time) : 0);

// ========== UNDO AND RESTORE ==========

export const isDryRunOn = () => getRecord('is_dry_run') === 'true';

const DRY_RUN_HOLDS = 'Dry Run is on, so nothing was changed. To put this song back, turn off Dry Run Mode in Settings and try again.';
const NOTHING_CHANGED = 'Back in your review queue. Nothing changed at Spotify.';

// Did the action change the platform? The mode on its row says. A row saved before the mode was kept counts as
// real only when a removal waits for its track, or the recovery box holds the track now; a read that fails says neither.
async function wasReal(row, context) {
  if (typeof row.made_in_dry_run === 'boolean') return !row.made_in_dry_run;
  if (waitingRemoval(row.spotify_id)) return true;
  try {
    return (await readBoxSongs(context)).some((song) => song.spotify_id === row.spotify_id);
  } catch (error) {
    if (error.signIn) throw error;
    throw new Error('Your "Recently deleted" playlist could not be read, so nothing was changed. Please try again.', { cause: error });
  }
}

// The one rule of Undo and Restore: the platform is written only for a real action, and only while Dry Run is off.
// held: nothing may change now, here or there. restores: put the track back at the platform. notice: what to tell the user.
// takesBack: take the track out of the lists it was added to at the platform.
export async function reversalOf(row, context) {
  if (!row || row.action === 'kept') return { held: false, restores: false, notice: null };
  if (!(await wasReal(row, context))) return { held: false, restores: false, notice: NOTHING_CHANGED };
  if (isDryRunOn()) return { held: true, restores: false, notice: DRY_RUN_HOLDS };
  return { held: false, restores: row.action === 'removed', takesBack: row.added_to?.length > 0, notice: null };
}

// Undo of an add, at the platform: the song leaves each of these lists that holds it now, so a repeat sends only what is left.
export async function takeBackAdds(song, lists, api) {
  for (const { id, name } of lists) {
    try {
      if ((await api.getPlaylistTracks(id)).includes(song.spotify_id)) await api.removeTrackFromPlaylist(id, song.spotify_uri);
    } catch (error) {
      if (error.signIn || error.dryRun) throw error;
      throw new Error(`Spotify did not take this song out of "${name}", so the undo is not finished. Please try again.`, { cause: error });
    }
  }
}

export const songStorage = {
  // Get all song data
  getData: () => {
    return getRecord(STORAGE_KEY) || NO_SONGS;
  },

  // Save all song data
  saveData: (data) => {
    try {
      setRecord(STORAGE_KEY, data);
    } catch (error) {
      console.error('Failed to save song data:', error);
    }
  },

  // ========== SESSION MANAGEMENT ==========
  // CRITICAL: session_start_time is ONLY set once per session
  // accumulated_time_ms stores all previous time
  // Total time = accumulated_time_ms + (now - session_start_time)

  getSession: () => {
    return getRecord(SESSION_KEY) || {
      session_start_time: null,
      accumulated_time_ms: 0
    };
  },

  // Start a new session (only called on app load)
  startSession: () => {
    if (!songStorage.getSession().session_start_time) songStorage.checkpointSession();
  },

  // Checkpoint: Save current total time and reset session start
  // This allows continuous counting while persisting progress
  checkpointSession: () => {
    // Counted from what the database holds then: a save that waited behind a load goes on from the file's time.
    changeRecords({ [SESSION_KEY]: (session) => ({ session_start_time: Date.now(), accumulated_time_ms: timeOf(session) }) });
  },

  // Calculate current total time (without saving)
  getTotalTimeMs: () => timeOf(songStorage.getSession()),

  // Clear session (start fresh)
  clearSession: () => {
    setRecord(SESSION_KEY, {
      session_start_time: Date.now(),
      accumulated_time_ms: 0
    });
  },

  // ========== HISTORY MANAGEMENT ==========

  // Get history data
  getHistory: () => {
    return getRecord(HISTORY_KEY) || [];
  },

  // Save history
  saveHistory: (history) => {
    try {
      setRecord(HISTORY_KEY, history);
    } catch (error) {
      console.error('Failed to save history:', error);
    }
  },

  // A decision: its row enters the history as its song leaves the queue. madeInDryRun: the mode when the action began, not when it is saved.
  // addedTo, removedFrom: every list the action added the song to or took it out of, as { id, name }. Gives the row once it is saved, or on the refusal.
  moveToHistory: async (song, action, { madeInDryRun, addedTo = [], removedFrom = [], decisionDurationMs = null }) => {
    const now = new Date().toISOString();
    const row = {
      ...song,
      action,
      made_in_dry_run: madeInDryRun,
      added_to: addedTo,
      removed_from: removedFrom,
      playlistName: addedTo.map(({ name }) => name).join(', ') || null,
      timestamp: now,
      reviewTime: Date.now(),
      decision_duration_ms: decisionDurationMs && decisionDurationMs > 0 ? Math.round(decisionDurationMs) : null
    };
    await moveSong({ rows: (rows) => [row, ...rows], songs: (songs) => without(songs, song.spotify_id) })
      .catch((error) => { throw Object.assign(error, { row }); });
    return row;
  },

  // Undo and Restore: the song is back in the queue, out of the history and out of the lists it was added to,
  // in one save. Ends once that is saved. A refused save throws, all as before.
  putBackInQueue: async ({ removed_from, ...song }, addedTo = []) => { // the one field of a row its caller may leave on
    const letGo = (list) => ({ ...list, trackIds: list.trackIds.filter((id) => id !== song.spotify_id) });
    await moveSong({
      rows: (rows) => without(rows, song.spotify_id),
      songs: (songs) => [{ ...song, status: 'pending' }, ...without(songs, song.spotify_id)],
      lists: addedTo.length > 0 && ((lists) => lists.map((list) => addedTo.some(({ id }) => id === list.id) ? letGo(list) : list))
    });
  },

  // Remove from history
  removeFromHistory: (spotifyId) => {
    return changeList(HISTORY_KEY, (rows) => without(rows, spotifyId));
  },

  // Clear history
  clearHistory: () => {
    removeRecord(HISTORY_KEY);
  },

  // ========== RECOVERY BOX ==========
  // Kept through Reset. A change ends once it is saved, and fails when it is refused: a removal never runs without its record.

  getRemovals: () => getRecord(REMOVALS_KEY) || [],
  changeRemovals: (change) => changeList(REMOVALS_KEY, change),
  getBoxId: () => getRecord(BOX_ID_KEY),
  setBoxId: (id) => setRecord(BOX_ID_KEY, id),

  // ========== SONG MANAGEMENT ==========

  // Reset: the queue, the history and the time spent start again, all or none.
  reset: () => changeRecords({
    [STORAGE_KEY]: (data) => ({ ...NO_SONGS, totalSpotifyLikes: data?.totalSpotifyLikes ?? 0 }),
    [HISTORY_KEY]: () => null,
    [SESSION_KEY]: () => ({ session_start_time: Date.now(), accumulated_time_ms: 0 })
  }),

  // Add new songs (from Spotify fetch): those with no decision that do not wait already. Gives how many entered, or null for a fetch that was dropped.
  addSongs: async (newSongs, { from, ...read }) => { // from: where this fetch began, read: where the next one starts, and the total
    const decidedIds = new Set(songStorage.getHistory().map((row) => row.spotify_id).filter(Boolean)); // a row with no id decides no other song
    const entered = new WeakMap(); // by the list a run of the change made: only the run that was saved counts
    const [saved] = await changeData(({ songs, nextOffset }) => {
      if (nextOffset !== from) return {}; // the queue was replaced or read on meanwhile: the next fetch starts from where it stands
      const existingIds = new Set(songs.map((s) => s.spotify_id));
      const added = newSongs.filter((s) => !existingIds.has(s.spotify_id) && !decidedIds.has(s.spotify_id));
      const list = [...songs, ...added];
      entered.set(list, added.length);
      return { ...read, songs: list };
    });
    return entered.get(saved.songs) ?? null;
  },

  // The next fetch starts from the top of the library
  readFromTop: () => changeData(() => ({ nextOffset: 0 })),

  // Mark sync time
  markSynced: () => {
    const now = new Date().toISOString();
    changeData(() => ({ lastSync: now }));
  },

  // Clear all song data
  clear: () => {
    removeRecord(STORAGE_KEY);
  },

  // ========== PLAYLISTS CACHE ==========

  getPlaylists: () => {
    return getRecord(PLAYLISTS_KEY) || [];
  },

  // Save the lists read from the platform, unless another tab saved its own while they were read.
  savePlaylists: (playlists) => {
    changeList(PLAYLISTS_KEY, (lists) => lists.length > 0 ? lists : playlists);
  },

  // Check if track is in a specific playlist (by ID)
  isTrackInPlaylist: (playlistId, trackId) => {
    const playlists = songStorage.getPlaylists();
    const playlist = playlists.find((p) => p.id === playlistId);
    return playlist ? playlist.trackIds.includes(trackId) : false;
  },

  // Get all playlist names that contain this track
  getPlaylistsForTrack: (trackId) => {
    const playlists = songStorage.getPlaylists();
    return playlists.
    filter((p) => p.trackIds.includes(trackId)).
    map((p) => ({ id: p.id, name: p.name }));
  },

  // Add track to playlist cache
  addTrackToPlaylistCache: (playlistId, trackId) => {
    changeTracks(playlistId, (ids) => ids.includes(trackId) ? ids : [...ids, trackId]);
  },

  // Remove track from playlist cache
  removeTrackFromPlaylistCache: (playlistId, trackId) => {
    changeTracks(playlistId, (ids) => ids.filter((id) => id !== trackId));
  },

  clearPlaylists: () => {
    removeRecord(PLAYLISTS_KEY);
  },

  // Get stats
  getStats: () => {
    const data = songStorage.getData();
    const pending = data.songs.filter((s) => s.status === 'pending').length;
    const reviewedCount = new Set(songStorage.getHistory().map((row) => row.spotify_id ?? row)).size; // different songs; a row with no id is a song of its own

    return {
      pending,
      needsMoreFetch: data.nextOffset < data.totalSpotifyLikes,
      reviewedCount,
      remaining: Math.max(pending, data.totalSpotifyLikes - reviewedCount)
    };
  },

  // ========== BACKUP/RESTORE ==========

  // The backup file of the account, as one JSON. The plays are read first: they wait for a load still being saved, and its records are here once they are read.
  exportBackup: async () => {
    const account = boundAccount();
    const plays = await playsAsJson(); // nothing is waited for from here on, so no later load gets in between
    if (boundAccount() !== account) throw new Error('the account changed while its file was made');
    const parts = Object.fromEntries(Object.entries(PARTS).map(([part, [record]]) => [part, getRecord(record)]));
    const session = { accumulated_time_ms: songStorage.getTotalTimeMs() };
    const head = JSON.stringify({ version: FORM.toFixed(1), accountId: account, exportedAt: new Date().toISOString(), ...parts, session });
    return new Blob([head.slice(0, -1), ',"plays":[', ...plays, ']}'], { type: 'application/json' });
  },

  // Load a backup: the whole file is checked first, then all of it is loaded or none. Ends once it is saved.
  // agrees: asks the user, by 'whose' for a file that names no account, or 'dryRun' for one that would turn Dry Run off.
  importBackup: async (backup, agrees) => {
    const account = boundAccount(); // whoever signs in later, the file is loaded into this account or into none
    try {
      const form = isText(backup?.version) ? Number(backup.version) : NaN;
      if (form > FORM) throw refusal('This file is from a newer Music Maid. Open this page again to get the newest one, then load the file.');
      const isEarlier = form > 0 && form < FORM;
      if (!(isEarlier ? isWholeEarlier(backup) : form === FORM && await isWhole(backup))) throw refusal('This file isn’t a whole Music Maid backup, or your browser couldn’t read it.');
      if (!isEarlier && backup.accountId !== account) throw refusal('This backup is from another Spotify account.');
      const turnsOff = !isEarlier && backup.is_dry_run !== 'true' && (await readSaved('is_dry_run')) === 'true';
      if ((isEarlier || turnsOff) && !(await agrees(isEarlier ? 'whose' : 'dryRun'))) return { success: false };
      if (boundAccount() !== account) throw refusal('The Spotify account changed.');

      const held = { ...backup, session: backup.session && { session_start_time: Date.now(), accumulated_time_ms: backup.session.accumulated_time_ms } };
      const changes = Object.fromEntries(Object.entries(isEarlier ? EARLIER_PARTS : PARTS)
        .filter(([part]) => !isEarlier || !isNone(part, backup[part])) // what an earlier file does not hold stays
        .map(([part, [record]]) => [record, () => held[part]]));
      if (isEarlier) await changeRecords(changes);
      // Dry Run that another tab turned on since the user was asked stays on.
      else await replacePlays(backup.plays, { ...changes, is_dry_run: (now) => now === 'true' && !turnsOff ? now : backup.is_dry_run });
      return { success: true };
    } catch (error) {
      console.error('Backup not loaded:', error);
      return { success: false, error: error.forUser ? error.message : refusal('This backup could not be loaded.').message, isSaid: Boolean(error.said) };
    }
  }
};
