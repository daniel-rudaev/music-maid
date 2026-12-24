// Pure authentication logic - no React, no direct localStorage access
// All state and storage managed externally

import { authStorage } from './authStorage';

// The platform's client id comes from the build-time setting (see .env.example).
// Unset, sign-in is not set up: AuthContext starts no session.
const SPOTIFY_CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID?.trim();
export const isSignInSetUp = Boolean(SPOTIFY_CLIENT_ID);
const REDIRECT_URI = window.location.origin + '/music-maid/';

export const SCOPES = [
'user-library-read',
'user-library-modify',
'user-read-email',
'user-read-private',
'playlist-read-private',
'playlist-modify-public',
'playlist-modify-private',
'streaming',
'user-read-playback-state',
'user-modify-playback-state'].
join(' ');

// Crypto utilities
const generateRandomString = (length) => {
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const values = crypto.getRandomValues(new Uint8Array(length));
  return values.reduce((acc, x) => acc + possible[x % possible.length], '');
};

const sha256 = async (plain) => {
  const encoder = new TextEncoder();
  const data = encoder.encode(plain);
  return window.crypto.subtle.digest('SHA-256', data);
};

const base64encode = (input) => {
  return btoa(String.fromCharCode(...new Uint8Array(input))).
  replace(/=/g, '').
  replace(/\+/g, '-').
  replace(/\//g, '_');
};

export const authService = {
  // Initiate PKCE OAuth flow
  async initiatePKCEFlow() {
    const codeVerifier = generateRandomString(64);
    const hashed = await sha256(codeVerifier);
    const codeChallenge = base64encode(hashed);
    const state = generateRandomString(16);

    authStorage.setCodeVerifier(codeVerifier);
    authStorage.setAuthState(state);

    const params = new URLSearchParams({
      client_id: SPOTIFY_CLIENT_ID,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      state: state,
      scope: SCOPES,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
      show_dialog: 'false'
    });

    window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
  },

  // The platform's return, taken out of the address together with both one-time values, so it is read only once.
  // Its code is null unless it carries the value this browser stored. No return in the address: null, nothing cleared.
  takeReturn() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('code') && !params.has('error')) return null;

    const storedState = authStorage.getAuthState();
    const codeVerifier = authStorage.getCodeVerifier();
    authStorage.setAuthState(null);
    authStorage.setCodeVerifier(null);
    window.history.replaceState({}, document.title, window.location.pathname);
    return { code: storedState && params.get('state') === storedState ? params.get('code') : null, codeVerifier };
  },

  // Exchange authorization code for tokens
  async exchangeCodeForToken({ code, codeVerifier }) {
    if (!code || !codeVerifier) {
      throw new Error('Not a return this browser can take');
    }

    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: SPOTIFY_CLIENT_ID,
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: REDIRECT_URI,
        code_verifier: codeVerifier
      })
    });

    if (!response.ok) {
      throw new Error(`Token exchange failed: ${response.status}`);
    }

    const data = await response.json();

    if (!data.access_token) {
      throw new Error('No access token in response');
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      scopes: data.scope,
      expiresIn: data.expires_in
    };
  },

  // Refresh access token
  async refreshAccessToken() {
    const refreshToken = authStorage.getRefreshToken();

    if (!refreshToken) {
      throw new Error('No refresh token available');
    }

    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: SPOTIFY_CLIENT_ID,
        grant_type: 'refresh_token',
        refresh_token: refreshToken
      })
    });

    if (!response.ok) {
      throw new Error(`Token refresh failed: ${response.status}`);
    }

    const data = await response.json();

    if (!data.access_token) {
      throw new Error('No access token in refresh response');
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      scopes: data.scope,
      expiresIn: data.expires_in
    };
  },

  // Clear all authentication data
  clearAuth() {
    authStorage.clearAll();
  }
};