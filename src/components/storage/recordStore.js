// Pure account-scoped record store — no React, no import-time browser access.
// Every record lives in the browser's own database under [account, name]; nothing is read or
// written without an account bound first (bindAccount), and nothing here reads across
// accounts. Sign-in tokens, auth state, code verifier and the device theme are
// NOT records — they stay on their own global keys, untouched by this module.
// A save that is refused and a record that cannot be read are said on the screen from here, for every caller.

import { toast } from 'sonner';

// The first version's records that are text. It wrote each as it is; a later version wrote it in quotes.
const TEXTS = [
  'is_dry_run', 'remove_from_playlists', 'spotify_default_star_playlist',
  'review_sort_order', 'cleander_onboarded', 'notified_playlist_removal'
];
export const LEGACY_KEYS = [
  'spotify_songs_v2',
  'spotify_history_v2',
  'spotify_session_v3',
  'spotify_playlists_cache',
  'cleander_milestones_shown',
  ...TEXTS
];

const DATABASE = 'music-maid';
const COPIED = 'earlier_records_copied'; // the record that says an account's earlier records are in the database

const KINDS = {
  spotify_songs_v2: 'review queue', spotify_history_v2: 'review history', spotify_session_v3: 'time spent',
  spotify_playlists_cache: 'saved playlists', removals: 'removed songs',
  history_loaded_at: 'listening history', history_newest_play_at: 'listening history', history_loads: 'listening history'
};
const LINES = {
  refused: () => 'This browser refused to save. What it keeps is as it was, and anything already changed at Spotify stays. Please try again.',
  unread: (names) => `Your ${[...new Set(names.map((name) => KINDS[name] ?? 'settings'))].join(', ')} could not be read. What is kept stays as it is.`,
  damaged: (names) => LINES.unread(names) // in the browser's earlier store: no read or save of the database mends it
};
const inTrouble = { refused: new Set(), unread: new Set(), damaged: new Set() };
const lineOf = {}; // by kind, the line showing now: the notice library's own id for it, new for each showing

// One line on the screen for each kind of trouble, however many records are in it. It leaves once none is.
// Gives the id of the line. A line that is leaving takes along what is said under its id, so its id is let go first.
export function note(kind, names, failed) {
  const held = inTrouble[kind];
  const ended = failed ? [] : names.filter((name) => held.delete(name));
  if (failed) {
    names.forEach((name) => held.add(name));
    const onDismiss = ({ id }) => id === lineOf[kind] && delete lineOf[kind]; // closed by the user
    lineOf[kind] = toast.error(LINES[kind]([...held]), { id: lineOf[kind], duration: Infinity, closeButton: true, onDismiss });
  } else if (held.size === 0 && lineOf[kind]) {
    // It leaves by the library's own mark, since a line taken away before it is drawn outlives a dismissal. The browser proof guards the mark.
    toast.error(LINES[kind](ended), { id: lineOf[kind], delete: true });
    delete lineOf[kind];
  }
  return lineOf[kind];
}
// For a caller that goes on only once a save ended. A refusal is said already.
export const isSaved = (save) => save.then(() => true, () => false);

// The account bound to this tab, else null: { id, database, stored, waiting }.
// stored: its records by name, as the database last gave them. waiting: the changes not saved yet, oldest first.
let bound = null;
let otherTabs = null;

export const answer = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const openDatabase = () => {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('records');
    opening.result.createObjectStore('plays', { keyPath: ['account', 'source', 'track', 'played_at'] });
  };
  return answer(opening);
};

// Runs the work on the records, or on the stores named, in one transaction. Ends once the database holds all of it, or fails with none of it held.
const inRecords = (database, mode, work, stores = ['records']) => new Promise((resolve, reject) => {
  const transaction = database.transaction(stores, mode, { durability: 'strict' });
  let result, failure;
  transaction.oncomplete = () => resolve(result);
  transaction.onabort = () => reject(failure ?? transaction.error);
  work(...stores.map((store) => transaction.objectStore(store))).then((value) => { result = value; }, (error) => {
    failure = error;
    // A write refused in its answer: the database ends the transaction itself, and says why, before the asks that wait behind it fail.
    if (!transaction.error) transaction.abort();
  });
});

// The records the browser's earlier store holds for an account, as [name, value]. One that cannot be read stays there.
function earlierRecords(id) {
  const prefix = `mm:${id}:`;
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) => key.startsWith(prefix));
  return keys.flatMap((key) => {
    const name = key.slice(prefix.length);
    try {
      const held = localStorage.getItem(key);
      const isPlain = TEXTS.includes(name) && !held?.startsWith('"'); // a text as the first version wrote it
      return [[name, isPlain ? held : JSON.parse(held)]];
    } catch (error) {
      console.error(`recordStore: failed to parse "${key}":`, error);
      note('damaged', [name], true);
      return [];
    }
  });
}

// All records of an account. The first time, its earlier records are copied in, in the same transaction.
const loadRecords = (id) => async (records) => {
  if (!(await answer(records.get([id, COPIED])))) {
    earlierRecords(id).forEach(([name, value]) => records.put(value, [id, name]));
    records.put(true, [id, COPIED]);
  }
  const all = IDBKeyRange.bound([id], [id, []]);
  const [keys, values] = await Promise.all([answer(records.getAllKeys(all)), answer(records.getAll(all))]);
  return new Map(keys.map(([, name], i) => [name, values[i]]));
};

