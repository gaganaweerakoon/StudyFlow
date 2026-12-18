import type { Journal } from './evidence';
import { extras } from './catalogue';
import { bronze, type Progress } from './deepFocus.ts';

export type Scope = Readonly<{ owner: string; workspace: string }>;
export type Definition = { id: string; tier: number; revision: number; reward: string };
export type Grant = {
  grant_key: string;
  owner: string;
  workspace: string;
  achievement_id: string;
  tier: number;
  revision: number;
  repeat: string;
  awarded_at: string;
  historical: boolean;
  reward_id: string;
  reason_code: string;
  reason_parameters: { blocks: number };
};
export type Ledger = {
  version: 1;
  scope: Scope;
  grants: Record<string, Grant>;
  corrections: Record<string, true>;
  journal?: Journal;
  display?: {pins:string[]; equipped:string[]; muted:boolean};
  seen?: string[];
};

export function sameScope(a: Scope, b?: Scope): boolean {
  return typeof a.owner === 'string' && typeof a.workspace === 'string' && !!a.owner.trim() && !!a.workspace.trim() &&
    a.owner === b?.owner && a.workspace === b.workspace;
}

export function grantKey(scope: Scope, rule: Definition = bronze, repeat = 'once') {
  return JSON.stringify([scope.owner, scope.workspace, rule.id, rule.tier, repeat]);
}

export function emptyLedger(scope: Scope): Ledger {
  if (!sameScope(scope, scope)) throw new Error('Missing achievement scope');
  return { version: 1, scope, grants: {}, corrections: {} };
}

export function readGrant(ledger: Ledger, scope: Scope, rule: Definition = bronze) {
  const key = grantKey(scope, rule);
  const row = ledger.grants?.[key];
  if (ledger.version !== 1 || !sameScope(scope, ledger.scope) || ledger.corrections?.[key] ||
      !row || row.grant_key !== key || !sameScope(scope, row) || row.reward_id !== rule.reward ||
      row.achievement_id !== rule.id || row.tier !== rule.tier || row.repeat !== 'once' ||
      !Number.isSafeInteger(row.revision) || row.revision < 1 || typeof row.historical !== 'boolean' ||
      typeof row.awarded_at !== 'string' || !Number.isFinite(Date.parse(row.awarded_at)) ||
      typeof row.reason_code !== 'string' || !Number.isSafeInteger(row.reason_parameters?.blocks)) return;
  return row;
}

// Store entitlement on its grant. One immutable workspace write commits both.
// A definition revision cannot create a second permanent grant.
export function grantOnce(ledger: Ledger, scope: Scope, rule: Definition, evidence: {
  awardedAt: number; historical: boolean; reason: string; blocks: number;
}): Ledger {
  if (!sameScope(scope, ledger.scope) || ledger.version !== 1) throw new Error('Inactive achievement workspace');
  const key = grantKey(scope, rule);
  if (ledger.corrections[key] || ledger.grants[key]) return ledger;
  const row: Grant = {
    ...scope, grant_key: key, achievement_id: rule.id, tier: rule.tier, revision: rule.revision,
    repeat: 'once', reward_id: rule.reward, awarded_at: new Date(evidence.awardedAt).toISOString(),
    historical: evidence.historical, reason_code: evidence.reason,
    reason_parameters: { blocks: evidence.blocks },
  };
  return { ...ledger, grants: { ...ledger.grants, [key]: row } };
}

export function settleBronze(ledger: Ledger, scope: Scope, progress: Progress, historical: boolean): Ledger {
  const eighth = progress.blocks[bronze.threshold - 1];
  if (!eighth) return ledger;
  return grantOnce(ledger, scope, bronze, {
    awardedAt: eighth.end, historical, reason: 'focus.separated_blocks', blocks: bronze.threshold,
  });
}

// Recovery-only. An honest history edit never calls this. A trusted correction
// dominates a stale remote grant regardless of delivery order.
export function correctCorruption(ledger: Ledger, scope: Scope, rule: Definition): Ledger {
  if (!sameScope(scope, ledger.scope)) throw new Error('Inactive achievement workspace');
  const key = grantKey(scope, rule);
  if (ledger.corrections[key]) return ledger;
  const grants = { ...ledger.grants };
  delete grants[key];
  return { ...ledger, grants, corrections: { ...ledger.corrections, [key]: true } };
}

// C must authenticate the envelope and authorize corrections before calling.
// Merge one known definition at a time. Unknown records stay with the transport.
export function mergeReviewed(ledger: Ledger, scope: Scope, remote: Ledger, rule: Definition = bronze): Ledger {
  if (remote.version !== 1 || !sameScope(scope, remote.scope) || !sameScope(scope, ledger.scope)) {
    throw new Error('Incompatible achievement workspace');
  }
  const key = grantKey(scope, rule);
  if (remote.corrections[key] === true) return correctCorruption(ledger, scope, rule);
  const other = readGrant(remote, scope, rule);
  if (!other || ledger.corrections[key]) return ledger;
  const local = readGrant(ledger, scope, rule);
  if (local && local.awarded_at <= other.awarded_at) return ledger;
  return { ...ledger, grants: { ...ledger.grants, [key]: { ...other, historical: true } } };
}

export function pipEvent(row: Grant) {
  const { grant_key, owner, workspace, achievement_id, tier, awarded_at, historical,
    reason_code, reason_parameters } = row;
  return {
    schema_version: 1, grant_key, owner, workspace, achievement_id, tier, awarded_at,
    historical, reason_code, reason_parameters, unlocked_cosmetic_ids: (extras[row.reward_id] ?? []).filter(id=>id.startsWith("cosmetic.")),
  };
}
