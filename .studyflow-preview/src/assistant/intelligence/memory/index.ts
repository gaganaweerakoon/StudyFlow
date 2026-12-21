import { enabledMemory, memoryFields, relevantPreferences } from '../../studyPreferences.ts';
import type { Request, Scope } from '../contracts/index.ts';

type Language = Request['language'];
type Target = 'session' | 'subject' | 'global';
type Rule = Readonly<{ target: Target; subject?: string; language: Language; expiresAt: number }>;
type Turn = {
  scope: Scope;
  subject: string;
  prompt: string;
  explicit?: Language;
  taskId?: string;
  allowed: { memory: boolean; study: boolean };
};
type Host = {
  now(): number;
  // Rebuild from controller-authorized inputs on every check, including retries.
  current(): Turn;
  preferences(): Parameters<typeof enabledMemory>[0];
  tasks(): readonly { id: string; subjectId: string; dueDate: string }[];
  // Trusted UI only. Confirm the exact frozen change synchronously.
  approved(change: Readonly<{ before?: Rule; after?: Rule }>): boolean;
};

// Keep private to one profile epoch. Discard on sign-out. No new backup keys.
// The existing explicit memory writer remains responsible for the five text fields.
export function createMemory(host: Host, fallback: Language = 'en') {
  const { profile, epoch } = host.current().scope;
  const rules = new Map<string, Rule>();
  let revision = 0;
  const key = (target: Target, subject: string) => target === 'subject' ? 'subject:' + subject : target;

  function current() {
    const turn = host.current();
    const { scope } = turn;
    const now = host.now();
    if (scope.profile !== profile || scope.epoch !== epoch || !turn.subject.trim()
      || !Number.isSafeInteger(now) || now < 0 || !(now < scope.expiresAt)) {
      throw new Error('Stale preference context');
    }
    for (const [id, rule] of rules) if (now >= rule.expiresAt) { rules.delete(id); revision++; }
    return turn;
  }

  function review() {
    const { scope, allowed, subject, prompt, taskId, explicit } = current();
    const regular = scope.retention === 'normal';
    const settings = regular && allowed.memory === true ? host.preferences() : undefined;
    const enabled = regular && allowed.memory === true && settings?.pipMemoryEnabled !== false;
    const fields = enabled ? enabledMemory(settings) : undefined;
    const relevant = relevantPreferences(prompt, fields);
    const preferences = memoryFields.flatMap(({ key, label }) =>
      Object.hasOwn(relevant, label) ? [Object.freeze({ field: key, value: relevant[label] })] : []);
    const applicable = enabled ? [rules.get('session'), rules.get(key('subject', subject)), rules.get('global')]
      .filter((rule): rule is Rule => !!rule) : [];
    const tasks = allowed.study === true && taskId?.trim()
      ? host.tasks().filter(task => task.id === taskId) : [];
    const task = tasks.length === 1 && tasks[0].subjectId === subject ? tasks[0] : undefined;
    // Positive list only. Never accept chat summaries as facts or preferences.
    return Object.freeze({
      language: explicit ?? applicable[0]?.language ?? fallback,
      origin: explicit ? 'turn' : applicable[0]?.target ?? 'default',
      rules: Object.freeze(applicable),
      preferences: Object.freeze(preferences),
      deadline: task && Object.freeze({ id: task.id, subjectId: subject, dueDate: task.dueDate }),
    });
  }

  // No language means forget. A suggestion alone cannot mutate even session state.
  function propose(target: Target, language?: Language, expiresAt?: number) {
    const { scope, subject } = current();
    const { turn, workspaceRevision } = scope;
    function guard() {
      const live = current();
      if (live.scope.turn !== turn || live.scope.workspaceRevision !== workspaceRevision
        || live.subject !== subject || live.scope.retention !== 'normal'
        || live.allowed.memory !== true || host.preferences()?.pipMemoryEnabled === false
        || (expiresAt !== undefined && !(host.now() < expiresAt))) {
        throw new Error('Preference review unavailable');
      }
    }
    guard();
    if (!['session', 'subject', 'global'].includes(target)
      || (language !== undefined && (!['en', 'si', 'singlish'].includes(language)
        || !Number.isSafeInteger(expiresAt)))) throw new TypeError('Invalid language rule');
    const id = key(target, subject);
    const before = rules.get(id);
    const expected = revision;
    const after = language === undefined ? undefined : Object.freeze({
      target, ...(target === 'subject' ? { subject } : {}), language, expiresAt: expiresAt!,
    });
    if (!before && !after) throw new Error('Nothing to forget');
    const change = Object.freeze({ before, after });
    let pending = true;
    return Object.freeze({
      change,
      dismiss() { pending = false; },
      apply() {
        if (!pending) return false;
        pending = false;
        guard();
        if (revision !== expected || host.approved(change) !== true) return false;
        guard();
        if (revision !== expected) return false;
        if (after) rules.set(id, after);
        else rules.delete(id);
        revision++;
        return true;
      },
    });
  }

  function endSession() {
    rules.delete('session');
    revision++;
  }

  return Object.freeze({ review, propose, endSession });
}
