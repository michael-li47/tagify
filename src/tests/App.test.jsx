import { render, screen } from '@testing-library/react';
import App from '../app/App';
import { useSpotifyAuth } from '../app/auth/useSpotifyAuth';

vi.mock('../app/auth/useSpotifyAuth');

// The children are stubbed on purpose. App owns exactly one decision - which
// page the home route shows - and that is what these assert. Rendering the real
// pages would couple this file to their markup and break it again the moment
// #16 fills HomePage in.
vi.mock('../app/pages/Login', () => ({ default: () => <div>login page</div> }));
vi.mock('../app/pages/HomePage', () => ({ default: () => <div>home page</div> }));

function setup(auth) {
  useSpotifyAuth.mockReturnValue(auth);
  return render(<App />);
}

test('gates on loading rather than flashing the login page', () => {
  // A mid-session reload restores the token asynchronously. Showing Login in
  // the meantime would undo the point of persisting it.
  setup({ isAuthenticated: false, loading: true });

  expect(screen.queryByText('login page')).not.toBeInTheDocument();
  expect(screen.queryByText('home page')).not.toBeInTheDocument();
});

test('shows the login page when unauthenticated', () => {
  setup({ isAuthenticated: false, loading: false });

  expect(screen.getByText('login page')).toBeInTheDocument();
  expect(screen.queryByText('home page')).not.toBeInTheDocument();
});

test('shows the home page when authenticated', () => {
  setup({ isAuthenticated: true, loading: false });

  expect(screen.getByText('home page')).toBeInTheDocument();
  expect(screen.queryByText('login page')).not.toBeInTheDocument();
});
