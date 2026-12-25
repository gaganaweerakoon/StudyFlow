import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getEditionCapabilities } from '../domain/capabilities';
import type { useAssistant } from './AssistantContext';
import { preparePipAttachment } from './documentAttachments';

type Assistant = ReturnType<typeof useAssistant>;
export type PipAction = {
  type: 'ready' | 'capture' | 'draft' | 'send' | 'remove' | 'stop' | 'expand' | 'new';
  session?: string; text?: string; id?: string; seq?: number; files?: string[];
};
export type PipView = {
  session: string; name: string; theme: string; draft: string; seq: number; busy: boolean;
  notice: string; shortcut: boolean; temporary: boolean; review: boolean; filesAllowed: boolean;
  messages: { id: string; role: 'user' | 'assistant'; text: string; filenames: string[] }[];
  files: { id: string; name: string; preview?: string }[];
};

export const desktopPip = () => getEditionCapabilities().edition === 'offline' && isTauri();
export const openPip = () => invoke<void>('open_pip_window');
export const requestCapture = () => window.dispatchEvent(new Event('studyflow-pip-snip'));

async function imageFile(bytes: ArrayBuffer) {
  if (bytes.byteLength < 8) throw Error('Incomplete screen selection.');
  const view = new DataView(bytes);
  const width = view.getUint32(0, true), height = view.getUint32(4, true);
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
  const png = await new Promise<Blob | null>(resolve => resized.toBlob(resolve, 'image/png'));
  if (!png) throw Error('Could not prepare the screenshot.');
  return new File([png], 'Screenshot.png', { type: 'image/png' });
}

