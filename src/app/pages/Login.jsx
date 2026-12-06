import { useSpotifyAuth } from "../auth/useSpotifyAuth";

function Login() {
    const { login, error } = useSpotifyAuth();

    return (
      <div>
        <h1>Login</h1>
        <button type="button" onClick={() => login()}>Login to Spotify</button>
        {error && <p role="alert">{error}</p>}
      </div>
    );
}

export default Login;
