import type { startTurn } from '../controller/index.ts';
import type { Selection } from '../contracts/index.ts';
import type { createMemory } from './index.ts';
import {
  applies, currentSource, parseScopedMemory, validateScopedTransition,
  type ScopedHost, type ScopedEntry, type ScopedMemory, type Language,
} from './scoped.ts';

type Turn = ReturnType<typeof startTurn>;
type Legacy = ReturnType<ReturnType<typeof createMemory>['review']>;
export type PreferenceHost = {
  state(): ScopedHost;
  read(): ScopedMemory | null;
  legacy(): Legacy;
};

function guard(ok: unknown): asserts ok {
  if (!ok) throw new TypeError('Preference context changed. Review it again.');
}

function read(host: PreferenceHost) {
  const data = host.read();
  return data === null ? null : parseScopedMemory(data);
}

function inspect(host: PreferenceHost, allowed: Turn['allowed']) {
  const state = host.state();
  const rows: ScopedEntry[] = [];
  let needsSourceReview = false;
  let legacy: Legacy | undefined;
  if (allowed.memory && !state.temporary && state.enabled) {
    legacy = host.legacy();
    for (const row of read(host)?.entries ?? []) {
      if (!applies(row, state) || (row.expiresAt !== undefined && state.now >= row.expiresAt)) continue;
      if (row.source.kind === 'note' && !allowed.notes) continue;
      if (row.source.kind === 'lesson' && !allowed.study) continue;
      if (!currentSource(row, state)) {
        needsSourceReview = true;
        continue;
      }
      rows.push(row);
    }
  }
  return { state, rows, legacy, needsSourceReview };
}

const ruleField = {language:'general', hints:'feedback', protectedTime:'lessons', checkpoint:'materials'} as const;

// Host.current calls this with controller permissions, before binding. Keep
// legacy text, scoped metadata and document evidence out of each other's fields.
export function preferenceRefs(host: PreferenceHost, allowed: Turn['allowed'], revision: string) {
  const {state, rows, legacy} = inspect(host, allowed);
  const profile = state.profile;
  const refs: Selection['preferences'][number][] = [];
  for (const {field} of legacy?.preferences ?? []) {
    refs.push({profile, id:'legacy:'+field, revision, field});
  }
  for (const rule of legacy?.rules ?? []) {
    if (rule.target === 'subject') continue;
    refs.push({profile, id:'language:'+rule.target, revision, field:'general'});
  }
  for (const row of rows) {
    refs.push({profile, id:'scoped:'+row.id, revision:row.revision, field:ruleField[row.rule.kind]});
  }
  return refs;
}

function binding(turn: Turn, host: PreferenceHost) {
  turn.check();
  const state = host.state();
  guard(state.profile === turn.scope.profile && state.temporary === (turn.scope.retention === 'temporary')
    && state.workspace.trim() && state.subject.trim() && Number.isSafeInteger(state.now)
    && state.now >= 0 && state.now < turn.scope.expiresAt);
  return JSON.stringify([state.profile,state.workspace,state.subject,state.enabled,state.temporary]);
}

