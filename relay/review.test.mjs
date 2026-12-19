import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { randomBytes, createHash } from 'node:crypto';

const origin = 'https://example.workers.dev';
const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const resource = origin + '/mcp';
const password = randomBytes(32).toString('base64url');
const code_verifier = randomBytes(32).toString('base64url');
const code_challenge = createHash('sha256').update(code_verifier).digest('base64url');
const login = { decision: 'review', username: 'reviewer', password };
const note = { subject: 'Chemistry', title: 'Ions', content: 'Atoms with a charge' };
const date = '2026-01-02';

test(
  'reviewer login uses the real consent and token flow without a desktop',
  { timeout: 60000 },
  async (t) => {
    const script = (
      await build({
        entryPoints: ['worker.mjs'],
        bundle: true,
        external: ['cloudflare:*'],
        format: 'esm',
        write: false,
      })
    ).outputFiles[0].text;
    const options = (secret) =>
      convertV4MiniflareOptions({
        cf: false,
        workers: [
          {
            name: 'studyflow',
            modules: true,
            script,
            compatibilityDate: '2026-10-01',
            compatibilityFlags: ['global_fetch_strictly_public'],
            bindings: {
              ORIGIN: origin,
              ...(secret ? { REVIEW_PASSWORD: secret, OPENAI_APPS_CHALLENGE: 'example-proof.A_3' } : {}),
            },
            kvNamespaces: ['OAUTH_KV'],
            durableObjects: { ROOM: { className: 'Room', useSQLite: true } },
          },
        ],
      });
    const mf = new Miniflare(options());
    t.after(() => mf.dispose());
    const request = (path, opts = {}) => mf.dispatchFetch(origin + path, { redirect: 'manual', ...opts });
    const post = (path, body, headers = {}) => request(path, { method: 'POST', body, headers });
    const registration = await post(
      '/register',
      JSON.stringify({
        client_name: 'Isolated fixture',
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
      { 'Content-Type': 'application/json' },
    );
    const { client_id } = await registration.json();
    const query = new URLSearchParams({
      client_id,
      redirect_uri,
      resource,
      state: 'test',
      scope: 'study.read notes.create offline_access',
      response_type: 'code',
      code_challenge_method: 'S256',
      code_challenge,
    });
    const token = (params) => post('/token', new URLSearchParams({ client_id, resource, ...params }));
    const renew = (refresh_token) => token({ grant_type: 'refresh_token', refresh_token });
    const authorize = async (fields, enabled = true) => {
      const response = await request('/authorize?' + query);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.equal(html.includes('Reviewer demo'), enabled);
      assert.equal(html.includes(password), false);
      assert.match(html, /PRIVACY.md/);
      const handle = /name=handle value="([^"]+)"/.exec(html)[1];
      const cookie = response.headers
        .getSetCookie()
        .map((s) => s.split(';')[0])
        .join('; ');
      const form = new URLSearchParams({ handle, ...fields });
      assert.equal((await post('/authorize', form, { origin: 'null', cookie })).status, 400);
      return post('/authorize', form, { origin, cookie });
    };
    const connect = async (write = false) => {
      const approved = await authorize(write ? { ...login, write: 'yes' } : login);
      assert.equal(approved.status, 302);
      const location = new URL(approved.headers.get('location'));
      assert.equal(location.origin + location.pathname, redirect_uri);
      const response = await token({
        grant_type: 'authorization_code',
        code: location.searchParams.get('code'),
        redirect_uri,
        code_verifier,
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const rpc = async (auth, name, args = {}) => {
      const r = await post(
        '/mcp',
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth.access_token },
      );
      assert.equal(r.status, 200);
      const data = await r.json();
      if (data.error) return data.error;
      return JSON.parse(data.result.content[0].text);
    };
    const challenge = '/.well-known/openai-apps-challenge';
    assert.equal((await request(challenge)).status, 404);
    assert.equal((await authorize(login, false)).status, 403);
    await mf.setOptions(options(password));
    if (process.env.REVIEW_FRAMES) {
      const { record } = await import('./submission/walkthrough.mjs');
      await record({ origin, query, request, token, redirect_uri, code_verifier, password, rpc });
    }
    const proof = await request(challenge);
    assert.equal(proof.status, 200);
    assert.equal(await proof.text(), 'example-proof.A_3');
    assert.match(proof.headers.get('Content-Type'), /^text\/plain/);
    assert.equal((await post(challenge, '')).status, 405);
    assert.equal(
      (await authorize({ ...login, password: randomBytes(32).toString('base64url') })).status,
      403,
    );
    assert.equal((await authorize({ ...login, username: 'other' })).status, 403);
    assert.equal((await authorize({ ...login, code: 'a'.repeat(24) })).status, 403);
    const readonly = await connect();
    assert.match((await rpc(readonly, 'create_note', note)).error, /not enabled/);
    const writer = await connect(true);
    for (const [name, args, field, value] of [
      ['study_overview', {}, 'completed', 1],
      ['study_tasks', {}, 'title', 'Ionic bonds'],
      ['study_agenda', { date }, 'title', 'Bond revision'],
      ['study_focus', { from: date, to: date, subject: 'Chemistry' }, 'minutes', 20],
    ]) {
      const result = await rpc(writer, name, args);
      assert.equal(result.demo, true);
      assert.equal(result.rows[0][field], value);
    }
    assert.equal((await rpc(writer, 'study_agenda', { date: '2026-01-01' })).rows.length, 0);
    assert.equal((await rpc(writer, 'create_note', { ...note, subject: 'Unknown' })).saved, undefined);
    assert.deepEqual(await rpc(writer, 'create_note', note), { demo: true, saved: true, duplicate: false });
    const refreshed = await renew(writer.refresh_token);
    assert.equal(refreshed.status, 200);
    const same = await refreshed.json();
    assert.equal((await rpc(same, 'create_note', note)).duplicate, true);
    const fresh = await connect(true);
    assert.equal((await rpc(fresh, 'create_note', note)).duplicate, false);
    for (let i = 1; i < 12; i++)
      assert.ok((await rpc(fresh, 'create_note', { ...note, title: 'Sample ' + i })).saved);
    assert.match((await rpc(fresh, 'create_note', { ...note, title: 'Full' })).error, /full/);
    query.set('scope', 'study.read offline_access');
    const limited = await connect(true);
    assert.equal((await rpc(limited, 'create_note', note)).code, -32602);
    await mf.setOptions(options(randomBytes(32).toString('base64url')));
    assert.match((await rpc(same, 'study_overview')).error, /ended/);
    assert.equal((await renew(same.refresh_token)).status, 400);
    await mf.setOptions(options());
    assert.match((await rpc(fresh, 'create_note', note)).error, /ended/);
    assert.equal((await renew(fresh.refresh_token)).status, 400);

    // Exercise the SQLite alarm on an isolated object with a shortened clock.
    // A retained record would reject a different expiry or report a duplicate.
    const rooms = await mf.getDurableObjectNamespace('ROOM');
    const room = rooms.get(rooms.idFromName('review-' + crypto.randomUUID()));
    const draft = { subjectId: 'chem', title: 'Sample', content: 'Sample text' };
    const deadline = Date.now() + 1500;
    assert.equal((await room.saveReviewNote(deadline, draft)).duplicate, false);
    assert.equal((await room.saveReviewNote(deadline, draft)).duplicate, true);
    await new Promise((resolve) => setTimeout(resolve, 3200));
    assert.equal((await room.saveReviewNote(deadline, draft)).error, 'Inactive demo.');
    assert.equal((await room.saveReviewNote(Date.now() + 30000, draft)).duplicate, false);
  },
);
