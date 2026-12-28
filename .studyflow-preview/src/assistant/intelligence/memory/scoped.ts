// Optional sibling of the five legacy fields. Only the trusted workspace writer
// may persist a validated transition. Neither this codec nor a proposal grants consent.
export type ScopedSource = Readonly<{
  kind: 'note' | 'lesson'; id: string; revision: string; edition: string;
}>;
export type Language = 'en' | 'si' | 'singlish';
type Rule =
  | Readonly<{kind: 'language'; language: Language}>
  | Readonly<{kind: 'hints'}>
  | Readonly<{kind: 'protectedTime'; start: number; end: number}>
  | Readonly<{kind: 'checkpoint'; pageIndex: number; cue?: string}>;
export type ScopedEntry = Readonly<{
  id: string; profile: string; workspace: string; subject: string;
  revision: string; expiresAt?: number; source: ScopedSource | Readonly<{kind:'user'}>; rule: Rule;
}>;
export type ScopedMemory = Readonly<{version: 1; entries: readonly ScopedEntry[]}>;
export type ScopedChange = Readonly<{
  kind: 'scopedMemory'; before: ScopedMemory | null; after: ScopedMemory | null;
}>;
export type ScopedHost = Readonly<{
  profile: string; workspace: string; subject: string; now: number; enabled: boolean; temporary: boolean;
  permits(source: ScopedSource, pageIndex: number): boolean;
}>;

function requireValid(test: unknown): asserts test {
  if (!test) throw new TypeError('Invalid or stale scoped memory');
}

function object(value: unknown): Record<string, unknown> {
  requireValid(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
  for (const key of Reflect.ownKeys(value)) {
    const item = Object.getOwnPropertyDescriptor(value, key);
    requireValid(typeof key === 'string' && item?.enumerable && 'value' in item);
  }
  return value as Record<string, unknown>;
}

function exact(value: Record<string, unknown>, keys: string[]) {
  requireValid(Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)));
}

function text(value: unknown, limit = 256) {
  requireValid(typeof value === 'string' && value.trim() && value.length <= limit);
  return value;
}

function integer(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max);
  return value;
}

function parseRule(input: unknown): Rule {
  const value = object(input);
  const {kind} = value;
  if (kind === 'language') {
    exact(value, ['kind','language']);
    const {language} = value;
    requireValid(language === 'en' || language === 'si' || language === 'singlish');
    return Object.freeze({kind, language});
  }
  if (kind === 'hints') {
    exact(value, ['kind']);
    return Object.freeze({kind});
  }
  if (kind === 'protectedTime') {
    exact(value, ['kind','start','end']);
    const start = integer(value.start, 1439);
    const end = integer(value.end, 1440);
    requireValid(start < end);
    return Object.freeze({kind, start, end});
  }
  requireValid(kind === 'checkpoint');
  const cue = Object.hasOwn(value,'cue') ? {cue:text(value.cue, 300)} : {};
  exact(value, ['kind','pageIndex',...Object.keys(cue)]);
  return Object.freeze({kind, pageIndex: integer(value.pageIndex), ...cue});
}

function parseSource(input: unknown, checkpoint: boolean): ScopedEntry['source'] {
  const source = object(input);
  const {kind} = source;
  if (!checkpoint) {
    exact(source, ['kind']);
    requireValid(kind === 'user');
    return Object.freeze({kind});
  }
  exact(source, ['kind','id','revision','edition']);
  requireValid(kind === 'lesson' || kind === 'note');
  return Object.freeze({kind, id:text(source.id), revision:text(source.revision), edition:text(source.edition)});
}

function parseEntry(input: unknown): ScopedEntry {
  const row = object(input);
  const expiry = Object.hasOwn(row, 'expiresAt') ? {expiresAt:integer(row.expiresAt)} : {};
  exact(row, ['id','profile','workspace','subject','revision','source','rule',...Object.keys(expiry)]);
  const revision = text(row.revision, 16);
  requireValid(/^[1-9]\d*$/.test(revision) && Number.isSafeInteger(Number(revision)));
  const rule = parseRule(row.rule);
  const source = parseSource(row.source, rule.kind === 'checkpoint');
  return Object.freeze({id:text(row.id), profile:text(row.profile), workspace:text(row.workspace),
    subject:text(row.subject), revision, source, rule, ...expiry});
}

export function parseScopedMemory(input: unknown): ScopedMemory {
  const data = object(input);
  exact(data, ['version','entries']);
  const items = data.entries;
  requireValid(data.version === 1 && Array.isArray(items) && items.length > 0 && items.length <= 128
    && Reflect.ownKeys(items).length === items.length + 1);
  const entries: ScopedEntry[] = [];
  const ids = new Set<string>();
  const slots = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const item = Object.getOwnPropertyDescriptor(items, i);
    requireValid(item?.enumerable && 'value' in item);
    const row = parseEntry(item.value);
    const slot = JSON.stringify([row.profile,row.workspace,row.subject,row.rule.kind]);
    requireValid(!ids.has(row.id) && !slots.has(slot));
    ids.add(row.id);
    slots.add(slot);
    entries.push(row);
  }
  return Object.freeze({version:1, entries:Object.freeze(entries)});
}

export function applies(row: ScopedEntry, host: ScopedHost) {
  return row.profile === host.profile && row.workspace === host.workspace && row.subject === host.subject;
}

export function currentSource(row: ScopedEntry, host: ScopedHost) {
  return row.rule.kind !== 'checkpoint' || (row.source.kind !== 'user'
    && host.permits(row.source, row.rule.pageIndex) === true);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const decode = (input: unknown) => input === null ? null : parseScopedMemory(input);

export function validateScopedTransition(change: unknown, current: ScopedMemory | null, host: ScopedHost): ScopedChange {
  const value = object(change);
  exact(value, ['kind','before','after']);
  requireValid(value.kind === 'scopedMemory' && host.temporary === false);
  const now = integer(host.now);
  const before = decode(value.before);
  const after = decode(value.after);
  requireValid(same(before, decode(current)));
  const oldRows = before?.entries ?? [];
  const newRows = after?.entries ?? [];
  const changed = (a: readonly ScopedEntry[], b: readonly ScopedEntry[]) =>
    a.filter(row => !b.some(other => row.id === other.id && same(row, other)));
  const removed = changed(oldRows, newRows);
  const added = changed(newRows, oldRows);
  requireValid(removed.length <= 1 && added.length <= 1 && (removed.length || added.length));
  const previous = removed[0];
  const next = added[0];
  if (previous) requireValid(applies(previous, host));
  if (next) {
    requireValid(host.enabled === true && applies(next, host)
      && (next.expiresAt === undefined || now < next.expiresAt)
      && next.revision === String(previous ? Number(previous.revision) + 1 : 1));
    if (previous) requireValid(previous.id === next.id && previous.rule.kind === next.rule.kind);
    requireValid(currentSource(next, host));
  }
  // Forget stays available even for an expired or inaccessible checkpoint.
  const expected = oldRows.filter(row => row !== previous);
  if (next) expected.splice(previous ? oldRows.indexOf(previous) : expected.length, 0, next);
  requireValid(same(expected, newRows));
  return Object.freeze({kind:'scopedMemory', before, after});
}
