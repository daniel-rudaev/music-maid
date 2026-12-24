import { useState } from 'react';
import SourceRow, { HistoryAge, Load, moment } from '@/components/history/SourceRow';
import { SOURCES } from '@/components/history/sources';
import { getLoads } from '@/components/storage/playStore';

const LABEL = 'text-label font-semibold text-maid-muted';

// The history door: where a listening history comes in, and what came in before. onGoOn: the user goes on to the app.
export default function LoadHistory({ onGoOn }) {
  const [isLoading, setIsLoading] = useState(false); // a load is being saved, and every other save of the app waits for it
  const loads = getLoads();
  return (
    <div className="min-h-dvh bg-maid-page">
      <main className="mx-auto min-h-dvh max-w-md space-y-6 bg-maid-screen px-5 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-[calc(env(safe-area-inset-top)+2rem)] font-ui text-base text-maid-ink">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-bold">Load history</h1>
          <p>Choose your Spotify files to see what they hold, then load them into Music Maid.</p>
        </header>

        <section className="space-y-3">
          <h2 id="sources" className={LABEL}>Where history comes from</h2>
          <ul role="list" aria-labelledby="sources" className="space-y-3">
            {SOURCES.map((source) => // every load is of the one source with a reader
              <SourceRow key={source.title} source={source} isLoaded={Boolean(source.reader) && loads.length > 0} onLoading={setIsLoading} />)}
          </ul>
        </section>

        <section aria-labelledby="previously" className="space-y-3">
          <h2 id="previously" className={LABEL}>Previously loaded</h2>
          {loads.length === 0 ? <p>Nothing has been loaded yet.</p> : <HistoryAge />}
          <ul role="list" className="space-y-3">
            {loads.map((load) => (
              <li key={load.loaded_at} className="rounded-2xl bg-maid-card p-5">
                <details><summary className="cursor-pointer font-semibold text-maid-green">{moment(load.loaded_at)}{load.parked.length > 0 && ', with rows or files that can’t be read'}</summary><Load title="This load" load={load} /></details>
              </li>
            ))}
          </ul>
        </section>

        <button type="button" onClick={onGoOn} disabled={isLoading}
          className="w-full rounded-xl bg-maid-green px-5 py-3 font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-maid-green">
          Go to Home
        </button>

        <footer className="text-label text-maid-muted">
          Apple and Apple Music are trademarks of Apple Inc., registered in the U.S. and other countries
        </footer>
      </main>
    </div>
  );
}
