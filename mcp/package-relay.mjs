import { build } from 'esbuild';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const dir = 'src-tauri/target/release/studyflow-relay/';
mkdirSync(dir, { recursive: true });
await build({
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
