import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { cpSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const repo = resolve(import.meta.dirname, '../../../');
const outDir = resolve(import.meta.dirname, 'dist');
const tests = resolve(repo, 'tests/notes');
const testPorts = resolve(tests, 'pdfNotesRouteTestPorts.tsx');

// Explicit alternate build only. No .env, VITE service credentials, public
// folder dump, or production App shell is included by this entry.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  envDir: false,
  envPrefix: [],
  publicDir: false,
  build: { outDir, emptyOutDir: true, sourcemap: false, target: 'es2022' },
  plugins: [
    react(),
    tailwind(),
    {
      name: 'bundle-pinned-local-pdf-worker',
      apply: 'build',
      closeBundle() {
        const target = resolve(outDir, 'pdfjs');
        mkdirSync(target, {recursive: true});
        for (const file of ['pdf.worker.min.mjs', 'LICENSE']) {
          cpSync(resolve(repo, 'public/pdfjs', file), resolve(target, file));
        }
      },
    },
  ],
  resolve: { alias: [
    {find: /^(?:\.\.\/)+firebase\/AuthContext$/u, replacement: testPorts},
    {find: /^(?:\.\.\/)+assistant\/AssistantContext$/u, replacement: testPorts},
    {find: /^(?:\.\.\/)+notes\/unicodeFonts$/u, replacement: resolve(tests, 'reviewedNoteSaveOfflineFonts.ts')},
    {find: '@', replacement: repo},
  ] },
  define: {
    'import.meta.env.VITE_STUDYFLOW_PDF_LOCAL_PREVIEW': JSON.stringify('true'),
  },
});
