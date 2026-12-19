import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ThemeId } from '../types/studyflow';
import type { CompanionSwitchRequest } from '../companion/focusSwitch';
import type { CompanionCalendar, CompanionFocusCommand, CompanionFocusUpdate } from '../companion/client';
import {
  ownOfflineReceipt, phoneRecord, queueOfflineRecord, restoreOfflineFocus, STANDALONE_FOCUS_OWNER,
  writeStoredLocalFocus, type OfflineFocusOwner,
} from '../companion/offlineFocus';
import {
  buildAlertSchedule,
  companionCalendarClock,
  projectCompanionCalendar,
  findExactAlertAtTime,
  formatMinutes12h,
  fromAbsMin,
  getBlockStartAbs,
  isActionableCompanionStudy,
  toAbsMin,
} from './companionLogic';
import {
  clampBreakMinutes,
  clampFocusMinutes,
  detectMobilePlannedSessionInterruption,
  formatHoursMinutesCompact,
  getMobileBlockFocusSeconds,
  MAX_FOCUS_MINUTES,
  type MobilePendingSessionPrompt,
} from '../utils/focusTimerLogic';
import { playSessionStartChime, showBrowserSessionNotification } from '../utils/soundAlert';
import {
  COMPANION_SUBJECTS,
  DEMO_START_ABS_MIN,
  INITIAL_SCHEDULE_BLOCKS,
  SESSION_SCREEN_TIME_APPS,
  SIMULATED_PC_CALENDAR_EDIT,
  TODAY_SCREEN_TIME_APPS,
} from './sampleData';
import type {
  AdvanceNoticeOption,
  AndroidPermissionsState,
  AppUsageEntry,
  CompanionConnectionState,
  CompanionFocusState,
  CompanionSettingsState,
  CompanionSubject,
  ConnectionMode,
  MobileTabId,
  ScheduleBlock,
  ScheduledAlert,
  ScreenTimeStateMode,
  ViewportPreviewConfig,
} from './types';

export type ManualCalendarSyncStatus = 'pending' | 'already-in-progress' | 'synced' | 'failed' | 'failed-cached';

export type PcScheduledSwitchState = 'idle' | 'engaged' | 'offline' | 'unavailable';

export interface LiveCompanionData {
  study?: import('../sync/SharedStudy').StudyClient;
  focusOwner: OfflineFocusOwner;
  pcName: string;
  profileName?: string;
  calendar?: CompanionCalendar;
  /** Latest accepted same-pair calendar before React repaints; null means replaced owner. */
  readCurrentCalendar?: () => CompanionCalendar | null | undefined;
  subjects?: CompanionSubject[];
  isPaired: boolean;
  connected?: boolean;
  lastSync?: number;
  manualCalendarSyncStatus?: ManualCalendarSyncStatus;
  busy: boolean;
  pcFocus?: CompanionFocusUpdate;
  /** Runtime checks the current link, even before React shows the disconnected state. */
  canControlFocus?: () => boolean;
  /** This is only used by the planned-session Switch banner, not ordinary Start. */
  pcScheduledSwitchState: () => PcScheduledSwitchState;
  onFocusSwitch?: (target:CompanionSwitchRequest['target']) => Promise<'saved'|'unverified'> | undefined;
  onFocusCommand?: (action: CompanionFocusCommand, sessionId?: string) => boolean;
  autoSync?: boolean;
  syncIntervalSeconds?: number;
  setAutoSync?: (enabled: boolean) => void;
  setSyncIntervalSeconds?: (seconds: number) => void;
  onSync: () => void;
  onReconnect: () => void;
  onForget: () => void;
  onPair: () => void;
  alarmStatus?: { exact: boolean; notifications: boolean } | null;
}

const PC_MIRROR_RECONNECT = 'Reconnect to your PC to control this Windows timer.';
const PC_SWITCH_ON_DESKTOP = 'Switch on your PC';
type ScheduledSwitchTarget = 'local' | 'pc-idle' | 'pc-engaged' | 'reconnect';

function hasPcMirror(focus: CompanionFocusState, live: LiveCompanionData | undefined) {
  return Boolean(live && focus.origin === 'pc' && focus.phase !== 'idle');
}

function canControlPc(live: LiveCompanionData | undefined) {
  return live?.canControlFocus?.() === true;
}

function getScheduledSwitchTarget(focus: CompanionFocusState, live: LiveCompanionData | undefined): ScheduledSwitchTarget {
  if (!live) return 'local';
  if (hasPcMirror(focus, live)) return canControlPc(live) ? 'pc-engaged' : 'reconnect';
  const desktop = live.pcScheduledSwitchState();
  if (desktop === 'offline') return 'local';
  return desktop === 'idle' ? 'pc-idle' : desktop === 'engaged' ? 'pc-engaged' : 'reconnect';
}

function sameActionTarget(expected: CompanionFocusState, current: CompanionFocusState) {
  return expected.origin === current.origin && expected.sessionId === current.sessionId &&
    expected.localRunId === current.localRunId && expected.startedAtMs === current.startedAtMs &&
    expected.phase === current.phase;
}

interface UsageResult {
  granted: boolean;
  today: { id: string; name: string; category?: string; minutes: number }[];
  session: { id: string; name: string; category?: string; minutes: number }[];
}
interface NativeUsageBridge {
  status: () => string;
  snapshot: (sessionStartMs: number) => string;
  request: () => void;
}
function usageBridge(): NativeUsageBridge | undefined {
  return (window as unknown as { StudyFlowUsage?: NativeUsageBridge }).StudyFlowUsage;
}
function currentAbsoluteMinute(): number {
  const d = new Date();
  return ((d.getDay() + 6) % 7) * 1440 + d.getHours() * 60 + d.getMinutes();
}
const EMPTY_ALERTED_KEYS: ReadonlySet<string> = new Set();
function liveOccurrenceKey(block: ScheduleBlock) {
  return `${block.id}@${block.calendarStartMs}`;
}
const LIVE_SUBJECTS: CompanionSubject[] = [
  { id: 'synced-study', code: 'STUDY', name: 'Study session', color: '#4F46E5' },
];
function liveInitialFocus(): CompanionFocusState {
  return { ...makeInitialFocus(), sessionId: 'local-focus', subjectId: 'synced-study',
    sessionTitle: 'Focus session', startedAtAbsMin: null, pendingSyncWhenOnline: false };
}

interface SnoozedWakeUp {
  sourceAlertId: string;
  blockId: string;
  triggerAbsMin: number;
}

interface CompanionContextValue {
  study?: LiveCompanionData['study'];
  reviewOwner?: OfflineFocusOwner;
  // Navigation & overlays
  liveMode: boolean;
  manualCalendarSyncStatus?: ManualCalendarSyncStatus;
  calendarWeekStartMs?: number;
  pcMirrorReadOnly: boolean;
  scheduledSwitchTarget: ScheduledSwitchTarget;
  pcSwitchAvailable: boolean;
  pcSwitchPending: boolean;
  profileName?: string;
  syncOptions?: { autoSync: boolean; intervalSeconds: number; setAutoSync: (enabled: boolean) => void; setIntervalSeconds: (seconds: number) => void };
  activeTab: MobileTabId;
  setActiveTab: (tab: MobileTabId) => void;
  selectedDayIndex: number;
  setSelectedDayIndex: (dayIndex: number) => void;
  selectedBlockId: string | null;
  openEventSheet: (blockId: string) => void;
  closeEventSheet: () => void;
  connectionSheetOpen: boolean;
  setConnectionSheetOpen: (open: boolean) => void;
  pairingOpen: boolean;
  setPairingOpen: (open: boolean) => void;
  handleAndroidBack: () => void;

  // Simulated clock (Asia/Colombo)
  nowAbsMin: number;
  jumpToAbsMin: (targetAbsMin: number) => void;
  advanceClockMinutes: (deltaMin: number) => void;
  resetDemoState: () => void;

  // Data
  subjects: CompanionSubject[];
  blocks: ScheduleBlock[];
  updateBlock: (
    blockId: string,
    patch: Partial<
      Pick<
        ScheduleBlock,
        | 'title'
        | 'startMin'
        | 'durationMin'
        | 'advanceNoticeMin'
        | 'ringAtStart'
        | 'remindAtBedtime'
        | 'wakeAtEnd'
      >
    >
  ) => void;

  // Alerts & notifications
  scheduledAlerts: ScheduledAlert[];
  activeBanner: ScheduledAlert | null;
  activeAlarm: ScheduledAlert | null;
  snoozedWakeUp: SnoozedWakeUp | null;
  dismissActiveBanner: () => void;
  dismissActiveAlarm: () => void;
  snoozeWakeUpAlarm: () => void;
  triggerAlertPreview: (kind: ScheduledAlert['kind']) => void;
  triggerTestAlarm: () => void;

  // Focus & screen time
  focus: CompanionFocusState;
  pendingSessionPrompt: MobilePendingSessionPrompt | null;
  switchToPendingSession: () => void;
  dismissPendingSessionPrompt: () => void;
  startFocusForBlock: (
    blockId?: string, origin?: 'phone' | 'pc' | 'alarm', openFullScreen?: boolean,
    targetPolicy?: 'exact' | 'preferred',
  ) => void;
  startCustomFocus: (subject: string, minutes: number) => void;
  pauseFocus: () => void;
  resumeFocus: () => void;
  takeBreak: (breakMinutes?: number) => void;
  endBreak: () => void;
  finishFocus: () => void;
  startBreakInterval: () => void;
  skipBreakInterval: () => void;
  setFocusFullScreen: (open: boolean) => void;
  simulateFocusIntervalEnd: () => void;

