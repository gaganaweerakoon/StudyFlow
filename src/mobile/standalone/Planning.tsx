import { type ReactNode, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardList,
  GraduationCap,
  Play,
  Plus,
  Target,
  Timer,
  BookOpen,
  ArrowRight,
  Bell,
  Palette,
  SlidersHorizontal,
} from 'lucide-react';
import { dateAt, shift, pretty, today, freshTask, put, repeat, id, duration, type Task } from './model';
import { localDate } from '../phonePlan';
import {
  usePhone,
  Link,
  Editor,
  Empty,
  List,
  SubjectSelect,
  SubjectName,
  Checklist,
  putCheck,
  Search,
} from './shared';

function ordered(rows: Task[]) {
  return [...rows].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      (a.date + (a.time || '24')).localeCompare(b.date + (b.time || '24')),
  );
}
function TaskRow({ t }: { t: Task }) {
  const { data, go, start, save } = usePhone();
  const dateLabel = useMemo(() => pretty(t.date), [t.date]);
  return (
    <div className="task row">
      <button
        aria-label={(t.done ? 'Reopen ' : 'Complete ') + t.title}
        className="plain"
        onClick={() => save({ tasks: put(data.tasks, { ...t, done: !t.done }) })}
      >
        {t.done ? <Check /> : <Circle size={22} />}
      </button>
      <button className="plain grow" aria-label={'Edit ' + t.title} onClick={() => go('Task', t.id)}>
        <span style={{ textDecoration: t.done ? 'line-through' : '' }}>{t.title}</span>
        <small>
          {dateLabel}
          {t.time && ' · ' + t.time} · {t.minutes} min {t.priority === 'High' ? '· High' : ''}
        </small>
        <SubjectName value={t.subject} />
      </button>
      {!t.done && (
        <button aria-label={'Start ' + t.title} onClick={() => start(t)}>
          <Play size={18} />
        </button>
      )}
    </div>
  );
}
const renderTask = (t: Task) => <TaskRow key={t.id} t={t} />;
export function Today() {
  const { data, go, start, now, exchange } = usePhone();
  const [progress, showProgress] = useState(false);
  const rows = useMemo(() => ordered(data.tasks), [data.tasks]);
  const day = today(),
    open = rows.filter((t) => !t.done);
  const current = open.find(
    (t) =>
      t.time &&
      Date.parse(t.date + 'T' + t.time) <= now &&
      Date.parse(t.date + 'T' + t.time) + t.minutes * 60000 > now,
  );
  const next = open.find((t) => t.time && Date.parse(t.date + 'T' + t.time) > now);
  const top = current || open.find((t) => t.date && t.date <= day && !t.time) || next || open[0];
  const due = rows.filter((t) => t.date === day),
    done = due.filter((t) => t.done).length;
  const total = data.logs.filter((l) => l.date === day).reduce((n, l) => n + l.ms, 0);
  const timer = data.timer ?? (exchange.focus?.active ? exchange.focus : null);
  const heading = timer?.title || top?.title || 'Ready to study?';
  const blocksLeft = due.filter((task) => !task.done && task.time).length;
  let streak=0;
  if(data.preferences?.streak) {
    const days=new Set(data.logs.filter(l=>l.ms>0).map(l=>l.date));
    for(let date=days.has(day)?day:shift(day,-1); days.has(date);date=shift(date,-1)) streak++;
  }
  const focusedMinutes = Math.floor(total / 60000);
  return (
    <>
      {data.pinnedBadge && <small>★ {data.pinnedBadge}</small>}
      <div className="row home-actions">
        <button aria-label="General settings" onClick={() => go('Settings')}><SlidersHorizontal size={18} /></button>
        <span className="grow" />
        <button aria-label="Appearance" onClick={() => go('Settings', 'appearance')}><Palette size={18} /></button>
        <button aria-label="Notifications" onClick={() => go('Settings', 'notifications')}><Bell size={18} /></button>
      </div>
      {data.preferences?.streak && <small>Focus streak · {streak} {streak === 1 ? 'day' : 'days'}</small>}
      <section className="home-day"  aria-label="Today at a glance">
        <button onClick={() => go('Focus')}><Timer /><span>Focus today</span><strong>{Math.floor(focusedMinutes / 60)}h {focusedMinutes % 60}m</strong></button>
        <button onClick={() => go('Tasks')}><ClipboardList /><span>Open tasks</span><strong>{open.length}</strong></button>
        <button onClick={() => go('Plan')}><CalendarDays /><span>Blocks left</span><strong>{blocksLeft}</strong></button>
      </section>
      <div className="home-switch" role="group" aria-label="Dashboard view">
        <button aria-pressed={!progress} onClick={() => showProgress(false)}>Today</button>
        <button aria-pressed={progress} onClick={() => showProgress(true)}>Progress</button>
      </div>
      {progress ? (
        <>
          <section>
            <h2>Today's progress</h2>
            <p>{duration(total)} of focus recorded today.</p>
            <progress aria-label="Tasks done today" value={done} max={Math.max(1, due.length)} />
            <small>{done} of {due.length} {due.length === 1 ? 'task' : 'tasks'} completed</small>
          </section>
          <Link to="Analytics" icon={ArrowRight} hint="View study activity and trends" />
          <Link to="History" icon={Timer} hint="Review saved focus sessions" />
        </>
      ) : (
        <>
          <section className="home-schedule">
            <header className="row">
              <CalendarDays size={18} />
              <div className="grow"><h2>Schedule</h2><small>{blocksLeft} {blocksLeft === 1 ? 'session' : 'sessions'} remaining</small></div>
              <button onClick={() => go('Plan')}>Full planner <ChevronRight size={16} /></button>
            </header>
            <List items={due} render={renderTask} empty="No tasks yet for today. Add one or plan your week." />
          </section>
          <section className="home-focus">
            <span className="eyebrow">
              <Timer size={17} />
              {timer ? 'In progress' : current ? 'Now' : top ? 'Up next' : 'Quick focus'}
            </span>
            {heading.length > 42 ? (
              <details>
                <summary>{heading.slice(0, 36)}…</summary>
                <h2>{heading}</h2>
              </details>
            ) : (
              <h2>{heading}</h2>
            )}
            {top && !timer ? (
              <>
                <SubjectName value={top.subject} />
                <span>
                  {pretty(top.date)}
                  {top.time && ' · ' + top.time} · {top.minutes} min
                </span>
              </>
            ) : (
              !timer && <strong className="home-minutes">{data.preferences?.quickMinutes ?? 25}:00</strong>
            )}
            <button onClick={() => (timer ? go('Focus') : start(top || {...freshTask('Focus'),minutes:data.preferences?.quickMinutes??25}, !top))}>
              <Play size={18} />
              {timer ? 'Return to timer' : 'Start focus'}
            </button>
          </section>
          {next && next !== top && (
            <button className="link" onClick={() => go('Task', next.id)}>
              <CalendarDays />
              <span className="grow">
                <small>
                  Next session · {pretty(next.date)} {next.time}
                </small>
                {next.title}
              </span>
              <ChevronRight />
            </button>
          )}
          <div className="row">
            <button className="grow" onClick={() => go('Task')}>
              <Plus size={18} />
              Add task
            </button>
            <button className="grow" onClick={() => go('Plan')}>
              <CalendarDays size={18} />
              Planner
            </button>
          </div>
          {open.some((t) => t.date && t.date < day) && (
            <>
              <h2>Overdue</h2>
              <List items={open.filter((t) => t.date && t.date < day)} render={renderTask} />
            </>
          )}
          <Link to="Subjects" icon={BookOpen} hint="Set up your syllabus" />
        </>
      )}
    </>
  );
}
export function Plan() {
  const { data, date, selectDate, go } = usePhone();
  const [view, set] = useState('Day');
  const day = dateAt(date),
    month = view === 'Month',
    week = view === 'Week';
  const first = week ? shift(date, -((day.getDay() + 6) % 7)) : month ? date.slice(0, 8) + '01' : date;
  const end = month
    ? localDate(new Date(day.getFullYear(), day.getMonth() + 1, 0))
    : week
      ? shift(first, 6)
      : first;
  const move = (d: number) =>
    selectDate(
      month
        ? localDate(new Date(day.getFullYear(), day.getMonth() + d, 1))
        : shift(date, d * (week ? 7 : 1)),
    );
  const inside = (v: { date: string }) => v.date >= first && v.date <= end;
  const rows = ordered(data.tasks.filter(inside));
  const dates = [...new Set([...rows, ...data.exams.filter(inside)].map((t) => t.date))].sort();
  return (
    <>
      <div className="row view-switch">
        {['Day', 'Week', 'Month'].map((v) => (
          <button key={v} className="grow" aria-pressed={v === view} onClick={() => set(v)}>
            {v}
          </button>
        ))}
      </div>
      <div className="row date-picker">
        <button aria-label="Previous" onClick={() => move(-1)}>
          <ChevronLeft />
        </button>
        <input
          aria-label="Selected date"
          type="date"
          value={date}
          onChange={(e) => {
            if (e.target.value) selectDate(e.target.value);
          }}
        />
        <button aria-label="Next" onClick={() => move(1)}>
          <ChevronRight />
        </button>
      </div>
      <div className="row">
        <button onClick={() => selectDate(today())}>Today</button>
        <button className="primary grow" onClick={() => go('Task', undefined, date)}>
          <Plus size={18} />
          Plan a session
        </button>
      </div>
      {week && (
        <h2>
          {pretty(first)} – {pretty(end)}
        </h2>
      )}
      {month && <h2>{day.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>}
      {dates.length === 0 && <Empty>Nothing scheduled this {view.toLowerCase()}.</Empty>}
      {dates.map((d) => (
        <section key={d}>
          {(month || week) && (
            <button
              onClick={() => {
                selectDate(d);
                set('Day');
              }}
            >
              {pretty(d)} · {rows.filter((t) => t.date === d).length}{' '}
              {rows.filter((t) => t.date === d).length === 1 ? 'task' : 'tasks'}
              <ChevronRight size={16} />
            </button>
          )}
          {data.exams
            .filter((e) => e.date === d)
            .map((e) => (
              <button key={e.id} onClick={() => go('Exam', e.id)}>
                Exam · {e.title} {e.time}
              </button>
            ))}
          {!month && rows.some((t) => t.date === d) && (
            <List items={rows.filter((t) => t.date === d)} render={renderTask} />
          )}
        </section>
      ))}
      <h2>Organize</h2>
      <Link to="Tasks" icon={ClipboardList} />
      <Link to="Goals" icon={Target} />
      <Link to="Subjects" icon={BookOpen} />
      <Link to="Exams" icon={GraduationCap} />
    </>
  );
}
export function Tasks() {
  const { data, go } = usePhone();
  const [filter, set] = useState('Open'),
    [q, search] = useState(''),
    [subject, choose] = useState('');
  const rows = useMemo(() => {
    const query = q.toLowerCase();
    return ordered(data.tasks.filter((task) =>
      (filter === 'All' || task.done === (filter === 'Done')) &&
      (!subject || task.subject === subject) &&
      (!query || task.title.toLowerCase().includes(query)),
    ));
  }, [data.tasks, filter, subject, q]);
  return (
    <>
      <button className="primary" onClick={() => go('Task')}>
        Add task
      </button>
      <Search value={q} set={search} />
      <select aria-label="Filter subjects" value={subject} onChange={(e) => choose(e.target.value)}>
        <option value="">All subjects</option>
        {data.subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
      <div className="row">
        {['Open', 'Done', 'All'].map((f) => (
          <button key={f} aria-pressed={f === filter} className="grow" onClick={() => set(f)}>
            {f}
          </button>
        ))}
      </div>
      <List items={rows} render={renderTask} empty="No matching tasks." />
    </>
  );
}
export function TaskEditor() {
  const { entry, data, save } = usePhone();
  const old = data.tasks.find((t) => t.id === entry.id);
  const [t, set] = useState(
    () => old || { ...freshTask('', entry.parent), ...(entry.parent?{id:'event:'+id()}:{}), time: entry.parent ? '09:00' : '' },
  );
  const [days, interval] = useState(0),
    [count, times] = useState(4);
  const patch = (v: Partial<Task>) => set({ ...t, ...v });
  return (
    <Editor
      label="Save task"
      submit={() =>
        save({ tasks: old ? put(data.tasks, t) : [...repeat(t, days ? count : 1, days), ...data.tasks] })
      }
      remove={old ? () => save({ tasks: data.tasks.filter((v) => v.id !== t.id) }) : undefined}
    >
      <label>
        Task name
        <input
          required
          pattern=".*\S.*"
          value={t.title}
          onChange={(e) => patch({ title: e.target.value })}
        />
      </label>
      <label>
        Date
        <input type="date" required={t.id.startsWith('event:')||!!days||!!t.time} value={t.date} onChange={(e) => patch({ date: e.target.value })} />
      </label>
      <label>
        {t.id.startsWith('event:')?'Start time · Planner event':'Start time (optional)'}
        <input type="time" required={t.id.startsWith('event:')} value={t.time} onChange={(e) => patch({ time: e.target.value })} />
      </label>
      <label>
        Minutes
        <input
          type="number"
          required
          min={1}
          max={600}
          value={t.minutes || ''}
          onChange={(e) => patch({ minutes: +e.target.value })}
        />
      </label>
      <SubjectSelect value={t.subject} onChange={(subject) => patch({ subject })} />
      <label>
        Goal
        <select value={t.goal} onChange={(e) => patch({ goal: e.target.value })}>
          <option value="">None</option>
          {data.goals.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Priority
        <select
          value={t.priority}
          onChange={(e) => patch({ priority: e.target.value as Task['priority'] })}
        >
          {['Normal', 'High', 'Low'].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </label>
      {!old && (
        <label>
          Repeat
          <select value={days} onChange={(e) => interval(+e.target.value)}>
            <option value={0}>Once</option>
            <option value={1}>Daily</option>
            <option value={7}>Weekly</option>
          </select>
        </label>
      )}
      {!!days && (
        <label>
          Total occurrences
          <input
            type="number"
            required
            min={2}
            max={52}
            value={count || ''}
            onChange={(e) => times(+e.target.value)}
          />
        </label>
      )}
      {old?.series && <small>Changes affect this occurrence only.</small>}
      <label>
        Details
        <textarea value={t.details} onChange={(e) => patch({ details: e.target.value })} />
      </label>
    </Editor>
  );
}
function CollectionDetails({ subject, children }: { subject: boolean; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{subject ? 'Syllabus' : 'Milestones'} & tasks</summary>
      {expanded && children}
    </details>
  );
}

export function Collections() {
  const {
    data,
    go,
    save,
    entry: { page },
  } = usePhone();
  const subject = page === 'Subjects',
    goal = page === 'Goals';
  const single = subject ? 'Subject' : goal ? 'Goal' : 'Exam';
  const items = subject
    ? data.subjects
    : goal
      ? data.goals
      : [...data.exams].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <>
      <button className="primary" onClick={() => go(single)}>
        Add {single.toLowerCase()}
      </button>
      {!items.length && (
        <Empty>
          {subject
            ? 'Add a subject to organize tasks and study materials.'
            : goal
              ? 'Set a deadline and add milestones.'
              : 'Add an exam date to your planner.'}
        </Empty>
      )}
      {items.map((v) => {
        const topics = 'topics' in v ? v.topics : 'milestones' in v ? v.milestones : [];
        const tasks = data.tasks.filter((t) => (subject ? t.subject : t.goal) === v.id);
        const total = topics.length + tasks.length;
        const done = topics.filter((c) => c.done).length + tasks.filter((t) => t.done).length;
        return (
          <section key={v.id}>
            <h2>
              {'color' in v && <i style={{ backgroundColor: v.color }} />}
              {v.title}
            </h2>
            {'subject' in v && <SubjectName value={v.subject} />}
            {'date' in v ? (
              <>
                <p>
                  {pretty(v.date)} {v.time} · {v.room}
                </p>
                <small>{v.grade ? 'Result · ' + v.grade : 'Result pending'}</small>
              </>
            ) : (
              <>
                {'deadline' in v && <small>Due {pretty(v.deadline)}</small>}
                <progress max={total || 1} value={done} />
                <small>
                  {done} of {total} complete
                </small>
                <CollectionDetails subject={subject}>
                  {topics.length > 0 && (
                    <List
                      items={topics}
                      moreLabel={subject ? 'Show more topics' : 'Show more milestones'}
                      render={(c) => (
                        <button
                          className="wide"
                          aria-pressed={c.done}
                          key={c.id}
                          onClick={() =>
                            'topics' in v
                              ? save({ subjects: put(data.subjects, { ...v, topics: putCheck(topics, c) }) })
                              : save({ goals: put(data.goals, { ...v, milestones: putCheck(topics, c) }) })
                          }
                        >
                          {c.done ? <Check /> : <Circle />}
                          {c.title}
                          {subject && (c.unit || c.chapter || c.confidence) && <small>{[c.unit,c.chapter,c.confidence&&('Confidence '+c.confidence+'/5')].filter(Boolean).join(' · ')}</small>}
                        </button>
                      )}
                    />
                  )}
                  {!total && (
                    <Empty>Edit to add {subject ? 'syllabus topics' : 'milestones'}.</Empty>
                  )}
                  {tasks.length > 0 && <List items={tasks} render={renderTask} />}
                </CollectionDetails>
              </>
            )}
            <button onClick={() => go(single, v.id)}>Edit {single.toLowerCase()}</button>
          </section>
        );
      })}
    </>
  );
}
export function CollectionEditor() {
  const { entry, data, save } = usePhone();
  const subject = entry.page === 'Subject',
    goal = entry.page === 'Goal';
  const original = (subject ? data.subjects : goal ? data.goals : data.exams).find(
    (x) => x.id === entry.id,
  );
  const [v, set] = useState(() => ({
    title: '',
    id: id(),
    color: '#4f46e5',
    date: today(),
    time: '',
    room: '',
    grade: '',
    deadline: today(),
    subject: '',
    ...original,
  }));
  const [rows, change] = useState(
    original && 'topics' in original
      ? original.topics
      : original && 'milestones' in original
        ? original.milestones
        : [],
  );
  const { title, subject: link, deadline, color, date, time, room, grade } = v;
  function remove() {
    if (subject) {
      const unlink = <T extends { subject: string }>(x: T) =>
        x.subject === v.id ? { ...x, subject: '' } : x;
      save({
        subjects: data.subjects.filter((s) => s.id !== v.id),
        tasks: data.tasks.map(unlink),
        goals: data.goals.map(unlink),
        exams: data.exams.map(unlink),
        notes: data.notes.map(unlink),
        decks: data.decks.map(unlink),
        quizzes: data.quizzes.map(unlink),
        logs: data.logs.map(unlink),
        draft: data.draft && unlink(data.draft),
        timer: data.timer && unlink(data.timer),
      });
    } else if (goal)
      save({
        goals: data.goals.filter((g) => g.id !== v.id),
        tasks: data.tasks.map((t) => (t.goal === v.id ? { ...t, goal: '' } : t)),
      });
    else save({ exams: data.exams.filter((e) => e.id !== v.id) });
  }
  return (
    <Editor
      remove={original ? remove : undefined}
      submit={() => {
        const base = { id: v.id, title, subject: link };
        if (subject) save({ subjects: put(data.subjects, { id: v.id, title, color, topics: rows }) });
        else if (goal) save({ goals: put(data.goals, { ...base, deadline, milestones: rows }) });
        else save({ exams: put(data.exams, { ...base, date, time, room, grade }) });
      }}
    >
      <label>
        {entry.page} name
        <input
          required
          pattern=".*\S.*"
          value={title}
          onChange={(e) => set({ ...v, title: e.target.value })}
        />
      </label>
      {subject ? (
        <label>
          Accent
          <input type="color" value={color} onChange={(e) => set({ ...v, color: e.target.value })} />
        </label>
      ) : (
        <SubjectSelect value={link} onChange={(subject) => set({ ...v, subject })} />
      )}
      {goal && (
        <label>
          Deadline
          <input
            type="date"
            value={deadline}
            onChange={(e) => set({ ...v, deadline: e.target.value })}
          />
        </label>
      )}
      {subject || goal ? (
        <Checklist rows={rows} change={change} name={subject ? 'Syllabus' : 'Milestones'} />
      ) : (
        <>
          <label>
            Exam date
            <input
              required
              type="date"
              value={date}
              onChange={(e) => set({ ...v, date: e.target.value })}
            />
          </label>
          <label>
            Exam time
            <input type="time" value={time} onChange={(e) => set({ ...v, time: e.target.value })} />
          </label>
          <label>
            Location
            <input value={room} onChange={(e) => set({ ...v, room: e.target.value })} />
          </label>
          <label>
            Result
            <input value={grade} onChange={(e) => set({ ...v, grade: e.target.value })} />
          </label>
        </>
      )}
    </Editor>
  );
}
