import { OAuthProvider, OAuthError } from '@cloudflare/workers-oauth-provider';
import { enabled, authenticate, startReview, activeReview, reviewTool } from './review.mjs';
import { tools, valid } from './tools.mjs';
export { Room } from './room.mjs';

const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
const scopes = ['study.read', 'notes.create', 'offline_access'];
const room = (env, code) => env.ROOM.getByName(code);
const deny = (message = 'Connection refused. Start again from ChatGPT.', status = 400) =>
  new Response(message, { status, headers: { 'Cache-Control': 'no-store' } });
const json = (data) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
const escape = (s) => s.replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

async function consent(req, env) {
  const oauth = env.OAUTH_PROVIDER;
  if (req.method === 'GET') {
    const request = await oauth.parseAuthRequest(req);
    if (
      request.redirectUri !== redirect ||
      request.codeChallengeMethod !== 'S256' ||
      !request.codeChallenge ||
      !request.scope.includes('study.read') ||
      request.scope.some((s) => !scopes.includes(s))
    )
      return deny();
    const { handle, headers } = await oauth.beginConsent(request);
    headers.set('Content-Type', 'text/html;charset=UTF-8');
    headers.set('Cache-Control', 'no-store');
    // Keep Origin on the same-origin HTML form POST, but send no referrer to ChatGPT.
    headers.set('Referrer-Policy', 'same-origin');
    headers.set(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://chatgpt.com",
    );
    return new Response(
      `<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Connect StudyFlow</title><style>
      *{box-sizing:border-box}html{background:#f2f7f6}body{font:16px/1.5 system-ui;color:#193942;background:white;margin:4vh auto;max-width:34rem;padding:1.5rem 2rem;border:1px solid #d9e6e5;border-radius:1rem}
      h1{font-size:1.55rem;line-height:1.2;margin:.4rem 0 1rem}a,summary{color:#146353}summary{cursor:pointer;font-weight:600}
      details{border-top:1px solid #d9e6e5;padding-top:1rem}label{font-weight:500}
      input,button{font:inherit;border:1px solid #80959b;border-radius:.6rem;padding:.65rem}input{display:block;width:100%;margin:.4rem 0 1rem}
      button{cursor:pointer;background:white}button:first-of-type{background:#146353;color:white}</style>
      <h1>Connect StudyFlow to ChatGPT</h1>
      <p>ChatGPT can request subjects, exam dates, progress, study sessions, open tasks and focus totals${request.scope.includes('notes.create') ? ' and save new notes if enabled on this PC' : ''}. Existing notes and attachments stay private.</p>
      <p>Access can renew automatically. Disconnect in StudyFlow at any time. Only continue if you started this in your own ChatGPT account. You’ll return to chatgpt.com.</p>
      <p><a href="https://github.com/gaganaweerakoon/StudyFlow/blob/564a8b566e7e43980efef597207776b1b22c2e40/relay/PRIVACY.md" target="_blank" rel="noopener noreferrer">Privacy and retention</a></p>
      <form method="post" action="/authorize"><input type=hidden name=handle value="${escape(handle)}">
      <label>Paste your code from StudyFlow → Settings → Pip<input name=code autocomplete=off maxlength=32 required></label>
      <button name=decision value=approve>Connect once</button> <button name=decision value=deny formnovalidate>Cancel</button></form>
      ${
        enabled(env)
          ? `<details style="margin-top:2rem"><summary>Reviewer demo</summary>
        <p>Use only the assigned demo login and invented data. This sample workspace is separate from all PCs.
        Each login starts fresh. Demo notes are scheduled for deletion after 24 hours.</p>
        <form action="/authorize" method="post">
          <input type=hidden name=handle value="${escape(handle)}">
          <label>Demo username<input name=username autocomplete=username maxlength=64 required></label>
          <label>Demo password<input type=password name=password autocomplete=current-password maxlength=128 required></label>
          ${request.scope.includes('notes.create') ? '<label><input type=checkbox style="width:auto;display:inline" name=write value=yes> Allow creating demo notes</label><br>' : ''}
          <button name=decision value=review>Connect demo</button>
        </form></details>`
          : ''
      }</html>`,
      { headers },
    );
  }
  if (req.method !== 'POST' || req.headers.get('Origin') !== env.ORIGIN) return deny();
  const form = await req.formData();
  const handle = String(form.get('handle'));
  const review = form.get('decision') === 'review';
  if (review && (!authenticate(env, form) || form.has('code')))
    return deny('Demo sign-in unavailable. Start again from ChatGPT.', 403);
  if (!review && form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(req, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const code = String(form.get('code')).trim().toLowerCase();
  if (!review && !/^[0-9a-f]{24}$/.test(code))
    return deny('Check the code in Settings → Pip. Go back and paste it again.');
  const approved = await oauth.approveConsent(req, handle);
  let props;
  if (review) {
    props = await startReview(
      env,
      approved.request.scope.includes('notes.create') && form.get('write') === 'yes',
    );
  } else {
    const grant = await room(env, code).claim();
    if (!grant) return deny('Code expired or already used. Open StudyFlow and start a new connection.');
    props = { code, grant };
  }
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: review ? props.id : code,
    metadata: {},
    scope: approved.request.scope,
    props,
  });
  approved.headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

async function mcp(req, env, ctx) {
  if (req.method !== 'POST') return deny('POST required', 405);
  if (!ctx.auth.scope.includes('study.read')) return deny('Permission required', 403);
  const { id, method, params, jsonrpc } = await req.json();
  const fail = (code, message) => json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  const reply = (result) => json({ jsonrpc: '2.0', id, result });
  if (jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request');
  if (id === undefined && method.startsWith('notifications/')) return new Response(null, { status: 202 });
  if (typeof id !== 'number' && typeof id !== 'string') return fail(-32600, 'Expected request ID');
  if (method === 'initialize')
    return reply({
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'].includes(
        params?.protocolVersion,
      )
        ? params.protocolVersion
        : '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'StudyFlow', version: '1.0.0' },
    });
  if (method === 'ping') return reply({});
  const allowed = tools.filter((t) => t.annotations.readOnlyHint || ctx.auth.scope.includes('notes.create'));
  if (method === 'tools/list') return reply({ tools: allowed });
  if (method !== 'tools/call') return fail(-32601, 'Unknown method');
  const { name, arguments: args = {} } = params ?? {};
  if (!allowed.some((t) => t.name === name) || !valid(name, args))
    return fail(-32602, 'Unsupported tool or arguments');
  const { code, grant } = ctx.props;
  const result =
    ctx.props.review === true
      ? await reviewTool(env, ctx.props, name, args)
      : await room(env, code).run(grant, name, args);
  return reply({ content: [{ type: 'text', text: JSON.stringify(result) }], isError: Boolean(result.error) });
}

async function desktop(req, env) {
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return deny();
  const secret = /^studyflow,\s*([a-f0-9]{64})$/.exec(req.headers.get('Sec-WebSocket-Protocol') ?? '')?.[1];
  if (!secret) return deny();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  const code = Array.from(new Uint8Array(hash).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  return room(env, code).fetch('https://room.invalid/', {
    headers: { Upgrade: 'websocket', 'X-Code': code, 'Sec-WebSocket-Protocol': 'studyflow' },
  });
}

export default {
  async fetch(req, env, ctx) {
    const { pathname, origin } = new URL(req.url);
    if (origin !== env.ORIGIN || !origin.startsWith('https://')) return deny();
    if (Number(req.headers.get('Content-Length')) > 96000) return deny('Too large', 413);
    try {
      if (pathname === '/.well-known/openai-apps-challenge') {
        const challenge = env.OPENAI_APPS_CHALLENGE;
        if (typeof challenge !== 'string' || !/^[!-~]{1,2048}$/.test(challenge))
          return deny('Not found', 404);
        if (!['GET', 'HEAD'].includes(req.method)) return deny('Method not allowed', 405);
        return new Response(req.method === 'GET' ? challenge : null, {
          headers: {
            'Content-Type': 'text/plain;charset=UTF-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      if (pathname === '/desktop') return await desktop(req, env);
      if (pathname === '/register') {
        if (req.method !== 'POST') return deny();
        const meta = await req.clone().json();
        if (meta.redirect_uris?.length !== 1 || meta.redirect_uris[0] !== redirect) return deny();
      }
      if (
        pathname === '/mcp' &&
        req.headers.has('Origin') &&
        req.headers.get('Origin') !== 'https://chatgpt.com'
      )
        return deny('Forbidden', 403);
      const provider = new OAuthProvider({
        clientIdMetadataDocumentEnabled: false,
        apiRoute: '/mcp',
        apiHandler: { fetch: mcp },
        defaultHandler: {
          fetch: (r, e) =>
            new URL(r.url).pathname === '/authorize' ? consent(r, e) : deny('Not found', 404),
        },
        authorizeEndpoint: '/authorize',
        tokenEndpoint: '/token',
        clientRegistrationEndpoint: '/register',
        tokenExchangeCallback: async ({ props }) => {
          if (props.review === true) {
            const ttl = Math.floor((props.expires - Date.now()) / 1000);
            if (!(await activeReview(env, props)) || ttl < 60)
              throw new OAuthError('invalid_grant', { description: 'Demo expired.' });
            return { refreshTokenTTL: ttl, refreshTokenIdleTTL: ttl, accessTokenTTL: Math.min(ttl, 3600) };
          }
          if (!(await room(env, props.code).activate(props.grant)))
            throw new OAuthError('invalid_grant', { description: 'Device disconnected.' });
        },
        scopesSupported: scopes,
        requiredScopes: scopes,
        refreshTokenTTL: 31536000,
        refreshTokenIdleTTL: 31536000,
        clientRegistrationTTL: undefined,
        resourceMetadata: { resource: origin + '/mcp', authorization_servers: [origin] },
      });
      return await provider.fetch(req, env, ctx);
    } catch {
      return deny();
    }
  },
};
