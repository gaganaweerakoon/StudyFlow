import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Clock,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import type { MockGoogleCalendarAdapter } from './mockAdapter';
import { MOCK_GOOGLE_WORKSPACE_ACCOUNT } from '../mockGoogleWorkspaceSession';
import { projectStudyFlowSchedule, resolveScheduleTimeZone } from './projector';
import {
  buildCalendarSyncPlan,
  executeCalendarSync,
  normalizeCalendarSyncLedger,
} from './syncEngine';
import {
  DEDICATED_CALENDAR_DEFAULT_NAME,
  DEFAULT_CALENDAR_SYNC_CATEGORIES,
  type CalendarSyncLedger,
} from './types';

function formatPreviewTime(dateTime: string): string {
  const [date, time = ''] = dateTime.split('T');
  return `${date} · ${time.slice(0, 5)}`;
}

interface CalendarSyncSettingsCardProps {
  accountSub: string | null;
  transport: MockGoogleCalendarAdapter;
  onBusyChange: (busy: boolean) => void;
}

export function CalendarSyncSettingsCard({ accountSub, transport, onBusyChange }: CalendarSyncSettingsCardProps) {
  const {
    preferences,
    updatePreferences,
    subjects,
    savedSessions,
    legacyArchive,
    removedOccurrences,
    exams,
    focusHistory,
    focusTimer,
    pushToast,
  } = useApp();
  const { settings: assistantSettings } = useAssistant();

  const scheduleTimeZone = useMemo(
    () => resolveScheduleTimeZone(assistantSettings.timezone),
    [assistantSettings.timezone],
  );
  const ledger: CalendarSyncLedger = useMemo(
    () => ({
      ...normalizeCalendarSyncLedger(preferences.googleCalendarSync, scheduleTimeZone),
      categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    }),
    [preferences.googleCalendarSync, scheduleTimeZone],
  );

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const effectiveAccountSub = accountSub ?? MOCK_GOOGLE_WORKSPACE_ACCOUNT.accountSub;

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

  const persistLedger = (next: CalendarSyncLedger) => {
    updatePreferences({ googleCalendarSync: next });
  };

  const handleSyncNow = async () => {
    if (!accountSub || busy) return;
    setBusy(true);
    onBusyChange(true);
    setStatusMessage('');
    try {
      const currentProjection = projectStudyFlowSchedule({
        accountSub,
        timeZone: scheduleTimeZone,
        categories: ledger.categories,
        subjects,
        savedSessions,
        legacyArchive,
        removedOccurrences,
        exams,
        focusHistory,
      });
      const result = await executeCalendarSync({
        transport,
        ledger,
        projected: currentProjection.events,
        excludedCounts: currentProjection.excludedCounts,
        timeZone: currentProjection.timeZone,
        activeFocusRunning: focusTimer.running,
      });
      persistLedger(result.ledger);
      if (result.ok) {
        const parts: string[] = [];
        if (result.created > 0) parts.push(`${result.created} created`);
        if (result.updated > 0) parts.push(`${result.updated} updated`);
        if (result.cancelled > 0) parts.push(`${result.cancelled} cancelled`);
        if (parts.length === 0) parts.push('already up to date');
        const summary = `Synced to "${DEDICATED_CALENDAR_DEFAULT_NAME}" (${parts.join(', ')}).`;
        setStatusMessage(summary);
        pushToast(summary);
      } else if (result.error) {
        setStatusMessage(result.error.message);
      }
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  const pendingChangesCount = syncPlan.create.length + syncPlan.update.length + syncPlan.cancel.length;

  return (
    <section
      aria-label="Google Calendar Sync"
      className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4"
    >
      {/* Service Header */}
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-sky-600 dark:text-sky-400"
        >
          <Calendar className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h4 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
            Calendar Sync
          </h4>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Push classes, revision blocks, and exams to a dedicated mock calendar.
          </p>
        </div>
      </div>

      {/* Aligned Action Row */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={!accountSub || busy}
          onClick={() => void handleSyncNow()}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          {busy ? 'Syncing…' : `Sync Calendar (${pendingChangesCount} pending)`}
        </button>
        <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
          TZ {syncPlan.timeZone}
        </span>
      </div>

      {focusTimer.running && (
        <p className="mt-2.5 flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Sync leaves the current focus timer running.</span>
        </p>
      )}

      {(ledger.lastError || statusMessage) && (
        <div
          role={ledger.lastError ? 'alert' : 'status'}
          className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px] ${
            ledger.lastError
              ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
          }`}
          style={{
            border: ledger.lastError
              ? '1px solid rgba(225, 29, 72, 0.28)'
              : '1px solid var(--border-subtle)',
          }}
        >
          {ledger.lastError && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span className="min-w-0 break-words">
            {ledger.lastError ? ledger.lastError.message : statusMessage}
          </span>
        </div>
      )}

      {/* Read-Only Sync Preview */}
      <div className="mt-4 flex flex-1 flex-col border-t border-[var(--border-subtle)] pt-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            Read-only sync preview
          </span>
          <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
            {projection.events.length} scheduled
          </span>
        </div>

        <dl className="mt-2.5 grid grid-cols-2 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          {[
            { label: 'Create', value: syncPlan.create.length, tone: syncPlan.create.length > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--text-primary)]' },
            { label: 'Update', value: syncPlan.update.length, tone: syncPlan.update.length > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--text-primary)]' },
            { label: 'Cancel', value: syncPlan.cancel.length, tone: syncPlan.cancel.length > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-[var(--text-primary)]' },
            { label: 'Unchanged', value: syncPlan.unchangedCount, tone: 'text-[var(--text-primary)]' },
          ].map((stat) => (
            <div key={stat.label} className="px-2.5 py-2">
              <dt className="text-[11px] text-[var(--text-muted)]">{stat.label}</dt>
              <dd className={`mt-0.5 font-mono-num text-[14px] font-semibold ${stat.tone}`}>
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-3 max-h-48 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {projection.events.length === 0 && syncPlan.cancel.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-[var(--text-muted)]">
              No classes, revision blocks, or exams match the sync preview.
            </p>
          ) : pendingChangesCount === 0 ? (
            <p className="px-3 py-3 text-[12px] text-[var(--text-muted)]">
              All projected schedule items are already up to date.
            </p>
          ) : (
            <>
              {syncPlan.create.slice(0, 20).map((item) => (
                <div
                  key={`create-${item.sourceId}`}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">{item.summary}</div>
                    <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      {formatPreviewTime(item.start.dateTime)}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    Create
                  </span>
                </div>
              ))}
              {syncPlan.update.slice(0, 20).map((item) => (
                <div
                  key={`update-${item.sourceId}`}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">{item.summary}</div>
                    <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      {formatPreviewTime(item.start.dateTime)}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    Update
                  </span>
                </div>
              ))}
              {syncPlan.cancel.slice(0, 20).map((entry) => (
                <div
                  key={`cancel-${entry.sourceId}`}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)] line-through opacity-75">
                      {entry.summary}
                    </div>
                    <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      {formatPreviewTime(entry.startDateTime)}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-rose-700 dark:text-rose-400">
                    Cancel
                  </span>
                </div>
              ))}
            </>
          )}
        </div>

        <p className="mt-auto pt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
          Excluded: {syncPlan.excludedCounts.sleep} sleep · {syncPlan.excludedCounts.free} free ·{' '}
          {syncPlan.excludedCounts.nonStudy} non-study · {syncPlan.excludedCounts.focusLogs} focus logs ·{' '}
          {syncPlan.excludedCounts.cancelledOccurrences} cancelled
        </p>
      </div>
    </section>
  );
}
