import type { Choice, Choices, Plan, Row } from './protocol';

export const categories = [
  'tasks',
  'subjects',
  'goals',
  'exams',
  'logs',
  'notes',
  'decks',
  'cards',
  'quizzes',
  'attempts',
] as const;
type Item = { id: string; [field: string]: unknown };
export type Index = Record<string, Item>;
export function canonical(x: unknown): string {
  return JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
export function index(raw: string): Index {
  const data = JSON.parse(raw);
  const result: Index = {};
  for (const category of categories) {
    if (!Array.isArray(data[category])) throw Error('Incomplete snapshot: ' + category);
    for (const row of data[category]) {
      if (typeof row?.id !== 'string' || !row.id) throw Error('Missing stable ID');
      const key = category + '/' + row.id;
      if (result[key]) throw Error('Duplicate ID: ' + key);
      result[key] = row;
    }
  }
  for (const [id, count] of Object.entries(data.reviews ?? {})) result['reviews/' + id] = { id, count };
  for (const id of data.removedOccurrences ?? []) result['exceptions/' + id] = { id };
  return result;
}

export function serialize(template: string, rows: Index) {
  const data = JSON.parse(template);
  for (const k of categories) data[k] = [];
  data.reviews = {};
  data.removedOccurrences = [];
  for (const [key, row] of Object.entries(rows)) {
    const k = key.split('/')[0];
    if (k === 'reviews') data.reviews[row.id] = row.count;
    else if (k === 'exceptions') data.removedOccurrences.push(row.id);
    else data[k].push(row);
  }
  return JSON.stringify(data);
}

function independent(a: Item, b: Item, base: Item): Item | undefined {
  const merged: Item = { ...base };
  for (const k of new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(base)])) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
    if (equal(a[k], b[k]) || equal(b[k], base[k])) merged[k] = a[k];
    else if (equal(a[k], base[k])) merged[k] = b[k];
    else return;
    if (merged[k] === undefined) delete merged[k];
  }
  return merged;
}

function links(key: string, row: Item) {
  const refs: string[] = [];
  const link = (category: string, id: unknown) => {
    if (typeof id === 'string' && id) refs.push(category + '/' + id);
  };
  link('subjects', row.subject);
  link('goals', row.goal);
  link('decks', row.deckId);
  link('quizzes', row.quizId);
  const meta = row.sync as Record<string, unknown> | undefined;
  link('tasks', meta?.linkedTaskId);
  link('notes', meta?.noteId);
  link('notes', meta?.sourceNoteId);
  if (Array.isArray(meta?.prerequisiteIds)) for (const id of meta.prerequisiteIds) link('tasks', id);
  if (Array.isArray(meta?.milestones)) for (const m of meta.milestones) link('tasks', m.taskId);
  // Historical study logs can outlive their tasks.
  if (!key.startsWith('logs/')) link('tasks', row.task);
  return refs;
}
function checkLinks(before: Index, after: Index) {
  for (const [key, row] of Object.entries(after)) {
    for (const ref of links(key, row)) {
      if (!after[ref] && (before[ref] || !before[key] || !links(key, before[key]).includes(ref)))
        throw Error('Include linked record ' + ref + ' for ' + key);
    }
  }
}

