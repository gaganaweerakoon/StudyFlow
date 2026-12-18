import { build } from 'esbuild';
import { mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
const dir = 'src-tauri/target/mcp-resources/';
mkdirSync(dir, { recursive: true });
const { metafile } = await build({
  metafile: true,
  entryPoints: ['mcp/sidecar.mjs'],
  outfile: dir + 'relay.cjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  define: { 'import.meta.url': 'undefined' },
  legalComments: 'eof',
});
copyFileSync(process.execPath, dir + 'node.exe');
for (const name of ['relay.cjs', 'node.exe']) {
  writeFileSync(
    dir + name + '.sha256',
    createHash('sha256')
      .update(readFileSync(dir + name))
      .digest('hex'),
  );
}

// Ship notices with the runtime and the JavaScript dependencies actually bundled.
const licenses = new Set();
for (const name of Object.keys(metafile.inputs)) {
  if (!name.includes('node_modules/')) continue;
  let root = dirname(name);
  while (root !== dirname(root) && root !== 'node_modules') {
    const file = readdirSync(root).find((f) => /^licen[cs]e(\.(txt|md))?$/i.test(f));
    if (file) {
      licenses.add(join(root, file));
      break;
    }
    root = dirname(root);
  }
}
const runtimeLicense = join(dirname(process.execPath), 'LICENSE');
const text = ['Node.js ' + process.version];
if (existsSync(runtimeLicense)) text.push(readFileSync(runtimeLicense, 'utf8'));
else if (process.platform === 'win32') {
  const res = await fetch('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE');
  if (!res.ok) throw Error('Missing Node license');
  text.push(await res.text());
}
for (const file of [...licenses].sort()) text.push(file, readFileSync(file, 'utf8'));
writeFileSync(dir + 'NOTICES.txt', text.join('\n\n'));
