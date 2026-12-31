import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { Dialog } from 'radix-ui';
import { FocusOptions, MinuteInput, TimerDialog } from '../focus/FocusOptions';
import { PomodoroControls } from '../../../../src/components/focus/PomodoroControls';
import '../focus/timerPage.css';
import {StudyRecordEditor} from '../focus/StudyRecordEditor';
import { useCalendarZone } from '../../study/calendarZone';
import { dailyHistory, uniqueHistory } from '../../study/history';
import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen, CalendarDays, ChartNoAxesColumn, ListChecks, LockKeyhole, Pencil, Target, Timer,
  Check, ChevronRight, ChevronDown, CalendarClock, Plus, History,
  CheckCircle2,
  Clock,
  Coffee,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { isTauri } from '../../desktop/storage';
import { useApp } from '../../context/AppContext';
import { plannedBlocksForDay, plannedProgress, plannedStudyHours } from '../../utils/workspaceMetrics';
import { formatHourLabel, formatTimerSeconds, formatFocusCountdown } from '../../utils/studyLogic';
import {
  clampBreakMinutes,
  pomodoroBreakMinutes,
  finishedPomodoro,
  clampFocusHoursMinutes,
  currentStudySessionRemaining,
  formatHoursMinutesCompact,
  formatFocusElapsedSeconds,
  MAX_BREAK_MINUTES,
  MAX_FOCUS_HOURS,
  MIN_BREAK_MINUTES,
  splitMinutesToHoursMinutes,
} from '../../utils/focusTimerLogic';

const MODES = ['Scheduled', 'Pomodoro', 'Custom'] as const;
const CUSTOM_PRESETS = [
  { label: '25m', hours: 0, minutes: 25 },
  { label: '45m', hours: 0, minutes: 45 },
  { label: '1h', hours: 1, minutes: 0 },
  { label: '1h 30m', hours: 1, minutes: 30 },
  { label: '2h', hours: 2, minutes: 0 },
] as const;
const BREAK_PRESETS = [5, 10, 15, 20, 30] as const;

const DIAL_TICKS = Array.from({ length: 60 }, (_, idx) => {
  const angle = (idx / 60) * Math.PI * 2 - Math.PI / 2;
  const isMajor = idx % 5 === 0;
  const outerR = 125;
  const innerR = isMajor ? 116 : 121;
  return {
    idx,
    isMajor,
    x1: 150 + Math.cos(angle) * innerR,
    y1: 150 + Math.sin(angle) * innerR,
    x2: 150 + Math.cos(angle) * outerR,
    y2: 150 + Math.sin(angle) * outerR,
  };
});

