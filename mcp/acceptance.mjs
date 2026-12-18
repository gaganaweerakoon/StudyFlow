// Run after build:mcp with Playwright Core and Chromium. Tauri IPC is
// substituted with disposable SQLite, all browser and MCP traffic is real.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { request } from 'node:http';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createRelay } from './server.mjs';

const native = process.argv.includes('--native-ci') ? await import('./windows-ci.mjs') : null;
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE docs(document TEXT PRIMARY KEY,revision INTEGER,data TEXT)');
const ui = express().use(express.static('dist')).listen(0, '127.0.0.1');
await once(ui, 'listening');
const origin = native ? 'http://tauri.localhost' : 'http://127.0.0.1:' + ui.address().port;
const tls = process.argv.includes('--local-https');
const cert = tls && readFileSync(process.env.NODE_EXTRA_CA_CERTS);
const browserArgs = [];
let proxy, capturedRedirect;
if (tls) {
  assert.ok(!native);
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  browserArgs.push(
    '--ignore-certificate-errors-spki-list=' + createHash('sha256').update(spki).digest('base64'),
  );
  proxy = createServer({ cert, key: readFileSync(process.env.TEST_RELAY_KEY) }, (req, res) => {
    const upstream = request(
      {
        hostname: '127.0.0.1',
        port: server.address().port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (response) => {
        if (req.url === '/consent' && response.statusCode === 303) {
          // End the browser flow at the test proxy, before a redirect could leave loopback.
          capturedRedirect = new URL(response.headers.location);
          response.resume();
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('Callback captured');
          return;
        }
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  }).listen(0, '127.0.0.1');
  await once(proxy, 'listening');
}
const issuer = tls ? 'https://127.0.0.1:' + proxy.address().port : 'https://studyflow.example';
const relay = createRelay(issuer, origin);
const local = relay.local.listen(43181, '127.0.0.1');
const server = relay.app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = tls ? issuer : 'http://127.0.0.1:' + server.address().port;
let { browser, page } = native
  ? await native.launch()
  : {
      browser: await chromium.launch({
        args: browserArgs,
        executablePath: process.env.CHROME || '/usr/bin/chromium',
      }),
    };
const client = new Client({ name: 'mcp-test', version: '1' });
let failSave = false;
let raceEdit;
try {
  if (!native) {
    page = await browser.newPage({ viewport: { width: 1370, height: 1020 } });
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => console.error(e));
    await page.exposeFunction('native', async (cmd, { document, revision, data }) => {
      if (cmd === 'load_snapshot') {
        const r = db.prepare('SELECT * FROM docs WHERE document=?').get(document);
        return r ? { revision: r.revision, data: JSON.parse(r.data) } : null;
      }
      if (cmd === 'save_snapshot') {
        if (failSave) throw Error('disk full');
        if (raceEdit && data.mcpReceipts?.at(-1)?.id === 'test-race-1') {
          const edit = raceEdit;
          raceEdit = undefined;
          await edit();
        }
        const r = db.prepare('SELECT revision FROM docs WHERE document=?').get(document);
        assert.equal(revision, r?.revision ?? 0);
        db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run(
          document,
          revision + 1,
          JSON.stringify(data),
        );
        return revision + 1;
      }
      if (cmd === 'assistant_saved_providers') return [];
      if (cmd === 'check_for_app_update') return { available: false, current_version: '2.1.3' };
      return null;
    });
    await page.addInitScript(() => {
      window.isTauri = true;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
      const callbacks = [];
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: (fn) => callbacks.push(fn) - 1,
        unregisterCallback: () => {},
        invoke: async (cmd, args = {}) =>
          cmd === 'plugin:event|listen' ? args.handler : window.native(cmd, args),
      };
    });
    await page.goto(origin);
  }
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole('button', { name }).first();
  await button(/Settings/).click();
  await button(/^Advanced/).click();
  const permission = (name) => page.getByRole('switch', { name, exact: true });
  async function enable(name) {
    await permission(name).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Enable for this connection' }).click();
  }
  const capture = async (name, locator, options = {}) => {
    if (process.env.MCP_GUIDE && !native) {
      await page.waitForTimeout(400);
      await locator.screenshot({
        path: 'src/mcp/guide/' + name + '.jpg',
        type: 'jpeg',
        quality: 88,
        animations: 'disabled',
        ...options,
      });
    }
  };
  if (!process.env.MCP_GUIDE) {
    await button('View screenshot guide').click();
    for (let i = 0; i < 5; i++) {
      const guide = page.getByRole('dialog');
      await guide.locator('img').waitFor();
      assert.ok(
        await guide.locator('img').evaluate(async (el) => {
          await el.decode();
          return el.naturalWidth > 200;
        }),
      );
      await guide.getByRole('button', { name: i === 4 ? 'Done' : 'Next', exact: true }).click();
    }
  }
  await capture('setup', page.locator('#mcp-settings').locator('..').locator('..'));
  assert.ok(await permission('Edit study records').isDisabled());
  await page.getByRole('combobox', { name: 'Connection method' }).selectOption('external');
  await page.locator('input[name=key]').fill(relay.key);
  await button('Connect workspace').click();
  const pin = await page.locator('#mcp-settings code').innerText();
  assert.ok(await permission('Edit study records').isDisabled());
  await capture('pair', page.locator('#mcp-settings'), {
    mask: [page.locator('#mcp-settings code')],
    maskColor: '#64748b',
  });
  const unsigned = await fetch('http://127.0.0.1:43181/poll', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(unsigned.status, 401);
  const metadata = await (await fetch(base + '/.well-known/oauth-authorization-server')).json();
  assert.ok(metadata.authorization_response_iss_parameter_supported);
  const protectedResource = await (await fetch(base + '/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(protectedResource.authorization_servers[0], metadata.issuer);
  const unauthorized = await fetch(base + '/mcp', { method: 'POST' });
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get('www-authenticate'), /oauth-protected-resource\/mcp/);
  assert.equal((await fetch(base + '/pair', { method: 'POST' })).status, 404);
  const json = (body) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(
    (await fetch(base + '/register', json({ redirect_uris: ['https://malicious.example'] }))).status,
    400,
  );
  const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const { client_id } = await (
    await fetch(
      base + '/register',
      json({ redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' }),
    )
  ).json();
  assert.ok(client_id);
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: 'testing',
    resource: issuer + '/mcp',
  });
  const invalid = await fetch(base + '/authorize?' + query + '&scope=admin', { redirect: 'manual' });
  const rejected = new URL(invalid.headers.get('location'));
  assert.equal(rejected.searchParams.get('iss'), metadata.issuer);
  assert.ok(rejected.searchParams.has('error'));
  let params;
  if (tls) {
    const consent = await browser.newPage();
    consent.setDefaultTimeout(10000);
    await consent.route('**/*', (route) =>
      new URL(route.request().url()).origin === issuer ? route.continue() : route.abort(),
    );
    await consent.goto(base + '/authorize?' + query);
    await consent.getByLabel('One-time code from StudyFlow').fill(pin);
    await consent.getByRole('button', { name: 'Allow workspace access' }).click();
    await consent.getByText('Callback captured').waitFor();
    assert.equal(capturedRedirect.origin + capturedRedirect.pathname, redirect_uri);
    params = capturedRedirect.searchParams;
    await consent.close();
    console.log('PASS local HTTPS proxy, secure cookie and browser OAuth redirect interception');
  } else {
    const auth = await fetch(base + '/authorize?' + query);
    assert.equal(auth.status, 200);
    const consentHTML = await auth.text();
    if (process.env.MCP_GUIDE && !native) {
      const consentPage = await browser.newPage();
      await consentPage.setContent(consentHTML);
      await capture('authorize', consentPage.locator('main'));
      await consentPage.close();
    }
    const nonce = consentHTML.match(/name="nonce" value="([^"]+)"/)[1];
    const allowed = await fetch(base + '/consent', {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: issuer, cookie: auth.headers.get('set-cookie').split(';')[0] },
      body: new URLSearchParams({ nonce, pin }),
    });
    assert.equal(allowed.status, 303);
    params = new URL(allowed.headers.get('location')).searchParams;
  }
  assert.equal(params.get('iss'), metadata.issuer);
  assert.equal(params.get('state'), 'testing');
  const token = (body) =>
    fetch(base + '/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id, redirect_uri, resource: issuer + '/mcp', ...body }),
    });
  const grant = { grant_type: 'authorization_code', code: params.get('code'), code_verifier: verifier };
  assert.equal((await token({ ...grant, code_verifier: 'bad' })).status, 400);
  const first = await (await token(grant)).json();
  assert.ok(first.refresh_token);
  assert.equal((await token(grant)).status, 400);
  const refresh = { grant_type: 'refresh_token', refresh_token: first.refresh_token };
  const { access_token } = await (await token(refresh)).json();
  assert.ok(access_token);
  assert.equal((await token(refresh)).status, 400);
  const headers = { Authorization: 'Bearer ' + access_token };
  assert.equal(
    (await fetch(base + '/mcp', { headers: { Authorization: 'Bearer ' + first.access_token } })).status,
    401,
  );
  assert.equal(
    (await fetch(base + '/mcp', { headers: { ...headers, Origin: 'https://malicious.example' } })).status,
    403,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers } }),
  );
  const discovered = (await client.listTools()).tools;
  for (const name of ['apply', 'delete', 'undo'])
    assert.equal(discovered.find((t) => t.name === 'studyflow_' + name)?.annotations.readOnlyHint, false);
  async function call(name, args, fail = false) {
    const response = await client.callTool({ name: 'studyflow_' + name, arguments: args });
    assert.equal(Boolean(response.isError), fail, response.content[0].text);
    return JSON.parse(response.content[0].text);
  }
  await call('schema', { collection: 'notes' });
  const initial = await call('list', { collection: 'subjects' });
  await page.locator('#mcp-settings code').waitFor({ state: 'detached' });
  await capture('connected', page.locator('#mcp-settings'), { mask: [page.locator('#mcp-settings code')] });
  const changes = [
    { collection: 'subjects', alias: 's', values: { name: 'Physics' } },
    { collection: 'units', alias: 'u', values: { subjectId: '$s', title: 'Mechanics' } },
    { collection: 'chapters', alias: 'c', values: { subjectId: '$s', unitId: '$u', title: 'Dynamics' } },
    { collection: 'topics', values: { subjectId: '$s', chapterId: '$c', title: 'Forces' } },
    {
      collection: 'notes',
      values: {
        title: 'Inertia',
        content: '## First law',
        subjectId: '$s',
        syllabusLinks: { chapterIds: ['$c'] },
      },
    },
  ];
  const args = { version: initial.version, changes };
  assert.match(await call('apply', args, true), /Disabled/);
  assert.match(await call('list', { collection: 'notes' }, true), /Private notes/);

  await permission('Edit study records').click();
  await capture('confirm', page.getByRole('dialog'));
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await permission('Edit study records').isChecked(), false);
  await enable('Edit study records');
  await enable('Private notes');
  assert.match(await call('apply', args, true), /Bulk changes/);
  await enable('Bulk changes');
  assert.ok((await call('apply', { ...args, preview: true })).preview);
  const created = await call('apply', args);
  assert.ok(created.saved);
  await call('apply', args, true);
  const id = created.results.at(-1).id;
  await button(/^Notes/).click();
  await page.locator('input[value="Inertia"]').waitFor();
  const read = await call('read', { collection: 'notes', id });
  assert.equal(read.record.content, '## First law');
  const patch = {
    version: read.version,
    changes: [{ collection: 'notes', id, values: { title: 'Inertia revised', content: '# Updated' } }],
  };
  if (!native) {
    failSave = true;
    await call('apply', patch, true);
    await page.locator('input[value="Inertia"]').waitFor();
    failSave = false;
  }
  assert.ok((await call('apply', patch)).saved);
  await page.locator('input[value="Inertia revised"]').waitFor();
  await page.getByLabel('Note title', { exact: true }).fill('Local edit');
  await page.waitForTimeout(600);
  assert.equal((await call('read', { collection: 'notes', id })).record.title, 'Local edit');
  if (!native) {
    raceEdit = () => page.getByLabel('Note title', { exact: true }).fill('Local wins');
    const race = await call(
      'apply',
      {
        operationId: 'test-race-1',
        version: (await call('list', { collection: 'tasks' })).version,
        changes: [
          { collection: 'tasks', values: { title: 'Should roll back' } },
          { collection: 'notes', id, values: { title: 'Remote' } },
        ],
      },
      true,
    );
    assert.match(race, /rolled back/);
    assert.equal((await call('list', { collection: 'tasks' })).total, 0);
    assert.equal((await call('read', { collection: 'notes', id })).record.title, 'Local wins');
    await page.getByLabel('Note title', { exact: true }).fill('Local edit');
    await page.waitForTimeout(600);
  }
  const after = await call('list', { collection: 'notes' });
  const task = await call('apply', {
    version: after.version,
    changes: [{ collection: 'tasks', values: { title: 'Temporary' } }],
  });
  const deletion = {
    operationId: 'delete-task-1',
    version: task.version,
    collection: 'tasks',
    id: task.results[0].id,
  };
  assert.match(await call('delete', deletion, true), /Delete and undo/);
  await button(/Settings/).click();
  await button(/^Advanced/).click();
  await enable('Delete and undo');
  const removed = await call('delete', deletion);
  assert.equal((await call('delete', deletion)).replayed, true);
  assert.ok(removed.saved);
  assert.equal((await call('list', { collection: 'tasks' })).total, 0);
  assert.ok(
    (
      await call('undo', {
        operationId: 'undo-test-01',
        targetOperationId: removed.operationId,
        version: removed.version,
      })
    ).saved,
  );
  assert.equal((await call('list', { collection: 'tasks' })).total, 1);
  await enable('Control the focus timer');
  await enable('Study history and grading');
  async function timer(action, settings = {}) {
    const state = await call('inspect', { view: 'timer' });
    return call('timer', {
      version: state.version,
      runId: state.runId,
      operationId: 'timer-test-' + action,
      action,
      ...settings,
    });
  }
  assert.ok((await timer('start', { subjectId: created.results[0].id, minutes: 25 })).saved);
  await page.waitForTimeout(1300);
  assert.ok((await timer('pause')).saved);
  assert.ok((await timer('finish')).saved);
  assert.equal((await call('list', { collection: 'focusHistory' })).total, 1);
  await button('Disconnect ChatGPT').click();
  assert.ok(await permission('Edit study records').isDisabled());
  for (const toggle of await page.getByRole('switch').all()) assert.equal(await toggle.isChecked(), false);
  assert.equal(await permission('Edit study records').isChecked(), false);
  await page.waitForTimeout(300);
  assert.equal((await fetch(base + '/mcp', { headers })).status, 401);
  if (native) {
    await native.closeNative(browser);
    ({ browser, page } = await native.launch());
    page.setDefaultTimeout(15000);
  } else await page.reload();
  await button(/^Notes/).click();
  await page.locator('input[value="Local edit"]').waitFor();
  if (native) {
    await button(/^Subjects/).click();
    await page.getByText('Physics', { exact: true }).first().waitFor();
    console.log('PASS native Windows OAuth, MCP, live edits in both directions and process restart');
  } else {
    const data = JSON.parse(db.prepare("SELECT data FROM docs WHERE document='workspace'").get().data);
    assert.equal(data.subjects[0].chapters[0].topics[0].title, 'Forces');
    assert.equal(data.notes.length, 1);
    assert.equal(data.notes[0].content, '# Updated');
    console.log('PASS OAuth, MCP SDK, live desktop, failed save, stale replay, disconnect and SQLite reopen');
  }
} finally {
  await client.close();
  if (native) await native.closeNative(browser);
  else await browser.close();
  for (const http of [ui, server, local, proxy].filter(Boolean)) {
    http.close();
    http.closeAllConnections();
  }
  db.close();
}
