import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

/**
 * Explicit Vite configuration for StudyFlow Offline desktop builds.
 * Replaces text-based source rewriting with:
 * - explicit HTML/TSX entry points (index.offline.html -> src/main.offline.tsx)
 * - explicit offline auth adapter alias (zero Firebase Auth runtime linked)
 * - explicit compile-time edition flag (__STUDYFLOW_EDITION__ = 'offline')
 */
export default defineConfig(() => {
  const rootDir = path.resolve(import.meta.dirname, '.studyflow-preview');
  const distDir = path.resolve(import.meta.dirname, 'dist');
  return {
    root: rootDir,
    worker: { format: 'es' },
    // The Connected prebundle resolves Firebase differently. Never reuse it here.
    cacheDir: 'node_modules/.vite-offline',
    define: {
      __STUDYFLOW_EDITION__: JSON.stringify('offline'),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'offline-dev-entry',
        apply: 'serve',
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            // Preserve query parameters used by the floating focus window.
            if (req.url) req.url = req.url.replace(/^\/(?:index\.html)?(?=\?|$)/, '/index.offline.html');
            next();
          });
        },
      },
      {
        name: 'offline-html-entry-and-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const offlineHtml = path.resolve(distDir, 'index.offline.html');
          const targetHtml = path.resolve(distDir, 'index.html');
          if (fs.existsSync(offlineHtml)) {
            fs.renameSync(offlineHtml, targetHtml);
          }
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      outDir: distDir,
      emptyOutDir: true,
      rollupOptions: {
        input: {
          main: path.resolve(rootDir, 'index.offline.html'),
        },
      },
    },
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: [
        {
          find: /^(?:\.\/|\.\.\/)+firebase\/AuthContext(?:\.tsx)?$/,
          replacement: path.resolve(rootDir, 'src/firebase/offlineAuth.ts'),
        },
        {
          find: '@/src',
          replacement: path.resolve(rootDir, 'src'),
        },
        {
          find: '@',
          replacement: path.resolve(rootDir, 'src'),
        },
      ],
    },
  };
});
