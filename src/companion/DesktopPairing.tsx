import {ReviewSurface} from '../companion/Review';
import { watchWorkspace } from './desktopExchange';
import { lastSyncLabel } from '../components/shell/statusLabels';
import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { PairingPanel } from './PairingPanel';
import { useApp } from '../context/AppContext';
import type { StudySession } from '../types/studyflow';
import { readCompanionStudyStatus, type CompanionEvent } from './client';
import { companionSwitchCalendarFingerprint, companionSwitchCalendarTime } from './focusSwitch';

function calendarEvents(sessions: StudySession[]): CompanionEvent[] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return sessions.flatMap(session => {
    const time = companionSwitchCalendarTime(session);
    if (!time || time.startAtMs < cutoff) return [];
    const {startAtMs, durationMinutes}=time;
    const type = session.blockType ?? (session.countsTowardStudy === false ? 'free' : 'study');
    // Keep finished study rows and local settings, but the phone's next
    // successful calendar sync must no longer schedule their reminders.
    const studyStatus = type === 'study' ? readCompanionStudyStatus(session.status) : undefined;
    const finishedStudy = studyStatus === 'completed' || studyStatus === 'missed';
    return [{
      id: session.id,
      title: session.title,
      subjectId: session.subjectId,
      startAt: new Date(startAtMs).toISOString(),
      durationMinutes,
      type,
      ...(studyStatus ? { studyStatus } : {}),
      ...(studyStatus === 'upcoming' && session.countsTowardStudy !== false ? { focusSwitchFingerprint:companionSwitchCalendarFingerprint(session) } : {}),
      ...(finishedStudy ? {} : { alarms: session.alarms }),
    }];
  });
}

export function PublishCompanionCalendar() {
  const { sessions, subjects, focusClock, preferences, applyPhoneFocusAction, confirmCompanionSnapshot,
    canCommitPhoneFocusSwitch, phoneFocusSwitchAuthority, commitPhoneFocusSwitch, companionSwitchReceipts } = useApp();
  const {updatePreferences,cabinet,applySharedFocus,companionWorkspace,commitCompanionRecords,companionRevision}=useApp();
  const host=useRef({snapshot:companionWorkspace,cabinet,updatePreferences,applySharedFocus,commit:commitCompanionRecords,get revision(){return companionRevision()},save:confirmCompanionSnapshot});
  host.current={snapshot:companionWorkspace,cabinet,updatePreferences,applySharedFocus,commit:commitCompanionRecords,get revision(){return companionRevision()},save:confirmCompanionSnapshot};
  useEffect(()=>{
    if(!isTauri())return;
    return watchWorkspace(()=>host.current);
  },[]);
  const commandHandler = useRef(applyPhoneFocusAction);
  commandHandler.current = applyPhoneFocusAction;
  const switchHandler = useRef(commitPhoneFocusSwitch);
  switchHandler.current = commitPhoneFocusSwitch;
  const canSwitch = useRef(canCommitPhoneFocusSwitch);
  canSwitch.current = canCommitPhoneFocusSwitch;

  // The desktop timer is authoritative. Publish immediately when its phase,
  // running state, subject, or time anchor changes, not just once a minute.
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const publish = async () => {
      try {
        // Only acknowledge offline records after the corresponding workspace is saved.
        await confirmCompanionSnapshot();
        if (!active) return;
        await invoke('local_companion', {
          action: 'publish', events: calendarEvents(sessions),
          focus: { ...focusClock, profileName: preferences.name, offlineSyncVersion: 1,
            offlineReceipts: preferences.offlineFocusReceipts,
            ...(canCommitPhoneFocusSwitch ? {focusSwitchVersion:1, focusSwitchAuthority:phoneFocusSwitchAuthority, focusSwitchReceipts:companionSwitchReceipts} : {}),
            subjects: subjects.filter(s => !s.archived).slice(0, 100).map(({ id, code, name, color }) => ({ id, code, name, color })) },
        });
      } catch { /* The next publish retries. */ }
    };
    void publish();
    const interval = window.setInterval(() => void publish(), 30_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [sessions, subjects, focusClock, preferences.name, preferences.offlineFocusReceipts, confirmCompanionSnapshot, canCommitPhoneFocusSwitch, phoneFocusSwitchAuthority, companionSwitchReceipts]);

  // Phone commands are authenticated and queued by the TLS companion service.
  // Drain them on the desktop UI thread so the real React timer state changes.
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let pending = false;
    type Command = Parameters<typeof applyPhoneFocusAction>[0] | {action:'focus_switch';leaseId:string};
    const receive = async () => {
      if (!active || pending) return;
      pending = true;
      try {
        const commands = await invoke<Command[]>('local_companion', { action: 'focus_commands' });
        const includesSwitch=commands.some(command=>command.action==='focus_switch');
        for (const command of commands) {
          if (!active) break;
          if (command.action !== 'focus_switch') {
            // Never apply an unscoped command from the old timer after a
            // switch. Current Rust already excludes mixed batches.
            if (!includesSwitch) commandHandler.current(command);
            continue;
          }
          if (!canSwitch.current || typeof command.leaseId !== 'string' || command.leaseId.length !== 36) continue;
          // One use, bounded and still paired; an older drained command cannot
          // gain fresh authority following disconnect or a different pairing.
          const claim = await invoke<{request:unknown;expiresAtMs:number} | null>('local_companion', {
            action:'claim_focus_switch', switchLeaseId:command.leaseId,
          });
          if (claim) {
            let outcome: Awaited<ReturnType<typeof commitPhoneFocusSwitch>>='stale';
            try {
              if (active && canSwitch.current && Number.isSafeInteger(claim.expiresAtMs)) {
                outcome='unverified';
                outcome=await switchHandler.current(claim.request,claim.expiresAtMs,async()=>{
                  if (!active || !canSwitch.current) return false;
                  const authorized=await invoke<boolean>('local_companion',{
                    action:'authorize_focus_switch',switchLeaseId:command.leaseId,
                  });
                  return active && canSwitch.current && authorized;
                });
              }
            } finally {
              await invoke('local_companion',{action:'finish_focus_switch',switchLeaseId:command.leaseId,switchOutcome:outcome});
            }
          }
        }
      } catch {
        // The local companion may not be initialized until the PC is paired.
      } finally {
        pending = false;
      }
    };
    void receive();
    const interval = window.setInterval(() => void receive(), 1000);
    return () => { active = false; window.clearInterval(interval); };
  }, []);

  return isTauri()?<ReviewSurface/>:null;
}

interface LinkStatus { workspace?:boolean; online?:boolean; candidate?: {name:string;code:string}; pc: string; phone: string | null; lastSync: number | null }
interface Invitation { qr: string; seconds: number }

export function DesktopPairing() {
  const {focusHistory,takePhoneHandoff}=useApp();
  const { sessions, subjects, focusClock, preferences, confirmCompanionSnapshot, canCommitPhoneFocusSwitch, phoneFocusSwitchAuthority, companionSwitchReceipts } = useApp();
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
        setQr(await invoke<Invitation>('local_companion', { action, events: calendarEvents(sessions), focus: { ...focusClock, profileName: preferences.name, offlineSyncVersion: 1, offlineReceipts: preferences.offlineFocusReceipts, ...(canCommitPhoneFocusSwitch ? {focusSwitchVersion:1, focusSwitchAuthority:phoneFocusSwitchAuthority, focusSwitchReceipts:companionSwitchReceipts} : {}), subjects: subjects.filter(s => !s.archived).slice(0, 100).map(({ id, code, name, color }) => ({ id, code, name, color })) } }));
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