export const FocusTimerView: React.FC = () => {
  const {
    focusTimer,
    setFocusMode,
    setFocusDuration,
    startCurrentSessionFocus,
    useCurrentSessionRemainder,
    toggleFocusRunning,
    takeFocusBreak,
    endFocusBreak,
    resetFocusTimer,
    setFocusContext,
    setMiniTimerVisible,
    focusOverlayOpen,
    openFocusOverlay,
    hideFocusOverlay,
    triggerCompleteFocusSession,
    focusHistory: rawHistory, saveStudyRecord, companionWorkspace,
    subjects,
    sessions,
    tasks,
    preferences,
    updatePreferences,
    setRoute,
    pushToast,
  } = useApp();

  const [editing,setEditing] = useState<{original?:typeof rawHistory[number]}>();
  const focusHistory = useMemo(() => uniqueHistory(rawHistory), [rawHistory]);
  const initialSplit = focusTimer.mode === 'Custom' || focusTimer.mode === 'Countdown'
    ? splitMinutesToHoursMinutes(Math.round(focusTimer.totalSeconds / 60))
    : { hours: 1, minutes: 0 };
  const [customHours, setCustomHours] = useState(initialSplit.hours);
  const [customMinutes, setCustomMinutes] = useState(initialSplit.minutes);
  const [fullScreenMode, setFullScreenMode] = useState(false);
  const [breakPopupOpen, setBreakPopupOpen] = useState(false);
  const [timerPrefsOpen, setTimerPrefsOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'schedule' | 'recent'>('schedule');
  const [historyTarget, setHistoryTarget] = useState('');
  useEffect(() => {
    const open = () => {
      const id = /^#focus\/history\/([a-zA-Z0-9_-]{1,128})$/.exec(window.location.hash)?.[1] ?? '';
      setHistoryTarget(id);
      if (id) setRightTab('recent');
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  useEffect(() => {
    if (historyTarget && rightTab === 'recent') {
      document.getElementById('focus/history/' + historyTarget)?.scrollIntoView({block:'nearest'});
    }
  }, [historyTarget, rightTab, focusHistory]);
  const [selectedBreakMin, setSelectedBreakMin] = useState(() =>
    clampBreakMinutes(preferences.pomodoroBreakMin ?? 10),
  );

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const hasStarted = focusTimer.startedAtMs != null;
  const isIdle =
    !hasStarted &&
    !focusTimer.running &&
    focusTimer.elapsedSeconds === 0 &&
    !focusTimer.pausedFocus &&
    focusTimer.phase === 'focus' &&
    (focusTimer.mode === 'Stopwatch' || focusTimer.secondsLeft === focusTimer.totalSeconds);

  const activeSessionInfo = currentStudySessionRemaining(sessions, now);

  // When a scheduled session is currently active and the timer is idle, default directly to it
  const showingCurrentSessionOneClick =
    isIdle && Boolean(activeSessionInfo) && !focusTimer.manualDurationOverride;

  const visibleIdleMode: 'Scheduled' | 'Pomodoro' | 'Custom' = showingCurrentSessionOneClick
    ? 'Scheduled'
    : focusTimer.mode === 'Custom' || focusTimer.mode === 'Countdown'
      ? 'Custom'
      : 'Pomodoro';

  const focusSubject =
    showingCurrentSessionOneClick && activeSessionInfo
      ? activeSessionInfo.session.subjectId
      : focusTimer.subjectId;
  const [activityDraft,setActivityDraft]=useState<string|null>(null);
  const fallback=React.useRef(focusTimer);
  const focusTitle =
    showingCurrentSessionOneClick && activeSessionInfo
      ? activeSessionInfo.session.title
      : focusTimer.taskTitle;
  const activeSubject = subjects.find((subject) => subject.id === focusSubject);

  const effectiveTotalSeconds =
    showingCurrentSessionOneClick && activeSessionInfo
      ? activeSessionInfo.remainingSeconds
      : focusTimer.totalSeconds;
  const effectiveSecondsLeft =
    showingCurrentSessionOneClick && activeSessionInfo
      ? activeSessionInfo.remainingSeconds
      : focusTimer.secondsLeft;

  const displayTime =
    !showingCurrentSessionOneClick &&
    focusTimer.phase === 'focus' &&
    focusTimer.mode === 'Stopwatch'
      ? formatTimerSeconds(focusTimer.elapsedSeconds)
      : formatFocusCountdown(effectiveSecondsLeft, focusTimer.elapsedSeconds, effectiveTotalSeconds,
          !showingCurrentSessionOneClick && focusTimer.phase === 'focus' && focusTimer.mode !== 'Pomodoro');

  const scheduled = showingCurrentSessionOneClick ? activeSessionInfo?.session :
    !isIdle && focusTimer.calendarSessionId ? sessions.find(s=>s.id===focusTimer.calendarSessionId) : undefined;
  const stopwatch = !showingCurrentSessionOneClick && focusTimer.phase==='focus' && focusTimer.mode==='Stopwatch';
  const dialTotal = scheduled && focusTimer.phase==='focus' ? Math.max(effectiveTotalSeconds, scheduled.durationHours*3600) : effectiveTotalSeconds;
  const progressRatio = Math.min(1, Math.max(0, stopwatch ? focusTimer.elapsedSeconds/36000 : 1-effectiveSecondsLeft/Math.max(1,dialTotal)));

  const dialRadius = 137;
  const circumference = 2 * Math.PI * dialRadius;
  const dashOffset = circumference * progressRatio;
  const arcHeadAngle = progressRatio * Math.PI * 2 - Math.PI / 2;
  const arcHeadX = 150 + Math.cos(arcHeadAngle) * dialRadius;
  const arcHeadY = 150 + Math.sin(arcHeadAngle) * dialRadius;

  const readyToReview = finishedPomodoro(focusTimer);
  const canTakeMidBreak = !readyToReview &&
    focusTimer.phase === 'focus' && (focusTimer.running || focusTimer.elapsedSeconds > 0);
  const isBreakPhase = focusTimer.phase === 'break';
  const completedRounds = focusTimer.pomodoroCount ?? 0;
  const round = completedRounds % 4 + 1;
  const rest = clampBreakMinutes(preferences.pomodoroBreakMin ?? 10);
  const pomodoroControls = <PomodoroControls
    study={preferences.pomodoroFocusMin || 50} rest={rest}
    round={round} longBreak={pomodoroBreakMinutes(rest, 4)}
    enabled={preferences.breaksEnabled !== false} automatic={!!preferences.autoStartBreaks}
    change={(study, pause) => {
      updatePreferences({pomodoroFocusMin: study, pomodoroBreakMin: pause});
      setFocusMode('Pomodoro', study);
    }}
    setAutomatic={autoStartBreaks => updatePreferences({autoStartBreaks, breaksEnabled: true})}
  />;
  const hasPausedSession = Boolean(focusTimer.pausedFocus);
  const activeStrokeColor = isBreakPhase ? '#10B981' : activeSubject?.color ?? 'var(--accent)';

  const estimatedEndTimeLabel = useMemo(() => {
    if (effectiveSecondsLeft <= 0) return null;
    const endDate = new Date(now.getTime() + effectiveSecondsLeft * 1000);
    return endDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }, [now, effectiveSecondsLeft]);

  const totalLoggedMinutes = useMemo(
    () => focusHistory.reduce((acc, item) => acc + (Number(item.durationMinutes) || 0), 0),
    [focusHistory],
  );

  const {zone,clock} = useCalendarZone();
  const todayKey = clock(now.getTime()).slice(0,10);

  const todayHistory = useMemo(
    () => Array.from(dailyHistory(focusHistory,zone).get(todayKey)?.values() ?? []),
    [focusHistory, todayKey, zone],
  );

  const todayMinutes = useMemo(
    () => todayHistory.reduce((sum, item) => sum + (Number(item.durationMinutes) || 0), 0),
    [todayHistory],
  );

  const dailyPlan = plannedStudyHours(sessions, 'daily', new Date(todayKey+'T12:00:00'));
  const goalMinutes = dailyPlan * 60;
  const dailyGoalPct = plannedProgress(todayMinutes, goalMinutes);

  const todaySessions = useMemo(
    () => plannedBlocksForDay(sessions, todayKey),
    [sessions, todayKey],
  );

  const quickPickTasks = useMemo(() => {
    const open = tasks.filter((t) => t.status !== 'done');
    const scoped = focusSubject
      ? open.filter((t) => t.subjectId === focusSubject)
      : open;
    const list = scoped.length > 0 ? scoped : open;
    return list.slice(0, 3);
  }, [tasks, focusSubject]);

  const applyHoursMinutes = (nextH: number, nextM: number) => {
    const clamped = clampFocusHoursMinutes(nextH, nextM);
    setCustomHours(clamped.hours);
    setCustomMinutes(clamped.minutes);
    setFocusDuration(clamped.hours, clamped.minutes, 'Custom');
  };

  const handleLoadScheduledBlock = (block: (typeof todaySessions)[number]['session']) => {
    if (!isIdle) {
      pushToast('Finish or reset the timer to switch sessions');
      return;
    }
    if (activeSessionInfo?.session.id === block.id) {
      useCurrentSessionRemainder();
      pushToast(`Loaded live block "${block.title}"`);
      return;
    }
    const totalMins = Math.max(5, Math.round(block.durationHours * 60));
    const split = splitMinutesToHoursMinutes(totalMins);
    setFocusContext(block.subjectId, block.title, undefined, block.linkedTaskId);
    applyHoursMinutes(split.hours, split.minutes);
    pushToast(`Loaded "${block.title}" (${formatHoursMinutesCompact(totalMins * 60)})`);
  };

  const handlePickTask = (task: (typeof tasks)[number]) => {
    if (!isIdle) return;
    setFocusContext(task.subjectId || focusSubject, task.title, undefined, task.id);
  };

  const openBreakPopup = () => {
    setSelectedBreakMin(clampBreakMinutes(preferences.pomodoroBreakMin ?? 10));
    setBreakPopupOpen(true);
  };

  const confirmStartBreak = (minutes: number) => {
    const clean = clampBreakMinutes(minutes);
    setBreakPopupOpen(false);
    takeFocusBreak(clean);
  };

  const handlePrimaryClick = () => {
    if (showingCurrentSessionOneClick) {
      startCurrentSessionFocus();
      return;
    }
    toggleFocusRunning();
  };

  const [applyPomodoro,setApplyPomodoro]=useState(false);
  useEffect(()=>{
    if(applyPomodoro) {
      if (isIdle && visibleIdleMode==='Pomodoro') setFocusMode('Pomodoro');
      setApplyPomodoro(false);
    }
  },[applyPomodoro,isIdle,visibleIdleMode,setFocusMode]);

  useEffect(()=>{
    if (focusTimer.completionModalOpen) {
      setBreakPopupOpen(false);
      setFullScreenMode(false);
      setTimerPrefsOpen(false);
    }
  },[focusTimer.completionModalOpen]);

  useEffect(()=>{
    function toggle(e: KeyboardEvent){
      if (e.key!==' ' || e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey ||
          editing || timerPrefsOpen || breakPopupOpen || focusTimer.completionModalOpen) return;
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, button, a, [contenteditable], [role=combobox]') ||
          document.querySelector('[role=dialog]:not(.ft-full)')) return;
      e.preventDefault();
      handlePrimaryClick();
    }
    window.addEventListener('keydown',toggle);
    return ()=>window.removeEventListener('keydown',toggle);
  },[editing,timerPrefsOpen,breakPopupOpen,focusTimer.completionModalOpen,showingCurrentSessionOneClick,startCurrentSessionFocus,toggleFocusRunning]);

  function selectMode(mode:string){
    if(!isIdle)return;
    if(mode==='Scheduled')useCurrentSessionRemainder();
    else if(mode==='Custom')applyHoursMinutes(customHours,customMinutes);
    else setFocusMode('Pomodoro');
  }

  function openMini(){
    if(isTauri()){
      if(focusOverlayOpen) void hideFocusOverlay();
      else void openFocusOverlay();
    } else {
      if (showingCurrentSessionOneClick) useCurrentSessionRemainder();
      setMiniTimerVisible(true);
      setRoute('dashboard');
      pushToast('Floating mini-timer docked');
    }
  }

  const primaryButtonLabel = readyToReview ? 'Review session' : isBreakPhase
    ? focusTimer.running ? 'Pause break' : hasStarted || focusTimer.secondsLeft < focusTimer.totalSeconds ? 'Resume break' : 'Start break'
    : focusTimer.running ? 'Pause' : focusTimer.elapsedSeconds > 0 || hasStarted ? 'Resume' : 'Start focus';
  const longBreak = isBreakPhase && !hasPausedSession && focusTimer.mode === 'Pomodoro' &&
    completedRounds > 0 && completedRounds % 4 === 0 && focusTimer.breakDurationMin === pomodoroBreakMinutes(rest,4);
  const liveLabel = readyToReview ? 'Round complete' : isBreakPhase ? hasPausedSession ? 'Mid-session break' : longBreak ? 'Long break' : 'Break'
    : stopwatch ? 'Stopwatch' : displayTime.startsWith('+') ? 'Overtime' : !isIdle && !focusTimer.running ? 'Paused'
    : isIdle ? 'Time remaining' : 'Focusing';
  const plannedEnd = (hour:number)=>formatHourLabel(hour%24);
  const activeColor = {'--ft-tone':activeStrokeColor} as React.CSSProperties;
  const dial = (
    <div className="ft-instrument" style={activeColor}>
      {isIdle ? <Tabs value={visibleIdleMode} onValueChange={selectMode}>
        <TabsList aria-label="Focus timer modes">
          {MODES.filter(mode=>mode!=='Scheduled'||activeSessionInfo).map(mode=>
            <TabsTrigger key={mode} value={mode}>{mode}</TabsTrigger>)}
        </TabsList>
        <div className="focus-mode-panels">
        {activeSessionInfo && <TabsContent value="Scheduled" className="ft-custom ft-window">
          Scheduled now · {formatHoursMinutesCompact(activeSessionInfo.remainingSeconds)} left in block
        </TabsContent>}
        <TabsContent forceMount inert={visibleIdleMode!=='Pomodoro'} value="Pomodoro" className="ft-custom">
          {pomodoroControls}
        </TabsContent>
        <TabsContent forceMount inert={visibleIdleMode!=='Custom'} value="Custom" className="ft-custom">
          <div className="ft-presets">{CUSTOM_PRESETS.map(p=>
            <Button key={p.label} variant="outline" size="sm" aria-pressed={customHours===p.hours && customMinutes===p.minutes}
              onClick={()=>applyHoursMinutes(p.hours,p.minutes)}>{p.label}</Button>)}</div>
          <div className="ft-units">
            <MinuteInput value={customHours} min={0} max={MAX_FOCUS_HOURS} label="Focus hours" id="focus-duration-hours"
              onChange={h=>applyHoursMinutes(h,h===MAX_FOCUS_HOURS?0:customMinutes)}/> hr
            <MinuteInput value={customMinutes} min={0} max={customHours===MAX_FOCUS_HOURS?0:59} label="Focus minutes"
              id="focus-duration-minutes" onChange={m=>applyHoursMinutes(customHours,m)}/> min
          </div>
        </TabsContent>
        </div>
      </Tabs> : <div className="ft-phase" role="status">
        {isBreakPhase ? <><Coffee size={16}/>{focusTimer.pausedFocus ?
          'Focus paused with '+formatTimerSeconds(focusTimer.pausedFocus.secondsLeft)+' left' :
            focusTimer.mode==='Pomodoro' ? 'Next up · Round '+round+' of 4' : 'Study break'}</>
          : <><Timer size={16}/>{scheduled?'Scheduled':stopwatch?'Stopwatch':visibleIdleMode}
            {focusTimer.mode==='Pomodoro' && <span>· Round {round} of 4</span>}
            <span>·</span><span className="font-mono-num">{formatTimerSeconds(focusTimer.elapsedSeconds)} elapsed</span></>}
      </div>}

      <div className="ft-center">
        <div className="ft-face">
          <svg viewBox="0 0 300 300" aria-hidden="true">
            <circle cx="150" cy="150" r={dialRadius} stroke="var(--bg-surface-hover)" strokeWidth="8" fill="none"/>
            <circle cx="150" cy="150" r={dialRadius} transform="rotate(-90 150 150)" fill="none" stroke="var(--ft-tone)"
              strokeWidth="8" strokeLinecap="round" strokeDasharray={circumference}
              strokeDashoffset={stopwatch?circumference-dashOffset:-dashOffset}/>
            {DIAL_TICKS.map(({idx,isMajor,...line})=><line key={idx} {...line} stroke="var(--text-secondary)"
              opacity={isMajor ? .64 : .24} strokeWidth={isMajor ? 1.8 : 1.2} strokeLinecap="round"/>)}
            <circle cx={arcHeadX} cy={arcHeadY} r="6.5" fill="var(--ft-tone)" stroke="var(--bg-surface)" strokeWidth="2.6"/>
          </svg>
          <div className="ft-digits">
            <span>{isBreakPhase?<Coffee size={15}/>:<Timer size={15}/>}{liveLabel}</span>
            <strong role="timer" data-testid="focus-timer-readout" data-long={displayTime.length>5}>{displayTime}</strong>
            <span>{readyToReview?'Ready to save':stopwatch?'Elapsed time':estimatedEndTimeLabel ?
              <>{!isIdle&&!focusTimer.running?'If resumed, ends':'Ends at'} <b>{estimatedEndTimeLabel}</b></>: 'Time over target'}</span>
          </div>
        </div>
        <div className="ft-caption">
          {activeSubject && <Badge>{activeSubject.code}</Badge>}
          <h2 title={focusTitle}>{focusTitle||'General focus'}</h2>
        </div>
      </div>

      <div className="ft-actions">
        {!showingCurrentSessionOneClick && <Button variant="outline" size="icon-lg" aria-label="Reset focus timer" title="Reset timer"
          onClick={resetFocusTimer}><RotateCcw/></Button>}
        <Button id="ft-primary" size="lg" onClick={handlePrimaryClick}>
          {focusTimer.running?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}{primaryButtonLabel}
        </Button>
        {canTakeMidBreak && <Button variant="outline" size="lg" onClick={openBreakPopup}><Coffee/>Take a break</Button>}
        {isBreakPhase && <Button variant="outline" size="lg" onClick={endFocusBreak}>
          {hasPausedSession?'Return to session':'Skip break'}</Button>}
        {!readyToReview && !showingCurrentSessionOneClick && <Button variant="outline" size="lg" disabled={isIdle || (isBreakPhase&&!hasPausedSession)}
          onClick={triggerCompleteFocusSession} title="Finish this session"><CheckCircle2/>Complete</Button>}
      </div>
      <div className="ft-shortcut"><kbd>Space</kbd> to start or pause</div>
    </div>
  );

  const breaks = <TimerDialog open={breakPopupOpen} close={()=>setBreakPopupOpen(false)} title="Take a break"
    hint="Your focus session stays paused until you resume it.">
    <div className="ft-presets">{BREAK_PRESETS.map(m=><Button key={m} variant="outline" aria-pressed={selectedBreakMin===m}
      onClick={()=>setSelectedBreakMin(m)}>{m}m</Button>)}</div>
    <label className="ft-row">Custom minutes
      <MinuteInput id="popup-break-minutes" label="Custom break minutes" value={selectedBreakMin} min={MIN_BREAK_MINUTES}
        max={MAX_BREAK_MINUTES} onChange={setSelectedBreakMin}/>
    </label>
    <footer><Button variant="outline" onClick={()=>setBreakPopupOpen(false)}>Cancel</Button>
      <Button onClick={()=>confirmStartBreak(selectedBreakMin)}><Coffee/>Start break</Button>
    </footer>
  </TimerDialog>;

  if(fullScreenMode) return <div className="ft-page">
    <Dialog.Root open onOpenChange={v=>setFullScreenMode(v)}>
      <Dialog.Content className="ft-full" aria-describedby={undefined} onOpenAutoFocus={e=>{e.preventDefault();document.getElementById('ft-primary')?.focus()}}>
        <Dialog.Title className="sr-only">Full-screen focus timer</Dialog.Title>
        <Dialog.Close asChild><Button variant="outline"><Minimize2/>Exit full screen</Button></Dialog.Close>
        {dial}
        {breaks}
      </Dialog.Content>
    </Dialog.Root>
  </div>;

  return <div className="ft-page">
    <header className="ft-header">
      <div><h1>Focus Timer</h1>
        <p><strong>{formatFocusElapsedSeconds(todayMinutes*60)}</strong> {dailyPlan>0?'of '+dailyPlan.toFixed(1)+'h planned':'today · No daily plan'}
         <span>·</span>{todayHistory.length} {todayHistory.length===1?'session':'sessions'} logged
         <span>·</span>{todaySessions.length} planned {todaySessions.length===1?'block':'blocks'}</p>
      </div>
      <div className="ft-tools">
        <Button variant="outline" size="sm" onClick={()=>setTimerPrefsOpen(true)}><SlidersHorizontal/>Timer settings</Button>
        <Button variant="outline" size="sm" onClick={openMini}><PictureInPicture2/>{isTauri() ? (focusOverlayOpen?'Hide floating timer':'Show floating timer'):'Mini-timer'}</Button>
        <Button variant="outline" size="sm" onClick={()=>setFullScreenMode(true)}><Maximize2/>Full screen</Button>
      </div>
    </header>
    <div className="ft-layout">
      <Card className="ft-clock">
        {dial}
        <footer className="ft-goal">
          <div className="ft-row">
            <h3><Target size={16}/>Daily target</h3>
            <Button size="sm" variant="ghost" onClick={()=>setRoute('analytics')}><ChartNoAxesColumn/>Full trends</Button>
          </div>
          <div className="ft-row ft-meter"><span>{formatFocusElapsedSeconds(todayMinutes*60)}{dailyPlan>0?' / '+dailyPlan.toFixed(1)+'h':''}</span>
            <Progress aria-label="Daily focus progress" value={Math.min(100,dailyGoalPct)}/>
            <strong>{dailyPlan>0?dailyGoalPct+'%':'No plan'}</strong></div>
        </footer>
      </Card>
      <aside className="ft-side">
        <Card className="ft-setup">
          <div className="ft-row">
            <h2><ListChecks/>Session setup</h2>
            {!isIdle ? <small><LockKeyhole size={13}/>Locked</small> :
              showingCurrentSessionOneClick && <Badge><CalendarClock/>From planner</Badge>}
          </div>
          {showingCurrentSessionOneClick && scheduled ? <>
            <div className="ft-linked" style={activeColor}>
              <span className="ft-book"><BookOpen size={19}/></span>
              <div><strong>{scheduled.title}</strong><p>{activeSubject?.name || 'General focus'}</p></div>
            </div>
            <div className="ft-row ft-window"><span><Clock size={14}/>{formatHourLabel(scheduled.startHour)} – {plannedEnd(scheduled.startHour+scheduled.durationHours)}</span>
              <b>{formatHoursMinutesCompact(effectiveSecondsLeft)} left</b></div>
          </> : <>
            <label>Subject
              <div className="ft-select"><select id="focus-subject" disabled={!isIdle} value={focusSubject}
                onChange={e=>setFocusContext(e.target.value,focusTitle)}>
                <option value="">General focus</option>
                {subjects.filter(s=>!s.archived).map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
              </select><ChevronDown size={15}/></div>
            </label>
            <label>Activity or linked task
              <input id="focus-task" list="focus-task-options" disabled={!isIdle} placeholder={activityDraft===null?"What are you working on?":""}
                onFocus={()=>{fallback.current=focusTimer;setActivityDraft('')}}
                onBlur={()=>setActivityDraft(null)}
                value={activityDraft??focusTitle} onChange={e=>{
                  setActivityDraft(e.target.value);
                  const original=fallback.current;
                  if(!e.target.value.trim()){
                    setFocusContext(original.subjectId,original.taskTitle,original.calendarSessionId??undefined,original.taskId);
                    return;
                  }
                  const task=tasks.find(t=>(!focusSubject||t.subjectId===focusSubject)&&t.title===e.target.value);
                  setFocusContext(task?.subjectId||focusSubject,e.target.value,undefined,task?.id);
                }}/>
              <datalist id="focus-task-options">{tasks.filter(t=>!focusSubject||t.subjectId===focusSubject)
                .map(t=><option key={t.id} value={t.title}/>)}</datalist>
            </label>
            {isIdle && quickPickTasks.length>0 && <div className="ft-next">
              <div className="ft-row"><h3>Up next</h3><Button variant="ghost" size="sm" onClick={()=>setRoute('tasks')}>All tasks</Button></div>
              {quickPickTasks.map(task=>{
                const sub=subjects.find(s=>s.id===task.subjectId);
                return <button key={task.id} title={task.title} aria-pressed={focusTitle===task.title} onClick={()=>handlePickTask(task)}>
                  <span className="ft-pick">
                    <strong>{task.title}</strong>
                    <small><i style={{background:sub?.color||'var(--accent)'}}/>{sub?.code||'General'}
                      {task.estimatedMinutes>0&&<><Clock size={12}/>{formatHoursMinutesCompact(task.estimatedMinutes*60)}</>}
                      {task.dueLabel&&<> · {task.dueLabel}</>}
                    </small>
                  </span>{focusTitle===task.title?<Check size={16}/>:<ChevronRight size={15}/>}</button>;
              })}
            </div>}
          </>}
        </Card>
        <Card className="ft-library">
          <Tabs value={rightTab} onValueChange={t=>setRightTab(t as 'schedule'|'recent')}>
            <div className="ft-row">
              <TabsList aria-label="Session queue and history">
                <TabsTrigger value="schedule">Today’s schedule <span>{todaySessions.length}</span></TabsTrigger>
                <TabsTrigger value="recent">{saveStudyRecord?'History':'Recent'} <span>{focusHistory.length}</span></TabsTrigger>
              </TabsList>
              {rightTab==='schedule' ? <Button variant="ghost" size="sm" onClick={()=>setRoute('planner')}><CalendarDays/>Planner</Button>
                : saveStudyRecord && <Button variant="ghost" size="sm" onClick={()=>setEditing({})}><Plus/>Log time</Button>}
            </div>
            <TabsContent value="schedule">
              {todaySessions.length===0 ? <div className="ft-empty"><CalendarDays/>No study blocks scheduled for today.
                <Button variant="outline" onClick={()=>setRoute('planner')}>Plan study blocks</Button></div> :
              todaySessions.map(({session,from,to})=>{
                const sub=subjects.find(s=>s.id===session.subjectId);
                const live=activeSessionInfo?.session.id===session.id;
                const done=session.status==='completed';
                return <button className="ft-block" key={session.id} onClick={()=>handleLoadScheduledBlock(session)}
                  title={'Load '+session.title} data-selected={session.id===scheduled?.id}
                  style={{'--ft-tone':sub?.color||'var(--accent)'} as React.CSSProperties}>
                  <div className="ft-row"><span>{formatHourLabel(from)} – {plannedEnd(to)}</span>
                    {live?<Badge>Now</Badge>:done?<small><Check size={13}/>Completed</small>:null}</div>
                  <strong>{session.title}</strong>
                  <div className="ft-row"><span>{sub?.name||'General focus'}</span><b>{formatHoursMinutesCompact((to-from)*3600)}</b></div>
                </button>;
              })}
            </TabsContent>
            <TabsContent value="recent">
              {historyTarget && !focusHistory.some(row=>row.id===historyTarget) && <p role="status">This session is unavailable in the current workspace.</p>}
              {!focusHistory.length?<div className="ft-empty"><History/>Completed sessions will appear here.</div>:
                <p className="ft-total">{formatFocusElapsedSeconds(totalLoggedMinutes*60)} total</p>}
              {focusHistory.map(item=>{
                const sub=subjects.find(s=>s.id===item.subjectId);
                const original=rawHistory.find(row=>row.id===item.id);
                return <div key={item.id} className="ft-record" id={'focus/history/'+item.id} aria-current={item.id===historyTarget||undefined}>
                  <div><strong>{item.taskTitle||'General focus'}</strong>
                    <p>{sub?.code||'General'} · {formatFocusElapsedSeconds(item.durationMinutes*60)} · {item.mode}</p>
                    <p>{item.completedAt}</p></div>
                  <small aria-label={item.qualityRating?'Rated '+item.qualityRating+' of 5':'Unrated'}><Star fill="#f59e0b" color="#f59e0b" size={14}/>{item.qualityRating||'—'}</small>
                  {saveStudyRecord && original && companionWorkspace.focusHistory.includes(original) && <Button variant="ghost" size="icon-sm" aria-label={'Edit study record '+item.taskTitle}
                    onClick={()=>setEditing({original})}><Pencil/></Button>}
                </div>;
              })}
            </TabsContent>
          </Tabs>
        </Card>
      </aside>
    </div>
    {editing && <StudyRecordEditor original={editing.original} close={()=>setEditing(undefined)}/>}
    <FocusOptions open={timerPrefsOpen} close={()=>setTimerPrefsOpen(false)}
      idlePomodoro={isIdle&&visibleIdleMode==='Pomodoro'} refresh={()=>setApplyPomodoro(true)}/>
    {breaks}
  </div>;
};
