import React from 'react';
import { render, screen } from '@testing-library/react';
import HomePage from '../../app/pages/HomePage';
import spotify from '../../app/api/spotify';

jest.mock('../../app/api/spotify');

const profile = { id: 'user1', display_name: 'Ada Lovelace' };

// total is deliberately far larger than items.length so the two cannot be
// confused, and next is set so a followed link would be observable.
const tracksPage = {
  total: 1234,
  next: 'https://api.spotify.com/v1/me/tracks?offset=50&limit=50',
  items: [
    {
      added_at: '2024-01-01T00:00:00Z',
      track: { id: 't1', name: 'Song One', artists: [{ name: 'Artist A' }] },
    },
    {
      added_at: '2024-01-02T00:00:00Z',
      track: {
        id: 't2',
        name: 'Song Two',
        artists: [{ name: 'Artist B' }, { name: 'Artist C' }],
      },
    },
    {
      added_at: '2024-01-03T00:00:00Z',
      track: { id: 't3', name: 'Song Three', artists: [{ name: 'Artist D' }] },
    },
  ],
};

const playlistsPage = {
  total: 2,
  items: [
    { id: 'p1', name: 'Road Trip' },
    { id: 'p2', name: 'Focus Mix' },
  ],
};

function mockSuccess() {
  spotify.get.mockImplementation((url) => {
    if (url === '/me') return Promise.resolve({ data: profile });
    if (url === '/me/tracks') return Promise.resolve({ data: tracksPage });
    if (url === '/me/playlists') return Promise.resolve({ data: playlistsPage });
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });
}

const callsTo = (url) => spotify.get.mock.calls.filter(([u]) => u === url);

beforeEach(() => {
  spotify.get.mockReset();
});

test('renders the profile display name', async () => {
  mockSuccess();
  render(<HomePage />);
  expect(await screen.findByText(/Ada Lovelace/)).toBeInTheDocument();
});

test('renders the first page of saved tracks', async () => {
  mockSuccess();
  render(<HomePage />);
  expect(await screen.findByText(/Song One/)).toBeInTheDocument();
  expect(screen.getByText(/Song Two/)).toBeInTheDocument();
  expect(screen.getByText(/Artist B, Artist C/)).toBeInTheDocument();
  expect(screen.getByText(/Song Three/)).toBeInTheDocument();
});

test('renders the total from total, not items.length', async () => {
  mockSuccess();
  render(<HomePage />);
  expect(await screen.findByText(/Total saved tracks: 1234/)).toBeInTheDocument();
  expect(screen.queryByText(/Total saved tracks: 3\b/)).not.toBeInTheDocument();
});

test('renders playlists', async () => {
  mockSuccess();
  render(<HomePage />);
  expect(await screen.findByText('Road Trip')).toBeInTheDocument();
  expect(screen.getByText('Focus Mix')).toBeInTheDocument();
});

test('requests saved tracks with limit=50', async () => {
  mockSuccess();
  render(<HomePage />);
  await screen.findByText(/Song One/);
  expect(spotify.get).toHaveBeenCalledWith(
    '/me/tracks',
    expect.objectContaining({ params: expect.objectContaining({ limit: 50 }) })
  );
});

test('does not follow next', async () => {
  mockSuccess();
  render(<HomePage />);
  await screen.findByText(/Song One/);
  expect(callsTo('/me/tracks')).toHaveLength(1);
  expect(spotify.get).toHaveBeenCalledTimes(3);
  expect(
    spotify.get.mock.calls.some(([u]) => String(u).includes('offset='))
  ).toBe(false);
});

test('issues one request per endpoint under StrictMode', async () => {
  mockSuccess();
  render(
    <React.StrictMode>
      <HomePage />
    </React.StrictMode>
  );
  await screen.findByText(/Song One/);
  expect(callsTo('/me')).toHaveLength(1);
  expect(callsTo('/me/tracks')).toHaveLength(1);
  expect(callsTo('/me/playlists')).toHaveLength(1);
});

test('shows loading while requests are in flight', () => {
  spotify.get.mockImplementation(() => new Promise(() => {}));
  render(<HomePage />);
  expect(screen.getByText(/Loading/)).toBeInTheDocument();
});

test('renders an error when a request fails', async () => {
  spotify.get.mockImplementation((url) =>
    url === '/me/tracks'
      ? Promise.reject(new Error('Request failed with status code 401'))
      : Promise.resolve({ data: url === '/me' ? profile : playlistsPage })
  );
  render(<HomePage />);
  expect(await screen.findByText(/Failed to load/)).toBeInTheDocument();
  expect(screen.getByText(/status code 401/)).toBeInTheDocument();
  expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
});

test('skips a saved-tracks entry whose track is null', async () => {
  // Spotify returns track: null for a saved track no longer available in the
  // market. Rendering it would read .id off null and white-screen the page.
  spotify.get.mockImplementation((url) => {
    if (url === '/me') return Promise.resolve({ data: profile });
    if (url === '/me/tracks')
      return Promise.resolve({
        data: {
          total: 1234,
          next: null,
          items: [
            { added_at: '2024-01-01T00:00:00Z', track: null },
            tracksPage.items[0],
          ],
        },
      });
    if (url === '/me/playlists')
      return Promise.resolve({ data: playlistsPage });
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });

  render(<HomePage />);

  // Reaching the track after the null one proves the list rendered through it.
  expect(await screen.findByText(/Song One/)).toBeInTheDocument();
  expect(screen.getByText(/Total saved tracks: 1234/)).toBeInTheDocument();
});
