import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 127.0.0.1:3000 must match the redirect URI registered with Spotify exactly
// (Spotify rejects localhost), so a taken port is an error, not a fallback.
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 3000, strictPort: true },
});