// Only the main window owns the assistant, credentials, attachment bytes and
// database. The window receives a projection, never a second workspace.
export function usePipDesktop(a: Assistant, name: string) {
  const [connected, setConnected] = useState(0);
  const [shortcut, setShortcut] = useState(false);
  const [seq, setSeq] = useState(0);
  const session = useMemo(() => crypto.randomUUID(), [a.activeId]);
  const latest = useRef({ a, session });
  const capturing = useRef(false);
  const lastSeq = useRef(0);
  useLayoutEffect(() => { latest.current = { a, session }; });
  useEffect(() => {
    if (!desktopPip()) return;
    let live = true;
    const fallback = (error: unknown) => {
      if (!live) return;
      const {a} = latest.current;
      a.setPipTab('study');
      a.setPetOpen(true);
      a.setNotice(String(error));
      void invoke('focus_main_window').catch(() => {});
    };
    async function capture() {
      if (capturing.current) return;
      const {a, session} = latest.current;
      if (a.busy || a.attachments.some(f => f.kind === 'image') || !a.pipPrivacy.files) {
        a.setNotice(a.busy ? 'Wait for the reply before capturing.' :
          !a.pipPrivacy.files ? 'Enable attachments in Pip privacy settings first.' :
          'Remove the current image before capturing another.');
        return openPip().catch(fallback);
      }
      capturing.current = true;
      try {
        const bytes = await invoke<ArrayBuffer>('capture_for_pip');
        if (!bytes.byteLength || !live || session !== latest.current.session) return;
        const file = await preparePipAttachment(await imageFile(bytes), a.detail);
        const now = latest.current;
        if (!live || now.session !== session) return;
        if (now.a.busy || !now.a.pipPrivacy.files || now.a.attachments.some(f => f.kind === 'image'))
          return fallback('The composer changed. Capture again when ready.');
        now.a.setNotice('');
        now.a.setPipTab('study');
        now.a.addAttachment(file);
        await openPip();
        if (live) now.a.setPetOpen(false);
      } catch (e) { fallback(e); } finally { capturing.current = false; }
    }
    function act(action: PipAction) {
      if (!live) return;
      const { a, session } = latest.current;
      if (action.type === 'ready') {
        lastSeq.current = 0;
        setSeq(0);
        setConnected(n => n + 1);
        return;
      }
      if (action.session !== session) return;
      switch (action.type) {
        case 'expand':
          a.setPipTab('study'); a.openFullChat(); void invoke('focus_main_window'); break;
        case 'capture': void capture(); break;
        case 'stop': if (a.busy) a.stop(); break;
        case 'new': if (!a.busy && !a.draft && !a.attachments.length) a.newChat(); break;
        case 'remove': if (action.id && !a.busy) a.removeAttachment(action.id); break;
        case 'draft':
          if (!a.busy && typeof action.text === 'string' && action.seq && action.seq > lastSeq.current) {
            lastSeq.current = action.seq;
            setSeq(action.seq);
            a.setDraft(action.text);
          }
          break;
        case 'send':
          if (a.busy || a.cooldown || (a.attachments.length && !a.pipPrivacy.files) || action.text !== a.draft || action.seq !== lastSeq.current ||
              JSON.stringify(action.files) !== JSON.stringify(a.attachments.map(f => f.id))) return;
          if (a.pipPrivacy.confirmBeforeSend) {
            a.setPipTab('study');
            void invoke('focus_main_window').catch(() => {});
          }
          void a.send();
          break;
      }
    }
    void invoke<boolean>('pip_shortcut_available').then(ok => { if (live) setShortcut(ok); }).catch(() => {});
    window.addEventListener('studyflow-pip-snip', capture);
    const subscriptions = [
      listen('pip-capture', () => { if (live) void capture(); }, {target:'main'}),
      listen<PipAction>('pip-action', e => act(e.payload), {target:'main'}),
      listen('pip-closed', () => { if (live) setConnected(0); }, {target:'main'}),
    ];
    return () => {
      live = false;
      window.removeEventListener('studyflow-pip-snip', capture);
      subscriptions.forEach(p => void p.then(off => off()).catch(() => {}));
      void invoke('pip_view', {view:null}).catch(() => {});
    };
  }, []);
  // Avoid transferring a full-size screenshot on each keystroke.
  const files = useMemo(() => a.attachments.map(f => ({ id:f.id, name:f.name })), [a.attachments]);
  useEffect(() => {
    if (!connected) { setPreview(undefined); return; }
    const image = a.attachments.find(f => f.image);
    if (image?.image) {
      const source = new Image();
      source.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 240 / Math.max(source.width, source.height));
        canvas.width = Math.max(1,Math.round(source.width*scale));
        canvas.height = Math.max(1,Math.round(source.height*scale));
        canvas.getContext('2d')?.drawImage(source,0,0,canvas.width,canvas.height);
        setPreview({id:image.id, data:canvas.toDataURL()});
      };
      source.src = 'data:' + image.image.mime + ';base64,' + image.image.base64;
      return () => { source.onload = null; };
    }
    setPreview(undefined);
  }, [connected, a.attachments]);
  const [preview,setPreview] = useState<{id:string; data:string}>();
  useEffect(() => {
    if (!connected) return;
    const view: PipView = {
      session, seq, name, theme: document.documentElement.dataset.theme || 'light',
      draft: a.draft, busy: a.busy, notice: a.notice || a.failedAttempts.filter(f => f.conversationId === a.activeId).at(-1)?.errorMessage || '', shortcut,
      temporary: !!a.active.temporary, review: !!a.pipPrivacy.confirmBeforeSend,
      filesAllowed: !!a.pipPrivacy.files,
      messages: a.active.messages.slice(-48).map(m => ({
        id:m.id, role:m.role, text:m.text || m.errorMessage || '',
        filenames:m.attachments?.map(f=>f.name) ?? (m.attachment ? [m.attachment] : []),
      })),
      files: files.map(f => f.id === preview?.id ? {...f, preview:preview.data} : f),
    };
    void invoke('pip_view', {view}).catch(() => setConnected(0));
  }, [connected, session, seq, name, a.draft, a.busy, a.notice, a.failedAttempts, shortcut, a.active, files, preview, a.pipPrivacy.confirmBeforeSend, a.pipPrivacy.files]);
}
