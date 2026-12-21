import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'mobile-offline-assets',
        enforce: 'post',
        apply: 'build',
        generateBundle(_, bundle) {
          const files = new Set(['/mobile', '/pdfjs/pdf.worker.min.mjs']);
          function add(name: string) {
            const item = bundle[name];
            if (!item || files.has('/' + name)) return;
            if (item.type === 'chunk' && item.facadeModuleId?.endsWith('/desktopStart.tsx')) return;
            files.add('/' + name);
            if (item.type === 'chunk') {
              [...item.imports, ...item.dynamicImports].forEach(add);
            }
          }
          const entry = Object.values(bundle).find(item => item.type === 'chunk' && item.isEntry);
          if (!entry) return;
          add(entry.fileName);
          for (const file of Object.keys(bundle)) {
            if (/\.(woff2|css)$/.test(file)) add(file);
          }
          const worker = fs.readFileSync(path.resolve(import.meta.dirname, 'src/mobile/offlineWorker.js'), 'utf8');
          this.emitFile({type: 'asset', fileName: 'mobile-sw.js', source: worker
            .replace('__PHONE_ASSETS__', JSON.stringify([...files]))
            .replace('__PHONE_VERSION__', JSON.stringify(entry.fileName))});
        },
      },
      // Preserve root-relative image URLs used by the study workspace.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
  };
});
