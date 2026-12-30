import {canonicalJson} from '../../../domain/canonicalJson';
import type { useApp } from '../../../context/AppContext';
import type { PipPrivacySettings } from '../../../types/studyflow';
import { startTurn } from '../controller';
import type { Selection, Scope } from '../contracts';
import { selectEvidence, type Review } from '../evidence';
import { createMemory } from './index';
import { preferenceContext, preferenceRefs, type PreferenceHost } from './preferences';
import type { Language, ScopedSource } from './scoped';

export type LocalInput = {
  app: ReturnType<typeof useApp>;
  profile: string;
  conversation: string;
  temporary: boolean;
  policy: PipPrivacySettings;
  review: Review;
  reviewed: boolean;
  zone: string;
  subject: string;
  topic: string;
  session?: Language;
  signal: AbortSignal;
  epoch: number;
  current(): boolean;
};

export function pages(input: LocalInput, prompt: string) {
  const {app, policy, subject, profile, review} = input;
  const notes = policy.notes ? app.notes.filter(n => !subject || n.subjectId === subject) : [];
  return selectEvidence(profile, notes, review, prompt, () => {
    if (!input.current()) throw Error('Reopen this chat.');
  });
}

// A checkpoint grants no access. Match the original edition, page and current
// selection independently. Only an explicit Resume can restore a pin on reopen.
export function permitsPage(input: LocalInput, source: ScopedSource, index: number) {
  if (!input.policy.notes || source.kind !== 'note') return false;
  const notes = input.app.notes.filter(n => n.id === source.id);
  const note = notes[0];
  if (notes.length !== 1 || note.subjectId !== input.subject || note.updatedAt !== source.revision) return false;
  const kind = source.edition === 'pdf' ? 'pdf' : 'note';
  if (source.edition !== kind) return false;
  if (input.reviewed && !input.review.pins.includes(JSON.stringify([input.profile, note.id, note.updatedAt, kind, index]))) return false;
  return kind === 'pdf' ? Boolean(note.pdf?.pages?.[index]?.text?.trim() && !note.pdf.pages[index].unreliableText)
    : index === 0 && Boolean(note.content.trim());
}

export function bindLocal(read: () => LocalInput, prompt: string, taskOnly = false, subjectOverride?: string) {
  const initial = read();
  const {profile, conversation, epoch, temporary, signal} = initial;
  const subject = subjectOverride ?? initial.subject;
  const revision = String(initial.app.companionRevision?.() ?? initial.app.getTaskWorkspaceEpoch?.() ?? 0);
  const scope: Scope = {profile, workspaceRevision:revision, epoch, turn:crypto.randomUUID(),
    retention:temporary ? 'temporary' : 'normal', transport:'local', expiresAt:Date.now()+300000};
  function current() {
    const live = read();
    if (!live.current() || live.epoch !== epoch || live.profile !== profile || live.conversation !== conversation ||
        live.temporary !== temporary || live.zone !== initial.zone || live.subject !== initial.subject ||
        live.topic !== initial.topic || live.session !== initial.session || live.review !== initial.review ||
        live.signal !== signal) throw Error('Context changed. Review again.');
    return live;
  }
  const legacy = createMemory({
    current: () => ({scope, prompt, subject, allowed:current().policy}),
    now: Date.now, preferences: () => current().app.preferences, tasks: () => [], approved: () => false,
  });
  const preferences: PreferenceHost = {
    state: () => ({profile, workspace:profile, subject, temporary, now:Date.now(),
      enabled:current().policy.memory && !temporary, permits:(source,index) => permitsPage(current(),source,index)}),
    read: () => current().app.preferences.pipScopedMemory ?? null,
    legacy: () => legacy.review(),
  };
  const once = /\b(?:reply|answer|explain|respond) in (english|sinhala|singlish)\b/i.exec(prompt)?.[1].toLowerCase();
  const override: Language | undefined = once === 'english' ? 'en' : once === 'sinhala' ? 'si'
    : once === 'singlish' ? 'singlish' : initial.session;
  function selection(allowed: typeof initial.policy | Pick<typeof initial.policy,'study'|'notes'|'history'|'files'|'memory'>): Selection {
    const input = current();
    const {app} = input;
    const live: Selection['live'][number][] = [];
    if (allowed.study) for (const row of app.subjects) {
      if (row.archived || (subject && subject !== row.id)) continue;
      const add = (id:string) => { if (id) live.push({profile, revision, id, subject:row.id}); };
      for (const t of app.tasks) if (t.subjectId === row.id) add(t.id);
      if (taskOnly) continue;
      add(row.id);
      for (const chapter of row.chapters) if (!chapter.archived)
        for (const t of chapter.topics) if (!input.topic || input.topic === t.id) add(t.id);
      for (const d of app.decks) if (d.subjectId === row.id) add(d.id);
      for (const s of app.savedSessions) if (s.subjectId === row.id) add(s.id);
    }
    return {live, documents: allowed.notes && !taskOnly && input.review.pins.length
      ? pages(input,prompt).pins.map(p=>p.ref) : [],
      preferences:subject && allowed.study ? preferenceRefs(preferences, allowed, revision) : []};
  }
  const turn = startTurn({
    scope: () => { current(); return scope; }, now:Date.now, signal,
    permittedSources: () => current().policy,
    current: allowed => {
      const selected = selection(allowed);
      const rule = selected.preferences.length && allowed.memory
        ? preferences.read()?.entries.find(e=>e.rule.kind==='language' && selected.preferences.some(p=>p.id==='scoped:'+e.id))?.rule : undefined;
      const language = (once || allowed.memory) && override ? override : rule?.kind==='language' ? rule.language : 'en';
      return {prompt,language,mode:initial.review.mode,selection:selected};
    },
    page: ref => pages(current(),prompt).pins.find(p=>canonicalJson(p.ref)===canonicalJson(ref))?.text,
    reviewed: () => false,
  });
  const context = subject && turn.allowed.study ? preferenceContext(turn, preferences, once || turn.allowed.memory ? override : undefined) : undefined;
  return {turn,preferences,context,current,revision};
}
