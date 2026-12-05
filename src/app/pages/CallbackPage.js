import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSpotifyAuth } from '../auth/useSpotifyAuth';

function CallbackPage() {
  const { handleCallback, error } = useSpotifyAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const providerError = searchParams.get('error');

  // Spotify redirects back with ?error=... and no code when the user cancels.
  const failure = providerError
    ? `Spotify denied the login: ${providerError}`
    : !code
      ? 'No authorization code was returned'
      : null;

  // An authorization code is single-use, and StrictMode runs mount effects
  // twice in development: a second exchange would fail with invalid_grant and
  // show a bogus error on a login that worked. A ref (not state) survives the
  // double invoke without triggering a render.
  const started = useRef(false);

  // The exchange settling without success. The context sets `error` on every
  // failure path, so this is belt-and-braces - but a page stuck forever on
  // "Signing you in..." is a worse failure than a blunt message, and the
  // missing .catch() was one of the four defects #13 deleted from App.js.
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (failure || started.current) return;
    started.current = true;

    handleCallback(code, state)
      .then((ok) => {
        // replace, so Back cannot land on /callback and resubmit a spent code.
        if (ok) navigate('/', { replace: true });
        else setSettled(true);
      })
      .catch(() => setSettled(true));
  }, [failure, code, state, handleCallback, navigate]);

  if (failure) {
    return <div>Login failed: {failure}</div>;
  }
  if (error) {
    return <div>Login failed: {error}</div>;
  }
  if (settled) {
    return <div>Login failed: the token exchange did not complete.</div>;
  }
  return <div>Signing you in…</div>;
}

export default CallbackPage;
