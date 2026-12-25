import React, { useState, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, CheckSquare, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle } from
'@/components/ui/alert-dialog';

import ProgressBar from '@/components/ui/ProgressBar';
import SongCard from '@/components/cards/SongCard';
import ActionButtons from '@/components/ui/ActionButtons';
import EmptyState from '@/components/ui/EmptyState';
import SpotifyAuth from '@/components/spotify/SpotifyAuth';

import { useAuth } from '@/components/auth/AuthContext';
import { isSignInSetUp } from '@/components/auth/authService';
import { isDryRunOn, reversalOf, songStorage, takeBackAdds } from '@/components/storage/songStorage';
import { getRecord, isSaved, setRecord } from '@/components/storage/recordStore';
import { ALREADY_BACK_NOTICE, boxWarning, isBox, noticeFor, removeTrack, restoreTrack } from '@/components/storage/recoveryBox';
import { SpotifyPlayerProvider } from '@/components/spotify/SpotifyPlayerProvider';
import TimeStats from '@/components/ui/TimeStats';
import SettingsDialog from '@/components/SettingsDialog';
import SongCardSkeleton from "@/components/ui/SongCardSkeleton";
import Onboarding from "@/components/ui/Onboarding";
import MilestoneToast from "@/components/ui/MilestoneToast";
import useKeyboardShortcuts from "@/hooks/useKeyboardShortcuts";

const BATCH_SIZE = 20;
const BUFFER_SIZE = 15;
const SORT_KEY = 'review_sort_order';
const NOT_CHANGED = 'Playlists not changed: this song is already being sorted, or is no longer the card.';

// Track when current top-card was first shown
let cardShownAt = Date.now();

// Sort an array of songs by the given sort order.
// "liked-asc" = the platform's own order (index in array, newest like first — default)
// Songs are fetched newest-first from Spotify already (offset 0 = newest liked).
function applySorting(songs, order) {
  const pending = songs.filter((s) => s.status === 'pending');
  const rest = songs.filter((s) => s.status !== 'pending');

  const sorted = [...pending].sort((a, b) => {
    switch (order) {
      case 'liked-desc':
        // Reverse the natural order
        return 0; // will be reversed below
      case 'title-asc':
        return (a.title || '').localeCompare(b.title || '');
      case 'artist-asc':
        return (a.artist || '').localeCompare(b.artist || '');
      case 'liked-asc':
      default:
        return 0; // keep natural order
    }
  });

  if (order === 'liked-desc') {
    sorted.reverse();
  }

  return [...sorted, ...rest];
}

