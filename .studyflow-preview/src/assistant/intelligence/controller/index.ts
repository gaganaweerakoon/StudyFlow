import { bindTurn, type Host, type Request, type Scope } from '../contracts/index.ts';

type Channels = Readonly<Record<'study' | 'notes' | 'memory' | 'files' | 'history', boolean>>;

export interface ControllerHost extends Pick<Host, 'now' | 'signal' | 'page'> {
  // Read these before touching content. Abort on any profile or permission change,
  // including switching away and back. Exclusions must cover derived summaries.
  scope(): Scope;
  permittedSources(): Channels;
  current(allowed: Channels): Omit<Request, 'scope'>;
  reviewed(turn: Request, payload: string): boolean;
}

function requirePolicy(ok: boolean): asserts ok {
  if (!ok) throw new TypeError('Pip turn unavailable or denied');
}

// Keep this object in the trusted host. Never serialize it or pass it to tools.
export function startTurn(host: ControllerHost) {
  const scope = Object.freeze({ ...host.scope() });
  const cancel = new AbortController();
  const signal = AbortSignal.any([host.signal, cancel.signal]);
  const stop = () => cancel.abort();
  const empty = { documents: [], preferences: [], live: [] };
  const probe = { scope, prompt: 'scope', language: 'en', mode: 'source', selection: empty } as const;
  // Validate identity, mode and deadline with the shared decoder before selection.
  const gate = bindTurn(probe, {
    now: () => host.now(), signal, page: () => undefined,
    current: () => ({ ...probe, scope: host.scope() }),
  });

  function permissions() {
    gate.check();
    const raw = host.permittedSources();
    const notes = raw.notes === true;
    const study = raw.study === true;
    const memory = raw.memory === true && scope.retention === 'normal';
    return Object.freeze({
      notes, study, memory, files: raw.files === true,
      history: raw.history === true && scope.retention === 'normal',
    });
  }

  const allowed = permissions();
  const current = () => {
    requirePolicy(JSON.stringify(permissions()) === JSON.stringify(allowed));
    const request = host.current(allowed);
    const { documents, preferences, live } = request.selection;
    requirePolicy((allowed.notes || !documents.length) && (allowed.memory || !preferences.length)
      && (allowed.study || !live.length));
    gate.check();
    return { ...request, scope };
  };

  const binding = bindTurn(current(), {
    current, signal, now: () => host.now(), page: ref => host.page(ref),
  });

  function check() {
    try {
      binding.check();
    } catch (error) {
      stop();
      throw error;
    }
  }

  // Local actions still run through their existing feature-specific checks.
  function route(intent: 'today' | 'focus' | 'inference') {
    check();
    if (intent === 'today' || intent === 'focus') return intent;
    return scope.transport === 'local' ? 'offline' : 'review';
  }

  // Pass this guard to sendChat's beforeDispatch for every physical attempt.
  // Repairs with a different body require a new review.
  function beforeDispatch(payload: string) {
    check();
    requirePolicy(scope.transport === 'reviewed-remote' && typeof payload === 'string'
      && !!payload.trim() && host.reviewed(binding.turn, payload) === true);
    check();
  }

  async function* stream<T>(payload: string, open: (body: string, signal: AbortSignal, guard: () => void) => AsyncIterable<T>) {
    const guard = () => beforeDispatch(payload);
    guard();
    const iterator = open(payload, signal, guard)[Symbol.asyncIterator]();
    let done = false;
    try {
      while (true) {
        check();
        const result = await iterator.next();
        check();
        if (result.done) {
          done = true;
          return;
        }
        yield result.value;
      }
    } finally {
      if (!done) await iterator.return?.();
    }
  }

  // Only conversation artifacts. Workspace edits still require a reviewed receipt.
  function saveHistory(write: (turn: Request) => void) {
    check();
    if (scope.retention === 'temporary') return false;
    write(binding.turn);
    return true;
  }

  // Only the trusted host may read this detached selection. Re-check even on a retry.
  function context() {
    check();
    return binding.turn;
  }

  return Object.freeze({ scope, allowed, signal, stop, check, context, route, beforeDispatch, stream, saveHistory,
    parseDecision: binding.parseDecision, approve: binding.approve, consume: binding.consume });
}
