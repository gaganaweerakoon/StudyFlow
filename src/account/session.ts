export type Owner = Readonly<{ project: string; uid: string; workspace: string }>;
export type Identity = Owner & Readonly<{ device: string; googleSub: string }>;
export type Session = Identity & Readonly<{ generation: number; signal: AbortSignal }>;
export type Service = 'calendar' | 'drive';
export type Grant = Owner & { service: Service; subject: string; expires: number; device?: string; generation?: number; signal?: AbortSignal };

export function ownerKey({project, uid, workspace}: Owner) {
  if (![project, uid, workspace].every(x => typeof x === 'string' && x.trim().length && x.length <= 512))
    throw new Error('Missing workspace identity');
  return JSON.stringify([project, uid, workspace]);
}

// Legacy compatibility interlock only. A match does not prove Firebase ownership.
// Never adopt another profile's queue while the shell still uses a single store.
export function guardLegacyLogin(subject: string, active: string | undefined | null, storage: Pick<Storage, 'getItem' | 'setItem'>) {
  const key = 'studyflow.legacy.google-sub';
  const previous = storage.getItem(key);
  if (!subject?.trim() || (previous !== null && previous !== subject) || (active && active !== subject))
    throw new Error('This local workspace is locked to another Google account. Sign in with its original account.');
  storage.setItem(key, subject);
}

export interface Teardown {
  stopJobs(): Promise<void>;
  clearViews(): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

// The native verifier or trusted local unlock is the only caller of open.
// Compare object identity too, so an old handle cannot revive after A → B → A.
export class Sessions {
  private current?: Session;
  private controller?: AbortController;
  private generation = 0;
  private locked = false;
  private online = false;
  private revoked = new Set<Service>();
  private latest = new Map<Service, Grant>();
  private consumed = new WeakSet<Grant>();
  private requireBinding = false;
  open(identity: Identity, online = true, requireBinding = false): Session {
    ownerKey(identity);
    if (this.locked || this.current || !identity.googleSub.trim() || !identity.device.trim())
      throw new Error('Workspace locked');
    this.online = online;
    this.requireBinding = requireBinding;
    this.revoked.clear();
    this.latest.clear();
    this.controller = new AbortController();
    return this.current = Object.freeze({...identity, generation: ++this.generation, signal: this.controller.signal});
  }
  check(session: Session) {
    if (!session || session !== this.current || session.signal.aborted) throw new Error('Session expired');
  }
  // Bind only direct, freshly verified native responses. Never rebind a cached grant.
  bind(session: Session, grant: Grant): Grant {
    this.check(session);
    if (this.consumed.has(grant) || grant.signal || grant.generation !== undefined || grant.device !== undefined)
      throw Error('Fresh native grant required');
    const bound = Object.freeze({...grant, device:session.device, generation:session.generation, signal:session.signal});
    this.validate(session,bound,grant.service);
    this.consumed.add(grant);
    this.revoked.delete(grant.service);
    this.latest.set(grant.service, bound);
    return bound;
  }
  disconnect(session: Session, service: Service) {
    this.check(session);
    this.revoked.add(service);
  }
  authorize(session: Session, grant: Grant, service: Service) {
    this.validate(session,grant,service);
    if (this.revoked.has(service) || ((this.requireBinding || this.latest.has(service)) && this.latest.get(service) !== grant)) throw Error('Service disconnected');
  }
  private validate(session: Session, grant: Grant, service: Service) {
    this.check(session);
    if (!this.online || grant.signal !== session.signal || grant.device !== session.device ||
      grant.generation !== session.generation || service !== grant.service || grant.subject !== session.googleSub || ownerKey(session) !== ownerKey(grant)
      || !Number.isFinite(grant.expires) || grant.expires <= Date.now()) throw new Error('Reauthorize service');
  }
  async leave(session: Session, hooks: Teardown) {
    this.check(session);
    this.locked = true;
    this.current = undefined;
    this.controller!.abort();
    const stopped = await Promise.allSettled([Promise.resolve().then(() => hooks.stopJobs()),
      Promise.resolve().then(() => hooks.clearViews())]);
    await hooks.flush();
    if (stopped.some(r => r.status === 'rejected')) throw new Error('Recovery required');
    await hooks.close();
    this.locked = false;
  }
}
