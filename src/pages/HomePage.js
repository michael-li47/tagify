import { useEffect, useRef, useState } from 'react';
import spotify from '../api/spotify';

// Proof that the token works end to end, not the library sync: only the first
// page of saved tracks is fetched and `next` is deliberately never followed.
// Full paging is FE #20 (resumable sync).
function HomePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  // StrictMode runs mount effects twice in development; a ref (not state)
  // survives the double invoke so each endpoint is requested once. There is
  // no cancelled flag on purpose: the guarded second run would never refetch,
  // so cancelling in cleanup would discard the only response.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    Promise.all([
      spotify.get('/me'),
      // Saved tracks default to 20 and cap at 50 per call.
      spotify.get('/me/tracks', { params: { limit: 50 } }),
      spotify.get('/me/playlists'),
    ])
      .then(([me, tracks, playlists]) => {
        setData({
          profile: me.data,
          tracks: tracks.data,
          playlists: playlists.data,
        });
      })
      .catch((err) => {
        setError(err?.message || 'Request failed');
      });
  }, []);

  if (error) {
    return <div>Failed to load your Spotify data: {error}</div>;
  }
  if (!data) {
    return <div>Loading…</div>;
  }

  const { profile, tracks, playlists } = data;

  return (
    <div>
      <h1>Home Page</h1>
      <p>Signed in as {profile.display_name || profile.id}</p>

      <h2>Saved tracks</h2>
      <p>Total saved tracks: {tracks.total}</p>
      <ul>
        {/* A saved-tracks entry can carry track: null when the track is no
            longer available in the market. Rendering it would read .id off
            null and white-screen the page. */}
        {tracks.items
          .filter((item) => item.track)
          .map(({ track }) => (
            <li key={track.id}>
              {track.name} - {track.artists.map((a) => a.name).join(', ')}
            </li>
          ))}
      </ul>

      <h2>Playlists</h2>
      <ul>
        {playlists.items.map((playlist) => (
          <li key={playlist.id}>{playlist.name}</li>
        ))}
      </ul>
    </div>
  );
}

export default HomePage;
