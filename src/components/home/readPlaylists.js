// The account's own playlists, read from the platform when none are saved here: by Home and by the cards, whichever opens first.

import { isBox } from '@/components/storage/recoveryBox';
import { songStorage } from '@/components/storage/songStorage';

let reading = null; // the read under way: the page that opens meanwhile waits for it, and starts no second one

// Ends once the playlists are saved, or could not be read.
export async function readPlaylists(api, user) {
  if (songStorage.getPlaylists().length > 0) return;
  reading ??= fetchAndCachePlaylists(api, user).finally(() => { reading = null; });
  await reading;
}

async function fetchAndCachePlaylists(api, user) {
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
}
