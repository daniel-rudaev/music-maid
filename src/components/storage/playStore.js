// The plays of the bound account, and what is known of their loads. A play is one track, from one source, that ended at one
// second: the first one held stays as it is, and every other one is counted.

import { answer, boundAccount, changeRecords, getRecord, readPlays } from './recordStore';

const SOURCE = 'spotify'; // the streaming platform's own export, the one source the app can read yet
const TOGETHER = 1_000; // the keys read in one go, and the most plays that come to the page as one group, so that it answers in between
const A_PIECE = 50; // ms: so long may one piece of work on the plays hold the page, on a slow machine as on a fast one

export const getLoads = () => getRecord('history_loads') ?? []; // the newest first
export const getNewestPlay = () => getRecord('history_newest_play_at');

// Leaves of a pick each play once, takes out those held, and with isWriting writes the rest. Gives how many are left.
// It reads the keys of the plays held, never a play itself.
const addNew = (picked, isWriting) => async (store, account) => {
  const left = new Map();
  for (const play of picked) if (!left.has(nameOf(play.track, play.played_at))) left.set(nameOf(play.track, play.played_at), play);
  const end = [account, SOURCE, []]; // comes after every play of the source
  for (let from = [account, SOURCE], keys; !keys || keys.length === TOGETHER; from = keys.at(-1)) {
    keys = await answer(store.getAllKeys(IDBKeyRange.bound(from, end, true), TOGETHER));
    for (const [, , track, endedAt] of keys) left.delete(nameOf(track, endedAt));
  }
  const plays = [...left.values()];
  if (isWriting) await write(store, account, plays);
  return plays.length;
};
// It waits for the last write of each piece alone, which keeps the save open: one refused ends the whole save.
const write = async (store, account, plays) => {
  let last;
  const isTaken = () => new Promise((goOn) => { last.onsuccess = goOn; });
  await inPieces(plays, (play) => { last = store.add(rowOf(account, play)); }, isTaken);
  if (last) await isTaken();
};
const nameOf = (track, endedAt) => `${track} ${endedAt}`;

export const isText = (value) => typeof value === 'string';
const isMoment = (value) => isText(value) && new Date(value).toJSON() === value;
const isTime = (value) => isText(value) && value.length === 20 && isMoment(value.replace('Z', '.000Z'));
const orNone = (isRight) => (value) => value === undefined || isRight(value);
// What is stored of a play beside its account and its source, and nothing else: each field, and what it may hold. What the export did not give is left out.
const FIELDS = {
  track: (value) => isText(value) && /^[0-9A-Za-z]+$/.test(value), played_at: isTime,
  title: orNone(isText), artist: orNone(isText), listened_length: orNone(Number.isFinite)
};
const rowOf = (account, play) => Object.fromEntries(
  [['account', account], ['source', SOURCE], ...Object.keys(FIELDS).map((name) => [name, play[name]])].filter(([, value]) => value !== undefined));

// How many plays of a pick a load would not add: held already, or in the pick before. null when the database cannot say.
export const countHeld = (plays) => readPlays(addNew(plays, false)).then((added) => plays.length - added, (error) => {
  console.error('playStore: failed to look up the plays:', error);
  return null;
});

// Loads a pick that holds a play: its new plays, the two dates and the record of the load, all or none. Gives that record.
// A refusal is said by the record store, and fails here too.
export async function loadPlays({ names, plays, last, notSongs, parked }) {
  const loadedAt = new Date().toISOString();
  const [, , [load, ...earlier]] = await changeRecords({
    history_loaded_at: () => loadedAt,
    history_newest_play_at: (newest) => newest > last ? newest : last, // of a load of older plays, the one held stays
    history_loads: (loads, added) => [{
      loaded_at: loadedAt, files: names, rows_in: added, rows_already_held: plays.length - added,
      rows_not_read: parked.reduce((sum, { rows }) => sum + (rows?.length ?? 0), 0),
      rows_not_songs: notSongs, parked
    }, ...(loads ?? [])]
  }, addNew(plays, true));
  if (earlier.length === 0) askStorage('persist'); // the load does not wait: isStorageKept gives the answer
  return load;
}

// ========== IN A BACKUP FILE ==========

