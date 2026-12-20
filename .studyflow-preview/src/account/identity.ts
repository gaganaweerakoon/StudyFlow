import { ownerKey, Sessions, type Identity, type Owner, type Session, type Service, type Teardown } from './session';

// Trusted adapters live behind the native boundary. A renderer-supplied profile
// or a Calendar token must never be accepted as an unlock record.
export interface TrustStore {
  read(key: string): Promise<Identity | null>;
  remember(key: string, identity: Identity): Promise<void>;
  forget(key: string): Promise<void>;
  disconnect(key: string, service: Service): Promise<void>;
}
export type Verification = { project: string; uid: string; googleSub: string };
export type Device = {id: string; name: string; revoked: boolean};
export interface AccountPort {
  verify(signal: AbortSignal): Promise<Verification>;
  enroll(verified: Verification, signal: AbortSignal): Promise<Identity>;
  status(s: Session): Promise<{peers: Device[]; deviceName: string; mode: 'local'|'paired'|'online'; pending: number}>;
  revoke(s: Session, id: string): Promise<void>;
}
export class Accounts {
  readonly sessions = new Sessions();
  private busy = false;
  private active?: Session;
  private attempt?: AbortController;
  constructor(private project: string, private vault: TrustStore, private remote: AccountPort) {}
  cancel() { this.attempt?.abort(); }
  private async start(resolve: (signal: AbortSignal) => Promise<Identity>, online = true) {
    if (this.busy || this.active) throw Error('Account busy');
    this.busy = true;
    const attempt = this.attempt = new AbortController();
    try {
      const identity = await resolve(attempt.signal);
      attempt.signal.throwIfAborted();
      if (identity.project !== this.project) throw Error('Wrong project');
      return this.active = this.sessions.open(identity, online, true);
    } finally {
      this.busy = false;
      this.attempt = undefined;
    }
  }
  login() {
    return this.start(async signal => {
      const proof = await this.remote.verify(signal);
      signal.throwIfAborted();
      if (proof.project !== this.project || !proof.uid.trim() || !proof.googleSub.trim()) throw Error('Unverified account');
      const record = await this.remote.enroll(proof, signal);
      signal.throwIfAborted();
      if (record.project !== proof.project || record.uid !== proof.uid || record.googleSub !== proof.googleSub ||
          !record.device.trim()) throw Error('Enrollment mismatch');
      const key = ownerKey(record);
      await this.vault.remember(key, record);
      if (signal.aborted) await this.vault.forget(key);
      return record;
    });
  }
  reopen(owner: Owner) {
    return this.start(async () => {
      const key = ownerKey(owner);
      const record = await this.vault.read(key);
      if (!record || ownerKey(record) !== key) throw Error('Online sign-in required');
      return record;
    }, false);
  }
  async status(s: Session) {
    this.sessions.check(s);
    const status = await this.remote.status(s);
    this.sessions.check(s);
    return status;
  }
  async revokePeer(s: Session, id: string) {
    const { peers } = await this.status(s);
    this.sessions.check(s);
    if (s.device === id || !peers.some(p => p.id === id && !p.revoked)) throw Error('Unknown peer');
    await this.remote.revoke(s,id);
    this.sessions.check(s);
  }
  async disconnect(s: Session, service: Service) {
    this.sessions.check(s);
    this.sessions.disconnect(s, service);
    await this.vault.disconnect(ownerKey(s),service);
    this.sessions.check(s);
  }
  async signOut(s: Session, hooks: Teardown) {
    this.sessions.check(s);
    await this.sessions.leave(s, {
      ...hooks,
      stopJobs: async () => {
        await Promise.all([this.vault.forget(ownerKey(s)), hooks.stopJobs()]);
      },
      clearViews: () => hooks.clearViews(), flush: () => hooks.flush(), close: () => hooks.close(),
    });
    this.active = undefined;
  }
}
