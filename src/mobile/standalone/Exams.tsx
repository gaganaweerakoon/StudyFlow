import { useDateLocale } from './dateLocale';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Award,
  BookOpen,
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
import { Checkbox } from '../../components/ui/checkbox';
import { examSubjectIds, examSubjects, setExamSubjects, type Exam } from './examSubjects';
import { Editor, usePhone } from './shared';

type Subject = Data['subjects'][number];

function target(exam: Exam) {
  return typeof exam.sync?.targetGrade === 'string' ? exam.sync.targetGrade : '';
}

function countdown(date: string, day: string) {
  // ISO dates are calendar days, independent of local daylight saving transitions.
  const days = (Date.parse(date) - Date.parse(day)) / 86400000;
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days + ' days left';
}

function ExamArt({ subject }: { subject?: Subject }) {
  if (subject) return <SubjectArt title={subject.title} illustration={subject.illustration} />;
  return (
    <svg
      className="sub-art exam-art"
      viewBox="0 0 150 108"
      fill="none"
      aria-hidden="true"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <circle cx="79" cy="55" r="49" fill="currentColor" opacity=".12" />
      <circle cx="79" cy="55" r="59" stroke="currentColor" opacity=".25" />
      <ellipse cx="81" cy="92" rx="55" ry="5" fill="currentColor" opacity=".18" />
      <g transform="rotate(-10 73 51)">
        <rect x="43" y="14" width="62" height="77" rx="7" fill="currentColor" />
        <rect x="48" y="18" width="52" height="68" rx="4" fill="#fff" />
        <path d="M62 17v-5q0-3 3-3h17q3 0 3 3v5" stroke="currentColor" strokeWidth="4" />
        <rect x="58" y="14" width="31" height="9" rx="3" fill="#302c67" />
        {[33, 49, 65].map((y) => (
          <g key={y} transform={'translate(55 ' + y + ')'}>
            <rect width="9" height="9" rx="2" fill="#e2f6ef" />
            <path d="m1 4 3 3 6-7" stroke="#0c977e" strokeWidth="2.3" />
            <path d="M16 2h20m-20 5h13" stroke="#a6accb" strokeWidth="2.6" />
          </g>
        ))}
      </g>
      <g transform="rotate(30 105 58)">
        <path d="M99 32h12v47l-6 11-6-11z" fill="#ffc24c" />
        <path d="M107 34h4v45h-4z" fill="#ed9429" />
        <rect x="99" y="26" width="12" height="9" rx="3" fill="#ff8187" />
        <path d="M99 35h12" stroke="#423776" strokeWidth="4" />
        <path d="m99 79 6 11 6-11" fill="#ffe5c0" />
        <path d="m102 85 3 5 3-5" fill="#302c67" />
      </g>
      <path d="M26 24v10m-5-5h10m87 49v8m-4-4h8" stroke="currentColor" strokeWidth="2.5" />
      <path d="m106 7 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#ffb333" />
    </svg>
  );
}

