import { canonicalJson, canonicalJsonSha256 as hash } from '../../../domain/canonicalJson';
import type { BatchRow } from '../actions/batch';
import type { startTurn } from '../controller';
import { project, type Recovery } from '../recovery';
import type { Rates } from './index';
import { rateProblem, teachRate, type ReadRate, type RateSource } from './tutor';

type Criterion = keyof Rates;
type Suggestion = {
  kind: 'retry' | 'recurring';
  criterion: Criterion;
  topic: string;
  count: number;
  reason: string;
  attempt: string;
  practiceRevision: string;
};

export interface TutorHost {
  turn: ReturnType<typeof startTurn>;
  subject: string;
  topic: string;
  read: ReadRate;
  practice(): Recovery | undefined;
  decks(): readonly { id: string; subjectId: string; syllabusLinks?: { topicIds?: readonly string[] } }[];
  submission?: Rates;
  key?: Rates;
  assisted?: boolean;
  fresh?: boolean;
}

type Request =
  | { kind: 'hint' | 'worked' | 'check' | 'essay' | 'coach' | 'fresh' }
  | { kind: 'cards'; count: number; deckId?: string; minutes?: number }
  | { kind: 'time'; minutes: number };

// The stored rubric has one concept per criterion. Never label an entire subject.
// A miss counts only in the current run of independent misses on that same step.
export function coaching(ledger: Recovery | undefined, profile: string, subject: string) {
  if (!subject.trim() || !profile.trim() || (ledger && ledger.profile !== profile)) throw Error('Check practice scope.');
  const eligible = new Set(project(ledger).filter(row => row.subject === subject).map(row => row.id));
  const hinted = new Set<string>();
  let independent = 0, assisted = 0, corrected = 0, disputed = 0;
  let last: string | undefined;
  let suggestion: Suggestion | null = null;
  for (const entry of ledger?.entries ?? []) {
    if (entry.subject !== subject) continue;
    if (entry.disputed) disputed++;
    if (entry.assisted || entry.parents.some(id => hinted.has(id))) hinted.add(entry.id);
    if (!eligible.has(entry.id)) continue;
    if (entry.history.length > 1) corrected++;
    if (hinted.has(entry.id)) {
      assisted++;
      continue;
    }
    const result = entry.history[entry.history.length - 1].decision;
    if (result.status !== 'checked' || !result.disappearance || !result.normalized ||
        result.disappearance.status !== 'checked' || result.normalized.status !== 'checked') continue;
    independent++;
    last = entry.id;
    const criterion: Criterion | undefined = !result.disappearance.value ? 'disappearance'
      : !result.normalized.value ? 'normalized' : undefined;
    if (!criterion) {
      suggestion = null;
      continue;
    }
    const count: number = suggestion && suggestion.criterion === criterion ? suggestion.count + 1 : 1;
    const topic = criterion === 'disappearance' ? 'Disappearance of A' : 'Normalized reaction rate';
    suggestion = { criterion, topic, count, kind: count >= 2 ? 'recurring' : 'retry',
      reason: topic + ' · ' + count + (count === 1 ? ' independent miss. Try once more.'
        : ' consecutive independent misses. Review this step.'),
      attempt: entry.id, practiceRevision: ledger!.fingerprint };
  }
  return { independent, assisted, disputed, corrected, last, suggestion };
}

const hold = (text: string) => ({ kind: 'hold', text } as const);
const stale = () => hold('Reopen the current selection before continuing.');
const draft = (request: Request) => request.kind === 'cards' || request.kind === 'time';

export interface RateAssistance {
  wasAssisted(ref: RateSource['ref'], fresh: boolean): boolean;
  markAssisted(ref: RateSource['ref'], fresh: boolean): void;
}

