import './App.css';
import Login from './pages/Login';

// Layout shell only — no network code lives here.
//
// This file used to exchange the authorization code for a token on mount. That
// effect was broken four ways at once (bare axios against a relative URL that
// resolved to the dev server, response.json() on an already-parsed axios
// response, no .catch(), and an empty dependency array reading `code`), so it
// was deleted rather than repaired. The exchange belongs in CallbackPage
// (FE #11), and route-based navigation replaces this direct render in FE #12.
function App() {
  return <Login />;
}

export default App;
