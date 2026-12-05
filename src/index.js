import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import App from './app/App';
import CallbackPage from './app/pages/CallbackPage';
import NotFoundPage from './app/pages/NotFoundPage';
import { SpotifyAuthProvider } from './app/auth/useSpotifyAuth';
import reportWebVitals from './app/reportWebVitals';

const router = createBrowserRouter([
  { path: '/', element: <App /> },
  { path: '/callback', element: <CallbackPage /> },
  { path: '*', element: <NotFoundPage /> },
]);

const root = ReactDOM.createRoot(document.getElementById('root'));

// The auth provider sits above the router, not inside a route: CallbackPage
// needs the same context as the home route, and a provider mounted per route
// would re-run the session restore on every navigation.
root.render(
  <React.StrictMode>
    <SpotifyAuthProvider>
      <RouterProvider router={router} />
    </SpotifyAuthProvider>
  </React.StrictMode>
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
