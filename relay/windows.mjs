// Disposable, public GitHub-hosted Windows runner only. No installer, release keys,
// screenshots, traces, persistent user profiles or OAuth values in the logs.
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import config from '../src/chatgpt/config.json' with { type: 'json' };

const { origin } = config;
const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const resource = origin + '/mcp';
const executable = resolve('src-tauri/target/debug/studyflow.exe');
let client_id, tokens, stage;
function step(label) {
  console.log(label);
  stage = label;
}
function check(value) {
  if (!value) throw Error('check failed');
}
async function request(path, options = {}, status = 200) {
  const response = await fetch(origin + path, {
    ...options,
    redirect: 'manual',
    signal: AbortSignal.timeout(25000),
  });
  if (response.status !== status) {
    console.log(path.split('?')[0], 'HTTP', response.status);
    throw Error('unexpected status');
  }
  return response;
}
function token(params) {
  return request('/token', { method: 'POST', body: new URLSearchParams({ client_id, resource, ...params }) });
}
async function pair(code) {
  step('Authorize the new empty workspace for read access');
  check(/^[a-f0-9]{24}$/.test(code));
  const registration = await request(
    '/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'StudyFlow Windows smoke test',
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    },
    201,
  );
  ({ client_id } = await registration.json());
  const code_verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('hex');
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    resource,
    state,
    scope: 'study.read offline_access',
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
  });
  const form = await request('/authorize?' + query);
  const cookie = form.headers
    .getSetCookie()
    .map((s) => s.split(';')[0])
    .join('; ');
  const handle = /name=handle value="([^"]+)"/.exec(await form.text())?.[1];
  check(handle && cookie && form.headers.get('referrer-policy') === 'same-origin');
  const approved = await request(
    '/authorize',
    {
      method: 'POST',
      headers: { origin, cookie },
      body: new URLSearchParams({ handle, code, decision: 'approve' }),
    },
    302,
  );
  const callback = new URL(approved.headers.get('Location'));
  check(callback.origin + callback.pathname === redirect_uri && callback.searchParams.get('state') === state);
  tokens = await (
    await token({
      grant_type: 'authorization_code',
      code: callback.searchParams.get('code'),
      code_verifier,
      redirect_uri,
    })
  ).json();
  check(tokens.access_token && tokens.refresh_token);
}
async function overview(revoked = false) {
  const r = await request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokens.access_token },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'study_overview', arguments: {} },
    }),
  });
  const { result } = await r.json();
  check(result.isError === revoked);
  if (!revoked) check(Array.isArray(JSON.parse(result.content[0].text).rows));
}
step('Require a disposable Windows machine with no prior workspace');
check(
  process.platform === 'win32' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.GITHUB_REPOSITORY === 'gaganaweerakoon/StudyFlow' &&
    process.env.GITHUB_REF === 'refs/heads/feature/chatgpt-connect' &&
    !existsSync(join(process.env.LOCALAPPDATA, 'io.github.gaganaweerakoon.studyflowoffline')) &&
    existsSync(executable) &&
    origin === 'https://studyflow-connect.gaganaweerakoon.workers.dev',
);

// Only the test driver and this private pipe see the one-use challenge. The
// native process owns the device credential through both restarts.
const driver = spawn('python', ['-u', 'relay/windows-ui.py', executable], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const finished = new Promise(resolve => driver.on('exit', resolve));
driver.stdin.on('error', () => {});
try {
  let phase = 0;
  for await (const message of createInterface({input: driver.stdout})) {
    if (phase === 0) await pair(message);
    else if (phase === 1 || phase === 2) {
      check(message === 'linked');
      step(phase === 1 ? 'Check live overview' : 'Check original grant after process restart');
      await overview();
    } else if (phase === 3) {
      check(message === 'removed');
      step('Check access after removal');
      await overview(true);
    } else throw Error('unexpected driver state');
    phase++;
    driver.stdin.write('ok\n');
  }
  check((await finished) === 0 && phase === 4);
  console.log('PASS live Windows pairing, read, restart, read with original token and removal');
} catch {
  console.error('FAIL', stage);
  process.exitCode = 1;
} finally {
  driver.stdin.end();
  if (tokens?.refresh_token) {
    try {
      await token({ token: tokens.refresh_token, token_type_hint: 'refresh_token' });
      console.log('PASS OAuth grant revoked');
    } catch {
      console.error('FAIL revoking synthetic grant');
      process.exitCode = 1;
    }
  }
}
