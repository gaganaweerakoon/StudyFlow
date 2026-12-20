import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CloudOff,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { MOCK_GOOGLE_WORKSPACE_ACCOUNT } from '../mockGoogleWorkspaceSession';
import { projectStudyFlowSchedule, resolveScheduleTimeZone } from './projector';
import {
  buildCalendarSyncPlan,
  executeCalendarSync,
  selectCalendarSyncLedger,
} from './syncEngine';
import {
  DEFAULT_CALENDAR_SYNC_CATEGORIES,
  type CalendarEventPayload,
  type CalendarSyncErrorInfo,
  type CalendarSyncLedger,
  type CalendarTransport,
} from './types';

function GoogleCalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0" aria-hidden="true">
      <path fill="#FFFFFF" d="M6 6h12v12H6z" />
      <path fill="#4285F4" d="M18 6H6V2h10a2 2 0 0 1 2 2v2z" />
      <path fill="#1967D2" d="M18 6V2h2a2 2 0 0 1 2 2v2h-4z" />
      <path fill="#4285F4" d="M6 18H2V4a2 2 0 0 1 2-2h2v16z" />
      <path fill="#188038" d="M6 22H4a2 2 0 0 1-2-2v-2h4v4z" />
      <path fill="#34A853" d="M18 22H6v-4h12v4z" />
      <path fill="#FBBC04" d="M22 18h-4V6h4v12z" />
      <path fill="#EA4335" d="M18 22v-4h4l-4 4z" />
      <text
        x="12"
        y="15.2"
        textAnchor="middle"
        fontSize="8.2"
        fontWeight="700"
        fontFamily="system-ui, -apple-system, sans-serif"
        fill="#1A73E8"
      >
        31
      </text>
    </svg>
  );
}

interface CalendarSyncSettingsCardProps {
  accountSub: string | null;
  transport: CalendarTransport;
  onBusyChange: (busy: boolean) => void;
  disabledReason?: string | null;
  unavailableLabel?: string;
}

interface ActionableErrorDisplay {
  label: string;
  detail: string;
  isOffline: boolean;
}

function describeCalendarError(error: CalendarSyncErrorInfo): ActionableErrorDisplay {
  switch (error.code) {
    case 'offline':
      return {
        label: 'Offline',
        detail: 'You appear to be offline. Reconnect and try syncing again.',
        isOffline: true,
      };
    case 'revoked':
      return {
        label: 'Reconnect needed',
        detail: 'Google access expired. Disconnect and reconnect, then sync again.',
        isOffline: false,
      };
    case 'wrong_account':
      return {
        label: 'Account mismatch',
        detail: 'Connected account does not match your synced calendar. Disconnect and reconnect to continue.',
        isOffline: false,
      };
    case 'scope_violation':
      return {
        label: 'Permission needed',
        detail: 'Calendar permission is incomplete. Disconnect and reconnect, then try again.',
        isOffline: false,
      };
    case 'review_required':
      return {
        label: 'Calendar needs review',
        detail: error.message,
        isOffline: false,
      };
    case 'calendar_deleted':
      return {
        label: 'Sync failed',
        detail: 'The StudyFlow calendar was removed. Sync again to recreate it.',
        isOffline: false,
      };
    case 'rate_limited':
      return {
        label: 'Temporarily paused',
        detail: 'Too many requests right now. Wait a moment and try syncing again.',
        isOffline: false,
      };
    case 'primary_calendar_forbidden':
      return {
        label: 'Sync failed',
        detail: 'StudyFlow only syncs to its dedicated calendar. Try syncing again.',
        isOffline: false,
      };
    default:
      return {
        label: 'Sync failed',
        detail: 'Calendar sync could not finish. Try syncing again.',
        isOffline: false,
      };
  }
}

/**
 * Verifies that the local schedule, persisted sync ledger, and live mock transport
 * all agree before allowing the UI to display "Synced". Never-synced, stale,
 * wrong-account, or transport-inconsistent states always resolve to false.
 */
