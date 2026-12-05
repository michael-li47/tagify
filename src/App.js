import './App.css';
import Login from './pages/Login';
import HomePage from './pages/HomePage';
import { useSpotifyAuth } from './auth/useSpotifyAuth';

// The auth-aware home route. It holds no network code of its own: the token
// exchange that used to live here was broken four ways at once and was deleted
// in #13, and it now belongs to the auth context and CallbackPage.
function App() {
  const { isAuthenticated, loading } = useSpotifyAuth();

  // Without this gate a mid-session reload flashes the login screen before the
  // restored token arrives.
  if (loading) {
    return <div>Loading…</div>;
  }

  return isAuthenticated ? <HomePage /> : <Login />;
}

export default App;
