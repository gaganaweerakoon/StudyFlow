// Preserve the exact signed NSIS bytes exercised by the Windows preview run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [input, output] = process.argv.slice(2);
const version = '2.1.4';
const source = 'StudyFlow-MCP_' + version + '_x64-setup.exe';
const target = 'StudyFlow-Offline_' + version + '_x64-setup.exe';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const installer = readFileSync(join(input, source));
const signature = readFileSync(join(input, source + '.sig'));
assert.equal(digest(installer), 'c89c84b2d95da3ef627b50915faac3694838ac229f44235a56a36d666d3909ca');
assert.equal(digest(signature), '216b0b07e017d39f18127f425caf335adb543e1b126e2921c8495ca77dbdc1a4');

const manifest = {
  version,
  notes: 'Adds an optional ChatGPT MCP connection under Settings → Advanced. It is off by default. The bundled relay requires a trusted public HTTPS address for online use.',
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      url: 'https://github.com/gaganaweerakoon/StudyFlow/releases/download/v' + version + '/' + target,
      signature: signature.toString().trim(),
      size: installer.length,
    },
  },
};
mkdirSync(output);
const files = [
  [target, installer],
  [target + '.sig', signature],
  ['latest.json', JSON.stringify(manifest, null, 2) + '\n'],
];
for (const [name, bytes] of files) writeFileSync(join(output, name), bytes);
const sums = files.map(([name, bytes]) => digest(bytes) + '  ' + name);
writeFileSync(join(output, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
