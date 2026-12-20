import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CloudOff,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useAssistant } from '../../assistant/AssistantContext';
import { useApp } from '../../context/AppContext';
import {
  applyNativeCalendarEnsured,
  deriveNativeCalendarStatus,
  disableNativeCalendarPublishOptIn,
  enableNativeCalendarPublishOptIn,
  getActiveNativeCalendarAccount,
  listPendingOpsInOrder,
  isOrdinaryPlannerBlock,
  recordNativeCalendarConnected,
  recordNativeCalendarDenied,
  recordNativeCalendarDisconnected,
  type NativeCalendarWorkspaceState,
} from './nativeOutbox';
import {
  flushNativeCalendarOutbox,
  getTauriNativeCalendarTransport,
  parseNativeCalendarError,
  type FlushNativeOutboxResult,
  type NativeCalendarTransport,
} from './nativeTransport';
import { resolveScheduleTimeZone } from './projector';

import { permitted, type Publisher } from './publisher';

export const PublisherContext = createContext<Publisher | undefined>(undefined);

interface SharedFlushDeps {
  publisher?: Publisher;
  transport: NativeCalendarTransport;
  prepareDispatch: NonNullable<Parameters<typeof flushNativeCalendarOutbox>[0]['prepareDispatch']>;
  readState: () => NativeCalendarWorkspaceState | undefined;
  commitState: (
    updater: (
      current: NativeCalendarWorkspaceState | undefined,
    ) => NativeCalendarWorkspaceState | undefined,
  ) => Promise<void>;
}

let inFlightNativeFlush: Promise<FlushNativeOutboxResult> | null = null;
let pendingFollowUpFlush = false;

/**
 * Serializes desktop outbox flushes across the headless host and Settings UI.
 * The transport asks for an exact durable receipt before each outgoing write.
 */
export async function runSharedNativeCalendarFlush(
  deps: SharedFlushDeps,
): Promise<FlushNativeOutboxResult> {
  if (inFlightNativeFlush) {
    pendingFollowUpFlush = true;
    return inFlightNativeFlush;
  }
  const task = (async () => {
    let lastResult: FlushNativeOutboxResult = {
      processed: 0,
      synced: 0,
      reconciled: 0,
      pausedConflicts: 0,
    };
    do {
      pendingFollowUpFlush = false;
      lastResult = await flushNativeCalendarOutbox({
        publisher: deps.publisher,
        transport: deps.transport,
        prepareDispatch: deps.prepareDispatch,
        readState: deps.readState,
        commitState: deps.commitState,
      });
      if (lastResult.stoppedReason) {
        pendingFollowUpFlush = false;
      }
    } while (pendingFollowUpFlush);
    return lastResult;
  })();
  inFlightNativeFlush = task;
  try {
    return await task;
  } finally {
    if (inFlightNativeFlush === task) {
      inFlightNativeFlush = null;
    }
  }
}

/**
 * Headless Tauri desktop coordinator that drains pending Planner-to-Calendar
 * operations asynchronously after durable local saves and when connectivity
 * returns. Never runs when disconnected, revoked, or before explicit opt-in,
 * and never imports data from Google Calendar.
 */
