import React, { createContext, useContext, useState, useEffect } from 'react';
import { toast } from 'sonner';
import { authService, isSignInSetUp } from './authService';
import { authStorage } from './authStorage';
import { spotifyApi } from './spotifyApi';
import { bindAccount, unbindAccount, boundAccount, migrateLegacy, note } from '../storage/recordStore';

const AuthContext = createContext(null);
const NOT_FINISHED = 'Sign-in was not finished. Nothing was changed.';

// Saves a sign-in whole. When the browser refuses a part of it, all it held before is put back, and false is given.
// It never throws: when the browser refuses that too, what had changed may be missing, and the new sign-in is not saved.
const saveSignIn = ({ accessToken, refreshToken, scopes }, user) => {
  let held;
  try {
    held = { ...localStorage };
    authStorage.setTokens(accessToken, refreshToken, scopes);
    if (user) authStorage.setUser(user);
    return true;
  } catch (error) {
    console.error('[AuthProvider] Sign-in not saved:', error);
    if (!held) return false; // nothing was written
    try {
      const changed = Object.keys({ ...held, ...localStorage }).filter((key) => localStorage.getItem(key) !== held[key]);
      changed.forEach((key) => localStorage.removeItem(key));
      changed.filter((key) => key in held).forEach((key) => localStorage.setItem(key, held[key]));
    } catch (refused) {
      console.error('[AuthProvider] Earlier sign-in not put back:', refused);
    }
    return false;
  }
};

// The new sign-in a return gives, saved only once its account is read. null when it gives none: nothing saved changed.
const finishSignIn = async (signInReturn) => {
  try {
    const tokens = await authService.exchangeCodeForToken(signInReturn);
    const user = await spotifyApi.getUser(tokens.accessToken, null);
    return saveSignIn(tokens, user) ? { tokens, user } : null;
  } catch (error) {
    console.error('[AuthProvider] Sign-in not finished:', error);
    return null;
  }
};

export function AuthProvider({ children }) {
  const [state, setState] = useState({
    isAuthenticated: false,
    user: null,
    accessToken: null,
    refreshToken: null,
    loading: true,
    ready: false
  });

  // Initialize auth state on mount
  useEffect(() => {
    initializeAuth();
  }, []);

  // A cross-tab change of the stored user unbinds this tab.
  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key !== 'spotify_user') return;

      let newUser = null;
      try {
        newUser = event.newValue ? JSON.parse(event.newValue) : null;
      } catch {
        newUser = null;
      }

      if ((newUser?.id ?? null) !== boundAccount()) {
        unbindAccount();
        setState({
          isAuthenticated: false,
          user: null,
          accessToken: null,
          refreshToken: null,
          loading: false,
          ready: true
        });
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const initializeAuth = async () => {
    // Sign-in not set up: no session starts; a saved sign-in and the records stay as they are.
    if (!isSignInSetUp) {
      setState((prev) => ({ ...prev, loading: false, ready: true }));
      return;
    }

    // The legacy migration owner: whoever was ALREADY stored before this
    // init touches anything — a restored session's own user, or null for a
    // fresh OAuth callback with no prior stored user.
    const preMigrationStoredUser = authStorage.getUser();

    try {
      // Check for OAuth callback
      const signInReturn = authService.takeReturn();
      const signedIn = signInReturn && (await finishSignIn(signInReturn));

      if (signedIn) {
        // Handle OAuth callback
        console.log('[AuthProvider] Processing OAuth callback');

        const { tokens, user } = signedIn;

        migrateLegacy(preMigrationStoredUser?.id ?? null);
        if (!(await bindAccount(user.id))) return; // let go meanwhile, in another tab

        setState({
          isAuthenticated: true,
          user,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          loading: false,
          ready: true
        });

        console.log('[AuthProvider] OAuth login successful');
      } else {
        // Check for existing tokens
        const accessToken = authStorage.getAccessToken();
        const refreshToken = authStorage.getRefreshToken();
        const user = authStorage.getUser();

        if (accessToken && user) {
          console.log('[AuthProvider] Restoring session from storage');

          migrateLegacy(preMigrationStoredUser?.id ?? null);
          if (!(await bindAccount(user.id))) return; // let go meanwhile, in another tab

          setState({
            isAuthenticated: true,
            user,
            accessToken,
            refreshToken,
            loading: false,
            ready: true
          });
          if (signInReturn) toast.info(NOT_FINISHED, { duration: 10000 });
        } else {
          console.log('[AuthProvider] No existing session');
          setState((prev) => ({ ...prev, loading: false, ready: true, signInNotice: signInReturn && NOT_FINISHED }));
        }
      }
    } catch (error) {
      console.error('[AuthProvider] Initialization error:', error);
      setState((prev) => ({ ...prev, noRecords: true })); // no other screen without the records; the sign-in stays
    }
  };

  const handleTokenRefresh = async () => {
    try {
      console.log('[AuthProvider] Refreshing access token');
      const tokens = await authService.refreshAccessToken();

      note('refused', ['sign-in'], !saveSignIn(tokens)); // refused, the session goes on with the renewed grant

      setState((prev) => ({
        ...prev,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken
      }));

      return tokens.accessToken;
    } catch (error) {
      console.error('[AuthProvider] Token refresh failed:', error);
      // Token refresh failed, logout
      await logout();
      throw error;
    }
  };

  const login = async () => {
    console.log('[AuthProvider] Initiating login');
    await authService.initiatePKCEFlow();
  };

  const logout = async () => {
    console.log('[AuthProvider] Logging out');
    unbindAccount();
    authService.clearAuth();

    setState({
      isAuthenticated: false,
      user: null,
      accessToken: null,
      refreshToken: null,
      loading: false,
      ready: true
    });

    console.log('[AuthProvider] Logout complete');
  };

  // API wrapper methods with token refresh built-in
  const api = {
    hasGrant: (scope) => authStorage.hasScope(scope),
    getUser: () => spotifyApi.getUser(state.accessToken, handleTokenRefresh),
    getLikedSongs: (limit, offset) => spotifyApi.getLikedSongs(state.accessToken, handleTokenRefresh, limit, offset),
    removeLikedTrack: (trackId) => spotifyApi.removeLikedTrack(state.accessToken, handleTokenRefresh, trackId),
    addLikedTrack: (trackId) => spotifyApi.addLikedTrack(state.accessToken, handleTokenRefresh, trackId),
    isTrackLiked: (trackId) => spotifyApi.isTrackLiked(state.accessToken, handleTokenRefresh, trackId),
    createPlaylist: (name) => spotifyApi.createPlaylist(state.accessToken, handleTokenRefresh, name),
    getPlaylistSongs: (playlistId) => spotifyApi.getPlaylistSongs(state.accessToken, handleTokenRefresh, playlistId),
    getUserPlaylists: () => spotifyApi.getUserPlaylists(state.accessToken, handleTokenRefresh),
    getPlaylistTracks: (playlistId) => spotifyApi.getPlaylistTracks(state.accessToken, handleTokenRefresh, playlistId),
    addTrackToPlaylist: (playlistId, trackUri) => spotifyApi.addTrackToPlaylist(state.accessToken, handleTokenRefresh, playlistId, trackUri),
    removeTrackFromPlaylist: (playlistId, trackUri) => spotifyApi.removeTrackFromPlaylist(state.accessToken, handleTokenRefresh, playlistId, trackUri)
  };

  const value = {
    isAuthenticated: state.isAuthenticated,
    user: state.user,
    loading: state.loading,
    ready: state.ready,
    signInNotice: state.signInNotice,
    noRecords: state.noRecords,
    login,
    logout,
    api
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>);

}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}