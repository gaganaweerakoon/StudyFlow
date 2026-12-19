// Run only when preparing a release, never on a student's PC.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const origin = process.argv[2];
if (!/^https:\/\/studyflow-connect\.[a-z0-9-]+\.workers\.dev$/.test(origin))
  throw Error('Expected the HTTPS URL of the StudyFlow Worker on the free workers.dev subdomain.');
const output = (
  await build({
    absWorkingDir: process.cwd(),
    entryPoints: ['desktop/addon.mjs'],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    write: false,
  })
).outputFiles[0].contents;
const sha256 = createHash('sha256').update(output).digest('hex');
const path = '../src/chatgpt/config.json';
const previous = JSON.parse(readFileSync(path));
const cspPath = '../src-tauri/tauri.offline.conf.json';
const csp = readFileSync(cspPath, 'utf8');
const policy = (url) =>
  "connect-src 'self' ipc: http://ipc.localhost" +
  (url ? ' ' + url + ' ' + url.replace('https:', 'wss:') : '') +
  ';';
if (!csp.includes(policy(previous.origin)))
  throw Error('Review existing desktop network policy before packaging.');
mkdirSync('public', { recursive: true });
writeFileSync('public/' + sha256 + '.js', output);
writeFileSync(
  'public/_headers',
  '/*.js\n  Access-Control-Allow-Origin: *\n  Cache-Control: public, max-age=31536000, immutable\n',
);
writeFileSync(cspPath, csp.replace(policy(previous.origin), policy(origin)));
writeFileSync(path, JSON.stringify({ origin, sha256, size: output.length }) + '\n');
const config = JSON.parse(readFileSync('wrangler.jsonc'));
config.vars.ORIGIN = origin;
writeFileSync('wrangler.jsonc', JSON.stringify(config, null, 2) + '\n');
console.log('Optional add-on', output.length, 'bytes', sha256);
