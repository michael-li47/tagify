import { render, screen, fireEvent } from '@testing-library/react';
import Login from '../../app/pages/Login';
import { useSpotifyAuth } from '../../app/auth/useSpotifyAuth';

jest.mock('../../app/auth/useSpotifyAuth');

describe('Login', () => {
  let login;

  beforeEach(() => {
    login = jest.fn();
    useSpotifyAuth.mockReturnValue({ login, error: null });
  });

  test('clicking the login button calls login() exactly once', () => {
    render(<Login />);
    fireEvent.click(screen.getByRole('button', { name: /login to spotify/i }));
    expect(login).toHaveBeenCalledTimes(1);
  });

  test('renders the context error when set', () => {
    useSpotifyAuth.mockReturnValue({ login, error: 'Authentication failed' });
    render(<Login />);
    expect(screen.getByRole('alert')).toHaveTextContent('Authentication failed');
  });

  test('renders no error when none is set', () => {
    render(<Login />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('does not render a hand-built accounts.spotify.com link', () => {
    const { container } = render(<Login />);
    const anchors = Array.from(container.querySelectorAll('a'));
    expect(
      anchors.filter((a) => (a.getAttribute('href') || '').includes('accounts.spotify.com'))
    ).toHaveLength(0);
    expect(container.innerHTML).not.toContain('accounts.spotify.com');
  });
});
