import { useEffect, useId, useRef, useState } from 'react';
import { useIsPresent } from 'framer-motion';
import { formatDistanceToNow } from 'date-fns';
import { countHeld, getNewestPlay, loadPlays } from '@/components/storage/playStore';

const count = (number) => number.toLocaleString('en-US');
const day = (time) => new Date(time).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
export const moment = (time) => new Date(time).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' });
const HELD_OR_TWICE = 'Already loaded, or in your files twice';

// The newest play held and how long ago it was. One still to come by the device's clock, a wrong one maybe, has no age.
export function HistoryAge() {
  const newest = getNewestPlay();
  const isToCome = new Date(newest) > new Date();
  return newest && <p>Newest play: {day(newest)}{isToCome ? '. By this device’s clock, that is still to come' : `, ${formatDistanceToNow(newest, { addSuffix: true })}`}.</p>;
}

// One source of listening history: one service, in a row of its own. onLoading: told true when a load of it begins, and false once it ended, saved or refused.
export default function SourceRow({ source: { title, files, link, steps, reader }, isLoaded, onLoading }) {
  return (
    <li className="space-y-3 rounded-2xl bg-maid-card p-5">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="text-maid-muted">{files}</p>
        <p className={`text-label font-semibold ${isLoaded ? 'text-maid-green' : 'text-maid-muted'}`}>{isLoaded ? 'Loaded' : 'Not added'}</p>
      </div>
      {reader ? <Picker {...reader} onLoading={onLoading} /> : <p>Not possible yet: Music Maid can’t read this.</p>}
      {link &&
        <a href={link.href} target="_blank" rel="noopener noreferrer"
          className="inline-block font-semibold text-maid-green underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-maid-green">
          {link.text} (new tab)
        </a>
      }
      {steps &&
        <>
          <p>You can ask for the file there now:</p>
          <ol className="list-decimal space-y-1 pl-6">
            {steps.map((step) => <li key={step}>{step}</li>)}
          </ol>
        </>
      }
    </li>
  );
}

// Picks files, shows what they hold, and loads their plays when the user presses for it.
function Picker({ label, accept, read, onLoading }) {
  const id = useId();
  const [shown, setShown] = useState(null); // 'reading', what the reader found, or { load }, the record of the load just made
  const isBusy = useRef(false); // a load runs, so a second press starts none
  const latest = useRef(0); // the number of the last pick: an earlier read that ends after it is let go
  const isPresent = useIsPresent();
  useEffect(() => { if (!isPresent) latest.current += 1; }, [isPresent]); // the user is leaving the page

  const pick = async ({ target }) => {
    const files = [...target.files];
    target.value = ''; // so that the same file can be picked again
    if (files.length === 0) return;
    const own = latest.current += 1;
    setShown('reading');
    const found = await read(files);
    const held = await countHeld(found.plays);
    if (own === latest.current) setShown({ ...found, held });
  };

  const load = async () => {
    if (isBusy.current) return;
    isBusy.current = true;
    setShown({ ...shown, isLoading: true });
    onLoading(true);
    const saved = await loadPlays(shown).catch(() => null); // the record store said it on the screen
    isBusy.current = false;
    setShown(saved ? { load: saved } : shown); // refused, the files stay picked
    onLoading(false);
  };

  const isRefused = shown?.files === 0;
  return (
    <div className="relative space-y-3">
      <input id={id} type="file" multiple accept={accept} disabled={shown?.isLoading} onChange={pick} className="peer sr-only" />
      <label htmlFor={id} className="block cursor-pointer rounded-xl bg-maid-green px-5 py-3 text-center font-semibold text-white peer-disabled:opacity-50 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-maid-green">
        {label}
      </label>
      <div role="status" className="space-y-3">
        {shown === 'reading' && <p>Reading your files…</p>}
        {shown?.isLoading && <p>Loading your plays. Keep this page open…</p>}
        {shown?.files > 0 && !shown.isLoading && <p className="font-semibold">Music Maid found {count(shown.plays.length)} {shown.plays.length === 1 ? 'play' : 'plays'}.{shown.held !== null && ` New: ${count(shown.plays.length - shown.held)}.`}</p>}
        {shown?.load && <p className="font-semibold">Done. {shown.load.rows_in ? `New plays loaded: ${count(shown.load.rows_in)}.` : 'You already had all of these plays, so nothing was added.'}</p>}
        {isRefused && <p className="font-semibold text-maid-alert">Music Maid can’t use what you chose. Nothing is saved.</p>}
        {isRefused && <NotRead parked={shown.parked} />}
      </div>
      {shown?.plays?.length > 0 &&
        <button type="button" onClick={load} aria-disabled={shown.isLoading}
          className="w-full rounded-xl bg-maid-green px-5 py-3 font-semibold text-white aria-disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-maid-green">
          Load into Music Maid
        </button>}
      {shown?.load && <Load title="What was loaded" load={shown.load}><HistoryAge /></Load>}
      {shown?.files > 0 && <Preview found={shown} />}
      {shown?.files > 0 && shown.parked.length > 0 && <NotRead parked={shown.parked} />}
    </div>
  );
}

function Preview({ found: { format, files, filesNotRead, plays, held, first, last, notSongs, parked } }) {
  const facts = [
    ['What it is', format],
    ['Files read', filesNotRead ? `${count(files)} of ${count(files + filesNotRead)}` : count(files)],
    ['Plays', count(plays.length)],
    [HELD_OR_TWICE, held === null ? 'Could not be checked' : count(held)],
    ...(first ? [['Dates', `${day(first)} to ${day(last)}`], ['Newest play', day(last)]] : []),
    ['Podcasts and audiobooks', count(notSongs)],
    ['Rows that can’t be read', count(parked.reduce((sum, { rows }) => sum + (rows?.length ?? 0), 0))]
  ];
  return <Facts title="What your files hold" facts={facts}><p className="text-label text-maid-muted">Each date is the day in UTC, as in Spotify’s file.</p></Facts>;
}

// The record of one load.
export function Load({ title, load, children }) {
  const facts = [
    ['Loaded on', moment(load.loaded_at)],
    ['Files', load.files.join(', ')],
    ['New plays', count(load.rows_in)],
    [HELD_OR_TWICE, count(load.rows_already_held)],
    ['Podcasts and audiobooks', count(load.rows_not_songs)],
    ['Rows that can’t be read', count(load.rows_not_read)]
  ];
  return <Facts title={title} facts={facts}>{children}{load.parked.length > 0 && <NotRead parked={load.parked} />}</Facts>;
}

function Facts({ title, facts, children }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h4 id={id} className="font-semibold">{title}</h4>
      <dl className="space-y-2">
        {facts.map(([term, value]) => <div key={term} className="break-words"><dt className="text-label text-maid-muted">{term}</dt><dd>{value}</dd></div>)}
      </dl>
      {children}
    </section>
  );
}

// Each file, or the rows of a file, that could not be read, with the reason.
function NotRead({ parked }) {
  const id = useId();
  return (
    <section className="space-y-2">
      <h4 id={id} className="font-semibold">What Music Maid can’t read</h4>
      <ul role="list" aria-labelledby={id} className="space-y-3">
        {parked.map(({ file, reason, rows }, i) => (
          <li key={i} className="break-words">
            <p className="font-semibold">{file}</p>
            <p>{rows ? `${count(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}: ${reason}.` : reason}</p>
            {rows && <details><summary className="cursor-pointer text-maid-green">Which rows</summary><p>{rows.join(', ')}</p></details>}
          </li>
        ))}
      </ul>
    </section>
  );
}
