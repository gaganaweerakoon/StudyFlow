// A disposable TLS endpoint and a real browser consent form, with no public traffic.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const dir = mkdtempSync(join(tmpdir(), 'studyflow-tls-'));
const cert = join(dir, 'test.pem');
const key = join(dir, 'key.pem');
try {
  execFileSync(
    'openssl',
    [
      'req',
      '-new',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-out',
      cert,
      '-keyout',
      key,
    ],
    { stdio: 'pipe' },
  );
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'mcp/acceptance.mjs', '--local-https'], {
    env: { ...process.env, NODE_EXTRA_CA_CERTS: cert, TEST_RELAY_KEY: key },
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
