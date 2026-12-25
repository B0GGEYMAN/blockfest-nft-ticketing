import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // ../shared holds the ABI and logic used by both the app and the backend.
  server: { fs: { allow: ['..'] } },
});
