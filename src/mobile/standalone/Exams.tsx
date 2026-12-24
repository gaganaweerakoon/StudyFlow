import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Award,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  Clock3,
  GraduationCap,
  ListChecks,
  MapPin,
  Pencil,
  Search,
  Target,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { SubjectArt } from './SubjectArt';
import { TaskItem } from './TaskItem';
import { dateAt, id, isPlannerBlock, pretty, put, today, type Data } from './model';
import { Editor, SubjectSelect, usePhone } from './shared';

type Exam = Data['exams'][number];
type Subject = Data['subjects'][number];

function target(exam: Exam) {
  return typeof exam.sync?.targetGrade === 'string' ? exam.sync.targetGrade : '';
}

function countdown(date: string, day: string) {
  // ISO dates are calendar days, independent of local daylight saving transitions.
  const days = (Date.parse(date) - Date.parse(day)) / 86400000;
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days + ' days left';
}

function NextExam({ exam, subject, day }: { exam: Exam; subject?: Subject; day: string }) {
  const { go, selectDate } = usePhone();
  return (
    <Card
      className="exam-next"
      style={{ '--accent-line': subject?.color || 'var(--primary)' } as CSSProperties}
    >
      <div className="sub-cover">
        <SubjectArt title={subject?.title ?? exam.title} illustration={subject?.illustration} />
        <div className="exam-label">
          <GraduationCap size={17} />
          Next exam
        </div>
        <h2>{exam.title}</h2>
        <div className="exam-caption">{subject?.title || 'General'}</div>
      </div>
      <div className="exam-info">
        <div className="exam-when">
          <time dateTime={exam.date}>
            <CalendarDays />
            {pretty(exam.date)}, {exam.date.slice(0, 4)}
          </time>
          <strong>{countdown(exam.date, day)}</strong>
        </div>
        {(exam.time || exam.room || target(exam) || exam.grade) && (
          <div className="exam-facts">
            {exam.time && (
              <span>
                <Clock3 />
                {exam.time}
              </span>
            )}
            {exam.room && (
              <span>
                <MapPin />
                {exam.room}
              </span>
            )}
            {target(exam) && (
              <span>
                <Target />
                Target {target(exam)}
              </span>
            )}
            {exam.grade && (
              <span>
                <Award />
                Result {exam.grade}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="exam-actions">
        <Button
          variant="ghost"
          onClick={() => {
            selectDate(exam.date);
            go('Plan');
          }}
        >
          <CalendarRange />
          View in planner
        </Button>
        <Button variant="ghost" onClick={() => go('Exam', exam.id)}>
          <Pencil />
          Edit exam
        </Button>
      </div>
    </Card>
  );
}

function Group({
  title,
  icon: Icon,
  count,
  children,
  open = true,
}: {
  title: string;
  icon: LucideIcon;
  count: number;
  children: ReactNode;
  open?: boolean;
}) {
  const [expanded, toggle] = useState(open);
  const region = useId();
  return (
    <Card className="task-group">
      <h2>
        <Button
          variant="ghost"
          className="task-toggle"
          aria-expanded={expanded}
          aria-controls={region}
          onClick={() => toggle(!expanded)}
        >
          <Icon />
          {title}
          <span className="task-count">{count}</span>
          <ChevronDown className="task-chevron" />
        </Button>
      </h2>
      <div id={region} role="region" aria-label={title} hidden={!expanded} className="sf-scroll">
        {expanded && children}
      </div>
    </Card>
  );
}

function ExamRow({ exam, subject, past }: { exam: Exam; subject?: Subject; past: boolean }) {
  const { go } = usePhone();
  return (
    <button className="exam-row" onClick={() => go('Exam', exam.id)}>
      <time dateTime={exam.date}>
        {dateAt(exam.date).toLocaleDateString(undefined, { month: 'short' })}
        <b>{Number(exam.date.slice(-2))}</b>
      </time>
      <span>
        <b>{exam.title}</b>
        <small>
          {[subject?.title, exam.date.slice(0, 4), exam.time, exam.room]
            .filter(Boolean)
            .join(' · ')}
        </small>
        {(past || exam.grade) && (
          <small className="exam-result">
            {exam.grade ? 'Result · ' + exam.grade : 'Add result'}
          </small>
        )}
      </span>
      <ChevronRight size={17} />
    </button>
  );
}

export function Exams() {
  const { data, go } = usePhone();
  const [query, search] = useState('');
  const day = today();
  const term = query.trim().toLowerCase();
  const subjects = new Map(data.subjects.map((s) => [s.id, s]));
  const rows = data.exams
    .filter((e) =>
      [e.title, subjects.get(e.subject)?.title, e.room].some((v) =>
        v?.toLowerCase().includes(term),
      ),
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || (a.time || '24:00').localeCompare(b.time || '24:00'),
    );
  const upcoming = rows.filter((e) => e.date >= day);
  const past = rows.filter((e) => e.date < day).reverse();
  const next = term ? undefined : upcoming[0];
  const later = next ? upcoming.slice(1) : upcoming;
  const subject = next && subjects.get(next.subject);
  const tasks =
    subject && next
      ? data.tasks
          .filter(
            (t) =>
              !isPlannerBlock(t) &&
              t.subject === subject.id &&
              !t.done &&
              (!t.date || t.date <= next.date),
          )
          .sort(
            (a, b) =>
              (a.date || '9999-12-31').localeCompare(b.date || '9999-12-31') ||
              a.time.localeCompare(b.time),
          )
      : [];
  const renderRow = (exam: Exam) => (
    <ExamRow
      key={exam.id}
      exam={exam}
      subject={subjects.get(exam.subject)}
      past={exam.date < day}
    />
  );
  return (
    <div className="sf task-page exam-page">
      {(data.exams.length > 4 || query) && (
        <div className="task-query">
          <Search size={17} />
          <input
            type="search"
            aria-label="Search exams"
            placeholder="Search exams, subjects or rooms"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => search('')}>
              <X size={16} />
            </button>
          )}
        </div>
      )}
      {next && <NextExam exam={next} day={day} subject={subject} />}
      {!next && !term && (
        <Card className="task-empty">
          <GraduationCap size={32} />
          <h2>{past.length ? 'No upcoming exams' : 'No exams yet'}</h2>
          <p>Add an exam to see it here and in your planner.</p>
          <Button className="sf-solid" onClick={() => go('Exam')}>
            Schedule exam
          </Button>
        </Card>
      )}
      {term && !rows.length && (
        <Card className="task-empty">
          <Search />
          <h2>No matching exams</h2>
          <Button variant="ghost" className="sf-link" onClick={() => search('')}>
            Clear search
          </Button>
        </Card>
      )}
      {!!later.length && (
        <Group title={term ? 'Upcoming' : 'Coming up'} icon={CalendarRange} count={later.length}>
          {later.map(renderRow)}
        </Group>
      )}
      {!!tasks.length && (
        <Group key={next?.id} title="Subject tasks" icon={ListChecks} count={tasks.length}>
          {tasks.map((t) => (
            <TaskItem key={t.id} task={t} mode="list" />
          ))}
        </Group>
      )}
      {!!past.length && (
        <Group
          key={term ? 'search' : 'history'}
          title="Past exams"
          icon={Award}
          count={past.length}
          open={!next || past.length <= 2}
        >
          {past.map(renderRow)}
        </Group>
      )}
    </div>
  );
}

export function ExamEditor() {
  const { data, entry, save } = usePhone();
  const old = data.exams.find((e) => e.id === entry.id);
  const [initial] = useState<Exam>(
    () => old ?? { id: id(), title: '', subject: '', date: today(), time: '', room: '', grade: '' },
  );
  const [exam, set] = useState(initial);
  const patch = (changes: Partial<Exam>) => set((e) => ({ ...e, ...changes }));
  return (
    <Editor
      label="Save exam"
      changed={exam !== initial}
      remove={old ? () => save({ exams: data.exams.filter((e) => e.id !== exam.id) }) : undefined}
      submit={() => save({ exams: put(data.exams, { ...exam, title: exam.title.trim() }) })}
    >
      <Card className="edit-panel">
        <label>
          Exam name
          <input
            required
            pattern=".*\S.*"
            placeholder="e.g. Midterm"
            value={exam.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <SubjectSelect value={exam.subject} onChange={(subject) => patch({ subject })} />
      </Card>
      <Card className="edit-panel">
        <h2>
          <CalendarDays />
          Schedule
        </h2>
        <div className="edit-grid">
          <label>
            Exam date
            <input
              required
              type="date"
              value={exam.date}
              onChange={(e) => patch({ date: e.target.value })}
            />
          </label>
          <label>
            Exam time
            <input
              type="time"
              value={exam.time}
              onChange={(e) => patch({ time: e.target.value })}
            />
          </label>
        </div>
        <label>
          Location
          <input
            placeholder="Room or venue"
            value={exam.room}
            onChange={(e) => patch({ room: e.target.value })}
          />
        </label>
      </Card>
      <Card className="edit-panel">
        <h2>
          <Award />
          Exam result
          {target(exam) && (
            <small className="exam-target" title="Target grade from desktop">
              <Target />
              Target {target(exam)}
            </small>
          )}
        </h2>
        <label>
          Grade or score
          <input
            placeholder="Pending"
            value={exam.grade}
            onChange={(e) => patch({ grade: e.target.value })}
          />
        </label>
      </Card>
    </Editor>
  );
}
