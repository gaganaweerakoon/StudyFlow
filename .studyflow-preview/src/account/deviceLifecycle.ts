import { type Accounts, type Verification } from './identity';
import { type Service, type Session } from './session';

export type DeviceStatus = Awaited<ReturnType<Accounts['status']>>;
export type ServiceStatus = Partial<Record<Service, 'connected' | 'disconnected' | 'reauthenticate'>>;
type RemovalKind = 'remove-local' | 'delete-account';

export type RemovalScope = Readonly<{
  revision: string;
  records: readonly Readonly<{ category: string; count: number }>[];
  pending: number;
  destination: string;
}>;

export interface RemovalPort {
  preview(session: Session): Promise<RemovalScope>;
  // Return a durable recovery receipt that survives removal of the affected data.
  checkpoint(session: Session, scope: RemovalScope): Promise<string>;
  // Recheck active ownership, scope revision and receipt atomically with the effect.
  apply(session: Session, scope: RemovalScope, receipt: string): Promise<void>;
}

export interface DeviceActions {
  serviceStatus?(session: Session): Promise<ServiceStatus>;
  // Pause dispatch and drain or cancel work that holds this service's grant.
  stopServiceJobs?(session: Session, service: Service): Promise<void>;
  reauthentication?: {
    // Verification must leave credentials staged until accept is called.
    verify(session: Session): Promise<Verification>;
    accept(session: Session, verification: Verification): Promise<void>;
  };
  // Local removal must never enqueue cloud deletions. Cloud account deletion is
  // separately authorized and scoped to the preview's named account destination.
  removeLocal?: RemovalPort;
  deleteAccount?: RemovalPort;
}

type DeviceAction =
  | { kind: 'revoke'; peerId: string }
  | { kind: 'disconnect'; service: Service }
  | { kind: RemovalKind };

export type DeviceReview =
  | Readonly<{ kind: 'revoke'; peerId: string; peerName: string }>
  | Readonly<{ kind: 'disconnect'; service: Service }>
  | Readonly<{ kind: RemovalKind; scope: RemovalScope }>;

export class DeviceLifecycle {
  private review?: DeviceReview;
  private busy = false;

  constructor(
    private readonly accounts: Accounts,
    readonly session: Session,
    private readonly actions: DeviceActions,
  ) {}

  private check() {
    this.accounts.sessions.check(this.session);
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    this.check();
    if (this.busy) throw new Error('Another device action is in progress.');
    this.busy = true;
    try {
      const result = await operation();
      this.check();
      return result;
    } finally {
      this.busy = false;
    }
  }

  async load() {
    this.check();
    const [status, services] = await Promise.all([
      this.accounts.status(this.session),
      this.actions.serviceStatus?.(this.session).catch<ServiceStatus>(() => ({})),
    ]);
    this.check();
    return { status, services };
  }

  reauthenticate() {
    return this.run(async () => {
      const reauthentication = this.actions.reauthentication;
      if (!reauthentication) throw new Error('Reauthentication is unavailable.');
      const proof = await reauthentication.verify(this.session);
      this.check();
      const { project, uid, googleSub } = this.session;
      if (proof.project !== project || proof.uid !== uid || proof.googleSub !== googleSub) {
        throw new Error('Sign in again with the account shown here.');
      }
      await reauthentication.accept(this.session, proof);
    });
  }

  private removal(kind: RemovalKind) {
    const port = kind === 'remove-local' ? this.actions.removeLocal : this.actions.deleteAccount;
    if (!port) throw new Error('This removal action is unavailable.');
    return port;
  }

  prepare(action: DeviceAction) {
    return this.run(async () => {
      this.review = undefined;
      if (action.kind === 'revoke') {
        const { peers } = await this.accounts.status(this.session);
        const peer = peers.find(peer => peer.id === action.peerId && !peer.revoked);
        if (action.peerId === this.session.device || !peer) throw new Error('Device is unavailable.');
        return this.review = Object.freeze({ kind: 'revoke', peerId: peer.id, peerName: peer.name });
      }
      if (action.kind === 'disconnect') {
        if (!this.actions.stopServiceJobs) throw new Error('Service disconnect is unavailable.');
        return this.review = Object.freeze({ kind: 'disconnect', service: action.service });
      }
      const scope = await this.removal(action.kind).preview(this.session);
      this.check();
      if (!scope.revision.trim() || !scope.destination.trim() ||
          !Number.isSafeInteger(scope.pending) || scope.pending < 0 ||
          scope.records.some(record => !record.category.trim() || !Number.isSafeInteger(record.count) || record.count < 0)) {
        throw new Error('Could not verify the data scope.');
      }
      const records = Object.freeze(scope.records.map(record => Object.freeze({ ...record })));
      return this.review = Object.freeze({
        kind: action.kind,
        scope: Object.freeze({ ...scope, records }),
      });
    });
  }

  cancel(review: DeviceReview) {
    if (review === this.review) this.review = undefined;
  }

  confirm(review: DeviceReview) {
    return this.run(async () => {
      if (this.review !== review) throw new Error('Review the action again before confirming.');
      this.review = undefined;
      if (review.kind === 'revoke') {
        await this.accounts.revokePeer(this.session, review.peerId);
        return;
      }
      if (review.kind === 'disconnect') {
        if (!this.actions.stopServiceJobs) throw new Error('Service disconnect is unavailable.');
        await this.actions.stopServiceJobs(this.session, review.service);
        this.check();
        await this.accounts.disconnect(this.session, review.service);
        return;
      }
      const port = this.removal(review.kind);
      const current = await port.preview(this.session);
      this.check();
      if (current.revision !== review.scope.revision || current.destination !== review.scope.destination ||
          current.pending !== review.scope.pending || current.records.length !== review.scope.records.length ||
          current.records.some((row,i) => row.category !== review.scope.records[i].category ||
            row.count !== review.scope.records[i].count)) throw new Error('Data scope changed. Review again.');
      const receipt = await port.checkpoint(this.session, review.scope);
      this.check();
      if (!receipt.trim()) throw new Error('A recovery copy is required before removal.');
      await port.apply(this.session, review.scope, receipt);
    });
  }
}
