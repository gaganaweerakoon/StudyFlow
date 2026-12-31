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
import {StudyRecordEditor} from "../focus/StudyRecordEditor";
import {formatFocusElapsedSeconds} from "../../utils/focusTimerLogic";
import { CalendarDays, Pencil, ChevronLeft, ChevronRight, Clock3, Gauge, Target, Timer, BookOpen, ChartNoAxesCombined, ArrowUpRight, History, Activity, ChartSpline, GraduationCap, Globe, SearchX } from 'lucide-react';
import { ChoiceSelect, Modes, Finder, SubjectTag } from '../work/Controls';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import './intelligence.css';

import { useApp } from '../../context/AppContext';

import { studyChart } from '../../utils/workspaceMetrics';
import { formatAnalyticsDuration, formatCompletionPercent } from '../../utils/analyticsDuration';
import { analyzeSrsExamReadiness, buildForgettingCurveSeries } from '../../utils/srsIntelligence';
import { localDay } from '../../domain/dateTime';

const atNoon = (day: string) => new Date(day + 'T12:00:00');
const shift = (day: string, count: number) => {
  const d = atNoon(day);
  d.setDate(d.getDate() + count);
  return localDay(d);
};
const loggedTime = (ms:number) => ms>0 && ms<1000 ? '<1s' : formatFocusElapsedSeconds(Math.floor(ms/1000));
const hours = (h: number) => formatAnalyticsDuration(Math.round(h * 3600000));
const scopes = [['Overview',ChartNoAxesCombined],['Patterns',Activity],['Results',GraduationCap],['History',History]] as const;

function EmptyChart({children}:React.PropsWithChildren) {
  return <div className="ins-empty"><ChartSpline size={24}/>{children}</div>
}


