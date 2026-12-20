import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Loader2 } from 'lucide-react';
import { useAuth } from '../firebase/AuthContext';
import { CalendarSyncSettingsCard } from './googleCalendar/CalendarSyncSettingsCard';
import { getBrowserPreviewCalendarAdapter } from './googleCalendar/mockAdapter';
import { ServerGoogleCalendarAdapter } from './googleCalendar/serverAdapter';
import { DriveBackupSettingsCard } from './googleDrive/DriveBackupSettingsCard';
import { getBrowserPreviewDriveAdapter } from './googleDrive/mockAdapter';
import { ServerGoogleDriveAppDataAdapter } from './googleDrive/serverAdapter';
import {
  GoogleWorkspaceApiError,
  GoogleWorkspaceClient,
  type GoogleWorkspaceStatusResponse,
} from './googleWorkspaceClient';
import {
  MOCK_GOOGLE_WORKSPACE_ACCOUNT,
  setMockGoogleWorkspaceConnection,
} from './mockGoogleWorkspaceSession';

import { NativeCalendarSettingsCard } from './googleCalendar/NativeCalendarSettingsCard';

export type GoogleWorkspaceCardMode = 'demo' | 'live' | 'tauri_unavailable' | 'tauri_native';

interface GoogleWorkspaceSettingsCardProps {
  mode?: GoogleWorkspaceCardMode;
}

function DemoGoogleWorkspaceSettingsCard() {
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

function LiveGoogleWorkspaceSettingsCard({
  unavailableForDesktop = false,
}: {
  unavailableForDesktop?: boolean;
}) {
  const { user } = useAuth();
  const userRef = useRef(user);
  userRef.current = user;

  const client = useMemo(
    () =>
      new GoogleWorkspaceClient({
        getIdToken: async () => {
          const current = userRef.current;
          return null; // No accounts in the offline review.
        },
      }),
    [],
  );
  const calendar = useMemo(() => new ServerGoogleCalendarAdapter(client), [client]);
  const drive = useMemo(() => new ServerGoogleDriveAppDataAdapter(client), [client]);

  const [statusLoading, setStatusLoading] = useState(!unavailableForDesktop);
  const [authBusy, setAuthBusy] = useState(false);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [status, setStatus] = useState<GoogleWorkspaceStatusResponse>(() =>
    unavailableForDesktop
      ? {
          enabled: false,
          disabledReason: 'Google Calendar and Drive web wiring is unavailable in the desktop build.',
          connected: false,
          accountSub: null,
          grantedScopes: [],
          calendarBinding: null,
        }
      : {
          enabled: false,
          disabledReason: null,
          connected: false,
          accountSub: null,
          grantedScopes: [],
          calendarBinding: null,
        },
  );
  const toggleButtonRef = useRef<HTMLButtonElement>(null);

  const refreshStatus = useCallback(async () => {
    if (unavailableForDesktop) return;
    setStatusLoading(true);
    try {
      const next = await client.getStatus();
      setStatus(next);
      setActionError(null);
    } catch (err) {
      setStatus({
        enabled: false,
        disabledReason:
          err instanceof GoogleWorkspaceApiError
            ? err.message
            : 'Could not verify Google Workspace server configuration.',
        connected: false,
        accountSub: null,
        grantedScopes: [],
        calendarBinding: null,
      });
    } finally {
      setStatusLoading(false);
    }
  }, [client, unavailableForDesktop]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, user?.uid]);

  const isDisabled = unavailableForDesktop || statusLoading || !status.enabled;
  const connected = Boolean(!isDisabled && status.connected && status.accountSub);
  const accountSub = connected ? status.accountSub : null;
  const anyBusy = authBusy || calendarBusy || driveBusy;
  const disabledReason = unavailableForDesktop
    ? 'Google Calendar and Drive web wiring is unavailable in the desktop build.'
    : statusLoading
      ? 'Checking server configuration…'
      : !status.enabled
        ? (status.disabledReason ?? 'Live Google Workspace integrations are disabled on this server.')
        : null;

  const toggleConnection = async () => {
    if (isDisabled || anyBusy) return;
    setAuthBusy(true);
    setActionError(null);
    try {
      if (connected) {
        await client.disconnect(accountSub ?? undefined);
        await refreshStatus();
      } else {
        const nextStatus = await client.connectWithPopup();
        setStatus(nextStatus);
      }
    } catch (err) {
      setActionError(
        err instanceof GoogleWorkspaceApiError
          ? err.message
          : 'Could not update your Google connection.',
      );
    } finally {
      setAuthBusy(false);
      toggleButtonRef.current?.focus();
    }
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
              {unavailableForDesktop
                ? 'Desktop build'
                : status.enabled
                  ? 'App-scoped OAuth'
                  : 'Server configuration'}
            </span>
          </div>
          <p role="status" className="mt-0.5 text-[12px] text-[var(--text-secondary)] break-words">
            {statusLoading ? (
              <span className="text-[var(--text-muted)]">Checking Google Workspace status…</span>
            ) : disabledReason ? (
              <>
                <span className="font-medium text-[var(--text-secondary)]">
                  {unavailableForDesktop ? 'Unavailable' : 'Disabled'}
                </span>
                <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
                <span className="text-[var(--text-muted)]">{disabledReason}</span>
              </>
            ) : connected ? (
              <>
                <span className="font-medium text-emerald-700 dark:text-emerald-400">Connected</span>
                <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
                <span>Google account verified</span>
              </>
            ) : (
              <>
                <span className="font-medium text-[var(--text-secondary)]">Disconnected</span>
                <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
                <span className="text-[var(--text-muted)]">
                  Connect once to enable manual sync and backup
                </span>
              </>
            )}
          </p>
          {actionError && (
            <p role="alert" className="mt-1 text-[12px] text-rose-700 dark:text-rose-400">
              {actionError}
            </p>
          )}
        </div>

        <button
          ref={toggleButtonRef}
          type="button"
          disabled={isDisabled || anyBusy}
          onClick={() => void toggleConnection()}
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
          {authBusy ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {authBusy
              ? connected
                ? 'Disconnecting…'
                : 'Connecting…'
              : connected
                ? 'Disconnect Google'
                : 'Connect Google'}
          </span>
        </button>
      </div>

      <div className="space-y-2.5">
        <CalendarSyncSettingsCard
          key={`calendar-${connected}-${disabledReason ?? 'ok'}`}
          accountSub={accountSub}
          transport={calendar}
          onBusyChange={setCalendarBusy}
          disabledReason={disabledReason}
          unavailableLabel={unavailableForDesktop ? 'Unavailable' : 'Disabled'}
        />
        <DriveBackupSettingsCard
          key={`drive-${connected}-${disabledReason ?? 'ok'}`}
          accountSub={accountSub}
          transport={drive}
          onBusyChange={setDriveBusy}
          disabledReason={disabledReason}
          unavailableLabel={unavailableForDesktop ? 'Unavailable' : 'Disabled'}
        />
      </div>
    </section>
  );
}

export function GoogleWorkspaceSettingsCard({
  mode = 'demo',
}: GoogleWorkspaceSettingsCardProps) {
  if (mode === 'demo') {
    return <DemoGoogleWorkspaceSettingsCard />;
  }
  if (mode === 'tauri_native') {
    return <NativeCalendarSettingsCard />;
  }
  return <LiveGoogleWorkspaceSettingsCard unavailableForDesktop={mode === 'tauri_unavailable'} />;
}
