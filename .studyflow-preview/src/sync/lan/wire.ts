export const LAN_MAX_FRAME_BYTES = 64 * 1024
export const LAN_INVITATION_TTL_MS = 120_000

export type LanFailure = 'expired' | 'denied' | 'version' | 'invalid' | 'rate-limit' |
  'verification' | 'interrupted' | 'storage' | 'sequence'

export class LanError extends Error {
  readonly code: LanFailure

  constructor(code: LanFailure) {
    super(code)
    this.name = 'LanError'
    this.code = code
  }
}

export function requireLan(condition: unknown, code: LanFailure = 'invalid'): asserts condition {
  if (!condition) throw new LanError(code)
}

export const encode = new TextEncoder()
export const decode = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true})
export const domain = (...fields: (number | string)[]) =>
  encode.encode(JSON.stringify(['studyflow-lan', 1, ...fields]))

export function b64(bytes: Uint8Array) {
  let value = ''
  for (const byte of bytes) value += String.fromCharCode(byte)
  return btoa(value).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function fromB64(value: unknown, max: number, min = max) {
  requireLan(typeof value === 'string' && value.length <= Math.ceil(max * 4 / 3)
    && /^[A-Za-z0-9_-]+$/.test(value))
  let binary: string
  try {
    binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
  } catch {
    throw new LanError('invalid')
  }
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
  requireLan(bytes.length >= min && bytes.length <= max && b64(bytes) === value)
  return bytes
}

export function shape(value: unknown, keys: string): asserts value is Record<string, unknown> {
  requireLan(value && typeof value === 'object' && !Array.isArray(value))
  const fields = keys.split(' ')
  requireLan(Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key)))
}

export const ec = (name: 'ECDH' | 'ECDSA') => ({name, namedCurve: 'P-256'})
export const signatureAlgorithm = {name: 'ECDSA', hash: 'SHA-256'}
export const sha256 = async (data: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', data))

export async function importPublicKey(key: string, name: 'ECDH' | 'ECDSA') {
  const bytes = fromB64(key, 65)
  requireLan(bytes[0] === 4)
  try {
    return await crypto.subtle.importKey('raw', bytes, ec(name), false, name === 'ECDSA' ? ['verify'] : [])
  } catch {
    throw new LanError('invalid')
  }
}

export async function ephemeral() {
  const pair = await crypto.subtle.generateKey(ec('ECDH'), false, ['deriveBits'])
  return {privateKey: pair.privateKey, publicKey: b64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))}
}

export type Mode = 'pair' | 'resume'
export type Role = 'client' | 'host'
export type Hello = {version: 1; feature: 'sync-v1'; mode: Mode; pairId: string; ephemeralKey: string; authenticator: string}
export type Reply = {version: 1; ephemeralKey: string; ciphertext: string}
export type Control<K extends string> = {version: 1; kind: K; ciphertext: string}

export const helloBytes = ({mode, pairId, ephemeralKey}: Omit<Hello, 'authenticator'>) =>
  domain('hello', 'sync-v1', mode, pairId, ephemeralKey)

export async function helloKey(secret: string) {
  return crypto.subtle.importKey('raw', fromB64(secret, 32, 20), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify'])
}

export async function invitationId(secret: string) {
  fromB64(secret, 20)
  return b64((await sha256(domain('invitation', secret))).subarray(0, 16))
}

export type Secrets = {
  transcript: string
  code: string
  resumeSecret: string
  control: Record<Role, CryptoKey>
  frame: Record<Role, CryptoKey>
}

export async function secrets(hello: Hello, hostKey: string, privateKey: CryptoKey, secret: string, role: Role): Promise<Secrets> {
  const remoteKey = await importPublicKey(role === 'host' ? hello.ephemeralKey : hostKey, 'ECDH')
  const shared = await crypto.subtle.deriveBits({name: 'ECDH', public: remoteKey}, privateKey, 256)
  const key = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits'])
  new Uint8Array(shared).fill(0)
  const transcript = b64(await sha256(domain('handshake', 'sync-v1', hello.mode, hello.pairId, hello.ephemeralKey, hostKey)))
  const salt = await sha256(domain('salt', secret))
  const material = new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt, info: domain('keys', transcript),
  }, key, 6 * 256))
  const aes = (offset: number) =>
    crypto.subtle.importKey('raw', material.subarray(offset, offset + 32), 'AES-GCM', false, ['encrypt', 'decrypt'])
  try {
    const [hostControl, clientControl, hostFrame, clientFrame] =
      await Promise.all([aes(0), aes(32), aes(64), aes(96)])
    return {
      transcript, resumeSecret: b64(material.subarray(128, 160)),
      code: (new DataView(material.buffer).getUint32(160) % 1_000_000).toString().padStart(6, '0'),
      control: {host: hostControl, client: clientControl},
      frame: {host: hostFrame, client: clientFrame},
    }
  } finally {
    material.fill(0)
  }
}

export function cipherParameters(transcript: string, kind: 'control' | 'frame', role: Role, sequence: number) {
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setBigUint64(4, BigInt(sequence))
  return {
    name: 'AES-GCM', iv, additionalData: domain(kind, transcript, role, sequence), tagLength: 128,
  }
}

const CONTROL_MAX_BYTES = 4096
export async function encryptControl(keys: Secrets, role: Role, sequence: number, value: unknown) {
  const plaintext = encode.encode(JSON.stringify(value))
  requireLan(plaintext.length <= CONTROL_MAX_BYTES)
  const params = cipherParameters(keys.transcript, 'control', role, sequence)
  return b64(new Uint8Array(await crypto.subtle.encrypt(params, keys.control[role], plaintext)))
}

export async function decryptControl(keys: Secrets, role: Role, sequence: number, ciphertext: unknown): Promise<unknown> {
  const bytes = fromB64(ciphertext, CONTROL_MAX_BYTES + 16, 16)
  const params = cipherParameters(keys.transcript, 'control', role, sequence)
  try {
    return JSON.parse(decode.decode(await crypto.subtle.decrypt(params, keys.control[role], bytes)))
  } catch {
    throw new LanError('denied')
  }
}
