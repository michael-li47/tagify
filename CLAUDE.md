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
today**, which is largely broken scaffolding. The architecture being built
toward is in the design doc.

## Commands

- `npm start` — run the dev server (http://localhost:3000)
- `npm run build` — production build
- `npm test` — run Jest tests via react-scripts (interactive watch mode; no documented flag for running a single test — use the watch mode's file-name filter prompt)

This is a Create React App project (react-scripts 5.0.1); there is no custom webpack/babel config, lint command, or test config file beyond what CRA provides. ESLint extends `react-app` and `react-app/jest` (configured in package.json, not a standalone `.eslintrc`).

## Architecture

Tagify is the frontend half of a Spotify playlist-tagging app. The backend lives in a sibling repo (`tagify_backend`), not in this repository.

**Auth flow**: `src/pages/Login.js` redirects to Spotify's OAuth authorize endpoint using config from `src/constants/SpotifyConstants.js`. Spotify redirects back with a code, which `src/App.js` exchanges by calling the backend's `/auth/getToken` endpoint. The resulting token is held in React state in `App.js` — there is no persistence (localStorage/cookies) or token-refresh handling, and no React Router–based route guarding; `App.js` conditionally renders `Login` vs `HomePage` based on whether a token is present in state.

**Backend communication**: `src/api/posts.js` holds a single axios instance hardcoded to `baseURL: 'http://localhost:8080'`. There's no env-based URL switching, so pointing at a non-local backend requires editing this file directly.

**Routing**: `react-router-dom` is installed and wired up in `index.js`, but `App.js`'s conditional-render approach is what actually determines which page shows — the router setup is largely unused scaffolding right now. Don't assume route-based navigation works until this is reconciled.

## Known issues to be aware of

- The Spotify `CLIENT_SECRET` was removed from `src/constants/SpotifyConstants.js` (it was unused, and a secret must never ship to a browser). `CLIENT_ID` now comes from `REACT_APP_SPOTIFY_CLIENT_ID` via a gitignored `.env`; see `.env.example`. The old secret remains readable in git history by deliberate decision — rotation, not history rewriting, is the fix.
- **Spotify banned `http://localhost` redirect URIs in April 2025.** Use the loopback literal `http://127.0.0.1:3000` instead; it must match the dashboard registration exactly. `react-scripts` already binds `0.0.0.0`, so no dev-server config change is needed.
- `src/App.js`'s token exchange is broken in three ways at once (bare `axios` with a relative URL hitting the dev server rather than the backend, `response.json()` on an already-parsed axios response, and no `.catch()`). It is slated for deletion rather than repair — see the plan.
- `generateRandomString` in `src/utils/utils.js` is built on `Math.random()`. Do not reuse it for a PKCE code verifier; that needs `crypto.getRandomValues()`.
- **Tests have never run in this repo.** `src/setupTests.js` imports `@testing-library/jest-dom`, which is absent from `package.json`, so every `npm test` invocation fails to load the suite rather than failing an assertion. Adding that dev dependency is a prerequisite for any test-based verification.
- Running anything from a path containing a `.worktrees` segment breaks jest's test discovery on Windows under react-scripts — a path-glob artifact, not a repo defect. Use a worktree directory name without that segment.
- `src/api/posts.js` (hardcoded `localhost:8080`) was deleted in PR #1; under the current plan the frontend talks straight to Spotify.
