// Disposable, public GitHub-hosted Windows runner only. No installer, release keys,
// screenshots, traces, persistent user profiles or OAuth values in the logs.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import config from '../src/chatgpt/config.json' with { type: 'json' };

const { origin, sha256, size } = config;
const url = origin + '/' + sha256 + '.js';
const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const resource = origin + '/mcp';
const executable = resolve('src-tauri/target/debug/studyflow.exe');
let child, page, browser, card, client_id, tokens, stage;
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
async function settings() {
  await page.getByText('Settings', { exact: true }).first().click();
  await page.getByText('Pip', { exact: true }).first().click();
  card = page.getByRole('region', { name: 'ChatGPT connection' });
  await card.waitFor();
}
async function launch(port) {
  step('Open the offline Tauri executable in WebView2');
  child = spawn(executable, [], {
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: join(process.env.RUNNER_TEMP, 'studyflow-test-webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + port,
    },
  });
  // Wait for the runtime before attaching. Keep the same WebView profile on relaunch.
  let endpoint;
  for (let i = 0; i < 90 && !endpoint; i++) {
    check(child.exitCode === null);
    try {
      const discovery = await fetch('http://127.0.0.1:' + port + '/json/version', {
        signal: AbortSignal.timeout(1500),
      });
      endpoint = (await discovery.json()).webSocketDebuggerUrl;
    } catch {
      await delay(500);
    }
  }
  check(endpoint && new URL(endpoint).port === String(port));
  step('Attach to the disposable WebView2 process');
  browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 });
  step('Locate the packaged Tauri page');
  for (let i = 0; i < 80; i++) {
    page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => /^https?:\/\/tauri\.localhost\//.test(p.url()));
    if (page) break;
    await delay(250);
  }
  check(page);
  page.setDefaultTimeout(30000);
  step('Open Settings and Pip');
  await settings();
}
async function shutdown() {
  if (browser) await browser.close().catch(() => {});
  browser = page = card = undefined;
  if (child && child.exitCode === null) {
    try {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', '(Get-Process -Id ' + child.pid + ').CloseMainWindow()'],
        { stdio: 'ignore' },
      );
    } catch {}
    for (let i = 0; i < 40 && child.exitCode === null; i++) await delay(250);
    if (child.exitCode === null) child.kill();
    await delay(1200);
  }
}
async function test() {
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
  await launch(9361);
  step('Check disabled state and offline navigation');
  await card.getByText('Optional download').waitFor();
  check(!(await page.evaluate(() => caches.has('studyflow-chatgpt'))));
  await page.getByText('Study Planner', { exact: true }).first().click();
  await page.getByText('Tasks', { exact: true }).first().click();
  await settings();
  const install = () => card.getByText(/Download & connect/).click();
  const remove = () => card.getByText('Disconnect & remove').click();
  step('Reject a same-size corrupt download before pairing');
  let intercepted = false;
  await page.route(url, (route) => {
    intercepted = true;
    return route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: Buffer.alloc(size),
    });
  });
  await install();
  await card.getByText(/Could not load/).waitFor();
  check(intercepted);
  await page.unroute(url);
  await remove();
  step('Fetch the pinned production add-on and check the cached bytes');
  await install();
  await card.getByText('Ready to pair').waitFor();
  check(
    await page.evaluate(
      async ({ url, size, sha256 }) => {
        const data = await (await (await caches.open('studyflow-chatgpt')).match(url)).arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
        return (
          data.byteLength === size &&
          Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') === sha256
        );
      },
      { url, size, sha256 },
    ),
  );
  await pair(await card.locator('code').innerText());
  await card.getByText('Connected on this PC').waitFor();
  await overview();
  step('Close the native process and verify automatic reconnect with the original grant');
  await shutdown();
  await launch(9362);
  step('Confirm the original connection without re-entering a code');
  await card.getByText('Connected on this PC').waitFor();
  await card.getByText(/Read-only access/).waitFor();
  await overview();
  console.log('PASS Windows download integrity, live pairing, native restart and MCP read');
  step('Disconnect, verify access denied and remove the cached module');
  await remove();
  await card.getByText('Optional download').waitFor();
  check(!(await page.evaluate(() => caches.has('studyflow-chatgpt'))));
  await delay(1500);
  await overview(true);
  step('Verify disabled startup after removal');
  await shutdown();
  await launch(9363);
  await card.getByText('Optional download').waitFor();
  step('Simulate a missing download and navigate the offline workspace');
  await page.route(url, (route) => route.abort('internetdisconnected'));
  await install();
  await card.getByText(/Could not load/).waitFor();
  await remove();
  await page.getByText('Focus Timer', { exact: true }).first().click();
  await page.getByRole('tab', { name: /History/ }).click();
  await page.getByText('Log study time', { exact: true }).waitFor();
  console.log('PASS removal, offline startup and unavailable Worker');
}
try {
  await test();
} catch (error) {
  console.error('FAIL', stage);
  console.log('Failure type', error.name, 'app exit', child?.exitCode);
  if (stage === 'Open the offline Tauri executable in WebView2') {
    console.log('WebView2 process count', execFileSync('powershell.exe', [
      '-NoProfile', '-Command', '@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue).Count',
    ], {encoding:'utf8'}).trim());
  }
  const status = await card
    ?.getByRole('status')
    .textContent({ timeout: 1000 })
    .catch(() => null);
  if (status && !/[0-9a-f]{20}/i.test(status)) console.log('Connection status', status.slice(0, 95));
  process.exitCode = 1;
} finally {
  if (
    await card
      ?.getByText('Disconnect & remove')
      .isVisible()
      .catch(() => false)
  )
    await card
      .getByText('Disconnect & remove')
      .click({ timeout: 3000 })
      .catch(() => {});
  if (tokens?.refresh_token) {
    try {
      await token({ token: tokens.refresh_token, token_type_hint: 'refresh_token' });
      console.log('PASS OAuth grant revoked');
    } catch {
      console.error('FAIL revoking synthetic grant');
      process.exitCode = 1;
    }
  }
  await shutdown();
}
