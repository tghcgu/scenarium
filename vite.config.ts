import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 開発中は wrangler pages dev（ポート8788）に /api と /media を中継する
const BACKEND = 'http://127.0.0.1:8788';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': BACKEND,
      '/media': BACKEND,
    },
  },
});