export function preferenceContext(turn: Turn, host: PreferenceHost, once?: Language) {
  const key = binding(turn, host);
  function build() {
    const {selection} = turn.context();
    const {rows, legacy, needsSourceReview} = inspect(host, turn.allowed);
    const selected = (id: string, revision: string, field: Selection['preferences'][number]['field'] = 'general') =>
      selection.preferences.some(ref => ref.id === id && ref.revision === revision
        && ref.profile === turn.scope.profile && ref.field === field);
    const included = rows.filter(r => selected('scoped:'+r.id, r.revision, ruleField[r.rule.kind]));
    const fields = legacy?.preferences.filter(p => selected('legacy:'+p.field, turn.scope.workspaceRevision, p.field)) ?? [];
    const saved = included.find(r => r.rule.kind === 'language');
    const session = selected('language:session', turn.scope.workspaceRevision)
      ? legacy?.rules.find(r => r.target === 'session') : undefined;
    const global = selected('language:global', turn.scope.workspaceRevision)
      ? legacy?.rules.find(r => r.target === 'global') : undefined;
    const choice = once ? {language:once, origin:'turn'} :
      session ? {language:session.language, origin:'session'} :
      saved?.rule.kind === 'language' ? {language:saved.rule.language, origin:'subject'} :
      global ? {language:global.language, origin:'global'} :
      {language:turn.context().language, origin:'default'};
    const used = included.filter(r => r.rule.kind !== 'language' || choice.origin === 'subject');
    const checkpoint = used.find(r => r.rule.kind === 'checkpoint');
    guard(key === binding(turn,host));
    return Object.freeze({
      ...choice, needsSourceReview, checkpoint,
      fields:Object.freeze(fields),
      rules:Object.freeze(used.filter(r => r.rule.kind !== 'checkpoint')),
      reasons:Object.freeze(used.map(row => Object.freeze({id:row.id, reason:'Approved for this subject'}))),
    });
  }
  const view = build();
  const expected = JSON.stringify(view);
  function check() {
    try {
      guard(key === binding(turn,host) && expected === JSON.stringify(build()));
    } catch (error) {
      turn.stop();
      throw error;
    }
  }
  return Object.freeze({view, check});
}

// Render the changed entry only. Losing access must never require reopening a
// source to forget it. The trusted writer still compares the full private value.
export function visibleEntry(row: ScopedEntry, host: ScopedHost) {
  guard(applies(row, host) && !host.temporary);
  if (row.rule.kind === 'checkpoint' && (!host.enabled ||
    (row.expiresAt !== undefined && host.now >= row.expiresAt) || !currentSource(row, host))) {
    return Object.freeze({id:row.id, subject:row.subject, unavailable:true} as const);
  }
  return row;
}

// Trusted local editor only. take() hands an inert exact operation to the host's
// review flow. It cannot approve a change or call a writer. Never serialize it.
export function proposePreference(turn: Turn, host: PreferenceHost, id: string, replacement: ScopedEntry | null) {
  const key = binding(turn, host);
  guard(!host.state().temporary && (replacement === null || (turn.allowed.memory && host.state().enabled)));
  const before = read(host);
  const rows = [...(before?.entries ?? [])];
  const index = rows.findIndex(row => row.id === id);
  const previous = rows[index];
  if (replacement === null) {
    guard(previous);
    rows.splice(index,1);
  } else {
    guard(replacement.id === id && (replacement.source.kind !== 'note' || turn.allowed.notes)
      && (replacement.source.kind !== 'lesson' || turn.allowed.study));
    rows.splice(index < 0 ? rows.length : index, index < 0 ? 0 : 1, replacement);
  }
  const after = rows.length ? parseScopedMemory({version:1,entries:rows}) : null;
  const change = validateScopedTransition({kind:'scopedMemory',before,after}, before, host.state());
  guard(key === binding(turn, host));
  function render() {
    guard(key === binding(turn,host));
    const state = host.state();
    const policy = { ...state, enabled:state.enabled && turn.allowed.memory,
      permits:(source: Parameters<ScopedHost['permits']>[0], page: number) =>
        (source.kind === 'note' ? turn.allowed.notes : turn.allowed.study) && state.permits(source,page) };
    const next = after?.entries.find(row => row.id === id);
    const preview = Object.freeze({before:previous ? visibleEntry(previous,policy) : null,
      after:next ? visibleEntry(next,policy) : null});
    guard(key === binding(turn,host));
    return preview;
  }
  const expected = JSON.stringify(render());
  let pending = true;
  return Object.freeze({
    get preview() {
      guard(pending);
      return render();
    },
    dismiss() { pending = false; },
    take() {
      guard(pending);
      pending = false;
      guard(key === binding(turn,host));
      guard(JSON.stringify(render()) === expected);
      const checked = validateScopedTransition(change, read(host), host.state());
      guard(key === binding(turn,host));
      return checked;
    },
  });
}
