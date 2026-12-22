import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { APP_MARK, APP_NAME } from './shared/brand.ts';

function aiText() {
  const read = (name: string) => readFileSync(name, 'utf8').replace(/\r\n/g, '\n');
  const types = read('shared/scenario.ts').split('export const PHASE_KIND_LABEL')[0];
  return [
    read('docs/ai.md').replaceAll('{APP_NAME}', APP_NAME),
    read('docs/scenario-guide.md'),
    '## 作品ファイルの型定義（TypeScript）',
    types.trim(),
  ].join('\n\n');
}

// 開発中は wrangler pages dev（ポート8788）に /api と /media を中継する
const BACKEND = 'http://127.0.0.1:8788';

export default defineConfig({
  root: 'client',
  plugins: [react(), {
    name: 'scenario-guide',
    transformIndexHtml: html => html.replace('{APP_NAME}', APP_NAME).replace('{APP_MARK}', encodeURIComponent(APP_MARK)),
    configureServer(server) {
      server.middlewares.use('/guide/ai.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(aiText());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'guide/ai.txt', source: aiText() });
    },
  }],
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