  screenTimeMode: ScreenTimeStateMode;
  setScreenTimeMode: (mode: ScreenTimeStateMode) => void;
  screenTimeTab: 'session' | 'today';
  setScreenTimeTab: (tab: 'session' | 'today') => void;
  sessionScreenTimeApps: AppUsageEntry[];
  todayScreenTimeApps: AppUsageEntry[];

  // Connection, pairing & sync
  connection: CompanionConnectionState;
  forgetPairedPc?: () => void;
  completePairing: (pcName?: string) => void;
  skipPairing: () => void;
  setConnectionMode: (mode: ConnectionMode) => void;
  toggleBluetoothRange: () => void;
  triggerSyncNow: (via?: 'internet' | 'bluetooth') => void;
  stagePcCalendarEdit: () => void;

  // Permissions & settings
  permissions: AndroidPermissionsState;
  setPermission: (key: keyof AndroidPermissionsState, enabled: boolean) => void;
  settings: CompanionSettingsState;
  updateSettings: (patch: Partial<CompanionSettingsState>) => void;
  setTheme: (theme: ThemeId) => void;

  // Reviewer preview viewport controls
  viewport: ViewportPreviewConfig;
  setViewport: (patch: Partial<ViewportPreviewConfig>) => void;

  // Toast feedback inside phone
  phoneToast: string | null;
  showPhoneToast: (msg: string) => void;
}

function calendarForFocusAction(
  current: { live?: LiveCompanionData; blocks: ScheduleBlock[] }, weekStartMs?: number,
): ScheduleBlock[] | undefined {
  if (!current.live?.readCurrentCalendar || weekStartMs === undefined) return current.blocks;
  const accepted = current.live.readCurrentCalendar();
  if (accepted === null) return;
  return accepted === current.live.calendar ? current.blocks : projectCompanionCalendar(accepted, weekStartMs);
}

const CompanionContext = createContext<CompanionContextValue | null>(null);

function makeInitialFocus(): CompanionFocusState {
  return {
    sessionId: 'blk-chem-mon',
    subjectId: 'chem210',
    sessionTitle: 'Organic Reaction Mechanisms',
    phase: 'idle',
    origin: 'phone',
    intervalMinutes: 25,
    breakMinutes: 5,
    totalSeconds: 25 * 60,
    secondsLeft: 25 * 60,
    elapsedActiveSeconds: 0,
    startedAtAbsMin: null,
    pendingSyncWhenOnline: false,
    showFullScreen: false,
    showBreakSheet: false,
  };
}

