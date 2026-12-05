import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import axios from 'axios';
import { generateCodeVerifier, generateCodeChallenge } from './pkce';
import {
  CLIENT_ID,
  REDIRECT_URI,
  SPOTIFY_RESPONSE_TYPE,
  SPOTIFY_SCOPE,
} from '../constants/SpotifyConstants';

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

// sessionStorage survives the redirect round-trip and a reload but clears on
// tab close: a smaller XSS blast radius than localStorage, at the cost of a
// re-login per tab.
const KEY_VERIFIER = 'tagify.pkce_verifier';
const KEY_STATE = 'tagify.auth_state';
const KEY_ACCESS_TOKEN = 'tagify.access_token';
const KEY_REFRESH_TOKEN = 'tagify.refresh_token';
const KEY_EXPIRES_AT = 'tagify.expires_at';

const ALL_KEYS = [
  KEY_VERIFIER,
  KEY_STATE,
  KEY_ACCESS_TOKEN,
  KEY_REFRESH_TOKEN,
  KEY_EXPIRES_AT,
];

// The token keys alone. Clearing a dead session must NOT take the verifier and
// state with it: on /callback the provider mounts with no token but with both
// of those waiting to be used, and wiping them there breaks every login.
const TOKEN_KEYS = [KEY_ACCESS_TOKEN, KEY_REFRESH_TOKEN, KEY_EXPIRES_AT];

// Exported for the Bearer interceptor in src/app/api/spotify.js (#15). That
// is not a React component, so it reads the token from storage rather than from
// context - which is safe only because a dead session clears these keys above.
export const ACCESS_TOKEN_KEY = KEY_ACCESS_TOKEN;

// Treat a token this close to expiry as already expired.
const EXPIRY_SKEW_MS = 60 * 1000;

const SpotifyAuthContext = createContext(null);

function errorMessage(err) {
  const data = err && err.response && err.response.data;
  if (data && (data.error_description || data.error)) {
    return data.error_description || data.error;
  }
  return (err && err.message) || 'Authentication failed';
}