function isCalendarVerifiedSynced(input: {
  accountSub: string | null;
  ledger: CalendarSyncLedger;
  projected: CalendarEventPayload[];
  projectedTimeZone: string;
  pendingChangesCount: number;
  transport: CalendarTransport;
}): boolean {
  const { accountSub, ledger, projected, projectedTimeZone, pendingChangesCount, transport } = input;
  if (!accountSub) return false;
  if (typeof transport.hasActiveSession === 'function' && !transport.hasActiveSession(accountSub)) {
    return false;
  }
  if (ledger.lastError) return false;
  if (!ledger.enabled || !ledger.lastSyncedAt || !ledger.calendarId) return false;
  if (ledger.accountSub !== accountSub) return false;
  if (ledger.timeZone !== projectedTimeZone) return false;
  if (pendingChangesCount !== 0) return false;

  const ledgerEntries = Object.values(ledger.syncedItems);
  if (ledgerEntries.length !== projected.length) return false;

  for (const event of projected) {
    const ledgerEntry = ledger.syncedItems[event.sourceId];
    if (!ledgerEntry || ledgerEntry.eventId !== event.eventId || ledgerEntry.payloadHash !== event.payloadHash) {
      return false;
    }
  }

  if (typeof transport.verifySyncedState === 'function') {
    return transport.verifySyncedState({ accountSub, ledger, projected });
  }

  return true;
}