export default function Home() {
  const { isAuthenticated, user, loading: authLoading, ready, signInNotice, api, login } = useAuth();
  const [songs, setSongs] = useState([]);
  const [lastAction, setLastAction] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [showPlaylistDialog, setShowPlaylistDialog] = useState(false);
  const [dialogMode, setDialogMode] = useState(null);
  const [selectedPlaylists, setSelectedPlaylists] = useState([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [defaultStarPlaylist, setDefaultStarPlaylist] = useState(null);
  const [sortOrder, setSortOrder] = useState(() => getRecord(SORT_KEY) || 'liked-asc');
  const [showOnboarding, setShowOnboarding] = useState(() => !getRecord("cleander_onboarded"));
  const [fullBoxSize, setFullBoxSize] = useState(null);
  const [returns, setReturns] = useState({}); // how often each song came back: its card's key, so it comes back on a new card
  const [pickerSong, setPickerSong] = useState(null); // the song the playlist picker was opened on
  const shown = React.useRef(null); // the song on the card now
  const starred = React.useRef(null); // the song the star was pressed on
  const isActing = React.useRef(false);
  const buttonSwipeRef = React.useRef(null);
  const longPressTimeout = React.useRef(null);
  const isLongPress = React.useRef(false);
  const unsavedAt = React.useRef(null); // the songs shown when more could not be saved: none are read until these change
  const [ended, setEnded] = useState(null); // why no more songs are read: 'completed', 'failed', or null while they are
  const fromTop = React.useRef(false); // the library is being read from the top, and no song of it entered the queue yet

  // One action on the card at a time, whatever input made it: taken before anything moves or waits, and given
  // back when the action ends, done or failed. Undo takes none: it acts on the last song, not on the card.
  const claim = useCallback(() => !isActing.current && (isActing.current = true), []);
  const isQueued = (song) => songStorage.getData().songs.some((s) => s.spotify_id === song.spotify_id);
  const isCard = (song) => song && shown.current?.spotify_id === song.spotify_id && isQueued(song);
  const comesBack = ({ spotify_id: id }) => setReturns((times) => ({ ...times, [id]: (times[id] ?? 0) + 1 }));

  const handleSortOrderChange = useCallback(async (newOrder) => {
    if (!(await isSaved(setRecord(SORT_KEY, newOrder)))) return;
    setSortOrder(newOrder);
    setSongs(applySorting(songStorage.getData().songs, newOrder));
    toast.success('Sort order updated');
  }, []);

  const boxContext = {
    api,
    userId: user?.id,
    warnAt: import.meta.env.VITE_RECOVERY_BOX_WARN_AT,
    say: (message) => toast.info(message, { duration: 10000 })
  };

  // The box is emptied in the platform's own app, so its size is read again on the way back.
  const checkBox = () => boxWarning(boxContext).then(setFullBoxSize).catch((error) => {
    console.error('Recovery box size not read:', error);
    setFullBoxSize(null);
  });

  useEffect(() => {
    if (!isAuthenticated) return;
    checkBox();
    window.addEventListener('focus', checkBox);
    return () => window.removeEventListener('focus', checkBox);
  }, [isAuthenticated]);

  // Start session on mount
  useEffect(() => {
    if (isAuthenticated) {
      songStorage.startSession();
    }
  }, [isAuthenticated]);

  // Apply theme on mount
  useEffect(() => {
    const storedTheme = localStorage.getItem('app_theme') || 'dark';
    document.documentElement.classList.toggle('dark', storedTheme === 'dark');
  }, []);

  // Load songs from localStorage on mount
  useEffect(() => {
    if (isAuthenticated) {
      const data = songStorage.getData();
      setSongs(applySorting(data.songs, sortOrder));
    }
  }, [isAuthenticated]);

  // Auto-fetch when buffer is low, and from the top once nothing waits. "Waits" is the queue as saved, never the cards on the screen.
  useEffect(() => {
    if (!isAuthenticated || isFetchingMore || ended || unsavedAt.current === songs) return;

    const { pending, needsMoreFetch } = songStorage.getStats();

    if (pending === 0 || pending < BUFFER_SIZE && needsMoreFetch) {
      fetchMoreSongs();
    }
  }, [songs, isFetchingMore, isAuthenticated, ended]);

  const readOn = () => {
    fromTop.current = false;
    setEnded(null);
  };

  const fetchMoreSongs = async () => {
    setIsFetchingMore(true);
    try {
      if (!fromTop.current && songStorage.getStats().pending === 0) {
        await songStorage.readFromTop();
        fromTop.current = true;
      }
      const data = songStorage.getData();
      const result = await api.getLikedSongs(BATCH_SIZE, data.nextOffset);

      const formattedSongs = result.items.map((item) => ({
        spotify_id: item.track.id,
        spotify_uri: item.track.uri,
        title: item.track.name,
        artist: item.track.artists.map((a) => a.name).join(', '),
        album: item.track.album.name,
        cover_url: item.track.album.images[0]?.url,
        preview_url: item.track.preview_url,
        duration_ms: item.track.duration_ms,
        // enriched metadata
        added_at: item.added_at,
        release_date: item.track.album.release_date,
        explicit: item.track.explicit,
        popularity: item.track.popularity,
        status: 'pending',
        reviewed_at: null
      }));

      const entered = await songStorage.addSongs(formattedSongs, { from: data.nextOffset, nextOffset: data.nextOffset + BATCH_SIZE, totalSpotifyLikes: result.total });

      const updatedSongs = songStorage.getData().songs;
      setSongs(applySorting(updatedSongs, sortOrder));

      // Finished: the whole library was read from the top, nothing entered and nothing waits. A dropped page is no part of that.
      if (entered !== 0 || songStorage.getStats().pending > 0) fromTop.current = false;
      else if (fromTop.current && !result.next) setEnded('completed');
    } catch (error) {
      console.error('[Home] Failed to fetch songs:', error);
      if (!error.said) toast.error('Failed to load more songs');
      if (error.said && songStorage.getStats().pending > 0) setSongs((now) => (unsavedAt.current = now)); // as they are now: this read began on an earlier list
      else setEnded('failed');
    } finally {
      setIsFetchingMore(false);
    }
  };

  // The card has claimed the action already.
  const handleSwipe = useCallback(async (status, currentSong) => {
    const decisionDurationMs = Date.now() - cardShownAt;
    cardShownAt = Date.now(); // reset for next card

    const isDryRun = isDryRunOn();
    const removeFromPlaylistsSetting = getRecord('remove_from_playlists');
    const removeFromPlaylists = removeFromPlaylistsSetting === null ? true : removeFromPlaylistsSetting === 'true';

    try {
      if (!isQueued(currentSong)) return; // it left the queue since the input
      if (status === 'removed') {
        const playlistsWithTrack = songStorage.getPlaylistsForTrack(currentSong.spotify_id);
        const hasNotifiedBefore = getRecord('notified_playlist_removal') === 'true';

        if (removeFromPlaylists && playlistsWithTrack.length > 0 && !hasNotifiedBefore) {
          toast.info(`This song will also be removed from ${playlistsWithTrack.length} playlist${playlistsWithTrack.length > 1 ? 's' : ''}`, {
            duration: 4000
          });
          setRecord('notified_playlist_removal', 'true');
        }

        if (isDryRun) {
          toast.info(`[Dry Run] Would remove "${currentSong.title}"`);
        } else {
          setFullBoxSize(await removeTrack(currentSong, { ...boxContext, fromPlaylists: removeFromPlaylists }));
        }
      }
      const row = await songStorage.moveToHistory(currentSong, status, { madeInDryRun: isDryRun, decisionDurationMs });
      if (status === 'kept') toast.success('Kept in library');
      else if (!isDryRun) toast.success('Moved to Recently deleted');

      setLastAction({ song: currentSong, previousStatus: currentSong.status, row });
      setSongs(applySorting(songStorage.getData().songs, sortOrder));
    } catch (error) {
      console.error('Failed to process song:', error);
      toast.error(...noticeFor(error, login));
      // A removal stopped part-way saves no history row, so the undo carries what one would say.
      setLastAction(error.partial || (error.row && status === 'removed' && !isDryRun) ? { song: currentSong, previousStatus: currentSong.status, row: { action: 'removed', made_in_dry_run: isDryRun } } : null);
      comesBack(currentSong);
    } finally {
      isActing.current = false;
    }
  }, [songs, sortOrder]);

  const handleStarPress = useCallback(() => {
    isLongPress.current = false;
    starred.current = shown.current;
    longPressTimeout.current = setTimeout(() => {
      isLongPress.current = true;
      openManagePlaylistsDialog(starred.current);
    }, 500);
  }, [songs]);

  const handleStarRelease = useCallback(async () => {
    clearTimeout(longPressTimeout.current);

    if (!isLongPress.current) {
      await handleQuickStar(starred.current);
    }
    isLongPress.current = false;
  }, [songs, defaultStarPlaylist]);

  // The one way a song is added to playlists. Each is read at the platform first: one that already holds the song
  // is only mended in the app's list. addedTo gets each one really added to, also when a later one fails.
  const addToPlaylists = async (song, playlists, isDryRun, addedTo = []) => {
    for (const { id, name } of playlists) {
      const held = (await api.getPlaylistTracks(id)).includes(song.spotify_id);
      if (!held) {
        if (isDryRun) {
          toast.info(`[Dry Run] Would add "${song.title}" to ${name}`);
        } else {
          await api.addTrackToPlaylist(id, song.spotify_uri);
          toast.success(`Added to ${name}`);
        }
        addedTo.push({ id, name });
      }
      if (held || !isDryRun) songStorage.addTrackToPlaylistCache(id, song.spotify_id); // Dry Run adds it nowhere
    }
    return addedTo;
  };

  const handleQuickStar = async (currentSong) => {
    if (!isCard(currentSong) || isActing.current) return;

    const playlists = songStorage.getPlaylists();
    if (playlists.length === 0) {
      toast.error('No playlists found. Please wait for playlists to load.');
      return;
    }

    if (!defaultStarPlaylist) {
      setPickerSong(currentSong);
      setDialogMode('setDefault');
      setSelectedPlaylists([]);
      setShowPlaylistDialog(true);
      return;
    }

    const isInDefault = songStorage.isTrackInPlaylist(defaultStarPlaylist.id, currentSong.spotify_id);

    if (isInDefault) {
      openManagePlaylistsDialog(currentSong);
      return;
    }

    claim();
    const isDryRun = isDryRunOn();
    const decisionDurationMs = Date.now() - cardShownAt;
    cardShownAt = Date.now();

    try {
      const addedTo = await addToPlaylists(currentSong, [defaultStarPlaylist], isDryRun);
      if (addedTo.length === 0) return openManagePlaylistsDialog(currentSong);
      const row = await songStorage.moveToHistory(currentSong, 'saved', { madeInDryRun: isDryRun, addedTo, decisionDurationMs });
      setLastAction({ song: currentSong, previousStatus: currentSong.status, row });
      setSongs(applySorting(songStorage.getData().songs, sortOrder));
    } catch (error) {
      console.error('Failed to save to playlist:', error);
      toast.error(...(error.said || error.dryRun ? noticeFor(error, login) : ['Failed to add to playlist']));
      if (error.row) setLastAction({ song: currentSong, previousStatus: currentSong.status, row: error.row });
    } finally {
      isActing.current = false;
    }
  };

  const openManagePlaylistsDialog = (currentSong) => {
    if (!isCard(currentSong)) return;

    const playlists = songStorage.getPlaylists();
    if (playlists.length === 0) {
      toast.error('No playlists found. Please wait for playlists to load.');
      return;
    }

    const playlistsWithTrack = songStorage.getPlaylistsForTrack(currentSong.spotify_id);
    const initiallySelected = playlistsWithTrack.map((p) => p.id);

    setPickerSong(currentSong);
    setSelectedPlaylists(initiallySelected);
    setDialogMode('manage');
    setShowPlaylistDialog(true);
  };

  const handleSaveToPlaylist = useCallback(async () => {
    if (dialogMode === 'setDefault') {
      if (selectedPlaylists.length !== 1) {
        toast.error('Please select one playlist');
        return;
      }
      const playlistId = selectedPlaylists[0];
      const playlists = songStorage.getPlaylists();
      const playlist = playlists.find((p) => p.id === playlistId);
      if (playlist) {
        if (!(await isSaved(setRecord('spotify_default_star_playlist', playlistId)))) return;
        setDefaultStarPlaylist(playlist);

        const currentSong = pickerSong;
        if (isCard(currentSong) && claim()) {
          const isDryRun = isDryRunOn();
          const decisionDurationMs = Date.now() - cardShownAt;
          cardShownAt = Date.now();

          try {
            const addedTo = await addToPlaylists(currentSong, [playlist], isDryRun);
            if (addedTo.length === 0) return openManagePlaylistsDialog(currentSong);
            const row = await songStorage.moveToHistory(currentSong, 'saved', { madeInDryRun: isDryRun, addedTo, decisionDurationMs });
            setLastAction({ song: currentSong, previousStatus: currentSong.status, row });
            setSongs(applySorting(songStorage.getData().songs, sortOrder));
          } catch (error) {
            console.error('Failed to add to playlist:', error);
            toast.error(...(error.said || error.dryRun ? noticeFor(error, login) : ['Failed to add to playlist']));
            if (error.row) setLastAction({ song: currentSong, previousStatus: currentSong.status, row: error.row });
          } finally {
            isActing.current = false;
          }
        } else toast.info(NOT_CHANGED);
      }
      setShowPlaylistDialog(false);
      setSelectedPlaylists([]);
      return;
    }

    const currentSong = pickerSong;
    const isDryRun = isDryRunOn();
    const allPlaylists = songStorage.getPlaylists();
    const currentPlaylistsWithTrack = songStorage.getPlaylistsForTrack(currentSong.spotify_id).map((p) => p.id);

    const playlistsToAdd = selectedPlaylists.filter((id) => !currentPlaylistsWithTrack.includes(id));
    const playlistsToRemove = songStorage.getPlaylistsForTrack(currentSong.spotify_id).filter((p) => !selectedPlaylists.includes(p.id));

    // An edit that stops part-way saves no history row, so the undo carries what one would say.
    const addedTo = [];
    const removedFrom = [];
    const undoOf = (row) => setLastAction({ song: currentSong, previousStatus: currentSong.status, row });
    const takenOut = (playlist) => {
      removedFrom.push(playlist);
      toast[isDryRun ? 'info' : 'success'](`${isDryRun ? `[Dry Run] Would remove "${currentSong.title}"` : 'Removed'} from ${playlist.name}`);
    };

    if (!isCard(currentSong) || !claim()) return toast.info(NOT_CHANGED);
    try {
      if (isDryRun) playlistsToRemove.forEach(takenOut);
      else if (playlistsToRemove.length > 0) {
        setFullBoxSize(await removeTrack(currentSong, { ...boxContext, only: playlistsToRemove, stripped: takenOut }));
      }
      await addToPlaylists(currentSong, playlistsToAdd.map((id) => allPlaylists.find((p) => p.id === id)), isDryRun, addedTo);
      if (addedTo.length === 0 && removedFrom.length === 0) return setShowPlaylistDialog(false);

      const decisionDurationMs = Date.now() - cardShownAt;
      cardShownAt = Date.now();
      undoOf(await songStorage.moveToHistory(currentSong, removedFrom.length > 0 ? 'removed' : 'saved', { madeInDryRun: isDryRun, addedTo, removedFrom, decisionDurationMs }));

      setSongs(applySorting(songStorage.getData().songs, sortOrder));
      setShowPlaylistDialog(false);
      setSelectedPlaylists([]);

    } catch (error) {
      console.error('Failed to update playlists:', error);
      toast.error(...(error.forUser || error.dryRun ? noticeFor(error, login) : ['Failed to update playlists']));
      const removed = error.partial || removedFrom.length > 0;
      if (removed || addedTo.length > 0) undoOf({ action: removed ? 'removed' : 'saved', made_in_dry_run: isDryRun, added_to: addedTo });
    } finally {
      isActing.current = false;
    }
  }, [songs, pickerSong, selectedPlaylists, dialogMode, sortOrder]);

  const handleUndo = useCallback(async () => {
    if (!lastAction || isActing.current) return;

    const song = lastAction.song;

    try {
      if (lastAction.previousStatus === 'pending') {
        const { held, restores, takesBack, notice } = await reversalOf(lastAction.row, boxContext);
        if (held) {
          toast.info(notice, { duration: 10000 }); // the undo stays, for when Dry Run is off
          return;
        }
        const undone = !restores || (await restoreTrack(song, boxContext));
        if (restores) checkBox();
        // A playlist the removal's record names is put back by it, so an add to it is not taken back.
        const putBack = restores ? songStorage.getRemovals().find((r) => r.track.spotify_id === song.spotify_id)?.membership_snapshot.playlists ?? [] : [];
        const added = (lastAction.row.added_to ?? []).filter(({ id }) => !putBack.some((p) => p.id === id));
        if (takesBack) await takeBackAdds(song, added, api);
        await songStorage.putBackInQueue(song, added);
        comesBack(song);
        setSongs(applySorting(songStorage.getData().songs, sortOrder));
        toast.success(undone || takesBack ? notice ?? 'Action undone' : ALREADY_BACK_NOTICE);
      }
      setLastAction((now) => now === lastAction ? null : now); // an action made meanwhile keeps its own undo
    } catch (error) {
      console.error('Failed to undo:', error);
      toast.error(...noticeFor(error, login)); // the undo stays, to try again
    }
  }, [lastAction, sortOrder]);

  // Initialize data when authenticated
  useEffect(() => {
    if (isAuthenticated && !authLoading) {
      initializeData();
    }
  }, [isAuthenticated, authLoading]);

  const initializeData = async () => {
    setIsLoading(true);
    try {
      const cachedPlaylists = songStorage.getPlaylists();
      if (cachedPlaylists.length === 0) {
        await fetchAndCachePlaylists();
      }

      const saved = getRecord('spotify_default_star_playlist');
      if (saved) {
        const playlists = songStorage.getPlaylists();
        const playlist = playlists.find((p) => p.id === saved);
        if (playlist) {
          setDefaultStarPlaylist(playlist);
        }
      }

      setSongs(applySorting(songStorage.getData().songs, sortOrder));
    } finally {
      setIsLoading(false);
    }
  };

  const fetchAndCachePlaylists = async () => {
    try {
      const currentUser = user || (await api.getUser());
      const allPlaylists = await api.getUserPlaylists();

      const ownedPlaylists = allPlaylists.filter((p) => p.owner.id === currentUser.id && !isBox(p));

      const playlistsWithTracks = await Promise.all(
        ownedPlaylists.map(async (playlist) => {
          try {
            const trackIds = await api.getPlaylistTracks(playlist.id);
            return {
              id: playlist.id,
              name: playlist.name,
              trackIds
            };
          } catch (error) {
            console.error(`Failed to fetch tracks for playlist ${playlist.name}:`, error);
            return null;
          }
        })
      );

      const validPlaylists = playlistsWithTracks.filter(Boolean);
      songStorage.savePlaylists(validPlaylists);
    } catch (error) {
      console.error('Failed to cache playlists:', error);
    }
  };

  const handleRefresh = async () => {
    const data = songStorage.getData();
    const totalLikes = data.totalSpotifyLikes;

    if (!(await isSaved(songStorage.reset()))) return;

    setSongs([]);
    setLastAction(null);
    readOn();

    toast.success('Reset complete');

    if (totalLikes > 0) {
      await fetchMoreSongs();
    }
  };

  const pendingSongs = songs.filter((s) => s.status === 'pending');
  const currentSong = pendingSongs[0];
  const nextSong = pendingSongs[1];
  shown.current = currentSong;

  useKeyboardShortcuts({
    onKeep: () => buttonSwipeRef.current?.('right'),
    onRemove: () => buttonSwipeRef.current?.('left'),
    onUndo: handleUndo,
    enabled: pendingSongs.length > 0 && !showPlaylistDialog && !isSettingsOpen && !showOnboarding,
  });

  const finished = ended === 'completed' && pendingSongs.length === 0;
  const { reviewedCount, remaining: counted } = songStorage.getStats();
  const remaining = finished ? 0 : counted;

  if (!ready || authLoading || isLoading) {
    return (
      <div className="fixed inset-0 h-dvh bg-black text-white flex flex-col items-center justify-center">
        <SongCardSkeleton />
      </div>);

  }

  return (
    <SpotifyPlayerProvider isAuthenticated={isAuthenticated}>
      {showOnboarding && <Onboarding onComplete={() => setShowOnboarding(false)} />}
      <MilestoneToast reviewedCount={reviewedCount} />
      <div className="fixed inset-0 h-dvh bg-black text-white flex flex-col">
      {/* Header */}
      <header className="flex-shrink-0 flex items-center justify-between px-6 py-5 gap-4 border-b border-zinc-800/50">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 via-teal-400 to-cyan-500
                          flex items-center justify-center shadow-lg shadow-emerald-500/30 flex-shrink-0 relative">

            <Sparkles size={22} className="text-white" strokeWidth={2.5} />
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-white/20 to-transparent" />
          </div>
          <div className="min-w-0">
            <h1 className="font-bold text-xl truncate bg-gradient-to-r from-emerald-400 to-teal-400 bg-clip-text text-transparent">
              Music Maid
            </h1>
            <p className="text-xs text-zinc-500 truncate">Make your library sparkle ✨</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {isAuthenticated &&
            <>
              <Link to={createPageUrl('Review')}>
                <Button
                variant="ghost"
                size="icon"
                className="text-zinc-400 hover:text-emerald-400 transition-colors"
                title="View History">

                  <CheckSquare size={20} />
                </Button>
              </Link>
              <SettingsDialog
              isOpen={isSettingsOpen}
              onOpenChange={setIsSettingsOpen}
              onSetDefaultPlaylist={setDefaultStarPlaylist}
              sortOrder={sortOrder}
              onSortOrderChange={handleSortOrderChange} />

            </>
            }
        </div>
      </header>

      {/* Spotify Auth */}
      {!isAuthenticated &&
        <div className="flex-shrink-0 px-6 pb-4">
          <div className="bg-gradient-to-br from-zinc-900 to-zinc-800 border border-zinc-700/50 rounded-2xl p-5 flex items-center justify-between gap-4 shadow-xl">
            {isSignInSetUp ?
            <>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white mb-1">Connect to Spotify</p>
                <p className="text-xs text-zinc-400">{signInNotice ?? 'Start tidying your music library'}</p>
              </div>
              <SpotifyAuth />
            </> :
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white mb-1">Sign-in is not set up</p>
              <p className="text-xs text-zinc-400">This copy of Music Maid has no Spotify client id, so it cannot sign in.</p>
            </div>
            }
          </div>
        </div>
        }

      {/* Progress */}
      {isAuthenticated &&
        <div className="flex-shrink-0 px-6 py-4 space-y-3 bg-gradient-to-b from-zinc-900/50 to-transparent">
          <ProgressBar
          reviewed={reviewedCount}
          remaining={remaining}
          finished={finished}
          failed={ended === 'failed'} />

          <div className="flex justify-center">
            <TimeStats
            reviewedCount={reviewedCount}
            totalCount={reviewedCount + remaining} />

          </div>
          {fullBoxSize !== null &&
          <p role="status" className="text-center text-xs text-amber-400">
              Your "Recently deleted" playlist holds {fullBoxSize} songs and is nearly full. Empty it in Spotify when you no longer need them.
            </p>
          }
        </div>
        }

      {/* Main Content */}
      <main className="flex-1 min-h-0 px-4 py-4">
        {!isAuthenticated || pendingSongs.length === 0 ?
          <div className="h-full flex items-center justify-center">
            <EmptyState type={isAuthenticated ? ended ?? 'loading' : 'empty'} onTryAgain={readOn} />
          </div> :

          <div className="relative w-full max-w-sm mx-auto h-full overflow-hidden">
            <AnimatePresence mode="popLayout">
              {nextSong &&
              <SongCard
              key={`${nextSong.spotify_id}-${returns[nextSong.spotify_id] ?? 0}`}
              song={nextSong}
              onSwipe={() => {}}
              isTop={false} />

              }
              {currentSong &&
              <SongCard
              key={`${currentSong.spotify_id}-${returns[currentSong.spotify_id] ?? 0}`}
              song={currentSong}
              onSwipe={handleSwipe}
              isTop={true}
              claim={claim}
              onButtonSwipe={buttonSwipeRef}
              playlistNames={songStorage.getPlaylistsForTrack(currentSong.spotify_id).map((p) => p.name)} />

              }
            </AnimatePresence>
          </div>
          }
      </main>

      {/* Action Buttons */}
      {pendingSongs.length > 0 &&
        <div className="flex-shrink-0 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <ActionButtons
          onRemove={() => buttonSwipeRef.current?.('left')}
          onKeep={() => buttonSwipeRef.current?.('right')}
          onStar={handleStarPress}
          onStarRelease={handleStarRelease}
          onUndo={handleUndo}
          onRefresh={songs.length > 0 || songStorage.getHistory().length > 0 ? () => {
            if (window.confirm('Reset all progress and history?')) {
              handleRefresh();
            }
          } : null}
          canUndo={!!lastAction}
          isStarredToDefault={currentSong && defaultStarPlaylist ? songStorage.isTrackInPlaylist(defaultStarPlaylist.id, currentSong.spotify_id) : false} />

        </div>
        }

      {/* Footer */}
      {!pendingSongs.length && isAuthenticated && (
        <footer className="flex-shrink-0 py-3 px-6 text-center border-t border-zinc-800/50">
          <p className="text-xs text-zinc-600">
            Music Maid v1.0.0
          </p>
        </footer>
      )}

      {/* Playlist Selection Dialog */}
      <AlertDialog open={showPlaylistDialog} onOpenChange={setShowPlaylistDialog}>
        <AlertDialogContent className="bg-zinc-900 border-zinc-800">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">
              {dialogMode === 'setDefault' ? 'Select Default Playlist' : 'Manage Playlists'}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              {dialogMode === 'setDefault' ?
                'Choose one playlist as your default. Tap star to quick add, long press for more options.' :
                'Select which playlists should contain this song'
                }
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4 space-y-3 max-h-96 overflow-y-auto">
            {songStorage.getPlaylists().map((playlist) => {
                const isSelected = selectedPlaylists.includes(playlist.id);
                return (
                  <motion.div
                  key={playlist.id}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  className={`relative flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-all ${
                  dialogMode === 'setDefault' ?
                  isSelected ?
                  'bg-gradient-to-r from-emerald-500/20 to-teal-500/20 border-2 border-emerald-500/50' :
                  'bg-zinc-800/50 border-2 border-zinc-700/50 hover:border-zinc-600 hover:bg-zinc-800' :
                  isSelected ?
                  'bg-blue-500/20 border-2 border-blue-500/50' :
                  'bg-zinc-800/50 border-2 border-zinc-700/50 hover:border-zinc-600 hover:bg-zinc-800'}`
                  }
                  onClick={() => {
                    if (dialogMode === 'setDefault') {
                      setSelectedPlaylists([playlist.id]);
                    } else {
                      if (isSelected) {
                        setSelectedPlaylists((prev) => prev.filter((id) => id !== playlist.id));
                      } else {
                        setSelectedPlaylists((prev) => [...prev, playlist.id]);
                      }
                    }
                  }}>

                  {dialogMode === 'setDefault' ?
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
                    isSelected ?
                    'border-emerald-500 bg-emerald-500' :
                    'border-zinc-600'}`
                    }>
                      {isSelected &&
                      <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      className="w-2 h-2 rounded-full bg-white" />

                      }
                    </div> :

                    <div className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${
                    isSelected ?
                    'border-blue-500 bg-blue-500' :
                    'border-zinc-600'}`
                    }>
                      {isSelected &&
                      <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}>

                          <Check size={14} className="text-white" strokeWidth={3} />
                        </motion.div>
                      }
                    </div>
                    }
                  <span className="text-white text-sm font-medium flex-1">
                    {playlist.name}
                  </span>
                </motion.div>);

              })}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-zinc-800 text-white border-zinc-700 hover:bg-zinc-700">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleSaveToPlaylist}
              className="bg-blue-600 hover:bg-blue-700 text-white">

              {dialogMode === 'setDefault' ? 'Set as Default' : 'Update Playlists'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </SpotifyPlayerProvider>);

}