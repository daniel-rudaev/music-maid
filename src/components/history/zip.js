// Opens a ZIP in the browser: from the directory at its end, never from the headers in front of its files.

// The most that all files of one ZIP may hold together once unpacked, in bytes.
const LARGEST_UNPACKED = 500 * 1024 * 1024;

const AGAIN = 'Download it again, then choose the new one.';
const BY_HAND = 'Unpack it on your device, then choose the JSON files inside.';
const DAMAGED = `This ZIP is damaged or cut off. ${AGAIN}`;
const UNTRUE = `What is in this ZIP doesn’t match its own list, so it may be damaged. ${AGAIN}`;
const LOCKED = `This ZIP is locked with a password. ${BY_HAND}`;
const ZIP64 = `This ZIP is of a kind Music Maid can’t open (ZIP64). ${BY_HAND}`;
const UNKNOWN = `This ZIP is packed in a way Music Maid can’t open. ${BY_HAND}`;
const TOO_LARGE = `This ZIP holds more than Music Maid can open at once. ${BY_HAND}`;
const OLD_BROWSER = `This browser can’t open a ZIP. ${BY_HAND}`;

const refuse = (line) => { throw Object.assign(new Error(line), { forUser: true }); };

const END = { mark: 0x06054b50, size: 22 };
const ZIP64_LOCATOR = { mark: 0x07064b50, size: 20 };
const ENTRY = { mark: 0x02014b50, size: 46 };
const HEADER = { mark: 0x04034b50, size: 30 };
const LONGEST_NOTE = 0xffff; // a ZIP may end with a note
const [SHORT, LONG] = [0xffff, 0xffffffff]; // where the true value is kept for ZIP64 alone
const [STORED, PACKED] = [0, 8];
const ENCRYPTED = 0x2041; // the three flags of encryption
const STEP = 64 * 1024; // unpacked piece by piece, so that a lying ZIP is stopped early

const part = async (file, from, size) => {
  if (from + size > file.size) refuse(DAMAGED);
  const view = new DataView(await file.slice(from, from + size).arrayBuffer());
  return { short: (at) => view.getUint16(at, true), long: (at) => view.getUint32(at, true), text: (at, length) => new TextDecoder().decode(new Uint8Array(view.buffer, at, length)) };
};

// The files in a ZIP, folders left out: { name, unpack }. unpack gives a Blob.
// Fails with a line for the user (forUser) when the ZIP is one this app does not open.
export async function filesInZip(file) {
  const size = Math.min(file.size, ZIP64_LOCATOR.size + END.size + LONGEST_NOTE);
  const tail = await part(file, file.size - size, size);
  let end = size - END.size;
  while (end >= 0 && !(tail.long(end) === END.mark && end + END.size + tail.short(end + 20) === size)) end -= 1;
  if (end < 0) refuse(DAMAGED);
  const [count, length, start] = [tail.short(end + 10), tail.long(end + 12), tail.long(end + 16)];
  const locator = end - ZIP64_LOCATOR.size;
  if ((locator >= 0 && tail.long(locator) === ZIP64_LOCATOR.mark) || count === SHORT || length === LONG || start === LONG) refuse(ZIP64);

  const directory = await part(file, start, length);
  const files = [];
  let at = 0;
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + ENTRY.size > length || directory.long(at) !== ENTRY.mark) refuse(DAMAGED);
    const [flags, method, packed, unpacked, header] = [directory.short(at + 8), directory.short(at + 10), directory.long(at + 20), directory.long(at + 24), directory.long(at + 42)];
    const [named, extra, note] = [28, 30, 32].map((field) => directory.short(at + field));
    const next = at + ENTRY.size + named + extra + note;
    if (next > length) refuse(DAMAGED);
    if (flags & ENCRYPTED) refuse(LOCKED);
    if ([packed, unpacked, header].includes(LONG)) refuse(ZIP64);
    if (method !== STORED && method !== PACKED) refuse(UNKNOWN);
    total += unpacked;
    const name = directory.text(at + ENTRY.size, named);
    if (!name.endsWith('/')) files.push({ name, unpack: () => unpack(file, { header, method, packed, unpacked }) });
    at = next;
  }
  if (at !== length) refuse(DAMAGED);
  if (total > LARGEST_UNPACKED) refuse(TOO_LARGE);
  return files;
}

async function unpack(file, { header, method, packed, unpacked }) {
  const front = await part(file, header, HEADER.size);
  if (front.long(0) !== HEADER.mark) refuse(DAMAGED);
  const start = header + HEADER.size + front.short(26) + front.short(28);
  if (start + packed > file.size) refuse(DAMAGED);
  const data = file.slice(start, start + packed);
  let at = 0;
  let pieces = new ReadableStream({
    async pull(stream) {
      if (at >= packed) return stream.close();
      stream.enqueue(new Uint8Array(await data.slice(at, at += STEP).arrayBuffer()));
    }
  });
  if (method === PACKED) pieces = pieces.pipeThrough(inflater());
  const reader = pieces.getReader();
  const held = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => refuse(DAMAGED));
    if (done) break;
    size += value.length;
    if (size > unpacked) {
      await reader.cancel();
      refuse(UNTRUE);
    }
    held.push(value);
  }
  return size === unpacked ? new Blob(held) : refuse(UNTRUE);
}

function inflater() {
  try {
    return new DecompressionStream('deflate-raw');
  } catch {
    return refuse(OLD_BROWSER);
  }
}
