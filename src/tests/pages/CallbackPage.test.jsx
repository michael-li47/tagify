import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CallbackPage from '../../app/pages/CallbackPage';
import { useSpotifyAuth } from '../../app/auth/useSpotifyAuth';

vi.mock('../../app/auth/useSpotifyAuth');

const mockNavigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => mockNavigate,
}));

let handleCallback;

function setup(search, { strict = false, error = null } = {}) {
  useSpotifyAuth.mockReturnValue({ handleCallback, error });
  const ui = (
    <MemoryRouter initialEntries={[`/callback${search}`]}>
      <CallbackPage />
    </MemoryRouter>
  );
  return render(strict ? <React.StrictMode>{ui}</React.StrictMode> : ui);
}

beforeEach(() => {
  mockNavigate.mockClear();
  handleCallback = vi.fn().mockResolvedValue(true);
});

test('successful exchange passes code and state, then navigates home with replace', async () => {
  setup('?code=abc&state=xyz');

  expect(screen.getByText(/signing you in/i)).toBeInTheDocument();
  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true })
  );
  expect(handleCallback).toHaveBeenCalledWith('abc', 'xyz');
});

test('the exchange fires exactly once under StrictMode', async () => {
  setup('?code=abc&state=xyz', { strict: true });

  await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  expect(handleCallback).toHaveBeenCalledTimes(1);
});

test('a failed exchange renders the context error and does not navigate', async () => {
  handleCallback.mockResolvedValue(false);
  setup('?code=abc&state=xyz', { error: 'Authorization state mismatch' });

  await waitFor(() => expect(handleCallback).toHaveBeenCalled());
  expect(
    screen.getByText(/Authorization state mismatch/)
  ).toBeInTheDocument();
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('?error=access_denied renders a failure and never calls handleCallback', () => {
  setup('?error=access_denied&state=xyz');

  expect(screen.getByText(/access_denied/)).toBeInTheDocument();
  expect(handleCallback).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('a missing code never calls handleCallback', () => {
  setup('?state=xyz');

  expect(screen.getByText(/login failed/i)).toBeInTheDocument();
  expect(handleCallback).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('a false result with no context error still reports failure, not a spinner', async () => {
  // The provider sets `error` on every failure path, so this is defensive. But
  // a page stuck forever on "Signing you in..." is a worse failure than a
  // blunt message, so the page does not depend on the context to say so.
  handleCallback.mockResolvedValue(false);
  setup('?code=abc&state=xyz', { error: null });

  await waitFor(() => expect(screen.getByText(/login failed/i)).toBeInTheDocument());
  expect(screen.queryByText(/signing you in/i)).not.toBeInTheDocument();
  expect(mockNavigate).not.toHaveBeenCalled();
});

test('a rejected exchange reports failure rather than hanging', async () => {
  // A missing .catch() was one of the four defects #13 deleted from App.js.
  // It does not get to come back in the file that replaced it.
  handleCallback.mockRejectedValue(new Error('network down'));
  setup('?code=abc&state=xyz');

  await waitFor(() => expect(screen.getByText(/login failed/i)).toBeInTheDocument());
  expect(mockNavigate).not.toHaveBeenCalled();
});
