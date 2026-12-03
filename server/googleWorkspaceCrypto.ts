import crypto from 'node:crypto';

export type FetchLike = typeof globalThis.fetch;

export interface VerifiedStudyFlowCaller {
  uid: string;
  emailVerified: boolean;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  nonce?: string;
}

interface CachedJwks {
  expiresAtMs: number;
  keysByKid: Map<string, crypto.KeyObject>;
}

const jwksCache = new Map<string, CachedJwks>();

export function clearJwksCacheForTests(): void {
  jwksCache.clear();
}

export function deriveEncryptionKey(secret: string): Buffer {
  return crypto.hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    Buffer.from('studyflow-google-workspace-vault-v1', 'utf8'),
    Buffer.from('aes-256-gcm-key', 'utf8'),
    32,
  ) as unknown as Buffer;
}

export function encryptJsonPayload(secret: string, value: unknown): string {
  const key = deriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    ct: ciphertext.toString('base64url'),
  });
}

export function decryptJsonPayload<T>(secret: string, encoded: string): T {
  const parsed = JSON.parse(encoded) as { v?: number; iv?: string; tag?: string; ct?: string };
  if (parsed.v !== 1 || !parsed.iv || !parsed.tag || !parsed.ct) {
    throw new Error('Malformed encrypted vault envelope.');
  }
  const key = deriveEncryptionKey(secret);
  const iv = Buffer.from(parsed.iv, 'base64url');
  const tag = Buffer.from(parsed.tag, 'base64url');
  const ciphertext = Buffer.from(parsed.ct, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8')) as T;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function sha256BytesHex(value: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (type === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    const items = value.map((entry) => {
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') {
        return 'null';
      }
      return canonicalJson(entry);
    });
    return `[${items.join(',')}]`;
  }
  if (type === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = record[key];
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(entry)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

export function canonicalJsonSha256(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export function computeDriveAccountSubHash(accountSub: string): string {
  const normalized = accountSub.trim();
  return canonicalJsonSha256({
    v: 1,
    purpose: 'studyflow-drive-account',
    sub: normalized,
  });
}

export function hmacSha256Base64Url(secret: string, message: string): string {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('base64url');
}

export function signSessionCookieValue(secret: string, sessionId: string): string {
  const sig = hmacSha256Base64Url(secret, `cookie:${sessionId}`);
  return `${sessionId}.${sig}`;
}

export function verifySessionCookieValue(secret: string, cookieVal: string | undefined): string | null {
  if (!cookieVal) return null;
  const dot = cookieVal.indexOf('.');
  if (dot <= 0 || dot >= cookieVal.length - 1) return null;
  const sessionId = cookieVal.slice(0, dot);
  const providedSig = cookieVal.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(sessionId)) return null;
  const expectedSig = hmacSha256Base64Url(secret, `cookie:${sessionId}`);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? sessionId : null;
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

export function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function parseCacheMaxAgeMs(cacheControlHeader: string | null): number {
  if (!cacheControlHeader) return 5 * 60 * 1000;
  const match = cacheControlHeader.match(/max-age=(\d+)/i);
  if (!match) return 5 * 60 * 1000;
  const seconds = Math.min(Math.max(Number(match[1]) || 60, 30), 6 * 3600);
  return seconds * 1000;
}

async function getJwksKeys(
  jwksUrl: string,
  fetchImpl: FetchLike,
  nowMs: number,
  forceRefresh = false,
): Promise<Map<string, crypto.KeyObject>> {
  const cached = jwksCache.get(jwksUrl);
  if (!forceRefresh && cached && cached.expiresAtMs > nowMs) {
    return cached.keysByKid;
  }

  const response = await fetchImpl(jwksUrl, { method: 'GET' });
  if (!response.ok) {
    throw new Error(`Failed to fetch JWKS (${response.status}).`);
  }

  const json = (await response.json()) as {
    keys?: Array<crypto.JsonWebKey & { kid?: string; kty?: string; alg?: string; use?: string }>;
  };
  if (!Array.isArray(json.keys)) {
    throw new Error('Malformed JWKS response.');
  }

  const keysByKid = new Map<string, crypto.KeyObject>();
  for (const jwk of json.keys) {
    if (typeof jwk.kid === 'string' && jwk.kid && jwk.kty === 'RSA') {
      keysByKid.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
    }
  }

  const maxAgeMs = parseCacheMaxAgeMs(response.headers.get('cache-control'));
  jwksCache.set(jwksUrl, { expiresAtMs: nowMs + maxAgeMs, keysByKid });
  return keysByKid;
}

async function verifyRs256Jwt(input: {
  token: string;
  jwksUrl: string;
  fetchImpl: FetchLike;
  nowMs: number;
}): Promise<Record<string, unknown>> {
  const parts = input.token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new Error('Empty JWT segment.');
  }

  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: unknown;
    kid?: unknown;
  };
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing key ID.');
  }

  let keys = await getJwksKeys(input.jwksUrl, input.fetchImpl, input.nowMs, false);
  let pubKey = keys.get(header.kid);
  if (!pubKey) {
    keys = await getJwksKeys(input.jwksUrl, input.fetchImpl, input.nowMs, true);
    pubKey = keys.get(header.kid);
  }
  if (!pubKey) {
    throw new Error('Signing key ID not found in JWKS.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(signatureB64, 'base64url');
  if (!verifier.verify(pubKey, signature)) {
    throw new Error('Invalid JWT signature.');
  }

  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>;
  const nowSec = Math.floor(input.nowMs / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec - 30) {
    throw new Error('Token is expired.');
  }
  if (typeof claims.iat === 'number' && claims.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp is invalid.');
  }
  return claims;
}

export async function verifyFirebaseIdToken(input: {
  idToken: string;
  projectId: string;
  jwksUrl: string;
  fetchImpl?: FetchLike;
  nowMs?: number;
}): Promise<VerifiedStudyFlowCaller> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const nowMs = input.nowMs ?? Date.now();
  const claims = await verifyRs256Jwt({
    token: input.idToken,
    jwksUrl: input.jwksUrl,
    fetchImpl,
    nowMs,
  });

  const expectedIss = `https://securetoken.google.com/${input.projectId}`;
  if (claims.iss !== expectedIss || claims.aud !== input.projectId) {
    throw new Error('Firebase token issuer or audience mismatch.');
  }
  if (typeof claims.sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub)) {
    throw new Error('Firebase token missing valid subject UID.');
  }
  if (claims.email_verified !== true) {
    throw new Error('StudyFlow account email is not verified.');
  }

  return {
    uid: claims.sub,
    emailVerified: true,
  };
}

export async function verifyGoogleIdToken(input: {
  idToken: string;
  clientId: string;
  expectedNonce: string;
  jwksUrl: string;
  fetchImpl?: FetchLike;
  nowMs?: number;
}): Promise<VerifiedGoogleIdentity> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const nowMs = input.nowMs ?? Date.now();
  const claims = await verifyRs256Jwt({
    token: input.idToken,
    jwksUrl: input.jwksUrl,
    fetchImpl,
    nowMs,
  });

  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') {
    throw new Error('Google ID token issuer mismatch.');
  }
  if (claims.aud !== input.clientId) {
    throw new Error('Google ID token audience mismatch.');
  }
  if (typeof claims.nonce !== 'string' || claims.nonce !== input.expectedNonce) {
    throw new Error('Google ID token nonce mismatch.');
  }
  if (typeof claims.sub !== 'string' || !claims.sub.trim() || claims.sub.length > 256) {
    throw new Error('Google ID token missing immutable subject.');
  }

  return {
    sub: claims.sub.trim(),
    nonce: claims.nonce,
  };
}
