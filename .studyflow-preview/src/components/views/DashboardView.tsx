import { PhoneIntro } from '../shell/PhoneIntro';
import { usePhone } from '../shell/usePhone';
import { ListChecks } from 'lucide-react';
import {dailyTimeline} from '../../utils/workspaceMetrics';
import {Button} from '../ui/button'
import {Tabs,TabsList,TabsTrigger} from '../ui/tabs'
import {ChartContainer} from '../ui/chart'
import {Progress} from '../ui/progress'
import {Checkbox} from '../ui/checkbox'
import {Customize} from '../dashboard/Customize'
import {Metrics} from '../dashboard/Metrics'
import {Badge} from '../ui/badge'
import {Timer,CalendarDays,CalendarClock,ChartPie,NotebookText,FileText,ChevronRight} from 'lucide-react'
import '../dashboard/dashboard.css'
import { formatChartValue } from '../../utils/chartValue';
import { focusAction } from '../../utils/presentationLabels';
import { DashboardActions } from '../dashboard/DashboardActions';
import { useCalendarZone } from '../../study/calendarZone';
import { isChapterArchived } from '../../utils/syllabusHierarchy';
import React, { useState } from 'react';
import {

  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  Play,
  Pause,
  Calendar,
  Coffee,
  ArrowLeft,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DashboardAiOverviewCard } from '../dashboard/DashboardAiOverviewCard';
import { localDay } from '../../domain/dateTime';
import { layoutCalendarDay } from '../../utils/calendarLayout';
import {
  currentStudySessionRemaining,
  formatHoursMinutesCompact,
} from '../../utils/focusTimerLogic';
import { plannedProgress, plannedStudyHours, studyChart } from '../../utils/workspaceMetrics';
import {
  calculateStudyAdherence,
  calculateSubjectProgress,
  formatHourLabel,
  formatTimerSeconds,
  formatFocusCountdown,
} from '../../utils/studyLogic';
import { extractFirstName, getTimeOfDayGreeting } from '../../firebase/authGateLogic';

type RangeKey = 'daily' | 'weekly' | 'monthly';