function postToken(params) {
  return axios.post(TOKEN_URL, new URLSearchParams(params), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
}

// Persists a token response. Spotify rotates refresh tokens: keep the existing
// one when the response does not carry a new one.
function storeTokens(data) {
  sessionStorage.setItem(KEY_ACCESS_TOKEN, data.access_token);
  if (data.refresh_token) {
    sessionStorage.setItem(KEY_REFRESH_TOKEN, data.refresh_token);
  }
  sessionStorage.setItem(
    KEY_EXPIRES_AT,
    String(Date.now() + data.expires_in * 1000)
  );
  return data.access_token;
}

function clearAuthKeys() {
  ALL_KEYS.forEach((key) => sessionStorage.removeItem(key));
}

function clearTokenKeys() {
  TOKEN_KEYS.forEach((key) => sessionStorage.removeItem(key));
}

// The access token and its expiry, without the refresh token. Used when a
// refresh fails for a reason that says nothing about whether the refresh token
// is still good - a network error, say. The access token that got us here is
// known-expired either way, so it must not stay for the Bearer interceptor to
// find; the refresh token is the only route back, so it is kept.
function clearStaleAccessToken() {
  [KEY_ACCESS_TOKEN, KEY_EXPIRES_AT].forEach((key) =>
    sessionStorage.removeItem(key)
  );
}

// Single-flight. React StrictMode runs mount effects twice in development, so
// two restores race on the same refresh token - and Spotify rotates refresh
// tokens, so whichever request lost would send an already-consumed one and come
// back invalid_grant, failing a reload that should have just worked. Callers
// share one request instead.
let inFlightRefresh = null;

// Bumped by logout. A refresh that started under an older generation was
// cancelled: it must not write tokens back into the storage logout just
// cleared, so it resolves to null instead of storing.
let refreshGeneration = 0;

function cancelInFlightRefresh() {
  refreshGeneration += 1;
  inFlightRefresh = null;
}

function requestRefresh(refreshToken) {
  if (!inFlightRefresh) {
    const generation = refreshGeneration;
    const request = postToken({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: CLIENT_ID,
    })
      .then((response) =>
        generation === refreshGeneration ? storeTokens(response.data) : null
      )
      .finally(() => {
        // Only clear our own entry: after a logout a newer refresh may own it.
        if (inFlightRefresh === request) inFlightRefresh = null;
      });
    inFlightRefresh = request;
  }
  return inFlightRefresh;
}

export function SpotifyAuthProvider({ children }) {
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Resolve the stored session once on mount.
  useEffect(() => {
    let cancelled = false;

    async function restore() {
      try {
        const stored = sessionStorage.getItem(KEY_ACCESS_TOKEN);
        const expiresAt = Number(sessionStorage.getItem(KEY_EXPIRES_AT));
        const refreshToken = sessionStorage.getItem(KEY_REFRESH_TOKEN);

        if (stored && expiresAt - EXPIRY_SKEW_MS > Date.now()) {
          if (!cancelled) setToken(stored);
        } else if (refreshToken) {
          const refreshed = await requestRefresh(refreshToken);
          if (!cancelled) setToken(refreshed);
        } else {
          // Dead session. Drop the stale token keys so nothing downstream -
          // the Bearer interceptor of #15 above all - reads an expired token
          // back out of storage and sends it.
          clearTokenKeys();
        }
      } catch (err) {
        // Clear regardless of `cancelled`: storage is global, not component
        // state. How much to clear depends on who refused.
        //
        // `err.response` present means Spotify answered and rejected the
        // refresh token - the session is genuinely dead, so all three keys go,
        // for the same reason as the dead-session branch above.
        //
        // No `err.response` means the request never got an answer (offline,
        // DNS, CORS). The refresh token may well still be valid, and wiping it
        // would force a full re-login over a blip, so only the known-expired
        // access token and its expiry go. The next mount retries the refresh.
        if (err && err.response) {
          clearTokenKeys();
        } else {
          clearStaleAccessToken();
        }
        if (!cancelled) {
          setToken(null);
          setError(errorMessage(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    restore();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async () => {
    setError(null);
    try {
      const verifier = generateCodeVerifier();
      const challenge = await generateCodeChallenge(verifier);
      const state = generateCodeVerifier(43);

      sessionStorage.setItem(KEY_VERIFIER, verifier);
      sessionStorage.setItem(KEY_STATE, state);

      const params = new URLSearchParams({
        client_id: CLIENT_ID,
        response_type: SPOTIFY_RESPONSE_TYPE,
        redirect_uri: REDIRECT_URI,
        scope: SPOTIFY_SCOPE,
        code_challenge_method: 'S256',
        code_challenge: challenge,
        state,
      });
      window.location.assign(`${AUTHORIZE_URL}?${params.toString()}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  const logout = useCallback(() => {
    cancelInFlightRefresh();
    clearAuthKeys();
    setToken(null);
    setError(null);
  }, []);

  // Resolves true on success, false on failure (with `error` set).
  const handleCallback = useCallback(async (code, returnedState) => {
    setError(null);
    const expectedState = sessionStorage.getItem(KEY_STATE);
    const verifier = sessionStorage.getItem(KEY_VERIFIER);

    // CSRF check: the state we sent must come back unchanged.
    if (!expectedState || returnedState !== expectedState) {
      setError('Authorization state mismatch');
      return false;
    }
    if (!verifier) {
      setError('Missing PKCE code verifier');
      return false;
    }

    try {
      // No client_secret: PKCE replaces it, and none exists in the browser.
      const response = await postToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        code_verifier: verifier,
      });
      const accessToken = storeTokens(response.data);
      sessionStorage.removeItem(KEY_VERIFIER);
      sessionStorage.removeItem(KEY_STATE);
      setToken(accessToken);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }, []);

  const value = useMemo(
    () => ({
      token,
      isAuthenticated: Boolean(token),
      loading,
      error,
      login,
      logout,
      handleCallback,
    }),
    [token, loading, error, login, logout, handleCallback]
  );

  return (
    <SpotifyAuthContext.Provider value={value}>
      {children}
    </SpotifyAuthContext.Provider>
  );
}

export function useSpotifyAuth() {
  const context = useContext(SpotifyAuthContext);
  if (!context) {
    throw new Error('useSpotifyAuth must be used within a SpotifyAuthProvider');
  }
  return context;
}
