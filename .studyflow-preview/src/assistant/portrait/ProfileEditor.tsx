import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Pencil, Plus, Shuffle, Sparkles, Trash2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PetFace } from '../components/PipChatPrimitives';
import { cleanName, faces, randomLook, readProfile } from './profile';
import './profile.css';

async function thumbnail(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx || !side) throw new Error();
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
  const data = canvas.toDataURL('image/webp', 0.88);
  if (data.length > 90000) throw new Error();
  return { id: 'custom-' + crypto.randomUUID(), src: data };
}

export function CustomizePip() {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <button type="button" className="pip-customize" onClick={() => setEditing(true)}>
        <Pencil size={15} /> Customize Pip
      </button>
      {editing && <ProfileEditor close={() => setEditing(false)} />}
    </>
  );
}

function ProfileEditor({ close }: { close: () => void }) {
  const { preferences, updatePreferences } = useApp();
  const [draft, setDraft] = useState(() => readProfile(preferences.pipProfile));
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const full = draft.custom.length >= 5;
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function choose(icon: string) {
    setError('');
    setPending('');
    setDraft(prev => ({ ...prev, icon }));
  }
  function shuffle() {
    const choices = Object.keys(faces).filter(id => id !== draft.icon);
    choose(choices[Math.floor(Math.random() * choices.length)]);
  }
  function generate(replace: boolean) {
    const id = randomLook(draft.custom.map(item => item.id));
    const keep = replace ? draft.custom.filter(item => item.id !== pending) : draft.custom;
    setDraft({ ...draft, icon: id, custom: [...keep, { id }] });
    setPending(id);
    setError('');
  }
  async function add(upload: File) {
    if (busy || full) return;
    setError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(upload.type) || upload.size > 8 * 1024 * 1024) {
      setError('Choose a PNG, JPEG or WebP up to 8 MB.');
      return;
    }
    setBusy(true);
    const url = URL.createObjectURL(upload);
    try {
      const item = await thumbnail(url);
      setPending('');
      setDraft(prev => ({ ...prev, icon: item.id, custom: [...prev.custom, item] }));
    } catch (err) {
      setError(typeof err === 'string' ? err : 'Could not load that image. Try another.');
    } finally {
      URL.revokeObjectURL(url);
      setBusy(false);
    }
  }
  const tile = (id: string, label: string) => (
    <button key={id} type="button" aria-label={label} title={label} aria-pressed={draft.icon === id}
      onClick={() => choose(id)}>
      <PetFace profile={{ ...draft, icon: id }} preview={[]} />
      {draft.icon === id && <span className="pf-check"><Check size={12} /></span>}
    </button>
  );
  return (
    <dialog ref={dialog} aria-label="Customize Pip" className="pf-dialog"
      onCancel={close} onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}>
      <form onSubmit={e => {
        e.preventDefault();
        if (busy) return;
        updatePreferences({ pipProfile: { ...draft, name: cleanName(draft.name) } });
        close();
      }}>
        <div className="pf-actions">
          <button type="button" aria-label="Cancel customization" onClick={close}><X size={19} /></button>
          <button className="pf-save" disabled={busy} type="submit">Save</button>
        </div>
        <div className="pf-preview"><PetFace profile={draft} /></div>
        <label className="pf-name">
          <input aria-label="Companion name" placeholder="Pip" maxLength={24} value={draft.name}
            onChange={e => setDraft({ ...draft, name: e.target.value })} />
          <Pencil size={16} />
        </label>
        <div className="pf-grid">
          <button type="button" disabled={busy || full} title="Upload image" aria-label="Upload image" onClick={() => file.current?.click()}><Plus size={30} /></button>
          {Object.entries(faces).map(([id, label]) => tile(id, label))}
        </div>
        <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e => {
          const image = e.target.files?.[0];
          e.target.value = '';
          if (image) void add(image);
        }} />
        <div className="pf-actions">
          <strong>Custom · {draft.custom.length}/5</strong>
          <button type="button" onClick={shuffle} disabled={busy}><Shuffle size={16} /> Shuffle</button>
        </div>
        <div className="pf-grid">
          {!full && <button type="button" disabled={busy} aria-label="Generate random avatar"
            title="Generate random avatar" onClick={() => generate(false)}>
            <Sparkles size={24} />
          </button>}
          {draft.custom.map(({ id }, i) => tile(id, 'Custom avatar ' + (i + 1)))}
        </div>
        {pending && <div className="pf-actions">
          <button type="button" disabled={busy} onClick={() => generate(true)}><Shuffle size={15} /> Try another</button>
          <button type="button" onClick={() => setPending('')}><Check size={15} /> Keep</button>
        </div>}
        {draft.custom.some(item => item.id === draft.icon) && (
          <button type="button" disabled={busy} onClick={() => {
            setPending('');
            setDraft({ ...draft, icon: 'pip', custom: draft.custom.filter(item => item.id !== draft.icon) });
          }}><Trash2 size={14} /> Remove selected avatar</button>
        )}
        <p className="pf-hint">{full ? 'Remove a custom avatar to add another.' : 'Use the sparkles to create a random avatar offline.'}</p>
        {busy && <p role="status">Preparing avatar…</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </dialog>
  );
}