export const DashboardView: React.FC = () => {
  const {
    preferences,
    focusHistory,
    subjects,
    tasks,
    sessions,
    notes,
    focusTimer,
    startCurrentSessionFocus,
    startPlannerFocus,
    isCompanionFocusTimerSettled,
    pushToast,
    toggleFocusRunning,
    takeFocusBreak,
    endFocusBreak,
    setRoute,
    setSelectedSubjectId,
    setSelectedNoteId,
    dashboardWidgets,
    resetDashboardWidgets,
    toggleTaskStatus,
  } = useApp();

  const phone = usePhone();
  const [showProgress,setShowProgress] = useState(false);
  const [chartRange, setChartRange] = useState<RangeKey>('weekly');


  const completedTasks = tasks.filter((t) => t.status === 'done').length;
  const pendingTasks = tasks.length - completedTasks;
  const [now, setNow] = useState(() => new Date());
  React.useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  const {clock,zone} = useCalendarZone();
  const wallDate = new Date(clock(now.getTime()).replace(' ', 'T'));
  const chartOptions = { date: wallDate, zone, liveFocus: focusTimer, creditCompletedBlocks: false, precise: true };
  const chartData = studyChart(chartRange, sessions, focusHistory, chartOptions);
  const timeline=chartRange==="daily"?dailyTimeline(sessions,focusHistory,chartOptions):null;
  const adherence = calculateStudyAdherence(chartData);
  const hour = wallDate.getHours() + wallDate.getMinutes() / 60 + wallDate.getSeconds() / 3600;
  const todayIso = localDay(wallDate);
  const todaySessions = layoutCalendarDay(sessions, todayIso)
    .filter(block => block.to > hour && block.session.status === 'upcoming' && block.session.countsTowardStudy !== false &&
      (!block.session.blockType || block.session.blockType === 'study'));
  const upcomingSessions = (() => {
    const isStudyUpcoming = (s: (typeof sessions)[number]) =>
      s.status === 'upcoming' && s.countsTowardStudy !== false && s.blockType !== 'sleep' && s.blockType !== 'free';
    const seen = new Set<string>();
    const list: { session: (typeof sessions)[number]; date: string; startHour: number; daysAway: number }[] = [];
    for (let offset = 0; offset < 14; offset += 1) {
      const d = new Date(wallDate);
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() + offset);
      const iso = localDay(d);
      for (const block of layoutCalendarDay(sessions, iso)) {
        if (block.continued || !isStudyUpcoming(block.session)) continue;
        if (offset === 0 && block.from <= hour) continue;
        if (seen.has(block.session.id)) continue;
        seen.add(block.session.id);
        list.push({ session: block.session, date: iso, startHour: block.from, daysAway: offset });
      }
    }
    return list;
  })();
  const startScheduledFocus = (eventId: string) => {
    // A previously requested timer action may still be waiting for React to
    // commit. Do not let this row navigate on a transient competing start.
    const result = isCompanionFocusTimerSettled()
      ? startPlannerFocus(eventId)
      : { ok: false, reason: 'busy' } as const;
    if (!result.ok) {
      const notice = result.reason === 'busy'
        ? 'Finish, dismiss or reset the current focus session before starting another.'
        : result.reason === 'not_in_progress'
          ? 'Only in-progress study blocks can start a linked timer. Open Focus for a manual timer.'
          : 'That study block is no longer available for focus.';
      pushToast(notice, 'dashboard-scheduled-focus');
      return;
    }
    setRoute('focus');
  };

  const dailyStudyHours = studyChart('daily', sessions, focusHistory, chartOptions)[0].actual;
  const dailyStudyMinutes = Math.round(dailyStudyHours * 60);
  const dailyPlan = plannedStudyHours(sessions, 'daily', wallDate);
  const weekly = calculateStudyAdherence(studyChart('weekly', sessions, focusHistory, chartOptions));
  const weeklyProgress = weekly.totalPlanned > 0 ? Math.min(100, weekly.adherencePercent) : 0;
  const dailyGoalPct = plannedProgress(dailyStudyHours, dailyPlan);

  const isVisible = (id: string) => dashboardWidgets.find((w) => w.id === id)?.visible ?? true;
  const widgetOrder = (id: string) => dashboardWidgets.findIndex((w) => w.id === id);

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
    boxShadow: 'var(--shadow-subtle)',
  };

  const renderSection = (id: string) => {
    if (!isVisible(id)) return null;

    switch (id) {
      case 'kpi_strip':
        return (
          <Metrics key={id} minutes={dailyStudyMinutes} dailyPlan={dailyPlan} dailyGoalPct={dailyGoalPct}
            weekly={weekly} weeklyProgress={weeklyProgress} history={focusHistory} today={todayIso} zone={zone}
            active={dailyStudyHours>0} completed={completedTasks} pending={pendingTasks} openTasks={()=>setRoute('tasks')} />
        );

      case 'planned_actual_chart':
        return (
          <section key={id} className="chart-card rounded-xl p-4" style={surfaceStyle}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Planned vs Actual Study Time
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)] mt-0.5">
                  <span className="chart-total"><b>{adherence.totalActual}h</b> actual</span>
                  <span aria-hidden="true">·</span>
                  <span className="chart-total"><b>{adherence.totalPlanned}h</b> planned</span>
                  <span aria-hidden="true">·</span>
                  <span className="adherence">
                    {adherence.adherencePercent}% adherence
                  </span>
                </div>
                <p className="text-[12px] text-[var(--text-muted)]">{timeline?<>Minutes per hour, including live focus.{timeline.unplaced>0&&<> The total includes {formatHoursMinutesCompact(timeline.unplaced)} without a start time.</>}</>:'Actual time includes the running focus timer.'}</p>
              </div>

              <div className="flex items-center gap-3">
                {/* Inline Legend */}
                <div className="hidden sm:flex items-center gap-3 text-[12px] text-[var(--text-secondary)]">
                  <span className="flex items-center gap-1.5">
                    <span className="chart-key planned" />
                    Planned
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="chart-key actual" />
                    Actual
                  </span>
                </div>

                <Tabs value={chartRange} onValueChange={v=>setChartRange(v as RangeKey)}>
                  <TabsList aria-label="Study time chart range">
                   {(['daily','weekly','monthly'] as const).map(key=><TabsTrigger key={key} value={key} className="capitalize">{key}</TabsTrigger>)}
                  </TabsList>
                </Tabs>
              </div>
            </div>

            <div className="study-plot w-full">
              <ChartContainer className="aspect-auto h-full w-full" config={{planned:{label:"Planned",color:"var(--chart-planned)"},actual:{label:"Actual",color:"var(--accent)"}}}>
                {timeline?<LineChart accessibilityLayer data={timeline.rows} margin={{top:8,right:16,left:-12,bottom:0}}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false}/>
                  <XAxis dataKey="label" tick={{fill:'var(--text-secondary)',fontSize:11}} tickLine={false} axisLine={false} minTickGap={6} interval="equidistantPreserveStart"/>
                  <YAxis domain={[0,(max:number)=>Math.max(60,Math.ceil(max/15)*15)]} unit="m" tick={{fill:'var(--text-secondary)',fontSize:11}} tickLine={false} axisLine={false}/>
                  <Tooltip cursor={{stroke:'var(--text-muted)',strokeDasharray:'3 4'}} content={({active,payload,label})=>{
                    const row=payload?.[0]?.payload;
                    if(!active||!row)return null;
                    const end=Number(String(label).slice(0,2))+1;
                    const minutes=(v:number)=>v>0&&v<1?'<1':Math.round(v);
                    return <div className="study-tooltip" role="status">
                      <strong>{label} – {String(end).padStart(2,'0')}:00</strong>
                      <div><i className="chart-key planned"/>Planned <b>{minutes(row.planned)} min</b></div>
                      <div><i className="chart-key actual"/>Actual <b>{minutes(row.actual)} min</b></div>
                    </div>
                  }}/>
                  <Line
                    type="monotone"
                    dataKey="planned"
                    stroke="var(--chart-planned)"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={{ r: 3, fill: 'var(--chart-planned)', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    stroke="var(--accent)"
                    strokeWidth={2.7}
                    dot={{ r: 4.5, fill: 'var(--accent)', stroke: 'var(--bg-surface)', strokeWidth: 2 }}
                    activeDot={{ r: 5.5 }}
                    isAnimationActive={false}
                  />
                </LineChart>:<LineChart accessibilityLayer data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    unit="h"
                  />
                  <Tooltip
                    cursor={{ stroke: 'var(--text-muted)', strokeDasharray: '3 4' }}
                    content={({active,label,payload})=>{
                      if (!active || !payload?.length) return null
                      const planned = payload.find(row=>row.dataKey==='planned')?.value
                      const actual = payload.find(row=>row.dataKey==='actual')?.value
                      const delta = typeof actual==='number' && typeof planned==='number'
                        ? Math.round((actual-planned)*60) : null
                      return <div className="study-tooltip" role="status">
                        <strong>{label}</strong>
                        <div><i className="chart-key planned"/>Planned <b>{formatChartValue(planned)}h</b></div>
                        <div><i className="chart-key actual"/>Actual <b>{formatChartValue(actual)}h</b></div>
                        {delta!==null && <p>{delta===0 ? planned===0 ? 'No study time' : 'On plan' :
                          formatHoursMinutesCompact(Math.abs(delta)*60)+(delta>0?' over plan':' under plan')}</p>}
                      </div>
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="planned"
                    stroke="var(--chart-planned)"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={{ r: 3, fill: 'var(--chart-planned)', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    stroke="var(--accent)"
                    strokeWidth={2.7}
                    dot={{ r: 4.5, fill: 'var(--accent)', stroke: 'var(--bg-surface)', strokeWidth: 2 }}
                    activeDot={{ r: 5.5 }}
                    isAnimationActive={false}
                  />
                </LineChart>}
              </ChartContainer>
            </div>
          </section>
        );

      case 'today_schedule':
        return (
          <section key={id} className="daily-list rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  <CalendarDays aria-hidden="true"/> {phone ? 'Schedule' : "Today’s Study Schedule"}
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  {!phone && wallDate.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })+' · '}{todaySessions.length} {todaySessions.length === 1 ? 'session' : 'sessions'} remaining
                </p>
              </div>
              <Button variant="ghost" size="sm" data-link="panel"
                type="button"
                onClick={() => setRoute('planner')}
                className="text-[12px] font-medium hover:underline whitespace-nowrap"
                style={{ color: 'var(--accent)' }}
              >
                Full planner <ChevronRight/>
              </Button>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {todaySessions.length === 0 && <p className="py-3 text-sm">No more study sessions today.</p>}
              {todaySessions.map(({session: ses, from}) => {
                const sub = subjects.find((s) => s.id === ses.subjectId);
                const isProtected = ses.blockType === 'sleep' || ses.blockType === 'free';
                return (
                  <div key={ses.id} className="session-row" data-current={from <= hour && !isProtected}
                      style={{'--course':sub?.color??'var(--accent)'} as React.CSSProperties}>
                    <time>{formatHourLabel(ses.startHour)}</time>
                    <div className="session-copy">
                      <strong title={ses.title}>{ses.title}</strong>
                      <div className="session-meta">
                        {sub?.code && <b>{sub.code}</b>}
                        <span>{Math.round(ses.durationHours*60)} min</span>
                        <span className="truncate">{ses.location||'Workspace'}</span>
                      </div>
                    </div>
                    {from<=hour&&!isProtected?
                      <Button size="sm" onClick={()=>startScheduledFocus(ses.id)}><Play fill="currentColor"/>Focus</Button>
                      :<Badge variant="secondary">{isProtected?'Protected':'Upcoming'}</Badge>}
                  </div>
                );
              })}
            </div>
          </section>
        );

      case 'quick_focus': {
        const action = focusAction(focusTimer);
        const idle =
          action.verb === 'Start' &&
          focusTimer.elapsedSeconds === 0 &&
          !focusTimer.pausedFocus &&
          focusTimer.phase === 'focus' &&
          (focusTimer.mode === 'Stopwatch' || focusTimer.secondsLeft === focusTimer.totalSeconds);
        const activeSessionInfo = idle
          ? currentStudySessionRemaining(sessions, now)
          : null;
        const current = activeSessionInfo?.session;
        const next = idle && !current ? todaySessions.find(block => block.from > hour) : undefined;
        const sub = subjects.find(s => s.id === (current?.subjectId ?? focusTimer.subjectId));
        const isBreak = focusTimer.phase === 'break';
        const canTakeBreak = focusTimer.phase === 'focus' && (focusTimer.running || focusTimer.elapsedSeconds > 0);
        const timeStr =
          activeSessionInfo
            ? formatTimerSeconds(activeSessionInfo.remainingSeconds)
            : focusTimer.phase === 'focus' && focusTimer.mode === 'Stopwatch'
              ? formatTimerSeconds(focusTimer.elapsedSeconds)
              : formatFocusCountdown(focusTimer.secondsLeft, focusTimer.elapsedSeconds, focusTimer.totalSeconds,
                  focusTimer.phase === 'focus');

        const mode=isBreak
          ? focusTimer.pausedFocus ? 'Break · '+formatTimerSeconds(focusTimer.pausedFocus.secondsLeft)+' paused' : 'Optional break'
          : (sub?sub.code+' · ':'')+(activeSessionInfo?'Time left in session':focusTimer.mode)
        return (
          <section key={id} className="quick-focus rounded-xl" style={surfaceStyle} data-break={isBreak}>
            <div className="focus-heading">
              <h2><Timer/>Quick-Start Focus</h2>
              <Button size="sm" variant="ghost" data-link="panel" onClick={()=>setRoute('focus')}>Open timer<ChevronRight/></Button>
            </div>
            <div className="focus-main">
              <div className="focus-context">
                <div className="focus-mode"><span/>{mode}</div>
                <div role="timer" className="readout">{timeStr}</div>
                <div className="focus-name">
                  {current?.title || ((!idle || focusTimer.calendarSessionId === null) && focusTimer.taskTitle) || 'No current study session'}
                </div>
              </div>
              <div className="focus-control">
                {canTakeBreak && (
                  <Button variant="outline"
                    type="button"
                    onClick={() => takeFocusBreak(preferences.pomodoroBreakMin)}
                    aria-label="Take a break without ending session"
                    title="Take break (pauses session)"
                    className="h-10 px-3 rounded-lg inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <Coffee className="w-4 h-4 text-emerald-500" />
                    Break
                  </Button>
                )}
                {isBreak && (
                  <Button variant="outline"
                    type="button"
                    onClick={endFocusBreak}
                    aria-label="Return to paused session"
                    className="h-10 px-3 rounded-lg inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Return
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={idle && activeSessionInfo ? startCurrentSessionFocus : toggleFocusRunning}
                  aria-label={action.quick}
                  aria-description={isBreak ? 'Break' : activeSessionInfo ? 'Scheduled session' : focusTimer.mode}
                  disabled={focusTimer.completionModalOpen}
                  className="focus-primary"
                >
                  {focusTimer.running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {action.verb}
                </Button>
              </div>
            </div>

            {next && <div className="next-block">Up next · {next.session.title} · {formatHourLabel(next.from)}</div>}
          </section>
        );
      }

      case 'subject_progress':
        return (
          <section key={id} className="courses rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                <ChartPie aria-hidden="true"/>Subject Progress
              </h2>
              <Button variant="ghost" size="sm" data-link="panel"
                type="button"
                onClick={() => setRoute('subjects')}
                className="text-[12px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                All subjects <ChevronRight/>
              </Button>
            </div>
            <div className="space-y-3">
              {subjects.map((sub) => {
                const prog = calculateSubjectProgress(sub.chapters.filter(chapter => !isChapterArchived(sub, chapter)));
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSelectedSubjectId(sub.id);
                      setRoute('subjects');
                    }}
                    className="w-full text-left group"
                  >
                    <div className="flex items-center justify-between text-[12.5px] mb-1">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: sub.color }} />
                        <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors truncate">
                          {sub.code} · {sub.name}
                        </span>
                      </span>
                      <span className="font-mono-num text-[12px] text-[var(--text-secondary)] shrink-0 ml-2">
                        {prog.percent}%
                      </span>
                    </div>
                    <Progress aria-label={sub.name} value={prog.percent} className="h-1.5" style={{'--meter':sub.color} as React.CSSProperties}/>
                  </button>
                );
              })}
            </div>
          </section>
        );

      case 'upcoming_exams':
        return (
          <section key={id} className="upcoming-list rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                <CalendarClock aria-hidden="true"/>Upcoming Sessions
              </h2>
              <Button variant="ghost" size="sm" data-link="panel"
                type="button"
                onClick={() => setRoute('planner')}
                className="text-[12px] font-medium hover:underline whitespace-nowrap"
                style={{ color: 'var(--accent)' }}
              >
                Open planner <ChevronRight/>
              </Button>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {upcomingSessions.length === 0 && (
                <p className="py-3 text-[12.5px] text-[var(--text-muted)]">
                  No upcoming study sessions today or in the next 13 days.
                </p>
              )}
              {upcomingSessions.slice(0, 4).map(({ session: ses, date, startHour, daysAway }) => {
                const sub = subjects.find((s) => s.id === ses.subjectId);
                const dateObj = new Date(date + 'T12:00:00');
                const dayLabel =
                  daysAway === 0
                    ? 'Today'
                    : daysAway === 1
                      ? 'Tomorrow'
                      : dateObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
                const badgeLabel =
                  daysAway === 0
                    ? formatHourLabel(startHour)
                    : daysAway === 1
                      ? 'Tomorrow'
                      : `${daysAway}d`;
                return (
                  <div key={ses.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: sub?.color ?? 'var(--accent)' }}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                          {ses.title}
                        </div>
                        <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                          {sub?.code ? `${sub.code} · ` : ''}{dayLabel} · {formatHourLabel(startHour)} · {Math.round(ses.durationHours * 60)} min
                        </div>
                      </div>
                    </div>
                    <Badge variant="secondary">{badgeLabel}</Badge>
                  </div>
                );
              })}
            </div>
          </section>
        );

      case 'recent_notes':
        return (
          <section key={id} className="notebook rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                <NotebookText aria-hidden="true"/>Recent Notes & Tasks Due
              </h2>
              <Button variant="ghost" size="sm" data-link="panel"
                type="button"
                onClick={() => setRoute('notes')}
                className="text-[12px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Open notes <ChevronRight/>
              </Button>
            </div>
            <div className="space-y-2">
              {notes.slice(0, 2).map((n) => {
                const sub = subjects.find((s) => s.id === n.subjectId);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      setSelectedNoteId(n.id);
                      setRoute('notes');
                    }}
                    className="w-full text-left p-2.5 rounded-lg hover:bg-[var(--bg-surface-hover)] transition-colors"
                    style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                  >
                    <div className="note-title text-[13px] font-medium text-[var(--text-primary)] truncate">
                      <FileText size={16}/>{n.title}
                    </div>
                    <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                      {sub?.code} · Updated {n.updatedAt}
                    </div>
                  </button>
                );
              })}

              {/* Quick pending tasks checklist */}
              <div className="due-list">
                <div className="due-heading"><h3>Tasks due</h3><Button size="sm" variant="ghost" data-link="panel" onClick={()=>setRoute('tasks')}>All tasks<ChevronRight/></Button></div>
                {!tasks.some(t=>t.status!=='done') && <p>All tasks complete</p>}
                {tasks.filter((t) => t.status !== 'done').slice(0, 2).map((t) => (
                  <label key={t.id} className="due-row">
                    <Checkbox checked={false} onCheckedChange={()=>toggleTaskStatus(t.id)} aria-label={`Mark "${t.title}" done`}/>
                    <span>{t.title}</span>
                    <Badge variant="secondary" data-today={t.dueDate===todayIso || t.dueLabel==='Today'}>
                      {(t.dueLabel ?? t.dueDate ?? 'No due date').split(',')[0]}
                    </Badge>
                  </label>
                ))}
              </div>
            </div>
          </section>
        );

      case 'ai_insight':
        return <DashboardAiOverviewCard key={id} />;

      default:
        return null;
    }
  };

  // Separate top-level full-width widgets vs 2-column grid widgets while preserving user order
  const orderedIds = dashboardWidgets.map((w) => w.id);
  const fullWidthIds = new Set(['kpi_strip', 'planned_actual_chart']);

  const progressIds = new Set([...fullWidthIds, 'subject_progress', 'ai_insight']);
  const shownIds = phone ? orderedIds.filter(id=>progressIds.has(id)===showProgress) : orderedIds;

  return (
    <div className="sf-dashboard space-y-4 pb-24">
      {/* Greeting Header */}
      <div className="dash-heading flex flex-wrap items-end justify-between gap-3">
        <PhoneIntro kind="home">
          <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
            <Calendar className="w-3.5 h-3.5" />
            <span>{wallDate.toLocaleDateString(undefined, phone ? {weekday:'short', month:'short', day:'numeric'} : { dateStyle: 'full' })}</span>
          </div>
          <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--text-primary)] mt-0.5">
            {getTimeOfDayGreeting()}, {extractFirstName(preferences.name)}
          </h1>
        </PhoneIntro>

        <div className="ml-auto flex items-center gap-2">
          <Customize/>
          <DashboardActions />
        </div>
      </div>

      {phone && <>
        <section className="phone-day" aria-label="Today at a glance">
          <button type="button" onClick={()=>setRoute('focus')}>
            <Timer/>Focus today<strong>{Math.floor(dailyStudyMinutes/60)}h {dailyStudyMinutes%60}m</strong>
          </button>
          <button type="button" onClick={()=>setRoute('tasks')}>
            <ListChecks/>Open tasks<strong>{pendingTasks}</strong>
          </button>
          <button type="button" onClick={()=>setRoute('planner')}>
            <CalendarDays/>Blocks left<strong>{todaySessions.length}</strong>
          </button>
        </section>
        <div className="phone-switch" role="group" aria-label="Dashboard view">
          <button type="button" aria-pressed={!showProgress} onClick={()=>setShowProgress(false)}>Today</button>
          <button type="button" aria-pressed={showProgress} onClick={()=>setShowProgress(true)}>Progress</button>
        </div>
      </>}
      {(preferences.onboarding==='complete' || preferences.googleAccount) && (!subjects.length || !sessions.length || !notes.length) && <section className="rounded-xl p-4 space-y-2" style={surfaceStyle}>
        <h2 className="font-semibold">Set up your workspace</h2>
        <div className="flex flex-wrap gap-4">{([
          ['subjects','Add a subject',subjects.length],['planner','Schedule a study block',sessions.length],['notes','Create a note',notes.length]
        ] as const).map(([route,label,count])=><button key={route} disabled={count>0} onClick={()=>setRoute(route)}>{count?'✓':'○'} {label}</button>)}</div>
      </section>}
      {/* Render full-width sections and paired grid sections cleanly following user widget order */}
      <div className="space-y-4">
        {phone && !shownIds.some(isVisible) && dashboardWidgets.some(w=>w.visible) &&
          <p className="text-sm">Use Customize to add widgets to this view.</p>}
        {!dashboardWidgets.some(w=>w.visible)&&<Button variant="outline" onClick={resetDashboardWidgets}>Restore dashboard widgets</Button>}
        {shownIds
          .filter((id) => fullWidthIds.has(id))
          .sort((a, b) => widgetOrder(a) - widgetOrder(b))
          .map((id) => renderSection(id))}

        <div className="lower-widgets grid grid-cols-1 lg:grid-cols-2 gap-4">
          {shownIds
            .filter((id) => !fullWidthIds.has(id))
            .sort((a, b) => widgetOrder(a) - widgetOrder(b))
            .map((id) => renderSection(id))}
        </div>
      </div>
    </div>
  );
};
