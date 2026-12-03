import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GoogleWorkspaceServerConfig } from './googleWorkspaceConfig.ts';
import { decryptJsonPayload, encryptJsonPayload, sha256Hex } from './googleWorkspaceCrypto.ts';

export interface PendingOAuthStateRecord {
  stateHash: string;
  studyflowUid: string;
  workspaceId: string;
  pkceVerifier: string;
  nonce: string;
  redirectUri: string;
  appOrigin: string;
  expiresAtMs: number;
}

export interface StoredOAuthSession {
  sessionId: string;
  studyflowUid: string;
  workspaceId: string;
  googleSub: string;
  grantedScopes: string[];
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAtMs: number;
  sessionVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface InstallOAuthSessionInput {
  sessionId: string;
  studyflowUid: string;
  workspaceId: string;
  googleSub: string;
  grantedScopes: string[];
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAtMs: number;
  createdAt?: string;
  updatedAt: string;
}

export type CompareAndSetRefreshedSessionResult =
  | { ok: true; session: StoredOAuthSession }
  | { ok: false; reason: 'deleted' | 'superseded' | 'version_mismatch'; replacementSession?: StoredOAuthSession };

export type DeleteSessionForCallerResult =
  | { status: 'not_found' }
  | { status: 'wrong_account' }
  | { status: 'deleted'; session: StoredOAuthSession };

export interface StoredCalendarEventOwnership {
  sourceId: string;
  payloadHash: string;
  syncedAt: string;
}

export interface StoredDedicatedCalendarBinding {
  calendarId: string;
  summary: string;
  timeZone: string;
  ownedEventIds: Record<string, StoredCalendarEventOwnership>;
  lastSyncedAt: string | null;
  updatedAt: string;
}

export interface StoredPendingCalendarCreation {
  operationId: string;
  summary: string;
  timeZone: string;
  recreatedFromDeleted: boolean;
  priorCalendarId: string | null;
  state: 'creating' | 'indeterminate';
  startedAt: string;
  updatedAt: string;
  reason?: string;
}

export interface StoredDriveBackupReservation {
  idempotencyKey: string;
  googleSub: string;
  driveFileId: string;
  backupId: string;
  fileName: string;
  byteLength: number;
  rawSha256: string;
  payloadSha256: string;
  envelopeSha256: string;
  accountSubHash: string;
  state: 'reserved_id' | 'uploading' | 'verified' | 'indeterminate';
  createdAt: string;
  updatedAt: string;
  reason?: string;
}

export interface StoredWorkspaceOwnership {
  studyflowUid: string;
  workspaceId: string;
  calendarsBySub: Record<string, StoredDedicatedCalendarBinding>;
  pendingCalendarBySub?: Record<string, StoredPendingCalendarCreation>;
  driveBackupReservationsByKey?: Record<string, StoredDriveBackupReservation>;
}

interface EncryptedVaultDocument {
  version: 1;
  pendingStates: Record<string, PendingOAuthStateRecord>;
  sessions: Record<string, StoredOAuthSession>;
  workspaces: Record<string, StoredWorkspaceOwnership>;
}

// Same-process lock registry keyed by resolved vault file path so distinct store
// instances targeting the same file serialize read-modify-write cycles.
// Single-process only: multi-process or multi-replica scaling is unsupported.
const vaultLocksByPath = new Map<string, Promise<void>>();

function createEmptyVault(): EncryptedVaultDocument {
  return {
    version: 1,
    pendingStates: {},
    sessions: {},
    workspaces: {},
  };
}

function cloneSession(session: StoredOAuthSession): StoredOAuthSession {
  return {
    ...session,
    sessionVersion: typeof session.sessionVersion === 'number' && session.sessionVersion >= 1 ? session.sessionVersion : 1,
    grantedScopes: [...session.grantedScopes],
  };
}

function cloneCalendarBinding(binding: StoredDedicatedCalendarBinding): StoredDedicatedCalendarBinding {
  return {
    ...binding,
    ownedEventIds: { ...binding.ownedEventIds },
  };
}

function clonePendingCalendarCreation(pending: StoredPendingCalendarCreation): StoredPendingCalendarCreation {
  return { ...pending };
}

function cloneDriveReservation(reservation: StoredDriveBackupReservation): StoredDriveBackupReservation {
  return { ...reservation };
}

export function makeWorkspaceKey(studyflowUid: string, workspaceId: string): string {
  return sha256Hex(`${studyflowUid}::${workspaceId}`);
}

export function makeDriveReservationKey(googleSub: string, idempotencyKey: string): string {
  return sha256Hex(`${googleSub}::${idempotencyKey}`);
}

export class EncryptedGoogleWorkspaceStore {
  private readonly vaultFilePath: string;
  private readonly sessionSecret: string;
  private readonly nowMs: () => number;

