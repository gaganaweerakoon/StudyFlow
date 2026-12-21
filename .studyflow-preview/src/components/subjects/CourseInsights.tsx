import { Fragment, useState } from 'react';
import { BookOpen, ChartNoAxesCombined, Play, Code2, ListChecks } from 'lucide-react';
import { CartesianGrid, LineChart, Line, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '../ui/button';
import { Separator } from '../ui/separator';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { ChartContainer } from '../ui/chart';
import { Progress } from '../ui/progress';
import { Modes, tone } from '../work/Controls';
import { SUBJECT_ICONS } from './subjectHelpers';
import { studySeries, type TimeRange } from './studySeries';
import type { StudySession, Subject, FocusHistoryItem } from '../../types/studyflow';
import { formatHoursMinutesCompact } from '../../utils/focusTimerLogic';
import { calculateSubjectProgress } from '../../utils/studyLogic';
import { formatChapterTitle, groupedChapters, isChapterArchived } from '../../utils/syllabusHierarchy';

interface Props {
  subjects: Subject[];
  sessions: StudySession[];
  history: FocusHistoryItem[];
  open: (subjectId: string, chapterId?: string) => void;
}

const duration = (hours: number) => hours > 0 ? formatHoursMinutesCompact(Math.round(hours * 3600)) : '0m';

function StudyTime({ subjects, sessions, history }: Omit<Props, 'open'>) {
  const [range, setRange] = useState<TimeRange>('all');
  const ids = new Set(subjects.map(s => s.id));
  const rows = studySeries(range, sessions.filter(s => ids.has(s.subjectId)),
    history.filter(h => h.subjectId && ids.has(h.subjectId)));
  const sum = (key: 'actual' | 'planned') => rows.reduce((n, row) => n + row[key], 0);
  const planned = sum('planned');
  const actual = sum('actual');
  return (
    <Card>
      <header>
        <h2><ChartNoAxesCombined />Study time</h2>
        <Modes label="Study time range" value={range} onChange={v => setRange(v as TimeRange)}
          choices={[['all', 'All time'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]} />
      </header>
      <div className="course-total" aria-live="polite">
        <strong>{duration(actual)}</strong>
        {planned ? 'of ' + duration(planned) + ' planned' : 'No time planned'}
      </div>
      <div className="course-key">
        <i className="chart-key actual" />Studied
        <i className="chart-key planned" />Planned
        <span>{range === 'all' ? 'Through today' : range === 'weekly' ? 'This week' : 'This month'}</span>
      </div>
      {!actual && !planned ? <p className="course-empty">No study blocks or focus sessions in this period.</p> :
        <ChartContainer className="study-plot aspect-auto w-full"
          config={{planned: {label: 'Planned', color: 'var(--chart-planned)'}, actual: {label: 'Studied', color: 'var(--accent)'}}}>
          <LineChart accessibilityLayer data={rows} margin={{ top: 10, right: 18, left: -10, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 3" />
            <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={10} tickMargin={7} />
            <YAxis unit="h" axisLine={false} tickLine={false} />
            <Tooltip cursor={{stroke:'var(--text-muted)', strokeDasharray:'3 4'}} content={({active, label, payload}) => {
              const row = payload?.[0]?.payload;
              return active && row ? <div className="study-tooltip" role="status">
                <strong>{label}</strong>
                <div><i className="chart-key planned" />Planned <b>{duration(row.planned)}</b></div>
                <div><i className="chart-key actual" />Studied <b>{duration(row.actual)}</b></div>
              </div> : null;
            }} />
            <Line type="monotone" dataKey="planned" stroke="var(--color-planned)" strokeWidth={2}
              strokeDasharray="5 5" dot={{ r: 3, strokeWidth: 0, fill: 'var(--color-planned)' }} isAnimationActive={false} />
            <Line type="monotone" dataKey="actual" stroke="var(--color-actual)" strokeWidth={2.7}
              dot={{ r: 4.5, fill: 'var(--color-actual)', stroke: 'var(--bg-surface)', strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ChartContainer>}
    </Card>
  );
}

export function CourseInsights({subjects, sessions, history, open}: Props) {
  const [unit, setUnit] = useState('topics');
  const rows = subjects.map(sub => {
    const chapters = groupedChapters(sub).flatMap(g => g.chapters).filter(ch => !isChapterArchived(sub, ch));
    const next = chapters.find(ch => ch.topics.some(t => !t.completed));
    const { completed, total } = unit === 'topics' ? calculateSubjectProgress(chapters) : {
      completed: chapters.filter(ch => ch.topics.length && ch.topics.every(t => t.completed)).length,
      total: chapters.length,
    };
    return { sub, next, completed, total };
  });
  const done = rows.reduce((sum, row) => sum + row.completed, 0);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const pending = rows.filter(row => row.next);
  return (
    <section className="course-insights" aria-label="Study progress">
      <StudyTime subjects={subjects} sessions={sessions} history={history} />
      <Card>
        <header>
          <h2 title="Completed topics or chapters across the full syllabus"><ListChecks />Syllabus completion</h2>
          <Modes label="Measure syllabus progress" value={unit} onChange={setUnit}
            choices={[['topics', 'Topics'], ['chapters', 'Chapters']]} />
        </header>
        <div className="course-total" aria-live="polite">
          <strong>{done}</strong> of {total} {unit} completed
          {total > 0 && <Badge>{Math.round(100 * done / total)}%</Badge>}
        </div>
        <div className="course-coverage">
          {rows.map(({sub, completed, total}) => {
            const Icon = SUBJECT_ICONS[sub.icon] ?? Code2;
            const percent = total ? Math.round(completed * 100 / total) : 0;
            return (
              <button key={sub.id} style={tone(sub.color)} onClick={() => open(sub.id)}
                aria-label={`Open ${sub.name} syllabus, ${completed} of ${total} ${unit} completed`}>
                <span className="syllabus-icon"><Icon className="size-5" /></span>
                <span className="course-track">
                  <span><b>{sub.name}</b><span>{completed} / {total}</span><strong>{total ? percent + '%' : '—'}</strong></span>
                  <Progress value={percent} aria-label={sub.name + ' ' + unit + ' completed'} />
                </span>
              </button>
            );
          })}
        </div>
      </Card>
      <Card className="course-next">
        <header><h2><BookOpen />Continue studying</h2></header>
        {pending.length === 0 && <p>{rows.some(row => row.total) ? 'No unfinished topics.' : 'Add topics to see where to start.'}</p>}
        {pending.map(({sub, next}, index) => {
          if (!next) return null;
          const remaining = next.topics.filter(t => !t.completed).length;
          const percent = Math.round(100 * (1 - remaining / next.topics.length));
          const Icon = SUBJECT_ICONS[sub.icon] ?? Code2;
          const title = formatChapterTitle(sub, next);
          return (
            <Fragment key={sub.id}>
              {index > 0 && <Separator />}
              <div className="resume-row" style={tone(sub.color)}>
                <Badge className="resume-subject"><Icon />{sub.name}</Badge>
                <strong className="resume-title" lang={/[\u0D80-\u0DFF]/.test(title) ? 'si' : undefined}>{title}</strong>
                <div className="resume-meter">
                  <Progress value={percent} aria-label={`${sub.name} chapter progress`} />
                  <b>{percent}%</b>
                  <small>{remaining} {remaining === 1 ? 'topic' : 'topics'} left</small>
                </div>
                <Button variant="ghost" size="sm" aria-label={`Resume ${sub.name}, ${title}`} onClick={() => open(sub.id, next.id)}>
                  <Play />Resume
                </Button>
              </div>
            </Fragment>
          );
        })}
      </Card>
    </section>
  );
}
