import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: resolve(import.meta.dirname, 'android/web'),
  base: './',
  publicDir: resolve(import.meta.dirname, 'public'),
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'standalone-android',
      apply: (config) => !config.build?.outDir?.endsWith('pilot-web'),
      transformIndexHtml: {
        order: 'pre',
        handler: (html) =>
          html
            .replace('./entry.tsx', './standalone.tsx')
            .replace(/<link .*fonts.googleapis.com.*>/, '')
            .replace('connect-src https:;', "connect-src 'self' https:; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:;")
            .replace(' https://fonts.googleapis.com', '')
            .replace(' https://fonts.gstatic.com', ' data:'),
      },
    },
  ],
  build: {
    outDir: resolve(import.meta.dirname, 'android/build/web'),
    emptyOutDir: true,
  },
});
