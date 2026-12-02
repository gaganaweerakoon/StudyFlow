import { useState } from 'react';
import { Cloud } from 'lucide-react';
import { CalendarSyncSettingsCard } from './googleCalendar/CalendarSyncSettingsCard';
import { getBrowserPreviewCalendarAdapter } from './googleCalendar/mockAdapter';
import { DriveBackupSettingsCard } from './googleDrive/DriveBackupSettingsCard';
import { getBrowserPreviewDriveAdapter } from './googleDrive/mockAdapter';
import { MOCK_GOOGLE_WORKSPACE_ACCOUNT, setMockGoogleWorkspaceConnection } from './mockGoogleWorkspaceSession';

export function GoogleWorkspaceSettingsCard() {
  const calendar = getBrowserPreviewCalendarAdapter();
  const drive = getBrowserPreviewDriveAdapter();
  const { accountSub, accountLabel } = MOCK_GOOGLE_WORKSPACE_ACCOUNT;
  const [connected, setConnected] = useState(
    () => calendar.hasMockSession(accountSub) && drive.hasMockSession(accountSub),
  );
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);

  const toggleConnection = () => {
    const next = !connected;
    setMockGoogleWorkspaceConnection(next, calendar, drive);
    setConnected(next);
  };

  return (
    <section
      aria-label="Google Calendar and Drive"
      className="space-y-4 border-t border-[var(--border-subtle)] pt-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]"
          >
            <Cloud className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h3 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Google Calendar &amp; Drive
              </h3>
              <span className="text-[11.5px] text-[var(--text-muted)]">
                Demo preview · resets on reload
              </span>
            </div>
            <p role="status" className="mt-0.5 text-[12px] text-[var(--text-secondary)] break-words">
              {connected ? (
                <>
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    Connected
                  </span>
                  <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
                  <span>{accountLabel}</span>
                </>
              ) : (
                <>
                  <span className="font-medium text-[var(--text-secondary)]">Disconnected</span>
                  <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
                  <span className="text-[var(--text-muted)]">
                    Connect once to enable manual mock sync and backup
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={calendarBusy || driveBusy}
          onClick={toggleConnection}
          className={
            connected
              ? 'inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50 sm:self-auto'
              : 'inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50 sm:self-auto'
          }
          style={connected ? undefined : { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {connected ? 'Disconnect Google' : 'Connect Google'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 items-stretch">
        <CalendarSyncSettingsCard
          key={`calendar-${connected}`}
          accountSub={connected ? accountSub : null}
          transport={calendar}
          onBusyChange={setCalendarBusy}
        />
        <DriveBackupSettingsCard
          key={`drive-${connected}`}
          accountSub={connected ? accountSub : null}
          transport={drive}
          onBusyChange={setDriveBusy}
        />
      </div>
    </section>
  );
}
