import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: resolve(import.meta.dirname, 'android/web'),
  base: './',
  publicDir: resolve(import.meta.dirname, 'public'),
  plugins: [
    {
      name: 'standalone-katex-fonts',
      enforce: 'pre',
      apply: (config, env) => env.command === 'build' && !config.build?.outDir?.endsWith('pilot-web'),
      transform(css, id) {
        if (!id.endsWith('/katex/dist/katex.min.css')) return;
        // Android 8+ WebView supports WOFF2. Only drop the two fallbacks
        // when the exact same KaTeX face already has a WOFF2 source.
        return css.replace(
          /(url\((fonts\/KaTeX_[\w-]+)\.woff2\) format\("woff2"\)),url\(\2\.woff\) format\("woff"\),url\(\2\.ttf\) format\("truetype"\)/g,
          '$1',
        );
      },
    },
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
