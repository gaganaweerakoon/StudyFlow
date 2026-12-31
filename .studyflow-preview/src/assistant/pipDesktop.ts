import { closePip, openPip, releasePip } from './window/host';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getEditionCapabilities } from '../domain/capabilities';
import type { useAssistant } from './AssistantContext';
import { preparePipAttachment } from './documentAttachments';

type Assistant = ReturnType<typeof useAssistant>;
export const desktopPip = () => getEditionCapabilities().edition === 'offline' && isTauri();
export { openPip } from './window/host';
export const requestCapture = () => window.dispatchEvent(new Event('studyflow-pip-snip'));

async function imageFile(bytes: ArrayBuffer) {
  if (bytes.byteLength < 8) throw Error('Incomplete screen selection.');
  const view = new DataView(bytes);
  const width = view.getUint32(0, true),
    height = view.getUint32(4, true);
  if (
    !width ||
    !height ||
    width * height > 34_000_000 ||
    8 + width * height * 4 !== bytes.byteLength
  )
    throw Error('Invalid screen selection.');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Screen capture is unavailable.');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes, 8), width, height), 0, 0);
  const resized = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(width, height));
  resized.width = Math.max(1, Math.round(width * scale));
  resized.height = Math.max(1, Math.round(height * scale));
  const dest = resized.getContext('2d');
  if (!dest) throw Error('Screen capture is unavailable.');
  dest.drawImage(canvas, 0, 0, resized.width, resized.height);
  canvas.width = 0;
  const png = await new Promise<Blob | null>((resolve) => resized.toBlob(resolve, 'image/png'));
  if (!png) throw Error('Could not prepare the screenshot.');
  return new File([png], 'Screenshot.png', { type: 'image/png' });
}

type Support = { supported: boolean; shortcut: boolean };
export function captureSupport(update: (next: Support) => void) {
  let live = true;
  let registered: boolean | undefined;
  let supported = false;
  const subscription = listen<boolean>(
    'pip-shortcut',
    (e) => {
      registered = e.payload;
      if (live) update({ supported, shortcut: registered });
    },
    { target: 'main' },
  );
  void Promise.all([
    invoke<boolean>('pip_capture_supported').catch(() => false),
    invoke<boolean>('pip_shortcut_available').catch(() => false),
  ]).then(([available, shortcut]) => {
    supported = available === true;
    if (live) update({ supported, shortcut: registered ?? !!shortcut });
  });
  return () => {
    live = false;
    void subscription.then((off) => off()).catch(() => {});
  };
}

export function usePipDesktop(a: Assistant, _name: string, _reduced: boolean) {
  const [support, setSupport] = useState<Support>({ supported: false, shortcut: false });
  const filesAllowed = !!a.pipPrivacy.files;
  // Identity changes invalidate even a crop already being decoded.
  const token = useMemo(
    () => ({}),
    [
      a.activeId,
      a.active.temporary,
      a.busy,
      a.attachments,
      a.draft,
      a.active.messages,
      a.detail,
      a.includeContext,
      JSON.stringify(a.pipPrivacy),
    ],
  );
  const latest = useRef({ a, token, support });
  const captureToken = useRef<object | null>(null);
  function cancelCapture() {
    if (!captureToken.current) return;
    captureToken.current = null;
    void invoke('cancel_pip_capture').catch(() => {});
  }
  useLayoutEffect(() => {
    if (latest.current.token !== token) cancelCapture();
    latest.current = { a, token, support };
    if (desktopPip() && !filesAllowed && a.attachments.length) a.clearAttachments();
  });

  useLayoutEffect(() => {
    if (!desktopPip()) return;
    let live = true;
    const unsubscribe = captureSupport(setSupport);
    const fallback = () => {
      if (!live) return;
      const { a } = latest.current;
      a.setPipTab('study');
      a.setPetOpen(true);
      a.setNotice('Could not open Pip. Continue here in StudyFlow.');
      void invoke('focus_main_window').catch(() => {});
    };
    async function capture() {
      if (!live || captureToken.current) return;
      const { a, token, support } = latest.current;
      const reason = !support.supported
        ? 'Screen capture requires Windows.'
        : a.busy
          ? 'Wait for the reply before capturing.'
          : !a.pipPrivacy.files
            ? 'Enable attachments in Pip privacy settings first.'
            : a.attachments.some((f) => f.kind === 'image')
              ? 'Remove the current image before capturing another.'
              : '';
      if (reason) {
        a.setNotice(reason);
        return openPip().catch(fallback);
      }
      const attempt = {};
      captureToken.current = attempt;
      const valid = () =>
        live && captureToken.current === attempt && latest.current.token === token;
      try {
        const bytes = await invoke<ArrayBuffer>('capture_for_pip');
        if (!valid() || !bytes.byteLength) return;
        const file = await imageFile(bytes);
        if (!valid()) return;
        const attachment = await preparePipAttachment(file, a.detail);
        if (!valid()) return;
        const now = latest.current.a;
        if (now.busy || !now.pipPrivacy.files || now.attachments.some((f) => f.image)) return;
        now.setNotice('');
        now.setPipTab('study');
        now.addAttachment(attachment);
        if (!(await openPip().then(() => true, fallback))) return;
        if (live) now.setPetOpen(false);
      } catch {
        if (!valid()) return;
        const reason = 'Capture failed. Try a smaller area or attach an image.';
        a.setNotice(reason);
        await openPip().catch(fallback);
      } finally {
        if (captureToken.current === attempt) {
          captureToken.current = null;
        }
      }
    }
    window.addEventListener('studyflow-pip-snip', capture);
    window.addEventListener('studyflow-pip-closed', cancelCapture);
    const subscriptions = [
      listen(
        'pip-open',
        () => {
          if (live) void openPip().catch(fallback);
        },
        { target: 'main' },
      ),
      listen('pip-capture', () => void capture(), { target: 'main' }),
      listen<number>(
        'pip-closed',
        ({ payload }) => {
          if (live) releasePip(payload);
        },
        { target: 'main' },
      ),
    ];
    return () => {
      live = false;
      unsubscribe();
      cancelCapture();
      closePip();
      window.removeEventListener('studyflow-pip-snip', capture);
      window.removeEventListener('studyflow-pip-closed', cancelCapture);
      subscriptions.forEach((p) => void p.then((off) => off()).catch(() => {}));
    };
  }, []);
}
