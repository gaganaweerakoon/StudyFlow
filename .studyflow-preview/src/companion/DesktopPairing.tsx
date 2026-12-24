import {PairDialog,useSharedTimer} from '../../../src/companion/LivePairing';
import {ReviewSurface,SyncStatus} from '../../../src/companion/Review';
import { watchWorkspace } from '../../../src/companion/desktopExchange';
import { lastSyncLabel } from '../components/shell/statusLabels';
import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { QrCode, Smartphone } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function LocalWorkspaceSync(){
  const {confirmCompanionSnapshot}=useApp();
  const {companionWorkspace,commitCompanionRecords,companionRevision}=useApp();
  const app=useApp();
  const focus=useSharedTimer(app);
  const current={focus,snapshot:companionWorkspace,commit:commitCompanionRecords,get revision(){return companionRevision()},save:confirmCompanionSnapshot};
  const host=useRef(current);
  host.current=current;
  useEffect(()=>{
    if(!isTauri())return;
    return watchWorkspace(()=>host.current);
  },[]);
  return isTauri()?<ReviewSurface/>:null;
}

interface LinkStatus { workspace?:boolean; online?:boolean; candidate?: {name:string;code:string}; pc: string; phone: string | null; lastSync: number | null }
interface Invitation { qr: string; seconds: number }

export function DesktopPairing() {
  const {focusHistory,takePhoneHandoff}=useApp();
  const {confirmCompanionSnapshot}=useApp();
  const [link, setLink] = useState<LinkStatus>();
  const [qr, setQr] = useState<Invitation>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = () => void invoke<LinkStatus>('local_companion', { action: 'status' }).then(result => {
      if (active) setLink(result);
    }).catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!qr) return;
    const timer = window.setTimeout(() => setQr(undefined), qr.seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [qr]);

  useEffect(() => {
    if (link?.workspace || link?.candidate) setQr(undefined);
  }, [link?.workspace, link?.candidate]);

  async function run(action: 'invite' | 'disconnect' | 'test' | 'approve' | 'reject') {
    setBusy(true);
    setStatus('');
    try {
      if (action === 'invite') {
        await confirmCompanionSnapshot();
        setQr(await invoke<Invitation>('local_companion', {action,events:[]}));
      } else if (action === 'test') {
        const result = await invoke<{ pc: string; addresses: string[]; port: number }>('local_companion', { action });
        setStatus(`${result.pc} is listening on TCP ${result.port}. Local addresses: ${result.addresses.join(', ') || 'none found'}. The phone must be able to reach one of these addresses.`);
      } else if (action === 'approve' || action === 'reject') {
        await invoke('local_companion', { action, events: link?.candidate?.code });
        setQr(undefined);
        setLink(await invoke<LinkStatus>('local_companion', { action: 'status' }));
      } else {
        setQr(undefined);
        setLink(await invoke<LinkStatus>('local_companion', { action }));
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <div>
        <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
          Mobile Companion
        </h2>
        <p className="text-[12.5px] text-[var(--text-muted)] mt-0.5">
          Pair on your local network. Android first imports the Windows workspace without changing it. Study data and Focus controls sync live. Review offline phone edits here. Preferences, sign-ins and chats stay private.
        </p>
      </div>

      {link?.workspace && <SyncStatus/>}
      {link?.phone && focusHistory.filter(l=>l.handoff?.to==='windows').map(l=>
        <button key={l.id} onClick={()=>takePhoneHandoff(l.id)}>Continue from Android · {l.taskTitle} · {Math.ceil(l.handoff!.remainingMs/1000)}s</button>)}
      {link?.candidate && <PairDialog key={link.candidate.code} title="Pair this phone?" close={()=>{if(!busy)void run('reject')}}>
        <p>Allow <strong>{link.candidate.name}</strong> to sync study data and control the Focus timer on this PC?</p>
        <p className="my-3 text-sm">Only approve the phone that just scanned your QR code.</p>
        <div className="flex justify-end gap-4">
          <button disabled={busy} onClick={()=>void run('reject')}>Reject</button>
          <button className="rounded-lg bg-indigo-700 px-4 py-2 text-white" disabled={busy} onClick={()=>void run('approve')}>Allow phone</button>
        </div>
        {status&&<p role="status">{status}</p>}
      </PairDialog>}
      {link?.pc && (
        <div
          className="rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
          style={{
            backgroundColor: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <span className="text-[var(--text-secondary)]">
            This PC: <strong className="font-semibold text-[var(--text-primary)]">{link.pc}</strong>
          </span>
          {link.phone && (
            <span className="font-mono-num tabular-nums text-[11.5px] text-[var(--text-muted)]">
              {lastSyncLabel(link.lastSync)}
            </span>
          )}
        </div>
      )}

      {link?.phone ? (
        <div className="space-y-3 text-[13px]">
          <p className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
            <Smartphone size={16} style={{ color: 'var(--accent)' }} />
            <span>{link.phone} {link.workspace && (link.online?'· Connected via LAN':'· Offline')}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {!link.workspace && <button
              type="button"
              disabled={busy || !!link?.candidate}
              onClick={() => void run('invite')}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors disabled:opacity-55"
              style={{
                backgroundColor: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              Reconnect phone
            </button>}
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('disconnect')}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors disabled:opacity-55"
              style={{ border: '1px solid rgba(225, 29, 72, 0.35)' }}
            >
              Unpair
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 text-[13px]">
          <p className="text-[var(--text-secondary)]">
            Connect both devices to the same Wi-Fi network or hotspot, then scan the pairing code.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy || !!link?.candidate}
              onClick={() => void run('invite')}
              className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12.5px] font-semibold transition-opacity hover:opacity-95 disabled:opacity-55"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <QrCode size={15} />
              {qr ? 'Show new code' : 'Pair phone'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('test')}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors disabled:opacity-55"
              style={{
                backgroundColor: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              Test connection
            </button>
          </div>
        </div>
      )}

      {link?.phone && (
        <div className="pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run('test')}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors disabled:opacity-55"
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            Test connection
          </button>
        </div>
      )}

      {qr && !link?.candidate && (
        <PairDialog title="Scan to pair" close={()=>setQr(undefined)}>
        <div
          className="rounded-xl p-4 space-y-2.5 inline-block"
          style={{
            backgroundColor: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <img
            src={qr.qr}
            width={224}
            height={224}
            alt="StudyFlow phone pairing QR code"
            className="size-56 max-w-full rounded-lg bg-white p-2 [image-rendering:pixelated]"
          />
          <p className="text-[12px] text-[var(--text-secondary)] max-w-xs">
            On your phone, tap Scan QR code. This code expires in two minutes.
          </p>
        </div>
        <button className="block mt-3 underline" onClick={()=>setQr(undefined)}>Close</button>
        </PairDialog>
      )}

      {status && (
        <p
          role="status"
          className="rounded-lg px-3 py-2 text-[12px] text-[var(--text-secondary)] font-mono-num"
          style={{
            backgroundColor: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {status}
        </p>
      )}
    </section>
  );
}
