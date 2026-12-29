import type { startTurn } from '../intelligence/controller/index.ts';
import { preferenceContext, type PreferenceHost } from '../intelligence/memory/preferences.ts';
import type { Calendar } from './calendar.ts';

// Only read policies selected by the trusted host. No saved rules enter a
// temporary, unselected or excluded planning request.
export function withProtectedHours(
  turn: ReturnType<typeof startTurn>,
  calendar: Calendar,
  workspace: string,
  hosts: PreferenceHost[],
): Calendar {
  const { selection, scope } = turn.context();
  if (!turn.allowed.study || scope.workspaceRevision !== calendar.revision)
    throw Error('Check workspace revision.');
  if (!turn.allowed.memory || scope.retention === 'temporary') return calendar;
  const protectedHours = [...(calendar.protectedHours ?? [])];
  for (const host of hosts) {
    const state = host.state();
    if (
      state.workspace !== workspace ||
      !selection.live.some(
        (row) =>
          row.subject === state.subject &&
          row.revision === scope.workspaceRevision &&
          row.profile === scope.profile,
      )
    )
      throw Error('Check selected subject.');
    const context = preferenceContext(turn, host);
    for (const { rule, subject } of context.view.rules) {
      if (rule.kind === 'protectedTime') protectedHours.push({ subject, start: rule.start, end: rule.end });
    }
    context.check();
  }
  turn.check();
  return { ...calendar, protectedHours };
}

import { startTurn as bind } from '../intelligence/controller/index.ts';
import { preferenceRefs } from '../intelligence/memory/preferences.ts';
import type { ScopedMemory } from '../intelligence/memory/scoped.ts';

// Synchronous, read-only Study Tools projection. Only use direct user rules.
// Do not load notes, lesson content or legacy prose to calculate the slots.
export function studyHours(
  calendar: Calendar,
  profile: string,
  epoch: number,
  read: () => ScopedMemory | undefined,
) {
  const saved = read();
  if (!saved) return calendar;
  const now = Date.parse(calendar.now);
  const revision = calendar.revision;
  const subjects = [...new Set(calendar.work.map((w) => w.subject))];
  const hosts: PreferenceHost[] = subjects.map((subject) => ({
    state: () => ({
      profile,
      workspace: profile,
      subject,
      now,
      enabled: true,
      temporary: false,
      permits: () => false,
    }),
    read: () => saved,
    legacy: () => ({ preferences: [], rules: [], origin: 'turn', language: 'en', deadline: undefined }),
  }));
  const turn = bind({
    scope: () => ({
      profile,
      workspaceRevision: revision,
      epoch,
      turn: 'availability',
      expiresAt: now + 60000,
      retention: 'normal',
      transport: 'local',
    }),
    now: () => now,
    signal: new AbortController().signal,
    permittedSources: () => ({ study: true, history: false, memory: true, files: false, notes: false }),
    current: (allowed) => ({
      prompt: 'Check protected hours',
      language: 'en',
      mode: 'source',
      selection: {
        documents: [],
        live: subjects.map((subject) => ({ id: subject, subject, revision, profile })),
        preferences: hosts.flatMap((h) =>
          preferenceRefs(h, allowed, revision).filter((r) => r.field === 'lessons'),
        ),
      },
    }),
    page: () => undefined,
    reviewed: () => false,
  });
  try {
    return withProtectedHours(turn, calendar, profile, hosts);
  } finally {
    turn.stop();
  }
}