// Another tab saved these records: read them again.
async function readAgain({ data: { account, names } }) {
  const own = bound;
  if (own?.id !== account || !own.database) return;
  const values = await inRecords(own.database, 'readonly', (records) =>
    Promise.all(names.map((name) => answer(records.get([account, name])))));
  names.forEach((name, i) => own.stored.set(name, values[i]));
  note('unread', names, false);
}

// Bind the store to an account id, at sign-in, and load its records. True once they can be read; false when
// the account was let go meanwhile. Throws when the database cannot be opened or read.
export async function bindAccount(id) {
  unbindAccount();
  const own = { id, database: null, stored: new Map(), waiting: [] };
  bound = own;
  if (!otherTabs) {
    otherTabs = new BroadcastChannel(DATABASE);
    otherTabs.onmessage = (told) => readAgain(told).catch((error) => {
      console.error('recordStore: failed to read again:', error);
      if (bound?.id === told.data.account) note('unread', told.data.names, true);
    });
  }
  try {
    own.database = await openDatabase();
    own.stored = await inRecords(own.database, 'readwrite', loadRecords(id));
  } catch (error) {
    if (bound === own) unbindAccount();
    throw new Error('recordStore: the records cannot be opened', { cause: error });
  }
  if (bound !== own) own.database.close();
  return bound === own;
}

// Unbind the store — no account, no reads/writes until bound again. A save already begun still ends.
export function unbindAccount() {
  bound?.database?.close();
  bound = null;
  Object.entries(inTrouble).forEach(([kind, names]) => note(kind, [...names], false));
}

// The currently bound account id, or null when unbound.
export function boundAccount() {
  return bound?.id ?? null;
}

// Read a record for the bound account, the changes still being saved included. null when unbound or absent.
export function getRecord(name) {
  if (!bound) return null;
  const now = bound.waiting.reduce((value, changes) => changes[name] ? changes[name](value) : value, bound.stored.get(name) ?? null);
  return structuredClone(now);
}

// Read a record as the database holds it now, whichever tab saved it. Fails when it cannot be read, or no account is bound.
export async function readSaved(name) {
  if (!bound) throw new Error('recordStore: no account bound');
  const { id, database } = bound;
  return inRecords(database, 'readonly', (records) => answer(records.get([id, name])));
}

// Look something up in the plays, a store all accounts share: work gets it and the bound account's id.
export async function readPlays(work) {
  if (!bound) throw new Error('recordStore: no account bound');
  const { id, database } = bound;
  return inRecords(database, 'readonly', (plays) => work(plays, id), ['plays']);
}

// Change records of the bound account together: { name: (value now, or null) => the new value, or null for none }.
// Each change runs on what the database holds, whichever tab saved it, so it must not alter what it is given.
// Read at once by this tab; the promise ends once the database holds all of them, and fails with none changed.
// withPlays: work on the plays, as in readPlays, that is part of the same save. Each change gets its result beside the
// value, and this tab reads the changes only once they are saved, since that result is not known before.
export function changeRecords(changes, withPlays) {
  if (!bound) {
    throw new Error('recordStore: no account bound');
  }
  const own = bound;
  const names = Object.keys(changes);
  const settle = () => withPlays || own.waiting.splice(own.waiting.indexOf(changes), 1);
  if (!withPlays) own.waiting.push(changes);
  const saved = inRecords(own.database, 'readwrite', (records, plays, done = withPlays?.(plays, own.id)) => Promise.all(names.map(async (name) => {
    const [held, result] = await Promise.all([answer(records.get([own.id, name])), done]);
    const value = changes[name](held ?? null, result);
    if (value === null) records.delete([own.id, name]);
    else records.put(value, [own.id, name]);
    return value;
  })), withPlays && ['records', 'plays']).then((values) => {
    settle();
    names.forEach((name, i) => own.stored.set(name, values[i]));
    note('refused', names, false);
    note('unread', names, false); // each was read in this save
    otherTabs.postMessage({ account: own.id, names });
    return values;
  }, (error) => {
    settle();
    console.error(`recordStore: failed to save ${names}:`, error);
    throw Object.assign(new Error(LINES.refused(), { cause: error }), { forUser: true, said: note('refused', names, true) });
  });
  saved.catch(() => {}); // said above, so a caller may let it go
  return saved;
}

// Write a record for the bound account. Throws when no account is bound.
export const setRecord = (name, value) => changeRecords({ [name]: () => value });

// Remove a record for the bound account. Throws when no account is bound.
export const removeRecord = (name) => setRecord(name, null);

// One-time migration of the legacy global-key store into a namespace.
// ownerId proven (the pre-migration stored user) -> mm:<ownerId>:<name>.
// ownerId null/empty -> mm:unclaimed:<name>, kept and never read.
// Idempotent: a present target is never overwritten, and the legacy global
// key is always removed once handled.
export function migrateLegacy(ownerId) {
  const namespace = ownerId ? ownerId : 'unclaimed';

  for (const name of LEGACY_KEYS) {
    const legacyValue = localStorage.getItem(name);
    if (legacyValue === null) continue;

    const targetKey = `mm:${namespace}:${name}`;
    if (localStorage.getItem(targetKey) === null) {
      localStorage.setItem(targetKey, legacyValue);
    }
    localStorage.removeItem(name);
  }
}