  constructor(config: Pick<GoogleWorkspaceServerConfig, 'stateDir' | 'sessionSecret'>, nowMs = () => Date.now()) {
    this.vaultFilePath = path.join(config.stateDir, 'google-workspace-vault.v1.enc.json');
    this.sessionSecret = config.sessionSecret;
    this.nowMs = nowMs;
  }

  private withLock<T>(task: () => Promise<T>): Promise<T> {
    const resolvedPath = path.resolve(this.vaultFilePath);
    const prev = vaultLocksByPath.get(resolvedPath) ?? Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    vaultLocksByPath.set(resolvedPath, tail);
    tail.finally(() => {
      if (vaultLocksByPath.get(resolvedPath) === tail) {
        vaultLocksByPath.delete(resolvedPath);
      }
    });
    return run;
  }

  private readVaultSync(): EncryptedVaultDocument {
    if (!fs.existsSync(this.vaultFilePath)) {
      return createEmptyVault();
    }
    const raw = fs.readFileSync(this.vaultFilePath, 'utf8');
    if (!raw.trim()) {
      return createEmptyVault();
    }
    const parsed = decryptJsonPayload<EncryptedVaultDocument>(this.sessionSecret, raw);
    if (!parsed || parsed.version !== 1) {
      throw new Error('Corrupt Google Workspace vault version.');
    }
    const normalizedSessions: Record<string, StoredOAuthSession> = {};
    for (const [id, sess] of Object.entries(parsed.sessions ?? {})) {
      if (sess) {
        normalizedSessions[id] = cloneSession(sess);
      }
    }
    const normalizedWorkspaces: Record<string, StoredWorkspaceOwnership> = {};
    for (const [key, ws] of Object.entries(parsed.workspaces ?? {})) {
      if (!ws) continue;
      normalizedWorkspaces[key] = {
        studyflowUid: ws.studyflowUid,
        workspaceId: ws.workspaceId,
        calendarsBySub: ws.calendarsBySub ?? {},
        ...(ws.pendingCalendarBySub ? { pendingCalendarBySub: ws.pendingCalendarBySub } : {}),
        ...(ws.driveBackupReservationsByKey
          ? { driveBackupReservationsByKey: ws.driveBackupReservationsByKey }
          : {}),
      };
    }
    return {
      version: 1,
      pendingStates: parsed.pendingStates ?? {},
      sessions: normalizedSessions,
      workspaces: normalizedWorkspaces,
    };
  }

