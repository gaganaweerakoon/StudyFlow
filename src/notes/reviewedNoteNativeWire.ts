import { canonicalJsonSha256 } from '../assistant/pdfNoteContinuation';
import { sameReviewedNoteBinding, type ReviewedNoteFixtureBinding } from './reviewedNoteFixtureSave';

/** Fixture only. This module does not register a command or supply a production transport. */
export const FIXTURE_WIRE_VERSION = 1 as const;
export const FIXTURE_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 64;
const MAX_NODES = 100_000;
const MAX_SAFE_DECIMAL = '9007199254740991';
const utf8 = new TextEncoder();

export type FixtureWireHead = {
  readonly version: typeof FIXTURE_WIRE_VERSION;
  readonly binding: ReviewedNoteFixtureBinding;
  readonly revision: number;
  readonly snapshotJson: string;
  readonly pendingOperationId: string | null;
};
export type FixtureWireOrdinary = Omit<FixtureWireHead, 'pendingOperationId'>;
type Workspace = Record<string, unknown> & { notes: unknown[]; subjects: unknown[] };

export class FixtureWireError extends Error {
  constructor(readonly code: 'invalid' | 'blocked' | 'unverified') {
    // Do not include raw snapshot or receipt data in errors.
    super('Fixture workspace wire: ' + code);
  }
}

const invalid = (): never => { throw new FixtureWireError('invalid'); };
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
const scalar = (v: string) => !/[\uD800-\uDFFF]/u.test(v);
const validId = (v: unknown): v is string => typeof v === 'string' && v.length > 0
  && v.length <= 256 && !v.includes('\0') && v === v.trim() && scalar(v);
const positiveSafeInteger = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/**
 * Check the decimal before binary64 rounding. E.g. MAX_SAFE+0.1 rounds down to
 * MAX_SAFE in JS but must not be admitted; decimal syntax itself is checked by the lexer.
 */
function numberFitsWire(raw: string): boolean {
  const actual = Number(raw);
  if (!Number.isFinite(actual) || Object.is(actual, -0) || Math.abs(actual) > Number.MAX_SAFE_INTEGER) return false;
  const [mantissa, exponent] = raw.replace(/^-/, '').split(/[eE]/u);
  const digits = mantissa.replace('.', '');
  const nonzero = digits.search(/[1-9]/u);
  if (nonzero < 0) return true;
  if (actual === 0) return false;
  const point = (mantissa.includes('.') ? mantissa.indexOf('.') : mantissa.length) + Number(exponent ?? 0) - nonzero;
  if (point < MAX_SAFE_DECIMAL.length) return true;
  if (point > MAX_SAFE_DECIMAL.length) return false;
  const significant = digits.slice(nonzero);
  const integer = significant.slice(0, point).padEnd(point, '0');
  return integer < MAX_SAFE_DECIMAL ||
    (integer === MAX_SAFE_DECIMAL && !/[1-9]/u.test(significant.slice(point)));
}

