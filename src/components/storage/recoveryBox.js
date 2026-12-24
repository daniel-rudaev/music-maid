// The recovery box: a playlist at the platform where every removed track
// waits, and the way back from it. A removal writes its record first, then the
// box, then strips; a restore gives back exactly what the record names.
// context: api (the platform calls), userId, warnAt, say (shows a notice).

import { songStorage } from './songStorage';
import { getRecord, setRecord } from './recordStore';

export const BOX_NAME = 'Recently deleted';
export const BOX_GRANT = 'playlist-read-private';
export const LIKE_DATE_NOTICE =
'Removed songs wait in your "Recently deleted" playlist and can be put back. The date you first liked a song cannot: putting it back gives it a new one.';
export const ALREADY_BACK_NOTICE = 'This song is already back, so there was nothing to change at Spotify.';
const NOTICE_KEY = 'notified_like_date';

// The one check of the warning's setting. The build calls it, and so does every removal.
export function readWarnAt(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text) || Number(text) === 0) {
    throw new Error('VITE_RECOVERY_BOX_WARN_AT must be set to a whole number above 0');
  }
  return Number(text);
}

// An error whose message is written for the user. signIn: a new sign-in is needed.
// partial: the removal had begun, so there is something to put back.
const stop = (message, why = {}) => Object.assign(new Error(message), { forUser: true, ...why });

// What a notice shows for an error: its message, and the way to sign in when that is what is missing.
// A refused save is told already, under the same id, so it stays one line.
export const noticeFor = (error, login) =>
[error.message, { id: error.said, ...(error.signIn && { duration: 10000, action: { label: 'Sign in', onClick: login } }) }];

// One at a time, so two quick swipes never make two boxes.
let last = Promise.resolve();
const inTurn = (work) => (...args) => {
  const run = last.then(() => work(...args));
  last = run.catch(() => {});
  return run;
};

// ========== THE REMOVAL RECORDS ==========

export const waitingRemovals = () => songStorage.getRemovals().filter((r) => !r.restored_at);
export const waitingRemoval = (trackId) => waitingRemovals().find((r) => r.track.spotify_id === trackId);

const keep = (removal) =>
songStorage.changeRemovals((rows) => [removal, ...rows.filter((r) => r.id !== removal.id)]);

// ========== THE BOX ==========

// The box by the id held, else by its name among the user's own playlists, else null.
async function findBox({ api, userId }) {
  if (!api.hasGrant(BOX_GRANT)) {
    throw stop('Please sign in once more: the recovery box needs to read your private playlists. Nothing was changed.', { signIn: true });
  }
  const own = (await api.getUserPlaylists()).filter((p) => p?.owner?.id === userId);
  const heldId = songStorage.getBoxId();
  const box = own.find((p) => p.id === heldId) ?? own.find((p) => p.name === BOX_NAME);
  if (!box) return null;
  if (box.id !== heldId) await songStorage.setBoxId(box.id);
  return box;
}

// The platform lists a playlist's size under `items`, or under that field's older name, `tracks`. No size is never read as 0.
function sizeOf(playlist) {
  const size = playlist.items?.total ?? playlist.tracks?.total;
  if (!Number.isInteger(size)) throw new Error('The platform gave no size for the recovery box');
  return size;
}

// createPlaylist asks for a private one. What the platform then reports is no proof either way, so it is not read.
async function findOrMakeBox(context) {
  try {
    const found = await findBox(context);
    if (found) return { id: found.id, size: sizeOf(found) };
    const made = await context.api.createPlaylist(BOX_NAME);
    await songStorage.setBoxId(made.id);
    return { id: made.id, size: 0 };
  } catch (error) {
    if (error.signIn || error.dryRun) throw error;
    console.error('Recovery box not ready:', error);
    throw stop('The recovery box could not be found or made. Nothing was removed.');
  }
}

export const isBox = (playlist) => playlist.id === songStorage.getBoxId() || playlist.name === BOX_NAME;

// The box's real size when it has reached the setting, else null.
export const boxWarning = inTurn(async (context) => {
  const warnAt = readWarnAt(context.warnAt);
  const box = await findBox(context);
  const size = box ? sizeOf(box) : 0;
  return size >= warnAt ? size : null;
});

// Every track that can be put back: the records waiting here, then what only the box holds.
export function recoverableRows(boxSongs = []) {
  const here = waitingRemovals().map((r) => ({ ...r.track, timestamp: r.written_at }));
  const known = new Set(here.map((row) => row.spotify_id));
  const elsewhere = boxSongs.filter((song) => !known.has(song.spotify_id));
  return [...here, ...elsewhere].map((row) => ({ ...row, action: 'removed', fromBox: true }));
}

export const readBoxSongs = inTurn(async (context) => {
  const box = await findBox(context);
  return box ? context.api.getPlaylistSongs(box.id) : [];
});

// ========== REMOVE AND RESTORE ==========

// Which of these playlists hold the track at the platform now. One that no longer does leaves the app's list.
async function confirmedPlaces(api, trackId, listed) {
  const holds = await Promise.all(listed.map(async (p) => (await api.getPlaylistTracks(p.id)).includes(trackId)));
  listed.forEach((p, i) => holds[i] || songStorage.removeTrackFromPlaylistCache(p.id, trackId));
  return listed.filter((_, i) => holds[i]);
}

