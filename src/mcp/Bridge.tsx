import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ZodError } from 'zod';
import { useApp } from '../context/AppContext';
import { Access } from './Setup';
import { defaults, required, permissions, type Permission } from './permissions';
import { StudyError } from './workspace';

const local = 'http://127.0.0.1:43181';
type Connection = { key: string; id: string; pin: string; url: string; epoch: number };
async function send(key: string, path: string, body: object, signal?: AbortSignal) {
  // Authenticate both directions. An unrelated process taking over the local
  // port cannot obtain the desktop key or forge commands after a relay exits.
  const bytes = new TextEncoder();
  const credential = await crypto.subtle.importKey(
    'raw',
    bytes.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = async (value: string) =>
    Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', credential, bytes.encode(value))), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  const nonce = Date.now() + '-' + crypto.randomUUID();
  const json = JSON.stringify(body);
  const proof = await mac(nonce + '/' + path + json);
  const response = await fetch(local + '/' + path, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + nonce + '.' + proof, 'Content-Type': 'application/json' },
    body: json,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
  });
  if (!response.ok) throw Error('Local relay unavailable');
  if (response.status === 204) return;
  const text = await response.text();
  if (response.headers.get('X-StudyFlow-Proof') !== (await mac(nonce + '|' + text)))
    throw Error('Invalid relay');
  return JSON.parse(text);
}

