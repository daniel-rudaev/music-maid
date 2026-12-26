import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { createPageUrl } from '@/utils';
import { useAuth } from '@/components/auth/AuthContext';
import { isSignInSetUp } from '@/components/auth/authService';
import { HistoryAge } from '@/components/history/SourceRow';
import About from '@/components/home/About';
import ExampleCard from '@/components/home/ExampleCard';
import { readPlaylists } from '@/components/home/readPlaylists';
import SettingsDialog from '@/components/SettingsDialog';
import SpotifyAuth from '@/components/spotify/SpotifyAuth';
import { getNewestPlay } from '@/components/storage/playStore';
import { getRecord, isSaved, setRecord } from '@/components/storage/recordStore';
import { songStorage } from '@/components/storage/songStorage';

const SORT_KEY = 'review_sort_order';
const SIGN_IN_BEGUN = 'sign_in_begun'; // this browser tab's mark, from the press on the button until Home shows again

// The one page the app opens on, before the sign-in and after it. Everything else opens from here and closes back to here.
export default function Home() {
  const { isAuthenticated } = useAuth();
  return (
    <div className="min-h-dvh bg-maid-page">
      <div className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 bg-maid-screen px-5 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-[calc(env(safe-area-inset-top)+1.5rem)] font-ui text-base text-maid-ink sm:max-w-lg">
        <header className="flex items-center justify-between gap-4">
          <h1 className="font-display text-3xl font-bold">Music Maid</h1>
          {isAuthenticated && <SettingsGear />}
        </header>
        <main className="flex flex-1 flex-col gap-5">
          {isAuthenticated ? <Connected /> : <SignedOut />}
        </main>
      </div>
    </div>
  );
}

function SignedOut() {
  const { signInNotice } = useAuth(); // a return from the platform that was not taken
  const [isBackedOut, setIsBackedOut] = useState(false);

  // The browser's Back gives no answer, and may bring this page back without starting it: so the mark is looked for each time the page is shown.
  useEffect(() => {
    const look = () => {
      if (signInNotice || sessionStorage.getItem(SIGN_IN_BEGUN)) setIsBackedOut(true);
      sessionStorage.removeItem(SIGN_IN_BEGUN);
    };
    look();
    window.addEventListener('pageshow', look);
    return () => window.removeEventListener('pageshow', look);
  }, []);

  return (
    <>
      <ExampleCard />
      <p role="status" className="font-semibold">{isBackedOut && 'You are signed out. Nothing was changed.'}</p>
      {isSignInSetUp ?
        <SpotifyAuth onPress={() => sessionStorage.setItem(SIGN_IN_BEGUN, 'true')} /> :
        <div>
          <p className="font-semibold">Sign-in is not set up</p>
          <p>This copy of Music Maid has no Spotify client id, so it cannot sign in.</p>
        </div>}
      <About />
    </>
  );
}

function Connected() {
  const { api } = useAuth();
  const navigate = useNavigate();
  const [liked, setLiked] = useState(); // how many songs the library holds, once it is read
  useEffect(() => {
    sessionStorage.removeItem(SIGN_IN_BEGUN); // the sign-in succeeded
    api.getLikedSongs(1, 0).then(({ total }) => setLiked(total), () => {}); // not read: Home shows no number
  }, []);

  // The two lines stand in a space of a fixed least height: so the button stays lower than the notices reach, also when About is open.
  return (
    <>
      <div className="flex min-h-[26rem] flex-col justify-center gap-2 sm:min-h-56">
        <p role="status" className="min-h-9 text-3xl font-bold">{Number.isInteger(liked) && `${liked.toLocaleString('en-US')} liked ${liked === 1 ? 'song' : 'songs'}`}</p>
        <div className="text-maid-muted">
          {getNewestPlay() ? <HistoryAge /> : <p>No play history is loaded. You can load one from Settings.</p>}
        </div>
      </div>
      <button type="button" onClick={() => navigate(createPageUrl('TidyUp'))}
        className="w-full rounded-xl bg-maid-green px-5 py-3 font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-maid-green">
        Do the tidying
      </button>
      <div className="mt-auto"><About /></div>
    </>
  );
}

// The gear and Settings behind it. Settings lists the playlists that are saved when it opens, so it waits for their first read.
function SettingsGear() {
  const { api, user } = useAuth();
  const [isAsked, setIsAsked] = useState(false);
  const [hasRead, setHasRead] = useState(() => songStorage.getPlaylists().length > 0);
  const [sortOrder, setSortOrder] = useState(() => getRecord(SORT_KEY) || 'liked-asc');
  useEffect(() => { readPlaylists(api, user).then(() => setHasRead(true)); }, []);

  const saveSortOrder = async (order) => {
    if (!(await isSaved(setRecord(SORT_KEY, order)))) return;
    setSortOrder(order); // the cards read it when they open
    toast.success('Sort order updated');
  };

  // The star's playlist needs nothing more here: Settings saves it, and the cards read it when they open.
  return (
    <div className="relative [&>button]:text-maid-ink [&>button:hover]:text-maid-green [&>button:focus-visible]:outline [&>button:focus-visible]:outline-2 [&>button:focus-visible]:outline-maid-green">
      <SettingsDialog isOpen={isAsked && hasRead} onOpenChange={setIsAsked} sortOrder={sortOrder} onSortOrderChange={saveSortOrder} />
      <p role="status" className="absolute right-0 top-full w-max text-label text-maid-muted">{isAsked && !hasRead && 'Reading your playlists…'}</p>
    </div>
  );
}
