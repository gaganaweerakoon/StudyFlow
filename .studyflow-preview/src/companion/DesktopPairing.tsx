import {ReviewSurface} from '../../../src/companion/Review';
import { watchWorkspace } from '../../../src/companion/desktopExchange';
import { lastSyncLabel } from '../components/shell/statusLabels';
import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { PairingPanel } from '../../../src/companion/PairingPanel';
import { useApp } from '../context/AppContext';

export function LocalWorkspaceSync(){
  const {confirmCompanionSnapshot}=useApp();
  const {updatePreferences,cabinet,applySharedFocus,companionWorkspace,commitCompanionRecords,companionRevision}=useApp();
  const host=useRef({snapshot:companionWorkspace,cabinet,updatePreferences,applySharedFocus,commit:commitCompanionRecords,get revision(){return companionRevision()},save:confirmCompanionSnapshot});
  host.current={snapshot:companionWorkspace,cabinet,updatePreferences,applySharedFocus,commit:commitCompanionRecords,get revision(){return companionRevision()},save:confirmCompanionSnapshot};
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

  return <PairingPanel link={link} qr={qr} last={lastSyncLabel(link?.lastSync??null)}
    busy={busy} status={status} run={run}>
    {focusHistory.filter(l=>l.handoff?.to==='windows').map(l=>
      <button key={l.id} onClick={()=>takePhoneHandoff(l.id)}>Continue from Android · {l.taskTitle} · {Math.ceil(l.handoff!.remainingMs/1000)}s</button>)}
  </PairingPanel>;
}
