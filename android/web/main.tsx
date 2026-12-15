import { useEffect, useRef, useState } from 'react';
import type { bindSync } from '../../src/sync/runtime';
import { relayRequest, type CompanionCalendar, type CompanionFocusUpdate, type CompanionFocusSnapshot, type CompanionFocusCommand, type CompanionControlScope } from '../../src/companion/client';
import { readCompanionSwitchRequest, type CompanionSwitchRequest } from '../../src/companion/focusSwitch';
import { receiptMatches } from '../../src/companion/focusSwitchCommit';
import { MobileCompanionApp } from '../../src/mobile/MobileCompanionApp';
import type { ManualCalendarSyncStatus, PcScheduledSwitchState } from '../../src/mobile/CompanionContext';
import { deviceAlerts } from '../../src/companion/alarms';
import {
  isPairingFocusBinding, newPairingFocusBinding, nextOfflineUpload,
  removeAcknowledgedOfflineRecords, STANDALONE_FOCUS_OWNER, type OfflineFocusRecord, type PairingFocusBinding,
} from '../../src/companion/offlineFocus';
import { QrCode } from 'lucide-react';
import logo from './studyflow-icon.svg';
import './index.css';

interface AlarmStatus { exact: boolean; notifications: boolean }

declare global {
  interface Window {
    StudyFlowWidget?: { update(snapshot: string): void };
    StudyFlowPairing?: {
      scan(): void;
      request(id: string, endpoint: string, token: string | null): void;
      control(id: string, endpoint: string, token: string, command: CompanionFocusCommand, sessionId: string): void;
      controlScoped?(id: string, endpoint: string, token: string, command: CompanionFocusCommand, sessionId: string, scope: string): void;
      switchFocus?(id: string, endpoint: string, token: string, payload: string): void;
      syncFocus(id: string, endpoint: string, token: string, record: string): void;
    };
    StudyFlowAlarms?: {
      status(): string;
      replace(alerts: string): number;
      enableExact(): void;
      enableNotifications(): void;
    };
  }
}

const storageKey = 'studyflow.companion.phone';
const pendingKey = 'studyflow.companion.pending';
type PhonePair = { readonly focusBinding: PairingFocusBinding; token: string; calendar?: CompanionCalendar; subjects?: CompanionFocusSnapshot['subjects'] } & (
  { origin: string; endpoint?: never; pc?: never; userName?: string } | { origin?: never; endpoint: string; pc: string; userName?: string }
);
interface LocalReply {
  id: string; diagnostic?: string; error?: string;
  token?: string; calendar?: CompanionCalendar; accepted?: boolean;
  focus?: CompanionFocusSnapshot | null; serverNowMs?: number; userName?: string;
}

function localRequest(endpoint: string, token: string | null, command?: CompanionFocusCommand, sessionId = '', record?: OfflineFocusRecord, switchRequest?: CompanionSwitchRequest, scope?: CompanionControlScope): Promise<LocalReply> {
  const bridge = window.StudyFlowPairing;
  if (!bridge) return Promise.reject(new Error('Open the installed StudyFlow app to pair.'));
  if (scope && (!bridge.controlScoped || !token || !command)) return Promise.reject(new Error('Update StudyFlow on your phone.'));
  if (switchRequest && (!bridge.switchFocus || !token)) return Promise.reject(new Error('Update StudyFlow on your phone.'));
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const result = (event: Event) => {
      const data = (event as CustomEvent<LocalReply>).detail;
      if (data.id !== id) return;
      cleanup();
      if (data.error) reject(Object.assign(new Error(data.error), { diagnostic: data.diagnostic }));
      else resolve(data);
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('The PC did not respond. Check the Wi-Fi connection and try again.'));
    }, 75_000);
    function cleanup() {
      window.clearTimeout(timer);
      window.removeEventListener('studyflow-pairing-result', result);
    }
    window.addEventListener('studyflow-pairing-result', result);
    if (switchRequest && token && bridge.switchFocus) bridge.switchFocus(id,endpoint,token,JSON.stringify(switchRequest));
    else if (record && token) bridge.syncFocus(id, endpoint, token, JSON.stringify(record));
    else if (scope && command && token && bridge.controlScoped) bridge.controlScoped(id,endpoint,token,command,sessionId,JSON.stringify(scope));
    else if (command && token) bridge.control(id, endpoint, token, command, sessionId);
    else bridge.request(id, endpoint, token);
  });
}


