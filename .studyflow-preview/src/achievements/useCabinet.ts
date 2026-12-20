import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { validZone } from '../study/intervals';
import { awards, type Award } from './catalogue';
import { evaluateFocus, type Block, type Review } from './deepFocus';
import { observe, metrics, type Evidence, type Metrics } from './evidence';
import { emptyLedger, grantOnce, readGrant, sameScope, type Ledger, type Scope, type Grant } from './ledger';
import { resolveScope, type Host } from './useBronze';

export function settle(base: Ledger, values: Metrics, now: number, historical: boolean) {
  let next = base;
  for (const rule of awards) {
    const value = values[rule.family];
    if (!value || value.count < rule.target || (value.months ?? 0) < rule.months) continue;
    next = grantOnce(next, base.scope, rule, {
      historical,
      awardedAt: value.dates?.[rule.target - 1] ?? now,
      blocks: rule.target,
      reason: rule.family === 'deep_focus_craft' ? 'focus.separated_blocks' : rule.family,
    });
  }
  return next;
}
type Stage = Dispatch<SetStateAction<Ledger | undefined>>;
export function inventory(ledger: Ledger | undefined, scope: Scope) {
  const earned = new Map<string, Grant>();
  if (ledger && sameScope(scope, ledger.scope))
    for (const a of awards) {
      const row = readGrant(ledger, scope, a);
      if (row) earned.set(a.reward, row);
    }
  const gifts = new Set(awards.filter((a) => earned.has(a.reward)).flatMap((a) => a.gifts));
  const display = ledger && sameScope(scope, ledger.scope) ? ledger.display : undefined;
  const pins = Array.isArray(display?.pins) ? display.pins.filter((id) => earned.has(id)).slice(0, 3) : [];
  const equipped = Array.isArray(display?.equipped) ? display.equipped.filter((id) => gifts.has(id)) : [];
  return { earned, gifts, display: { pins, equipped, muted: display?.muted !== false } };
}

export function useCabinet(
  host: Host,
  ready: boolean,
  zone: string,
  review: Review,
  input: Evidence,
  ledger: Ledger | undefined,
  committed: Ledger | undefined,
  stage: Stage,
  failed: boolean,
) {
  const [localId] = useState(() => (host.desktop && !host.session ? crypto.randomUUID() : ''));
  const scope = resolveScope(host, ledger?.scope?.owner === 'local' ? ledger.scope.workspace : localId);
  const [tick, refresh] = useState(0);
  const [selected, select] = useState<Award>();
  const audit = ledger?.journal;
  // Preserve opaque snapshots on incompatible or damaged imports. Never re-key a foreign grant.
  const compatible =
    !audit ||
    (Number.isFinite(audit.since) &&
      [audit.tasks, audit.goals, audit.plans, audit.attempts, audit.groups, audit.historyIds].every(
        Array.isArray,
      ) &&
      audit.tasks.every((t) => t && typeof t.id === 'string') &&
      audit.plans.every((p) => p && Number.isFinite(p.start)) &&
      audit.goals.every((g) => g?.links && typeof g.links === 'object') &&
      audit.groups.every((g) => Array.isArray(g?.ids)) &&
      audit.attempts.every((a) => Number.isFinite(a?.start)));
  const enabled = !!(
    compatible &&
    ready &&
    scope &&
    validZone(zone) &&
    (!ledger || (ledger.version === 1 && ledger.grants && ledger.corrections && sameScope(scope, ledger.scope)))
  );
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => refresh((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, [enabled]);
  const { history, tasks, goals, sessions, timer } = input;
  const measured = useMemo(() => {
    if (!enabled) return;
    const runs: Block[] = [];
    const progress = evaluateFocus(history, zone, Date.now(), review, (r) => runs.push(r));
    return { runs, progress };
  }, [enabled, history, zone, review, tick]);
  const result = useMemo(() => {
    if (!enabled || !scope || !measured) return;
    const now = Date.now();
    const base = ledger ?? emptyLedger(scope);
    const journal = observe(base.journal, input, zone, now);
    const values = metrics(journal, history, measured.runs, measured.progress.blocks, zone, now);
    const next = settle(base, values, now, !base.journal || history.length > base.journal.historyIds.length + 1);
    const changed = JSON.stringify(journal) !== JSON.stringify(base.journal);
    return { values, next: changed ? { ...next, journal } : next };
  }, [
    ledger,
    enabled,
    scope?.owner,
    scope?.workspace,
    measured,
    tasks,
    sessions,
    goals,
    zone,
    timer.startedAtMs,
    timer.phase,
    timer.elapsedSeconds >= 300,
    timer.totalSeconds,
    timer.mode,
    timer.mobileRunId,
  ]);
  useEffect(() => {
    if (result && result.next !== ledger && !host.session?.signal.aborted)
      stage((prev) => (prev === ledger ? result.next : prev));
  }, [ledger, result, stage, host.session]);
  if (!result || !scope || !measured) return;
  const items = inventory(committed, scope);
  const seen = Array.isArray(ledger?.seen) ? ledger.seen : [];
  const recent = awards
    .filter((a) => items.earned.has(a.reward))
    .sort(
      (a, b) =>
        items.earned.get(b.reward)!.awarded_at.localeCompare(items.earned.get(a.reward)!.awarded_at) ||
        b.tier - a.tier,
    );
  const pending = recent.filter((a) => !seen.includes(a.reward));
  const edit = (change: Partial<Pick<Ledger, 'seen' | 'display'>>) =>
    stage((prev) =>
      prev && sameScope(scope, prev.scope) && !host.session?.signal.aborted ? { ...prev, ...change } : prev,
    );
  return {
    ...items,
    scope,
    recent,
    pending,
    selected,
    select,
    values: result.values,
    progress: measured.progress,
    failed,
    dismiss: (rows: Award[]) => edit({ seen: [...new Set([...seen, ...rows.map((a) => a.reward)])] }),
    customize: (prefs: Partial<typeof items.display>) => edit({ display: { ...items.display, ...prefs } }),
  };
}
export type Cabinet = NonNullable<ReturnType<typeof useCabinet>>;
