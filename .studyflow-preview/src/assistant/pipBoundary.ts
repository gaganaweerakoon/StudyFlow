import { canonicalJsonSha256 } from './pdfNoteContinuation';
import { normalizePipPrivacy } from './pipComposerLogic';
import type { Workspace } from './workspaceEdit';
import type { PipPrivacySettings } from '../types/studyflow';

// Browser workspaces are keyed by Firebase UID. Never adopt the old shared
// ".demo" rows, even when the first verified user returns after an upgrade.
export function pipScope(uid?: string, named?: string, desktop?: { owner: string; workspace: string }) {
  if (desktop) return 'desktop.' + canonicalJsonSha256([desktop.owner, desktop.workspace]);
  if (named?.startsWith('synthetic-') || named === 'private-site') return named;
  if (uid?.trim()) return 'account.' + canonicalJsonSha256(['browser', uid]);
  return named && named !== 'demo' ? 'fixture.' + canonicalJsonSha256(named) : undefined;
}

export function permittedSources(saved: PipPrivacySettings | undefined, include: boolean, excluded: readonly string[] = [], temporary = false) {
  const p = normalizePipPrivacy(saved);
  return normalizePipPrivacy({
    ...p, study: include && p.study,
    notes: include && p.notes && !excluded.includes('notes'),
    memory: include && !temporary && p.memory,
    history: include && !temporary && p.history && !excluded.length,
  });
}

// Filter before relevance ranking, including title matching and memory lookup.
export function pipProjection(app: Workspace, policy: PipPrivacySettings): Workspace {
  const allowed = normalizePipPrivacy(policy);
  // Scoped entries require a subject binding. No generic reader sees other subjects or cues.
  const {pipScopedMemory: _scoped, ...preferences} = app.preferences;
  return {
    ...app,
    ...(!allowed.study && {
      subjects: [], sessions: [], tasks: [], goals: [], exams: [], decks: [],
      quizzes: [], flashcards: [], focusHistory: [], readAgendaDateSessions: () => [],
    }),
    notes: allowed.notes ? app.notes : [],
    selectedNoteId: allowed.notes ? app.selectedNoteId : '',
    preferences: allowed.memory && preferences.pipMemoryEnabled !== false ? preferences :
      { ...preferences, pipMemoryEnabled: false, pipMemory: undefined },
  };
}

export function blockedNoteRequest(text: string, allowed: boolean, source?: string) {
  return !allowed && (!!source || /\b(?:my|this|selected|private|current)\s+(?:[\p{L}\d-]+\s+){0,3}notes?\b|#notes\b|\nSource note:/iu.test(text));
}

export const NOTES_OFF = 'Note access is off. Open the note yourself or change Pip’s privacy settings.';
export function confirmOnline(policy: PipPrivacySettings) {
  if (!policy.confirmBeforeSend) return true;
  const groups = (['study','notes','files','memory','history'] as const).filter(key => policy[key]);
  return window.confirm('Send this request to your AI provider? Enabled sources: ' + (groups.join(', ') || 'none'));
}