function NextExam({ exam, day }: { exam: Exam; day: string }) {
  const locale = useDateLocale();
  const { go, selectDate, data } = usePhone();
  const { selected, label } = examSubjects(exam, data.subjects);
  const subject = selected.length === 1 ? selected[0] : undefined;
  return (
    <Card
      className="exam-next"
      style={{ '--accent-line': subject?.color || 'var(--primary)' } as CSSProperties}
    >
      <div className="sub-cover">
        <ExamArt subject={subject} />
        <div className="exam-label">
          <GraduationCap size={17} />
          Next exam
        </div>
        <h2>{exam.title}</h2>
        <div className="exam-caption">{label}</div>
      </div>
      <div className="exam-info">
        <div className="exam-when">
          <time dateTime={exam.date}>
            <CalendarDays />
            {pretty(exam.date, locale)}, {exam.date.slice(0, 4)}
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

function ExamRow({ exam, past }: { exam: Exam; past: boolean }) {
  const locale = useDateLocale();
  const { go, data } = usePhone();
  return (
    <button className="exam-row" onClick={() => go('Exam', exam.id)}>
      <time dateTime={exam.date}>
        {dateAt(exam.date).toLocaleDateString(locale, { month: 'short' })}
        <b>{Number(exam.date.slice(-2))}</b>
      </time>
      <span>
        <b>{exam.title}</b>
        <small>
          {[examSubjects(exam, data.subjects).label, exam.date.slice(0, 4), exam.time, exam.room]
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

  const rows = data.exams
    .filter((e) => {
      if (!term) return true;
      const { names, label } = examSubjects(e, data.subjects);
      return [e.title, names, label, e.room].some((v) => v.toLowerCase().includes(term));
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || (a.time || '24:00').localeCompare(b.time || '24:00'),
    );
  const upcoming = rows.filter((e) => e.date >= day);
  const past = rows.filter((e) => e.date < day).reverse();
  const next = term ? undefined : upcoming[0];
  const later = next ? upcoming.slice(1) : upcoming;
  const selectedIds = new Set(next ? examSubjectIds(next) : []);
  const tasks =
    selectedIds.size && next
      ? data.tasks
          .filter(
            (t) =>
              !isPlannerBlock(t) &&
              selectedIds.has(t.subject) &&
              !t.done &&
              (!t.date || t.date <= next.date),
          )
          .sort(
            (a, b) =>
              (a.date || '9999-12-31').localeCompare(b.date || '9999-12-31') ||
              a.time.localeCompare(b.time),
          )
      : [];
  const renderRow = (exam: Exam) => <ExamRow key={exam.id} exam={exam} past={exam.date < day} />;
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
      {next && <NextExam exam={next} day={day} />}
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

function ExamPicker({ exam, change }: { exam: Exam; change: (ids: string[]) => void }) {
  const {
    data: { subjects },
  } = usePhone();
  const { selected, all } = examSubjects(exam, subjects);
  const ids = examSubjectIds(exam);
  const [open, toggle] = useState(true);
  const region = useId();
  return (
    <Card className="edit-panel exam-picker">
      <div className="exam-picker-bar">
        <button
          className="plain"
          type="button"
          aria-expanded={open}
          aria-controls={region}
          onClick={() => toggle(!open)}
        >
          <BookOpen size={17} />
          Subjects{' '}
          <span className="task-count">
            {selected.length}/{subjects.length}
          </span>
          <ChevronDown size={15} />
        </button>
        {!!subjects.length && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => change(all ? [] : subjects.map((s) => s.id))}
          >
            {all ? 'Clear all' : 'Select all'}
          </Button>
        )}
      </div>
      <div id={region} hidden={!open} role="group" aria-label="Exam subjects">
        {!subjects.length && <p>Create a subject in Subjects to link it here.</p>}
        {subjects.map((s) => {
          const checked = ids.includes(s.id);
          return (
            <label
              key={s.id}
              className="exam-choice"
              style={{ '--accent-line': s.color } as CSSProperties}
            >
              <span className="exam-thumb">
                <SubjectArt title={s.title} illustration={s.illustration} />
              </span>
              <span>{s.title}</span>
              <Checkbox
                aria-label={s.title}
                checked={checked}
                onCheckedChange={(value) =>
                  change(value === true ? [...ids, s.id] : ids.filter((id) => id !== s.id))
                }
              />
            </label>
          );
        })}
      </div>
    </Card>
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
  const { label, selected } = examSubjects(exam, data.subjects);
  const single = selected.length === 1 ? selected[0] : undefined;
  const day = today();
  const when = !exam.date
    ? 'Choose a date'
    : exam.date < day
      ? 'Past exam'
      : countdown(exam.date, day);
  return (
    <Editor
      label="Save exam"
      changed={exam !== initial}
      remove={old ? () => save({ exams: data.exams.filter((e) => e.id !== exam.id) }) : undefined}
      submit={() => save({ exams: put(data.exams, { ...exam, title: exam.title.trim() }) })}
    >
      <Card
        className="edit-panel exam-identity"
        style={{ '--accent-line': single?.color || 'var(--primary)' } as CSSProperties}
      >
        <div className="sub-cover">
          <ExamArt subject={single} />
          <div className="exam-label">
            <GraduationCap size={17} />
            {when}
          </div>
          <strong aria-live="polite">{label}</strong>
        </div>
        <label>
          Exam name
          <input
            required
            pattern=".*\S.*"
            placeholder="e.g. Final exam"
            value={exam.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
      </Card>
      <ExamPicker exam={exam} change={(ids) => set(setExamSubjects(exam, ids))} />
      <Card className="edit-panel exam-details">
        <div className="edit-grid">
          <label>
            <span>
              <CalendarDays />
              Exam date
            </span>
            <input
              required
              type="date"
              value={exam.date}
              onChange={(e) => patch({ date: e.target.value })}
            />
          </label>
          <label>
            <span>
              <Clock3 />
              Exam time
            </span>
            <input
              type="time"
              value={exam.time}
              onChange={(e) => patch({ time: e.target.value })}
            />
          </label>
        </div>
        <label>
          <span>
            <MapPin />
            Location
          </span>
          <input
            placeholder="Room or venue"
            value={exam.room}
            onChange={(e) => patch({ room: e.target.value })}
          />
        </label>
        <label>
          <span>
            <Award />
            Grade or score
            {target(exam) && (
              <small aria-hidden="true" className="exam-target">
                <Target />
                Target {target(exam)}
              </small>
            )}
          </span>
          <input
            aria-label="Grade or score"
            placeholder="Pending"
            value={exam.grade}
            onChange={(e) => patch({ grade: e.target.value })}
          />
        </label>
      </Card>
    </Editor>
  );
}
