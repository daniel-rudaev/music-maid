// Reads the streaming platform's export, as its JSON files or as the ZIP. The rows decide, never a file's name.

import { filesInZip } from './zip';

const NOT_JSON = 'This isn’t a JSON file or a ZIP, or it’s damaged. Choose the files Spotify sent you, just as they came.';
const NO_HISTORY = 'There is no listening history in this file. Choose the files of your “Extended streaming history”.';
const BASIC = 'This is your basic account data, and it doesn’t say exactly which songs you played. Ask Spotify for “Extended streaming history” and choose that file.';
const NOT_OPENED = 'Your browser couldn’t open this file. Check that it’s still on your device, then choose it again.';

const SONG = /^spotify:track:([0-9A-Za-z]+)$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/; // the one form the export writes
const isTime = (text) => typeof text === 'string' && TIME.test(text) && !Number.isNaN(Date.parse(text))
  && new Date(text).toISOString() === text.replace('Z', '.000Z'); // no 30 February

const isExtended = (row) => ['ts', 'spotify_track_uri', 'spotify_episode_uri', 'audiobook_uri'].some((key) => row?.[key] !== undefined);
const isBasic = (row) => row?.endTime !== undefined && row?.msPlayed !== undefined;
const textOf = (value) => typeof value === 'string' ? value : undefined; // a field that is text counts only when it is text
const isEmpty = (value) => value === undefined || value === null || value === '';

// One row, by the seven fields read of it: { play }, { isNotSong } or { reason }. The export leaves a field that does not apply empty.
function readRow(row) {
  const {
    ts, ms_played: length, spotify_track_uri: song, spotify_episode_uri: episode, audiobook_uri: audiobook,
    master_metadata_track_name: title, master_metadata_album_artist_name: artist
  } = row ?? {};
  if (textOf(episode) || textOf(audiobook)) return { isNotSong: true };
  if (isEmpty(song)) return { reason: 'no song, podcast or audiobook is named' };
  const track = SONG.exec(textOf(song) ?? '')?.[1];
  if (!track) return { reason: 'the link to the song can’t be read' };
  if (isEmpty(ts)) return { reason: 'no time is given' };
  if (!isTime(ts)) return { reason: 'the time can’t be read' };
  // played_at: when the play ended, in UTC. title and artist: to show, never to match a play to a track.
  return { play: { track, played_at: ts, title: textOf(title), artist: textOf(artist), ...(Number.isFinite(length) && { listened_length: length }) } };
}

const notRead = (file, reason) => ({ isRead: false, plays: [], notSongs: 0, parked: [{ file, reason }] });

function readRows(file, text) {
  let rows;
  try { rows = JSON.parse(text); } catch { return notRead(file, NOT_JSON); } // the error is let go: it holds a piece of the text
  if (!Array.isArray(rows)) return notRead(file, NO_HISTORY);
  if (!rows.some(isExtended)) return notRead(file, rows.some(isBasic) ? BASIC : NO_HISTORY);
  const read = rows.map(readRow);
  const parked = [...new Set(read.flatMap(({ reason }) => reason ?? []))].map((reason) =>
    ({ file, reason, rows: read.flatMap((row, i) => row.reason === reason ? i + 1 : []) }));
  return { isRead: true, file, plays: read.flatMap(({ play }) => play ?? []), notSongs: read.filter(({ isNotSong }) => isNotSong).length, parked };
}

// In a ZIP, what is no JSON by its name or its text is no history (the read-me), nor is the note a Mac adds beside each file.
const isJson = (name, text) => !text.startsWith('\u0000\u0005\u0016\u0007') && (/\.json$/i.test(name) || /^\s*[[{]/.test(text));

async function readZip(file) {
  const read = [];
  for (const { name, unpack } of await filesInZip(file)) {
    const text = await (await unpack()).text();
    if (isJson(name, text)) read.push(readRows(name.split('/').pop(), text));
  }
  const has = (reason) => read.some(({ parked }) => parked.some((entry) => entry.reason === reason));
  if (read.some(({ isRead }) => isRead)) return read;
  if (has(BASIC)) return [notRead(file.name, BASIC)]; // one line for the archive, whatever else it holds
  return has(NOT_JSON) ? read : [notRead(file.name, NO_HISTORY)];
}

async function readPicked(file) {
  try {
    if (await file.slice(0, 2).text() === 'PK') return await readZip(file);
    return [readRows(file.name, await file.text())];
  } catch (error) {
    return [notRead(file.name, error.forUser ? error.message : NOT_OPENED)];
  }
}

// What the picked files hold, read one after the other. parked: each entry that could not be read, { file, reason, rows };
// rows: their numbers in the file, or none when it is the whole file.
export async function readPlatformExport(picked) {
  const read = [];
  for (const file of picked) read.push(...await readPicked(file));
  const plays = read.flatMap((one) => one.plays);
  const times = plays.map(({ played_at: time }) => time).sort(); // one form, so the order of the texts is that of the times
  return {
    format: 'Spotify extended streaming history',
    files: read.filter(({ isRead }) => isRead).length,
    names: read.filter(({ isRead }) => isRead).map(({ file }) => file), // of the files read
    filesNotRead: read.filter(({ isRead }) => !isRead).length,
    plays,
    first: times[0],
    last: times.at(-1),
    notSongs: read.reduce((sum, { notSongs }) => sum + notSongs, 0),
    parked: read.flatMap(({ parked }) => parked)
  };
}
