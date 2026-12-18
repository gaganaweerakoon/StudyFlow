// Produce preview assets separately from StudyFlow Offline's stable update feed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
const config = JSON.parse(readFileSync('src-tauri/tauri.mcp.conf.json', 'utf8'));
const { version } = config;
assert.equal(version, '2.1.4');
assert.equal(config.bundle.createUpdaterArtifacts, true);
const source = 'src-tauri/target/release/bundle/nsis/';
const candidates = readdirSync(source).filter((name) => name.endsWith('-setup.exe'));
assert.equal(candidates.length, 1);
const dest = 'release-assets/';
mkdirSync(dest);
const name = 'StudyFlow-MCP_' + version + '_x64-setup.exe';
for (const suffix of ['', '.sig']) copyFileSync(source + candidates[0] + suffix, dest + name + suffix);
const read = (file) => readFileSync(dest + file);
const info = {
  version,
  notes: 'Optional ChatGPT MCP preview. Set up your connection in Settings → Advanced.',
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      url: 'https://github.com/gaganaweerakoon/StudyFlow/releases/download/v' + version + '-mcp/' + name,
      signature: read(name + '.sig').toString().trim(),
      size: read(name).length,
    },
  },
};
writeFileSync(dest + 'latest.json', JSON.stringify(info, null, 2) + '\n');
const lines = [name, name + '.sig', 'latest.json'].map(
  (file) => createHash('sha256').update(read(file)).digest('hex') + '  ' + file,
);
writeFileSync(dest + 'SHA256SUMS.txt', lines.join('\n') + '\n');
