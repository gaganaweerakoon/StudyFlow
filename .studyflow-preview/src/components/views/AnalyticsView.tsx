import { formatChartValue } from '../../utils/chartValue';
import { focusCredits } from '../../utils/focusCredits';
import { DailyTimeline } from './DailyTimeline';
import { dailyHistory, uniqueHistory } from '../../study/history';
import { useCalendarZone } from '../../study/calendarZone';
import { localClock } from '../../study/intervals';
import React, { useState, useMemo } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { Search, ArrowUpRight, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';

import { studyChart } from '../../utils/workspaceMetrics';
import { durationDisplayMs, formatAnalyticsDuration, formatCompletionPercent } from '../../utils/analyticsDuration';
import { analyzeSrsExamReadiness, buildForgettingCurveSeries } from '../../utils/srsIntelligence';
import { localDay } from '../../domain/dateTime';

const timeSlots = Array.from({ length: 8 }, (_, index) => index * 3);
const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dayAt = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date;
};

export const AnalyticsView: React.FC = () => {
  const { subjects, sessions, focusHistory: rawHistory, tasks, decks, flashcards, exams, setRoute } = useApp();
  const [dateRange, setDateRange] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [tableSearch, setTableSearch] = useState('');

  const focusHistory = useMemo(() => uniqueHistory(rawHistory), [rawHistory]);
  const calendar = useCalendarZone();
  const [previewZone,setPreviewZone] = useState('');
  const zone = calendar.setZone ? calendar.zone : previewZone || calendar.zone;
  const setZone = calendar.setZone ?? setPreviewZone;
  const [selected,setSelected]=useState('');
  const todayIso = localClock(zone)(Date.now()).slice(0,10);
  const day = dateRange === 'daily' && selected ? selected : todayIso;
  const chartDate = new Date(day+'T12:00:00');
  const filteredDecks = useMemo(
    () => (subjectFilter === 'all' ? decks : decks.filter((d) => d.subjectId === subjectFilter)),
    [decks, subjectFilter],
  );
  const filteredDeckIds = useMemo(() => new Set(filteredDecks.map((d) => d.id)), [filteredDecks]);
  const filteredCards = useMemo(
    () => flashcards.filter((c) => filteredDeckIds.has(c.deckId)),
    [flashcards, filteredDeckIds],
  );
  const srsSummary = useMemo(
    () => analyzeSrsExamReadiness(filteredDecks, filteredCards, exams, subjects, todayIso, decks),
    [filteredDecks, filteredCards, exams, subjects, todayIso, decks],
  );
  const srsCurveData = useMemo(
    () => buildForgettingCurveSeries(filteredCards, exams, todayIso, 14),
    [filteredCards, exams, todayIso],
  );

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
  };

  const tooltipStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-elevated)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 10,
    fontSize: 12,
  };

  const subjectDonutData = useMemo(
    () =>
      subjects.map((s) => {
        const logs = focusHistory.filter((item) => item.subjectId === s.id);
        const loggedHours = logs.reduce((sum, item) => sum + item.durationMinutes / 60, 0);
        const loggedMs = logs.reduce((sum, item) => sum + durationDisplayMs(item.durationMinutes), 0);
        return {
          id: s.id,
          name: s.code,
          fullName: s.name,
          hours: loggedHours,
          loggedMs,
          color: s.color,
        };
      }),
    [subjects, focusHistory]
  );

  const totalLoggedMs = useMemo(
    () => subjectDonutData.reduce((acc, s) => acc + s.loggedMs, 0),
    [subjectDonutData]
  );

  const filteredSessions = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const rows = focusHistory.map(item => ({
      id: item.id, date: item.completedAt, subjectId: item.subjectId, topic: item.taskTitle,
      plannedMin: 0, actualMin: item.durationMinutes, focusScore: item.qualityRating * 20, mode: item.mode,
    }));
    return rows.filter((row) => {
      if (subjectFilter !== 'all' && row.subjectId !== subjectFilter) return false;
      if (q && !row.topic.toLowerCase().includes(q) && !row.mode.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [subjectFilter, tableSearch, focusHistory]);

  const heatmapColor = (level: number) => {
    if (level === 0) return 'var(--bg-surface-hover)';
    const opacities = [0.15, 0.35, 0.62, 0.92];
    return `color-mix(in srgb, var(--accent) ${Math.round((opacities[level - 1] ?? 0.9) * 100)}%, transparent)`;
  };

  const liveChart = studyChart(dateRange, sessions.filter(item => subjectFilter === 'all' || item.subjectId === subjectFilter),
    focusHistory.filter(item => subjectFilter === 'all' || item.subjectId === subjectFilter), { creditCompletedBlocks: false, date: chartDate, zone });
  const total = liveChart.reduce((sum, row) => sum + row.actual, 0);
  const planned = liveChart.reduce((sum, row) => sum + row.planned, 0);
  const subjectMatches = (item: { subjectId: string }) =>
    subjectFilter === 'all' || item.subjectId === subjectFilter;
  const logs = focusHistory.filter(subjectMatches);
  const rated = logs.filter(log => log.qualityRating > 0);
  const avgQuality = rated.length
    ? (rated.reduce((sum, log) => sum + log.qualityRating * 20, 0) / rated.length).toFixed(1)
    : '—';
  const byDay = new Map(Array.from(dailyHistory(logs,zone), ([date,rows])=>[date,Array.from(rows.values())]));
  const productivity = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([date, entries]) => {
    const ratings = entries.filter(log => log.qualityRating > 0);
    return ratings.length ? [{
      label: shortDate(new Date(`${date}T12:00:00`)),
      score: ratings.reduce((sum, log) => sum + log.qualityRating * 20, 0) / ratings.length,
    }] : [];
  });
  const durationBuckets = [0, 15, 30, 60, 90].map((min, index, boundaries) => {
    const max = boundaries[index + 1];
    return {
      bucket: max ? `${min}–${max - 1} min` : `${min}+ min`,
      sessions: logs.filter(log => log.durationMinutes >= min && (!max || log.durationMinutes < max)).length,
    };
  });
  const consistency = Array.from({ length: 14 }, (_, week) => Array.from({ length: 7 }, (_, day) =>
    Math.min(4, byDay.get(localDay(dayAt(week * 7 + day - 97)))?.length ?? 0),
  ));
  const peakHours = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(2024, 0, 7 + index);
    return {
      day: date.toLocaleDateString(undefined, { weekday: 'short' }),
      slots: timeSlots.map(hour => Math.min(4, logs.filter(log => {
        if (log.interval) return focusCredits(log,zone).some(part => part.hour !== undefined &&
          new Date(part.day + 'T12:00:00').getDay() === index && part.hour >= hour && part.hour < hour + 3);
        return false;
      }).length)),
    };
  });
  const goalComparison = subjects.filter(subject => subjectFilter === 'all' || subject.id === subjectFilter)
    .map(subject => {
      const rows = studyChart('weekly', sessions.filter(session => session.subjectId === subject.id),
        logs.filter(log => log.subjectId === subject.id), { creditCompletedBlocks: false, date: chartDate, zone });
      return { subject: subject.code, target: rows.reduce((sum, row) => sum + row.planned, 0),
        actual: rows.reduce((sum, row) => sum + row.actual, 0) };
    });
  const taskTrends = Array.from({ length: 5 }, (_, index) => {
    const start = dayAt(index * 7 - 34);
    const end = dayAt(index * 7 - 28);
    const due = tasks.filter(task => subjectMatches(task) &&
      task.dueDate >= localDay(start) && task.dueDate <= localDay(end));
    const completed = due.filter(task => task.status === 'done').length;
    return { week: shortDate(start), completed, pending: due.length - completed };
  });
  const examScores = exams.filter(subjectMatches).flatMap(exam =>
    exam.mockHistory.map(attempt => ({ date: attempt.date, exam: exam.title, score: attempt.score })),
  ).sort((a, b) => a.date.localeCompare(b.date));
  const totalStatsByRange = { total: formatAnalyticsDuration(Math.round(total * 3600000)), delta: '', sub: 'Logged Focus sessions only' };

  return (
    <div className="space-y-4 pb-8">
      {/* Header + Global Analytics Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[19px] font-semibold text-[var(--text-primary)]">
            Analytics & Insights
          </h1>
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Deep telemetry across study adherence, focus quality, retention, and exam performance
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center p-0.5 rounded-lg text-[12px]"
            style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
          >
            {(['daily', 'weekly', 'monthly'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setDateRange(r)}
                className="px-2.5 py-1 rounded-md capitalize font-medium transition-colors"
                style={{
                  backgroundColor: dateRange === r ? 'var(--bg-surface)' : 'transparent',
                  color: dateRange === r ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {r}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter analytics by subject"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="h-8 px-2.5 rounded-lg text-[12px]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="all">All Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
            ))}
          </select>
        </div>
      </div>

      {/* 2. Total Study Hours KPI Strip + Insight Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl p-4" style={surfaceStyle}>
          <div className="text-[12px] text-[var(--text-muted)] capitalize">Total study hours ({dateRange})</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">
              {totalStatsByRange.total}
            </span>
            <span className="inline-flex items-center text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
              <ArrowUpRight className="w-3.5 h-3.5" /> {totalStatsByRange.delta}
            </span>
          </div>
          <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">{totalStatsByRange.sub}</div>
        </div>

        <div className="rounded-xl p-4" style={surfaceStyle}>
          <div className="text-[12px] text-[var(--text-muted)]">Schedule adherence</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">{formatCompletionPercent(total, planned)}</span>
          </div>
          <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">Logged focus time vs planned hours</div>
        </div>

        <div className="rounded-xl p-4" style={surfaceStyle}>
          <div className="text-[12px] text-[var(--text-muted)]">Avg focus quality</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">{avgQuality}</span>
            <span className="text-[12px] text-[var(--text-muted)] font-mono-num">/ 100</span>
          </div>
          <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">Based on rated focus sessions</div>
        </div>

        <div className="rounded-xl p-4" style={{ ...surfaceStyle, borderColor: 'var(--accent-border)' }}>
          <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--accent)' }}>
            <Sparkles className="w-3.5 h-3.5" /> Focus activity
          </div>
          <p className="text-[12.5px] text-[var(--text-primary)] mt-1 leading-snug">
            {logs.length ? `${logs.length} recorded focus sessions` : 'Log a focus session to see your activity.'}
          </p>
        </div>
      </div>

      {/* Row 1: (1) Planned vs Actual Dual-Line + (3) Study Time by Subject Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 rounded-xl p-4" style={surfaceStyle}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Planned vs Actual Study Time
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">Logged focus time vs planned hours ({dateRange})</p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5" style={{ backgroundColor: 'var(--chart-planned)' }} /> Planned
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5" style={{ backgroundColor: 'var(--accent)' }} /> Actual
              </span>
            </div>
          </div>
          {dateRange === 'daily' ? <>
            <div className="flex flex-wrap gap-2 mb-3 text-xs">
              <input type="date" aria-label="Study date" value={day} onChange={e=>setSelected(e.target.value)} />
              <select title={calendar.setZone ? "Calendar time zone" : "Preview time zone for Analytics only"} aria-label="Calendar time zone" className="max-w-full" value={zone} onChange={e=>setZone(e.target.value)}>
                {Array.from(new Set([zone,'UTC',...Intl.supportedValuesOf('timeZone')])).map(z=><option key={z}>{z}</option>)}
              </select>
            </div>
            <DailyTimeline date={day} zone={zone} sessions={sessions.filter(subjectMatches)} logs={logs}/>
          </> : <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={liveChart} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} unit="h" />
                <Tooltip contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Line type="monotone" dataKey="planned" name="Planned (h)" stroke="var(--chart-planned)" strokeWidth={2} strokeDasharray="4 4" dot={{ r: 3 }} isAnimationActive={false} />
                <Line type="monotone" dataKey="actual" name="Actual (h)" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3.5 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>}
        </div>

        <div className="lg:col-span-4 rounded-xl p-4 flex flex-col justify-between" style={surfaceStyle}>
          <div>
            <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
              Study Time by Subject
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] font-mono-num">{formatAnalyticsDuration(totalLoggedMs)} logged across all dates</p>
          </div>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={subjectDonutData}
                  dataKey="hours"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={72}
                  paddingAngle={2}
                  isAnimationActive={false}
                >
                  {subjectDonutData.map((entry) => (
                    <Cell key={entry.id} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(_hours, _code, entry) => {
                    const subject = entry.payload;
                    return [formatAnalyticsDuration(subject?.loggedMs), subject?.fullName || 'Logged'];
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]" aria-label="Study time by subject">
            {subjectDonutData.map((s) => (
              <li key={s.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <span className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 text-[var(--text-secondary)]">
                  <span aria-hidden="true" className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{s.fullName || s.name}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono-num text-[var(--text-primary)]">{formatAnalyticsDuration(s.loggedMs)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Row 2: (4) Productivity Trends Area + (6) Focus Duration Distribution Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl p-4" style={surfaceStyle}>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Productivity Trends
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Composite focus quality index over the past 14 days</p>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={productivity} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <YAxis domain={[60, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Area type="monotone" dataKey="score" name="Focus Score" stroke="var(--accent)" fill="var(--accent-soft)" strokeWidth={2.5} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl p-4" style={surfaceStyle}>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Focus Duration Distribution
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Completed study blocks by session length</p>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart maxBarSize={44} data={durationBuckets} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="bucket" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }} contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Bar dataKey="sessions" name="Sessions" fill="var(--accent)" radius={[5, 5, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 3: (5) Study Consistency Calendar Heatmap + (8) Peak Productivity Hours Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 rounded-xl p-4" style={surfaceStyle}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Study Consistency Heatmap
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">Last 98 days · {consistency.flat().filter(Boolean).length} active days</p>
            </div>
            <div className="flex items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
              <span>Less</span>
              {[0, 1, 2, 3, 4].map((lvl) => (
                <span key={lvl} className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: heatmapColor(lvl) }} />
              ))}
              <span>More</span>
            </div>
          </div>
          <div className="grid grid-cols-14 gap-1.5 pt-1">
            {consistency.map((week, wIdx) => (
              <div key={wIdx} className="flex flex-col gap-1.5">
                {week.map((lvl, dIdx) => (
                  <div
                    key={`${wIdx}-${dIdx}`}
                    title={`Week ${wIdx + 1}, Day ${dIdx + 1}: Level ${lvl}`}
                    className="w-full aspect-square rounded-[4px]"
                    style={{ backgroundColor: heatmapColor(lvl) }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6 rounded-xl p-4" style={surfaceStyle}>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Peak Productivity Hours
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Recorded focus session starts by weekday and time</p>
          <div className="space-y-1.5 overflow-x-auto">
            <div className="grid grid-cols-9 gap-1.5 text-[10.5px] font-mono-num text-[var(--text-muted)]">
              <div />
              {timeSlots.map((s) => (
                <div key={s} className="text-center">{new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(new Date(2000, 0, 1, s))}</div>
              ))}
            </div>
            {peakHours.map((row) => (
              <div key={row.day} className="grid grid-cols-9 gap-1.5 items-center">
                <div className="text-[11px] text-[var(--text-secondary)]">{row.day}</div>
                {row.slots.map((val, idx) => (
                  <div
                    key={idx}
                    title={`${row.day} ${timeSlots[idx]}: Intensity ${val}/4`}
                    className="h-5 rounded-[4px]"
                    style={{ backgroundColor: heatmapColor(val) }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 4: (7) Goal Completion + (9) Task Completion Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl p-4" style={surfaceStyle}>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Weekly Planned vs Logged by Subject
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Calendar plan compared with saved Focus sessions</p>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart maxBarSize={44} data={goalComparison} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="subject" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} unit="h" />
                <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }} contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Bar dataKey="target" name="Planned (h)" fill="var(--chart-planned)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="actual" name="Logged (h)" fill="var(--accent)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl p-4" style={surfaceStyle}>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Task Completion Trends
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Current status of assignments grouped by due week</p>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart maxBarSize={44} data={taskTrends} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="week" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }} contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Bar dataKey="completed" name="Completed" fill="#059669" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="pending" name="Pending" fill="#D97706" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 5: (10) Revision Retention + (11) Exam Score Progression */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl p-4" style={surfaceStyle}>
          <div className="flex items-start justify-between gap-2 mb-3">
            <div>
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                SRS Forgetting-Curve Forecast
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">
                {filteredCards.length > 0 ? (
                  <>
                    <span className="font-mono-num">{srsSummary.overallRetentionToday}%</span> recall today ·{' '}
                    {srsSummary.overallRetentionAtExam === null ? 'No exam forecast' : (
                      <><span className="font-mono-num">{srsSummary.overallRetentionAtExam}%</span> at matched exams</>
                    )} ·{' '}
                    {srsSummary.examCoverage.eligibleCards} of {srsSummary.examCoverage.totalCards} cards covered ·{' '}
                    <span className="font-mono-num">{srsSummary.atRisk7Day}</span> at risk in 7 days
                  </>
                ) : (
                  'Your active recall retention vs standard forgetting curve'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRoute('flashcards')}
              className="text-[11.5px] font-medium hover:underline whitespace-nowrap shrink-0"
              style={{ color: 'var(--accent)' }}
            >
              Open SRS Lab
            </button>
          </div>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {filteredCards.length > 0 ? (
                <AreaChart data={srsCurveData} margin={{ top: 4, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="dayLabel" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} unit="%" />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val) => [`${formatChartValue(val)}%`, 'Projected Recall']}
                  />
                  <Area
                    type="monotone"
                    dataKey="avgRetention"
                    name="Projected Recall (%)"
                    stroke="#0D9488"
                    fill="color-mix(in srgb, #0D9488 18%, transparent)"
                    strokeWidth={2.25}
                    isAnimationActive={false}
                  />
                </AreaChart>
              ) : (
                <p className="text-sm text-[var(--text-muted)]">Add flashcards to see a recall forecast.</p>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl p-4" style={surfaceStyle}>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Exam Score Progression
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Assessment trajectory across core courses</p>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={examScores} margin={{ top: 4, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                <YAxis domain={[70, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Line type="monotone" dataKey="score" name="Mock exam score (%)" stroke="var(--accent)" strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 12. Study Session History Filterable Data Table */}
      <div className="rounded-xl overflow-hidden" style={surfaceStyle}>
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
          <div>
            <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
              Study Session History
            </h2>
            <p className="text-[12px] text-[var(--text-muted)]">
              {filteredSessions.length} recorded sessions
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search topic or mode..."
              aria-label="Search study session history"
              className="h-8 pl-8 pr-3 rounded-lg text-[12px] w-52"
              style={{
                backgroundColor: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-surface-subtle)', borderBottom: '1px solid var(--border-subtle)' }}>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Date</th>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Subject</th>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Topic</th>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Mode</th>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">Planned</th>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">Actual</th>
                <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">Focus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredSessions.map((row) => {
                const sub = subjects.find((s) => s.id === row.subjectId);
                return (
                  <tr key={row.id} className="hover:bg-[var(--bg-surface-hover)] transition-colors">
                    <td className="py-2.5 px-4 font-mono-num text-[var(--text-secondary)] whitespace-nowrap">{row.date}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: sub?.color }} />
                        {sub?.code}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[var(--text-primary)]">{row.topic}</td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)]">{row.mode}</td>
                    <td className="py-2.5 px-4 font-mono-num text-right text-[var(--text-muted)]">{row.plannedMin ? formatAnalyticsDuration(durationDisplayMs(row.plannedMin)) : '—'}</td>
                    <td className="py-2.5 px-4 font-mono-num text-right text-[var(--text-primary)] font-medium">{formatAnalyticsDuration(durationDisplayMs(row.actualMin))}</td>
                    <td className="py-2.5 px-4 font-mono-num text-right font-semibold text-emerald-600 dark:text-emerald-400">
                      {row.focusScore}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
