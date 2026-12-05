import React from 'react';
import axios from 'axios';
import { renderHook, waitFor, act } from '@testing-library/react';
import { SpotifyAuthProvider, useSpotifyAuth } from '../../app/auth/useSpotifyAuth';

jest.mock('axios');

// The jsdom bundled with jest 27 (pinned by react-scripts 5.0.1) provides
// neither crypto.getRandomValues nor crypto.subtle. Expose Node's WebCrypto.
//
// Temporary. The Vite/Vitest migration removes the need for it — see FE #18.
const { webcrypto } = require('crypto');

Object.defineProperty(global, 'crypto', {
  value: webcrypto,
  configurable: true,
});

const wrapper = ({ children }) => (
  <SpotifyAuthProvider>{children}</SpotifyAuthProvider>
);

const AUTH_KEYS = [
  'tagify.pkce_verifier',
  'tagify.auth_state',
  'tagify.access_token',
  'tagify.refresh_token',
  'tagify.expires_at',
];

const originalLocation = window.location;
let assign;

beforeEach(() => {
  sessionStorage.clear();
  axios.post.mockReset();
  assign = jest.fn();
  // jsdom will not let window.location be assigned to; replace it wholesale.
  delete window.location;
  window.location = { assign };
});

afterEach(() => {
  window.location = originalLocation;
});

function storeSession({ token, refresh, expiresAt }) {
  if (token) sessionStorage.setItem('tagify.access_token', token);
  if (refresh) sessionStorage.setItem('tagify.refresh_token', refresh);
  sessionStorage.setItem('tagify.expires_at', String(expiresAt));
}

