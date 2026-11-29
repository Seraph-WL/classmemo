import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
const developmentNonce = randomBytes(24).toString('base64');
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@classmemo/shared'] })],
    build: { outDir: 'dist/main', rollupOptions: { input: { index: resolve('electron/main.ts'), 'document-worker': resolve('electron/document-worker.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@classmemo/shared'] })],
    build: { outDir: 'dist/preload', rollupOptions: { input: resolve('electron/preload.ts'), output: { format: 'cjs', entryFileNames: 'index.cjs' } } },
  },
  renderer: {
    root: '.', base: './', html: { cspNonce: developmentNonce }, plugins: [react(), {
      name: 'classmemo-development-csp', apply: 'serve',
      transformIndexHtml: { order: 'pre', handler: html => html.replace("script-src 'self';", `script-src 'self' 'nonce-${developmentNonce}';`) },
    }],
    build: { outDir: 'dist/renderer', minify: 'esbuild', cssMinify: true, rollupOptions: { input: resolve('index.html'), output: { manualChunks: { react: ['react', 'react-dom', 'react-dom/client'], math: ['katex'] } } } },
  },
});
