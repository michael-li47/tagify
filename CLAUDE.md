# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current plan — read this first

Design docs and implementation plans live in `docs/`, which this repo
**gitignores**: they carry library statistics and playlist names, and these repos
are public. They are versioned separately in the private repo
[michael-li47/tagify-docs](https://github.com/michael-li47/tagify-docs), whose
working tree *is* `tagify/docs/` — a nested repository, which stays safe only
while the `docs/` ignore rule below remains.

Reference them by absolute path (`C:\Users\Michael\Projects\tagify\docs\...`): a
`git worktree` checkout will not contain them.

**Start at `docs/README.md`.** It is the map, and it is short. The rest is split
small on purpose so you load what your task needs and nothing else:

| | |
|---|---|
| `docs/decisions/` | One file per decision, 36–57 lines. Read the one you are questioning |
| `docs/reference/` | Looked up, not read: Spotify constraints, measurements, API contract, schema, UI |
| `docs/plan/README.md` | Task-to-issue map, plus the constraints every task shares |
| `docs/archive/` | The original monolithic design and plan. Provenance only — **do not load these to do work** |

Check the relevant ones before proposing an approach. Several obvious-looking
changes are deliberately deferred or already ruled out, and several Spotify
endpoints that look available are dead for this app — `audio-features` returns
403 and `preview_url` is null, both verified.

**The work is already broken down into tickets.** Issues across the two repos —
[tagify](https://github.com/michael-li47/tagify/issues) and
[tagify_backend](https://github.com/michael-li47/tagify_backend/issues) —
labelled `phase-0` through `phase-7`, with `manual` on the ones only a human can
do. Tickets titled `Plan Task N` map to the implementation plan. Each issue
carries its own detail, so it is workable without the local docs. List the open
issues for the relevant phase before writing a task list; don't re-derive one.

Note that the Architecture section below describes the repo **as it stands
today**. Phase 1 is done: auth is real, the router is wired and the test
suite is green. Phase 2 (Vite/Vitest migration, #18) is done too. Phases 3-7 are not — the library sync and
everything tagging-related are still ahead. The architecture being built
toward is in the design doc.

## Commands

- `npm start` — run the dev server, then open **http://127.0.0.1:3000**, not `localhost`. Spotify rejects `localhost` redirect URIs, so a login begun from `localhost` fails at the consent screen.
- `npm run build` — production build
- `npm test` — Vitest in watch mode
- `npx vitest run` — run the suite once, non-interactively. This is what to use for verification. Append `-t "<test name>"` to run a single test, or a file path to run one file

This is a Vite project (Vite 8, Vitest 5, `@vitejs/plugin-react`). Configuration is `vite.config.mjs` — dev server, plugin and the Vitest `test` block all live there. `index.html` is at the repo root (Vite's entry), not in `public/`; files in `public/` are served at `/`. There is no lint command. Files containing JSX use the `.jsx` extension — renaming was chosen over an esbuild/oxc loader `include`, whose key name differs between Vite lines. `npm run build` writes to `dist/`.

## Architecture

Tagify is the frontend half of a Spotify playlist-tagging app. The backend lives in a sibling repo (`tagify_backend`), not in this repository.

**Layout**: application code lives under `src/app/`; tests live under
`src/tests/`, mirroring `src/app/`'s internal structure — `src/app/auth/pkce.js`
is tested by `src/tests/auth/pkce.test.js`. Tests are not co-located with the
modules they cover. Put a new test at the mirrored path, not next to the source file.

Test discovery is `src/**/*.test.{js,jsx}`, set explicitly in `vite.config.mjs` so a stray checkout under `.worktrees/` is not picked up. Helpers and fixtures are fine anywhere under `src/tests/`. The old CRA limits no longer apply: `src/index.jsx` and `src/setupTests.js` are free to move, and a top-level `tests/` is possible. Neither has been done, deliberately; each would be its own ticket.

- `src/index.js` and `src/setupTests.js` **cannot move**. `config/paths.js` hardcodes them as `resolveModule(resolveApp, 'src/index')` and `'src/setupTests'`, with no override short of ejecting. That is why they sit at the `src` root instead of inside `src/app/`.
- jest's `roots` is pinned to `<rootDir>/src` and is **not** in CRA's list of overridable jest keys (`testMatch` is; `roots` is not). A top-level `tests/` directory therefore cannot be discovered at all. Revisit once #18 moves to Vitest, which has no such restriction.
- Discovery depends on the **`*.test.js` suffix**, not on the directory name. CRA's `testMatch` is `src/**/__tests__/**/*.{js,jsx,ts,tsx}` plus `src/**/*.{spec,test}.{js,jsx,ts,tsx}`, and `src/tests/` is matched only by the second — so a file there runs as a suite only when named `*.test.js`. That is why the directory is `tests/` and not the conventional `__tests__/`: the first pattern treats *every* file in a `__tests__` directory as a suite, so a shared fixture module there would fail the run with "Your test suite must contain at least one test". Under `src/tests/`, helpers and fixtures are fine.

**Auth flow**: Authorization Code + PKCE entirely in the browser. No client secret exists in frontend code, and the backend plays no part in authentication.

- `src/app/auth/pkce.js` — code verifier from `crypto.getRandomValues()` (rejection-sampled, since 256 % 66 would bias a plain modulo) and the S256 challenge.
- `src/app/auth/useSpotifyAuth.jsx` — the auth context, and the owner of everything stateful. `login()` builds the authorize URL and redirects; `handleCallback(code, state)` does the CSRF state check and the token exchange; renewal goes through the refresh token. Verifier, state, access token, refresh token and expiry live in `sessionStorage` under `tagify.*` keys. **Refresh is single-flight** — StrictMode double-invokes mount effects, and Spotify rotates refresh tokens, so two racing restores would send a consumed token and fail the reload.
- `src/app/pages/CallbackPage.jsx` — a thin shell that calls `handleCallback` exactly once (ref-guarded; an authorization code is single-use) and then redirects home with `replace: true` so Back cannot resubmit a spent code.

Do not reimplement any of the exchange at a call site. The verifier must be written by the same owner that reads it back, or the two drift and every login fails.

**Spotify communication**: `src/app/api/spotify.js` default-exports an axios instance on `https://api.spotify.com/v1`. A request interceptor attaches the Bearer token from `sessionStorage` (via the exported `ACCESS_TOKEN_KEY`, so the key string has one owner). A response interceptor honours `Retry-After` on a 429 and retries once, marking the config so a second 429 propagates rather than looping. Call it with paths — `spotify.get('/me')` — and never attach auth headers at call sites.

**Routing**: wired in `src/index.jsx` with `createBrowserRouter`/`RouterProvider`. `/` renders `App`, the auth-aware home (loading gate, then `HomePage` or `Login`); `/callback` renders `CallbackPage`; `*` renders `NotFoundPage`. The auth provider sits **above** the router, so the context spans every route and the session restore does not re-run on each navigation.

## Known issues to be aware of

- The Spotify `CLIENT_SECRET` was removed from `src/app/constants/SpotifyConstants.js` (it was unused, and a secret must never ship to a browser). `CLIENT_ID` now comes from `VITE_SPOTIFY_CLIENT_ID` (read as `import.meta.env.VITE_SPOTIFY_CLIENT_ID`) via a gitignored `.env`; see `.env.example`. Only `VITE_`-prefixed variables reach client code, and an unset one is `undefined` — the build and render tests will not notice, only a browser login will. The old secret is still readable in git history by deliberate decision — it has been **rotated**, and rotation rather than history rewriting was the fix.
- A `SPOTIFY_CLIENT_SECRET` in the local `.env` is **deliberate and not dead config**. It is unprefixed on purpose so no bundler can inline it, and it exists for scripts needing client-credentials access to public catalog data. The app never reads it. Do not "clean it up".
- **Spotify banned `http://localhost` redirect URIs in April 2025.** Use the loopback literal `http://127.0.0.1:3000` instead; it must match the dashboard registration exactly. `vite.config.mjs` pins `host: '127.0.0.1'`, `port: 3000` and `strictPort: true`; all three are needed (Vite defaults to `localhost` and 5173, and without `strictPort` it silently takes another port, which breaks login at the consent screen).
- `src/utils/utils.js` held a `Math.random()`-based `generateRandomString`, used as the old OAuth `state`. It was **deleted** once `Login.jsx` stopped importing it. Do not reintroduce anything like it: a PKCE verifier and an OAuth `state` are both security credentials and need `crypto.getRandomValues()`. `src/app/auth/pkce.js` is the real one.
- Under the old jest/react-scripts setup, running from a path containing a `.worktrees` segment broke test discovery on Windows. Not re-checked under Vitest; if a run from such a path finds no tests, use a worktree directory name without that segment.
- `src/api/posts.js` (hardcoded `localhost:8080`) was deleted in PR #1 and is replaced by `src/app/api/spotify.js`; the frontend talks straight to Spotify, with no backend in play before Phase 5.