async function renderSettled() {
  const hook = renderHook(() => useSpotifyAuth(), { wrapper });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

describe('restoring a session on mount', () => {
  it('stays authenticated after a reload with a valid token, without a network call', async () => {
    storeSession({
      token: 'valid-token',
      refresh: 'r1',
      expiresAt: Date.now() + 3600 * 1000,
    });

    const { result } = await renderSettled();

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.token).toBe('valid-token');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('refreshes an expired token and ends authenticated', async () => {
    storeSession({
      token: 'old-token',
      refresh: 'r1',
      expiresAt: Date.now() - 1000,
    });
    axios.post.mockResolvedValue({
      data: { access_token: 'new-token', expires_in: 3600 },
    });

    const { result } = await renderSettled();

    expect(axios.post).toHaveBeenCalledTimes(1);
    const body = axios.post.mock.calls[0][1];
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('r1');
    expect(body.has('client_secret')).toBe(false);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.token).toBe('new-token');
    expect(sessionStorage.getItem('tagify.access_token')).toBe('new-token');
  });

  it('replaces the stored refresh token when Spotify rotates it', async () => {
    storeSession({ token: 'old', refresh: 'r1', expiresAt: Date.now() - 1000 });
    axios.post.mockResolvedValue({
      data: { access_token: 'new', refresh_token: 'r2', expires_in: 3600 },
    });

    await renderSettled();

    expect(sessionStorage.getItem('tagify.refresh_token')).toBe('r2');
  });

  it('keeps the existing refresh token when the response carries none', async () => {
    storeSession({ token: 'old', refresh: 'r1', expiresAt: Date.now() - 1000 });
    axios.post.mockResolvedValue({
      data: { access_token: 'new', expires_in: 3600 },
    });

    await renderSettled();

    expect(sessionStorage.getItem('tagify.refresh_token')).toBe('r1');
  });

  it('is unauthenticated, not loading, and has no error with nothing stored', async () => {
    const { result } = await renderSettled();

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.error).toBeNull();
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('surfaces an error and stops loading when the refresh fails', async () => {
    storeSession({ token: 'old', refresh: 'r1', expiresAt: Date.now() - 1000 });
    axios.post.mockRejectedValue({
      response: { data: { error_description: 'Refresh token revoked' } },
    });

    const { result } = await renderSettled();

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.error).toBe('Refresh token revoked');
  });

  it('clears the dead token keys when the refresh fails', async () => {
    storeSession({ token: 'old', refresh: 'r1', expiresAt: Date.now() - 1000 });
    axios.post.mockRejectedValue({
      response: { data: { error_description: 'Refresh token revoked' } },
    });

    await renderSettled();

    expect(sessionStorage.getItem('tagify.access_token')).toBeNull();
    expect(sessionStorage.getItem('tagify.refresh_token')).toBeNull();
    expect(sessionStorage.getItem('tagify.expires_at')).toBeNull();
  });

  // A refresh that never got an answer says nothing about the refresh token.
  // Dropping it here would force a full re-login over a transient blip, so it
  // survives - but the access token that sent us down this path is expired and
  // must not be left for the Bearer interceptor to pick up.
  it('keeps the refresh token when the refresh fails without a response', async () => {
    storeSession({ token: 'old', refresh: 'r1', expiresAt: Date.now() - 1000 });
    axios.post.mockRejectedValue(new Error('Network Error'));

    await renderSettled();

    expect(sessionStorage.getItem('tagify.refresh_token')).toBe('r1');
    expect(sessionStorage.getItem('tagify.access_token')).toBeNull();
    expect(sessionStorage.getItem('tagify.expires_at')).toBeNull();
  });
});

describe('handleCallback', () => {
  beforeEach(() => {
    sessionStorage.setItem('tagify.pkce_verifier', 'the-verifier');
    sessionStorage.setItem('tagify.auth_state', 'the-state');
  });

  it('sets error and makes no token request on a state mismatch', async () => {
    const { result } = await renderSettled();

    let ok;
    await act(async () => {
      ok = await result.current.handleCallback('code', 'forged-state');
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBeTruthy();
    expect(result.current.isAuthenticated).toBe(false);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('stores the tokens and expiry, and clears the verifier, on success', async () => {
    axios.post.mockResolvedValue({
      data: { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 },
    });
    const { result } = await renderSettled();

    const before = Date.now();
    let ok;
    await act(async () => {
      ok = await result.current.handleCallback('the-code', 'the-state');
    });
    const after = Date.now();

    expect(ok).toBe(true);
    expect(result.current.isAuthenticated).toBe(true);
    expect(sessionStorage.getItem('tagify.access_token')).toBe('tok');
    expect(sessionStorage.getItem('tagify.refresh_token')).toBe('ref');
    const expiresAt = Number(sessionStorage.getItem('tagify.expires_at'));
    expect(expiresAt).toBeGreaterThanOrEqual(before + 3600 * 1000);
    expect(expiresAt).toBeLessThanOrEqual(after + 3600 * 1000);
    expect(sessionStorage.getItem('tagify.pkce_verifier')).toBeNull();
    expect(sessionStorage.getItem('tagify.auth_state')).toBeNull();
  });

  it('sends code_verifier and no client_secret in the token request body', async () => {
    axios.post.mockResolvedValue({
      data: { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 },
    });
    const { result } = await renderSettled();

    await act(async () => {
      await result.current.handleCallback('the-code', 'the-state');
    });

    const [url, body, config] = axios.post.mock.calls[0];
    expect(url).toBe('https://accounts.spotify.com/api/token');
    expect(config.headers['Content-Type']).toBe(
      'application/x-www-form-urlencoded'
    );
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('the-code');
    expect(body.get('code_verifier')).toBe('the-verifier');
    expect(body.has('redirect_uri')).toBe(true);
    expect(body.has('client_id')).toBe(true);
    expect(body.has('client_secret')).toBe(false);
    expect(body.toString()).not.toMatch(/client_secret/);
  });

  it('surfaces an error when the exchange fails', async () => {
    axios.post.mockRejectedValue({
      response: { data: { error_description: 'Invalid authorization code' } },
    });
    const { result } = await renderSettled();

    let ok;
    await act(async () => {
      ok = await result.current.handleCallback('bad-code', 'the-state');
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBe('Invalid authorization code');
    expect(result.current.isAuthenticated).toBe(false);
    expect(sessionStorage.getItem('tagify.access_token')).toBeNull();
  });
});

describe('logout', () => {
  it('clears the five auth keys and leaves other entries alone', async () => {
    storeSession({
      token: 'valid-token',
      refresh: 'r1',
      expiresAt: Date.now() + 3600 * 1000,
    });
    sessionStorage.setItem('tagify.pkce_verifier', 'v');
    sessionStorage.setItem('tagify.auth_state', 's');
    sessionStorage.setItem('unrelated', 'keep-me');
    const { result } = await renderSettled();
    expect(result.current.isAuthenticated).toBe(true);

    act(() => {
      result.current.logout();
    });

    AUTH_KEYS.forEach((key) => expect(sessionStorage.getItem(key)).toBeNull());
    expect(sessionStorage.getItem('unrelated')).toBe('keep-me');
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('is not undone by a refresh that resolves after it', async () => {
    storeSession({ token: 'old', refresh: 'r1', expiresAt: Date.now() - 1000 });
    let resolveRefresh;
    axios.post.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      })
    );
    const hook = renderHook(() => useSpotifyAuth(), { wrapper });
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));

    act(() => {
      hook.result.current.logout();
    });
    await act(async () => {
      resolveRefresh({
        data: { access_token: 'new', refresh_token: 'r2', expires_in: 3600 },
      });
    });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));

    AUTH_KEYS.forEach((key) => expect(sessionStorage.getItem(key)).toBeNull());
    expect(hook.result.current.isAuthenticated).toBe(false);
  });
});

describe('login', () => {
  it('persists verifier and state, then redirects with an S256 challenge', async () => {
    const { result } = await renderSettled();

    await act(async () => {
      await result.current.login();
    });

    const verifier = sessionStorage.getItem('tagify.pkce_verifier');
    const state = sessionStorage.getItem('tagify.auth_state');
    expect(verifier).toBeTruthy();
    expect(state).toBeTruthy();

    expect(assign).toHaveBeenCalledTimes(1);
    const url = new URL(assign.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(
      'https://accounts.spotify.com/authorize'
    );
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('code_challenge')).not.toBe(verifier);
    expect(url.searchParams.get('state')).toBe(state);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toContain('user-library-read');
    expect(url.searchParams.has('client_secret')).toBe(false);
  });
});

describe('a concurrent restore, as React StrictMode produces', () => {
  it('issues a single refresh request when two restores race', async () => {
    storeSession({
      token: 'stale',
      refresh: 'refresh-1',
      expiresAt: Date.now() - 1000,
    });
    axios.post.mockResolvedValue({
      data: {
        access_token: 'fresh',
        refresh_token: 'refresh-2',
        expires_in: 3600,
      },
    });

    // StrictMode runs mount effects twice in development. Spotify rotates
    // refresh tokens, so a second request carrying the consumed one would come
    // back invalid_grant and fail a reload that should have just worked.
    const first = renderHook(() => useSpotifyAuth(), { wrapper });
    const second = renderHook(() => useSpotifyAuth(), { wrapper });

    await waitFor(() => expect(first.result.current.loading).toBe(false));
    await waitFor(() => expect(second.result.current.loading).toBe(false));

    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(first.result.current.token).toBe('fresh');
    expect(second.result.current.token).toBe('fresh');
    expect(first.result.current.error).toBeNull();
    expect(second.result.current.error).toBeNull();
  });
});

describe('a dead session on mount', () => {
  it('clears the stale token keys', async () => {
    storeSession({ token: 'expired', expiresAt: Date.now() - 1000 });

    const { result } = await renderSettled();

    expect(result.current.isAuthenticated).toBe(false);
    expect(sessionStorage.getItem('tagify.access_token')).toBeNull();
    expect(sessionStorage.getItem('tagify.expires_at')).toBeNull();
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('keeps the verifier and state waiting mid-login round-trip', async () => {
    // On /callback the provider mounts with no token at all, but with the
    // verifier and state it will need a moment later. Clearing those here
    // would break every login.
    sessionStorage.setItem('tagify.pkce_verifier', 'verifier-abc');
    sessionStorage.setItem('tagify.auth_state', 'state-abc');

    await renderSettled();

    expect(sessionStorage.getItem('tagify.pkce_verifier')).toBe('verifier-abc');
    expect(sessionStorage.getItem('tagify.auth_state')).toBe('state-abc');
  });
});
