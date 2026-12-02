import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Clock,
  Eye,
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
    <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4" aria-label="Google Calendar Sync">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold text-[var(--text-primary)]">
            <Calendar className="w-4 h-4" aria-hidden="true" />
            Google Calendar Sync
          </h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Manually sync classes, revision blocks, and exams to a dedicated mock calendar.
          </p>
          {focusTimer.running && (
            <p className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
              <Clock className="w-3.5 h-3.5" /> Sync leaves the current focus timer running.
            </p>
          )}
        </div>
        <button
          type="button"
          disabled={!accountSub || busy}
          onClick={() => void handleSyncNow()}
          className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {busy ? 'Syncing…' : `Sync Calendar (${pendingChangesCount} pending)`}
        </button>
      </div>
      <div className="space-y-3">
        {(ledger.lastError || statusMessage) && (
          <div
            role={ledger.lastError ? 'alert' : 'status'}
            className={`rounded-lg px-3 py-2 text-[12px] flex items-start gap-2 ${
              ledger.lastError
                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
            }`}
            style={{
              border: ledger.lastError
                ? '1px solid rgba(225, 29, 72, 0.3)'
                : '1px solid var(--border-subtle)',
            }}
          >
            {ledger.lastError && <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
            <span>{ledger.lastError ? ledger.lastError.message : statusMessage}</span>
          </div>
        )}
      </div>

      {/* Read-Only Sync Preview */}
      <div
        className="rounded-xl p-4 space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface-subtle)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-[var(--text-secondary)]" />
            <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              Sync Preview (Read-Only)
            </h3>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
          {[
            { label: 'Will create', value: syncPlan.create.length },
            { label: 'Will update', value: syncPlan.update.length },
            { label: 'Will cancel', value: syncPlan.cancel.length },
            { label: 'Unchanged', value: syncPlan.unchangedCount },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-lg px-3 py-2"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="text-[11px] text-[var(--text-muted)]">{stat.label}</div>
              <div className="font-mono-num text-[15px] font-semibold text-[var(--text-primary)]">
                {stat.value}
              </div>
            </div>
          ))}
        </div>

        <div className="text-[11.5px] text-[var(--text-muted)]">
          Excluded from this sync: {syncPlan.excludedCounts.sleep} sleep · {syncPlan.excludedCounts.free} free ·{' '}
          {syncPlan.excludedCounts.nonStudy} non-study · {syncPlan.excludedCounts.focusLogs} focus logs ·{' '}
          {syncPlan.excludedCounts.cancelledOccurrences} cancelled occurrences · TZ {syncPlan.timeZone}
        </div>

        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
          {projection.events.length === 0 && syncPlan.cancel.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)] py-2">
              No classes, revision blocks, or exams match the sync preview.
            </p>
          ) : (
            <>
              {syncPlan.create.slice(0, 20).map((item) => (
                <div
                  key={`create-${item.sourceId}`}
                  className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-[12px]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)] truncate">{item.summary}</div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                      {formatPreviewTime(item.start.dateTime)} ({item.start.timeZone})
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                    Create
                  </span>
                </div>
              ))}
              {syncPlan.update.slice(0, 20).map((item) => (
                <div
                  key={`update-${item.sourceId}`}
                  className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-[12px]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)] truncate">{item.summary}</div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                      {formatPreviewTime(item.start.dateTime)} ({item.start.timeZone})
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                    Update
                  </span>
                </div>
              ))}
              {syncPlan.cancel.slice(0, 20).map((entry) => (
                <div
                  key={`cancel-${entry.sourceId}`}
                  className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-[12px]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)] truncate line-through opacity-80">
                      {entry.summary}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                      {formatPreviewTime(entry.startDateTime)} ({entry.timeZone})
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400 shrink-0">
                    Cancel
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