const timeSlots = Array.from({ length: 8 }, (_, index) => index * 3);
const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const AnalyticsView: React.FC = () => {
  const { subjects, sessions, focusHistory: rawHistory, saveStudyRecord, companionWorkspace, tasks, decks, flashcards, exams, quizzes, setStudyResourceToOpen, setRoute } = useApp();
  const [dateRange, setDateRange] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [tableSearch, setTableSearch] = useState('');

  const [editing,setEditing] = useState<typeof rawHistory[number]>();
  const storedRows = useMemo(()=>new Set(companionWorkspace.focusHistory),[companionWorkspace.focusHistory]);
  const focusHistory = useMemo(() => uniqueHistory(rawHistory), [rawHistory]);
  const calendar = useCalendarZone();
  const [previewZone,setPreviewZone] = useState('');
  const zone = calendar.setZone ? calendar.zone : previewZone || calendar.zone;
  const setZone = calendar.setZone ?? setPreviewZone;
  const [selected,setSelected]=useState('');
  const todayIso = localClock(zone)(Date.now()).slice(0,10);
  const filteredDecks = useMemo(
    () => (subjectFilter === 'all' ? decks : decks.filter((d) => d.subjectId === subjectFilter)),
    [decks, subjectFilter],
  );
  const filteredDeckIds = useMemo(() => new Set(filteredDecks.map((d) => d.id)), [filteredDecks]);
  const filteredCards = useMemo(
    () => flashcards.filter((c) => filteredDeckIds.has(c.deckId)),
    [flashcards, filteredDeckIds],
  );
  // Forecast by each linked subject without counting the same mock attempt twice.
  const horizons = useMemo(()=>exams.flatMap(exam=>
    (exam.subjectIds??[exam.subjectId]).map(subjectId=>({...exam,subjectId}))
  ),[exams]);
  const srsSummary = useMemo(
    () => analyzeSrsExamReadiness(filteredDecks, filteredCards, horizons, subjects, todayIso, decks),
    [filteredDecks, filteredCards, horizons, subjects, todayIso, decks],
  );
  const srsCurveData = useMemo(
    () => buildForgettingCurveSeries(filteredCards, horizons, todayIso, 14),
    [filteredCards, horizons, todayIso],
  );

  const day = selected || todayIso;
  const chartDate = atNoon(day);
  const [view,setView] = useState('Overview');
  const [scope,setScope] = useState('period');
  const [limit,setLimit] = useState(12);
  const [picker,setPicker] = useState(false);
  const month = dateRange === 'monthly';
  const daily = dateRange === 'daily';
  const start = month ? day.slice(0,8)+'01' : daily ? day : shift(day,-((chartDate.getDay()+6)%7));
  const end = month ? localDay(new Date(chartDate.getFullYear(),chartDate.getMonth()+1,0)) : shift(start,daily ? 0 : 6);
  const anchor = todayIso >= start && todayIso <= end ? todayIso : end;
  const period = month ? chartDate.toLocaleDateString(undefined,{month:'long',year:'numeric'})
    : daily ? chartDate.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})
    : shortDate(atNoon(start))+(start.slice(0,4) === end.slice(0,4) ? '' : ', '+start.slice(0,4))+' – '+shortDate(atNoon(end))+', '+end.slice(0,4);
  function move(n:number) {
    setSelected(month ? localDay(new Date(chartDate.getFullYear(),chartDate.getMonth()+n,1)) : shift(day,daily?n:n*7));
  }
  const subjectMatches = (item: { subjectId: string }) => subjectFilter === 'all' || item.subjectId === subjectFilter;
  const allLogs = useMemo(()=>focusHistory.filter(subjectMatches),[focusHistory,subjectFilter]);
  const filteredPlans = sessions.filter(subjectMatches);
  const byDay = useMemo(()=>dailyHistory(allLogs,zone),[allLogs,zone]);
  const rows = useMemo(()=>allLogs.flatMap(log=>{
    const full = focusCredits(log,zone);
    const credits = full.filter(part=>scope==='all' && view==='History' || part.day>=start && part.day<=end);
    if (!credits.length) return [];
    const ms=credits.reduce((n,p)=>n+Math.round(p.seconds*1000),0);
    return [{...log, ms, date:credits[0].day, partial:credits.length!==full.length,
      from:credits[0].from}];
  }).sort((a,b)=>b.date.localeCompare(a.date)||(b.startedAtMs??0)-(a.startedAtMs??0)),[allLogs,zone,start,end,scope,view]);
  const logs = rows;
  const rated = logs.filter(log=>log.qualityRating>0);
  const avgQuality = rated.length ? (rated.reduce((n,l)=>n+l.qualityRating*20,0)/rated.length).toFixed(1) : '—';
  const chartOptions = { creditCompletedBlocks:false, date:chartDate, zone, precise:true };
  const liveChart = studyChart(dateRange,filteredPlans,allLogs,chartOptions);
  const planned = liveChart.reduce((n,r)=>n+r.planned,0);
  const totalLoggedMs = logs.reduce((n,r)=>n+r.ms,0);
  const total = totalLoggedMs/3600000;
  const activeSubjects = subjects.filter(s=>subjectFilter==='all'||s.id===subjectFilter);
  const subjectDonutData = activeSubjects.map(s=>({
    id:s.id, name:s.code, fullName:s.name, color:s.color,
    loggedMs:logs.reduce((n,l)=>n+(l.subjectId===s.id?l.ms:0),0)
  }));
  const unassigned = totalLoggedMs-subjectDonutData.reduce((n,s)=>n+s.loggedMs,0);
  if(unassigned>0) subjectDonutData.push({id:'',name:'Other',fullName:'Other',color:'var(--chart-planned)',loggedMs:unassigned});
  const goalComparison = view!=='Patterns'?[]:activeSubjects.map(s=>{
    const series=studyChart(dateRange,filteredPlans.filter(p=>p.subjectId===s.id),[],chartOptions);
    return {subject:s.code,target:series.reduce((n,r)=>n+r.planned,0),
      actual:(subjectDonutData.find(d=>d.id===s.id)?.loggedMs??0)/3600000};
  });
  const q=tableSearch.trim().toLowerCase();
  const filteredSessions = rows.filter(r=>{
    if (!q) return true;
    const subject=subjects.find(s=>s.id===r.subjectId);
    return [r.taskTitle||'Focus session',r.mode,r.date,subject?.name||'Unassigned',subject?.code].join(' ').toLowerCase().includes(q);
  });
  const productivity = Array.from({length:14},(_,i)=>{
    const date = shift(anchor,i-13);
    const ratings = Array.from(byDay.get(date)?.values()??[]).filter(l=>l.qualityRating>0);
    return {label:shortDate(atNoon(date)), score:ratings.length ? ratings.reduce((n,l)=>n+l.qualityRating*20,0)/ratings.length : null};
  });
  const durationBuckets = [0,15,30,60,90].map((min,i,bounds)=>{
    const max=bounds[i+1];
    return {bucket:max ? min+'–'+(max-1) : min+'+',sessions:logs.filter(l=>l.durationMinutes>=min&&(!max||l.durationMinutes<max)).length};
  });
  const consistency = Array.from({length:14},(_,w)=>Array.from({length:7},(_,d)=>{
    const date = shift(anchor,w*7+d-97);
    return {date,count:byDay.get(date)?.size??0};
  }));
  const peakHours = Array.from({length:7},(_,index)=>({
    day:new Date(2024,0,8+index).toLocaleDateString(undefined,{weekday:'short'}),
    slots:timeSlots.map(()=>0),
  }));
  if(view==='Patterns') for(const log of allLogs){
    for (const part of focusCredits(log,zone)){
      if(part.hour==null||part.day<start||part.day>end) continue;
      peakHours[(atNoon(part.day).getDay()+6)%7].slots[Math.floor(part.hour/3)]+=part.seconds;
    }
  }
  const maxPeak=Math.max(...peakHours.flatMap(d=>d.slots));
  const heatmapColor=(level:number)=>level===0?'var(--bg-surface-hover)':
    'color-mix(in srgb, var(--accent) '+[0,22,42,65,95][Math.min(4,level)]+'%, var(--bg-surface))';
  const taskTrends = Array.from({length:5},(_,i)=>{
    const first=shift(anchor,i*7-34);
    const last=shift(first,6);
    const due=tasks.filter(t=>subjectMatches(t)&&t.dueDate>=first&&t.dueDate<=last);
    const completed=due.filter(t=>t.status==='done').length;
    return {week:shortDate(atNoon(first)),completed,pending:due.length-completed};
  });
  const examScores = exams.filter(e=>subjectFilter==='all'||(e.subjectIds??[e.subjectId]).includes(subjectFilter)).flatMap(exam=>
    exam.mockHistory.map(attempt=>({date:attempt.date,exam:exam.title,score:attempt.score}))
  ).sort((a,b)=>a.date.localeCompare(b.date));
  const practice = quizzes.filter(subjectMatches).flatMap(quiz=>
    (quiz.attempts??[]).map(attempt=>({...attempt, title:quiz.title,subjectId:quiz.subjectId}))
  ).sort((a,b)=>b.at.localeCompare(a.at));
  const average = practice.length ? Math.round(practice.reduce((sum,r)=>sum+r.score,0)/practice.length) : null;
  const reviewDecks = srsSummary.decks.filter(d=>d.totalCards>0);
  const tooltipStyle = {backgroundColor:'var(--bg-elevated)',border:'1px solid var(--border-subtle)',borderRadius:10,fontSize:13,color:'var(--text-primary)'};
  const stats=[
    {title:'Study time',value:formatAnalyticsDuration(totalLoggedMs),caption:hours(planned)+' planned',Icon:Clock3},
    {title:'Logged vs planned',value:formatCompletionPercent(total,planned),caption:!planned?'No time planned':hours(Math.abs(planned-total))+(total>planned?' over plan':' remaining'),Icon:Target},
    {title:'Focus quality',value:avgQuality,caption:rated.length?'Out of 100 · '+rated.length+' rated':'No ratings yet',Icon:Gauge},
    {title:'Sessions',value:logs.length,caption:logs.length?formatAnalyticsDuration(Math.round(totalLoggedMs/logs.length))+' average':'No sessions yet',Icon:Timer}
  ];
  const allDates = view==='History'&&scope==='all';
  return (
    <div className="work insights">
      <header className="work-header">
        <div><h1>Analytics</h1><p>{subjectFilter==='all'?'All subjects':subjects.find(s=>s.id===subjectFilter)?.name} · {view==='Results'?'Recall and exam scores':allDates?'All dates':view==='History'?'Session history':view==='Patterns'?'Study patterns':'Study overview'}</p></div>
        <div className="work-actions">
          {view!=='Results'&&!allDates&&<Modes label="Reporting period" choices={[['daily','Daily'],['weekly','Weekly'],['monthly','Monthly']]} value={dateRange} onChange={v=>setDateRange(v as typeof dateRange)}/>}
          <ChoiceSelect icon={BookOpen} label="Filter analytics by subject" value={subjectFilter} onChange={setSubjectFilter}>
            <option value="all">All Subjects</option>
            {subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </ChoiceSelect>
        </div>
      </header>
      <div className="work-scope"><div role="group" aria-label="Analytics views">
        {scopes.map(([name,Icon])=><Button key={name} variant="ghost" aria-pressed={view===name} onClick={()=>setView(name)}><Icon/>{name}</Button>)}
      </div></div>
      {view!=='Results'&&<div className="ins-tools">
        {!allDates&&<div className="ins-nav">
          <Button variant="ghost" size="icon-sm" aria-label="Previous period" onClick={()=>move(-1)}><ChevronLeft/></Button>
          <Popover open={picker} onOpenChange={setPicker}>
            <PopoverTrigger asChild><Button variant="ghost" size="sm" aria-label="Choose date"><CalendarDays/>{period}</Button></PopoverTrigger>
            <PopoverContent className="work ins-picker" align="start" collisionPadding={12}>
              <label>Study date<input type="date" aria-label="Study date" value={day} min="0001-01-01" max="9999-12-31" onChange={e=>{if(e.target.value&&e.target.validity.valid)setSelected(e.target.value)}}/></label>
              <label>{calendar.setZone?'Calendar time zone':'Analytics time zone'}
              <ChoiceSelect icon={Globe} label="Calendar time zone" value={zone} onChange={setZone}>
                {Array.from(new Set([zone,'UTC',...Intl.supportedValuesOf('timeZone')])).map(z=><option key={z}>{z}</option>)}
              </ChoiceSelect></label>
              <Button onClick={()=>setPicker(false)}>Done</Button>
            </PopoverContent>
          </Popover>
          <Button variant="ghost" size="icon-sm" aria-label="Next period" onClick={()=>move(1)}><ChevronRight/></Button>
        </div>}
        {!allDates&&<Button variant="outline" size="sm" onClick={()=>setSelected('')} disabled={day===todayIso}>Today</Button>}
        {view==='History'?<Modes label="Session dates" value={scope} choices={[['period','Selected period'],['all','All dates']]} onChange={setScope}/>:<span>{zone.replaceAll('_',' ')}</span>}
      </div>}
      {view==='Overview'&&<>
        <div className="ins-stats">{stats.map(({title,value,caption,Icon})=><Card key={title}>
          <div><Icon size={16}/>{title}</div>
          <strong>{value}</strong><p>{caption}</p>
        </Card>)}</div>
      {/* Row 1: (1) Planned vs Actual Dual-Line + (3) Time by subject Donut */}
      <div className="ins-pair ins-wide">
        <Card>
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
            <div>
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Planned vs actual
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">{hours(planned)} planned · {hours(total)} logged</p>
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
           {daily ? <DailyTimeline date={day} zone={zone} sessions={filteredPlans} logs={allLogs}/> : <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={liveChart} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} unit="h" />
                <Tooltip contentStyle={tooltipStyle} formatter={v=>hours(Number(v))} />
                <Line type="monotone" dataKey="planned" name="Planned" stroke="var(--chart-planned)" strokeWidth={2} strokeDasharray="4 4" dot={{ r: 3 }} isAnimationActive={false} />
                <Line type="monotone" dataKey="actual" name="Actual" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3.5 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>}
        </Card>

        <Card>
          <div>
            <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
              Time by subject
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] font-mono-num">{formatAnalyticsDuration(totalLoggedMs)} logged</p>
          </div>
          {total?<div className="ins-ring"><strong>{hours(total)}</strong>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={subjectDonutData}
                  dataKey="loggedMs"
                  nameKey="name"
                  innerRadius={53}
                  outerRadius={72}
                  paddingAngle={subjectDonutData.filter(d=>d.loggedMs>0).length>1?2:0} stroke="none"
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
          </div>:<EmptyChart>No study time logged yet.</EmptyChart>}
          <ul className="ins-key" aria-label="Study time by subject">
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
        </Card>
      </div>

      {/* Row 2: (4) Focus quality trend Area + (6) Session length Bar */}
      <div className="ins-pair ins-mid">
        <Card>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Focus quality trend
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Daily average · 14 days through {shortDate(atNoon(anchor))}</p>
          <div className="h-52 w-full">
            {productivity.some(d=>d.score!==null) ? <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={productivity} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Area type="monotone" dot={{r:3}} dataKey="score" name="Focus quality" stroke="var(--accent)" fill="var(--accent-soft)" strokeWidth={2.5} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>:<EmptyChart>Rate a focus session to see your trend.</EmptyChart>}
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Session length
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Sessions grouped by duration in minutes</p>
          <div className="h-52 w-full">
            {logs.length ? <ResponsiveContainer width="100%" height="100%">
              <BarChart maxBarSize={44} data={durationBuckets} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="bucket" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }} contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Bar dataKey="sessions" name="Sessions" fill="var(--accent)" radius={[5, 5, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>:<EmptyChart>No sessions in this period.</EmptyChart>}
          </div>
        </Card>
      </div>

      </>}
      {view==='Patterns'&&<>
      <div className="ins-pair">
        <Card>
          <h2>Study consistency</h2>
          <p>{consistency.flat().filter(d=>d.count).length} active days · 98 days through {shortDate(atNoon(anchor))}</p>
          <div className="ins-calendar">
            {consistency.map(week=><div key={week[0].date}>{week.map(({date,count})=>
              <div key={date} title={date+' · '+count+' sessions'} style={{background:heatmapColor(count)}}/>)}</div>)}
          </div>
          <div className="ins-scale">{shortDate(atNoon(consistency[0][0].date))}<span/>Less{[0,1,2,3,4].map(n=><i key={n} style={{background:heatmapColor(n)}}/>)}More</div>
        </Card>
        <Card>
          <h2>Peak focus hours</h2>
          <p>Time studied in three-hour blocks · {period}</p>
          {maxPeak>0?<div className="ins-peak">
            <div><span/>{timeSlots.map(h=><span key={h}>{String(h).padStart(2,'0')}h</span>)}</div>
            {peakHours.map(r=><div key={r.day}><span>{r.day}</span>{r.slots.map((s,i)=>
              <div key={i} title={r.day+' '+timeSlots[i]+':00 · '+formatAnalyticsDuration(Math.round(s*1000))} style={{background:heatmapColor(Math.ceil(4*s/maxPeak))}}/>)}</div>)}
          </div>:<EmptyChart>Session start times are unavailable for this period.</EmptyChart>}
        </Card>
      </div>
      {/* Row 4: (7) Goal Completion + (9) Task completion */}
      <div className="ins-pair">
        <Card>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Study plan by subject
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">{period}</p>
          <div className="ins-legend"><span><i style={{background:'var(--chart-planned)'}}/>Planned</span><span><i style={{background:'var(--accent)'}}/>Logged</span></div>
          <div className="h-48 w-full">
            {planned||total ? <ResponsiveContainer width="100%" height="100%">
              <BarChart maxBarSize={44} data={goalComparison} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="subject" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} unit="h" />
                <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }} contentStyle={tooltipStyle} formatter={v=>hours(Number(v))} />
                <Bar dataKey="target" name="Planned" fill="var(--chart-planned)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="actual" name="Logged" fill="var(--accent)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>:<EmptyChart>No study time planned or logged.</EmptyChart>}
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Task completion
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">Due in the five weeks through {shortDate(atNoon(anchor))}</p>
          <div className="ins-legend"><span><i style={{background:'#059669'}}/>Completed</span><span><i style={{background:'#D97706'}}/>Pending</span></div>
          <div className="h-48 w-full">
            {taskTrends.some(t=>t.completed+t.pending) ? <ResponsiveContainer width="100%" height="100%">
              <BarChart maxBarSize={44} data={taskTrends} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="week" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }} contentStyle={tooltipStyle} formatter={formatChartValue} />
                <Bar dataKey="completed" name="Completed" fill="#059669" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="pending" name="Pending" fill="#D97706" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>:<EmptyChart>No tasks due in these five weeks.</EmptyChart>}
          </div>
        </Card>
      </div>

      </>}
      {view==='Results'&&<>
      {/* Row 5: (10) Revision Retention + (11) Mock exam scores */}
      <div className="ins-pair">
        <Card>
          <div className="flex items-start justify-between gap-2 mb-3 flex-wrap">
            <div className="grow basis-56">
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Recall forecast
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
                  'Estimated recall over the next 14 days'
                )}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={()=>setRoute('flashcards')}>Flashcards <ArrowUpRight/></Button>
          </div>
          <div className="h-48 w-full">
            {filteredCards.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={srsCurveData} margin={{ top: 4, right: 10, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="dayLabel" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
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
                </AreaChart></ResponsiveContainer>
              ) : <EmptyChart>Add flashcards to see a recall forecast.</EmptyChart>}
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
            Mock exam scores
          </h2>
          <p className="text-[12px] text-[var(--text-muted)] mb-3">All recorded attempts · oldest to newest</p>
          <div className="h-48 w-full">
            {examScores.length ? <ResponsiveContainer width="100%" height="100%">
              <LineChart data={examScores} margin={{ top: 4, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 12 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip contentStyle={tooltipStyle} formatter={(v,_,entry)=>[String(v)+"%",entry.payload.exam]} />
                <Line type="monotone" dataKey="score" name="Mock exam score (%)" stroke="var(--accent)" strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>:<EmptyChart>Log a mock exam score to track your results.<Button variant="outline" onClick={()=>setRoute('exams')}>Open exams <ArrowUpRight/></Button></EmptyChart>}
          </div>
        </Card>
      </div>

      <div className="ins-pair">
        <Card>
          <h2>Decks to review</h2>
          <p>Lowest predicted recall in seven days first</p>
          {reviewDecks.length ? reviewDecks.map(deck=><div className="ins-result" key={deck.deckId}>
            <div><b>{deck.deckTitle}</b>
              <p>{deck.subjectCode} · {deck.dueTodayCount} due · {deck.avg7Day}% predicted recall</p>
            </div>
            <Button size="sm" variant="outline" aria-label={'Review '+deck.deckTitle} onClick={()=>{
              setStudyResourceToOpen({route:'flashcards',id:deck.deckId});
              setRoute('flashcards');
            }}>Review</Button>
          </div>) : <EmptyChart>No decks with cards for this selection.</EmptyChart>}
        </Card>
        <Card>
          <div className="work-header"><h2>Practice results</h2>
            <Button variant="outline" size="sm" onClick={()=>setRoute('practice')}>Practice tests <ArrowUpRight/></Button>
          </div>
          {average!==null?<><p>{average}% average across {practice.length} {practice.length===1?'attempt':'attempts'}{practice.length>5?' · Latest five':''}</p>
            {practice.slice(0,5).map((r,index)=><div key={r.id??index} className="ins-result">
              <div><b>{r.title}</b><p>{subjects.find(s=>s.id===r.subjectId)?.name??'Unassigned'} · {r.at.slice(0,10)}</p></div>
              <strong>{r.score}%</strong>
            </div>)}</>:<EmptyChart>Complete a practice test to see your scores here.</EmptyChart>}
        </Card>
      </div>
      </>}
      {view==='History'&&<Card className="ins-history">
        <div className="work-header"><div>
          <h2>Study sessions</h2><p>{filteredSessions.length} {filteredSessions.length===1?'session':'sessions'} · {loggedTime(filteredSessions.reduce((n,r)=>n+r.ms,0))} logged</p>
        </div><Finder label="Search study session history" placeholder="Search topic, subject or mode" value={tableSearch} onChange={v=>{setTableSearch(v);setLimit(12)}}/></div>
        {filteredSessions.length?<><div className="overflow-x-auto"><table>
          <thead><tr>{['Date','Subject','Topic','Mode','Planned','Logged','Focus'].map(x=><th key={x}>{x}</th>)}{saveStudyRecord && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{filteredSessions.slice(0,limit).map(row=>{
            const plan = sessions.find(s=>s.id===row.calendarSessionId);
            const original = rawHistory.find(item=>item.id===row.id);
            return <tr key={row.id}>
              <td>{shortDate(atNoon(row.date))} {row.date.slice(0,4)}
                {row.from!=null && <small title={zone}>{new Date(Math.round(row.from*3600000)).toISOString().slice(11,16)}</small>}</td>
              <td><SubjectTag subject={subjects.find(s=>s.id===row.subjectId)}/></td>
              <td>{row.taskTitle||'Focus session'}</td>
              <td>{row.mode}</td>
              <td data-label="Planned">{plan?hours(plan.durationHours):'—'}</td>
              <td data-label="Logged">{loggedTime(row.ms)}
                {row.partial && <small>of {loggedTime(Math.round(row.durationMinutes*60000))}</small>}</td>
              <td data-label="Focus">{row.qualityRating>0?row.qualityRating*20+'%':'—'}</td>
              {saveStudyRecord && <td className="ins-action">{original && storedRows.has(original) &&
                <Button size="sm" variant="ghost" aria-label={'Edit session '+(row.taskTitle||'Focus session')+' on '+row.date}
                  onClick={()=>setEditing(original)}><Pencil/>Edit</Button>}</td>}
            </tr>
          })}</tbody>
        </table></div>
        {filteredSessions.length>limit&&<Button className="self-center" variant="outline" onClick={()=>setLimit(v=>v+12)}>Show more sessions</Button>}</>:
        <div className="ins-empty"><SearchX/>{q?'No sessions match this search.':'No sessions recorded for this selection.'}
          <Button variant="outline" onClick={()=>q?setTableSearch(''):!allDates?setScope('all'):setRoute('focus')}>{q?'Clear search':!allDates?'Show all dates':'Open Focus Timer'}</Button>
        </div>}
      </Card>}
      {editing && <StudyRecordEditor original={editing} close={()=>setEditing(undefined)}/>}
    </div>
  );
};
