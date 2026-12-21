import { ChartContainer } from '../components/ui/chart';
import { BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip } from 'recharts';
import { useCalendarZone } from '../study/calendarZone';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { formatHoursMinutesCompact } from '../utils/focusTimerLogic';
import { scopeReferences, resolveCommandScope, visibleSubjects, type CommandPart } from './commands';
import { useAssistant } from './AssistantContext';
import { progressSnapshot, progressReviewAreas, type ProgressReviewArea } from './progressSummary';
import { requestClock } from './workspaceContext';

const hours = (value: number) => value > 0 ? formatHoursMinutesCompact(Math.round(value * 60) * 60) : '0m';

function Completion({ label, value, total, text }: { label: string; value: number; total: number; text?: string }) {
  return <div className="pip-progress-track">
    <div><span>{label}</span><span>{text ?? `${value} of ${total}`}</span></div>
    {total > 0 && <progress aria-label={label} aria-valuetext={text ?? `${value} of ${total}`}
      max={total} value={Math.min(value, total)} />}
  </div>;
}

export function ProgressCard({ initial }: { initial: CommandPart }) {
  const app = useApp();
  const assistant = useAssistant();
  const subjects = visibleSubjects(app.subjects);
  const saved = resolveCommandScope(initial, app.subjects);
  const [choice, setChoice] = useState<string>();
  const selectedId = choice ?? saved.subject?.id ?? '';
  const subject = subjects.find(item => item.id === selectedId);
  const scope = choice === undefined && saved.scope ? saved.scope : { subjectId: subject?.id ?? '' };
  const today = requestClock(assistant.settings.timezone).date;
  const {zone} = useCalendarZone();
  const {summary,week} = useMemo(() => progressSnapshot(app, scope, today,zone),
    [app.subjects, app.tasks, app.sessions, app.focusHistory, scope.subjectId, scope.unitId, scope.chapterId, today,zone]);
  const [area, setArea] = useState<ProgressReviewArea>('Overview');
  const [review, setReview] = useState<{ key: string; text?: string; error?: string }>();
  const [request, setRequest] = useState<AbortController>();
  useEffect(() => () => request?.abort(), [request]);
  const title = (choice === undefined ? saved.chapterPath : undefined) ?? subject?.name ?? 'All subjects';
  const key = JSON.stringify([scopeReferences(scope), area, today, summary]);
  const pending = request !== undefined;

  async function reviewProgress() {
    const control = new AbortController();
    setRequest(control);
    setReview(undefined);
    try {
      const text = await assistant.reviewProgress(summary, area, title, subject?.name, initial.instructions, control);
      if (!control.signal.aborted) setReview({ key, text });
    } catch (error) {
      if (!control.signal.aborted) setReview({ key, error: error instanceof Error ? error.message : 'Could not generate a review.' });
    } finally {
      setRequest(current => current === control ? undefined : current);
    }
  }

  const comparison = useMemo(() => {
    if (scope.subjectId) return [];
    const counts = new Map<string, {done:number;total:number}>();
    for (const task of app.tasks) {
      const row = counts.get(task.subjectId) ?? {done:0,total:0};
      row.total++;
      if (task.status === 'done') row.done++;
      counts.set(task.subjectId,row);
    }
    return visibleSubjects(app.subjects).map(s => ({id:s.id,name:s.name,...counts.get(s.id)}));
  },[scope.subjectId,app.tasks,app.subjects]);
  if (saved.error && choice === undefined || selectedId && !subject)
    return <p role="status">This subject or chapter is no longer available. Choose a new scope.</p>;
  return <section className="pip-progress" aria-label="Study progress">
    <header>
      <div><strong>Study progress</strong>{saved.chapterPath && choice === undefined && <p>{saved.chapterPath}</p>}</div>
      <select aria-label="Progress subject" value={subject?.id ?? ''} onChange={event => {
        request?.abort();
        setRequest(undefined);
        setChoice(event.target.value);
      }}>
        <option value="">All subjects</option>
        {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </header>
    <dl className="pip-progress-hours">
      <div><dt>Total logged</dt><dd>{hours(summary.totalHours)}</dd></div>
      <div><dt>Scheduled this week</dt><dd>{hours(summary.scheduledHours)}</dd></div>
      <div><dt>Logged this week</dt><dd>{hours(summary.recordedHours)}</dd></div>
    </dl>
    {(summary.recordedHours>0||summary.scheduledHours>0)&&<section className="pip-week" aria-label="Weekly study time">
      <div className="pip-week-key"><span>Planned</span><span>Logged</span></div>
      <ChartContainer className="pip-study-plot" config={{planned:{label:'Planned'},actual:{label:'Logged'}}}>
        <BarChart data={week} maxBarSize={24} margin={{top:5,right:6,bottom:0,left:-20}}>
          <CartesianGrid vertical={false} stroke="var(--border-subtle)" strokeDasharray="3 4"/>
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={3}/>
          <YAxis unit="h" tickLine={false} axisLine={false}/>
          <Tooltip formatter={v=>hours(Number(v))} cursor={{fill:'var(--bg-surface-hover)'}}
            contentStyle={{background:'var(--bg-elevated)',border:'1px solid var(--border-subtle)',borderRadius:9}}/>
          <Bar dataKey="planned" name="Planned" fill="var(--chart-planned)" radius={[4,4,0,0]} isAnimationActive={false}/>
          <Bar dataKey="actual" name="Logged" fill="var(--accent)" radius={[4,4,0,0]} isAnimationActive={false}/>
        </BarChart>
      </ChartContainer>
    </section>}
    <Completion label="Study time this week"  value={summary.recordedHours} total={summary.scheduledHours}
      text={summary.scheduledHours ? `${hours(summary.recordedHours)} of ${hours(summary.scheduledHours)}` : 'No study time scheduled'} />
    <Completion label="Syllabus topics" value={summary.completedTopics} total={summary.totalTopics} />
    <Completion label={scope.unitId ? 'Tasks in this subject' : 'Tasks'} value={summary.completedTasks} total={summary.totalTasks} />
    {summary.overdue > 0 && <p className="pip-progress-overdue">{summary.overdue} overdue {summary.overdue === 1 ? 'task' : 'tasks'}</p>}
    {comparison.length > 1 && <details open>
      <summary>Task completion by subject</summary>
      {comparison.map(row => <Completion key={row.id} label={row.name}
        value={row.done ?? 0} total={row.total ?? 0} text={row.total ? undefined : 'No tasks'} />)}
      <small>Task completion tracks work done. Use independent practice to check understanding.</small>
    </details>}
    <footer>
      <label>AI review
        <select aria-label="AI review focus" value={area} disabled={pending}
          onChange={event => setArea(event.target.value as ProgressReviewArea)}>
          {progressReviewAreas.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => void reviewProgress()} disabled={pending || assistant.busy ||
        !assistant.online || !assistant.configured.includes('gemini')}>
        {pending ? 'Reviewing…' : 'Generate review'}
      </button>
    </footer>
    {review?.key === key && (review.error
      ? <p role="alert">{review.error}</p>
      : <p className="pip-progress-review" role="status">{review.text}</p>)}
  </section>;
}
