import {validZone} from "../study/intervals.ts";
import { ownerKey, type Owner, type Session, type Sessions } from '../account/session.ts';

export type PastFocus = Owner & Readonly<{
  version: 1; operationId: string; grantId: string; principal: string;
  scope: 'focus.past.create'; subjectId: string; entityId: string;
  zone: string; baseRevision: 0; startMs: number; endMs: number;
}>;
export type FocusReceipt = Owner & Readonly<{
  version: 1; operationId: string; subjectId: string; entityId: string;
  revision: 1; state: 'local'; link: string;
}>;
export type FocusRecord = Owner & Pick<PastFocus, 'zone' | 'entityId' | 'subjectId' | 'startMs' | 'endMs' | 'operationId'> & {revision: number};
export type Applied = {request: PastFocus; receipt: FocusReceipt};
export type Review = {request: PastFocus; expires: number; state: 'approved' | 'declined' | 'cancelled' | 'pending'};
export type Permission = Owner & Pick<PastFocus, 'grantId' | 'principal' | 'scope' | 'subjectId'> & {expires: number; revoked: boolean};

export interface FocusTransaction {
  // Trusted local or verifier-backed state only. Never accept these from a request body.
  grant(id: string): Permission | undefined;
  review(operationId: string): Review | undefined;
  applied(operationId: string): Applied | undefined;
  hasSubject(id: string): boolean;
  revision(id: string): number; // absent = 0, tombstones retain a revision
  createPast(command: PastFocus): void; // D validates domain invariants or throws
  save(result: Applied): void;
}

export interface FocusRepository {
  // Serialize by owner. Roll back on throw. Check session inside the commit fence.
  // Persist the study change, receipt and eligible outbox entry together.
  atomic(session: Session, apply: (tx: FocusTransaction) => void): Promise<void>;
  committed(session: Session, operationId: string): Promise<{effect: Applied; record: FocusRecord}>;
}

const fields = ['version','operationId','project','uid','workspace','grantId','principal','scope',
  'subjectId','entityId','zone','baseRevision','startMs','endMs'] as const;
export function sameFocusRequest(a: PastFocus, b: PastFocus) {
  return Object.keys(a).length === fields.length && fields.every(k => Object.hasOwn(a,k) && a[k] === b[k]);
}
function id(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}
function receipt(c: PastFocus): FocusReceipt {
  const {version, operationId, project, uid, workspace, subjectId, entityId} = c;
  return {version, operationId, project, uid, workspace, subjectId, entityId,
    revision: 1, state: 'local', link: '#focus/history/' + entityId};
}
export function verifyFocusEffect(effect: Applied, c: PastFocus) {
  const expected = receipt(c);
  if (!sameFocusRequest(effect.request,c) || Object.keys(effect.receipt).length !== Object.keys(expected).length ||
      (Object.keys(expected) as (keyof FocusReceipt)[]).some(k => effect.receipt[k] !== expected[k]))
    throw new Error('Receipt mismatch');
}

export function checkedFocusRequest(session: Session, input: PastFocus) {
  const c = Object.freeze(structuredClone(input));
  if (!sameFocusRequest(c,c) || !validZone(c.zone) || c.version !== 1 || c.scope !== 'focus.past.create' || c.baseRevision !== 0 ||
      ownerKey(c) !== ownerKey(session) || ![c.operationId,c.grantId,c.principal,c.subjectId,c.entityId].every(id) ||
      !Number.isSafeInteger(c.startMs) || !Number.isSafeInteger(c.endMs) || c.startMs < 0 || c.startMs >= c.endMs || c.endMs-c.startMs > 86400000)
    throw new Error('Invalid command');
  return c;
}

export function checkFocusGrant(session: Session,c: PastFocus,grant: Permission | undefined,t: number) {
    if (!Number.isSafeInteger(t) || c.endMs > t || !grant || grant.revoked !== false ||
        grant.grantId !== c.grantId || grant.principal !== c.principal || grant.scope !== c.scope ||
        grant.subjectId !== c.subjectId || ownerKey(grant) !== ownerKey(session) ||
        !Number.isSafeInteger(grant.expires) || grant.expires <= t) throw new Error('Unauthorized');
}

export async function dispatchPastFocus(sessions: Pick<Sessions,'check'>, session: Session,
  repo: FocusRepository, input: PastFocus, now = Date.now): Promise<FocusReceipt> {
  sessions.check(session);
  const c = checkedFocusRequest(session,input);
  await repo.atomic(session, tx => {
    sessions.check(session);
    const t = now();
    const grant = tx.grant(c.grantId);
    checkFocusGrant(session,c,grant,t);
    const previous = tx.applied(c.operationId);
    if (previous) return verifyFocusEffect(previous,c);
    const review = tx.review(c.operationId);
    if (review?.state !== 'approved' || !Number.isSafeInteger(review.expires) ||
        review.expires <= t || !sameFocusRequest(review.request,c)) throw new Error('Approval required');
    if (!tx.hasSubject(c.subjectId) || tx.revision(c.entityId) !== c.baseRevision) throw new Error('Stale target');
    tx.createPast(c);
    tx.save({request:c, receipt:receipt(c)});
    sessions.check(session);
  });
  sessions.check(session);
  const {effect,record} = await repo.committed(session,c.operationId);
  sessions.check(session);
  verifyFocusEffect(effect,c);
  if (ownerKey(record) !== ownerKey(session) || record.revision !== 1 ||
      record.entityId !== c.entityId || record.operationId !== c.operationId ||
      record.zone !== c.zone || record.subjectId !== c.subjectId || record.startMs !== c.startMs || record.endMs !== c.endMs)
    throw new Error('Unverified record');
  return receipt(c);
}

// Local deterministic projection. No prompt, attachments, model or mutation port.
export function subjectTasks(session: Session, subjectId: string,
  tasks: readonly (Owner & {subjectId:string; id:string; title:string})[]) {
  if (session.signal.aborted || !id(subjectId)) throw new Error('Invalid scope');
  return tasks.filter(row => row.subjectId === subjectId && ownerKey(row) === ownerKey(session))
    .map(({id,title}) => ({id,title}));
}
