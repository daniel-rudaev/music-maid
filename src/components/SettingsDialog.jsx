import React, { useState, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger } from
'@/components/ui/dialog';
import * as Ask from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Settings, Book, ExternalLink, CloudOff, LogOut, User, Download, Upload, ArrowUpDown } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue } from
'@/components/ui/select';
import { songStorage } from '@/components/storage/songStorage';
import { getRecord, isSaved, setRecord } from '@/components/storage/recordStore';
import { beginPart, getNewestPlay, isStorageKept, nextGroup } from '@/components/storage/playStore';
import { HistoryAge } from '@/components/history/SourceRow';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { useAuth } from '@/components/auth/AuthContext';
import { signOut } from '@/components/auth/signOut';

// Whether the browser agreed to keep what the app stores, as the browser itself says it now.
const KEPT = {
  true: 'This browser agreed to keep your history.',
  false: 'This browser hasn’t agreed to keep your history. If space runs low, it may clear it.',
  undefined: 'This browser doesn’t say if it will keep your history.'
};
function StorageAnswer() {
  const [line, setLine] = useState('');
  useEffect(() => { isStorageKept().then((isKept) => setLine(KEPT[isKept])); }, []);
  return <p>{line}</p>;
}

// The picked file as one object, read by a worker so that the page answers meanwhile. null when it cannot be read, or the worker cannot run.
const readBackup = async (file) => {
  let reader, endHandOver;
  try {
    return await new Promise((resolve, reject) => {
      reader = new Worker(new URL('./storage/backupReader.js', import.meta.url), { type: 'module' });
      const plays = [];
      let together = 1;
      let began; // when the page asked for the group that comes next
      reader.onmessage = ({ data }) => {
        if (data.plays) {
          endHandOver ??= beginPart('the hand-over'); // with the first plays: until then the page only waits for the reader
          plays.push(...data.plays);
          together = nextGroup(together, began);
          began = performance.now();
          reader.postMessage(together); // asks for so many more, so that the page answers in between
        } else resolve(Array.isArray(data.backup?.plays) ? { ...data.backup, plays } : data.backup);
      };
      reader.onmessageerror = reject;
      reader.onerror = reject;
      began = performance.now();
      reader.postMessage({ file, together });
    });
  } catch {
    return null;
  } finally {
    endHandOver?.();
    reader?.terminate();
  }
};

// What the user is asked before a file is loaded.
const QUESTIONS = {
  whose: {
    title: 'Is this your backup?',
    text: 'This file is from an earlier Music Maid, and it doesn’t say whose it is. Load it only if you saved it from this Spotify account. Its songs and decisions replace the ones here, and so do its removed songs and time spent, if it has them. Your listening history and your settings stay as they are.'
  },
  dryRun: {
    title: 'Turn Dry Run off?',
    text: 'Dry Run is on here, and loading this file turns it off. After that, removing a song changes your Spotify library.'
  }
};

