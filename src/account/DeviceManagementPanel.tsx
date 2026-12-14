import { useEffect, useMemo, useState } from 'react';
import { type Accounts } from './identity';
import { DeviceLifecycle, type DeviceActions, type DeviceReview, type DeviceStatus } from './deviceLifecycle';
import { type Service, type Session } from './session';

interface DeviceManagementPanelProps {
  accounts: Accounts;
  session: Session;
  accountLabel: string;
  actions: DeviceActions;
}

const modeNames = { local: 'Use on this device', paired: 'Paired locally', online: 'Online sync' };
const serviceNames = { calendar: 'Google Calendar', drive: 'Google Drive' };
const serviceStates = { connected: 'Connected', disconnected: 'Disconnected', reauthenticate: 'Sign in again' };
const services: Service[] = ['calendar', 'drive'];

const buttonClass = 'rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-sm hover:bg-[var(--bg-surface-hover)] disabled:opacity-60';

function Review({ review }: { review: DeviceReview }) {
  if (review.kind === 'revoke') {
    return <p>{review.peerName} loses future access at its next authorized contact. Copies already on that device may remain there.</p>;
  }
  if (review.kind === 'disconnect') {
    return <p>Disconnect {serviceNames[review.service]} from this workspace. Existing study data and items already sent to Google are kept.</p>;
  }
  return (
    <>
      <p>{review.kind === 'remove-local'
        ? 'Remove this workspace from this device. Copies in the cloud and on other devices are kept.'
        : 'Delete the account data at the destination below. Offline devices may retain their local copies.'}</p>
      <p>Destination and scope: {review.scope.destination}</p>
      <p>Pending edits in scope: {review.scope.pending}</p>
      {review.scope.records.length > 0 && (
        <ul className="list-disc pl-5">
          {review.scope.records.map(({ category, count }, index) => <li key={index}>{category}: {count}</li>)}
        </ul>
      )}
      <p>StudyFlow requires a recovery copy before removing these records.</p>
    </>
  );
}

type Snapshot = Awaited<ReturnType<DeviceLifecycle['load']>>;
interface PanelState {
  lifecycle: DeviceLifecycle;
  snapshot?: Snapshot;
  review?: DeviceReview;
  busy: boolean;
  error?: string;
  message?: string;
}

