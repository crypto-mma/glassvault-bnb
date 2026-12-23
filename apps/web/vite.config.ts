import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The replay imports bench/results.json from the repository root.
  server: { fs: { allow: ['../..'] } },
  worker: { format: 'es' },
  build: { target: 'es2023' },
});
