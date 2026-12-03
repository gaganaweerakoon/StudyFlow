// Mounted-test consent surface only. The real app never imports this module.
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PdfStudyProviderResponse } from '../../src/notes/pdfStudyNoteCoverage';
import type { PdfStudyRunProvider, PdfStudyRunProviderRequest } from '../../src/notes/pdfStudyNoteRun';

declare global {
  interface Window {
    __pdfConsentStage: (dto: PdfStudyRunProviderRequest) => Promise<string>;
    __pdfConsentConfirm: (stage: string) => Promise<boolean>;
    __pdfConsentRevoke: (stage: string) => Promise<void>;
  }
}

type Pending = {
  request: PdfStudyRunProviderRequest;
  stage?: string;
  signal: AbortSignal;
  consumed: boolean;
  resolve: (value: PdfStudyProviderResponse) => void;
  reject: (reason: unknown) => void;
  stopWatching: () => void;
};
export const consentTestSelection = Object.freeze([Object.freeze([2])]);

export function useSyntheticConsent() {
  const [pending, setPending] = useState<Pending>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const provider = useMemo<PdfStudyRunProvider>(() => async (request, signal) => {
    setBusy(false);
    setFeedback('');
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const current: Pending = {
        request, signal, resolve, reject, consumed: false,
        stopWatching: () => signal.removeEventListener('abort', abort),
      };
      function abort() {
        current.stopWatching();
        if (current.stage) void window.__pdfConsentRevoke(current.stage);
        setPending(previous => previous === current ? undefined : previous);
        reject(new DOMException('Current selection cancelled', 'AbortError'));
      }
      signal.addEventListener('abort', abort, {once: true});
      setPending(current);
    });
  }, []);
  const host = pending && document.querySelector('dialog[open]');
  const dismiss = () => {
    if (!pending || pending.consumed) return;
    pending.consumed = true;
    pending.stopWatching();
    setPending(undefined);
    if (pending.stage) void window.__pdfConsentRevoke(pending.stage);
    pending.reject(new Error('Consent declined'));
  };
  async function send() {
    if (!pending || pending.consumed || pending.signal.aborted) return;
    pending.consumed = true;
    setBusy(true);
    try {
      // The injected provider is only a local queue until this explicit click.
      // Even the privileged test-host staging bridge is not called before consent.
      pending.stage = await window.__pdfConsentStage(pending.request);
      pending.signal.throwIfAborted();
      if (!await window.__pdfConsentConfirm(pending.stage)) throw new Error('Confirmation rejected');
      pending.signal.throwIfAborted();
      const response = await fetch('/api/notes/pdf-study-batch', {
        method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(pending.request), signal: pending.signal,
      });
      pending.signal.throwIfAborted();
      setFeedback('Synthetic endpoint returned ' + response.status + '.');
      if (!response.ok) throw new Error('Synthetic endpoint refused the current grant');
      const result: PdfStudyProviderResponse = await response.json();
      pending.signal.throwIfAborted();
      pending.resolve(result);
    } catch (error) {
      pending.reject(error);
    } finally {
      pending.stopWatching();
      if (pending.stage) void window.__pdfConsentRevoke(pending.stage);
      setPending(previous => previous === pending ? undefined : previous);
    }
  }
  const surface = <>
    {host && pending && createPortal(<section aria-label="Synthetic upload consent">
      <h3>Confirm exactly what leaves this device</h3>
      <p>Only checked PDF viewer page 2. No original PDF, other pages, or workspace information.</p>
      <pre aria-label="Exact JSON sent to the synthetic endpoint">{JSON.stringify(pending.request)}</pre>
      <button type="button" disabled={busy} onClick={() => void send()}>Confirm and send selected text</button>
      <button type="button" disabled={busy} onClick={dismiss}>Cancel selected text send</button>
    </section>, host)}
    {feedback && <p data-testid="synthetic-endpoint-status">{feedback}</p>}
  </>;
  return {provider,surface};
}
