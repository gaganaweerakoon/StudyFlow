import { formatChartValue } from '../../utils/chartValue';
import { focusAction } from '../../utils/presentationLabels';
import { DashboardActions } from '../dashboard/DashboardActions';
import { useCalendarZone } from '../../study/calendarZone';
import { isChapterArchived } from '../../utils/syllabusHierarchy';
import React, { useState } from 'react';
import {
  ResponsiveContainer,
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
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  RotateCcw,
  ArrowRight,
  Sparkles,
  Check,
  Clock,
  Flame,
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
    toggleDashboardWidget,
    moveDashboardWidget,
    resetDashboardWidgets,
    toggleTaskStatus,
  } = useApp();

  const [chartRange, setChartRange] = useState<RangeKey>('weekly');
  const [customizeOpen, setCustomizeOpen] = useState(false);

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
          <section key={id} aria-label="Study metrics summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {/* Study Time Today + Goal Ring */}
            <div className="rounded-xl p-4 flex items-center justify-between gap-3" style={surfaceStyle}>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">Focus time today</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">
                    {dailyStudyMinutes ? formatHoursMinutesCompact(dailyStudyMinutes * 60) : '0m'}
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)] font-mono-num">
                    {dailyPlan > 0 ? `/ ${dailyPlan.toFixed(1)}h` : ''}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
                  {dailyPlan > 0 ? `${dailyGoalPct}% of today's plan` : 'No study blocks planned today'}
                </div>
              </div>
              <svg width="46" height="46" viewBox="0 0 46 46" className="shrink-0 -rotate-90" aria-hidden="true">
                <circle cx="23" cy="23" r="18" fill="none" stroke="var(--bg-surface-hover)" strokeWidth="4" />
                <circle
                  cx="23"
                  cy="23"
                  r="18"
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 18}
                  strokeDashoffset={2 * Math.PI * 18 * (1 - dailyGoalPct / 100)}
                />
              </svg>
            </div>

            {/* Weekly Study Hours */}
            <div className="rounded-xl p-4" style={surfaceStyle}>
              <div className="text-[12px] text-[var(--text-muted)]">Weekly focus time</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">
                  {weekly.totalActual.toFixed(1)}h
                </span>
                <span className="text-[12px] text-emerald-600 dark:text-emerald-400 font-medium">
                  {weekly.totalPlanned > 0 ? `of ${weekly.totalPlanned.toFixed(1)}h planned` : 'No study time planned'}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-surface-hover)' }}>
                <div className="h-full rounded-full" style={{ width: `${weeklyProgress}%`, backgroundColor: 'var(--accent)' }} />
              </div>
            </div>

            {/* Study Streak */}
            <div className="rounded-xl p-4" style={surfaceStyle}>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[var(--text-muted)]">Current study streak</span>
                <Flame className="w-3.5 h-3.5 text-amber-500" />
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">
                  {'—'}
                </span>
                <span className="text-[12px] text-[var(--text-muted)]"></span>
              </div>
              <div className="mt-1.5 flex items-center gap-1" aria-label="Last 7 days streak">
                {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                  <span
                    key={`${d}-${i}`}
                    className="w-5 h-5 rounded text-[10px] font-mono-num flex items-center justify-center font-medium"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    {d}
                  </span>
                ))}
              </div>
            </div>

            {/* Completed & Pending Tasks */}
            <div className="rounded-xl p-4" style={surfaceStyle}>
              <div className="text-[12px] text-[var(--text-muted)]">Tasks status</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">
                  {completedTasks}
                </span>
                <span className="text-[12.5px] text-[var(--text-secondary)]">
                  completed · <span className="font-mono-num">{pendingTasks}</span> pending
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRoute('tasks')}
                className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Open task queue <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </section>
        );

      case 'planned_actual_chart':
        return (
          <section key={id} className="rounded-xl p-4" style={surfaceStyle}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Planned vs Actual Study Time
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)] mt-0.5">
                  <span className="font-mono-num">{adherence.totalActual}h actual</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num">{adherence.totalPlanned}h planned</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[var(--text-primary)] font-mono-num">
                    {adherence.adherencePercent}% adherence
                  </span>
                </div>
                <p className="text-[12px] text-[var(--text-muted)]">Focus time only, including the current timer.</p>
              </div>

              <div className="flex items-center gap-3">
                {/* Inline Legend */}
                <div className="hidden sm:flex items-center gap-3 text-[12px] text-[var(--text-secondary)]">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 rounded-full" style={{ backgroundColor: 'var(--chart-planned)' }} />
                    Planned
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                    Actual
                  </span>
                </div>

                {/* Daily / Weekly / Monthly segmented filter */}
                <div
                  className="inline-flex items-center p-0.5 rounded-lg text-[12px]"
                  style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
                  role="tablist"
                  aria-label="Study time chart range"
                >
                  {(['daily', 'weekly', 'monthly'] as RangeKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={chartRange === key}
                      onClick={() => setChartRange(key)}
                      className="px-2.5 py-1 rounded-md capitalize font-medium transition-colors whitespace-nowrap"
                      style={{
                        backgroundColor: chartRange === key ? 'var(--bg-surface)' : 'transparent',
                        color: chartRange === key ? 'var(--text-primary)' : 'var(--text-muted)',
                        boxShadow: chartRange === key ? 'var(--shadow-subtle)' : 'none',
                      }}
                    >
                      {key}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }}
                    axisLine={false}
                    tickLine={false}
                    unit="h"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 10,
                      fontSize: 12,
                      boxShadow: 'var(--shadow-floating)',
                    }}
                    labelStyle={{ color: 'var(--text-primary)', fontWeight: 600, marginBottom: 4 }}
                    formatter={(value, name) => [
                      `${formatChartValue(value)} hrs`,
                      name === 'planned' ? 'Planned' : 'Actual',
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="planned"
                    stroke="var(--chart-planned)"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    dot={{ r: 3, fill: 'var(--chart-planned)', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: 'var(--accent)', strokeWidth: 0 }}
                    activeDot={{ r: 5.5 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        );

      case 'today_schedule':
        return (
          <section key={id} className="rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  Today&apos;s Study Schedule
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  {wallDate.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} · {todaySessions.length} sessions remaining
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRoute('planner')}
                className="text-[12px] font-medium hover:underline whitespace-nowrap"
                style={{ color: 'var(--accent)' }}
              >
                Full planner
              </button>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {todaySessions.length === 0 && <p className="py-3 text-sm">No more study sessions today.</p>}
              {todaySessions.map(({session: ses, from}) => {
                const sub = subjects.find((s) => s.id === ses.subjectId);
                const isProtected = ses.blockType === 'sleep' || ses.blockType === 'free';
                return (
                  <div key={ses.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-num text-[12px] text-[var(--text-muted)] w-16 shrink-0">
                        {formatHourLabel(ses.startHour)}
                      </span>
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: sub?.color ?? 'var(--accent)' }}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                          {ses.title}
                        </div>
                        <div className="text-[11.5px] text-[var(--text-muted)] truncate">
                          {sub?.code} · {Math.round(ses.durationHours * 60)} min · {ses.location ?? 'Workspace'}
                        </div>
                      </div>
                    </div>
                    {from <= hour && !isProtected ? (
                      <button
                        type="button"
                        onClick={() => startScheduledFocus(ses.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium shrink-0 transition-opacity hover:opacity-90"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)' }}
                      >
                        <Play className="w-3 h-3" />
                        Focus
                      </button>
                    ) : (
                      <span
                        className={`text-[11.5px] font-medium shrink-0 ${
                          ses.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {isProtected ? 'Protected' : 'Upcoming'}
                      </span>
                    )}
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
                  focusTimer.phase === 'focus' && focusTimer.mode !== 'Pomodoro');

        return (
          <section key={id} className="grid min-w-0 grid-rows-[auto_1fr_auto] gap-4 rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  Quick-Start Focus
                </h2>
                <p className="text-[12px] text-[var(--text-muted)] truncate">
                  {isBreak
                    ? focusTimer.pausedFocus
                      ? `Break · ${formatTimerSeconds(focusTimer.pausedFocus.secondsLeft)} paused`
                      : 'Optional break'
                    : `${sub ? sub.code + ' · ' : ''}${activeSessionInfo ? `Remainder (${formatHoursMinutesCompact(activeSessionInfo.remainingSeconds)})` : focusTimer.mode}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRoute('focus')}
                className="shrink-0 whitespace-nowrap text-[12px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Open timer
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 self-center">
              <div className="min-w-0">
                <div className="font-mono-num text-[32px] font-semibold tracking-tight text-[var(--text-primary)] leading-none">
                  {timeStr}
                </div>
                <div className="text-[12px] text-[var(--text-secondary)] mt-2 break-words">
                  {current?.title || ((!idle || focusTimer.calendarSessionId === null) && focusTimer.taskTitle) || 'No current study session'}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {canTakeBreak && (
                  <button
                    type="button"
                    onClick={() => takeFocusBreak(preferences.pomodoroBreakMin)}
                    aria-label="Take a break without ending session"
                    title="Take break (pauses session)"
                    className="h-10 px-3 rounded-xl inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <Coffee className="w-4 h-4 text-emerald-500" />
                    Break
                  </button>
                )}
                {isBreak && (
                  <button
                    type="button"
                    onClick={endFocusBreak}
                    aria-label="Return to paused session"
                    className="h-10 px-3 rounded-xl inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Return
                  </button>
                )}
                <button
                  type="button"
                  onClick={idle && activeSessionInfo ? startCurrentSessionFocus : toggleFocusRunning}
                  aria-label={action.quick}
                  aria-description={isBreak ? 'Break' : activeSessionInfo ? 'Scheduled session' : focusTimer.mode}
                  disabled={focusTimer.completionModalOpen}
                  className="h-10 px-4 rounded-xl inline-flex items-center gap-2 text-[13px] font-medium shrink-0 transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: isBreak ? '#10B981' : 'var(--accent)',
                    color: '#FFFFFF',
                  }}
                >
                  {focusTimer.running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {action.verb}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-2.5 text-[11.5px] text-[var(--text-muted)]" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Cycle {focusTimer.cycleCount} of 4
              </span>
              <span>
                {isBreak && focusTimer.pausedFocus
                  ? 'Session stays paused after break'
                  : next
                    ? 'Up next · ' + next.session.title + ' · ' + formatHourLabel(next.from)
                    : preferences.breaksEnabled !== false
                      ? `Optional break · ${preferences.pomodoroBreakMin} min`
                      : 'Optional breaks off'}
              </span>
            </div>
          </section>
        );
      }

      case 'subject_progress':
        return (
          <section key={id} className="rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Subject Progress
              </h2>
              <button
                type="button"
                onClick={() => setRoute('subjects')}
                className="text-[12px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                All subjects
              </button>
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
                    <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-surface-hover)' }}>
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${prog.percent}%`, backgroundColor: sub.color }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        );

      case 'upcoming_exams':
        return (
          <section key={id} className="rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Upcoming Sessions
              </h2>
              <button
                type="button"
                onClick={() => setRoute('planner')}
                className="text-[12px] font-medium hover:underline whitespace-nowrap"
                style={{ color: 'var(--accent)' }}
              >
                Open planner
              </button>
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
                    <span className="font-mono-num text-[12px] font-semibold shrink-0 text-[var(--text-secondary)]">
                      {badgeLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        );

      case 'recent_notes':
        return (
          <section key={id} className="rounded-xl p-4" style={surfaceStyle}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Recent Notes & Tasks Due
              </h2>
              <button
                type="button"
                onClick={() => setRoute('notes')}
                className="text-[12px] font-medium hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                Open notes
              </button>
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
                    <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                      {n.title}
                    </div>
                    <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                      {sub?.code} · Updated {n.updatedAt}
                    </div>
                  </button>
                );
              })}

              {/* Quick pending tasks checklist */}
              <div className="pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                {tasks.filter((t) => t.status !== 'done').slice(0, 2).map((t) => (
                  <div key={t.id} className="py-1.5 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => toggleTaskStatus(t.id)}
                      aria-label={`Mark "${t.title}" done`}
                      className="w-4 h-4 rounded flex items-center justify-center shrink-0 transition-colors"
                      style={{
                        border: '1.5px solid var(--border-strong)',
                        backgroundColor: 'transparent',
                      }}
                    >
                      {t.status === 'done' && <Check className="w-3 h-3" />}
                    </button>
                    <span className="text-[12.5px] text-[var(--text-primary)] truncate flex-1">
                      {t.title}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                      {(t.dueLabel ?? t.dueDate ?? 'No due date').split(',')[0]}
                    </span>
                  </div>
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

  return (
    <div className="space-y-4 pb-24">
      {/* Greeting Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
            <Calendar className="w-3.5 h-3.5" />
            <span>{wallDate.toLocaleDateString(undefined, { dateStyle: 'full' })}</span>
          </div>
          <h1 className="font-display text-[22px] font-semibold tracking-tight text-[var(--text-primary)] mt-0.5">
            {getTimeOfDayGreeting()}, {extractFirstName(preferences.name)}
          </h1>
        </div>

        <div className="ml-auto flex items-center gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setCustomizeOpen((o) => !o)}
            aria-label="Customize Dashboard" aria-expanded={customizeOpen}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
            style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Customize Dashboard</span>
          </button>

          {customizeOpen && (
            <div
              className="absolute -right-20 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl p-3.5 z-30 space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                boxShadow: 'var(--shadow-floating)',
              }}
            >
              <div className="flex items-center justify-between pb-2" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Arrange & Toggle Widgets
                </span>
                <button
                  type="button"
                  onClick={resetDashboardWidgets}
                  className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              </div>
              <div className="space-y-1 max-h-64 overflow-y-auto">
                {dashboardWidgets.map((w, idx) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg"
                    style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
                  >
                    <span className="text-[12.5px] text-[var(--text-primary)] truncate">
                      {w.id === 'upcoming_exams' ? 'Upcoming Sessions' : w.label}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveDashboardWidget(w.id, 'up')}
                        aria-label={`Move ${w.label} up`}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === dashboardWidgets.length - 1}
                        onClick={() => moveDashboardWidget(w.id, 'down')}
                        aria-label={`Move ${w.label} down`}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleDashboardWidget(w.id)}
                        aria-label={w.visible ? `Hide ${w.label}` : `Show ${w.label}`}
                        className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--accent)]"
                      >
                        {w.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-50" />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
          <DashboardActions />
        </div>
      </div>

      {(preferences.onboarding==='complete' || preferences.googleAccount) && (!subjects.length || !sessions.length || !notes.length) && <section className="rounded-xl p-4 space-y-2" style={surfaceStyle}>
        <h2 className="font-semibold">Set up your workspace</h2>
        <div className="flex flex-wrap gap-4">{([
          ['subjects','Add a subject',subjects.length],['planner','Schedule a study block',sessions.length],['notes','Create a note',notes.length]
        ] as const).map(([route,label,count])=><button key={route} disabled={count>0} onClick={()=>setRoute(route)}>{count?'✓':'○'} {label}</button>)}</div>
      </section>}
      {/* Render full-width sections and paired grid sections cleanly following user widget order */}
      <div className="space-y-4">
        {orderedIds
          .filter((id) => fullWidthIds.has(id))
          .sort((a, b) => widgetOrder(a) - widgetOrder(b))
          .map((id) => renderSection(id))}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {orderedIds
            .filter((id) => !fullWidthIds.has(id))
            .sort((a, b) => widgetOrder(a) - widgetOrder(b))
            .map((id) => renderSection(id))}
        </div>
      </div>
    </div>
  );
};