export function CalendarSyncSettingsCard({
  accountSub,
  transport,
  onBusyChange,
  disabledReason,
  unavailableLabel,
}: CalendarSyncSettingsCardProps) {
  const {
    preferences,
    withGoogleWorkspaceSnapshot,
    subjects,
    savedSessions,
    legacyArchive,
    removedOccurrences,
    exams,
    focusHistory,
    pushToast,
  } = useApp();
  const { settings: assistantSettings } = useAssistant();

  const scheduleTimeZone = useMemo(
    () => resolveScheduleTimeZone(assistantSettings.timezone),
    [assistantSettings.timezone],
  );
  const connectedSub = disabledReason ? null : accountSub;
  const effectiveAccountSub = connectedSub ?? MOCK_GOOGLE_WORKSPACE_ACCOUNT.accountSub;

  const ledger: CalendarSyncLedger = useMemo(
    () => ({
      ...selectCalendarSyncLedger(effectiveAccountSub, preferences.googleCalendarSyncByAccount, preferences.googleCalendarSync, scheduleTimeZone),
      categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    }),
    [effectiveAccountSub, preferences.googleCalendarSyncByAccount, preferences.googleCalendarSync, scheduleTimeZone],
  );

  const [busy, setBusy] = useState(false);
  const [actionFailure, setActionFailure] = useState<{
    accountSub: string;
    label: string;
    detail: string;
  } | null>(null);
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setBrowserOffline(false);
    const handleOffline = () => setBrowserOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const projection = useMemo(
    () =>
      projectStudyFlowSchedule({
        accountSub: effectiveAccountSub,
        timeZone: scheduleTimeZone,
        categories: ledger.categories,
        subjects,
        savedSessions,
        legacyArchive,
        removedOccurrences,
        exams,
        focusHistory,
      }),
    [
      effectiveAccountSub,
      scheduleTimeZone,
      ledger.categories,
      subjects,
      savedSessions,
      legacyArchive,
      removedOccurrences,
      exams,
      focusHistory,
    ],
  );

  const syncPlan = useMemo(
    () =>
      buildCalendarSyncPlan({
        accountSub: effectiveAccountSub,
        ledger,
        projected: projection.events,
        excludedCounts: projection.excludedCounts,
        timeZone: projection.timeZone,
      }),
    [effectiveAccountSub, ledger, projection],
  );

  const pendingChangesCount = syncPlan.create.length + syncPlan.update.length + syncPlan.cancel.length;

  const isSynced = isCalendarVerifiedSynced({
    accountSub: connectedSub,
    ledger,
    projected: projection.events,
    projectedTimeZone: projection.timeZone,
    pendingChangesCount,
    transport,
  });

  const handleSyncNow = async () => {
    if (!connectedSub || busy) return;
    setBusy(true);
    onBusyChange(true);
    setActionFailure(null);
    let providerStarted = false;
    let providerSucceeded = false;
    try {
      const result = await withGoogleWorkspaceSnapshot(async (workspace, saveLedger) => {
        const operationLedger = selectCalendarSyncLedger(
          connectedSub, workspace.preferences.googleCalendarSyncByAccount,
          workspace.preferences.googleCalendarSync, scheduleTimeZone,
        );
        const currentProjection = projectStudyFlowSchedule({
          accountSub: connectedSub,
          timeZone: scheduleTimeZone,
          categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
          subjects: workspace.subjects,
          savedSessions: workspace.sessions,
          legacyArchive: workspace.legacyArchive,
          removedOccurrences: workspace.removedOccurrences,
          exams: workspace.exams,
          focusHistory: workspace.focusHistory,
        });
        providerStarted = true;
        const synced = await executeCalendarSync({
          transport,
          ledger: { ...operationLedger, accountSub: connectedSub },
          projected: currentProjection.events,
          excludedCounts: currentProjection.excludedCounts,
          timeZone: currentProjection.timeZone,
          activeFocusRunning: workspace.focusClock?.timer.running,
        });
        providerSucceeded = synced.ok;
        await saveLedger(connectedSub, synced.ledger);
        return {
          synced,
          verified: transport.mode !== 'server' || Boolean(transport.verifySyncedState?.({
            accountSub: connectedSub,
            ledger: synced.ledger,
            projected: currentProjection.events,
          })),
        };
      });
      if (result.synced.ok && result.verified) {
        pushToast('Calendar synced');
      } else if (result.synced.ok) {
        setActionFailure({
          accountSub: connectedSub,
          label: 'Calendar needs review',
          detail: 'StudyFlow could not reconcile the saved schedule with Google Calendar. Review the dedicated calendar before retrying.',
        });
      }
    } catch (error) {
      setActionFailure({
        accountSub: connectedSub,
        label: providerStarted ? 'Sync record not saved' : 'Sync blocked',
        detail: providerStarted
          ? providerSucceeded
            ? 'Google Calendar was updated, but StudyFlow could not save the sync record. Reload and sync again.'
            : 'Google Calendar may have changed. StudyFlow could not save the sync record. Reload before retrying.'
          : error instanceof Error ? error.message : 'The current workspace could not be verified.',
      });
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  const errorDisplay = actionFailure?.accountSub === connectedSub
    ? { ...actionFailure, isOffline: false }
    : connectedSub && ledger.lastError ? describeCalendarError(ledger.lastError) : null;
  const showOffline = Boolean(connectedSub) && !busy && (browserOffline || errorDisplay?.isOffline);
  const showFailure = Boolean(connectedSub) && !busy && Boolean(errorDisplay) && !showOffline;

  return (
    <section
      aria-label="Google Calendar Sync"
      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-4 py-3.5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            aria-hidden="true"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            <GoogleCalendarIcon />
          </span>

          <div className="min-w-0">
            <h4 className="font-display text-[15px] font-semibold leading-snug text-[var(--text-primary)] truncate">
              Google Calendar
            </h4>
            <p
              role="status"
              className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-[var(--text-muted)]"
            >
              <span>Schedule sync</span>
              <span aria-hidden="true">·</span>
              {disabledReason ? (
                <span>{unavailableLabel ?? 'Disabled'}</span>
              ) : !connectedSub ? (
                <span>Not connected</span>
              ) : busy ? (
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  <span>Syncing…</span>
                </span>
              ) : showOffline ? (
                <span className="font-medium text-amber-700 dark:text-amber-400">Offline</span>
              ) : showFailure && errorDisplay ? (
                <span className="font-medium text-rose-700 dark:text-rose-400">{errorDisplay.label}</span>
              ) : isSynced ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">Synced</span>
              ) : (
                <span className="font-medium text-amber-700 dark:text-amber-400">Out of sync</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
          <button
            type="button"
            disabled={!connectedSub || busy}
            onClick={() => void handleSyncNow()}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
            style={{ backgroundColor: 'var(--text-primary)', color: 'var(--bg-surface)' }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{busy ? 'Syncing…' : showOffline || showFailure ? 'Retry sync' : 'Sync'}</span>
          </button>
        </div>
      </div>

      {showOffline && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300"
          style={{ border: '1px solid rgba(217, 119, 6, 0.28)' }}
        >
          <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {errorDisplay?.detail ?? 'You are offline. Reconnect and try syncing again.'}
          </span>
        </div>
      )}

      {showFailure && errorDisplay && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-400"
          style={{ border: '1px solid rgba(225, 29, 72, 0.28)' }}
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{errorDisplay.detail}</span>
        </div>
      )}
    </section>
  );
}

