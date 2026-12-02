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
    <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
            Google Calendar and Drive
          </h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Demo only. Both services use in-memory data that resets when the page reloads.
          </p>
          <p role="status" className="mt-1 text-[12px] text-[var(--text-secondary)]">
            {connected ? 'Mock connection active · ' + accountLabel : 'Disconnected'}
          </p>
        </div>
        <button
          type="button"
          disabled={calendarBusy || driveBusy}
          onClick={toggleConnection}
          className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Cloud className="w-4 h-4" aria-hidden="true" />
          {connected ? 'Disconnect Google' : 'Connect Google'}
        </button>
      </div>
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
  );
}