export const CompanionProvider: React.FC<{ children: React.ReactNode; live?: LiveCompanionData }> = ({ children, live }) => {
  const [activeTab, setActiveTabState] = useState<MobileTabId>('today');
  const [tabHistory, setTabHistory] = useState<MobileTabId[]>(['today']);
  const [demoSelectedDay, setDemoSelectedDay] = useState(0);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [connectionSheetOpen, setConnectionSheetOpen] = useState(false);
  const [pairingOpen, setPairingOpenState] = useState(false);
  const setPairingOpen = useCallback((open: boolean) => {
    if (open && live) { live.onReconnect(); return; }
    setPairingOpenState(open);
  }, [live]);

  const [demoNowAbsMin, setNowAbsMin] = useState(DEMO_START_ABS_MIN);
  const [demoBlocks, setBlocks] = useState<ScheduleBlock[]>(INITIAL_SCHEDULE_BLOCKS);
  const [liveClock, setLiveClock] = useState(companionCalendarClock);
  const [liveSelectedDay, setLiveSelectedDay] = useState<{ weekStartMs: number; dayIndex: number }>();
  const calendarWeekStartMs = live ? liveClock.weekStartMs : undefined;
  const nowAbsMin = live ? liveClock.absoluteMinute : demoNowAbsMin;
  const liveCalendar = live?.calendar;
  const liveBlocks = useMemo(() => projectCompanionCalendar(liveCalendar, liveClock.weekStartMs),
    [liveCalendar, liveClock.weekStartMs]);
  const blocks = live ? liveBlocks : demoBlocks;
  const selectedDayIndex = live
    ? liveSelectedDay?.weekStartMs === liveClock.weekStartMs
      ? liveSelectedDay.dayIndex
      : fromAbsMin(nowAbsMin).dayIndex
    : demoSelectedDay;
  const setSelectedDayIndex = useCallback((dayIndex: number) => {
    if (calendarWeekStartMs === undefined) setDemoSelectedDay(dayIndex);
    else setLiveSelectedDay({ weekStartMs: calendarWeekStartMs, dayIndex });
  }, [calendarWeekStartMs]);
  const [snoozedWakeUp, setSnoozedWakeUp] = useState<SnoozedWakeUp | null>(null);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(() => new Set());
  const [activeBanner, setActiveBanner] = useState<ScheduledAlert | null>(null);
  const [activeAlarm, setActiveAlarm] = useState<ScheduledAlert | null>(null);
  const [pendingSessionPrompt, setPendingSessionPrompt] = useState<MobilePendingSessionPrompt | null>(null);
  const alertedMobileKeysRef = useRef<Set<string>>(new Set());

  const focusOwner = live?.focusOwner ?? STANDALONE_FOCUS_OWNER;
  const [focus, setFocus] = useState<CompanionFocusState>(() => {
    if (!live) return makeInitialFocus();
    try {
      const saved = restoreOfflineFocus(focusOwner);
      if (saved?.focus?.origin === 'phone' && saved.focus.pendingSyncWhenOnline) {
        const f = saved.focus as CompanionFocusState;
        const passed = f.phase === 'focus' || f.phase === 'break'
          ? Math.max(0, Math.floor((Date.now() - Number(saved.at)) / 1000)) : 0;
        const elapsed = f.phase === 'focus' ? passed : Math.min(f.secondsLeft, passed);
        if (f.phase === 'break' && elapsed >= f.secondsLeft) {
          if (f.pausedFocus) {
            return {
              ...f,
              phase: 'paused',
              secondsLeft: f.pausedFocus.secondsLeft,
              totalSeconds: f.pausedFocus.totalSeconds,
              elapsedActiveSeconds: f.pausedFocus.elapsedActiveSeconds,
              intervalMinutes: f.pausedFocus.intervalMinutes,
              startedAtAbsMin: f.pausedFocus.startedAtAbsMin,
              pausedFocus: undefined,
              showFullScreen: false,
            };
          }
          return { ...f, phase: 'idle', secondsLeft: f.intervalMinutes * 60, totalSeconds: f.intervalMinutes * 60, showFullScreen: false };
        }
        return {
          ...f,
          secondsLeft: Math.max(0, f.secondsLeft - elapsed),
          elapsedActiveSeconds: f.elapsedActiveSeconds + (f.phase === 'focus' ? elapsed : 0),
          showFullScreen: false,
        };
      }
    } catch { /* Invalid local state is ignored. */ }
    return liveInitialFocus();
  });
  const activeFocus = useRef({ focus, live, blocks });
  useLayoutEffect(() => { activeFocus.current = { focus, live, blocks }; }, [focus, live, blocks]);
  const finishedLocalRun = useRef<string | undefined>(undefined);
  const pcMirrorReadOnly = hasPcMirror(focus, live) && !canControlPc(live);
  const scheduledSwitchTarget = getScheduledSwitchTarget(focus, live);
  const pendingPcSwitch = useRef<{key:string;targetId:string} | undefined>(undefined);
  const confirmedPcSwitchTarget = useRef<string | undefined>(undefined);
  const [pcSwitchPending,setPcSwitchPending]=useState(false);
  const pcSwitchAvailable = Boolean(hasPcMirror(focus,live) && live?.onFocusSwitch && pendingSessionPrompt?.block.focusSwitchFingerprint);
  const switchPromptRef = useRef<typeof pendingSessionPrompt>(null);
  useLayoutEffect(() => {
    switchPromptRef.current = pendingSessionPrompt;
    return () => { switchPromptRef.current = null; };
  }, [pendingSessionPrompt]);
  useEffect(() => {
    if (!live) return;
    if (focus.origin === 'phone' && focus.pendingSyncWhenOnline) {
      if (focus.phase === 'completed') {
        const record = phoneRecord(focus, 'completed', Date.now());
        if (record && record.elapsedSeconds > 0) queueOfflineRecord(focusOwner, record);
        writeStoredLocalFocus(focusOwner, undefined);
      } else writeStoredLocalFocus(focusOwner, { at: Date.now(), focus });
    } else writeStoredLocalFocus(focusOwner, undefined);
  }, [Boolean(live), focus, focusOwner]);
  const pcWasRunning = useRef(false);
  const [sessionStartEpoch, setSessionStartEpoch] = useState(0);
  const [measuredSessionUsage, setMeasuredSessionUsage] = useState<AppUsageEntry[]>([]);
  const [measuredTodayUsage, setMeasuredTodayUsage] = useState<AppUsageEntry[]>([]);
  const [screenTimeMode, setScreenTimeModeState] = useState<ScreenTimeStateMode>(live ? 'permission_needed' : 'measured');
  const [screenTimeTab, setScreenTimeTab] = useState<'session' | 'today'>('today');

  const [connection, setConnection] = useState<CompanionConnectionState>(live ? {
    isPaired: live.isPaired, pcName: live.pcName, mode: live.connected ? 'internet' : 'offline',
    internetAvailable: Boolean(live.connected), bluetoothNearby: false,
    lastSyncedLabel: live.lastSync ? new Date(live.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : 'Not synced',
    pendingPcEdit: null,
  } : {
    isPaired: true,
    pcName: "Maya's StudyFlow PC",
    mode: 'internet',
    internetAvailable: true,
    bluetoothNearby: true,
    lastSyncedLabel: '7:12 AM',
    pendingPcEdit: null,
  });

  const [permissions, setPermissions] = useState<AndroidPermissionsState>(live ? {
    notifications: Boolean(live.alarmStatus?.notifications),
    exactAlarms: Boolean(live.alarmStatus?.exact),
    usageAccess: false,
  } : {
    notifications: true,
    exactAlarms: true,
    usageAccess: true,
  });

  const [settings, setSettings] = useState<CompanionSettingsState>(() => {
    const defaults: CompanionSettingsState = {
      theme: 'light', accentColor: '#3D6B59', deepFocus: false,
      breaksEnabled: true, defaultBreakMinutes: 5,
      defaultAdvanceNotice: 15, defaultRingAtStart: true,
      defaultRemindAtBedtime: true, defaultWakeAtEnd: true,
    };
    if (!live) return defaults;
    try {
      const saved = JSON.parse(localStorage.getItem('studyflow.phone.appearance') || 'null');
      if (saved && typeof saved === 'object') return {
        ...defaults,
        deepFocus: saved.deepFocus === true,
        breaksEnabled: saved.breaksEnabled !== false,
        defaultBreakMinutes: clampBreakMinutes(Number(saved.defaultBreakMinutes ?? 5)),
        theme: ['light', 'dark', 'midnight', 'ocean', 'forest', 'warm', 'mist', 'plum', 'espresso'].includes(saved.theme) ? saved.theme : defaults.theme,
        accentColor: /^#[0-9A-Fa-f]{6}$/.test(saved.accentColor) ? saved.accentColor : defaults.accentColor,
      };
    } catch { /* Keep defaults. */ }
    return defaults;
  });

  useEffect(() => {
    if (!live) return;
    localStorage.setItem('studyflow.phone.appearance', JSON.stringify({
      theme: settings.theme,
      accentColor: settings.accentColor,
      deepFocus: settings.deepFocus === true,
      breaksEnabled: settings.breaksEnabled !== false,
      defaultBreakMinutes: clampBreakMinutes(settings.defaultBreakMinutes ?? 5),
    }));
  }, [Boolean(live), settings.theme, settings.accentColor, settings.deepFocus, settings.breaksEnabled, settings.defaultBreakMinutes]);

  const [viewport, setViewportState] = useState<ViewportPreviewConfig>({
    widthDp: 390,
    fontScale: 1,
  });

  const [phoneToast, setPhoneToast] = useState<string | null>(null);

  const showPhoneToast = useCallback((msg: string) => {
    setPhoneToast(msg);
  }, []);

  useEffect(() => {
    if (!phoneToast) return;
    const t = window.setTimeout(() => setPhoneToast(null), 2800);
    return () => window.clearTimeout(t);
  }, [phoneToast]);

  const scheduledAlerts = useMemo(
    () => buildAlertSchedule(blocks, COMPANION_SUBJECTS, snoozedWakeUp),
    [blocks, snoozedWakeUp]
  );

  // The installed app uses native Android alarms, not the preview's simulated alarm.
  useEffect(() => {
    if (live) return;
    const initial = findExactAlertAtTime(scheduledAlerts, DEMO_START_ABS_MIN, new Set());
    if (initial && initial.kind === 'study_headsup') {
      setActiveBanner(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!live) return;
    setConnection(prev => ({
      ...prev,
      isPaired: live.isPaired,
      pcName: live.pcName,
      mode: live.busy ? 'syncing' : live.connected ? 'internet' : 'offline',
      internetAvailable: Boolean(live.connected),
      bluetoothNearby: false,
      lastSyncedLabel: live.lastSync ? new Date(live.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : 'Not synced',
      pendingPcEdit: null,
    }));
  }, [live?.calendar, live?.pcName, live?.isPaired, live?.connected, live?.lastSync, live?.busy]);

  useEffect(() => {
    if (!live) return;
    const tick = () => {
      const current = companionCalendarClock();
      setLiveClock(previous => previous.weekStartMs === current.weekStartMs &&
        previous.absoluteMinute === current.absoluteMinute ? previous : current);
    };
    tick();
    const timer = window.setInterval(tick, 15000);
    // WebView/background throttling should not show a stale week on return.
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [Boolean(live)]);

  useEffect(() => {
    if (!live) return;
    const refresh = () => {
      try {
        const bridge = usageBridge();
        if (!bridge) throw new Error('Usage bridge unavailable');
        const result = JSON.parse(bridge.snapshot(sessionStartEpoch)) as UsageResult;
        setPermissions(prev => ({
          ...prev,
          usageAccess: result.granted,
          notifications: Boolean(live.alarmStatus?.notifications),
          exactAlarms: Boolean(live.alarmStatus?.exact),
        }));
        setScreenTimeModeState(result.granted ? 'measured' : 'permission_needed');
        const colorSet = ['#4F46E5', '#0D9488', '#E87929', '#7C3AED', '#0284C7', '#DC2626'];
        const convert = (rows: UsageResult['today']): AppUsageEntry[] =>
          (rows ?? []).map((item, index) => ({
            id: item.id, name: item.name, category: item.category || 'Other',
            minutes: item.minutes, color: colorSet[index % colorSet.length],
          }));
        setMeasuredSessionUsage(convert(result.session));
        setMeasuredTodayUsage(convert(result.today));
      } catch {
        setScreenTimeModeState('permission_needed');
        setMeasuredSessionUsage([]);
        setMeasuredTodayUsage([]);
      }
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const interval = window.setInterval(refresh, 15000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(interval);
    };
  }, [Boolean(live), sessionStartEpoch, live?.alarmStatus?.notifications, live?.alarmStatus?.exact]);

  // PC is the source of truth. Time correction uses the server time returned by
  // the companion protocol, not the phone clock or a simulated demo clock.
  useEffect(() => {
    const remote = live?.pcFocus;
    if (!live?.connected || !remote?.focus?.timer) return;
    const timer = remote.focus.timer;
    // Windows records the run's start even if it was paused before the first tick.
    // Mirroring that identity here does not make it an offline phone record.
    const pcStartedAt = typeof timer.startedAtMs === 'number' && Number.isSafeInteger(timer.startedAtMs) &&
      timer.startedAtMs > 0 ? timer.startedAtMs : undefined;
    const pcElapsed = timer.running
      ? Math.max(0, Math.floor((remote.serverNowMs - remote.focus.at) / 1000))
      : 0;
    const secondsLeft = timer.mode === 'Stopwatch' && timer.phase === 'focus'
      ? 0 : Math.max(0, timer.secondsLeft - pcElapsed);
    // Pomodoro and Countdown keep accumulating PC focus after reaching zero.
    const elapsed = Math.max(0, timer.elapsedSeconds + (timer.phase === 'focus' ?
      timer.mode === 'Stopwatch' ? Math.min(pcElapsed, Math.max(0, 36000 - timer.elapsedSeconds)) : pcElapsed : 0));
    const phase: CompanionFocusState['phase'] = timer.completionModalOpen
      ? 'completed'
      : timer.running
      ? timer.phase === 'break' ? 'break' : 'focus'
      : timer.phase === 'break'
      ? 'break_paused'
      : timer.elapsedSeconds > 0 || pcStartedAt !== undefined || Boolean(timer.pausedFocus)
      ? 'paused'
      : 'idle';
    const mappedPausedFocus = timer.pausedFocus
      ? {
          secondsLeft: timer.pausedFocus.secondsLeft,
          totalSeconds: timer.pausedFocus.totalSeconds,
          elapsedActiveSeconds: timer.pausedFocus.elapsedSeconds,
          intervalMinutes: Math.max(1, Math.round(timer.pausedFocus.totalSeconds / 60)),
          startedAtAbsMin: currentAbsoluteMinute(),
        }
      : undefined;
    setFocus(prev => {
      // Preserve a locally running timer if Windows reports no active session.
      if (prev.origin === 'phone' && prev.pendingSyncWhenOnline && prev.localRunId && prev.phase !== 'completed') {
        const receipt = ownOfflineReceipt(remote.focus?.offlineReceipts, prev.localRunId);
        if (!receipt && timer.mobileRunId !== prev.localRunId) return prev;
      }
      return ({
      ...prev,
      sessionId: timer.calendarSessionId ?? 'pc-timer',
      subjectId: timer.subjectId || 'synced-study',
      localRunId: undefined, startedAtMs: pcStartedAt, customSubject: undefined,
      sessionTitle: timer.taskTitle || 'PC Focus Timer',
      phase,
      origin: 'pc',
      pcMode: timer.mode,
      intervalMinutes: Math.max(1, Math.round((timer.pausedFocus?.totalSeconds ?? timer.totalSeconds) / 60)),
      breakMinutes: clampBreakMinutes(timer.breakDurationMin ?? 5),
      totalSeconds: timer.totalSeconds,
      secondsLeft,
      elapsedActiveSeconds: timer.phase === 'break' ? timer.elapsedSeconds : elapsed,
      startedAtAbsMin: currentAbsoluteMinute(),
      pausedFocus: mappedPausedFocus,
      pendingSyncWhenOnline: false,
      showBreakSheet: false,
    }); });
    if (timer.running && !pcWasRunning.current) {
      setActiveTabState('focus');
      if (timer.phase === 'focus' && (!timer.calendarSessionId ||
          (timer.calendarSessionId !== pendingPcSwitch.current?.targetId &&
           timer.calendarSessionId !== confirmedPcSwitchTarget.current))) {
        showPhoneToast('Focus started on your PC · timer synchronized');
      }
      if (!sessionStartEpoch) setSessionStartEpoch(Date.now() - elapsed * 1000);
    }
    if (confirmedPcSwitchTarget.current===timer.calendarSessionId) confirmedPcSwitchTarget.current=undefined;
    if (phase === 'idle') setSessionStartEpoch(0);
    pcWasRunning.current = timer.running;
  }, [live?.pcFocus, live?.connected]);

  const actionPhase = focus.phase;
  const lastActionPhase = useRef(actionPhase);
  useEffect(() => {
    if (lastActionPhase.current !== actionPhase) {
      playSessionStartChime();
      lastActionPhase.current = actionPhase;
    }
  }, [actionPhase]);

  const localOvertimeReached = focus.origin === 'phone' && Boolean(focus.localRunId) &&
    focus.phase === 'focus' && focus.secondsLeft === 0 && focus.elapsedActiveSeconds >= focus.totalSeconds;
  const localOvertimeNotified = useRef(localOvertimeReached ? focus.localRunId : undefined);
  useEffect(() => {
    if (!focus.localRunId) { localOvertimeNotified.current = undefined; return; }
    if (localOvertimeReached && localOvertimeNotified.current !== focus.localRunId) {
      localOvertimeNotified.current = focus.localRunId;
      playSessionStartChime();
      showBrowserSessionNotification('Planned focus time reached', 'Your session is continuing in overtime. Finish when ready.');
    }
  }, [localOvertimeReached, focus.localRunId]);

  // Live 1-second timer tick when focus or break is actively running
  useEffect(() => {
    if (focus.phase !== 'focus' && focus.phase !== 'break') return;
    let lastTick = Date.now();
    const interval = window.setInterval(() => {
      const step = Math.floor((Date.now() - lastTick) / 1000);
      if (step <= 0) return;
      lastTick += step * 1000;
      setFocus((prev) => {
        if (prev.phase !== 'focus' && prev.phase !== 'break') return prev;
        if (prev.origin === 'pc' && prev.pcMode === 'Stopwatch' && prev.phase === 'focus') {
          return { ...prev, elapsedActiveSeconds: prev.elapsedActiveSeconds + step };
        }
        if (prev.phase === 'focus') {
          return { ...prev, secondsLeft: Math.max(0, prev.secondsLeft - step), elapsedActiveSeconds: prev.elapsedActiveSeconds + step };
        }
        if (prev.secondsLeft <= step) {
          // Project the clock, not the phase. A cached PC break must never become
          // a phone-owned idle slot while waiting for Windows to publish its next state.
          if (hasPcMirror(prev, activeFocus.current.live)) {
            return prev.secondsLeft > 0 ? { ...prev, secondsLeft: 0 } : prev;
          }
          // Break finished: if mid-session break, restore paused focus WITHOUT auto-starting!
          if (prev.pausedFocus) {
            return {
              ...prev,
              phase: 'paused',
              secondsLeft: prev.pausedFocus.secondsLeft,
              totalSeconds: prev.pausedFocus.totalSeconds,
              elapsedActiveSeconds: prev.pausedFocus.elapsedActiveSeconds,
              intervalMinutes: prev.pausedFocus.intervalMinutes,
              startedAtAbsMin: prev.pausedFocus.startedAtAbsMin,
              pausedFocus: undefined,
            };
          }
          return {
            ...prev,
            secondsLeft: prev.intervalMinutes * 60,
            totalSeconds: prev.intervalMinutes * 60,
            phase: 'idle',
          };
        }
        return {
          ...prev,
          secondsLeft: prev.secondsLeft - step,
        };
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [focus.phase]);

  const setActiveTab = useCallback((tab: MobileTabId) => {
    setActiveTabState(tab);
    setTabHistory((prev) => (prev[prev.length - 1] === tab ? prev : [...prev.slice(-6), tab]));
  }, []);

  const openEventSheet = useCallback((blockId: string) => {
    setSelectedBlockId(blockId);
  }, []);

  const closeEventSheet = useCallback(() => {
    setSelectedBlockId(null);
  }, []);

  /**
   * Evaluates and surfaces ONLY the exact alert matching `targetAbsMin`.
   * Never replays skipped earlier notifications on direct clock jumps.
   */
  const activateAlertForMinute = useCallback(
    (
      targetAbsMin: number,
      alertsList: ScheduledAlert[],
      dismissedSet: Set<string>,
      perms: AndroidPermissionsState,
      currentFocus: CompanionFocusState
    ) => {
      // Check if an active 25-min focus interval ends at this exact target minute
      if (
        !live && currentFocus.phase === 'focus' &&
        currentFocus.startedAtAbsMin !== null &&
        targetAbsMin >= currentFocus.startedAtAbsMin + currentFocus.intervalMinutes
      ) {
        setFocus((prev) => ({
          ...prev,
          secondsLeft: 0,
          elapsedActiveSeconds: prev.intervalMinutes * 60,
          phase: 'paused',
          showBreakSheet: true,
        }));
        if (perms.notifications) {
          const targetDate = fromAbsMin(targetAbsMin);
          setActiveBanner({
            id: `focus_break_prompt:${currentFocus.sessionId}:${targetAbsMin}`,
            kind: 'focus_break_prompt',
            blockId: currentFocus.sessionId,
            blockRevision: 0,
            triggerAbsMin: targetAbsMin,
            title: 'Focus interval complete',
            subtitle: `Take a ${currentFocus.breakMinutes}-minute break before resuming`,
            subjectId: currentFocus.subjectId,
            exactTimeLabel: formatMinutes12h(targetDate.minuteOfDay),
            dateLabel: 'Today',
            suggestedBreakMin: currentFocus.breakMinutes,
          });
        }
        setActiveAlarm(null);
        return;
      }

      const exact = findExactAlertAtTime(alertsList, targetAbsMin, dismissedSet);
      if (!exact) {
        setActiveBanner(null);
        setActiveAlarm(null);
        return;
      }

      if (exact.kind === 'study_start_alarm' || exact.kind === 'sleep_wakeup_alarm') {
        if (!perms.exactAlarms) {
          setActiveAlarm(null);
          setActiveBanner(null);
          showPhoneToast('Alarm blocked — enable Exact alarms in Settings');
          return;
        }
        setActiveBanner(null);
        setActiveAlarm(exact);
      } else {
        if (!perms.notifications) {
          setActiveBanner(null);
          return;
        }
        setActiveAlarm(null);
        setActiveBanner(exact);
      }
    },
    [showPhoneToast, live]
  );

  const jumpToAbsMin = useCallback(
    (targetAbsMin: number) => {
      if (activeFocus.current.live) return;
      const clamped = Math.max(0, Math.min(6 * 1440 + 1439, Math.round(targetAbsMin)));
      const { dayIndex } = fromAbsMin(clamped);
      setNowAbsMin(clamped);
      setSelectedDayIndex(dayIndex);

      // If focus is running and we jump forward inside the focus interval, advance timer smoothly
      let nextFocusState = focus;
      if (focus.phase === 'focus' && focus.startedAtAbsMin !== null) {
        const elapsedMin = Math.max(0, clamped - focus.startedAtAbsMin);
        const remainingSec = Math.max(0, (focus.intervalMinutes - elapsedMin) * 60);
        nextFocusState = {
          ...focus,
          secondsLeft: remainingSec,
          elapsedActiveSeconds: Math.min(focus.intervalMinutes * 60, elapsedMin * 60),
        };
        setFocus(nextFocusState);
      }

      activateAlertForMinute(clamped, scheduledAlerts, dismissedAlertIds, permissions, nextFocusState);
    },
    [activateAlertForMinute, dismissedAlertIds, focus, permissions, scheduledAlerts]
  );

  const advanceClockMinutes = useCallback(
    (deltaMin: number) => {
      jumpToAbsMin(nowAbsMin + deltaMin);
    },
    [jumpToAbsMin, nowAbsMin]
  );

  /**
   * Edits a block and increments its revision so any previously scheduled or currently
   * displayed alert belonging to the old schedule is immediately cancelled and replaced.
   */
  const updateBlock = useCallback(
    (
      blockId: string,
      patch: Partial<
        Pick<
          ScheduleBlock,
          | 'title'
          | 'startMin'
          | 'durationMin'
          | 'advanceNoticeMin'
          | 'ringAtStart'
          | 'remindAtBedtime'
          | 'wakeAtEnd'
        >
      >
    ) => {
      let updatedBlocks: ScheduleBlock[] = [];
      setBlocks((prev) => {
        updatedBlocks = prev.map((b) =>
          b.id === blockId ? { ...b, ...patch, revision: b.revision + 1 } : b
        );
        return updatedBlocks;
      });

      // Cancel stale snooze if the edited block is the snoozed sleep block
      const nextSnooze =
        snoozedWakeUp && snoozedWakeUp.blockId === blockId ? null : snoozedWakeUp;
      if (nextSnooze !== snoozedWakeUp) {
        setSnoozedWakeUp(null);
      }

      // Immediately recompute alerts and cancel any currently visible stale banner/alarm for this block
      const recomputed = buildAlertSchedule(updatedBlocks, COMPANION_SUBJECTS, nextSnooze);
      setActiveBanner((curr) => (curr?.blockId === blockId ? null : curr));
      setActiveAlarm((curr) => (curr?.blockId === blockId ? null : curr));

      // Check if an updated alert now matches the current simulated minute
      const exactNow = findExactAlertAtTime(recomputed, nowAbsMin, dismissedAlertIds);
      if (exactNow && exactNow.blockId === blockId) {
        if (exactNow.kind === 'study_headsup' || exactNow.kind === 'bedtime_reminder') {
          if (permissions.notifications) setActiveBanner(exactNow);
        } else if (permissions.exactAlarms) {
          setActiveAlarm(exactNow);
        }
      }

      // Sync focus title if linked to the edited block
      if (patch.title && focus.sessionId === blockId) {
        setFocus((prev) => hasPcMirror(prev, activeFocus.current.live) ? prev : { ...prev, sessionTitle: patch.title! });
      }
    },
    [dismissedAlertIds, focus.sessionId, nowAbsMin, permissions, snoozedWakeUp]
  );

  const dismissActiveBanner = useCallback(() => {
    if (activeBanner) {
      setDismissedAlertIds((prev) => new Set(prev).add(activeBanner.id));
    }
    setActiveBanner(null);
  }, [activeBanner]);

  const dismissActiveAlarm = useCallback(() => {
    if (activeAlarm) {
      setDismissedAlertIds((prev) => new Set(prev).add(activeAlarm.id));
      if (activeAlarm.isSnoozed) {
        setSnoozedWakeUp(null);
      }
    }
    setActiveAlarm(null);
  }, [activeAlarm]);

  const snoozeWakeUpAlarm = useCallback(() => {
    if (!activeAlarm || activeAlarm.kind !== 'sleep_wakeup_alarm') return;
    const snoozeTarget = nowAbsMin + 5;
    setDismissedAlertIds((prev) => new Set(prev).add(activeAlarm.id));
    setSnoozedWakeUp({
      sourceAlertId: activeAlarm.snoozeSourceId ?? activeAlarm.id,
      blockId: activeAlarm.blockId ?? 'blk-sleep-mon',
      triggerAbsMin: snoozeTarget,
    });
    setActiveAlarm(null);
    const { minuteOfDay } = fromAbsMin(snoozeTarget);
    showPhoneToast(`Snoozed · will ring once at ${formatMinutes12h(minuteOfDay)}`);
  }, [activeAlarm, nowAbsMin, showPhoneToast]);

  const startFocusForBlock = useCallback(
    (
      blockId?: string, origin: 'phone' | 'pc' | 'alarm' = 'phone', openFullScreen = false,
      targetPolicy: 'exact' | 'preferred' = 'exact',
    ) => {
      const latest = activeFocus.current;
      const { focus: currentFocus, live: latestLive } = latest;
      const clockTime = latestLive ? new Date() : undefined;
      const liveNow = clockTime ? companionCalendarClock(clockTime) : undefined;
      if (latestLive && (latestLive.focusOwner !== live?.focusOwner ||
          liveNow?.weekStartMs !== calendarWeekStartMs)) return;
      if (hasPcMirror(currentFocus, latestLive) && !canControlPc(latestLive)) {
        showPhoneToast(PC_MIRROR_RECONNECT);
        return;
      }
      const currentBlocks = calendarForFocusAction(latest, liveNow?.weekStartMs);
      if (!currentBlocks) return;
      const currentMinute = liveNow?.absoluteMinute ?? nowAbsMin;
      const requested = currentBlocks.find(block => block.id === blockId);
      const finished = requested?.type === 'study' && !isActionableCompanionStudy(requested);
      if (blockId && targetPolicy === 'exact') {
        if (finished) {
          showPhoneToast('This study session is completed or missed on your PC.');
          return;
        }
        if (latestLive && !requested) {
          showPhoneToast('This study session is no longer available. Check your calendar.');
          return;
        }
      }
      // Generic idle Start can prefer its remembered block, but never an ineligible lesson.
      const exact = finished ? undefined : requested;
      const target: ScheduleBlock =
        exact ??
        currentBlocks.find((b) => {
          if (!isActionableCompanionStudy(b)) return false;
          const start = b.dayIndex * 1440 + b.startMin;
          return currentMinute >= start && currentMinute < start + b.durationMin;
        }) ??
        currentBlocks.find((b) => isActionableCompanionStudy(b) && b.dayIndex === fromAbsMin(currentMinute).dayIndex) ??
        currentBlocks.find(isActionableCompanionStudy) ??
        { id: 'local-focus', revision: 0, type: 'study', title: 'Focus session',
          subjectId: 'synced-study', dayIndex: fromAbsMin(currentMinute).dayIndex,
          startMin: fromAbsMin(currentMinute).minuteOfDay, durationMin: 25, advanceNoticeMin: 0,
          ringAtStart: false, focusIntervalMin: 25, remindAtBedtime: false, wakeAtEnd: false };

      if (live?.connected || canControlPc(latestLive)) {
        if (live?.onFocusCommand?.('start', target.id === 'local-focus' ? '' : target.id)) {
          setActiveTab('focus');
          showPhoneToast('Start request sent to PC');
        } else showPhoneToast(PC_MIRROR_RECONNECT);
        return;
      }

      const computed = getMobileBlockFocusSeconds(target, currentMinute, clockTime?.getSeconds() ?? 0);
      const intervalMin = computed.minutes;
      const totalSec = computed.seconds;
      const breakMin = clampBreakMinutes(settings.defaultBreakMinutes ?? 5);
      const startMinute =
        origin === 'alarm' ? getBlockStartAbs(target) : currentMinute;

      if (activeAlarm) {
        setDismissedAlertIds((prev) => new Set(prev).add(activeAlarm.id));
        setActiveAlarm(null);
      }
      setActiveBanner(null);

      if (live) setSessionStartEpoch(Date.now());
      setFocus({
        sessionId: target.id,
        ...(live ? { localRunId: 'phone-' + crypto.randomUUID(), startedAtMs: Date.now() } : {}),
        subjectId: target.subjectId ?? 'chem210',
        sessionTitle: target.title,
        phase: 'focus',
        origin: live ? 'phone' : origin,
        intervalMinutes: intervalMin,
        breakMinutes: breakMin,
        totalSeconds: totalSec,
        secondsLeft: totalSec,
        elapsedActiveSeconds: 0,
        startedAtAbsMin: startMinute,
        pausedFocus: undefined,
        pendingSyncWhenOnline: Boolean(live) || connection.mode === 'offline',
        showFullScreen: openFullScreen,
        showBreakSheet: false,
      });

      setActiveTab('focus');
      if (live) {
        showPhoneToast(computed.isInProgress ? 'Started for remainder of current session' : 'Focus timer started locally on your phone');
      } else if (origin === 'pc') {
        showPhoneToast(`Focus started on ${connection.pcName}`);
      } else if (origin === 'alarm') {
        showPhoneToast(`Focus started · ${intervalMin} min`);
      }
    },
    [activeAlarm, calendarWeekStartMs, connection.mode, connection.pcName, nowAbsMin, setActiveTab, settings.defaultBreakMinutes, showPhoneToast, live]
  );

  // Detect planned study blocks starting while a Pomodoro/Custom/other timer is running on mobile
  const isMobileFocusEngaged =
    focus.phase === 'focus' ||
    focus.phase === 'paused' ||
    focus.phase === 'break' ||
    focus.phase === 'break_paused';

  useEffect(() => {
    if (!isMobileFocusEngaged) {
      setPendingSessionPrompt(null);
      return;
    }

    const evaluate = () => {
      const clockTime = live ? new Date() : undefined;
      const liveNow = clockTime ? companionCalendarClock(clockTime) : undefined;
      if (liveNow && liveNow.weekStartMs !== calendarWeekStartMs) return;
      const activeMin = liveNow?.absoluteMinute ?? nowAbsMin;
      const secOffset = clockTime?.getSeconds() ?? 0;

      setPendingSessionPrompt((existing) => {
        if (!existing) return null;
        if (focus.sessionId === existing.block.id) return null;
        const block = live ? blocks.find(b => isActionableCompanionStudy(b) && liveOccurrenceKey(b) === existing.occurrenceKey) : existing.block;
        if (!block) return null;
        const startAbs = getBlockStartAbs(block);
        if (activeMin < startAbs || activeMin >= startAbs + block.durationMin) return null;
        const fresh = getMobileBlockFocusSeconds(block, activeMin, secOffset);
        return { ...existing, block, remainingSeconds: fresh.seconds };
      });

      const detected = detectMobilePlannedSessionInterruption({
        blocks: blocks.filter(isActionableCompanionStudy),
        focus,
        nowAbsMin: activeMin,
        nowSecondOffset: secOffset,
        alertedKeys: live ? EMPTY_ALERTED_KEYS : alertedMobileKeysRef.current,
      });
      if (detected) {
        const occurrenceKey = live ? liveOccurrenceKey(detected.block) : detected.occurrenceKey;
        if (alertedMobileKeysRef.current.has(occurrenceKey)) return;
        alertedMobileKeysRef.current.add(occurrenceKey);
        setPendingSessionPrompt({ ...detected, occurrenceKey });
        playSessionStartChime();
        if (permissions.notifications) {
          showBrowserSessionNotification(
            'Planned session starting',
            `${detected.block.title} (${formatHoursMinutesCompact(detected.remainingSeconds)} left)`
          );
        }
      }
    };

    evaluate();
    const interval = window.setInterval(evaluate, 1000);
    return () => window.clearInterval(interval);
  }, [
    isMobileFocusEngaged,
    blocks,
    focus.phase,
    focus.sessionId,
    nowAbsMin,
    calendarWeekStartMs,
    permissions.notifications,
    Boolean(live),
  ]);

  const dismissPendingSessionPrompt = useCallback(() => {
    setPendingSessionPrompt(null);
  }, []);

  const switchToPendingSession = useCallback(() => {
    const currentPrompt = switchPromptRef.current;
    if (!pendingSessionPrompt || !currentPrompt ||
        pendingSessionPrompt.occurrenceKey !== currentPrompt.occurrenceKey) return;
    const latest = activeFocus.current;
    if (live?.focusOwner !== latest.live?.focusOwner || !sameActionTarget(focus, latest.focus)) return;

    const liveNow = live ? companionCalendarClock() : undefined;
    if (liveNow && liveNow.weekStartMs !== calendarWeekStartMs) return;
    const currentBlocks = calendarForFocusAction(latest, liveNow?.weekStartMs);
    const targetBlock = currentBlocks?.find(block => block.id === currentPrompt.block.id && block.type === 'study' &&
      (live ? liveOccurrenceKey(block) === currentPrompt.occurrenceKey
        : block.dayIndex === currentPrompt.block.dayIndex && block.startMin === currentPrompt.block.startMin));
    if (targetBlock && !isActionableCompanionStudy(targetBlock)) {
      showPhoneToast('This study session is completed or missed on your PC.');
      return;
    }
    // Ordinary Start cannot atomically save the old Windows run and start the
    // new one. Never queue an outgoing record or send Start for an engaged PC.
    const destination = getScheduledSwitchTarget(latest.focus, latest.live);
    if (destination === 'reconnect') {
      showPhoneToast(PC_MIRROR_RECONNECT);
      return;
    }
    if (destination === 'pc-engaged') {
      if (pendingPcSwitch.current) return;
      if (!hasPcMirror(latest.focus,latest.live) || !targetBlock?.focusSwitchFingerprint || !targetBlock.calendarStartMs ||
          currentPrompt.block.focusSwitchFingerprint !== targetBlock.focusSwitchFingerprint) {
        showPhoneToast(PC_SWITCH_ON_DESKTOP);
        return;
      }
      const result = latest.live?.onFocusSwitch?.({id:targetBlock.id,startAtMs:targetBlock.calendarStartMs,
        durationMinutes:targetBlock.durationMin,fingerprint:targetBlock.focusSwitchFingerprint});
      if (!result) {showPhoneToast(PC_SWITCH_ON_DESKTOP);return;}
      const key=currentPrompt.occurrenceKey;
      const owner=latest.live?.focusOwner;
      pendingPcSwitch.current={key,targetId:targetBlock.id};
      setPcSwitchPending(true);
      showPhoneToast('Waiting for Windows to save the switch…');
      void result.then(outcome=>{
        if (pendingPcSwitch.current?.key!==key) return;
        pendingPcSwitch.current=undefined;
        setPcSwitchPending(false);
        if (activeFocus.current.live?.focusOwner!==owner) return;
        if (outcome==='saved') {
          confirmedPcSwitchTarget.current=targetBlock.id;
          setPendingSessionPrompt(previous=>previous?.occurrenceKey===key?null:previous);
          showPhoneToast(`Switched to ${targetBlock.title} on Windows.`);
        } else showPhoneToast('Could not confirm the switch. Check the timer on your PC before trying again.');
      });
      return;
    }

    if (!targetBlock) return;
    const activeMin = liveNow?.absoluteMinute ?? nowAbsMin;
    const start = getBlockStartAbs(targetBlock);
    if (activeMin < start || activeMin >= start + targetBlock.durationMin) return;

    const outgoing = latest.focus;
    const effectiveElapsed = outgoing.pausedFocus?.elapsedActiveSeconds ?? outgoing.elapsedActiveSeconds;
    const loggedMinutes = Math.floor(Math.max(0, effectiveElapsed) / 60);
    let logged = !live;
    if (live && outgoing.origin === 'phone' && effectiveElapsed > 0) {
      try {
        const record = phoneRecord(outgoing, 'completed', Date.now());
        if (!record) throw new Error('Missing session identity');
        queueOfflineRecord(focusOwner, record);
        logged = true;
      } catch {
        showPhoneToast('Could not save this session. The current timer is still open.');
        return;
      }
    }

    switchPromptRef.current = null;
    setPendingSessionPrompt(null);
    startFocusForBlock(targetBlock.id, 'phone');
    // Windows' accepted reply only means Start was enqueued. Do not replace
    // its "request sent" notice with a claim that the new timer already began.
    if (destination === 'local' && logged && loggedMinutes >= 1) {
      showPhoneToast(`Logged ${loggedMinutes}m & started ${targetBlock.title}`);
    }
  }, [pendingSessionPrompt, focus, focusOwner, live, nowAbsMin, calendarWeekStartMs, startFocusForBlock, showPhoneToast]);

  const startCustomFocus = useCallback((subject: string, minutes: number) => {
    const latest = activeFocus.current;
    if (hasPcMirror(latest.focus, latest.live) && !canControlPc(latest.live)) {
      showPhoneToast(PC_MIRROR_RECONNECT);
      return;
    }
    if (latest.focus.phase !== 'idle' && latest.focus.phase !== 'completed') return;
    const chosen = live?.subjects?.find(s => s.id === subject || s.name.toLowerCase() === subject.trim().toLowerCase());
    const title = chosen?.name ?? subject.trim();
    if (!title || !Number.isFinite(minutes) || minutes < 1 || minutes > MAX_FOCUS_MINUTES) return;
    const clampedMinutes = clampFocusMinutes(minutes);
    const breakMin = clampBreakMinutes(settings.defaultBreakMinutes ?? 5);
    setSessionStartEpoch(Date.now());
    const id = 'phone-' + crypto.randomUUID();
    setFocus({
      ...liveInitialFocus(),
      sessionId: id,
      localRunId: id,
      startedAtMs: Date.now(),
      sessionTitle: title,
      customSubject: title,
      subjectId: chosen?.id || 'synced-study',
      phase: 'focus',
      origin: 'phone',
      intervalMinutes: clampedMinutes,
      breakMinutes: breakMin,
      totalSeconds: clampedMinutes * 60,
      secondsLeft: clampedMinutes * 60,
      pausedFocus: undefined,
      startedAtAbsMin: currentAbsoluteMinute(),
      pendingSyncWhenOnline: Boolean(live) || connection.mode === 'offline',
    });
    setActiveTab('focus');
    showPhoneToast('Custom timer started on this phone');
  }, [connection.mode, focus.phase, live, setActiveTab, settings.defaultBreakMinutes, showPhoneToast]);

  // A command offered by an old render may not act on either a different run
  // or a link that has already failed. A live PC mirror never enters local controls.
  const handlePcAction = useCallback((
    visible: CompanionFocusState, renderedLive: LiveCompanionData | undefined,
    command: CompanionFocusCommand, confirmation: string, sessionId?: string,
  ) => {
    const current = activeFocus.current;
    if (!current.live) return false;
    if (renderedLive?.focusOwner !== current.live.focusOwner || !sameActionTarget(visible, current.focus)) return true;
    if (current.focus.origin !== 'pc') return false;
    if (renderedLive?.onFocusCommand?.(command, sessionId)) showPhoneToast(confirmation);
    else showPhoneToast(PC_MIRROR_RECONNECT);
    return true;
  }, [showPhoneToast]);

  const pauseFocus = useCallback(() => {
    if (handlePcAction(focus, live, 'pause', 'Pause request sent to PC')) return;
    setFocus((prev) => ({
      ...prev,
      phase: prev.phase === 'break' ? 'break_paused' : 'paused',
      pendingSyncWhenOnline: connection.mode === 'offline' ? true : prev.pendingSyncWhenOnline,
    }));
  }, [connection.mode, focus, live, handlePcAction]);

  const resumeFocus = useCallback(() => {
    if (handlePcAction(focus, live, 'resume', 'Resume request sent to PC')) return;
    setFocus((prev) => ({
      ...prev,
      phase: prev.phase === 'break_paused' ? 'break' : 'focus',
      pendingSyncWhenOnline: connection.mode === 'offline' ? true : prev.pendingSyncWhenOnline,
    }));
  }, [connection.mode, focus, live, handlePcAction]);

  const takeBreak = useCallback((customBreakMinutes?: number) => {
    if (handlePcAction(focus, live, 'take_break', 'Break request sent to PC', focus.sessionId)) return;
    const breakMin = clampBreakMinutes(customBreakMinutes ?? settings.defaultBreakMinutes ?? 5);
    setActiveBanner(null);
    setFocus((prev) => {
      if (prev.phase !== 'focus' && prev.phase !== 'paused') return prev;
      return {
        ...prev,
        phase: 'break',
        breakMinutes: breakMin,
        pausedFocus: {
          secondsLeft: prev.secondsLeft,
          totalSeconds: prev.totalSeconds,
          elapsedActiveSeconds: prev.elapsedActiveSeconds,
          intervalMinutes: prev.intervalMinutes,
          startedAtAbsMin: prev.startedAtAbsMin,
        },
        totalSeconds: breakMin * 60,
        secondsLeft: breakMin * 60,
        showBreakSheet: false,
      };
    });
    showPhoneToast(`Break started (${breakMin}m) · session paused`);
  }, [focus, live, handlePcAction, settings.defaultBreakMinutes, showPhoneToast]);

  const endBreak = useCallback(() => {
    if (handlePcAction(focus, live, 'end_break', 'Returning to paused session on PC', focus.sessionId)) return;
    setFocus((prev) => {
      if (prev.phase !== 'break' && prev.phase !== 'break_paused') return prev;
      if (prev.pausedFocus) {
        return {
          ...prev,
          phase: 'paused',
          secondsLeft: prev.pausedFocus.secondsLeft,
          totalSeconds: prev.pausedFocus.totalSeconds,
          elapsedActiveSeconds: prev.pausedFocus.elapsedActiveSeconds,
          intervalMinutes: prev.pausedFocus.intervalMinutes,
          startedAtAbsMin: prev.pausedFocus.startedAtAbsMin,
          pausedFocus: undefined,
        };
      }
      return {
        ...prev,
        phase: 'idle',
        secondsLeft: prev.intervalMinutes * 60,
        totalSeconds: prev.intervalMinutes * 60,
      };
    });
    showPhoneToast('Session paused — tap Resume when ready');
  }, [focus, live, handlePcAction, showPhoneToast]);

  const finishFocus = useCallback(() => {
    if (handlePcAction(focus, live, 'complete', 'Finish request sent to PC; rate it on Windows')) return;
    const current = activeFocus.current.focus;
    const effectiveElapsed = current.pausedFocus ? current.pausedFocus.elapsedActiveSeconds : current.elapsedActiveSeconds;
    let savedOnPhone = false;
    if (live && current.origin === 'phone' && current.localRunId && finishedLocalRun.current === current.localRunId) return;
    if (live && current.origin === 'phone' && effectiveElapsed > 0) {
      try {
        const record = phoneRecord(current, 'completed', Date.now());
        if (!record) throw new Error('Missing session identity');
        queueOfflineRecord(focusOwner, record);
        finishedLocalRun.current = record.id;
        savedOnPhone = true;
      } catch { showPhoneToast('Could not save the local session'); return; }
    }
    setFocus((prev) => ({
      ...prev,
      phase: 'idle',
      pausedFocus: undefined,
      secondsLeft: prev.intervalMinutes * 60,
      totalSeconds: prev.intervalMinutes * 60,
      startedAtAbsMin: null,
      showFullScreen: false,
      showBreakSheet: false,
      pendingSyncWhenOnline: false,
    }));
    showPhoneToast(live
      ? savedOnPhone
        ? live.isPaired ? 'Focus session saved on phone · pending Windows sync' : 'Focus session saved on this phone only'
        : 'Timer ended · no time to save'
      : connection.mode === 'offline'
        ? 'Session saved locally · will sync when connected'
        : 'Focus session completed & synced'
    );
  }, [connection.mode, showPhoneToast, live, focus, focusOwner, handlePcAction]);

  const startBreakInterval = useCallback(() => {
    const latest = activeFocus.current;
    if (hasPcMirror(latest.focus, latest.live)) {
      if (!canControlPc(latest.live)) showPhoneToast(PC_MIRROR_RECONNECT);
      return;
    }
    const breakMin = clampBreakMinutes(settings.defaultBreakMinutes ?? focus.breakMinutes ?? 5);
    setActiveBanner(null);
    setFocus((prev) => ({
      ...prev,
      phase: 'break',
      breakMinutes: breakMin,
      totalSeconds: breakMin * 60,
      secondsLeft: breakMin * 60,
      showBreakSheet: false,
    }));
    setActiveTab('focus');
    showPhoneToast(`${breakMin}-minute break started`);
  }, [focus.breakMinutes, setActiveTab, settings.defaultBreakMinutes, showPhoneToast]);

  const skipBreakInterval = useCallback(() => {
    const latest = activeFocus.current;
    if (hasPcMirror(latest.focus, latest.live)) {
      if (!canControlPc(latest.live)) showPhoneToast(PC_MIRROR_RECONNECT);
      return;
    }
    setActiveBanner(null);
    setFocus((prev) => ({
      ...prev,
      phase: 'idle',
      pausedFocus: undefined,
      totalSeconds: prev.intervalMinutes * 60,
      secondsLeft: prev.intervalMinutes * 60,
      startedAtAbsMin: null,
      showBreakSheet: false,
    }));
    showPhoneToast('Break skipped · tap Start when ready');
  }, [showPhoneToast]);

  const setFocusFullScreen = useCallback((open: boolean) => {
    setFocus((prev) => ({ ...prev, showFullScreen: open }));
  }, []);

  const simulateFocusIntervalEnd = useCallback(() => {
    if (activeFocus.current.live) return;
    const endTime =
      focus.startedAtAbsMin !== null
        ? focus.startedAtAbsMin + focus.intervalMinutes
        : toAbsMin(0, 7 * 60 + 55);
    setNowAbsMin(endTime);
    setFocus((prev) => ({
      ...prev,
      phase: 'paused',
      secondsLeft: 0,
      elapsedActiveSeconds: prev.intervalMinutes * 60,
      showBreakSheet: true,
    }));
    if (permissions.notifications) {
      const endDate = fromAbsMin(endTime);
      setActiveBanner({
        id: `focus_break_prompt:preview:${endTime}`,
        kind: 'focus_break_prompt',
        blockId: focus.sessionId,
        blockRevision: 0,
        triggerAbsMin: endTime,
        title: 'Focus interval complete',
        subtitle: `Take a ${focus.breakMinutes}-minute break`,
        subjectId: focus.subjectId,
        exactTimeLabel: formatMinutes12h(endDate.minuteOfDay),
        dateLabel: 'Today',
        suggestedBreakMin: focus.breakMinutes,
      });
    }
    setActiveAlarm(null);
  }, [focus.breakMinutes, focus.intervalMinutes, focus.sessionId, focus.startedAtAbsMin, focus.subjectId, permissions.notifications]);

  const triggerAlertPreview = useCallback(
    (kind: ScheduledAlert['kind']) => {
      if (kind === 'focus_break_prompt') {
        simulateFocusIntervalEnd();
        return;
      }

      const match = scheduledAlerts.find((a) => a.kind === kind);
      if (!match) {
        showPhoneToast('No scheduled event matches that alert type');
        return;
      }

      // Jump clock directly to that event's exact timestamp without replaying skipped alerts
      const targetMin = match.triggerAbsMin;
      setNowAbsMin(targetMin);
      setSelectedDayIndex(fromAbsMin(targetMin).dayIndex);
      setDismissedAlertIds((prev) => {
        const next = new Set(prev);
        next.delete(match.id);
        return next;
      });

      if (kind === 'study_start_alarm' || kind === 'sleep_wakeup_alarm') {
        if (!permissions.exactAlarms) {
          setActiveAlarm(null);
          showPhoneToast('Blocked by Exact alarm permission — enable in Settings');
          return;
        }
        setActiveBanner(null);
        setActiveAlarm(match);
      } else {
        if (!permissions.notifications) {
          setActiveBanner(null);
          showPhoneToast('Blocked by Notification permission — enable in Settings');
          return;
        }
        setActiveAlarm(null);
        setActiveBanner(match);
      }
    },
    [permissions.exactAlarms, permissions.notifications, scheduledAlerts, showPhoneToast, simulateFocusIntervalEnd]
  );

  const triggerTestAlarm = useCallback(() => {
    if (!permissions.exactAlarms) {
      showPhoneToast('Enable exact alarms first to test full-screen ringing');
      return;
    }
    const wake = scheduledAlerts.find((a) => a.kind === 'sleep_wakeup_alarm');
    setActiveBanner(null);
    setActiveAlarm(
      wake ?? {
        id: `test-alarm-${Date.now()}`,
        kind: 'sleep_wakeup_alarm',
        blockRevision: 0,
        triggerAbsMin: toAbsMin(1, 6 * 60 + 30),
        title: 'Wake up (Test alarm)',
        subtitle: 'Overnight Sleep',
        exactTimeLabel: '6:30 AM',
        dateLabel: 'Tuesday, Nov 24',
      }
    );
  }, [permissions.exactAlarms, scheduledAlerts, showPhoneToast]);

  const setScreenTimeMode = useCallback((mode: ScreenTimeStateMode) => {
    if (live) {
      if (mode === 'measured' && !permissions.usageAccess) usageBridge()?.request();
      return;
    }
    setScreenTimeModeState(mode);
    setPermissions(prev => ({ ...prev, usageAccess: mode !== 'permission_needed' }));
  }, [live, permissions.usageAccess]);

  const setPermission = useCallback((key: keyof AndroidPermissionsState, enabled: boolean) => {
    if (live) {
      if (key === 'usageAccess') {
        usageBridge()?.request();
      } else {
        const alarms = (window as unknown as { StudyFlowAlarms?: {
          enableNotifications: () => void; enableExact: () => void;
        } }).StudyFlowAlarms;
        if (enabled) {
          if (key === 'notifications') alarms?.enableNotifications();
          if (key === 'exactAlarms') alarms?.enableExact();
        }
      }
      return;
    }
    setPermissions(prev => ({ ...prev, [key]: enabled }));
    if (key === 'usageAccess') setScreenTimeModeState(enabled ? 'measured' : 'permission_needed');
  }, [live]);

  const completePairing = useCallback(
    (pcName = "Maya's StudyFlow PC") => {
      setConnection((prev) => ({
        ...prev,
        isPaired: true,
        pcName,
        mode: prev.internetAvailable ? 'internet' : prev.bluetoothNearby ? 'bluetooth' : 'offline',
        lastSyncedLabel: formatMinutes12h(fromAbsMin(nowAbsMin).minuteOfDay),
      }));
      setPairingOpen(false);
      setActiveTab('today');
      showPhoneToast(`Paired with ${pcName}`);
    },
    [nowAbsMin, setActiveTab, showPhoneToast]
  );

  const skipPairing = useCallback(() => {
    setConnection((prev) => ({
      ...prev,
      isPaired: false,
      mode: 'offline',
    }));
    setPairingOpen(false);
    setActiveTab('today');
  }, [setActiveTab]);

  const setConnectionMode = useCallback(
    (mode: ConnectionMode) => {
      if (activeFocus.current.live) return;
      setConnection((prev) => ({
        ...prev,
        mode,
        isPaired: true,
        internetAvailable: mode === 'internet' || mode === 'syncing',
        bluetoothNearby: mode === 'bluetooth' ? true : prev.bluetoothNearby,
      }));
      if (mode === 'offline') {
        setFocus((prev) =>
          prev.phase === 'focus' || prev.phase === 'paused'
            ? { ...prev, pendingSyncWhenOnline: true }
            : prev
        );
      } else {
        setFocus((prev) => ({ ...prev, pendingSyncWhenOnline: false }));
      }
    },
    []
  );

  const toggleBluetoothRange = useCallback(() => {
    if (live) { showPhoneToast('Bluetooth sync is not available in this build'); return; }
    setConnection((prev) => {
      const nextBt = !prev.bluetoothNearby;
      const nextMode: ConnectionMode =
        !nextBt && prev.mode === 'bluetooth'
          ? prev.internetAvailable
            ? 'internet'
            : 'offline'
          : prev.mode;
      return {
        ...prev,
        bluetoothNearby: nextBt,
        mode: nextMode,
      };
    });
  }, [live, showPhoneToast]);

  const stagePcCalendarEdit = useCallback(() => {
    if (live) { showPhoneToast('Use StudyFlow on Windows to edit the calendar'); return; }
    setConnection((prev) => ({
      ...prev,
      pendingPcEdit: SIMULATED_PC_CALENDAR_EDIT,
    }));
    showPhoneToast('PC calendar edit ready — tap Sync now to pull');
  }, [showPhoneToast, live]);

  const triggerSyncNow = useCallback(
    (via?: 'internet' | 'bluetooth') => {
      if (live) { live.onSync(); return; }
      if (!connection.isPaired) {
        setPairingOpen(true);
        return;
      }
      const targetTransport: ConnectionMode =
        via === 'bluetooth'
          ? 'bluetooth'
          : via === 'internet'
          ? 'internet'
          : connection.internetAvailable
          ? 'internet'
          : connection.bluetoothNearby
          ? 'bluetooth'
          : 'offline';

      if (targetTransport === 'offline') {
        showPhoneToast('PC is offline — cached schedule kept locally');
        return;
      }

      setConnection((prev) => ({ ...prev, mode: 'syncing' }));
      const pending = connection.pendingPcEdit;

      window.setTimeout(() => {
        if (pending) {
          updateBlock(pending.blockId, {
            title: pending.newTitle,
            startMin: pending.newStartMin,
            durationMin: pending.newDurationMin,
          });
        }
        const syncedAt = formatMinutes12h(fromAbsMin(nowAbsMin).minuteOfDay);
        setConnection((prev) => ({
          ...prev,
          mode: targetTransport,
          lastSyncedLabel: syncedAt,
          pendingPcEdit: null,
        }));
        setFocus((prev) => ({ ...prev, pendingSyncWhenOnline: false }));
        showPhoneToast(
          pending
            ? `Synced via ${targetTransport === 'bluetooth' ? 'Bluetooth nearby' : 'Internet'} · schedule updated`
            : `Synced via ${targetTransport === 'bluetooth' ? 'Bluetooth nearby' : 'Internet'}`
        );
      }, 650);
    },
    [connection.bluetoothNearby, connection.internetAvailable, connection.isPaired, connection.pendingPcEdit, nowAbsMin, showPhoneToast, updateBlock, live]
  );

  const updateSettings = useCallback((patch: Partial<CompanionSettingsState>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const setTheme = useCallback((theme: ThemeId) => {
    setSettings((prev) => ({ ...prev, theme }));
  }, []);

  const setViewport = useCallback((patch: Partial<ViewportPreviewConfig>) => {
    setViewportState((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleAndroidBack = useCallback(() => {
    if (activeAlarm) {
      dismissActiveAlarm();
      return;
    }
    if (pairingOpen) {
      setPairingOpen(false);
      return;
    }
    if (focus.showBreakSheet) {
      setFocus((prev) => ({ ...prev, showBreakSheet: false }));
      return;
    }
    if (focus.showFullScreen) {
      setFocus((prev) => ({ ...prev, showFullScreen: false }));
      return;
    }
    if (selectedBlockId) {
      setSelectedBlockId(null);
      return;
    }
    if (connectionSheetOpen) {
      setConnectionSheetOpen(false);
      return;
    }
    if (tabHistory.length > 1) {
      const nextHist = tabHistory.slice(0, -1);
      setTabHistory(nextHist);
      setActiveTabState(nextHist[nextHist.length - 1]);
      return;
    }
    if (activeTab !== 'today') {
      setActiveTabState('today');
    }
  }, [activeAlarm, activeTab, connectionSheetOpen, dismissActiveAlarm, focus.showBreakSheet, focus.showFullScreen, pairingOpen, selectedBlockId, tabHistory]);

  const resetDemoState = useCallback(() => {
    if (activeFocus.current.live) return;
    setBlocks(INITIAL_SCHEDULE_BLOCKS);
    setSnoozedWakeUp(null);
    setDismissedAlertIds(new Set());
    setNowAbsMin(DEMO_START_ABS_MIN);
    setSelectedDayIndex(0);
    setSelectedBlockId(null);
    setConnectionSheetOpen(false);
    setPairingOpen(false);
    setActiveTabState('today');
    setTabHistory(['today']);
    setFocus(makeInitialFocus());
    setScreenTimeModeState('measured');
    setScreenTimeTab('session');
    setPermissions({ notifications: true, exactAlarms: true, usageAccess: true });
    setConnection({
      isPaired: true,
      pcName: "Maya's StudyFlow PC",
      mode: 'internet',
      internetAvailable: true,
      bluetoothNearby: true,
      lastSyncedLabel: '7:12 AM',
      pendingPcEdit: null,
    });
    const freshAlerts = buildAlertSchedule(INITIAL_SCHEDULE_BLOCKS, COMPANION_SUBJECTS, null);
    const headsUp = findExactAlertAtTime(freshAlerts, DEMO_START_ABS_MIN, new Set());
    setActiveAlarm(null);
    setActiveBanner(headsUp);
    showPhoneToast('Demo reset to 7:15 AM (Asia/Colombo)');
  }, [showPhoneToast]);

  const value: CompanionContextValue = {
    study: live?.study,
    reviewOwner: live?.focusOwner,
    liveMode: Boolean(live),
    manualCalendarSyncStatus: live?.manualCalendarSyncStatus,
    calendarWeekStartMs,
    pcMirrorReadOnly,
    scheduledSwitchTarget,
    pcSwitchAvailable,
    pcSwitchPending,
    profileName: live?.profileName,
    syncOptions: live?.setAutoSync && live.setSyncIntervalSeconds ? {
      autoSync: live.autoSync !== false,
      intervalSeconds: live.syncIntervalSeconds ?? 2,
      setAutoSync: live.setAutoSync,
      setIntervalSeconds: live.setSyncIntervalSeconds,
    } : undefined,
    activeTab,
    setActiveTab,
    selectedDayIndex,
    setSelectedDayIndex,
    selectedBlockId,
    openEventSheet,
    closeEventSheet,
    connectionSheetOpen,
    setConnectionSheetOpen,
    pairingOpen,
    setPairingOpen,
    handleAndroidBack,
    nowAbsMin,
    jumpToAbsMin,
    advanceClockMinutes,
    resetDemoState,
    subjects: live ? (live.subjects?.length ? live.subjects : LIVE_SUBJECTS) : COMPANION_SUBJECTS,
    blocks,
    updateBlock,
    scheduledAlerts,
    activeBanner,
    activeAlarm,
    snoozedWakeUp,
    dismissActiveBanner,
    dismissActiveAlarm,
    snoozeWakeUpAlarm,
    triggerAlertPreview,
    triggerTestAlarm,
    focus,
    pendingSessionPrompt,
    switchToPendingSession,
    dismissPendingSessionPrompt,
    startFocusForBlock,
    startCustomFocus,
    pauseFocus,
    resumeFocus,
    takeBreak,
    endBreak,
    finishFocus,
    startBreakInterval,
    skipBreakInterval,
    setFocusFullScreen,
    simulateFocusIntervalEnd,
    screenTimeMode,
    setScreenTimeMode,
    screenTimeTab,
    setScreenTimeTab,
    sessionScreenTimeApps: live ? measuredSessionUsage : SESSION_SCREEN_TIME_APPS,
    todayScreenTimeApps: live ? measuredTodayUsage : TODAY_SCREEN_TIME_APPS,
    connection,
    forgetPairedPc: live?.isPaired ? live.onForget : undefined,
    completePairing,
    skipPairing,
    setConnectionMode,
    toggleBluetoothRange,
    triggerSyncNow,
    stagePcCalendarEdit,
    permissions,
    setPermission,
    settings,
    updateSettings,
    setTheme,
    viewport,
    setViewport,
    phoneToast,
    showPhoneToast,
  };

  return <CompanionContext.Provider value={value}>{children}</CompanionContext.Provider>;
};

export function useCompanion(): CompanionContextValue {
  const ctx = useContext(CompanionContext);
  if (!ctx) throw new Error('useCompanion must be used within CompanionProvider');
  return ctx;
}

export const ADVANCE_NOTICE_CHOICES: { value: AdvanceNoticeOption; label: string }[] = [
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
  { value: 0, label: 'Off' },
];