export default function SettingsDialog({
  isOpen,
  onOpenChange,
  onSetDefaultPlaylist,
  sortOrder,
  onSortOrderChange
}) {
  const { user: spotifyUser, logout } = useAuth();
  const [playlists, setPlaylists] = useState([]);
  const [selectedDefaultPlaylist, setSelectedDefaultPlaylist] = useState('');
  const [isDryRun, setIsDryRun] = useState(() => getRecord('is_dry_run') === 'true');
  const [removeFromPlaylists, setRemoveFromPlaylists] = useState(() => {
    const saved = getRecord('remove_from_playlists');
    return saved === null ? true : saved === 'true';
  });
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [busy, setBusy] = useState(''); // what is being done with a backup file: until it ends, nothing in the sheet can be pressed, and it stays open
  const [question, setQuestion] = useState(null);
  const sheet = useRef(null);
  useEffect(() => { if (busy) sheet.current?.focus(); }, [busy]); // off the parts that cannot be pressed now

  useEffect(() => {
    if (isOpen) {
      const cachedPlaylists = songStorage.getPlaylists();
      setPlaylists(cachedPlaylists);

      const saved = getRecord('spotify_default_star_playlist');
      if (saved) {
        setSelectedDefaultPlaylist(saved);
      }
    }
  }, [isOpen]);

  const handleDefaultPlaylistChange = async (playlistId) => {
    if (!(await isSaved(setRecord('spotify_default_star_playlist', playlistId)))) return;
    setSelectedDefaultPlaylist(playlistId);
    const playlist = playlists.find((p) => p.id === playlistId);
    if (playlist) {
      onSetDefaultPlaylist?.(playlist);
      toast.success(`Default star playlist set to "${playlist.name}"`);
    }
  };

  const handleDryRunChange = async (checked) => {
    if (!(await isSaved(setRecord('is_dry_run', checked.toString())))) return;
    setIsDryRun(checked);
    toast.success(`Dry run mode ${checked ? 'enabled' : 'disabled'}`);
  };

  const handleRemoveFromPlaylistsChange = async (checked) => {
    if (!(await isSaved(setRecord('remove_from_playlists', checked.toString())))) return;
    setRemoveFromPlaylists(checked);
    toast.success(`Auto-remove from playlists ${checked ? 'enabled' : 'disabled'}`);
  };

  const feedbackUrl = import.meta.env.VITE_FEEDBACK_URL?.trim();

  const handleSendFeedback = () => {
    if (!feedbackMessage.trim()) {
      toast.error('Please enter your feedback');
      return;
    }

    fetch(feedbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: feedbackMessage })
    }).then(res => {
      if (res.ok) {
        toast.success("Feedback sent! Thank you.");
        setFeedbackMessage("");
      } else {
        toast.error("Failed to send feedback. Please try again.");
      }
    }).catch(() => toast.error("Failed to send feedback. Please try again."));
  };

  const handleDownloadBackup = async () => {
    setBusy('Making your backup file. Keep this page open…');
    try {
      const url = URL.createObjectURL(await songStorage.exportBackup());

      const link = document.createElement('a');
      link.href = url;
      link.download = `music-maid-backup-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast.success('Backup file made. Look for it in your downloads.');
    } catch (error) {
      console.error('Download failed:', error);
      toast.error('The backup file could not be made. Please try again.');
    }
    setBusy('');
  };

  const agrees = (about) => new Promise((answer) => setQuestion({ ...QUESTIONS[about], answer }));
  const decide = (isYes) => {
    question.answer(isYes);
    setQuestion(null);
  };

  const handleUploadBackup = async ({ target }) => {
    const [file] = target.files;
    target.value = ''; // so that the same file can be picked again
    if (!file) return;

    setBusy('Loading your backup. Keep this page open…');
    const result = await songStorage.importBackup(await readBackup(file), agrees);
    if (result.success) {
      toast.success('Backup restored successfully');
      setTimeout(() => window.location.reload(), 1000); // the sheet stays open until then
      return;
    }
    if (result.error && !result.isSaid) toast.error(result.error, { duration: 10000 });
    setBusy('');
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => busy || onOpenChange(open)}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Settings" className="text-zinc-400 hover:text-emerald-400 transition-colors">
          <Settings size={20} />
        </Button>
      </DialogTrigger>
      <DialogContent ref={sheet} className={`bg-zinc-900 border-zinc-800 max-w-md max-h-[90vh] overflow-y-auto grid-cols-[minmax(0,1fr)] ${busy && '[&>button]:hidden'}`}>
        <DialogHeader>
          <DialogTitle className="text-white">Settings</DialogTitle>
          <DialogDescription className="text-zinc-400">
            Customize your Music Maid experience
          </DialogDescription>
        </DialogHeader>

        <p role="status" className={busy ? 'sticky top-0 z-10 rounded-lg bg-zinc-800 p-3 text-sm text-white' : 'sr-only'}>{busy}</p>
        {question &&
        <Ask.AlertDialog open onOpenChange={() => decide(false)}>
          <Ask.AlertDialogContent className="bg-zinc-900 border-zinc-800 max-h-[90vh] overflow-y-auto">
            <Ask.AlertDialogTitle className="text-white">{question.title}</Ask.AlertDialogTitle>
            <Ask.AlertDialogDescription className="text-zinc-300">{question.text}</Ask.AlertDialogDescription>
            <Ask.AlertDialogFooter>
              <Ask.AlertDialogCancel className="bg-zinc-800 text-white border-zinc-700 hover:bg-zinc-700">Don’t load it</Ask.AlertDialogCancel>
              <Ask.AlertDialogAction onClick={() => decide(true)} className="bg-emerald-700 text-white hover:bg-emerald-600">Load it</Ask.AlertDialogAction>
            </Ask.AlertDialogFooter>
          </Ask.AlertDialogContent>
        </Ask.AlertDialog>
        }

        <div inert={busy ? '' : undefined} className={`space-y-4 py-4 ${busy && 'opacity-50'}`}>
          {/* User Info */}
          {spotifyUser &&
          <div className="flex items-center gap-3 p-3 bg-zinc-800 rounded-lg border border-zinc-700">
              <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center">
                <User size={18} className="text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{spotifyUser.display_name}</p>
                <p className="text-xs text-zinc-400 truncate">{spotifyUser.email}</p>
              </div>
              <Button
              onClick={async () => {
                await signOut(logout);
                toast.success('Logged out successfully');
                onOpenChange(false);
              }}
              variant="ghost"
              size="sm"
              className="text-zinc-400 hover:text-red-400 transition-colors shrink-0">
                <LogOut size={16} />
              </Button>
            </div>
          }

          {/* Listening history */}
          <div className="space-y-2">
            <Label className="text-zinc-300 text-sm">History</Label>
            {getNewestPlay() && <div className="space-y-1 text-xs text-zinc-400"><HistoryAge /><StorageAnswer /></div>}
            <Button asChild variant="outline" className="w-full bg-zinc-800 border-zinc-700 text-white hover:bg-zinc-700">
              <Link to={createPageUrl('LoadHistory')}>{getNewestPlay() ? 'Reload' : 'Load history'}</Link>
            </Button>
          </div>

          {/* Backup & Restore */}
          <div className="space-y-2">
            <Label className="text-zinc-300 text-sm">Backup & Restore</Label>
            <div className="flex gap-2">
              <Button
              onClick={handleDownloadBackup}
              variant="outline"
              className="flex-1 bg-zinc-800 border-zinc-700 text-white hover:bg-zinc-700">

                <Download size={16} className="mr-2" />
                Download Backup
              </Button>

              <label className="flex-1 cursor-pointer">
                <input
                type="file"
                accept=".json"
                onChange={handleUploadBackup}
                className="hidden" />

                <span className="inline-flex w-full items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-700 disabled:pointer-events-none disabled:opacity-50 border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 h-9 px-3 text-white">
                  <Upload size={16} className="mr-2" />
                  Restore
                </span>
              </label>
            </div>
            <p className="text-xs text-zinc-500">Your backup is your whole Music Maid: songs, decisions, removed songs, time spent, settings and listening history. It doesn’t hold the music itself.</p>
          </div>

          {/* Sort Order */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <ArrowUpDown size={16} className="text-zinc-400" />
              <Label className="text-zinc-300 text-sm">Review Order</Label>
            </div>
            <Select value={sortOrder} onValueChange={onSortOrderChange}>
              <SelectTrigger className="bg-zinc-800 border-zinc-700 text-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-zinc-800 border-zinc-700 text-white">
                <SelectItem value="liked-asc" className="text-white focus:bg-zinc-700 focus:text-white">
                  Newest like first
                </SelectItem>
                <SelectItem value="liked-desc" className="text-white focus:bg-zinc-700 focus:text-white">
                  Loaded songs in reverse
                </SelectItem>
                <SelectItem value="title-asc" className="text-white focus:bg-zinc-700 focus:text-white">
                  Title — A → Z
                </SelectItem>
                <SelectItem value="artist-asc" className="text-white focus:bg-zinc-700 focus:text-white">
                  Artist — A → Z
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-zinc-500">Order in which songs appear for review</p>
          </div>

          {/* Default Playlist */}
          <div className="space-y-2">
            <Label className="text-zinc-300 text-sm">Default Star Playlist</Label>
            <div className="space-y-2 max-h-48 overflow-y-auto bg-zinc-800/50 border border-zinc-700 rounded-lg p-3">
              {playlists.length === 0 ?
              <p className="text-xs text-zinc-500">No playlists found</p> :

              playlists.map((playlist) => {
                const isSelected = selectedDefaultPlaylist === playlist.id;
                return (
                  <div
                  key={playlist.id}
                  onClick={() => handleDefaultPlaylistChange(playlist.id)}
                  className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all ${
                  isSelected ?
                  'bg-gradient-to-r from-emerald-500/20 to-teal-500/20 border-2 border-emerald-500/50' :
                  'bg-zinc-800/50 border-2 border-zinc-700/50 hover:border-zinc-600 hover:bg-zinc-700/50'}`
                  }>

                      <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-all ${
                    isSelected ?
                    'border-emerald-500 bg-emerald-500' :
                    'border-zinc-600'}`
                    }>
                        {isSelected &&
                      <div className="w-1.5 h-1.5 rounded-full bg-white" />
                      }
                      </div>
                      <span className="text-white text-sm flex-1">
                        {playlist.name}
                      </span>
                    </div>);

              })
              }
            </div>
            <p className="text-xs text-zinc-500">Tap star to quick add, long press for more options</p>
          </div>

          {/* Dry Run */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CloudOff size={16} className="text-zinc-400" />
              <Label className="text-zinc-300 text-sm">Dry Run Mode</Label>
            </div>
            <Switch
            checked={isDryRun}
            onCheckedChange={handleDryRunChange} />

          </div>
          <p className="text-xs text-zinc-500 -mt-2">Test without making changes to Spotify</p>

          {/* Remove from Playlists */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Label className="text-zinc-300 text-sm">Remove from playlists</Label>
            </div>
            <Switch
            checked={removeFromPlaylists}
            onCheckedChange={handleRemoveFromPlaylistsChange} />

          </div>
          <p className="text-xs text-zinc-500 -mt-2">Auto-remove songs from playlists when removing from library</p>

          {/* Feedback */}
          {feedbackUrl &&
          <div className="space-y-2">
            <Label className="text-zinc-300 text-sm">Send Feedback</Label>
            <Textarea
            placeholder="Share your thoughts or report issues..."
            value={feedbackMessage}
            onChange={(e) => setFeedbackMessage(e.target.value)}
            className="bg-zinc-800 border-zinc-700 text-white text-sm min-h-[80px]" />

            <Button
            onClick={handleSendFeedback}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white text-sm">

              Send Feedback
            </Button>
          </div>
          }

          {/* Privacy Policy */}
          <div className="text-xs text-zinc-500 space-y-2 pt-2 border-t border-zinc-800">
            <div className="flex items-center gap-1 text-zinc-300 font-semibold">
              <Book size={14} />
              <span>Privacy Policy</span>
            </div>
            <p className="leading-relaxed">
              This app processes all Spotify data locally in your browser. We do not store your personal information,
              liked songs, or playlists on our servers. Authentication uses Spotify's secure OAuth flow.
              Tokens are stored only in your browser's local storage.
              Text you type into the feedback box goes to Formspree only when you press Send.
            </p>
          </div>

          {/* Made by */}
          <div className="text-center text-xs text-zinc-500 pt-2 border-t border-zinc-800">
            Made by{' '}
            <a href="https://danielrudaev.com" target="_blank" rel="noopener noreferrer"
               className="text-zinc-400 hover:text-white transition-colors underline">
              Daniel Rudaev
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>);

}