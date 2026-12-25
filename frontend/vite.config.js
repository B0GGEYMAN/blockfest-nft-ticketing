import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // ../shared holds the ABI and logic used by both the app and the backend. The rest of the repository stays
  // out of reach, because backend/ can hold key files.
  server: { fs: { allow: ['.', '../shared'] } },
});
