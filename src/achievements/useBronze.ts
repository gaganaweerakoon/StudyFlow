import { useEffect, useMemo, useRef, useState } from 'react';
import { evaluateFocus, type Completion, type Progress, type Review } from './deepFocus.ts';
import { emptyLedger, readGrant, sameScope, settleBronze, type Grant, type Ledger, type Scope } from './ledger.ts';

export type BronzeDetail = {
  progress: Progress;
  grant?: Grant;
  pending: boolean;
  failed: boolean;
};

export type Host = {
  demo: boolean;
  desktop: boolean;
  browserUserId?: string;
  session?: { project: string; uid: string; workspace: string; signal: AbortSignal };
};

// One local SQLite workspace per Offline profile. Create an opaque identity
// once and carry it in the workspace snapshot, never in shared browser storage.
export function resolveScope(host: Host, localId: string): Scope | undefined {
  if (host.demo || host.browserUserId === 'private-site') return;
  const session = host.session;
  if (session) {
    if (session.signal.aborted || !session.project.trim() || !session.uid.trim() || !session.workspace.trim()) return;
    return { owner: JSON.stringify([session.project, session.uid]), workspace: session.workspace };
  }
  if (host.browserUserId?.trim()) return { owner: JSON.stringify(['web', host.browserUserId]), workspace: 'default' };
  if (host.desktop && localId) return { owner: 'local', workspace: localId };
}

type Inputs = {
  host: Host;
  history: readonly Completion[];
  zone: string;
  review?: Review;
  ready: boolean;
  ledger?: Ledger;
  committed?: Ledger;
  stage: (ledger: Ledger) => void;
  failed: boolean;
};

// Called by the workspace owner, outside individual screen lifetimes. Persistence
// uses the existing workspace writer. A staged grant is not an acknowledged grant.
export function useBronze(input: Inputs): BronzeDetail | undefined {
  const { host, history, zone, review, ready, ledger, committed, stage, failed } = input;
  const [localId] = useState(() => host.desktop && !host.session ? crypto.randomUUID() : '');
  const scope = resolveScope(host, ledger?.scope?.owner === 'local' ? ledger.scope.workspace : localId);
  const enabled = !!(ready && scope && (!ledger || (ledger.version === 1 &&
    ledger.grants && ledger.corrections && sameScope(scope, ledger.scope))));
  const progress = useMemo(
    () => enabled ? evaluateFocus(history, zone, Date.now(), review) : undefined,
    [enabled, history, zone, review],
  );
  const previous = useRef<{ owner: string; workspace: string; history: readonly Completion[] } | undefined>(undefined);
  useEffect(() => {
    if (!scope || !progress || host.session?.signal.aborted) {
      previous.current = undefined;
      return;
    }
    const last = previous.current;
    const historical = !last || !sameScope(scope, last) || history.length !== last.history.length + 1 ||
      history[0]?.id !== progress.blocks.at(-1)?.id || history.slice(1).some((row, i) => row.id !== last.history[i].id);
    previous.current = { ...scope, history };
    const base = ledger ?? emptyLedger(scope);
    const next = settleBronze(base, scope, progress, historical);
    if (next !== base) stage(next);
  }, [scope?.owner, scope?.workspace, progress, history, ledger, stage, host.session]);
  if (!scope || !progress) return;
  const candidate = ledger && readGrant(ledger, scope);
  const grant = candidate && committed && readGrant(committed, scope);
  return { progress, grant, pending: !!candidate && !grant, failed: !!candidate && !grant && failed };
}
