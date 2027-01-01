import { sha256Utf8Sync } from '../domain/canonicalJson';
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
// Exact desktop values supplement the rounded phone controls only while those
// controls still represent the same value. A phone edit supersedes its shadow.
export function normalizeTask<T extends { done: boolean; minutes: number; time: string; sync?: Record<string, unknown> }>(task: T): T {
  if (!task.sync) return task;
  const sync = { ...task.sync };
  const minutes = (n: number) => Math.min(600, Math.max(1, Math.round(n) || 25));
  if (task.done) delete sync.status;
  if (typeof sync.estimatedMinutes === 'number' && task.minutes !== minutes(sync.estimatedMinutes))
    delete sync.estimatedMinutes;
  if (typeof sync.durationHours === 'number' && task.minutes !== minutes(sync.durationHours * 60))
    delete sync.durationHours;
  if (typeof sync.startHour === 'number') {
    const n = Math.max(0, Math.min(1439, Math.round(sync.startHour * 60)));
    const projected = [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':');
    if (task.time !== projected) delete sync.startHour;
  }
  if (Object.keys(sync).length === Object.keys(task.sync).length) return task;
  const result = { ...task };
  if (Object.keys(sync).length) result.sync = sync;
  else delete result.sync;
  return result;
}

// A calendar edit changes the displayed day. Preserve the original timestamp
// (including its offset) for every other edit, without converting via local time.
export function normalizeLog<T extends { date: string; sync?: Record<string, unknown> }>(log: T): T {
  const stamp = log.sync?.completedAt;
  if (typeof stamp !== 'string' || stamp.slice(0, 10) === log.date) return log;
  const result: T = { ...log, sync: { ...log.sync } };
  delete result.sync!.completedAt;
  if (!Object.keys(result.sync!).length) delete result.sync;
  return result;
}

