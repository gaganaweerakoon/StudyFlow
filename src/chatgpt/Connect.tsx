import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useApp } from '../context/AppContext';
import { saveDraft, snapshot } from './bridge';
import { loadAddon, cacheName } from './download';
import config from './config.json';

const messages = {
  checking: 'Checking this PC…',
  ready: 'Optional download',
  downloading: 'Verifying add-on…',
  connecting: 'Connecting…',
  reconnecting: 'Connection interrupted. Retrying automatically…',
  pair: 'Ready to pair',
  expired: 'Code expired. Disconnect and try again.',
  authorizing: 'Finishing setup in ChatGPT…',
  linked: 'Connected on this PC',
  failed: 'Could not load the connection. Check your internet and try again.',
  blocked: 'Could not access Windows Credential Manager. Try again.',
  removing: 'Removing connection…',
};
type Connection = { state: keyof typeof messages; code?: string; expires?: number; write?: boolean };
const Context = createContext<null | {
  status: Connection;
  connect: (write?: boolean) => void;
  disconnect: () => Promise<void>;
}>(null);

export function ChatGPTProvider({ children }: { children: React.ReactNode }) {
  const app = useApp();
  const latest = useRef(app);
  latest.current = app;
  const [status, set] = useState<Connection>({ state: 'checking' });
  const worker = useRef<Worker | null>(null);
  const generation = useRef(0);
  const paired = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  function device(action: string, write?: boolean) {
    const next = queue.current.then(() => invoke<string | null>('chatgpt_device', { action, write }));
    queue.current = next.catch(() => null);
    return next;
  }
  function stop(revoke = false) {
    generation.current++;
    paired.current = false;
    const old = worker.current;
    worker.current = null;
    if (revoke && old) {
      old.postMessage({ disconnect: true });
      setTimeout(() => old.terminate(), 500);
    } else old?.terminate();
  }
  async function disconnect() {
    stop(true);
    set({ state: 'removing' });
    try {
      await device('forget');
      await caches.delete(cacheName).catch(() => false);
      set({ state: 'ready' });
    } catch {
      set({ state: 'blocked' });
      throw Error('Could not remove ChatGPT access. Retry before replacing your workspace.');
    }
  }
  async function connect(write?: boolean) {
    stop();
    const gen = generation.current;
    const epoch = latest.current.getTaskWorkspaceEpoch();
    const current = () => generation.current === gen;
    const active = () => current() && epoch !== undefined && latest.current.getTaskWorkspaceEpoch() === epoch;
    set({ state: write === undefined ? 'checking' : 'downloading' });
    try {
      const stored = write === undefined ? await device('read') : undefined;
      if (!active()) return;
      if (stored === null) return set({ state: 'ready' });
      set({ state: 'downloading' });
      const addon = await loadAddon();
      if (!active()) {
        addon.terminate();
        return;
      }
      worker.current = addon;
      const entry = stored ?? (await device('pair', write));
      if (!active()) return;
      if (!entry || !/^[rw][0-9a-f]{64}$/.test(entry)) throw Error();
      const writable = entry.startsWith('w');
      addon.onerror = () => {
        if (current()) {
          stop();
          set({ state: 'failed' });
        }
      };
      addon.onmessage = async ({ data }) => {
        if (!active()) return;
        if (data.state) {
          paired.current = data.state === 'linked';
          set({ ...data, write: writable });
          if (data.state === 'pair')
            setTimeout(
              () => {
                if (active()) set((prev) => (prev.state === 'pair' ? { state: 'expired' } : prev));
              },
              Math.max(0, data.expires - Date.now()),
            );
          return;
        }
        const { id, note, expires, name, date } = data;
        const permitted = () => paired.current && active() && Date.now() < expires;
        if (!permitted()) return;
        try {
          if (!note) addon.postMessage({ id, snapshot: snapshot(latest.current, name, date) });
          else {
            const result = await saveDraft(latest.current, note, () => writable && permitted());
            if (permitted()) addon.postMessage({ id, result });
          }
        } catch {
          if (permitted()) addon.postMessage({ id, result: { error: 'Check the workspace on your PC.' } });
        }
      };
      addon.postMessage({ start: { origin: config.origin, key: entry.slice(1), write: writable } });
    } catch {
      if (current()) {
        stop();
        set({ state: 'failed' });
      }
    }
  }
  useEffect(() => {
    if (!config.origin || !window.offlineHost) return;
    const workspace = window.offlineHost.workspace;
    workspace.beforeWorkspaceReplacement = async () => {
      // Never carry grants across an import or reset.
      if (!worker.current && !(await device('read'))) return;
      await disconnect();
    };
    void connect();
    return () => {
      stop();
      delete workspace.beforeWorkspaceReplacement;
    };
  }, []);
  return (
    <Context.Provider value={config.origin ? { status, connect, disconnect } : null}>
      {children}
    </Context.Provider>
  );
}

export function ChatGPTSettings() {
  const connection = useContext(Context);
  const [write, allow] = useState(false);
  const [copied, copy] = useState(false);
  if (!connection) return null;
  const { status, connect, disconnect } = connection;
  const state = status.state;
  const action =
    'rounded-lg px-3 py-2 text-sm font-semibold border border-[var(--border-subtle)] hover:underline';
  return (
    <section
      className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-3"
      aria-label="ChatGPT connection"
    >
      <h3 className="font-semibold">ChatGPT</h3>
      <p role="status" className="text-sm">
        {messages[state]}
      </p>
      {state === 'ready' && (
        <>
          <p className="text-sm">
            Ask ChatGPT about subjects, exam dates, progress, study sessions, open tasks and focus time.
            Requested information travels through the StudyFlow relay to ChatGPT. Existing notes and files
            stay private.
          </p>
          <label className="flex gap-2 text-sm">
            <input type="checkbox" checked={write} onChange={(e) => allow(e.target.checked)} />
            Also allow ChatGPT to save new notes
          </label>
          <button
            className={action}
            onClick={() => {
              copy(false);
              connect(write);
            }}
          >
            Download &amp; connect · {Math.ceil(config.size / 1024)} KB
          </button>
        </>
      )}
      {state === 'pair' && (
        <>
          <p className="text-sm">
            In ChatGPT, open Plugins → StudyFlow → Connect. Paste this five-minute code only on the connection
            page. Never send it in chat.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="select-all">{status.code}</code>
            <button
              className={action}
              onClick={() =>
                navigator.clipboard.writeText(status.code!).then(
                  () => copy(true),
                  () => copy(false),
                )
              }
            >
              {copied ? 'Copied' : 'Copy code'}
            </button>
            <button
              className={action}
              onClick={() => void invoke('open_note_link', { url: 'https://chatgpt.com/plugins' })}
            >
              Open ChatGPT
            </button>
          </div>
        </>
      )}
      {state === 'linked' && (
        <p className="text-sm">
          Keep StudyFlow open, even minimized. Ask “@StudyFlow what’s due this week?”{' '}
          {status.write ? 'ChatGPT can also create notes.' : 'Read-only access.'}
        </p>
      )}
      {['failed', 'blocked'].includes(state) && (
        <button className={action} onClick={() => connect()}>
          Retry
        </button>
      )}
      {!['ready', 'removing', 'checking', 'downloading'].includes(state) && (
        <button
          className={action}
          onClick={() => {
            allow(false);
            void disconnect().catch(() => {});
          }}
        >
          Disconnect &amp; remove
        </button>
      )}
    </section>
  );
}
