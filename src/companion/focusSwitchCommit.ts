import type { ExactDesktopWorkspaceWriter, WorkspaceSnapshot } from '../context/AppContext';
import { canonicalJsonSha256 } from '../assistant/pdfNoteContinuation';
import type { CompanionSwitchPlan, CompanionSwitchRequest } from './focusSwitch';

export interface CompanionSwitchReceipt {
  id: string;
  requestHash: string;
  targetId: string;
  targetStartAtMs: number;
  newRunStartedAtMs: number;
  loggedHistoryId: string | null;
}

export type CompanionSwitchCommitResult =
  | { status: 'saved'; data: WorkspaceSnapshot }
  | { status: 'already-saved'; receipt: CompanionSwitchReceipt }
  | { status: 'not-saved' | 'stale' | 'unverified' };

type SwitchWriter = Pick<ExactDesktopWorkspaceWriter, 'inspect' | 'getRevision' | 'saveExact' | 'adoptCommittedRevision'>;

export function receiptMatches(receipt: CompanionSwitchReceipt, request: CompanionSwitchRequest) {
  return receipt.id === request.id && receipt.targetId === request.target.id &&
    receipt.targetStartAtMs === request.target.startAtMs && receipt.requestHash === canonicalJsonSha256(request);
}

function buildCommittedSwitch(
  baseline: WorkspaceSnapshot,
  request: CompanionSwitchRequest,
  plan: CompanionSwitchPlan,
  at: number,
): WorkspaceSnapshot {
  const receipt: CompanionSwitchReceipt = {
    id: request.id, requestHash:canonicalJsonSha256(request), targetId: request.target.id, targetStartAtMs: request.target.startAtMs,
    newRunStartedAtMs: plan.timer.startedAtMs!,
    loggedHistoryId: plan.history?.id ?? null,
  };
  return {
    ...baseline,
    focusClock: { at, timer: plan.timer },
    focusHistory: plan.history ? [plan.history, ...baseline.focusHistory] : baseline.focusHistory,
    xpPoints: baseline.xpPoints + plan.xpDelta,
    companionSwitchReceipts: [...(baseline.companionSwitchReceipts ?? []), receipt].slice(-32),
  };
}

/**
 * Run in the desktop's exclusive, close-aware workspace lane after ordinary
 * writes have drained. This function never mutates the renderer. The caller
 * must adopt the exact verified timer/log/receipt together, or keep the lane
 * fenced on an uncertain write until reloading from SQLite.
 */
export async function commitCompanionSwitch(input: {
  writer: SwitchWriter;
  request: CompanionSwitchRequest;
  stillOwnsWorkspace: () => boolean;
  authorizeDispatch?: () => Promise<boolean>;
  prepare: (baseline: WorkspaceSnapshot) => { plan: CompanionSwitchPlan; at: number } | undefined;
}): Promise<CompanionSwitchCommitResult> {
  const {writer,request,stillOwnsWorkspace,authorizeDispatch,prepare}=input;
  let writeDispatched=false;
  try {
    if (!stillOwnsWorkspace()) return {status:'stale'};
    const before=await writer.inspect();
    if (!before || !stillOwnsWorkspace() || writer.getRevision() !== before.revision) return {status:'stale'};
    const prior=before.data.companionSwitchReceipts?.find(row=>row.id===request.id);
    if (prior) return receiptMatches(prior,request) ? {status:'already-saved',receipt:prior} : {status:'stale'};
    if (before.data.focusHistory.some(row=>row.id==='pc-switch-'+request.id)) return {status:'stale'};
    if (authorizeDispatch && !await authorizeDispatch()) return {status:'stale'};
    const prepared=prepare(before.data);
    if (!prepared || !stillOwnsWorkspace() || writer.getRevision()!==before.revision) return {status:'stale'};
    const intended=buildCommittedSwitch(before.data,request,prepared.plan,prepared.at);
    writeDispatched=true;
    try {await writer.saveExact(intended);} catch {/* a failed response can follow a committed write */}
    if (!stillOwnsWorkspace()) return {status:'unverified'};
    const after=await writer.inspect();
    if (!after || !stillOwnsWorkspace()) return {status:'unverified'};
    const hash=canonicalJsonSha256(after.data);
    if (after.revision===before.revision && hash===canonicalJsonSha256(before.data)) return {status:'not-saved'};
    if (after.revision!==before.revision+1 || hash!==canonicalJsonSha256(intended)) return {status:'unverified'};
    if (writer.getRevision()!==after.revision && !writer.adoptCommittedRevision(before.revision,after.revision)) {
      return {status:'unverified'};
    }
    return {status:'saved',data:after.data};
  } catch {
    return {status:writeDispatched?'unverified':'not-saved'};
  }
}
