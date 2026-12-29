import { WindowLink, draftLimit, transcript, type PipAction, type PipView } from './window/protocol';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getEditionCapabilities } from '../domain/capabilities';
import type { useAssistant } from './AssistantContext';
import { preparePipAttachment } from './documentAttachments';

type Assistant = ReturnType<typeof useAssistant>;
export const desktopPip = () => getEditionCapabilities().edition === 'offline' && isTauri();
export const openPip = () => invoke<void>('open_pip_window');
export const requestCapture = () => window.dispatchEvent(new Event('studyflow-pip-snip'));

async function imageFile(bytes: ArrayBuffer) {
  if (bytes.byteLength < 8) throw Error('Incomplete screen selection.');
  const view = new DataView(bytes);
  const width = view.getUint32(0, true),
    height = view.getUint32(4, true);
  if (!width || !height || width * height > 34_000_000 || 8 + width * height * 4 !== bytes.byteLength)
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

function useThumbnail(image: Assistant['attachments'][number] | undefined, session: string) {
  const [preview, setPreview] = useState<{ session: string; id: string; data: string }>();
  useLayoutEffect(() => {
    setPreview(undefined);
    if (!image?.image) return;
    const source = new Image();
    source.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 480 / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      setPreview({ session, id: image.id, data: canvas.toDataURL('image/jpeg', 0.85) });
    };
    source.src = 'data:' + image.image.mime + ';base64,' + image.image.base64;
    return () => {
      source.onload = null;
      source.removeAttribute('src');
    };
  }, [image, session]);
  return preview && preview.session === session && preview.id === image?.id ? preview : undefined;
}

const focusMain = () => void invoke('focus_main_window').catch(() => {});
const publish = (view: unknown) => void invoke('pip_view', { view }).catch(() => {});

function requiresReview(a: Assistant) {
  return (
    !!a.pipPrivacy.confirmBeforeSend ||
    (!a.draft.trim() && a.attachments.length === 1 && !!a.attachments[0].image)
  );
}