export function NativeCalendarSyncHost({
  transport = getTauriNativeCalendarTransport(),
}: {
  transport?: NativeCalendarTransport;
}) {
  const publisher = useContext(PublisherContext);
  const {
    nativeCalendarSync,
    readNativeCalendarSync,
    commitNativeCalendarSync,
    prepareNativeCalendarDispatch,
  } = useApp();

  const activeAccount = getActiveNativeCalendarAccount(nativeCalendarSync);
  const pendingSignature = useMemo(() => {
    if (
      !activeAccount ||
      !activeAccount.publishOptIn ||
      activeAccount.connectionStatus !== 'connected' ||
      activeAccount.calendarDeletedPaused
    ) {
      return '';
    }
    return listPendingOpsInOrder(activeAccount)
      .map((op) => `${op.sourceId}:${op.opRevision}`)
      .join(',');
  }, [activeAccount]);

  const triggerFlush = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    const current = readNativeCalendarSync();
    const account = getActiveNativeCalendarAccount(current);
    if (
      !account ||
      !account.publishOptIn ||
      account.connectionStatus !== 'connected' ||
      account.calendarDeletedPaused ||
      account.calendarCreatePending ||
      (account.retryAtMs ?? 0) > Date.now() ||
      Object.keys(account.pendingOps).length === 0
    ) {
      return;
    }
    void runSharedNativeCalendarFlush({
      publisher,
      transport,
      prepareDispatch: prepareNativeCalendarDispatch,
      readState: readNativeCalendarSync,
      commitState: commitNativeCalendarSync,
    }).catch(() => {
      // Errors are persisted into nativeCalendarSync.lastError by flushNativeCalendarOutbox.
    });
  }, [publisher, transport, prepareNativeCalendarDispatch, readNativeCalendarSync, commitNativeCalendarSync]);

  useEffect(() => {
    if (!pendingSignature) return;
    const delay = (activeAccount?.retryAtMs ?? 0) - Date.now();
    if (delay > 0) {
      const timeout = window.setTimeout(triggerFlush, delay);
      return () => window.clearTimeout(timeout);
    }
    triggerFlush();
  }, [pendingSignature, activeAccount?.retryAtMs, triggerFlush]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      triggerFlush();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [triggerFlush]);

  return null;
}

