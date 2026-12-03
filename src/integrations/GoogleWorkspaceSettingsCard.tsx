import { useRef, useState } from 'react';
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
  const toggleButtonRef = useRef<HTMLButtonElement>(null);

  const toggleConnection = () => {
    if (calendarBusy || driveBusy) return;
    const next = !connected;
    setMockGoogleWorkspaceConnection(next, calendar, drive);
    setConnected(next);
  };

  return (
    <section
      aria-label="Google Calendar and Drive"
      className="space-y-3 border-t border-[var(--border-subtle)] pt-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
              Google Integrations
            </h3>
            <span className="text-[11.5px] text-[var(--text-muted)]">
              Demo preview · resets on reload
            </span>
          </div>
          <p role="status" className="mt-0.5 text-[12px] text-[var(--text-secondary)] break-words">
            {connected ? (
              <>
                <span className="font-medium text-emerald-700 dark:text-emerald-400">Connected</span>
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

        <button
          ref={toggleButtonRef}
          type="button"
          disabled={calendarBusy || driveBusy}
          onClick={toggleConnection}
          className={
            connected
              ? 'inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 self-start rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 sm:self-auto'
              : 'inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 self-start rounded-full px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 sm:self-auto'
          }
          style={
            connected
              ? undefined
              : { backgroundColor: 'var(--text-primary)', color: 'var(--bg-surface)' }
          }
        >
          <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{connected ? 'Disconnect Google' : 'Connect Google'}</span>
        </button>
      </div>

      <div className="space-y-2.5">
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