  private writeVaultSync(doc: EncryptedVaultDocument): void {
    const dir = path.dirname(this.vaultFilePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.vaultFilePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    const serialized = encryptJsonPayload(this.sessionSecret, doc);
    try {
      const fd = fs.openSync(tmpPath, 'wx', 0o600);
      try {
        const buf = Buffer.from(serialized, 'utf8');
        let offset = 0;
        while (offset < buf.length) {
          offset += fs.writeSync(fd, buf, offset, buf.length - offset);
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, this.vaultFilePath);
      try {
        const dirFd = fs.openSync(dir, 'r');
        try {
          fs.fsyncSync(dirFd);
        } finally {
          fs.closeSync(dirFd);
        }
      } catch {
        // Directory fsync may be unsupported on some virtual/overlay filesystems.
      }
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore temp cleanup failure.
      }
      throw err;
    }
  }

  private pruneExpiredStates(doc: EncryptedVaultDocument): void {
    const now = this.nowMs();
    for (const [key, state] of Object.entries(doc.pendingStates)) {
      if (!state || state.expiresAtMs <= now) {
        delete doc.pendingStates[key];
      }
    }
  }

  async savePendingState(record: PendingOAuthStateRecord): Promise<void> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      this.pruneExpiredStates(vault);
      vault.pendingStates[record.stateHash] = record;
      this.writeVaultSync(vault);
    });
  }

  async consumePendingState(rawState: string): Promise<PendingOAuthStateRecord | null> {
    const stateHash = sha256Hex(rawState);
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      this.pruneExpiredStates(vault);
      const found = vault.pendingStates[stateHash] ?? null;
      if (stateHash in vault.pendingStates) {
        delete vault.pendingStates[stateHash];
      }
      this.writeVaultSync(vault);
      if (!found || found.expiresAtMs <= this.nowMs()) {
        return null;
      }
      return found;
    });
  }

  async installSession(
    input: InstallOAuthSessionInput,
  ): Promise<{ installed: StoredOAuthSession; replacedSessions: StoredOAuthSession[] }> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const replacedSessions: StoredOAuthSession[] = [];
      let priorSameAccount: StoredOAuthSession | null = null;

      for (const [id, existing] of Object.entries(vault.sessions)) {
        if (existing.studyflowUid === input.studyflowUid && existing.workspaceId === input.workspaceId) {
          const cloned = cloneSession(existing);
          if (id !== input.sessionId) {
            replacedSessions.push(cloned);
            delete vault.sessions[id];
          }
          if (cloned.googleSub === input.googleSub) {
            priorSameAccount = cloned;
          }
        }
      }

      const installed: StoredOAuthSession = {
        sessionId: input.sessionId,
        studyflowUid: input.studyflowUid,
        workspaceId: input.workspaceId,
        googleSub: input.googleSub,
        grantedScopes: [...input.grantedScopes],
        accessToken: input.accessToken,
        refreshToken: input.refreshToken ?? priorSameAccount?.refreshToken ?? null,
        tokenExpiresAtMs: input.tokenExpiresAtMs,
        sessionVersion: 1,
        createdAt: priorSameAccount?.createdAt ?? input.createdAt ?? input.updatedAt,
        updatedAt: input.updatedAt,
      };
      vault.sessions[installed.sessionId] = installed;
      this.writeVaultSync(vault);
      return {
        installed: cloneSession(installed),
        replacedSessions,
      };
    });
  }

  async compareAndSetRefreshedSession(input: {
    expectedSessionId: string;
    expectedStudyflowUid: string;
    expectedWorkspaceId: string;
    expectedGoogleSub: string;
    expectedSessionVersion: number;
    expectedPreviousRefreshToken: string | null;
    updated: {
      accessToken: string;
      refreshToken: string | null;
      grantedScopes: string[];
      tokenExpiresAtMs: number;
      updatedAt: string;
    };
  }): Promise<CompareAndSetRefreshedSessionResult> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const otherSameWorkspace = Object.values(vault.sessions).find(
        (existing) =>
          existing.sessionId !== input.expectedSessionId &&
          existing.studyflowUid === input.expectedStudyflowUid &&
          existing.workspaceId === input.expectedWorkspaceId,
      );
      const current = vault.sessions[input.expectedSessionId];

      if (!current) {
        if (otherSameWorkspace) {
          return {
            ok: false,
            reason: 'superseded',
            replacementSession: cloneSession(otherSameWorkspace),
          };
        }
        return { ok: false, reason: 'deleted' };
      }

      if (
        otherSameWorkspace ||
        current.studyflowUid !== input.expectedStudyflowUid ||
        current.workspaceId !== input.expectedWorkspaceId ||
        current.googleSub !== input.expectedGoogleSub
      ) {
        return {
          ok: false,
          reason: 'superseded',
          replacementSession: cloneSession(otherSameWorkspace ?? current),
        };
      }

      const currentVersion =
        typeof current.sessionVersion === 'number' && current.sessionVersion >= 1 ? current.sessionVersion : 1;
      if (
        currentVersion !== input.expectedSessionVersion ||
        current.refreshToken !== input.expectedPreviousRefreshToken
      ) {
        return {
          ok: false,
          reason: 'version_mismatch',
          replacementSession: cloneSession(current),
        };
      }

      const next: StoredOAuthSession = {
        ...current,
        accessToken: input.updated.accessToken,
        refreshToken: input.updated.refreshToken,
        grantedScopes: [...input.updated.grantedScopes],
        tokenExpiresAtMs: input.updated.tokenExpiresAtMs,
        sessionVersion: currentVersion + 1,
        updatedAt: input.updated.updatedAt,
      };
      vault.sessions[next.sessionId] = next;
      this.writeVaultSync(vault);
      return { ok: true, session: cloneSession(next) };
    });
  }

  async getSession(sessionId: string): Promise<StoredOAuthSession | null> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const found = vault.sessions[sessionId];
      return found ? cloneSession(found) : null;
    });
  }

  async findSessionForWorkspace(
    studyflowUid: string,
    workspaceId: string,
    googleSub: string,
  ): Promise<StoredOAuthSession | null> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      for (const existing of Object.values(vault.sessions)) {
        if (
          existing.studyflowUid === studyflowUid &&
          existing.workspaceId === workspaceId &&
          existing.googleSub === googleSub
        ) {
          return cloneSession(existing);
        }
      }
      return null;
    });
  }

  async deleteSession(sessionId: string, expectedVersion?: number): Promise<StoredOAuthSession | null> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const existing = vault.sessions[sessionId] ?? null;
      if (!existing) {
        return null;
      }
      const existingVersion =
        typeof existing.sessionVersion === 'number' && existing.sessionVersion >= 1 ? existing.sessionVersion : 1;
      if (expectedVersion !== undefined && existingVersion !== expectedVersion) {
        return null;
      }
      delete vault.sessions[sessionId];
      this.writeVaultSync(vault);
      return cloneSession(existing);
    });
  }

  async deleteSessionForCaller(
    sessionId: string,
    studyflowUid: string,
    workspaceId: string,
  ): Promise<DeleteSessionForCallerResult> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const existing = vault.sessions[sessionId];
      if (!existing) {
        return { status: 'not_found' };
      }
      if (existing.studyflowUid !== studyflowUid || existing.workspaceId !== workspaceId) {
        return { status: 'wrong_account' };
      }
      delete vault.sessions[sessionId];
      this.writeVaultSync(vault);
      return { status: 'deleted', session: cloneSession(existing) };
    });
  }

  async getCalendarBinding(
    studyflowUid: string,
    workspaceId: string,
    googleSub: string,
  ): Promise<StoredDedicatedCalendarBinding | null> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const ws = vault.workspaces[makeWorkspaceKey(studyflowUid, workspaceId)];
      const binding = ws?.calendarsBySub?.[googleSub];
      if (!binding) return null;
      return cloneCalendarBinding(binding);
    });
  }

  async getCalendarEnsureState(
    studyflowUid: string,
    workspaceId: string,
    googleSub: string,
  ): Promise<{
    binding: StoredDedicatedCalendarBinding | null;
    pending: StoredPendingCalendarCreation | null;
  }> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const ws = vault.workspaces[makeWorkspaceKey(studyflowUid, workspaceId)];
      const binding = ws?.calendarsBySub?.[googleSub];
      const pending = ws?.pendingCalendarBySub?.[googleSub];
      return {
        binding: binding ? cloneCalendarBinding(binding) : null,
        pending: pending ? clonePendingCalendarCreation(pending) : null,
      };
    });
  }

  async reserveCalendarCreation(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    operationId: string;
    summary: string;
    timeZone: string;
    recreatedFromDeleted: boolean;
    priorCalendarId: string | null;
  }): Promise<
    | { ok: true; pending: StoredPendingCalendarCreation }
    | {
        ok: false;
        reason: 'pending_exists' | 'already_bound' | 'binding_changed';
        existingBinding: StoredDedicatedCalendarBinding | null;
        pending: StoredPendingCalendarCreation | null;
      }
  > {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws: StoredWorkspaceOwnership = vault.workspaces[key] ?? {
        studyflowUid: input.studyflowUid,
        workspaceId: input.workspaceId,
        calendarsBySub: {},
      };
      const existingPending = ws.pendingCalendarBySub?.[input.googleSub] ?? null;
      if (existingPending) {
        return {
          ok: false,
          reason: 'pending_exists',
          existingBinding: null,
          pending: clonePendingCalendarCreation(existingPending),
        };
      }
      const existingBinding = ws.calendarsBySub?.[input.googleSub] ?? null;
      if (!input.recreatedFromDeleted && existingBinding) {
        return {
          ok: false,
          reason: 'already_bound',
          existingBinding: cloneCalendarBinding(existingBinding),
          pending: null,
        };
      }
      if (input.recreatedFromDeleted && existingBinding && existingBinding.calendarId !== input.priorCalendarId) {
        return {
          ok: false,
          reason: 'binding_changed',
          existingBinding: cloneCalendarBinding(existingBinding),
          pending: null,
        };
      }
      const nowIso = new Date(this.nowMs()).toISOString();
      const pending: StoredPendingCalendarCreation = {
        operationId: input.operationId,
        summary: input.summary,
        timeZone: input.timeZone,
        recreatedFromDeleted: input.recreatedFromDeleted,
        priorCalendarId: input.priorCalendarId,
        state: 'creating',
        startedAt: nowIso,
        updatedAt: nowIso,
      };
      ws.pendingCalendarBySub = ws.pendingCalendarBySub ?? {};
      ws.pendingCalendarBySub[input.googleSub] = pending;
      vault.workspaces[key] = ws;
      this.writeVaultSync(vault);
      return { ok: true, pending: clonePendingCalendarCreation(pending) };
    });
  }

  async commitCalendarCreation(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    operationId: string;
    calendarId: string;
    summary: string;
    timeZone: string;
    resetEvents: boolean;
  }): Promise<StoredDedicatedCalendarBinding> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws = vault.workspaces[key];
      const pending = ws?.pendingCalendarBySub?.[input.googleSub];
      if (!ws || !pending || pending.operationId !== input.operationId) {
        throw new Error('Cannot commit calendar creation without a matching durable pending record.');
      }
      delete ws.pendingCalendarBySub![input.googleSub];
      if (ws.pendingCalendarBySub && Object.keys(ws.pendingCalendarBySub).length === 0) {
        delete ws.pendingCalendarBySub;
      }
      const existing = ws.calendarsBySub[input.googleSub];
      const next: StoredDedicatedCalendarBinding = {
        calendarId: input.calendarId,
        summary: input.summary,
        timeZone: input.timeZone,
        ownedEventIds: input.resetEvents || existing?.calendarId !== input.calendarId
          ? {}
          : { ...(existing?.ownedEventIds ?? {}) },
        lastSyncedAt: input.resetEvents || existing?.calendarId !== input.calendarId
          ? null
          : existing?.lastSyncedAt ?? null,
        updatedAt: new Date(this.nowMs()).toISOString(),
      };
      ws.calendarsBySub[input.googleSub] = next;
      vault.workspaces[key] = ws;
      this.writeVaultSync(vault);
      return cloneCalendarBinding(next);
    });
  }

  async markCalendarCreationIndeterminate(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    operationId: string;
    reason: string;
  }): Promise<void> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws = vault.workspaces[key];
      const pending = ws?.pendingCalendarBySub?.[input.googleSub];
      if (!ws || !pending || pending.operationId !== input.operationId) {
        return;
      }
      pending.state = 'indeterminate';
      pending.updatedAt = new Date(this.nowMs()).toISOString();
      pending.reason = input.reason;
      this.writeVaultSync(vault);
    });
  }

  async abortCalendarCreationPreRequest(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    operationId: string;
  }): Promise<void> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws = vault.workspaces[key];
      const pending = ws?.pendingCalendarBySub?.[input.googleSub];
      if (!ws || !pending || pending.operationId !== input.operationId || pending.state !== 'creating') {
        return;
      }
      delete ws.pendingCalendarBySub![input.googleSub];
      if (ws.pendingCalendarBySub && Object.keys(ws.pendingCalendarBySub).length === 0) {
        delete ws.pendingCalendarBySub;
      }
      this.writeVaultSync(vault);
    });
  }

  async setCalendarBinding(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    calendarId: string;
    summary: string;
    timeZone: string;
    resetEvents?: boolean;
  }): Promise<StoredDedicatedCalendarBinding> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws: StoredWorkspaceOwnership = vault.workspaces[key] ?? {
        studyflowUid: input.studyflowUid,
        workspaceId: input.workspaceId,
        calendarsBySub: {},
      };
      const existing = ws.calendarsBySub[input.googleSub];
      const next: StoredDedicatedCalendarBinding = {
        calendarId: input.calendarId,
        summary: input.summary,
        timeZone: input.timeZone,
        ownedEventIds: input.resetEvents || existing?.calendarId !== input.calendarId
          ? {}
          : { ...(existing?.ownedEventIds ?? {}) },
        lastSyncedAt: input.resetEvents || existing?.calendarId !== input.calendarId
          ? null
          : existing?.lastSyncedAt ?? null,
        updatedAt: new Date(this.nowMs()).toISOString(),
      };
      ws.calendarsBySub[input.googleSub] = next;
      vault.workspaces[key] = ws;
      this.writeVaultSync(vault);
      return cloneCalendarBinding(next);
    });
  }

  async recordEventOwnership(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    calendarId: string;
    eventId: string;
    sourceId: string;
    payloadHash: string;
  }): Promise<number> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws = vault.workspaces[key];
      const binding = ws?.calendarsBySub?.[input.googleSub];
      if (!binding || binding.calendarId !== input.calendarId) {
        throw new Error('Cannot record event ownership for an unbound calendar.');
      }
      const nowIso = new Date(this.nowMs()).toISOString();
      binding.ownedEventIds[input.eventId] = {
        sourceId: input.sourceId,
        payloadHash: input.payloadHash,
        syncedAt: nowIso,
      };
      binding.lastSyncedAt = nowIso;
      binding.updatedAt = nowIso;
      this.writeVaultSync(vault);
      return Object.keys(binding.ownedEventIds).length;
    });
  }

  async removeEventOwnership(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<{ removed: boolean; ownedEventCount: number }> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const key = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws = vault.workspaces[key];
      const binding = ws?.calendarsBySub?.[input.googleSub];
      if (!binding || binding.calendarId !== input.calendarId) {
        return { removed: false, ownedEventCount: 0 };
      }
      if (!(input.eventId in binding.ownedEventIds)) {
        return { removed: false, ownedEventCount: Object.keys(binding.ownedEventIds).length };
      }
      delete binding.ownedEventIds[input.eventId];
      binding.updatedAt = new Date(this.nowMs()).toISOString();
      this.writeVaultSync(vault);
      return { removed: true, ownedEventCount: Object.keys(binding.ownedEventIds).length };
    });
  }

  async getDriveBackupReservation(
    studyflowUid: string,
    workspaceId: string,
    googleSub: string,
    idempotencyKey: string,
  ): Promise<StoredDriveBackupReservation | null> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const ws = vault.workspaces[makeWorkspaceKey(studyflowUid, workspaceId)];
      const res = ws?.driveBackupReservationsByKey?.[makeDriveReservationKey(googleSub, idempotencyKey)];
      return res ? cloneDriveReservation(res) : null;
    });
  }

  async reserveDriveBackupId(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    idempotencyKey: string;
    driveFileId: string;
    backupId: string;
    fileName: string;
    byteLength: number;
    rawSha256: string;
    payloadSha256: string;
    envelopeSha256: string;
    accountSubHash: string;
  }): Promise<
    | { ok: true; reservation: StoredDriveBackupReservation }
    | {
        ok: false;
        reason: 'already_reserved' | 'payload_mismatch';
        existing: StoredDriveBackupReservation;
      }
  > {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const wsKey = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws: StoredWorkspaceOwnership = vault.workspaces[wsKey] ?? {
        studyflowUid: input.studyflowUid,
        workspaceId: input.workspaceId,
        calendarsBySub: {},
      };
      ws.driveBackupReservationsByKey = ws.driveBackupReservationsByKey ?? {};
      const resKey = makeDriveReservationKey(input.googleSub, input.idempotencyKey);
      const existing = ws.driveBackupReservationsByKey[resKey];
      if (existing) {
        const samePayload =
          existing.googleSub === input.googleSub &&
          existing.idempotencyKey === input.idempotencyKey &&
          existing.backupId === input.backupId &&
          existing.byteLength === input.byteLength &&
          existing.rawSha256 === input.rawSha256 &&
          existing.payloadSha256 === input.payloadSha256 &&
          existing.envelopeSha256 === input.envelopeSha256 &&
          existing.accountSubHash === input.accountSubHash;
        if (!samePayload) {
          return {
            ok: false,
            reason: 'payload_mismatch',
            existing: cloneDriveReservation(existing),
          };
        }
        return {
          ok: false,
          reason: 'already_reserved',
          existing: cloneDriveReservation(existing),
        };
      }

      const nowIso = new Date(this.nowMs()).toISOString();
      const created: StoredDriveBackupReservation = {
        idempotencyKey: input.idempotencyKey,
        googleSub: input.googleSub,
        driveFileId: input.driveFileId,
        backupId: input.backupId,
        fileName: input.fileName,
        byteLength: input.byteLength,
        rawSha256: input.rawSha256,
        payloadSha256: input.payloadSha256,
        envelopeSha256: input.envelopeSha256,
        accountSubHash: input.accountSubHash,
        state: 'reserved_id',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      ws.driveBackupReservationsByKey[resKey] = created;
      vault.workspaces[wsKey] = ws;
      this.writeVaultSync(vault);
      return { ok: true, reservation: cloneDriveReservation(created) };
    });
  }

  async updateDriveBackupReservationState(input: {
    studyflowUid: string;
    workspaceId: string;
    googleSub: string;
    idempotencyKey: string;
    expectedDriveFileId: string;
    state: 'uploading' | 'verified' | 'indeterminate';
    reason?: string;
  }): Promise<void> {
    return this.withLock(async () => {
      const vault = this.readVaultSync();
      const wsKey = makeWorkspaceKey(input.studyflowUid, input.workspaceId);
      const ws = vault.workspaces[wsKey];
      const resKey = makeDriveReservationKey(input.googleSub, input.idempotencyKey);
      const existing = ws?.driveBackupReservationsByKey?.[resKey];
      if (!existing || existing.driveFileId !== input.expectedDriveFileId) {
        return;
      }
      existing.state = input.state;
      existing.updatedAt = new Date(this.nowMs()).toISOString();
      if (input.reason !== undefined) {
        existing.reason = input.reason;
      } else if (input.state === 'verified') {
        delete existing.reason;
      }
      this.writeVaultSync(vault);
    });
  }
}
