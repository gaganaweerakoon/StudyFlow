import React, { useRef, useState } from 'react';
import { permissions, names, type Permission, defaults } from './permissions';

export function Access({
  grants,
  change,
  disabled,
}: {
  grants: ReturnType<typeof defaults>;
  change: (key: Permission, on: boolean) => void;
  disabled: boolean;
}) {
  const [pending, setPending] = useState<Permission>();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <div className="space-y-1">
        <h3 className="font-semibold">Access for this connection</h3>
        <p className="text-xs text-[var(--text-muted)]">
          {disabled && 'Connect and authorize first. '}By default ChatGPT can read study records except
          private notes and folders. Extra permissions reset on disconnect. Turning a permission off blocks
          new requests. A save already in progress may finish.
        </p>
      </div>
      <div className="divide-y divide-[var(--border-subtle)]">
        {names.map((key) => (
          <label key={key} className="flex items-center justify-between gap-4 py-3">
            <span>
              <span className="block font-medium">{permissions[key][0]}</span>
              <span className="block text-xs text-[var(--text-muted)]">{permissions[key][1]}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={permissions[key][0]}
              className="relative cursor-pointer disabled:cursor-not-allowed appearance-none h-5 w-9 shrink-0 rounded-full bg-slate-400 checked:bg-[var(--accent)] after:content-[''] after:absolute after:h-4 after:w-4 after:left-0.5 after:top-0.5 after:rounded-full after:bg-white checked:after:translate-x-4 focus-visible:outline-2"
              disabled={disabled}
              checked={grants[key]}
              onChange={(e) => {
                if (!e.target.checked) change(key, false);
                else {
                  setPending(key);
                  dialog.current?.showModal();
                }
              }}
            />
          </label>
        ))}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="mcp-risk"
        className="m-auto max-w-sm rounded-2xl p-6 shadow-lg backdrop:bg-black/50 bg-[var(--bg-surface)] text-[var(--text-primary)]"
        onClose={() => setPending(undefined)}
      >
        {pending && (
          <>
            <h3 id="mcp-risk" className="font-semibold text-base">
              Enable {permissions[pending][0].toLowerCase()}?
            </h3>
            <p className="mt-3 mb-5">{permissions[pending][1]}</p>
            <div className="flex justify-end gap-4">
              <button autoFocus type="button" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg bg-[var(--accent)] text-white px-3 py-2"
                onClick={() => {
                  if (!disabled) change(pending, true);
                  dialog.current?.close();
                }}
              >
                Enable for this connection
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