export function usePipDesktop(a: Assistant, name: string, reduced: boolean) {
  const [owner] = useState(() => (desktopPip() ? crypto.randomUUID() : ''));
  const [link] = useState(() => new WindowLink());
  const [support, setSupport] = useState<Support>({ supported: false, shortcut: false });
  const [connected, refresh] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const filesAllowed = !!a.pipPrivacy.files;
  const policy = JSON.stringify(a.pipPrivacy);
  // The keyed AssistantProvider also unmounts this bridge on account/workspace reset.
  const session = useMemo(
    () => (desktopPip() ? crypto.randomUUID() : ''),
    [a.activeId, a.active.temporary, policy, a.includeContext],
  );
  const token = useMemo(
    () => ({}),
    [session, a.busy, a.attachments, a.draft, a.active.messages, a.detail],
  );
  const latest = useRef({ a, session, token, support });
  const captureToken = useRef<object | null>(null);
  const thumbnail = useThumbnail(
    filesAllowed && link.client ? a.attachments.find((f) => f.image) : undefined,
    session,
  );
  const current = useRef<PipView | null>(null);
  const authorized = (
    a as Assistant & {
      windowMessages?: ReadonlyArray<{ id: string; role: 'user' | 'assistant'; text: string }>;
    }
  ).windowMessages;
  const theme = document.documentElement.dataset.theme || 'light';
  const failed = a.failedAttempts.filter((f) => f.conversationId === a.activeId).at(-1);
  const notice = a.notice
    ? 'Check StudyFlow for a message from Pip.'
    : failed
      ? 'Pip could not finish. Open StudyFlow to review or retry.'
      : '';

  function cancelCapture() {
    if (!captureToken.current) return;
    captureToken.current = null;
    setCapturing(false);
    void invoke('cancel_pip_capture').catch(() => {});
  }

  useLayoutEffect(() => {
    if (latest.current.token !== token) {
      cancelCapture();
      setFeedback('');
    }
    latest.current = { a, session, token, support };
    if (desktopPip() && !filesAllowed && a.attachments.length) a.clearAttachments();
  });

  useLayoutEffect(() => {
    if (!desktopPip()) return;
    let live = true;
    const update = () => refresh((n) => n + 1);
    const unsubscribe = captureSupport(setSupport);
    const fallback = () => {
      if (!live) return;
      const { a } = latest.current;
      a.setPipTab('study');
      a.setPetOpen(true);
      a.setNotice('Could not open Pip. Continue here in StudyFlow.');
      focusMain();
    };
    async function capture() {
      if (!live || captureToken.current) return;
      const { a, token, support, session: sessionAtCapture } = latest.current;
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
        setFeedback(reason);
        a.setNotice(reason);
        return openPip().catch(fallback);
      }
      const attempt = {};
      captureToken.current = attempt;
      setCapturing(true);
      setFeedback('');
      const valid = () => live && captureToken.current === attempt && latest.current.token === token;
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
        if (live && latest.current.session === sessionAtCapture) now.setPetOpen(false);
      } catch {
        if (!valid()) return;
        const reason = 'Capture failed. Try a smaller area or attach an image.';
        setFeedback(reason);
        a.setNotice(reason);
        await openPip().catch(fallback);
      } finally {
        if (captureToken.current === attempt) {
          captureToken.current = null;
          setCapturing(false);
        }
      }
    }
    function act(action: PipAction) {
      if (!live || !action) return;
      const { a, session } = latest.current;
      if (action.type === 'ready') {
        if (action.owner && action.owner !== owner) {
          publish({ instance: action.instance, client: action.client, reset: true });
          return;
        }
        const previous = link.client;
        if (!link.connect(action)) return;
        if (previous !== link.client || !current.current) {
          if (previous && previous !== link.client) cancelCapture();
          update();
        } else if (action.revision === current.current.revision) {
          publish({ instance: link.instance, client: link.client, alive: true });
        } else publish(current.current);
        return;
      }
      if (!link.accept(action, session)) return;
      update();
      if (action.type === 'expand') {
        a.setPipTab('study');
        a.openFullChat();
        focusMain();
        return;
      }
      if (action.type === 'stop') {
        if (a.busy) a.stop();
        return;
      }
      if (a.busy || captureToken.current || a.draft.length > draftLimit) return;
      switch (action.type) {
        case 'capture':
          void capture();
          break;
        case 'new':
          if (!a.draft && !a.attachments.length) a.newChat();
          break;
        case 'remove':
          if (a.attachments.some((f) => f.id === action.id)) a.removeAttachment(action.id);
          break;
        case 'draft':
          if (typeof action.text === 'string' && action.text.length <= draftLimit)
            a.setDraft(action.text);
          break;
        case 'send':
          if (
            a.cooldown ||
            (a.attachments.length && !a.pipPrivacy.files) ||
            a.attachments.some(
              (f) => f.image && !current.current?.files.some((sent) => sent.id === f.id && sent.preview),
            ) ||
            (!a.draft.trim() && !a.attachments.length) ||
            action.text !== a.draft ||
            JSON.stringify(action.files) !== JSON.stringify(a.attachments.map((f) => f.id))
          )
            return;
          // Even without the optional preview, legacy online turns can open a
          // confirmation synchronously. Restore the owner before entering send.
          const expected = latest.current.token;
          a.setPipTab('study');
          void invoke('focus_main_window').then(
            () => {
              const now = latest.current;
              if (
                !live ||
                link.client !== action.client ||
                link.seq !== action.seq ||
                expected !== now.token ||
                captureToken.current ||
                now.a.busy
              )
                return;
              void now.a.send();
            },
            () => {
              if (live && latest.current.token === expected) {
                setFeedback('Open StudyFlow to review and send your question.');
              }
            },
          );
      }
    }
    window.addEventListener('studyflow-pip-snip', capture);
    const subscriptions = [
      listen('pip-capture', () => void capture(), { target: 'main' }),
      listen<PipAction>('pip-action', (e) => act(e.payload), { target: 'main' }),
      listen<number>(
        'pip-closed',
        (e) => {
          if (live && link.close(e.payload)) {
            current.current = null;
            cancelCapture();
            update();
          }
        },
        { target: 'main' },
      ),
    ];
    return () => {
      live = false;
      unsubscribe();
      cancelCapture();
      window.removeEventListener('studyflow-pip-snip', capture);
      subscriptions.forEach((p) => void p.then((off) => off()).catch(() => {}));
      if (link.client) publish({ instance: link.instance, client: link.client, reset: true });
      current.current = null;
      link.close();
    };
  }, [link, owner]);

  useLayoutEffect(() => {
    if (!link.client) return;
    const locked = a.draft.length > draftLimit;
    const messages = transcript(
      authorized,
      a.includeContext && a.pipPrivacy.history,
      a.active.temporary,
    );
    const last = a.active.messages.at(-1);
    const view: PipView = {
      instance: link.instance,
      owner,
      reduced,
      client: link.client,
      revision: link.revision,
      seq: link.seq,
      session,
      name,
      theme,
      draft: locked ? '' : a.draft,
      busy: a.busy,
      locked,
      capturing,
      notice: locked ? 'Continue your long draft in StudyFlow.' : feedback || notice,
      ...support,
      temporary: !!a.active.temporary,
      review: requiresReview(a),
      filesAllowed,
      messages,
      openReply: !a.busy && last?.role === 'assistant' && !messages.some((m) => m.id === last.id),
      files: filesAllowed
        ? a.attachments.map((f) => ({
            id: f.id,
            name: f.name.slice(0, 160),
            image: !!f.image,
            preview: f.id === thumbnail?.id ? thumbnail.data : undefined,
          }))
        : [],
    };
    // The controller rebuilds windowMessages on unrelated workspace ticks.
    // Do not invalidate in-flight edits unless visible state actually changes.
    if (current.current && JSON.stringify(current.current) === JSON.stringify(view)) return;
    view.revision = ++link.revision;
    current.current = view;
    publish(view);
  }, [
    connected,
    owner,
    reduced,
    session,
    name,
    theme,
    a.draft,
    a.busy,
    capturing,
    feedback,
    notice,
    support,
    authorized,
    a.active.messages,
    a.attachments,
    thumbnail,
    filesAllowed,
    link,
  ]);
}