// fromPlaylists: a new removal strips the user's playlists too. An unfinished one is finished by its record,
// whatever the switch says. Returns what boxWarning would.
// only: a playlist edit. Just these playlists are stripped, those that hold the track, and the like stays;
// stripped is called with each one once it is. What an unfinished removal still waits to strip stays waiting.
export const removeTrack = inTurn(async (song, context) => {
  const { api, say, fromPlaylists, only, stripped = () => {} } = context;
  const { spotify_id: trackId, spotify_uri, title, artist, cover_url } = song;
  const warnAt = readWarnAt(context.warnAt);
  const box = await findOrMakeBox(context);

  if (!only && getRecord(NOTICE_KEY) !== 'true') {
    say(LIKE_DATE_NOTICE);
    setRecord(NOTICE_KEY, 'true');
  }

  // A track removed again before its restore keeps its one record: when a removal is done, no playlist the
  // record names holds the track. Unfinished (no written time), its playlists stay as named. Finished, a new
  // removal adds what it strips, and a playlist that holds the track again and is not stripped leaves the record.
  const earlier = waitingRemoval(trackId);
  const unfinished = Boolean(earlier) && !earlier.written_at;
  const { liked, playlists: named } = earlier?.membership_snapshot ?? { liked: false, playlists: [] };
  const strips = unfinished || fromPlaylists;
  const listed = only ?? (!unfinished && fromPlaylists ? songStorage.getPlaylistsForTrack(trackId) : []);
  const others = listed.filter((p) => p.id !== box.id && !named.some((n) => n.id === p.id));

  let places, removal, waiting, size = box.size;
  try {
    const holding = await confirmedPlaces(api, trackId, [...named, ...others]);
    places = only ? holding.filter((p) => only.some(({ id }) => id === p.id)) : strips ? holding : [];
    if (only && !unfinished && places.length === 0) return size >= warnAt ? size : null; // nothing to remove
    waiting = only && unfinished ? holding.filter((p) => !places.includes(p)) : [];
    removal = {
      id: earlier?.id ?? crypto.randomUUID(),
      track: { spotify_id: trackId, spotify_uri, title, artist, cover_url },
      membership_snapshot: {
        liked: liked || !only && (await api.isTrackLiked(trackId)),
        playlists: [...named.filter((p) => !holding.includes(p)), ...waiting, ...places]
      },
      written_at: null
    };
    await keep(removal);
    const inBox = (await api.getPlaylistTracks(box.id)).includes(trackId);
    if (!inBox) {
      await api.addTrackToPlaylist(box.id, spotify_uri);
      size += 1;
    }
  } catch (error) {
    if (error.dryRun) throw Object.assign(error, { partial: true }); // the record stays, unfinished
    console.error('Recovery box not written:', error);
    songStorage.changeRemovals((rows) => rows.flatMap((r) => r.id !== removal?.id ? [r] : earlier ? [earlier] : []));
    throw stop('The song could not be moved to the recovery box. Nothing was removed.');
  }

  try {
    if (!only) await api.removeLikedTrack(trackId);
    for (const place of places) {
      await api.removeTrackFromPlaylist(place.id, spotify_uri);
      songStorage.removeTrackFromPlaylistCache(place.id, trackId);
      stripped(place);
    }
    if (waiting.length === 0) await keep({ ...removal, written_at: new Date().toISOString() });
  } catch (error) {
    if (error.dryRun) throw Object.assign(error, { partial: true });
    console.error('Removal stopped part-way:', error);
    throw stop(`The ${only ? 'edit' : 'removal'} stopped part-way. The song is in the recovery box: ${only ? 'make the edit' : 'remove it'} again to finish, or undo to put it back.`, { partial: true });
  }
  return size >= warnAt ? size : null;
});

// Puts back what the track's record names and is still missing; with no record, the like alone, and only
// for a track the box holds now. Returns false when the track is already back: nothing was written.
export const restoreTrack = inTurn(async (song, context) => {
  const { api } = context;
  const trackId = song.spotify_id;
  try {
    const box = await findBox(context);
    const inBox = box && (await api.getPlaylistTracks(box.id)).includes(trackId);
    const removal = waitingRemoval(trackId);
    if (!removal && !inBox) return false;
    const { liked, playlists } = removal?.membership_snapshot ?? { liked: true, playlists: [] };

    // A track still liked is left alone: liking it again would overwrite its like date.
    if (liked && !(await api.isTrackLiked(trackId))) await api.addLikedTrack(trackId);
    for (const place of playlists) {
      const there = (await api.getPlaylistTracks(place.id)).includes(trackId);
      if (!there) await api.addTrackToPlaylist(place.id, song.spotify_uri);
      songStorage.addTrackToPlaylistCache(place.id, trackId);
    }
    if (inBox) await api.removeTrackFromPlaylist(box.id, song.spotify_uri);
    if (removal) await keep({ ...removal, restored_at: new Date().toISOString() });
    return true;
  } catch (error) {
    if (error.signIn || error.dryRun) throw error;
    console.error('Restore stopped:', error);
    throw stop('The restore did not finish. What is left to put back is kept: please try again.');
  }
});