export default function Bridge() {
  const app = useApp();
  const live = useRef(app);
  live.current = app;
  const [connection, setConnection] = useState<Connection>();
  const [pin, setPin] = useState('');
  const [status, setStatus] = useState('');
  const grants = useRef(defaults());
  const prior = useRef<{ id: string; grants: Permission[] } | undefined>(undefined);
  const [choices, setChoices] = useState(grants.current);
  function change(key: Permission, on: boolean) {
    grants.current = { ...grants.current, [key]: on };
    setChoices(grants.current);
  }
  const [activity, setActivity] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const active = useRef<Connection | undefined>(undefined);
  const epoch = app.getTaskWorkspaceEpoch();

  async function connect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = String(new FormData(event.currentTarget).get('key')).trim();
    event.currentTarget.reset();
    setBusy(true);
    try {
      const { id, pin, url } = await send(key, 'pair', {});
      if (epoch === undefined || epoch !== live.current.getTaskWorkspaceEpoch()) throw Error();
      active.current = { key, id, pin, url, epoch };
      setConnection(active.current);
      setActivity([]);
      setPin(pin);
      setStatus('');
    } catch {
      setStatus(
        'Could not pair. Check the desktop key, start the relay, or wait 30 seconds for a previous connection to expire.',
      );
    } finally {
      setBusy(false);
    }
  }
  function stop(message: string) {
    active.current = undefined;
    prior.current = undefined;
    grants.current = defaults();
    setChoices(grants.current);
    setConnection(undefined);
    setStatus(message);
    setPin('');
  }
  useEffect(() => {
    if (!connection) return;
    const { key, id } = connection;
    const controller = new AbortController();
    const signal = controller.signal;
    const valid = () =>
      !signal.aborted &&
      active.current === connection &&
      connection.epoch === live.current.getTaskWorkspaceEpoch();
    let timer: number;
    let failures = 0;
    async function poll() {
      if (!valid()) return stop('Workspace changed. Connect again.');
      try {
        const data = await send(key, 'poll', { id }, signal);
        if (!valid()) return;
        failures = 0;
        if (data.authorized) setPin('');
        setStatus(data.consenting && !data.authorized ? 'Waiting for ChatGPT to finish authorization…' : '');
        if (data.job) {
          let result: unknown,
            failed = false;
          try {
            const needed = required(data.call, prior.current);
            const missing = needed.filter((key) => !grants.current[key]);
            if (missing.length)
              throw new StudyError(
                'Disabled in Settings → Advanced → ChatGPT MCP: ' +
                  missing.map((key) => permissions[key][0]).join(', ') +
                  '. Only the student can change these permissions.',
              );
            const authorized = () =>
              valid() && Date.now() < data.expires && needed.every((key) => grants.current[key]);
            result = await live.current.runMcp!(data.call, authorized);
            const receipt = result as { saved?: boolean; operationId?: string };
            if (receipt.saved && receipt.operationId)
              prior.current = { id: receipt.operationId, grants: needed };
          } catch (error) {
            failed = true;
            result =
              error instanceof StudyError
                ? error.message
                : error instanceof ZodError
                  ? error.issues.slice(0, 3).map((issue) => ({ path: issue.path, message: issue.message }))
                  : 'Could not verify the operation. Check the workspace before retrying.';
          }
          if (valid()) {
            const state = failed
              ? 'Check request'
              : (result as { replayed?: boolean })?.replayed
                ? 'Already recorded'
                : (result as { saved?: boolean })?.saved
                  ? 'Saved'
                  : data.call.args?.preview
                    ? 'Preview'
                    : 'Read';
            const event =
              new Date().toLocaleTimeString() +
              ' · ' +
              state +
              ' · ' +
              data.call.name.replace('studyflow_', '') +
              (data.call.args?.collection ? ' ' + data.call.args.collection : '');
            setActivity((previous) => [event, ...previous].slice(0, 6));
          }
          if (valid()) await send(key, 'result', { id, job: data.job, result, failed }, signal);
        }
        if (valid()) timer = window.setTimeout(poll, 600);
      } catch {
        if (!valid()) return;
        if (++failures <= 3) {
          setStatus('Connection interrupted. Retrying…');
          timer = window.setTimeout(poll, failures * 1000);
        } else stop('Relay disconnected. Check recent changes before reconnecting.');
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      void send(key, 'disconnect', { id }).catch(() => {});
    };
  }, [connection]);
  useEffect(() => {
    if (connection && epoch !== connection.epoch) stop('Workspace changed. Connect again.');
  }, [epoch, connection]);

  const [target, setTarget] = useState<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    if (app.route !== 'settings') {
      setTarget(null);
      return;
    }
    // The shell waits for the previous route's exit animation before mounting Settings.
    const observer = new MutationObserver(find);
    function find() {
      const slot = document.getElementById('mcp-settings');
      setTarget((previous) => (previous === slot ? previous : slot));
    }
    observer.observe(document.body, { subtree: true, childList: true });
    find();
    return () => observer.disconnect();
  }, [app.route]);
  if (app.route !== 'settings' || !app.runMcp || !target) return null;
  return createPortal(
    <section
      className="rounded-xl border p-4 text-sm space-y-2"
      style={{
        background: 'var(--bg-surface)',
        color: 'var(--text-primary)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold">ChatGPT MCP</h2>
        <span className="text-xs font-medium rounded-full px-3 py-1 bg-[var(--accent-soft)] text-[var(--accent)]">
          {connection ? (pin ? 'Pairing' : 'Connected') : 'Off'}
        </span>
      </div>
      <p className="text-xs text-[var(--text-muted)]">
        Connect this workspace to your ChatGPT account. Data you request passes through your HTTPS provider
        and ChatGPT. Never paste a key or pairing code into chat.
      </p>
      {connection ? (
        <div className="space-y-2">
          <p>
            In ChatGPT developer mode, create an app with this MCP URL. Choose OAuth and dynamic client
            registration, then authorize in your browser.
          </p>
          <p className="break-all select-text">{connection.url}</p>
          <button
            className="underline"
            onClick={() =>
              void navigator.clipboard
                .writeText(connection.url)
                .catch(() => setStatus('Select the URL above to copy it.'))
            }
          >
            Copy MCP URL
          </button>
          {activity.length > 0 && (
            <div>
              <strong>Recent activity</strong>
              <ul>
                {activity.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {pin && (
            <p>
              Enter this code only on your relay’s OAuth page <code className="block select-text">{pin}</code>
            </p>
          )}
          <button className="underline" onClick={() => stop('Disconnected')}>
            Disconnect ChatGPT
          </button>
        </div>
      ) : (
        <form className="space-y-2" onSubmit={connect}>
          <p className="text-xs">
            Start the relay on this PC with a trusted HTTPS origin. Forward only port 43180. Keep 43181
            private.
          </p>
          <label className="block">
            Desktop key from the relay
            <input
              className="block w-full rounded border p-2"
              required
              type="password"
              name="key"
              autoComplete="off"
            />
          </label>
          <button
            className="rounded bg-indigo-600 text-white px-3 py-2"
            disabled={busy || epoch === undefined}
          >
            Connect workspace
          </button>
        </form>
      )}
      <div className="pt-4 border-t border-[var(--border-subtle)]">
        <Access key={connection?.id ?? 'off'} grants={choices} change={change} disabled={busy} />
      </div>
      {status && <p role="status">{status}</p>}
    </section>,
    target,
  );
}
