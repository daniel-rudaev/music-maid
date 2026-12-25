// Spotify API client - receives token as dependency
// No direct localStorage access. A write reads the Dry Run switch from the database as it goes out

import { readSaved } from '../storage/recordStore';

const API = 'https://api.spotify.com/v1';

// The grant goes to the platform's API alone. Text that is no address is not the platform's.
const isPlatform = (url) => {
  try {
    return new URL(url).origin === new URL(API).origin;
  } catch {
    return false;
  }
};

// Hands over the grant only while Dry Run is off in every tab. The stop it throws carries the line for the user.
// A switch that cannot be read hands over nothing.
const unlessDryRun = async (accessToken) => {
  if ((await readSaved('is_dry_run')) !== 'true') return accessToken;
  throw Object.assign(new Error('Dry Run is on, so this stopped before it was done. To finish it, turn off Dry Run Mode in Settings and try again.'), { dryRun: true });
};

// The one way a write is sent: the switch is read as it goes out, and again before its retry with a renewed grant.
const write = async (url, accessToken, onTokenRefresh, options) =>
spotifyApi.fetchWithAuth(url, await unlessDryRun(accessToken), onTokenRefresh && (() => onTokenRefresh().then(unlessDryRun)), options);

// One call that must succeed; `what` names it in the error.
async function send(what, url, accessToken, onTokenRefresh, options) {
  const response = await (options ? write : spotifyApi.fetchWithAuth)(url, accessToken, onTokenRefresh, options); // only a write has options
  if (!response.ok) throw new Error(`Failed to ${what}: ${response.status}`);
  return response.json();
}

// A playlist entry's track: under `item`, or under that field's older name, `track`.
const trackOf = (entry) => entry.item ?? entry.track;

export const spotifyApi = {
  // Fetch with automatic token refresh
  async fetchWithAuth(url, accessToken, onTokenRefresh, options = {}) {
    // Only a list's next page is an address the app did not write itself, so the line for the user speaks of a list.
    if (!isPlatform(url)) throw new Error('A list from Spotify could not be read to its end.');

    const response = await fetch(url, {
      ...options,
      headers: {
        ...options.headers,
        Authorization: `Bearer ${accessToken}`
      }
    });

    // Token expired, trigger refresh
    if (response.status === 401 && onTokenRefresh) {
      const newToken = await onTokenRefresh();

      // Retry with new token
      const retryResponse = await fetch(url, {
        ...options,
        headers: {
          ...options.headers,
          Authorization: `Bearer ${newToken}`
        }
      });

      return retryResponse;
    }

    return response;
  },

  // Get current user profile
  async getUser(accessToken, onTokenRefresh) {
    const response = await spotifyApi.fetchWithAuth(
      'https://api.spotify.com/v1/me',
      accessToken,
      onTokenRefresh
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch user: ${response.status}`);
    }

    return response.json();
  },

  // Get liked songs with pagination
  async getLikedSongs(accessToken, onTokenRefresh, limit = 50, offset = 0) {
    const response = await spotifyApi.fetchWithAuth(
      `https://api.spotify.com/v1/me/tracks?limit=${limit}&offset=${offset}`,
      accessToken,
      onTokenRefresh
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch liked songs: ${response.status}`);
    }

    return response.json();
  },

  // Remove track from liked songs
  async removeLikedTrack(accessToken, onTokenRefresh, trackId) {
    const response = await write(
      `https://api.spotify.com/v1/me/library?uris=${encodeURIComponent(`spotify:track:${trackId}`)}`,
      accessToken,
      onTokenRefresh,
      { method: 'DELETE' }
    );

    if (!response.ok) {
      throw new Error(`Failed to remove track: ${response.status}`);
    }

    return response;
  },

  // Add track to liked songs
  async addLikedTrack(accessToken, onTokenRefresh, trackId) {
    const response = await write(
      `https://api.spotify.com/v1/me/library?uris=${encodeURIComponent(`spotify:track:${trackId}`)}`,
      accessToken,
      onTokenRefresh,
      { method: 'PUT' }
    );

    if (!response.ok) {
      throw new Error(`Failed to add track: ${response.status}`);
    }

    return response;
  },

  // Is the track in liked songs now
  async isTrackLiked(accessToken, onTokenRefresh, trackId) {
    const uri = encodeURIComponent(`spotify:track:${trackId}`);
    return (await send('check liked songs', `${API}/me/library/contains?uris=${uri}`, accessToken, onTokenRefresh))[0];
  },

  // Make a private playlist
  createPlaylist(accessToken, onTokenRefresh, name) {
    return send('create playlist', `${API}/me/playlists`, accessToken, onTokenRefresh, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, public: false })
    });
  },

  // Get user's playlists
  async getUserPlaylists(accessToken, onTokenRefresh) {
    const allPlaylists = [];
    let url = 'https://api.spotify.com/v1/me/playlists?limit=50';

    while (url) {
      const response = await spotifyApi.fetchWithAuth(url, accessToken, onTokenRefresh);

      if (!response.ok) {
        throw new Error(`Failed to fetch playlists: ${response.status}`);
      }

      const data = await response.json();
      allPlaylists.push(...data.items);
      url = data.next;
    }

    return allPlaylists;
  },

  // Get playlist tracks (just IDs for caching)
  async getPlaylistTracks(accessToken, onTokenRefresh, playlistId) {
    const allTracks = [];
    let url = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=100&fields=items(item(id),track(id)),next`;

    while (url) {
      const response = await spotifyApi.fetchWithAuth(url, accessToken, onTokenRefresh);

      if (!response.ok) {
        throw new Error(`Failed to fetch playlist tracks: ${response.status}`);
      }

      const data = await response.json();
      const trackIds = data.items.
      map((entry) => trackOf(entry)?.id).
      filter(Boolean);
      allTracks.push(...trackIds);
      url = data.next;
    }

    return allTracks;
  },

  // Get playlist tracks with what a list row shows
  async getPlaylistSongs(accessToken, onTokenRefresh, playlistId) {
    const songs = [];
    const shown = '(id,uri,name,artists(name),album(images))';
    let url = `${API}/playlists/${playlistId}/items?limit=100&fields=items(added_at,item${shown},track${shown}),next`;

    while (url) {
      const data = await send('fetch playlist songs', url, accessToken, onTokenRefresh);
      const entries = data.items.map((entry) => ({ added_at: entry.added_at, track: trackOf(entry) }));
      songs.push(...entries.filter(({ track }) => track?.id).map(({ added_at, track }) => ({
        spotify_id: track.id,
        spotify_uri: track.uri,
        title: track.name,
        artist: track.artists?.map((a) => a.name).join(', '),
        cover_url: track.album?.images?.[0]?.url,
        timestamp: added_at
      })));
      url = data.next;
    }

    return songs;
  },

  // Add track to playlist
  async addTrackToPlaylist(accessToken, onTokenRefresh, playlistId, trackUri) {
    const response = await write(
      `https://api.spotify.com/v1/playlists/${playlistId}/items`,
      accessToken,
      onTokenRefresh,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uris: [trackUri] })
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to add track to playlist: ${response.status}`);
    }

    return response.json();
  },

  // Remove track from playlist
  async removeTrackFromPlaylist(accessToken, onTokenRefresh, playlistId, trackUri) {
    const response = await write(
      `https://api.spotify.com/v1/playlists/${playlistId}/items`,
      accessToken,
      onTokenRefresh,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ uri: trackUri }] })
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to remove track from playlist: ${response.status}`);
    }

    return response;
  }
};