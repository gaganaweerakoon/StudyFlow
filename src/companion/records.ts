import { empty, schema, type Data } from '../mobile/standalone/model';
import { backup, restore } from '../mobile/standalone/storage';
import { categories } from './reconciliation';
export { categories, differences, index, serialize } from './reconciliation';
export type Category = (typeof categories)[number];
export type Records = Pick<Data, Category | 'reviews'> & { removedOccurrences?: string[] };
export type Marks = Record<string, string>;
export function pick(data: Data & { removedOccurrences?: string[] }): Records {
  return {
    ...Object.fromEntries(categories.map((k) => [k, data[k]])),
    reviews: data.reviews ?? {},
    removedOccurrences: data.removedOccurrences ?? [],
  } as Records;
}
export async function encodeRecords(data: Records) {
  return backup({ ...empty(), ...pick(data as Data) });
}
export function decodeRecords(raw: string): Records {
  const input = JSON.parse(raw);
  for (const k of categories) if (!Array.isArray(input[k])) throw Error('Missing collection ' + k);
  // The original backup validator requires a day. Validate the other fields,
  // then restore undated v2 values before exposing or persisting any record.
  const copy = {
    ...input,
    tasks: input.tasks.map((t: { date: string }) => (t.date === '' ? { ...t, date: '2000-01-01' } : t)),
    goals: input.goals.map((g: { deadline: string }) =>
      g.deadline === '' ? { ...g, deadline: '2000-01-01' } : g,
    ),
  };
  const data = pick(restore(JSON.stringify(copy)));
  for (const k of categories) {
    data[k].forEach((row, i) => {
      const source = input[k][i];
      if (source.id !== row.id) throw Error('Record identity changed');
      if (source.sync !== undefined) {
        if (!source.sync || typeof source.sync !== 'object' || Array.isArray(source.sync))
          throw Error('Invalid record metadata');
        Object.assign(row, { sync: source.sync });
      }
      if (k === 'tasks' && source.date === '') Object.assign(row, { date: '' });
      if (k === 'goals' && source.deadline === '') Object.assign(row, { deadline: '' });
    });
  }
  if (input.removedOccurrences !== undefined) {
    if (
      !Array.isArray(input.removedOccurrences) ||
      input.removedOccurrences.some((v: unknown) => typeof v !== 'string' || !v)
    )
      throw Error('Invalid planner exception');
    data.removedOccurrences = input.removedOccurrences;
  }
  return data;
}
export async function digest(text: string) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, stable(v)]),
    );
  return value;
}
export async function marks(data: Records): Promise<Marks> {
  const wire = JSON.parse(await encodeRecords(data));
  const out: Marks = {};
  for (const k of categories)
    for (const row of wire[k]) out[k + '/' + row.id] = await digest(JSON.stringify(stable(row)));
  return out;
}
export type Baseline = { pc: Marks; phone: Marks };
export type Conflict = { key: string; phone: string; pc: string; version: string };
export async function reconcile(
  phone: Records,
  pc: Records,
  base?: Baseline,
  choices: Record<string, 'phone' | 'pc'> = {},
) {
  const a = await marks(phone),
    b = await marks(pc);
  const conflicts: Conflict[] = [];
  const result = pick(empty());
  for (const k of categories) {
    const local = new Map(phone[k].map((row) => [row.id, row] as const));
    const remote = new Map(pc[k].map((row) => [row.id, row] as const));
    for (const id of new Set([...local.keys(), ...remote.keys()])) {
      const key = k + '/' + id,
        left = local.get(id),
        right = remote.get(id);
      const changedA = a[key] !== base?.phone[key],
        changedB = b[key] !== base?.pc[key];
      const version = JSON.stringify([key, a[key], b[key]]);
      let side: 'phone' | 'pc' = changedB ? 'pc' : 'phone';
      if (changedA && changedB && a[key] !== b[key]) {
        const describe = (row: typeof left) => (!row ? 'Deleted' : 'title' in row ? row.title : row.front);
        if (!choices[version]) conflicts.push({ key, phone: describe(left), pc: describe(right), version });
        else side = choices[version];
      }
      const row = side === 'phone' ? left : right;
      if (row) (result[k] as { id: string }[]).push(row);
    }
  }
  return { result: pick(schema.parse({ ...empty(), ...result })), conflicts };
}
export function pack(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function unpack(text: string) {
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
  );
}