export function index(raw: string): Index {
  const data = JSON.parse(raw);
  const result: Index = {};
  for (const category of categories) {
    if (!Array.isArray(data[category])) throw Error('Incomplete snapshot: ' + category);
    for (const row of data[category]) {
      if (typeof row?.id !== 'string' || !row.id) throw Error('Missing stable ID');
      const key = category + '/' + row.id;
      if (result[key]) throw Error('Duplicate ID: ' + key);
      result[key] = category === 'tasks' ? normalizeTask(row) : category === 'logs' ? normalizeLog(row) : row;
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
  if (key.startsWith('exams/') && Array.isArray(meta?.subjectIds)) {
    for (const id of meta.subjectIds) if (id !== row.subject) link('subjects', id);
  }
  link('tasks', meta?.linkedTaskId);
  link('notes', meta?.noteId);
  link('notes', meta?.sourceNoteId);
  if (Array.isArray(meta?.prerequisiteIds)) for (const id of meta.prerequisiteIds) link('tasks', id);
  if (Array.isArray(meta?.milestones)) for (const m of meta.milestones) link('tasks', m.taskId);
  // Historical study logs can outlive their tasks.
  if (!key.startsWith('logs/')) link('tasks', row.task);
  return refs;
}
function* missingLinks(before: Index, after: Index) {
  for (const [key, row] of Object.entries(after)) {
    for (const ref of links(key, row)) {
      if (!after[ref] && (before[ref] || !before[key] || !links(key, before[key]).includes(ref)))
        yield { key, ref };
    }
  }
}
function checkLinks(before: Index, after: Index) {
  for (const { key, ref } of missingLinks(before, after))
    throw Error('Include linked record ' + ref + ' for ' + key);
}

export function countExistingMissingLinks(records: Index) {
  return new Set(Array.from(missingLinks({}, records), ({key, ref}) => JSON.stringify([key, ref]))).size;
}

export function summary(row: Item | undefined) {
  if (!row) return null;
  if (!Array.isArray(row.assets)) return row;
  return {
    ...row,
    assets: row.assets.map(({ file, ...rest }) => {
      const comma = file.indexOf(',');
      const bytes =
        Math.floor(((file.length - comma - 1) * 3) / 4) -
        (file.endsWith('==') ? 2 : file.endsWith('=') ? 1 : 0);
      return { ...rest, bytes, contentSha256: sha256Utf8Sync(file), type: file.slice(5, comma - 7) };
    }),
  };
}
function destructive(old: Item, next: Item) {
  // A partial client must not silently clear rich fields that it cannot edit.
  const prior = old.sync as Record<string, unknown> | undefined;
  const current = next.sync as Record<string, unknown> | undefined;
  if (prior) {
    for (const [key, value] of Object.entries(prior)) {
      const field = current?.[key];
      if (field === value) continue;
      if (field === undefined || field === null) {
        // These extensions are redundant once the user edits the common
        // value. A missing extension alone is never proof of such an edit.
        if (key === 'status' && !old.done && next.done === true) continue;
        if ((key === 'estimatedMinutes' || key === 'durationHours') &&
            typeof next.minutes === 'number' && next.minutes !== old.minutes) continue;
        if (key === 'startHour' && typeof next.time === 'string' && next.time !== old.time) continue;
        if (key === 'completedAt' && typeof next.date === 'string' && next.date !== old.date) continue;
        if (['interval', 'startedAtMs', 'endedAtMs'].includes(key) &&
            typeof old.ms === 'number' && typeof next.ms === 'number' &&
            (next.ms !== old.ms || next.date !== old.date)) continue;
        return true;
      }
      if (Array.isArray(value) && (!Array.isArray(field) || value.length > field.length ||
        value.some(v => v?.id && !field.some(item => item?.id === v.id)))) return true;
    }
  }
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
// Two devices can independently finish the same offline session. Only
// coalesce the original completions, never edits to an acknowledged record.
export function sameFocusRun(a:Item|undefined,b:Item|undefined){
  const start=(row?:Item)=>(row?.sync as {startedAtMs?:number}|undefined)?.startedAtMs;
  return !!a && !!b && a.id===b.id && /^(run-|shared-)/.test(a.id) &&
    !a.handoff && !b.handoff && !!start(a) && start(a)===start(b);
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
const occurrence = /^tasks\/event:(legacy-series-\d+-)\d{4}-\d{2}-\d{2}$/;

export function differences(
  pc: Index,
  phone: Index,
  ancestor: Index | undefined,
  deleted: { pc: string[]; phone: string[] },
  versions: Pick<Plan, 'pcRev' | 'phoneRev'>,
  id: string,
  mergeReviews = false,
  countedReviews?: Record<string, number>,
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
    // Both editors increment their daily counter from the acknowledged
    // ancestor. Even equal counts may be two independent offline reviews.
    // The merged count becomes the next ancestor in the existing receipt.
    if (mergeReviews && ancestor && key.startsWith('reviews/') && a && b) {
      const counted = countedReviews?.[key];
      const old = counted ?? Number(base?.count ?? 0), left = Number(a.count), right = Number(b.count);
      const count = left + (right - old);
      // A retry can also need to finish sending the already merged total
      // to Android when it has not made any more reviews since staging.
      const additive = counted === undefined ? left > old && right > old
        : left >= old && right >= old && (left > old || right > old);
      if (additive && [old,left,right,count].every(Number.isSafeInteger)) {
        merges[key] = { id:a.id, count };
        auto[key] = 'merge';
        rows.push({id:key,key,kind:'edit',pc:a,phone:b,options:['merge'],source:'merge'});
        continue;
      }
    }
    if (equal(a, b)) {
      if (a) common[key] = a;
      else if (base && !(tombstones.pc.has(key) && tombstones.phone.has(key))) {
        // Neither endpoint can supply the row. Keep its last acknowledged
        // version across partial approvals until recovery or proven deletion.
        common[key] = base;
        rows.push({ id: key, key, kind: 'unsupported', pc: null, phone: null, options: [],
          reason: 'Missing on both devices without confirmed deletions. Restore from a safety copy.' });
      }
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
        const matches = titles.get(key.split('/')[0] + '/' + title);
        // Different dates of the same PC series are expected to share a title.
        const series = a && occurrence.exec(key)?.[1];
        if (!key.startsWith('logs/') && matches && matches.size > 1 &&
            (!series || [...matches].some(other => occurrence.exec(other)?.[1] !== series))) {
          reason = 'Similar title with a different ID. Check for duplicates.';
          kind = 'conflict';
        }
      }
    } else if (!base && key.startsWith('logs/') && sameFocusRun(a,b)) {
      // Windows is the stable tie-breaker. Keep one duration and one ID.
      kind='edit';
      source='pc';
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
  const selectedRow = (key: string, choice: Choices[string]) =>
    choice === 'merge' ? merges[key] : choice === 'phone' ? phone[key] : pc[key];

  // A bulk action can include interdependent records, but cannot invent a
  // missing source record, add a held/conflicting choice, or delete a target
  // still in use. Start with exactly the candidates offered by policy.
  function safeSubset(candidates: Choices) {
    const safe: Choices = { ...candidates };
    for (;;) {
      const left = { ...pc }, right = { ...phone };
      for (const [key, choice] of Object.entries(safe)) {
        const row = selectedRow(key, choice);
        if (row) left[key] = right[key] = row;
        else { delete left[key]; delete right[key]; }
      }
      const blocked = new Set<string>();
      for (const [before, after] of [[pc, left], [phone, right]]) {
        for (const { key, ref } of missingLinks(before, after)) {
          // If a chosen deletion causes the missing link, defer the deletion
          // first. Otherwise it is the newly transferred record that must wait.
          if (Object.hasOwn(safe, ref) && before[ref]) blocked.add(ref);
          else if (Object.hasOwn(safe, key)) blocked.add(key);
        }
      }
      if (!blocked.size) return safe;
      for (const key of blocked) delete safe[key];
    }
  }

  function explainDeferred(candidates: Choices, safe: Choices) {
    for (const row of rows) {
      if (Object.hasOwn(candidates, row.id) && !Object.hasOwn(safe, row.id) && !row.reason)
        row.reason = 'Include the linked records in the same review, or fix the missing link on the source device.';
    }
  }

  if (!ancestor) {
    const additions = Object.fromEntries(rows.filter(r => r.kind === 'add' && !r.reason && r.source)
      .map(r => [r.id, r.source!])) as Choices;
    explainDeferred(additions, safeSubset(additions));
  }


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
        if (left[newKey] || right[newKey] || ancestor?.[newKey]) throw Error('ID collision');
        left[newKey] = right[newKey] = base[newKey] = { ...phone[key], id: copyId };
      }
      const row = selectedRow(key, choice);
      // A reviewed phone deletion must also suppress regeneration on Windows.
      if (!row && choice === 'phone' && pc[key] && occurrence.test(key)) {
        const id = key.slice('tasks/event:'.length);
        const exception = 'exceptions/' + id;
        left[exception] = right[exception] = base[exception] = { id };
      }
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
  return { plan, auto, apply, safeSubset, explainDeferred };
}
