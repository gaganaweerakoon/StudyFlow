import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { getBrowserPreviewCalendarAdapter } from './mockAdapter';
import { projectStudyFlowSchedule, resolveScheduleTimeZone } from './projector';
import {
  buildCalendarSyncPlan,
  connectCalendarSync,
  disconnectCalendarSync,
  executeCalendarSync,
  normalizeCalendarSyncLedger,
} from './syncEngine';
import {
  DEDICATED_CALENDAR_DEFAULT_NAME,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  type CalendarSyncCategories,
  type CalendarSyncLedger,
} from './types';

function formatPreviewTime(dateTime: string): string {
  const [date, time = ''] = dateTime.split('T');
  return `${date} · ${time.slice(0, 5)}`;
}

export const CalendarSyncSettingsCard: React.FC = () => {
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

  const transport = useMemo(() => getBrowserPreviewCalendarAdapter(), []);
  const scheduleTimeZone = useMemo(
    () => resolveScheduleTimeZone(assistantSettings.timezone),
    [assistantSettings.timezone],
  );
  const ledger: CalendarSyncLedger = useMemo(
    () => normalizeCalendarSyncLedger(preferences.googleCalendarSync, scheduleTimeZone),
    [preferences.googleCalendarSync, scheduleTimeZone],
  );

  const connected = ledger.enabled && transport.hasMockSession(ledger.accountSub);

  const [busy, setBusy] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(true);
  const [statusMessage, setStatusMessage] = useState('');
  const [deleteRemoteOnDisconnect, setDeleteRemoteOnDisconnect] = useState(false);
  const disconnectDialogRef = useRef<HTMLDialogElement>(null);

  const effectiveAccountSub = ledger.accountSub ?? 'preview-account-unconnected';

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

  const updateCategory = (key: keyof CalendarSyncCategories, value: boolean) => {
    persistLedger({
      ...ledger,
      categories: {
        ...ledger.categories,
        [key]: value,
      },
    });
  };

  const handleConnect = async () => {
    setBusy(true);
    setStatusMessage('');
    try {
      // Phase 1A browser preview uses the deterministic in-memory mock adapter only (no live credentials).
      transport.setAuthContext({
        accountSub: 'mock-student-sub-001',
        accountLabel: 'preview.student@example.test',
        grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
      });
      const result = await connectCalendarSync({
        transport,
        ledger,
        timeZone: scheduleTimeZone,
      });
      persistLedger(result.ledger);
      if (result.ok) {
        setStatusMessage(
          `Connected to dedicated "${DEDICATED_CALENDAR_DEFAULT_NAME}" calendar (${result.ledger.timeZone}). Review the preview below before syncing.`,
        );
        pushToast('Google Calendar sync connected (preview mode)');
      } else {
        setStatusMessage(result.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (!connected || !ledger.accountSub) return;
    setBusy(true);
    setStatusMessage('');
    try {
      const currentProjection = projectStudyFlowSchedule({
        accountSub: ledger.accountSub,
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
    }
  };

  const handleConfirmDisconnect = async () => {
    disconnectDialogRef.current?.close();
    setBusy(true);
    setStatusMessage('');
    try {
      const result = await disconnectCalendarSync({
        transport,
        ledger,
        deleteRemoteCalendar: deleteRemoteOnDisconnect,
      });
      persistLedger(result.ledger);
      const message = result.deletedRemoteCalendar
        ? 'Disconnected Google Calendar sync and deleted the dedicated StudyFlow calendar.'
        : 'Disconnected Google Calendar sync. Your dedicated StudyFlow calendar and its events were kept intact.';
      setStatusMessage(message);
      pushToast('Google Calendar sync disconnected');
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDeleteRemoteOnDisconnect(false);
      setBusy(false);
    }
  };

  const categoryRows: Array<{
    key: keyof CalendarSyncCategories;
    label: string;
    description: string;
    defaultBadge?: string;
  }> = [
    {
      key: 'studyBlocks',
      label: 'Classes & revision blocks',
      description: 'Scheduled study sessions, recurring classes, and rescheduled overrides.',
      defaultBadge: 'Default ON',
    },
    {
      key: 'exams',
      label: 'Exams',
      description: 'Upcoming exam dates, rooms, and syllabus topics.',
      defaultBadge: 'Default ON',
    },
    {
      key: 'sleepBlocks',
      label: 'Sleep blocks',
      description: 'Overnight sleep schedule blocks from the planner.',
      defaultBadge: 'Default OFF',
    },
    {
      key: 'freeBlocks',
      label: 'Free & non-study blocks',
      description: 'Breaks, personal free time, and blocks excluded from study targets.',
      defaultBadge: 'Default OFF',
    },
    {
      key: 'focusLogs',
      label: 'Completed focus logs',
      description: 'Historical completed timer sessions (kept off by default to avoid calendar clutter).',
      defaultBadge: 'Default OFF',
    },
  ];

  const pendingChangesCount = syncPlan.create.length + syncPlan.update.length + syncPlan.cancel.length;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
          Google Calendar Sync
        </h2>
        <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
          Opt-in one-way sync from StudyFlow to a single dedicated &ldquo;{DEDICATED_CALENDAR_DEFAULT_NAME}&rdquo; calendar.
          StudyFlow remains authoritative and never reads or modifies your primary calendar.
        </p>
      </div>

      {/* Scope & Mode Transparency Banner */}
      <div
        className="rounded-xl p-3.5 space-y-2"
        style={{
          backgroundColor: 'var(--bg-surface-subtle)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
            <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span>Least-Privilege Scope &amp; Preview Mode</span>
          </div>
          <span
            className="font-mono-num text-[11px] px-2 py-0.5 rounded"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            calendar.app.created only
          </span>
        </div>
        <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
          Separate opt-in consent from Google Drive backup. The demo workspace runs this integration against a local mock
          adapter with no Google credentials.
        </p>
        {focusTimer.running && (
          <div className="flex items-center gap-2 text-[12px] text-emerald-600 dark:text-emerald-400 pt-0.5">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Active focus timer detected — syncing runs safely in the background without interrupting your session.</span>
          </div>
        )}
      </div>

      {/* Connection Status & Actions */}
      <div
        className="rounded-xl p-4 space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface-subtle)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <Calendar className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <span>
                  {connected
                    ? `Dedicated "${ledger.calendarName}" calendar`
                    : 'Not connected'}
                </span>
                {connected && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3 h-3" />
                    Connected (Mock)
                  </span>
                )}
              </div>
              <div className="text-[12px] text-[var(--text-muted)] truncate">
                {connected
                  ? `${ledger.accountLabel ?? ledger.accountSub} · Timezone: ${scheduleTimeZone}${ledger.lastSyncedAt ? ` · Last sync: ${new Date(ledger.lastSyncedAt).toLocaleString()}` : ''}`
                  : `Opt in to publish selected StudyFlow blocks to a dedicated calendar (${scheduleTimeZone}).`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!connected ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConnect()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Calendar className="w-3.5 h-3.5" />}
                <span>Connect Google Calendar (Preview)</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncNow()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>{busy ? 'Syncing…' : `Sync now (${pendingChangesCount} pending)`}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDeleteRemoteOnDisconnect(false);
                    disconnectDialogRef.current?.showModal();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-rose-500 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60 transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </>
            )}
          </div>
        </div>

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

      {/* Category Selection */}
      <div className="space-y-1 divide-y divide-[var(--border-subtle)]">
        <div className="pb-2">
          <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
            What syncs to Google Calendar
          </h3>
          <p className="text-[12px] text-[var(--text-muted)]">
            Choose which StudyFlow items appear in the dedicated calendar. Sleep, free time, and focus logs stay off by default.
          </p>
        </div>

        {categoryRows.map((row) => {
          const checked = ledger.categories[row.key];
          return (
            <div key={row.key} className="py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-[var(--text-primary)]">
                    {row.label}
                  </span>
                  {row.defaultBadge && (
                    <span className="text-[10.5px] font-mono-num text-[var(--text-muted)]">
                      {row.defaultBadge}
                    </span>
                  )}
                </div>
                <div className="text-[12px] text-[var(--text-muted)]">{row.description}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={row.label}
                onClick={() => updateCategory(row.key, !checked)}
                className="w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 relative"
                style={{ backgroundColor: checked ? 'var(--accent)' : 'var(--border-strong)' }}
              >
                <span
                  className="block w-4.5 h-4.5 rounded-full bg-white transition-transform"
                  style={{ transform: checked ? 'translateX(18px)' : 'translateX(0px)' }}
                />
              </button>
            </div>
          );
        })}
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
          <button
            type="button"
            onClick={() => setPreviewExpanded((prev) => !prev)}
            className="text-[12px] font-medium text-[var(--accent)] hover:underline"
          >
            {previewExpanded ? 'Hide items' : 'Show items'}
          </button>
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
          Excluded by current filters: {syncPlan.excludedCounts.sleep} sleep · {syncPlan.excludedCounts.free} free ·{' '}
          {syncPlan.excludedCounts.nonStudy} non-study · {syncPlan.excludedCounts.focusLogs} focus logs ·{' '}
          {syncPlan.excludedCounts.cancelledOccurrences} cancelled occurrences · TZ {syncPlan.timeZone}
        </div>

        {previewExpanded && (
          <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
            {projection.events.length === 0 && syncPlan.cancel.length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)] py-2">
                No classes, revision blocks, or exams match the active sync filters.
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
        )}
      </div>

      {/* Explicit Disconnect Confirmation Dialog (No Bulk Deletion By Default) */}
      <dialog
        ref={disconnectDialogRef}
        className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-xl p-0 bg-[var(--bg-elevated)] text-[var(--text-primary)] backdrop:bg-black/60 shadow-xl"
        style={{ border: '1px solid var(--border-subtle)' }}
      >
        <div
          className="flex items-center justify-between gap-3 px-5 py-4"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <Unlink className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
            <h3 className="font-display text-[15px] font-semibold">
              Disconnect Google Calendar Sync
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close disconnect dialog"
            onClick={() => disconnectDialogRef.current?.close()}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-[12.5px] text-[var(--text-secondary)]">
          <p>
            Disconnecting stops future StudyFlow syncs and clears local Calendar sync state.
            By default, your dedicated &ldquo;{DEDICATED_CALENDAR_DEFAULT_NAME}&rdquo; calendar and its events remain untouched in Google Calendar.
          </p>
          <label
            className="flex items-start gap-2.5 p-3 rounded-lg cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <input
              type="checkbox"
              checked={deleteRemoteOnDisconnect}
              onChange={(e) => setDeleteRemoteOnDisconnect(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-rose-600 shrink-0"
            />
            <span>
              <span className="block font-medium text-[var(--text-primary)]">
                Also delete the dedicated &ldquo;{DEDICATED_CALENDAR_DEFAULT_NAME}&rdquo; calendar from Google Calendar
              </span>
              <span className="block text-[11.5px] text-[var(--text-muted)] mt-0.5">
                Off by default. Your primary and personal calendars are never affected.
              </span>
            </span>
          </label>
        </div>

        <div
          className="flex items-center justify-end gap-2.5 px-5 py-3.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => disconnectDialogRef.current?.close()}
            className="px-3.5 py-2 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDisconnect()}
            className={`px-3.5 py-2 rounded-lg text-[12.5px] font-semibold text-white transition-colors ${
              deleteRemoteOnDisconnect ? 'bg-rose-600 hover:bg-rose-700' : ''
            }`}
            style={
              deleteRemoteOnDisconnect
                ? undefined
                : { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }
            }
          >
            {deleteRemoteOnDisconnect ? 'Disconnect & delete calendar' : 'Disconnect (keep calendar)'}
          </button>
        </div>
      </dialog>
    </div>
  );
};