// The records a load leaves, each with what it may hold.
const COUNTS = ['rows_in', 'rows_already_held', 'rows_not_read', 'rows_not_songs'];
const isParked = (entry) => isText(entry?.file) && isText(entry.reason) && orNone((rows) => Array.isArray(rows) && rows.every(Number.isFinite))(entry.rows);
export const LOAD_RECORDS = {
  history_loaded_at: isMoment,
  history_newest_play_at: isTime,
  history_loads: (loads) => Array.isArray(loads) && loads.every((load) => isMoment(load?.loaded_at) && Array.isArray(load.files) && load.files.every(isText) &&
    COUNTS.every((name) => Number.isFinite(load[name])) && Array.isArray(load.parked) && load.parked.every(isParked))
};
const isPlay = (play) => play?.source === SOURCE && Object.entries(FIELDS).every(([name, isRight]) => isRight(play[name]));
// Names, in the browser's own timings, the part of the work on a backup file that runs: one mark where it begins, and one where
// it ends, set by what this gives back. The proof reads them to say what held the page.
export const beginPart = (part) => {
  performance.mark(part, { detail: 'begins' });
  return () => performance.mark(part, { detail: 'ends' });
};
export const asPart = async (part, work) => {
  const end = beginPart(part);
  try { return await work(); } finally { end(); }
};

// Lets the page answer. By a message and not by a timer, which a browser slows while the page is not in front.
const pause = () => new Promise((goOn) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    goOn();
  };
  port2.postMessage(null);
});
// Does the work on each of the plays. When a piece of it has used its time and another play follows, it rests, and the page answers.
const inPieces = async (plays, work, rest = pause) => {
  let began = performance.now();
  for (const [at, play] of plays.entries()) {
    work(play);
    if (at < plays.length - 1 && performance.now() - began >= A_PIECE) {
      await rest();
      began = performance.now();
    }
  }
};
// Plays that come to the page as a group, from the reader of a file, cannot be stopped at a time. So the first
// group is one play, and the next holds twice as many while one, from the asking to the end of its work, is within its time, else half.
export const nextGroup = (together, began) =>
  performance.now() - began < A_PIECE ? Math.min(together * 2, TOGETHER) : Math.max(Math.floor(together / 2), 1);
// Is this a list of plays, each of them once?
export const arePlays = async (plays) => {
  if (!Array.isArray(plays)) return false;
  const names = new Set();
  let areRight = true;
  await inPieces(plays, (play) => {
    areRight &&= isPlay(play);
    if (areRight) names.add(nameOf(play.track, play.played_at));
  });
  return areRight && names.size === plays.length;
};

// The plays held, as the items of a JSON list. Each group is handed to the browser as a Blob, so the script never holds them all.
export const playsAsJson = async () => {
  const groups = [];
  await asPart('the making of the file', () => readPlays(async (store, account) => {
    for (let from = [account]; from;) {
      const plays = await answer(store.getAll(IDBKeyRange.bound(from, [account, []], true), TOGETHER));
      const items = plays.map((play) => JSON.stringify({ ...play, account: undefined })).join(',');
      if (items) groups.push(new Blob([groups.length > 0 ? ',' : '', items]));
      const last = plays[TOGETHER - 1];
      from = last && [account, last.source, last.track, last.played_at];
    }
  }));
  return groups;
};

// Puts the plays of a file in place of those held, in one save with the changes to the records. The newest play is read from them.
export async function replacePlays(plays, changes) {
  const owner = boundAccount();
  let newest = '';
  await asPart('the search for the newest play', () => inPieces(plays, ({ played_at }) => { if (played_at > newest) newest = played_at; }));
  if (boundAccount() !== owner) throw new Error('the account changed while its file was loaded');
  await changeRecords({ ...changes, history_newest_play_at: () => newest || null }, async (store, account) => {
    store.delete(IDBKeyRange.bound([account], [account, []]));
    await asPart('the write', () => write(store, account, plays));
  });
  if (newest) askStorage('persist');
}

const askStorage = async (question) => {
  try { return await navigator.storage?.[question]?.(); } catch { return undefined; }
};
// Did the browser agree to keep what the app stores? undefined when it does not say.
export const isStorageKept = () => askStorage('persisted');