function summary(row: Item | undefined) {
  if (!row) return null;
  if (!Array.isArray(row.assets)) return row;
  return {
    ...row,
    assets: row.assets.map(({ file, ...rest }) => {
      const comma = file.indexOf(',');
      const bytes =
        Math.floor(((file.length - comma - 1) * 3) / 4) -
        (file.endsWith('==') ? 2 : file.endsWith('=') ? 1 : 0);
      return { ...rest, bytes, type: file.slice(5, comma - 7) };
    }),
  };
}
function destructive(old: Item, next: Item) {
  for (const field of ['assets', 'topics', 'milestones', 'questions', 'ink']) {
    const a = old[field],
      b = next[field];
    if (
      Array.isArray(a) &&
      a.length &&
      (!Array.isArray(b) ||
        a.length > b.length ||
        (field === 'assets' && a.some((x) => !b.some((y) => y.id === x.id && y.file === x.file))) ||
        (field !== 'assets' && a.some((x) => x.id && !b.some((y) => y.id === x.id))))
    )
      return true;
  }
  return ['body', 'details', 'back', 'front'].some((k) => old[k] && !next[k]);
}
function overlap(row: Item, other: Index) {
  const a = row.sync as { startedAtMs?: number; endedAtMs?: number } | undefined;
  if (a?.startedAtMs === undefined || a.endedAtMs === undefined) return false;
  for (const [key, log] of Object.entries(other)) {
    if (!key.startsWith('logs/') || log.id === row.id) continue;
    const b = log.sync as typeof a;
    if (
      b?.startedAtMs !== undefined &&
      b.endedAtMs !== undefined &&
      a.startedAtMs < b.endedAtMs &&
      b.startedAtMs < a.endedAtMs
    )
      return true;
  }
  return false;
}
export function differences(
  pc: Index,
  phone: Index,
  ancestor: Index | undefined,
  deleted: { pc: string[]; phone: string[] },
  versions: Pick<Plan, 'pcRev' | 'phoneRev'>,
  id: string,
) {
  const rows: Row[] = [];
  const auto: Choices = {};
  const merges: Index = {};
  const common: Index = {};
  const keys = [
    ...new Set([...Object.keys(pc), ...Object.keys(phone), ...Object.keys(ancestor ?? {})]),
  ].sort();
  const tombstones = { pc: new Set(deleted.pc), phone: new Set(deleted.phone) };
  const referenced = new Set(
    [...Object.entries(pc), ...Object.entries(phone)].flatMap(([k, v]) => links(k, v)),
  );
  const titles = new Map<string, Set<string>>();
  for (const [key, row] of [...Object.entries(pc), ...Object.entries(phone)]) {
    if (typeof row.title !== 'string' || !row.title.trim()) continue;
    const k = key.split('/')[0] + '/' + row.title.trim().normalize().toLowerCase();
    if (!titles.has(k)) titles.set(k, new Set());
    titles.get(k)!.add(key);
  }
  for (const key of keys) {
    const a = pc[key],
      b = phone[key],
      base = ancestor?.[key];
    if (equal(a, b)) {
      if (a) common[key] = a;
      continue;
    }
    if (base) common[key] = base;
    let kind: Row['kind'] = 'conflict';
    let options: Choice[] = ['pc', 'phone'];
    let reason: string | undefined;
    let source: Choice | undefined;
    if (!a || !b) {
      const present = a ?? b;
      const absent = a ? 'phone' : 'pc';
      if (base) {
        if (!tombstones[absent].has(key)) {
          reason = 'Missing deletion evidence. Restore the known copy or defer.';
          options = [a ? 'pc' : 'phone'];
        } else if (equal(present, base)) {
          kind = 'delete';
          reason = 'Confirm removal or restore the other copy.';
        } else reason = 'Delete versus edit';
      } else {
        kind = 'add';
        source = a ? 'pc' : 'phone';
        options = [source];
        const title = typeof present.title === 'string' ? present.title.trim().normalize().toLowerCase() : '';
        if ((titles.get(key.split('/')[0] + '/' + title)?.size ?? 0) > 1) {
          reason = 'Similar title with a different ID. Check for duplicates.';
          kind = 'conflict';
        }
      }
    } else if (base && (equal(a, base) || equal(b, base))) {
      source = equal(a, base) ? 'phone' : 'pc';
      kind = ['date', 'time', 'subject', 'folder', 'deckId'].some((k) => a[k] !== b[k]) ? 'move' : 'edit';
      if (destructive(base, source === 'pc' ? a : b)) reason = 'Content or attachment removal or replacement';
    } else if (base && independent(a, b, base)) {
      merges[key] = independent(a, b, base)!;
      source = 'merge';
      kind = 'edit';
      options.unshift('merge');
      if (destructive(base, merges[key])) reason = 'Merged result removes or replaces content';
    } else {
      reason = 'Different versions of the same record';
      if (!referenced.has(key) && /^(tasks|notes|cards)\//.test(key) && !key.startsWith('tasks/event:'))
        options.push('both');
    }
    if (key.startsWith('notes/') && !equal(a?.assets ?? [], b?.assets ?? [])) {
      const left = Array.isArray(a?.assets) ? a.assets : [];
      const right = Array.isArray(b?.assets) ? b.assets : [];
      const replaced = left.some((x) => right.some((y) => x.id === y.id && x.file !== y.file));
      reason = replaced
        ? 'Attachment bytes will be replaced. Check the selected version.'
        : 'Review changed attachments or annotations before applying.';
    }
    if (key.startsWith('logs/') && ((a && overlap(a, phone)) || (b && overlap(b, pc)))) {
      kind = 'conflict';
      reason = 'Independent study sessions overlap. Including both counts both durations.';
    }
    if (key.startsWith('exceptions/') || (key.startsWith('logs/') && (a?.handoff || b?.handoff)))
      reason = 'Confirm schedule exception or timer transfer';
    if (key.startsWith('tasks/event:') && [a, b].some((r) => r && (!r.date || !r.time))) {
      kind = 'unsupported';
      options = [];
      reason = 'Planner blocks require a date and time.';
    }
    if (ancestor && source && !reason && kind !== 'conflict') auto[key] = source;
    rows.push({ id: key, key, kind, pc: summary(a), phone: summary(b), options, source, reason });
  }
  const plan: Plan = { id, rows, ...versions };

  function apply(choices: Choices) {
    const left = { ...pc },
      right = { ...phone },
      base = { ...common };
    const allowed = new Map(rows.map((r) => [r.id, r.options]));
    for (const [key, choice] of Object.entries(choices)) {
      if (!allowed.get(key)?.includes(choice)) throw Error('Invalid or stale selection');
      if (choice === 'both') {
        const copyId = crypto.randomUUID();
        const newKey = key.split('/')[0] + '/' + copyId;
        if (pc[newKey] || phone[newKey]) throw Error('ID collision');
        left[newKey] = right[newKey] = base[newKey] = { ...phone[key], id: copyId };
      }
      const row = choice === 'merge' ? merges[key] : choice === 'phone' ? phone[key] : pc[key];
      for (const out of [left, right, base]) {
        if (row) out[key] = row;
        else delete out[key];
      }
    }
    checkLinks(pc, left);
    checkLinks(phone, right);
    return {
      pc: left,
      phone: right,
      ancestor: base,
      pending: rows.filter((r) => !Object.hasOwn(choices, r.id)).map((r) => r.key),
    };
  }
  return { plan, auto, apply };
}