/** Strictly vet raw JSON before JSON.parse can collapse duplicate keys or unsafe numerics. */
function parseWorkspace(raw: unknown): Workspace {
  if (typeof raw !== 'string' || raw.length > FIXTURE_SNAPSHOT_MAX_BYTES
      || utf8.encode(raw).length > FIXTURE_SNAPSHOT_MAX_BYTES) return invalid();
  const source = raw;
  const numberToken = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/uy;
  const ws = /[ \t\r\n]*/y;
  let at = 0;
  let nodes = 0;
  function token(re: RegExp) {
    re.lastIndex = at;
    const match = re.exec(source);
    if (match) at = re.lastIndex;
    return match?.[0];
  }
  function string(): string {
    if (source[at] !== '"') return invalid();
    const start = at++;
    // Find the exact token boundary in linear time. JSON.parse then validates
    // its escape syntax; do not expose parser messages that may quote content.
    while (at < source.length) {
      const ch = source[at++];
      if (ch === '\\') {
        at++;
      } else if (ch === '"') {
        let parsed: string;
        try { parsed = JSON.parse(source.slice(start, at)) as string; }
        catch { return invalid(); }
        return scalar(parsed) ? parsed : invalid();
      }
    }
    return invalid();
  }
  function eat(character: string) {
    token(ws);
    if (source[at] !== character) return false;
    at++;
    return true;
  }
  function value(depth: number): void {
    if (depth > MAX_DEPTH || ++nodes > MAX_NODES) return invalid();
    token(ws);
    if (source[at] === '"') { string(); return; }
    if (eat('{')) {
      if (eat('}')) return;
      const keys = new Set<string>();
      do {
        token(ws);
        const key = string();
        if (key === '__proto__' || keys.has(key) || !eat(':')) return invalid();
        keys.add(key);
        value(depth + 1);
      } while (eat(','));
      if (!eat('}')) return invalid();
      return;
    }
    if (eat('[')) {
      if (eat(']')) return;
      do value(depth + 1); while (eat(','));
      if (!eat(']')) return invalid();
      return;
    }
    for (const literal of ['true', 'false', 'null']) {
      if (source.startsWith(literal, at)) { at += literal.length; return; }
    }
    const numeric = token(numberToken);
    if (!numeric || !numberFitsWire(numeric)) return invalid();
  }
  value(0);
  token(ws);
  if (at !== source.length) return invalid();
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { return invalid(); }
  if (!isRecord(parsed) || !Array.isArray(parsed.notes) || !Array.isArray(parsed.subjects)) return invalid();
  return parsed as Workspace;
}

export function decodeFixtureWireHead(raw: unknown) {
  if (!isRecord(raw) || !exactKeys(raw, ['version', 'binding', 'revision', 'snapshotJson', 'pendingOperationId'])
      || raw.version !== FIXTURE_WIRE_VERSION || !positiveSafeInteger(raw.revision)
      || !isRecord(raw.binding) || !exactKeys(raw.binding, ['workspaceId', 'generation'])
      || !validId(raw.binding.workspaceId) || !positiveSafeInteger(raw.binding.generation)
      || (raw.pendingOperationId !== null && !validId(raw.pendingOperationId))) return invalid();
  const snapshot = parseWorkspace(raw.snapshotJson);
  return Object.freeze({
    binding: Object.freeze({ workspaceId: raw.binding.workspaceId, generation: raw.binding.generation }),
    revision: raw.revision,
    ...(typeof raw.pendingOperationId === 'string' ? { pendingOperationId: raw.pendingOperationId } : {}),
    snapshotHash: canonicalJsonSha256(snapshot),
    snapshot,
  });
}

type FixtureOrdinaryPort = {
  saveOrdinary: (request: FixtureWireOrdinary) => Promise<unknown>;
  readHead: () => Promise<unknown>;
};

/** Prepare at enqueue, dispatch once. A newer revision must never be substituted for this CAS. */
export function preparePinnedFixtureWireOrdinary(
  port: FixtureOrdinaryPort,
  head: ReturnType<typeof decodeFixtureWireHead>,
  snapshotJson: string,
) {
  if (head.pendingOperationId || head.revision === Number.MAX_SAFE_INTEGER) throw new FixtureWireError('blocked');
  const hash = canonicalJsonSha256(parseWorkspace(snapshotJson));
  const request = Object.freeze({
    version: FIXTURE_WIRE_VERSION,
    binding: Object.freeze({ ...head.binding }),
    revision: head.revision,
    snapshotJson,
  });
  let dispatched = false;
  return async () => {
    if (dispatched) throw new FixtureWireError('blocked');
    dispatched = true;
    await port.saveOrdinary(request);
    const after = decodeFixtureWireHead(await port.readHead());
    if (!sameReviewedNoteBinding(request.binding, after.binding)
        || after.revision !== request.revision + 1 || after.snapshotHash !== hash || after.pendingOperationId) {
      throw new FixtureWireError('unverified');
    }
    return after;
  };
}
