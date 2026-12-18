import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ZodError } from 'zod';
import { useApp } from '../context/AppContext';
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
    async function poll() {
      if (!valid()) return stop('Workspace changed. Connect again.');
      try {
        const data = await send(key, 'poll', { id }, signal);
        if (!valid()) return;
        if (data.authorized) setPin('');
        if (data.job) {
          let result: unknown,
            failed = false;
          try {
            const authorized = () => valid() && Date.now() < data.expires;
            result = await live.current.runMcp!(data.call, authorized);
          } catch (error) {
            failed = true;
            result =
              error instanceof StudyError
                ? error.message
                : error instanceof ZodError
                  ? error.issues.slice(0, 3).map((issue) => ({ path: issue.path, message: issue.message }))
                  : 'Could not verify the operation. Check the workspace before retrying.';
          }
          if (valid()) await send(key, 'result', { id, job: data.job, result, failed }, signal);
        }
        if (valid()) timer = window.setTimeout(poll, 600);
      } catch {
        if (!signal.aborted) stop('Relay disconnected. Check recent changes before reconnecting.');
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
      if (slot) {
        setTarget(slot);
        observer.disconnect();
      }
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
      <details open={!!connection}>
        <summary className="cursor-pointer font-semibold">
          ChatGPT {connection ? (pin ? '· Pairing' : '· Connected') : '· Connect'}
        </summary>
        <p className="my-2">
          Allow ChatGPT to read, edit and delete study records, including private notes, until disconnected.
          Keep this app and your relay running.
        </p>
        {connection ? (
          <div className="space-y-2">
            <p className="break-all select-text">{connection.url}</p>
            {pin && (
              <p>
                Enter this code only on your relay’s OAuth page{' '}
                <code className="block select-text">{pin}</code>
              </p>
            )}
            <button className="underline" onClick={() => stop('Disconnected')}>
              Disconnect ChatGPT
            </button>
          </div>
        ) : (
          <form className="space-y-2" onSubmit={connect}>
            <label>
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
      </details>
      {status && <p role="status">{status}</p>}
    </section>,
    target,
  );
}
