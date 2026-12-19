import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createHash, randomBytes } from 'node:crypto';

test(
  'ChatGPT transport, browser consent, renewal, isolation and reconnect',
  { timeout: 30000 },
  async (t) => {
    const origin = 'https://example.workers.dev';
    const script = (
      await build({
        entryPoints: ['worker.mjs'],
        external: ['cloudflare:*'],
        bundle: true,
        format: 'esm',
        write: false,
      })
    ).outputFiles[0].text;
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        cf: false,
        workers: [
          {
            name: 'studyflow',
            modules: true,
            script,
            compatibilityFlags: ['global_fetch_strictly_public'],
            compatibilityDate: '2026-10-01',
            bindings: { ORIGIN: origin },
            kvNamespaces: ['OAUTH_KV'],
            durableObjects: { ROOM: { className: 'Room', useSQLite: true } },
          },
        ],
      }),
    );
    t.after(() => mf.dispose());
    const fetch = (path, init = {}) => mf.dispatchFetch(origin + path, { redirect: 'manual', ...init });
    const post = (path, body, headers = {}) =>
      fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    const rpc = (method, params = {}, token) =>
      post(
        '/mcp',
        { jsonrpc: '2.0', id: 1, method, params },
        token ? { authorization: 'Bearer ' + token } : {},
      );
    assert.equal((await rpc('tools/list')).status, 401);
    const meta = await (await fetch('/.well-known/oauth-authorization-server')).json();
    assert.ok(meta.scopes_supported.includes('offline_access'));
    assert.ok(meta.authorization_response_iss_parameter_supported);
    const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
    assert.equal((await post('/register', { redirect_uris: ['https://evil.invalid/'] })).status, 400);
    const client = await (
      await post('/register', {
        client_name: 'ChatGPT',
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      })
    ).json();
    assert.ok(client.client_id);
    const client_id = client.client_id,
      resource = origin + '/mcp';
    const code_verifier = randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: 'code',
      resource,
      scope: 'study.read notes.create offline_access',
      state: 'csrf-test',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
    });
    const socket = async (secret) => {
      const r = await fetch('/desktop', {
        headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': 'studyflow, ' + secret },
      });
      assert.equal(r.status, 101);
      const ws = r.webSocket;
      const hello = new Promise((resolve) =>
        ws.addEventListener('message', (e) => resolve(JSON.parse(e.data)), { once: true }),
      );
      ws.accept();
      return [ws, await hello];
    };
    const key = randomBytes(32).toString('hex');
    const [ws, hello] = await socket(key);
    assert.equal(hello.status, 'pair');
    const consent = async (code) => {
      const r = await fetch('/authorize?' + query);
      const html = await r.text();
      assert.equal(r.status, 200, html);
      assert.equal(r.headers.get('Referrer-Policy'), 'same-origin');
      const handle = /name=handle value="([^"]+)"/.exec(html)[1];
      const cookie = r.headers
        .getSetCookie()
        .map((s) => s.split(';')[0])
        .join('; ');
      const body = new URLSearchParams({ decision: 'approve', handle, code });
      assert.equal(
        (await fetch('/authorize', { method: 'POST', headers: { origin: 'null', cookie }, body })).status,
        400,
      );
      return fetch('/authorize', {
        method: 'POST',
        headers: { origin, cookie },
        body,
      });
    };
    const approved = await consent(hello.code);
    assert.equal(approved.status, 302, await approved.text());
    const code = new URL(approved.headers.get('Location')).searchParams.get('code');
    assert.equal((await consent(hello.code)).status, 400);
    const exchange = async (args) => {
      const response = await fetch('/token', {
        method: 'POST',
        body: new URLSearchParams({ client_id, resource, ...args }),
      });
      const data = await response.json();
      assert.equal(response.status, 200, data.error_description);
      return data;
    };
    const connected = new Promise((resolve) =>
      ws.addEventListener('message', (e) => resolve(JSON.parse(e.data)), { once: true }),
    );
    const creds = await exchange({ grant_type: 'authorization_code', code, redirect_uri, code_verifier });
    assert.ok(creds.refresh_token);
    assert.equal((await connected).status, 'linked');
    const { access_token, refresh_token } = await exchange({
      grant_type: 'refresh_token',
      refresh_token: creds.refresh_token,
    });
    const call = async (method, params) => (await rpc(method, params, access_token)).json();
    assert.ok((await call('initialize')).result.capabilities.tools);
    assert.equal((await call('tools/list')).result.tools.length, 5);
    assert.equal((await call('tools/call', { name: 'delete_note' })).error.code, -32602);
    const [stranger] = await socket(randomBytes(32).toString('hex'));
    stranger.addEventListener('message', () => assert.fail('cross-device request'));
    const overview = () => call('tools/call', { name: 'study_overview' });
    function answer(s) {
      s.addEventListener('message', (e) => {
        const { id, name } = JSON.parse(e.data);
        if (id) s.send(JSON.stringify({ id, result: { answered: name } }));
      });
    }
    answer(ws);
    assert.match((await overview()).result.content[0].text, /study_overview/);
    const write = { name: 'create_note', arguments: { subject: 'Chemistry', title: 'Test', content: 'Fixture' } };
    const saved = await call('tools/call', write);
    assert.equal(JSON.parse(saved.result.content[0].text).answered, 'create_note');

    // A separate OAuth grant must not have write access, even if the PC would permit a note.
    query.set('scope', 'study.read offline_access');
    const [reader, challenge] = await socket(randomBytes(32).toString('hex'));
    const readConsent = await consent(challenge.code);
    assert.equal(readConsent.status, 302);
    const readGrant = await exchange({
      grant_type: 'authorization_code',
      code: new URL(readConsent.headers.get('Location')).searchParams.get('code'),
      redirect_uri, code_verifier,
    });
    const read = async (method, params) => (await rpc(method, params, readGrant.access_token)).json();
    assert.equal((await read('tools/list')).result.tools.length, 4);
    assert.equal((await read('tools/call', write)).error.code, -32602);
    answer(reader);
    for (const [name, args] of [
      ['study_overview', {}], ['study_tasks', {}],
      ['study_agenda', {date:'2026-01-02'}], ['study_focus', {from:'2026-01-02', to:'2026-01-02'}],
    ]) {
      const response = await read('tools/call', {name, arguments:args});
      assert.equal(JSON.parse(response.result.content[0].text).answered, name);
    }
    reader.send('disconnect');
    await new Promise((resolve) => reader.addEventListener('close', resolve));
    assert.ok((await read('tools/call', {name:'study_overview'})).result.isError);
    ws.close();
    const [again, status] = await socket(key);
    assert.equal(status.status, 'linked');
    answer(again);
    assert.equal((await overview()).result.isError, false);
    again.send('disconnect');
    await new Promise((resolve) => again.addEventListener('close', resolve));
    assert.ok((await overview()).result.isError);
    const afterRevocation = await fetch('/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id, resource, grant_type: 'refresh_token', refresh_token }),
    });
    assert.equal(afterRevocation.status, 400);
    assert.equal((await afterRevocation.json()).error, 'invalid_grant');
    stranger.close();
  },
);
