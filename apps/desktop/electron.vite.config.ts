import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
const developmentNonce = randomBytes(24).toString('base64');
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@classmemo/shared'] })],
    build: { outDir: 'dist/main', rollupOptions: { input: { index: resolve('electron/main.ts'), 'document-worker': resolve('electron/document-worker.ts'), 'offline-reading': resolve('src/workstation/offline-reading.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@classmemo/shared'] })],
    build: { outDir: 'dist/preload', rollupOptions: { input: { index: resolve('electron/preload.ts'), classroom: resolve('electron/classroom-preload.ts'), homework: resolve('electron/homework-preload.ts'), 'quick-note': resolve('electron/quick-note-preload.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: '.', base: './', plugins: [react(), {
      name: 'classmemo-development-csp', apply: 'serve',
      config: () => ({ html: { cspNonce: developmentNonce } }),
      transformIndexHtml: { order: 'pre', handler: html => html.replace("script-src 'self';", `script-src 'self' 'nonce-${developmentNonce}';`) },
    }],
    build: { outDir: 'dist/renderer', minify: 'esbuild', cssMinify: true, rollupOptions: { input: { index: resolve('index.html'), classroom: resolve('classroom.html'), homework: resolve('homework.html'), 'quick-note': resolve('quick-note.html') }, output: { manualChunks: { react: ['react', 'react-dom', 'react-dom/client'], math: ['katex'] } } } },
  },
});