export function createTutor() {
  let dismissed: string | undefined;
  const hinted = new Set<string>();
  const assistance: RateAssistance = {
    wasAssisted: (ref, fresh) => hinted.has(hash([ref, fresh])),
    markAssisted: (ref, fresh) => { hinted.add(hash([ref, fresh])); },
  };
  let dispute: string | undefined;
  // Only object identity and a digest survive until the next turn. No excerpts or approval rights.
  let pending = new WeakMap<object, { request: Request; digest: string }>();

  function cancelDrafts() {
    pending = new WeakMap();
  }
  function clear() {
    dismissed = undefined;
    hinted.clear();
    dispute = undefined;
    cancelDrafts();
  }
  function challenge(host: TutorHost) {
    const { scope } = host.turn.context();
    dispute = hash([scope.profile, scope.workspaceRevision, host.subject]);
    cancelDrafts();
  }
  function dismiss(value: Suggestion) {
    dismissed = hash(value);
    cancelDrafts();
  }

  function resolve(host: TutorHost, request: Request) {
    const turn = host.turn.context();
    const { scope, selection } = turn;
    const action = draft(request) || request.kind === 'coach';
    const live = (id: string) => {
      const matches = selection.live.filter(row => row.id === id);
      return !!id && matches.length === 1 && matches[0].profile === scope.profile &&
        matches[0].subject === host.subject && matches[0].revision === scope.workspaceRevision;
    };
    if (request.kind === 'essay') return hold('Ungraded. I can discuss the reasoning, but cannot verify an essay mark.');
    if (action && (scope.retention !== 'normal' || !host.turn.allowed.study ||
        !(live(host.subject) || live(host.topic)))) return stale();
    if (action && dispute === hash([scope.profile, scope.workspaceRevision, host.subject]))
      return hold('Review the disputed key before using practice evidence.');
    if (!host.turn.allowed.notes || !selection.documents.length) return stale();
    const source = host.read();
    if (!source || source.ref.profile !== scope.profile ||
        selection.documents.filter(ref => canonicalJson(ref) === canonicalJson(source.ref)).length !== 1 ||
        !rateProblem(source)) return stale();
    const ref = source.ref;
    const original = canonicalJson(source);
    const recheck = () => {
      host.turn.check();
      if (canonicalJson(host.read() ?? null) !== original) throw Error('Changed passage.');
      host.turn.check();
    };
    if (request.kind === 'hint' || request.kind === 'worked' || request.kind === 'check') {
      if (request.kind === 'check' && dispute === hash([scope.profile, scope.workspaceRevision, host.subject]))
        return hold('This mark is disputed. Review the selected attempt first.');
      const response = teachRate(() => source, request.kind, {
        submission: host.submission, key: host.key, fresh: host.fresh, assisted: host.assisted || assistance.wasAssisted(ref, !!host.fresh),
      });
      recheck();
      if (response.kind === 'hint' || response.kind === 'worked') assistance.markAssisted(ref, !!host.fresh);
      return response;
    }
    if (request.kind === 'fresh') {
      const next = rateProblem(source, true)!;
      recheck();
      return { kind: 'fresh', ref, assisted: assistance.wasAssisted(ref, true), text: 'New practice · At fixed volume, 2A → 3B. [A] falls from ' +
        next.initial.value + ' to ' + next.final.value + ' mol/L in ' + next.elapsed.value +
        ' s. Find the disappearance rate of A and the normalized reaction rate.' } as const;
    }
    if (!action) return stale();
    const ledger = host.practice();
    const progress = coaching(ledger, scope.profile, host.subject);
    const suggestion = progress.suggestion && hash(progress.suggestion) !== dismissed ? progress.suggestion : null;
    const practiceRevision = ledger?.fingerprint ?? null;
    function finish() {
      recheck();
      if ((host.practice()?.fingerprint ?? null) !== practiceRevision) throw Error('Changed practice history.');
      host.turn.check();
    }
    if (request.kind === 'coach') {
      finish();
      return { kind: 'coach', ...progress, suggestion, practiceRevision,
        text: suggestion?.reason ?? (progress.independent ? 'No further retry suggested.' : 'Try a new question independently.') } as const;
    }
    const minutes = request.kind === 'cards' || request.kind === 'time' ? request.minutes : undefined;
    if (minutes !== undefined && (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 120))
      return hold('Choose a review duration from 1 to 120 minutes.');
    if (minutes !== undefined && !live(host.subject)) return stale();
    const work = minutes === undefined ? undefined : {
      id: 'rate-' + hash([scope.profile, host.subject, host.topic, ref, practiceRevision, minutes]),
      kind: 'review' as const, subject: host.subject, minutes, available: true,
      requires: [] as string[], ...(suggestion ? { evidence: suggestion.attempt } : {}),
    };
    if (request.kind === 'time' && work) {
      finish();
      return { kind: 'time', ref, practiceRevision, work,
        text: 'Draft · ' + request.minutes + ' minutes of rate practice. Check available times in the planner.' } as const;
    }
    if (request.kind !== 'cards' || ![1, 2].includes(request.count)) return hold('Choose one or two source cards.');
    const decks = host.decks().filter(d => d.subjectId === host.subject &&
      d.syllabusLinks?.topicIds?.includes(host.topic) && live(d.id) && (!request.deckId || d.id === request.deckId));
    if (!live(host.topic) || decks.length !== 1) return { kind: 'clarify',
      text: 'Select one existing deck linked to this subject and topic.' } as const;
    const deckId = decks[0].id;
    const p = rateProblem(source)!;
    const facts = [
      ['Which reaction and volume condition are given?', '2A → 3B at fixed volume.'],
      ['How does [A] change during the measurement?', p.initial.value + ' to ' + p.final.value +
        ' mol/L in ' + p.elapsed.value + ' s.'],
    ];
    const cards: BatchRow[] = facts.slice(0, request.count).map(([front, back], i) => ({
      id: 'rate-card-' + i, requires: [], change: { kind: 'card', topicId: host.topic, deckId, front, back },
    }));
    finish();
    return { kind: 'cards', ref, practiceRevision, cards, work, text: work
      ? 'Draft cards and a ' + work.minutes + '-minute review. Check the deck and available times.'
      : 'Draft only. Review the cards and their destination.' } as const;
  }

  function digest(host: TutorHost, result: object) {
    return hash([host.turn.context(), host.subject, host.topic, result]);
  }
  function read(host: TutorHost, request: Request) {
    try {
      const result = resolve(host, request);
      host.turn.check();
      if (result.kind === 'cards' || result.kind === 'time')
        pending.set(result, { request: { ...request }, digest: digest(host, result) });
      return result;
    } catch {
      clear();
      return stale();
    }
  }
  function valid(host: TutorHost, candidate: object) {
    const saved = pending.get(candidate);
    if (!saved) return false;
    try {
      if (digest(host, candidate) === saved.digest && digest(host, resolve(host, saved.request)) === saved.digest)
        return true;
    } catch {
      // Invalidation is permanent even if permission is later restored.
    }
    pending.delete(candidate);
    return false;
  }
  return { read, valid, clear, cancelDrafts, dismiss, challenge, assistance };
}