export function NativeCalendarSettingsCard({
  transport = getTauriNativeCalendarTransport(),
}: {
  transport?: NativeCalendarTransport;
}) {
  const publisher = useContext(PublisherContext);
  const {
    nativeCalendarSync,
    readNativeCalendarSync,
    commitNativeCalendarSync,
    prepareNativeCalendarDispatch,
    savedSessions,
    subjects,
    preferences,
    pushToast,
  } = useApp();
  const { settings: assistantSettings } = useAssistant();

  const timeZone = resolveScheduleTimeZone(assistantSettings.timezone);
  const activeAccount = getActiveNativeCalendarAccount(nativeCalendarSync);
  const activeAccountSub = activeAccount?.accountSub ?? null;

  const [credentialConnected, setCredentialConnected] = useState<boolean | null>(null);
  const [credentialStoreAvailable, setCredentialStoreAvailable] = useState(true);
  const [offline, setOffline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false,
  );
  const [authBusy, setAuthBusy] = useState(false);
  const [browserAttemptId, setBrowserAttemptId] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const activeBrowserAttempt = useRef<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [recoveryCalendarId, setRecoveryCalendarId] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setOffline(false);
    const handleOffline = () => setOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const refreshCredentialStatus = useCallback(async (accountSub: string | null) => {
    if (!accountSub) {
      setCredentialConnected(null);
      return;
    }
    try {
      const status = await transport.getCredentialStatus(accountSub);
      if (!mountedRef.current) return;
      setCredentialStoreAvailable(status.available);
      setCredentialConnected(status.connected);
    } catch {
      if (!mountedRef.current) return;
      setCredentialConnected(null);
    }
  }, [transport]);

  useEffect(() => {
    void refreshCredentialStatus(activeAccountSub);
  }, [activeAccountSub, activeAccount?.connectionStatus, refreshCredentialStatus]);

  const status = useMemo(
    () =>
      deriveNativeCalendarStatus({
        state: nativeCalendarSync,
        credentialConnected,
        offline,
      }),
    [nativeCalendarSync, credentialConnected, offline],
  );

  const isConnected =
    activeAccount?.connectionStatus === 'connected' && credentialConnected !== false;
  const authorized = permitted(publisher, nativeCalendarSync);
  const eligible = savedSessions.filter(isOrdinaryPlannerBlock).length;
  const isPublishing = Boolean(isConnected && activeAccount?.publishOptIn);
  const pausedConflicts = useMemo(
    () => (activeAccount ? Object.values(activeAccount.pausedConflicts) : []),
    [activeAccount],
  );
  const sessionById = useMemo(() => {
    const map = new Map<string, { title: string; date: string }>();
    for (const s of savedSessions) {
      map.set(s.id, { title: s.title, date: s.date });
    }
    return map;
  }, [savedSessions]);

  const handleConnect = async () => {
    if (authBusy || syncBusy || activeBrowserAttempt.current) return;
    setAuthBusy(true);
    setActionError(null);
    try {
      const attemptId = globalThis.crypto.randomUUID();
      activeBrowserAttempt.current = attemptId;
      setBrowserAttemptId(attemptId);
      const result = await transport.connect({
        attemptId,
        expectedAccountSub: activeAccount?.accountSub ?? null,
        loginHint: preferences.googleAccount?.email ?? null,
      });
      // Connecting records calendar-only consent without enabling publishing or writing any calendar data.
      await commitNativeCalendarSync((current) =>
        recordNativeCalendarConnected(current, {
          accountSub: result.accountSub,
          timeZone,
        }),
      );
      if (!mountedRef.current) return;
      setCredentialConnected(true);
      setCredentialStoreAvailable(true);
      pushToast('Google Calendar connected. Publishing stays off until you opt in.', 'success');
    } catch (error) {
      const parsed = parseNativeCalendarError(error);
      if (parsed.code === 'denied') {
        await commitNativeCalendarSync((current) =>
          recordNativeCalendarDenied(current, {
            accountSub: activeAccount?.accountSub ?? null,
            message: parsed.message,
          }),
        );
      } else if (mountedRef.current) {
        setActionError(parsed.message);
      }
    } finally {
      activeBrowserAttempt.current = null;
      if (mountedRef.current) {
        setAuthBusy(false);
        setBrowserAttemptId(null);
        setCancelBusy(false);
      }
    }
  };

  const handleCancelConnect = async () => {
    if (!browserAttemptId || cancelBusy || !transport.cancelConnect) return;
    const attemptId = browserAttemptId;
    setCancelBusy(true);
    try {
      const cancelled = await transport.cancelConnect(attemptId);
      if (!cancelled && mountedRef.current && activeBrowserAttempt.current === attemptId) {
        // The callback may already be exchanging its code. Keep that attempt
        // active instead of showing a cancelled state or resending credentials.
        setCancelBusy(false);
      }
    } catch (error) {
      if (mountedRef.current && activeBrowserAttempt.current === attemptId) {
        setActionError(parseNativeCalendarError(error).message);
        setCancelBusy(false);
      }
    }
  };

  const handleDisconnect = async () => {
    if (!activeAccountSub || authBusy || syncBusy) return;
    setAuthBusy(true);
    setActionError(null);
    try {
      // Stop the host synchronously before the native disconnect fence drains
      // an already-started request. Persist the local pause even if offline.
      const localDisconnect = commitNativeCalendarSync((current) =>
        recordNativeCalendarDisconnected(current, activeAccountSub),
      );
      const nativeDisconnect = transport.disconnect(activeAccountSub);
      await Promise.all([localDisconnect, nativeDisconnect]);
      if (!mountedRef.current) return;
      setCredentialConnected(false);
      pushToast('Google Calendar disconnected. Local Planner blocks and remote events were kept.', 'info');
    } catch (error) {
      const parsed = parseNativeCalendarError(error);
      if (mountedRef.current) setActionError(parsed.message);
    } finally {
      if (mountedRef.current) setAuthBusy(false);
    }
  };

  const handleTogglePublishOptIn = async () => {
    if (!activeAccountSub || !isConnected || authBusy || syncBusy) return;
    setActionError(null);
    if (activeAccount?.publishOptIn) {
      await commitNativeCalendarSync((current) =>
        disableNativeCalendarPublishOptIn(current, activeAccountSub),
      );
      pushToast('Paused publishing new Planner changes to Google Calendar.', 'info');
      return;
    }

    setSyncBusy(true);
    try {
      await commitNativeCalendarSync((current) =>
        enableNativeCalendarPublishOptIn(current, {
          publisher,
          accountSub: activeAccountSub,
          sessions: savedSessions,
          subjects,
          timeZone,
        }),
      );
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        await runSharedNativeCalendarFlush({
      publisher,
          transport,
          prepareDispatch: prepareNativeCalendarDispatch,
          readState: readNativeCalendarSync,
          commitState: commitNativeCalendarSync,
        });
      }
      await refreshCredentialStatus(activeAccountSub);
    } catch (error) {
      const parsed = parseNativeCalendarError(error);
      if (mountedRef.current) setActionError(parsed.message);
    } finally {
      if (mountedRef.current) setSyncBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (!activeAccountSub || !isPublishing || authBusy || syncBusy) return;
    setSyncBusy(true);
    setActionError(null);
    try {
      const result = await runSharedNativeCalendarFlush({
      publisher,
        transport,
        prepareDispatch: prepareNativeCalendarDispatch,
        readState: readNativeCalendarSync,
        commitState: commitNativeCalendarSync,
      });
      await refreshCredentialStatus(activeAccountSub);
      if (!mountedRef.current) return;
      if (result.synced > 0 && result.pausedConflicts === 0) {
        pushToast(
          `Synced ${result.synced} Planner ${result.synced === 1 ? 'block' : 'blocks'} to your dedicated StudyFlow calendar.`,
          'success',
        );
      }
    } catch (error) {
      const parsed = parseNativeCalendarError(error);
      if (mountedRef.current) setActionError(parsed.message);
    } finally {
      if (mountedRef.current) setSyncBusy(false);
    }
  };

  const recoverExistingCalendar = async () => {
    const before = readNativeCalendarSync();
    const account = getActiveNativeCalendarAccount(before);
    const existingId = recoveryCalendarId.trim();
    if (!before || !account?.calendarCreatePending || account.calendarId ||
        !isConnected || !existingId || authBusy || syncBusy) return;
    if (inFlightNativeFlush) {
      setActionError('Wait for the current sync to finish before linking the existing calendar.');
      return;
    }
    const { workspaceId } = before;
    const { accountSub } = account;
    setSyncBusy(true);
    setActionError(null);
    try {
      // Supplying an ID uses the native provider's read-only GET, never POST.
      const verified = await transport.ensureDedicatedCalendar({
        accountSub, existingCalendarId: existingId, timeZone: account.timeZone,
      });
      if (verified.created || verified.calendarId !== existingId) {
        throw new Error('Google did not verify that exact existing StudyFlow calendar.');
      }
      await commitNativeCalendarSync(current => {
        const active = getActiveNativeCalendarAccount(current);
        if (current?.workspaceId !== workspaceId || active?.accountSub !== accountSub ||
            active.connectionStatus !== 'connected' || !active.calendarCreatePending || active.calendarId) return current;
        return applyNativeCalendarEnsured(current, { workspaceId, accountSub, calendarId: existingId });
      });
      const active = getActiveNativeCalendarAccount(readNativeCalendarSync());
      if (mountedRef.current && active?.accountSub === accountSub && active.calendarId === existingId) {
        setRecoveryCalendarId('');
        pushToast('Verified and linked the existing StudyFlow calendar.', 'success');
      }
    } catch (error) {
      if (mountedRef.current) setActionError(parseNativeCalendarError(error).message);
    } finally {
      if (mountedRef.current) setSyncBusy(false);
    }
  };

  const resetUnconfirmedCalendar = async () => {
    const before = readNativeCalendarSync();
    const account = getActiveNativeCalendarAccount(before);
    if (!before || !account?.calendarCreatePending || account.calendarId ||
        !isConnected || authBusy || syncBusy || inFlightNativeFlush) return;
    if (!window.confirm('In Google Calendar, check that no StudyFlow calendar exists in the connected account. If one exists, cancel and link it by ID. Reset the interrupted attempt? This will not create a calendar or turn publishing on.')) return;
    setSyncBusy(true);
    setActionError(null);
    try {
      await commitNativeCalendarSync(current => {
        const active = getActiveNativeCalendarAccount(current);
        if (!current || current.workspaceId !== before.workspaceId ||
            !active || active.accountSub !== account.accountSub ||
            active.connectionStatus !== 'connected' || !active.calendarCreatePending || active.calendarId) return current;
        return {
          ...current,
          accounts: {
            ...current.accounts,
            [active.accountSub]: {
              ...active, calendarCreatePending: false, publishOptIn: false,
              retryAtMs: undefined, retryCount: undefined, lastError: null,
            },
          },
        };
      });
      if (mountedRef.current) pushToast('Calendar attempt reset. Publishing is off until you opt in again.', 'info');
    } catch (error) {
      if (mountedRef.current) setActionError(parseNativeCalendarError(error).message);
    } finally {
      if (mountedRef.current) setSyncBusy(false);
    }
  };

  const statusToneClass =
    status.kind === 'synced' || status.kind === 'ready' || status.kind === 'connected_not_publishing'
      ? 'text-emerald-700 dark:text-emerald-400'
      : status.kind === 'pending'
        ? 'text-amber-700 dark:text-amber-400'
        : status.kind === 'conflict' || status.kind === 'revoked' || status.kind === 'denied'
          ? 'text-rose-700 dark:text-rose-400'
          : 'text-[var(--text-secondary)]';

  const anyBusy = authBusy || syncBusy;

  return (
    <section
      aria-label="Google Calendar desktop sync"
      className="space-y-3 border-t border-[var(--border-subtle)] pt-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
              Google Calendar (Dedicated StudyFlow Calendar)
            </h3>
            <span className="text-[11.5px] text-[var(--text-muted)]">
              Windows native · Calendar-only scope
            </span>
          </div>
          <p role="status" className="mt-0.5 text-[12px] text-[var(--text-secondary)] break-words">
            <span className={`font-medium ${statusToneClass}`}>{isPublishing && !authorized ? 'Paused' : status.label}</span>
            <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span>{isPublishing && !authorized ? 'Pending Windows account verification.' : status.detail}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isConnected ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={() => void handleDisconnect()}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {authBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{authBusy ? 'Disconnecting…' : 'Disconnect Calendar'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={anyBusy || !credentialStoreAvailable}
              onClick={() => void handleConnect()}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
              style={{ backgroundColor: 'var(--text-primary)', color: 'var(--bg-surface)' }}
            >
              {authBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {authBusy
                  ? 'Waiting for browser…'
                  : status.kind === 'revoked'
                    ? 'Reconnect Calendar'
                    : 'Connect Google Calendar'}
              </span>
            </button>
          )}
        </div>
      </div>

      {browserAttemptId && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <p>Finish in your browser. If Google shows “Access blocked”, cancel here. The app publisher may need to approve your account for the pilot.</p>
          {transport.cancelConnect && (
            <button
              type="button"
              onClick={() => void handleCancelConnect()}
              disabled={cancelBusy}
              className="rounded-md px-2 py-1 font-semibold text-[var(--text-primary)] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-45"
            >
              {cancelBusy ? 'Cancelling…' : 'Cancel sign-in'}
            </button>
          )}
        </div>
      )}

      {actionError && (
        <p role="alert" className="text-[12px] text-rose-700 dark:text-rose-400">
          {actionError}
        </p>
      )}

      {isConnected && activeAccount?.calendarCreatePending && !activeAccount.calendarId && (
        <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px]">
          <p>Google may already have created the StudyFlow calendar. To avoid a duplicate, creation is paused. In Google Calendar on the web, open the existing StudyFlow calendar’s settings and copy its Calendar ID.</p>
          <label className="block" htmlFor="native-calendar-recovery-id">Existing StudyFlow Calendar ID</label>
          <input
            id="native-calendar-recovery-id"
            className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2"
            type="text"
            autoComplete="off"
            maxLength={256}
            value={recoveryCalendarId}
            onChange={event => setRecoveryCalendarId(event.target.value)}
          />
          <button type="button" disabled={anyBusy || !recoveryCalendarId.trim()}
            onClick={() => void recoverExistingCalendar()}
            className="rounded border border-[var(--border-strong)] px-3 py-2 font-semibold disabled:opacity-50">
            Verify and link existing calendar
          </button>
          <button type="button" disabled={anyBusy}
            onClick={() => void resetUnconfirmedCalendar()}
            className="ml-2 rounded border border-[var(--border-strong)] px-3 py-2 font-semibold disabled:opacity-50">
            I checked: no StudyFlow calendar exists
          </button>
        </div>
      )}

      {!credentialStoreAvailable && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-[var(--text-secondary)]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span>
            Windows Credential Manager is required to store the Google Calendar refresh credential on this device. Your offline Planner remains fully usable.
          </span>
        </div>
      )}

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-[var(--text-primary)]">
              Publish ordinary Planner blocks to dedicated &ldquo;StudyFlow&rdquo; calendar
            </div>
            <p className="text-[12px] text-[var(--text-muted)]">
              One-way from Windows Planner to your dedicated StudyFlow Google Calendar so you can view your schedule in Google Calendar on Android. Signing in never writes calendar data until you opt in here, and StudyFlow never reads or modifies your primary calendar.
            </p>
            <p className="text-xs">
              {eligible} eligible · {savedSessions.length - eligible} excluded saved blocks.
              Only one-off study times, zone, a generic “Study session” label and tracking IDs are shared.
              Titles, notes, locations, recurring plans, exams and Focus history stay private.
            </p>
            {isConnected && !authorized && <p role="status">Publishing requires a verified Windows workspace and Calendar grant.</p>}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isPublishing}
            aria-label="Publish ordinary Planner blocks to dedicated StudyFlow calendar"
            disabled={!isConnected || anyBusy || (!isPublishing && !authorized)}
            onClick={() => void handleTogglePublishOptIn()}
            className="w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 relative disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ backgroundColor: isPublishing ? 'var(--accent)' : 'var(--border-strong)' }}
          >
            <span
              className="block w-4.5 h-4.5 rounded-full bg-white transition-transform"
              style={{ transform: isPublishing ? 'translateX(18px)' : 'translateX(0px)' }}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[12px] text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              {offline ? (
                <CloudOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              )}
              <span>Synced blocks: {status.syncedCount}</span>
            </span>
            <span>Pending: {status.pendingCount}</span>
            {status.conflictCount > 0 && (
              <span className="font-medium text-rose-700 dark:text-rose-400">
                Paused conflicts: {status.conflictCount}
              </span>
            )}
          </div>

          {authorized && isPublishing && !activeAccount?.calendarDeletedPaused && (
            <button
              type="button"
              disabled={anyBusy || offline}
              onClick={() => void handleSyncNow()}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {syncBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{syncBusy ? 'Syncing…' : 'Sync now'}</span>
            </button>
          )}
        </div>

        {(activeAccount?.calendarDeletedPaused || pausedConflicts.length > 0) && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-[var(--text-secondary)]"
          >
            <div className="flex items-center gap-1.5 font-medium text-rose-700 dark:text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Sync paused for conflicting Google Calendar changes</span>
            </div>
            {activeAccount?.calendarDeletedPaused && (
              <p>
                Your dedicated StudyFlow Google Calendar was removed in Google Calendar. Syncing is paused without recreating it automatically, and all local Planner blocks are intact.
              </p>
            )}
            {pausedConflicts.length > 0 && (
              <ul className="space-y-1.5 list-disc pl-4">
                {pausedConflicts.map((conflict) => {
                  const sessionMeta = sessionById.get(conflict.sessionId);
                  return (
                    <li key={conflict.sourceId}>
                      <span className="font-medium text-[var(--text-primary)]">
                        {sessionMeta ? `${sessionMeta.title} (${sessionMeta.date})` : conflict.sourceId}
                      </span>
                      <span>: {conflict.message}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
