import axios from 'axios';
import { ACCESS_TOKEN_KEY } from '../auth/useSpotifyAuth';

export const SPOTIFY_API_BASE_URL = 'https://api.spotify.com/v1';

// Used when a 429 carries no usable Retry-After.
export const DEFAULT_RETRY_AFTER_SECONDS = 1;

const spotify = axios.create({ baseURL: SPOTIFY_API_BASE_URL });

// Reads from storage rather than context: this module is not a component. That
// is safe because the auth context clears the token keys when a session is dead.
export function attachBearer(config) {
  const token = sessionStorage.getItem(ACCESS_TOKEN_KEY);
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  } else if (config.headers) {
    // A retried config still carries the previous attempt's header; with no
    // token left in storage it must not be sent again.
    delete config.headers.Authorization;
  }
  return config;
}

function readRetryAfterMs(response) {
  const headers = response.headers || {};
  const raw =
    typeof headers.get === 'function'
      ? headers.get('retry-after')
      : headers['retry-after'] ?? headers['Retry-After'];
  const seconds = Number.parseFloat(raw);
  return (Number.isFinite(seconds) && seconds >= 0
    ? seconds
    : DEFAULT_RETRY_AFTER_SECONDS) * 1000;
}

// Spotify returns Retry-After in seconds. Retry once; the marker on the config
// makes a second 429 propagate instead of looping. `retry` re-issues the request.
export function createRetryOn429(retry) {
  return async function retryOn429(error) {
    const { response, config } = error || {};
    if (!response || response.status !== 429 || !config || config.__retried429) {
      throw error;
    }
    config.__retried429 = true;
    await new Promise((resolve) => setTimeout(resolve, readRetryAfterMs(response)));
    return retry(config);
  };
}

spotify.interceptors.request.use(attachBearer);
spotify.interceptors.response.use(
  (response) => response,
  createRetryOn429((config) => spotify.request(config))
);

export default spotify;
