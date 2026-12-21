import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const dist = join(root, 'dist');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
if (!html.includes('<title>StudyFlow Offline') || !html.includes('</head>')) {
  throw new Error('Build StudyFlow Offline with bun run build:offline first.');
}

// Keep the sample workspace and browser adapter out of production builds.
const build = join(root, 'build');
mkdirSync(build, { recursive: true });
const output = mkdtempSync(join(build, 'mobile-preview-'));
cpSync(dist, output, { recursive: true });
const app = html
  .replace('<title>', '<script src="/preview.js?v=3"></script>\n    <title>')
  .replace('</head>', '<style>@media(max-width:600px){.sf-workspace .ac.ac-toast,body .ac.ac-toast{bottom:76px!important}}</style>\n  </head>');
writeFileSync(join(output, 'app.html'), app);
for (const file of ['index.html', 'preview.js']) {
  copyFileSync(join(import.meta.dirname, file), join(output, file));
}
console.log(output);
