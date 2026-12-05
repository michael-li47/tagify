// constants/SpotifyConstants.js

export const CLIENT_ID = process.env.REACT_APP_SPOTIFY_CLIENT_ID;

// Spotify banned http://localhost redirect URIs in April 2025. The loopback
// literal is required, and must match the dashboard registration exactly.
export const FRONTEND_URI = "http://127.0.0.1:3000";
export const REDIRECT_URI = `${FRONTEND_URI}/callback`;

export const SPOTIFY_RESPONSE_TYPE = "code";

// Space-joined, not pre-encoded: callers percent-encode at the point of use.
// playlist-modify-private is deliberately absent — it arrives in Phase 6, with
// the first code that actually writes. user-library-modify was dropped; nothing
// in this app writes to the library.
export const SPOTIFY_SCOPE = [
  "user-read-private",
  "user-read-email",
  "user-library-read",
  "playlist-read-private",
].join(" ");
