import React, { useRef, useState } from 'react';
const images = import.meta.glob('./guide/*.jpg', { eager: true, import: 'default', query: '?url' }) as Record<
  string,
  string
>;
const steps = [
  [
    'setup',
    'Set up the relay',
    'You need a dedicated HTTPS address that forwards all paths to http://127.0.0.1:43180 on this PC. Never forward 43181. An address alone does not create forwarding. Enter the origin without /mcp, choose Start the included relay and select Connect workspace. If a relay is already running, choose Use a running relay and enter its desktop key.',
  ],
  [
    'pair',
    'Add StudyFlow to ChatGPT',
    'Choose Copy MCP URL. In ChatGPT Plugins, select + and Add custom MCP server. Name it StudyFlow, paste the full URL ending in /mcp, choose OAuth and dynamic client registration, review the warning and create the plugin. If this option is missing, check developer mode and workspace permissions.',
  ],
  [
    'authorize',
    'Authorize on your own site',
    'Verify the address in the browser before entering the one-time code from StudyFlow. Only continue if you started the connection yourself. Select Allow workspace access.',
  ],
  [
    'connected',
    'Check access',
    'Check for Connected, then select StudyFlow in ChatGPT and ask “List my subjects without changing anything.” Never send codes or keys in chat.',
  ],
  [
    'confirm',
    'Choose permissions',
    'Start with read-only access. Turn on Private notes only if you want ChatGPT to read them. To write one note, also enable Edit study records. Review each warning and choose Enable for this connection or Cancel. Disconnect ChatGPT to revoke the session and clear all switches.',
  ],
];
export function Guide() {
  const modal = useRef<HTMLDialogElement>(null);
  const [i, setI] = useState(0);
  const [image, title, body] = steps[i];
  return (
    <>
      <button
        type="button"
        className="text-xs font-semibold text-[var(--accent)] underline underline-offset-4"
        onClick={() => {
          setI(0);
          modal.current?.showModal();
        }}
      >
        View screenshot guide
      </button>
      <dialog
        ref={modal}
        aria-labelledby="guide-title"
        className="m-auto w-[min(94vw,820px)] max-h-[92vh] overflow-auto rounded-2xl p-5 shadow-xl backdrop:bg-black/50 bg-[var(--bg-surface)] text-[var(--text-primary)]"
      >
        <div className="flex justify-between text-xs text-[var(--text-muted)]">
          <span>CHATGPT MCP · STEP {i + 1} OF 5</span>
          <button type="button" onClick={() => modal.current?.close()}>
            Close guide
          </button>
        </div>
        <h3 id="guide-title" className="text-lg font-semibold mt-3">
          {title}
        </h3>
        <p className="my-3 leading-relaxed">{body}</p>
        {i === 0 && (
          <details className="my-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2">
            <summary className="cursor-pointer font-medium">
              How do I get an HTTPS address for a test?
            </summary>
            <p className="mt-2">
              If you trust Cloudflare and have cloudflared installed, open PowerShell on this PC and run the
              following command. This makes the relay publicly reachable through Cloudflare. Use a disposable
              workspace.
            </p>
            <code className="block my-2 break-all select-all">
              cloudflared tunnel --url http://127.0.0.1:43180
            </code>
            <p>
              Copy the generated https://…trycloudflare.com address into StudyFlow. Keep PowerShell open until
              you disconnect, then press Ctrl+C there. The address changes on restart. For regular use,
              configure a stable HTTPS address with your provider.
            </p>
          </details>
        )}
        {i === 1 && (
          <details className="my-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2">
            <summary className="cursor-pointer font-medium">The server cannot be found</summary>
            <p className="mt-2">
              Keep StudyFlow and your tunnel running. Open your own HTTPS address with{' '}
              <code className="break-all">/.well-known/oauth-authorization-server</code> added to the end.
              Check for an issuer matching your address. If this fails, check forwarding for all paths. If the
              address changed, update the plugin and authorize again.
            </p>
          </details>
        )}
        {images['./guide/' + image + '.jpg'] && (
          <img
            className="mx-auto max-h-[48vh] rounded-lg border border-[var(--border-subtle)]"
            src={images['./guide/' + image + '.jpg']}
            alt={title + ' in StudyFlow'}
          />
        )}
        <div className="flex justify-between mt-4">
          <button type="button" disabled={!i} className="disabled:opacity-40" onClick={() => setI(i - 1)}>
            Previous
          </button>
          <button
            type="button"
            className="rounded-lg bg-[var(--accent)] text-white px-4 py-2"
            onClick={() => (i === 4 ? modal.current?.close() : setI(i + 1))}
          >
            {i === 4 ? 'Done' : 'Next'}
          </button>
        </div>
      </dialog>
    </>
  );
}
