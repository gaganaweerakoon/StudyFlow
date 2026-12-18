import { randomBytes } from 'node:crypto';
import express from 'express';
import {
  createOAuthMetadata,
  mcpAuthRouter,
  getOAuthProtectedResourceMetadataUrl,
} from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import {
  InvalidGrantError,
  InvalidTokenError,
  InvalidClientMetadataError,
  InvalidRequestError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';

export const secret = () => randomBytes(32).toString('base64url');
const callbacks = new Set([
  'https://chatgpt.com/connector_platform_oauth_redirect',
  ...(process.env.STUDYFLOW_CHATGPT_CALLBACK &&
  /^https:\/\/chatgpt\.com\/connector\/oauth\/[a-zA-Z0-9_-]+$/.test(process.env.STUDYFLOW_CHATGPT_CALLBACK)
    ? [process.env.STUDYFLOW_CHATGPT_CALLBACK]
    : []),
]);
export const scope = 'studyflow.workspace';

// One local user, one paired desktop, one grant. No persisted client secrets,
// refresh tokens or authorization codes. Disconnect invalidates all of them.
export function installOAuth(app, issuer, current, disconnect = () => {}) {
  const resource = new URL('/mcp', issuer);
  const clients = new Map(),
    pending = new Map();
  let code, grant;
  const clientId = (client) => client.client_id;
  function checkParams(scopes, target) {
    if (
      (target && target.href !== resource.href) ||
      scopes?.some((s) => s !== scope && s !== 'offline_access')
    )
      throw new InvalidRequestError('Unsupported scope or resource');
  }
  function validCode(client, value) {
    if (
      !code ||
      code.value !== value ||
      code.client !== clientId(client) ||
      code.expires < Date.now() ||
      code.session !== current()
    )
      throw new InvalidGrantError('Invalid authorization code');
    return code;
  }
  function issue(session, client) {
    session.authorized = true;
    grant = {
      session,
      client,
      access: secret(),
      refresh: secret(),
      expires: Math.floor(Date.now() / 1000) + 1800,
    };
    return {
      access_token: grant.access,
      refresh_token: grant.refresh,
      token_type: 'Bearer',
      expires_in: 1800,
      scope,
    };
  }
  const provider = {
    clientsStore: {
      async getClient(id) {
        return clients.get(id);
      },
      async registerClient(client) {
        if (
          !client.redirect_uris.length ||
          !client.redirect_uris.every((uri) => callbacks.has(uri)) ||
          clients.size >= 256
        )
          throw new InvalidClientMetadataError('Use a ChatGPT OAuth callback.');
        clients.set(clientId(client), client);
        return client;
      },
    },
    async authorize(client, params, res) {
      checkParams(params.scopes, params.resource);
      const session = current();
      if (!session || !session.pin)
        return res
          .status(409)
          .send('Connect StudyFlow first. To authorize again, disconnect and reconnect in the app.');
      const nonce = secret();
      for (const [k, p] of pending) if (p.expires < Date.now()) pending.delete(k);
      if (pending.size >= 64) return res.sendStatus(429);
      pending.set(nonce, { session, client: clientId(client), params, expires: Date.now() + 300000 });
      res.set({
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://chatgpt.com`,
        // Form POSTs with no-referrer arrive with Origin null in Chromium. Send only the origin.
        'Referrer-Policy': 'strict-origin',
        'X-Frame-Options': 'DENY',
      });
      res.cookie('__Host-studyflow', nonce, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        maxAge: 300000,
      });
      res.type('html').send(`<!doctype html><meta charset="utf-8"><title>Connect StudyFlow</title>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <style nonce="${nonce}">body{background:#f5f6fc;color:#1b2334;font:16px/1.5 system-ui,sans-serif}
        main{max-width:460px;margin:6vh auto;background:white;border:1px solid #dde0eb;padding:32px;border-radius:20px}
        h1{font-size:24px;margin:10px 0 12px}strong{font-size:13px;color:#5046e5;letter-spacing:1px}
        p{color:#475569}label{font-weight:600}input,button{box-sizing:border-box;width:100%;font-size:16px;padding:12px;border:1px solid #bbc3d5;border-radius:10px;margin:8px 0}
        button{background:#5046e5;color:white;cursor:pointer;border:0;font-weight:600}</style>
        <main><strong>STUDYFLOW / CHATGPT</strong><h1>Allow ChatGPT to use StudyFlow?</h1>
        <p>ChatGPT can read study records. The switches in StudyFlow control private notes, edits and other actions. Disconnect in Advanced to stop access.</p>
        <p>Continue only if you opened this page from your own ChatGPT account.</p>
        <form action="/consent" method="post"><input type="hidden" name="nonce" value="${nonce}">
        <label>One-time code from StudyFlow <input required name="pin" type="password" autocomplete="off"></label>
        <button>Allow workspace access</button></form></main>`);
    },
    async challengeForAuthorizationCode(client, value) {
      return validCode(client, value).params.codeChallenge;
    },
    async exchangeAuthorizationCode(client, value, _verifier, redirect, target) {
      const entry = validCode(client, value);
      code = undefined;
      checkParams([], target);
      if (redirect !== entry.params.redirectUri) throw new InvalidGrantError('Wrong callback');
      return issue(entry.session, entry.client);
    },
    async exchangeRefreshToken(client, value, scopes, target) {
      checkParams(scopes, target);
      if (
        !grant ||
        grant.session !== current() ||
        grant.refresh !== value ||
        grant.client !== clientId(client)
      )
        throw new InvalidGrantError('Invalid refresh token');
      return issue(grant.session, grant.client);
    },
    async verifyAccessToken(token) {
      if (
        !grant ||
        grant.session !== current() ||
        grant.access !== token ||
        grant.expires <= Date.now() / 1000
      )
        throw new InvalidTokenError('Reconnect StudyFlow');
      return {
        token,
        clientId: grant.client,
        scopes: [scope],
        expiresAt: grant.expires,
        resource,
        extra: { binding: grant.session.id },
      };
    },
    async revokeToken(client, { token }) {
      if (grant && grant.client === clientId(client) && [grant.access, grant.refresh].includes(token)) {
        if (grant.session === current()) disconnect();
        grant = undefined;
      }
    },
  };
  app.post('/consent', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const { nonce, pin } = req.body ?? {};
    const entry = pending.get(nonce);
    if (
      !entry ||
      req.get('origin') !== issuer.origin ||
      !req
        .get('cookie')
        ?.split(/;\s*/)
        .includes('__Host-studyflow=' + nonce)
    )
      return res.sendStatus(403);
    pending.delete(nonce);
    if (
      entry.expires < Date.now() ||
      entry.session !== current() ||
      !entry.session.pin ||
      entry.session.pin !== pin
    )
      return res.status(403).send('Invalid code or disconnected workspace. Restart authorization.');
    entry.session.pin = null;
    code = { ...entry, value: secret(), expires: Date.now() + 60000 };
    const url = new URL(entry.params.redirectUri);
    url.searchParams.set('code', code.value);
    url.searchParams.set('iss', issuer.href);
    if (entry.params.state) url.searchParams.set('state', entry.params.state);
    res.redirect(303, url.href);
  });
  const metadata = getOAuthProtectedResourceMetadataUrl(resource);
  const options = {
    provider,
    issuerUrl: issuer,
    resourceServerUrl: resource,
    scopesSupported: [scope],
    resourceName: 'StudyFlow',
  };
  // RFC 9207 enables the stable ChatGPT callback. Include the identical
  // issuer on error redirects generated inside the SDK as well as success.
  app.get('/.well-known/oauth-authorization-server', (_req, res) =>
    res.set('Access-Control-Allow-Origin', '*').json({
      ...createOAuthMetadata(options),
      authorization_response_iss_parameter_supported: true,
    }),
  );
  app.get('/.well-known/oauth-protected-resource', (_req, res) =>
    res.set('Access-Control-Allow-Origin', '*').json({
      resource: resource.href,
      authorization_servers: [issuer.href],
      scopes_supported: [scope],
      resource_name: 'StudyFlow',
    }),
  );
  app.use('/authorize', (_req, res, next) => {
    const redirect = res.redirect.bind(res);
    res.redirect = (status, target) => {
      const url = new URL(target ?? status);
      url.searchParams.set('iss', issuer.href);
      return redirect(target ? status : 302, url.href);
    };
    next();
  });
  app.use(mcpAuthRouter(options));
  return requireBearerAuth({
    verifier: provider,
    requiredScopes: [scope],
    resourceMetadataUrl: metadata,
    expectedResource: resource,
  });
}
