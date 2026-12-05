# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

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

- `src/constants/SpotifyConstants.js` hardcodes a real Spotify `CLIENT_ID`/`CLIENT_SECRET` and is committed to git in this (public) repo. Treat this as a live secret-exposure issue, not a style nitpick — flag it rather than silently working around it.
- The backend base URL in `src/api/posts.js` is hardcoded to `localhost:8080`, so local dev requires the `tagify_backend` repo running alongside this one.