function loadPairing(): PhonePair | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (!saved || typeof saved.token !== 'string' || !saved.token) return null;
    if (isPairingFocusBinding(saved.focusBinding)) return saved;
    // Continue an existing saved pairing with a new empty namespace. Its global
    // pre-upgrade focus records are unowned and never migrated into this binding.
    const next = { ...saved, focusBinding: newPairingFocusBinding() };
    localStorage.setItem(storageKey, JSON.stringify(next));
    return next;
  } catch { return null; }
}

const pairSyncKey = (binding: PairingFocusBinding) => 'studyflow.phone.lastSync:v2:pair:' + binding;

// Only an enrolled native workspace may supply this runtime. The optional
// Calendar pairing and the standalone board never grant workspace access.
export function AndroidCompanion({workspace}: {workspace?:ReturnType<typeof bindSync>}) {
  useEffect(()=>{workspace?.start()},[workspace]);
  const [offline, setOffline] = useState(true);
  const [pair, setPair] = useState<PhonePair | null>(loadPairing);
  const [busy, setBusy] = useState(false);
  const [connected, setConnectedState] = useState(false);
  const [focusReady, setFocusReady] = useState(false);
  const link = useRef({ connected: false, epoch: 0, focusReady: false, focusEpoch: 0 });
  const pcScheduledSwitch = useRef<{ at: number; state: 'idle' | 'engaged' } | undefined>(undefined);
  function setFocusProof(ready: boolean) {
    if (link.current.focusReady !== ready) {
      link.current = { ...link.current, focusReady: ready, focusEpoch: link.current.focusEpoch + 1 };
      setFocusReady(ready);
    }
  }
  function setConnected(value: boolean, invalidate = false) {
    if (link.current.connected !== value || invalidate) {
      link.current = { ...link.current, connected: value, epoch: link.current.epoch + 1 };
    }
    if (!value) {
      pcScheduledSwitch.current = undefined;
      setFocusProof(false);
    }
    setConnectedState(value);
  }
  useEffect(() => {
    const disconnect = () => setConnected(false, true);
    window.addEventListener('offline', disconnect);
    return () => window.removeEventListener('offline', disconnect);
  }, []);
  const [status, setStatus] = useState('');
  const [manualCalendarSync, setManualCalendarSync] = useState<{
    binding: PairingFocusBinding;
    ticket: symbol;
    status: ManualCalendarSyncStatus;
  }>();
  const [diagnostic, setDiagnostic] = useState('');
  const [attemptedPc, setAttemptedPc] = useState('');
  const [lastScannedCode, setLastScannedCode] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const [lastSync, setLastSync] = useState<number | undefined>(() => {
    const value = pair ? Number(localStorage.getItem(pairSyncKey(pair.focusBinding))) : 0;
    return Number.isFinite(value) && value > 0 ? value : 0;
  });
  const [pcFocus, setPcFocus] = useState<CompanionFocusUpdate | undefined>();
  const [autoSync, setAutoSync] = useState(() => localStorage.getItem('studyflow.phone.autosync') !== 'false');
  const [syncIntervalSeconds, setSyncIntervalSeconds] = useState(() => {
    const stored = Number(localStorage.getItem('studyflow.phone.sync.interval'));
    return [2, 5, 15, 30].includes(stored) ? stored : 2;
  });
  const latestPair = useRef(pair);

  const pairingEpoch = useRef(0);
  const syncing = useRef<symbol | null>(null);
  // A lifecycle wakeup may arrive while the pre-disconnect request still
  // owns the native FIFO. Keep one follow-up tied to that exact ticket.
  const wakeAfter = useRef<symbol | null>(null);
  function finishPull(ticket: symbol) {
    syncing.current = null;
    if (wakeAfter.current !== ticket) return;
    wakeAfter.current = null;
    const owner = latestPair.current?.focusBinding;
    const epoch = pairingEpoch.current;
    queueMicrotask(() => {
      if (owner && stillPaired(owner, epoch) && document.visibilityState === 'visible') void pull(true);
    });
  }
  useEffect(() => () => {
    pairingEpoch.current += 1;
    syncing.current = null;
  }, []);

  function stillPaired(binding: PairingFocusBinding, epoch: number) {
    return pairingEpoch.current === epoch && latestPair.current?.focusBinding === binding;
  }

  function markSynced(binding: PairingFocusBinding, epoch: number) {
    if (!stillPaired(binding, epoch)) return;
    const now = Date.now();
    localStorage.setItem(pairSyncKey(binding), String(now));
    setLastSync(now);
  }

  const [alarmStatus, setAlarmStatus] = useState<AlarmStatus | null>(null);
  const [armed, setArmed] = useState<number | null>(null);

  useEffect(() => {
    const bridge = window.StudyFlowAlarms;
    if (!bridge) return;
    const refresh = () => setAlarmStatus(JSON.parse(bridge.status()));
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  useEffect(() => {
    const bridge = window.StudyFlowAlarms;
    if (!bridge) return;
    const alerts = deviceAlerts(pair?.calendar?.events ?? [], Date.now());
    setArmed(bridge.replace(JSON.stringify(alerts)));
  }, [pair, alarmStatus?.exact]);

  const switchProof = useRef<{ binding:PairingFocusBinding; epoch:number; snapshot:CompanionFocusSnapshot }|undefined>(undefined);
  const switchInFlight = useRef<string | undefined>(undefined);

  function captureFocus(reply: LocalReply, binding: PairingFocusBinding, epoch: number) {
    if (!stillPaired(binding, epoch)) return;
    const snapshot = reply.focus;
    const timer = snapshot?.timer;
    const serverNowMs = reply.serverNowMs;
    const ready = Boolean(timer && typeof timer.running === 'boolean' &&
      (timer.phase === 'focus' || timer.phase === 'break') &&
      Number.isFinite(timer.secondsLeft) && Number.isFinite(timer.totalSeconds) &&
      Number.isFinite(timer.elapsedSeconds) && Number.isFinite(snapshot?.at) &&
      typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) && serverNowMs > 0);
    // Calendar may be available during a PC restart before its timer has published.
    // That response neither unlocks the old mirror nor replaces its displayed identity.
    setFocusProof(ready);
    if (!ready || !snapshot || !timer || typeof serverNowMs !== 'number') {
      switchProof.current=undefined;
      return;
    }
    const prior=switchProof.current;
    if (!prior || prior.epoch!==epoch || prior.binding!==binding || snapshot.at>=prior.snapshot.at) {
      switchProof.current={binding,epoch,snapshot};
    }
    // Use the Windows-published timer timestamp, not the arrival of competing
    // polls and command replies. Equal-time disagreements must not grant
    // permission to start. Update this proof before React paints the mirror.
    if (Number.isSafeInteger(snapshot.at) && snapshot.at > 0) {
      const state = timer.phase === 'focus' && !timer.running && timer.elapsedSeconds === 0 &&
        timer.startedAtMs === undefined && !timer.pausedFocus && !timer.mobileRunId &&
        timer.completionModalOpen === false ? 'idle' : 'engaged';
      const previous = pcScheduledSwitch.current;
      if (!previous || snapshot.at > previous.at || (snapshot.at === previous.at && state === 'engaged')) {
        pcScheduledSwitch.current = { at: snapshot.at, state };
      }
    } else if (pcScheduledSwitch.current?.state === 'idle') {
      // Keep the watermark on the same connection. A later older response
      // must not reauthorize Start after an unorderable snapshot.
      pcScheduledSwitch.current = { ...pcScheduledSwitch.current, state: 'engaged' };
    }
    if (snapshot.offlineReceipts) removeAcknowledgedOfflineRecords(binding, snapshot.offlineReceipts);
    setPcFocus({ focus: snapshot, serverNowMs, receivedAtMs: Date.now() });
  }

  function updateAutoSync(enabled: boolean) {
    setAutoSync(enabled);
    localStorage.setItem('studyflow.phone.autosync', String(enabled));
  }
  function updateSyncInterval(seconds: number) {
    if (![2, 5, 15, 30].includes(seconds)) return;
    setSyncIntervalSeconds(seconds);
    localStorage.setItem('studyflow.phone.sync.interval', String(seconds));
  }

  function canControlFocus(
    expectedBinding: PairingFocusBinding | undefined, expectedLinkEpoch: number, expectedFocusEpoch: number,
  ) {
    const current = latestPair.current;
    return Boolean(window.StudyFlowPairing && link.current.connected && link.current.focusReady &&
      link.current.epoch === expectedLinkEpoch && link.current.focusEpoch === expectedFocusEpoch &&
      current?.endpoint && current.focusBinding === expectedBinding);
  }

  function getPcScheduledSwitchState(
    expectedBinding: PairingFocusBinding | undefined, expectedLinkEpoch: number, expectedFocusEpoch: number,
  ): PcScheduledSwitchState {
    const current = link.current;
    if (current.epoch !== expectedLinkEpoch || current.focusEpoch !== expectedFocusEpoch ||
        latestPair.current?.focusBinding !== expectedBinding) return 'unavailable';
    if (!current.connected) return 'offline';
    return canControlFocus(expectedBinding, expectedLinkEpoch, expectedFocusEpoch)
      ? pcScheduledSwitch.current?.state ?? 'unavailable' : 'unavailable';
  }

  function tryFocusCommand(
    expectedBinding: PairingFocusBinding | undefined, expectedLinkEpoch: number, expectedFocusEpoch: number,
    expectedSnapshot: CompanionFocusSnapshot | null | undefined, command: CompanionFocusCommand, sessionId = '',
  ): boolean {
    const credentials = latestPair.current;
    if (!credentials?.endpoint || switchInFlight.current || !canControlFocus(expectedBinding, expectedLinkEpoch, expectedFocusEpoch)) return false;
    const proof=switchProof.current;
    let scope: CompanionControlScope | undefined;
    if (proof?.snapshot.focusSwitchVersion === 1 || expectedSnapshot?.focusSwitchVersion === 1) {
      if (!proof || proof.snapshot !== expectedSnapshot || !stillPaired(proof.binding,proof.epoch) ||
          !proof.snapshot.focusSwitchAuthority || !window.StudyFlowPairing?.controlScoped) return false;
      const timer=proof.snapshot.timer;
      scope={authority:proof.snapshot.focusSwitchAuthority,startedAtMs:timer.startedAtMs ?? null,
        calendarSessionId:timer.calendarSessionId ?? null,phase:timer.phase,running:timer.running};
    }
    const endpoint = credentials.endpoint;
    const binding = credentials.focusBinding;
    const epoch = pairingEpoch.current;
    const linkEpoch = link.current.epoch;
    const current = () => stillPaired(binding, epoch) && link.current.epoch === linkEpoch &&
      link.current.focusEpoch === expectedFocusEpoch;
    void (async () => {
      try {
        const result = await localRequest(endpoint, credentials.token, command, sessionId, undefined, undefined, scope);
        if (!current()) return;
        if (!result.accepted) throw new Error('PC did not accept the focus command.');
        captureFocus(result, binding, epoch);
        setStatus('Focus command sent. Waiting for Windows to confirm…');
        window.setTimeout(() => { if (current()) void pull(true); }, 1200);
      } catch (error) {
        if (!current()) return;
        setConnected(false);
        setStatus(error instanceof Error ? error.message : String(error));
      }
    })();
    return true;
  }

  function tryFocusSwitch(
    expectedBinding: PairingFocusBinding | undefined, expectedLinkEpoch: number, expectedFocusEpoch: number,
    expectedSnapshot: CompanionFocusSnapshot | null | undefined, target: CompanionSwitchRequest['target'],
  ): Promise<'saved'|'unverified'> | undefined {
    const credentials=latestPair.current;
    const proof=switchProof.current;
    if (!credentials?.endpoint || !window.StudyFlowPairing?.switchFocus || !window.StudyFlowPairing.controlScoped || !proof || switchInFlight.current ||
        !canControlFocus(expectedBinding,expectedLinkEpoch,expectedFocusEpoch) ||
        proof.binding!==credentials.focusBinding || !stillPaired(proof.binding,proof.epoch) ||
        proof.snapshot.focusSwitchVersion!==1 || expectedSnapshot!==proof.snapshot) return;
    const timer=proof.snapshot.timer;
    if(timer.mobileRunId || timer.completionModalOpen || (timer.phase==='break' && !timer.pausedFocus)) return;
    const request=readCompanionSwitchRequest({id:crypto.randomUUID(), authority:proof.snapshot.focusSwitchAuthority, outgoing:{
      startedAtMs:timer.startedAtMs,calendarSessionId:timer.calendarSessionId??null,
      phase:timer.phase,running:timer.running,
    },target});
    if (!request) return;
    const endpoint=credentials.endpoint;
    const pairCurrent=()=>stillPaired(proof.binding,proof.epoch);
    const hasReceipt=(reply:LocalReply)=>reply.focus?.focusSwitchReceipts?.some(receipt=>
      receiptMatches(receipt,request) && Number.isSafeInteger(receipt.newRunStartedAtMs));
    switchInFlight.current=request.id;
    return (async()=>{
      try {
        const accepted=await localRequest(endpoint,credentials.token,undefined,'',undefined,request);
        if (!pairCurrent() || !accepted.accepted) return 'unverified';
        if (hasReceipt(accepted)) {captureFocus(accepted,proof.binding,proof.epoch);return 'saved';}
        for(let attempt=0;attempt<6;attempt++){
          await new Promise<void>(resolve=>window.setTimeout(resolve,1400));
          if (!pairCurrent()) return 'unverified';
          const reply=await localRequest(endpoint,credentials.token);
          if (!pairCurrent()) return 'unverified';
          captureFocus(reply,proof.binding,proof.epoch);
          if(hasReceipt(reply)) return 'saved';
        }
        return 'unverified';
      } catch {
        return 'unverified';
      } finally {
        if(switchInFlight.current===request.id) switchInFlight.current=undefined;
      }
    })();
  }

  function save(next: PhonePair | null) {
    if (next) localStorage.setItem(storageKey, JSON.stringify(next));
    else localStorage.removeItem(storageKey);
    latestPair.current = next;
    setPair(next);
  }

  async function pull(silent = false) {
    const credentials = latestPair.current;
    if (!credentials) return;
    const binding = credentials.focusBinding;
    const alreadyRunning = syncing.current;
    if (alreadyRunning) {
      if (!silent) setManualCalendarSync(previous =>
        previous?.binding === binding && previous.ticket === alreadyRunning ? previous
          : { binding, ticket:alreadyRunning, status:'already-in-progress' });
      return;
    }
    const epoch = pairingEpoch.current;
    const linkEpoch = link.current.epoch;
    const current = () => stillPaired(binding, epoch) && link.current.epoch === linkEpoch;
    const ticket = Symbol();
    syncing.current = ticket;
    if (!silent) {
      setBusy(true);
      setManualCalendarSync({ binding, ticket, status:'pending' });
    }
    const showManualResult = (status: ManualCalendarSyncStatus) => {
      setManualCalendarSync(previous => previous?.binding === binding && previous.ticket === ticket &&
        previous.status === 'pending' ? { binding, ticket, status } : previous);
    };
    const failureStatus = () => latestPair.current?.calendar ? 'failed-cached' : 'failed';
    try {
      const result = credentials.endpoint ? await localRequest(credentials.endpoint, credentials.token) : undefined;
      const calendar = result?.calendar ?? (credentials.origin
        ? await relayRequest<CompanionCalendar>(credentials.origin, '/v1/calendar', 'GET', credentials.token)
        : undefined);
      if (!current()) return;
      if (!calendar) throw new Error('The PC did not return a calendar.');
      if (JSON.stringify(calendar.events) !== JSON.stringify(credentials.calendar?.events) ||
          (result?.userName && result.userName !== credentials.userName) ||
          (result?.focus?.subjects && JSON.stringify(result.focus.subjects) !== JSON.stringify(credentials.subjects))) {
        save({ ...credentials, calendar, userName: result?.userName || credentials.userName, subjects: result?.focus?.subjects ?? credentials.subjects });
      }
      // The authenticated calendar has been accepted and its cache is current.
      // Its feedback must not depend on a later optional Focus upload or receipt.
      markSynced(binding, epoch);
      if (!silent) showManualResult('synced');
      if (result) captureFocus(result, binding, epoch);
      if (credentials.endpoint && result?.focus?.offlineSyncVersion === 1) {
        const receipts = result.focus.offlineReceipts;
        const record = nextOfflineUpload(binding, receipts);
        if (record) {
          try { await localRequest(credentials.endpoint, credentials.token, undefined, '', record); }
          catch { /* Keep the record locally until this paired Windows PC acknowledges it. */ }
          if (!current()) return;
        }
      }
      setDiagnostic(result?.diagnostic ?? '');
      setConnected(true);
    } catch (error) {
      if (current()) {
        setConnected(false);
        if (!silent) showManualResult(failureStatus());
        setDiagnostic((error as { diagnostic?: string })?.diagnostic ?? '');
      }
    } finally {
      if (syncing.current === ticket) {
        finishPull(ticket);
        if (stillPaired(binding, epoch)) {
          if (!silent) {
            setBusy(false);
            // A link loss can invalidate a reply without entering the error branch.
            // Settle only a still-pending notice for this exact request.
            showManualResult(failureStatus());
          }
          setManualCalendarSync(previous => previous?.binding === binding && previous.ticket === ticket &&
            previous.status === 'already-in-progress' ? undefined : previous);
        }
      }
    }
  }

  useEffect(() => {
    const onScan = (event: Event) => {
      const { code, error } = (event as CustomEvent<{ code?: string; error?: string }>).detail;
      if (!code || syncing.current) {
        if (error) setStatus(error);
        return;
      }
      const epoch = pairingEpoch.current;
      const linkEpoch = link.current.epoch;
      const ticket = Symbol();
      syncing.current = ticket;
      setBusy(true);
      setStatus('Connecting to your PC…');
      void (async () => {
        try {
          let payload;
          try { payload = JSON.parse(code); } catch { throw new Error('Scan the QR code shown in StudyFlow on your PC.'); }
          if (!payload || payload.v !== 1 || typeof payload.pc !== 'string' || !Array.isArray(payload.hosts) ||
              (payload.code !== null && typeof payload.code !== 'string') || typeof payload.pin !== 'string' || payload.port !== 8475) {
            throw new Error('Scan the QR code shown in StudyFlow on your PC.');
          }
          setAttemptedPc(payload.pc);
          setLastScannedCode(code);
          const endpoint = JSON.stringify({ v: payload.v, hosts: payload.hosts, port: payload.port, pin: payload.pin });
          const existing = latestPair.current;
          let result: LocalReply;
          let next: PhonePair;
          if (existing?.endpoint && JSON.parse(existing.endpoint).pin === payload.pin) {
            result = await localRequest(endpoint, existing.token);
            if (!stillPaired(existing.focusBinding, epoch) || link.current.epoch !== linkEpoch) return;
            if (!result.calendar) throw new Error('The PC did not return a calendar.');
            next = { ...existing, endpoint, pc: payload.pc, calendar: result.calendar, userName: result.userName || existing.userName };
          } else {
            if (existing) throw new Error('Disconnect the current pairing before connecting to a different PC.');
            if (payload.code === null) throw new Error('This code is for the paired phone. Disconnect it on the PC to pair a new phone.');
            const pending = JSON.parse(localStorage.getItem(pendingKey) ?? 'null');
            const token = pending?.code === payload.code && pending?.pin === payload.pin
              ? pending.token
              : Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
            localStorage.setItem(pendingKey, JSON.stringify({ code: payload.code, pin: payload.pin, token }));
            result = await localRequest(JSON.stringify({ ...payload, token }), null);
            if (pairingEpoch.current !== epoch || link.current.epoch !== linkEpoch || latestPair.current) return;
            if (!result.token || !result.calendar) throw new Error('The PC did not complete pairing.');
            next = {
              endpoint, pc: payload.pc, token: result.token, calendar: result.calendar, userName: result.userName,
              focusBinding: newPairingFocusBinding(),
            };
          }
          save(next);
          setManualCalendarSync(undefined);
          if (!existing) localStorage.removeItem(pendingKey);
          captureFocus(result, next.focusBinding, epoch);
          setDiagnostic(result.diagnostic ?? '');
          setConnected(true, true);
          markSynced(next.focusBinding, epoch);
          setStatus(link.current.focusReady ? 'Calendar and focus synced.' : 'Calendar synced.');
        } catch (failure) {
          if (pairingEpoch.current === epoch && link.current.epoch === linkEpoch) {
            setStatus(failure instanceof Error ? failure.message : String(failure));
            setDiagnostic((failure as { diagnostic?: string })?.diagnostic ?? '');
          }
        } finally {
          if (syncing.current === ticket) {
            finishPull(ticket);
            if (pairingEpoch.current === epoch) {
              setBusy(false);
              setManualCalendarSync(previous => previous?.ticket === ticket &&
                previous.status === 'already-in-progress' ? undefined : previous);
            }
          }
        }
      })();
    };
    window.addEventListener('studyflow-scan', onScan);
    return () => window.removeEventListener('studyflow-scan', onScan);
  }, []);

  useEffect(() => {
    if (!pair?.token) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void pull(true);
    };
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      if (syncing.current) wakeAfter.current = syncing.current;
      else refresh();
    };
    refresh();
    const timer = autoSync ? window.setInterval(refresh, syncIntervalSeconds * 1000) : undefined;
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      if (timer) window.clearInterval(timer);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [pair?.focusBinding, pair?.token, autoSync, syncIntervalSeconds]);

  function retryWithPcIp() {
    const input = manualAddress.trim();
    const octets = input.split('.').map(Number);
    if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255) ||
      !(octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168) || (octets[0] === 169 && octets[1] === 254))) {
      setStatus('Enter the laptop’s local IPv4 address from ipconfig (for example 192.168.43.100).');
      return;
    }
    if (!lastScannedCode) {
      setStatus('Scan the PC pairing QR code before entering an address.');
      return;
    }
    // Keep the QR certificate pin and pairing credentials. Override only the destination IP.
    const payload = JSON.parse(lastScannedCode);
    window.dispatchEvent(new CustomEvent('studyflow-scan', {
      detail: { code: JSON.stringify({ ...payload, hosts: [input] }) },
    }));
  }

  const diagnostics = diagnostic && (
    <details className="text-left text-sm text-[var(--text-secondary)]">
      <summary>Connection details</summary>
      <pre className="mt-2 whitespace-pre-wrap break-all">{diagnostic}</pre>
      <button type="button" className="mt-2 underline" onClick={() => void navigator.clipboard.writeText(`StudyFlow companion
${diagnostic}`).then(
        () => setStatus('Connection details copied.'),
        () => setStatus('Select and copy the connection details above.'),
      )}>Copy details</button>
    </details>
  );

  if (!pair && !offline) {
    return (
      <main className="flex min-h-dvh w-full px-6 py-8">
        <div className="mx-auto my-auto grid w-full max-w-xs gap-6 text-center">
          <img src={logo} alt="" className="mx-auto size-20 rounded-2xl" />
          <header className="space-y-2">
            <h1 className="font-display text-3xl font-bold tracking-tight">StudyFlow</h1>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">Bring your study schedule to your phone.</p>
          </header>
          <div className="grid gap-2">
            <button type="button" disabled={busy} onClick={() => {
              setStatus('');
              if (window.StudyFlowPairing) window.StudyFlowPairing.scan();
              else setStatus('Open the installed StudyFlow app to scan your PC.');
            }} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 font-semibold text-[var(--accent-fg)] disabled:opacity-60">
              <QrCode aria-hidden="true" size={20} /> {busy ? 'Connecting…' : 'Scan QR code'}
            </button>
            <button type="button" disabled={busy} onClick={() => setOffline(true)} className="min-h-11 rounded-xl px-4 text-sm font-medium text-[var(--text-secondary)]">Back to StudyFlow</button>
          </div>
          {attemptedPc && <p className="text-sm">PC: {attemptedPc}</p>}
          {lastScannedCode && !busy && status && status !== 'Calendar synced.' && (
            <form className="grid gap-2 rounded-xl border border-[var(--border-subtle)] p-3 text-left" onSubmit={(event) => {
              event.preventDefault();
              retryWithPcIp();
            }}>
              <label htmlFor="pc-ip" className="text-sm font-semibold">PC not found? Enter its Wi-Fi IPv4 address</label>
              <p className="text-xs text-[var(--text-secondary)]">On Windows, open PowerShell and run ipconfig. Use the IPv4 address of the active Wi-Fi or hotspot adapter, not a VPN or virtual adapter.</p>
              <input id="pc-ip" value={manualAddress} onChange={(event) => setManualAddress(event.target.value)}
                inputMode="decimal" autoComplete="off" placeholder="192.168.43.100"
                className="min-h-11 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm" />
              <button type="submit" className="min-h-11 rounded-lg bg-[var(--accent)] px-3 font-semibold text-[var(--accent-fg)]">Retry this PC address</button>
            </form>
          )}
          {diagnostics}
          {status && <p role="status" className="break-words text-sm text-[var(--text-secondary)]">{status}</p>}
        </div>
      </main>
    );
  }

  const { epoch: renderedLinkEpoch, focusEpoch: renderedFocusEpoch } = link.current;
  return (
    <MobileCompanionApp key={pair?.focusBinding ?? STANDALONE_FOCUS_OWNER} installed live={{
      study: workspace?.study,
      focusOwner: pair?.focusBinding ?? STANDALONE_FOCUS_OWNER,
      isPaired: Boolean(pair),
      connected,
      pcName: pair?.userName || 'StudyFlow PC',
      profileName: pair?.userName,
      calendar: pair?.calendar,
      readCurrentCalendar: () => {
        const current = latestPair.current;
        return current?.focusBinding === pair?.focusBinding ? current?.calendar : null;
      },
      subjects: pair?.subjects,
      lastSync,
      manualCalendarSyncStatus: pair && manualCalendarSync?.binding === pair.focusBinding
        ? manualCalendarSync.status : undefined,
      busy,
      onSync: () => void pull(),
      pcFocus: focusReady ? pcFocus : undefined,
      canControlFocus: () => focusReady && canControlFocus(pair?.focusBinding, renderedLinkEpoch, renderedFocusEpoch),
      pcScheduledSwitchState: () => getPcScheduledSwitchState(pair?.focusBinding, renderedLinkEpoch, renderedFocusEpoch),
      onFocusSwitch: focusReady && pcFocus?.focus?.focusSwitchVersion===1 && pcFocus.focus.focusSwitchAuthority && !pcFocus.focus.timer.mobileRunId && window.StudyFlowPairing?.switchFocus && window.StudyFlowPairing.controlScoped
        ? target => tryFocusSwitch(pair?.focusBinding,renderedLinkEpoch,renderedFocusEpoch,pcFocus?.focus,target) : undefined,
      onFocusCommand: (action, sessionId) => focusReady && tryFocusCommand(pair?.focusBinding, renderedLinkEpoch, renderedFocusEpoch, pcFocus?.focus, action, sessionId),
      autoSync,
      syncIntervalSeconds,
      setAutoSync: updateAutoSync,
      setSyncIntervalSeconds: updateSyncInterval,
      onReconnect: () => window.StudyFlowPairing?.scan(),
      onPair: () => setOffline(false),
      onForget: () => {
        // Forget removes credentials, not records. All old requests and scheduled
        // callbacks lose authority before another PC can be bound.
        save(null);
        pairingEpoch.current += 1;
        switchInFlight.current=undefined;
        switchProof.current=undefined;
        syncing.current = null;
        setBusy(false);
        setConnected(false);
        setLastSync(0);
        setPcFocus(undefined);
        setManualCalendarSync(undefined);
        setDiagnostic('');
        setStatus('');
        setAttemptedPc('');
        setLastScannedCode('');
        setManualAddress('');
        setOffline(true);
        // The installed widget may retain the last published snapshot after the
        // paired UI unmounts. Publish only an empty standby view, not old details.
        try {
          window.StudyFlowWidget?.update(JSON.stringify({
            updatedAt: Date.now(), syncLabel: '', profileName: '', events: [],
            focus: { title: '', phase: 'idle', running: false, seconds: 1500, total: 1500 },
          }));
        } catch { /* The browser UI pairing is already forgotten. */ }
      },
      alarmStatus,
    }} />
  );
}