export function DeviceManagementPanel({ accounts, session, accountLabel, actions }: DeviceManagementPanelProps) {
  const lifecycle = useMemo(() => new DeviceLifecycle(accounts, session, actions), [accounts, session, actions]);
  const [state, setState] = useState<PanelState>({ lifecycle, busy: true });
  const [expired, setExpired] = useState<Session>();
  const view = state.lifecycle === lifecycle ? state : undefined;

  useEffect(() => {
    let mounted = true;
    const invalidate = () => setExpired(session);
    session.signal.addEventListener('abort', invalidate, { once: true });
    setState({ lifecycle, busy: true });
    void lifecycle.load().then(
      snapshot => { if (mounted && !session.signal.aborted) setState({ lifecycle, snapshot, busy: false }); },
      () => {
        if (mounted && !session.signal.aborted) {
          setState({ lifecycle, busy: false, error: 'Could not load device details. Refresh to try again.' });
        }
      },
    );
    return () => {
      mounted = false;
      session.signal.removeEventListener('abort', invalidate);
    };
  }, [lifecycle, session]);

  async function run(operation: () => Promise<Partial<PanelState>>, error: string) {
    if (!view || view.busy || session.signal.aborted) return;
    setState({ ...view, error: undefined, message: undefined, busy: true });
    try {
      const update = await operation();
      if (!session.signal.aborted) {
        setState(current => current.lifecycle === lifecycle ? { ...current, ...update, busy: false } : current);
      }
    } catch {
      if (!session.signal.aborted) {
        setState(current => current.lifecycle === lifecycle ? { ...current, error, busy: false } : current);
      }
    }
  }

  const refresh = async (message?: string): Promise<Partial<PanelState>> => {
    try {
      return { snapshot: await lifecycle.load(), message };
    } catch {
      return { snapshot: undefined, message, error: 'Could not refresh device details.' };
    }
  };

  function prepare(action: Parameters<DeviceLifecycle['prepare']>[0]) {
    void run(async () => ({ review: await lifecycle.prepare(action) }), 'Could not prepare this action. Refresh and try again.');
  }

  function confirm(review: DeviceReview) {
    // Each review is single-use, including when its attempt fails.
    void run(async () => {
      setState(current => current.lifecycle === lifecycle ? { ...current, review: undefined } : current);
      await lifecycle.confirm(review);
      return refresh(review.kind === 'revoke' ? 'Device revoked.'
        : review.kind === 'disconnect' ? 'Service disconnected.' : 'Removal completed.');
    }, 'The action could not be confirmed. Refresh device details before trying again.');
  }

  if (session.signal.aborted || expired === session) return null;
  const busy = view?.busy ?? true;
  const review = view?.review;
  const snapshot = view?.snapshot;
  const locked = busy || !!review;
  const status: DeviceStatus | undefined = snapshot?.status;
  const peers = status?.peers.filter(peer => peer.id !== session.device) ?? [];

  return (
    <section aria-label="Account and devices" className="space-y-4 rounded-xl border border-[var(--border-subtle)] p-4">
      <h2 className="text-base font-semibold">Account and devices</h2>
      <p className="break-words">{accountLabel}</p>
      {status && (
        <>
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <div><dt>This device</dt><dd className="break-words font-medium">{status.deviceName}</dd></div>
            <div><dt>Sync mode</dt><dd className="font-medium">{modeNames[status.mode]}</dd></div>
            <div><dt>Pending edits</dt><dd className="font-medium">{status.pending}</dd></div>
          </dl>
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Paired peers</h3>
            {peers.length === 0 ? <p>No paired peers.</p> : (
              <ul className="space-y-2">
                {peers.map(peer => (
                  <li key={peer.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="break-words">{peer.name}{peer.revoked ? ' (revoked)' : ''}</span>
                    {!peer.revoked && (
                      <button className={buttonClass} type="button" disabled={locked} aria-label={'Revoke ' + peer.name}
                        onClick={() => prepare({ kind: 'revoke', peerId: peer.id })}>Revoke device</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {snapshot?.services && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Connected services</h3>
          <ul className="space-y-2">
            {services.map(service => {
              const status = snapshot.services?.[service];
              return (
                <li key={service} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{serviceNames[service]} · {status ? serviceStates[status] : 'Status unavailable'}</span>
                  {actions.stopServiceJobs && status && status !== 'disconnected' && (
                    <button type="button" className={buttonClass} disabled={locked} aria-label={'Disconnect ' + serviceNames[service]}
                      onClick={() => prepare({ kind: 'disconnect', service })}>Disconnect</button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {review && (
        <div role="group" aria-label="Review action" className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3 text-sm">
          <Review review={review} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => {
              lifecycle.cancel(review);
              setState({ ...view, review: undefined });
            }}>Cancel</button>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => confirm(review)}>
              {review.kind === 'revoke' ? 'Confirm device revocation'
                : review.kind === 'disconnect' ? 'Confirm service disconnect'
                : review.kind === 'remove-local' ? 'Confirm removal from this device' : 'Confirm account deletion'}
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} disabled={locked} onClick={() => void run(() => refresh(), 'Could not refresh device details.')}>Refresh</button>
        {actions.reauthentication && (
          <button type="button" className={buttonClass} disabled={locked} onClick={() => void run(async () => {
            await lifecycle.reauthenticate();
            return refresh('Account verified.');
          }, 'Could not verify this account. Sign in again with the account shown above.')}>Sign in again</button>
        )}
        {actions.removeLocal && (
          <button type="button" className={buttonClass} disabled={locked} onClick={() => prepare({ kind: 'remove-local' })}>Review removal from this device</button>
        )}
        {actions.deleteAccount && (
          <button type="button" className={buttonClass} disabled={locked} onClick={() => prepare({ kind: 'delete-account' })}>Review account deletion</button>
        )}
      </div>
      <div role="status" className="text-sm">{busy ? 'Working…' : view?.message}</div>
      {view?.error && <p role="alert" className="text-sm text-rose-500">{view.error}</p>}
    </section>
  );
}
