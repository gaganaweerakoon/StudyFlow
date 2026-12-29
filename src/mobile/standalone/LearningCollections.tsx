import { useDateLocale } from './dateLocale';
import { GoalArt } from './GoalArt';
import { SubjectArt } from './SubjectArt';
import { Segments } from './WorkspaceUI';
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  Clock3,
  ChevronRight,
  NotebookPen,
  FileCheck2,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Layers,
  Pencil,
  Plus,
  Search,
  ArrowUpDown,
  X,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox } from '../../components/ui/checkbox';
import { Progress } from '../../components/ui/progress';
import { Picker } from './Picker';
import { TaskItem, timeLabel } from './TaskItem';
import { dateAt, id, isPlannerBlock, put, today, type Check, type Data, type Task } from './model';
import { checkKeys, Empty, List, putCheck, usePhone } from './shared';

type Subject = Data['subjects'][number];
type Goal = Data['goals'][number];
type Item = Subject | Goal;

function summarize(item: Item, data: Data) {
  const subject = 'topics' in item ? item : data.subjects.find((s) => s.id === item.subject);
  const checks = 'topics' in item ? item.topics : item.milestones;
  const tasks = data.tasks.filter(
    (t) => !isPlannerBlock(t) && ('topics' in item ? t.subject : t.goal) === item.id,
  );
  const done = checks.filter((c) => c.done).length + tasks.filter((t) => t.done).length;
  const total = checks.length + tasks.length;
  const complete = total > 0 && done === total;
  const deadline = 'deadline' in item ? item.deadline : '';
  const overdue = !complete && !!deadline && deadline < today();
  return {
    item,
    subject,
    checks,
    tasks,
    total,
    done,
    ratio: done / (total || 1),
    complete,
    overdue,
    deadline,
  };
}
type Summary = ReturnType<typeof summarize>;

function Query({ value, change, label }: { value: string; change: (q: string) => void; label: string }) {
  return (
    <div className="lc-search">
      <Search size={17} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <Button variant="ghost" aria-label="Clear search" onClick={() => change('')}>
          <X />
        </Button>
      )}
    </div>
  );
}

function groupBy(rows: Check[], field: 'unit' | 'chapter') {
  const groups = new Map<string, Check[]>();
  for (const row of rows) {
    const name = row[field]?.trim() || '';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(row);
  }
  return Array.from(groups);
}

function Group({
  name,
  rows,
  children,
  initial,
}: {
  name: string;
  rows: Check[];
  children: ReactNode;
  initial: boolean;
}) {
  const [open, toggle] = useState(initial);
  return (
    <div className="lc-group">
      <Button variant="ghost" className="lc-heading" aria-expanded={open} onClick={() => toggle(!open)}>
        <ChevronDown />
        <span>{name}</span>
        <small>
          {rows.filter((r) => r.done).length}/{rows.length}
        </small>
      </Button>
      {open && children}
    </div>
  );
}

function CheckRow({ row, toggle }: { row: Check; toggle: () => void }) {
  const [open, expand] = useState(false);
  const long = row.title.length > 42 || !!row.confidence;
  return (
    <div className="lc-check" data-done={row.done}>
      <Checkbox
        checked={row.done}
        aria-label={(row.done ? 'Reopen ' : 'Complete ') + row.title}
        onCheckedChange={toggle}
      />
      <button
        className="lc-title"
        aria-expanded={long ? open : undefined}
        onClick={() => (long ? expand(!open) : toggle())}
      >
        <span>{row.title}</span>
        {open && row.confidence && <small>Confidence {row.confidence}/5</small>}
      </button>
      {long && (
        <Button
          variant="ghost"
          aria-label={(open ? 'Collapse ' : 'Expand ') + row.title}
          aria-expanded={open}
          onClick={() => expand(!open)}
        >
          <ChevronDown />
        </Button>
      )}
    </div>
  );
}

function Syllabus({
  rows,
  toggle,
  initial,
}: {
  rows: Check[];
  toggle: (row: Check) => void;
  initial: string;
}) {
  const [q, search] = useState(initial);
  const term = q.trim().toLowerCase();
  const keys = checkKeys(rows);
  const filtered = rows.filter((r) =>
    [r.unit, r.chapter, r.title].join(' ').toLowerCase().includes(term),
  );
  return (
    <>
      {(rows.length > 5 || q) && <Query value={q} change={search} label="Search syllabus" />}
      {!filtered.length && (
        <small>{term ? 'No topics match.' : 'Edit this subject to add topics.'}</small>
      )}
      <div key={term} className="lc-tree">
        {groupBy(filtered, 'unit').map(([unit, topics]) => (
          <Group key={unit} name={unit || 'Topics'} rows={topics} initial={!!term || !unit}>
            {groupBy(topics, 'chapter').map(([chapter, entries]) => {
              const content = entries.map((r) => (
                <CheckRow key={keys.get(r)} row={r} toggle={() => toggle(r)} />
              ));
              return chapter ? (
                <Group key={chapter} name={chapter} rows={entries} initial={!!term}>
                  {content}
                </Group>
              ) : (
                content
              );
            })}
          </Group>
        ))}
      </div>
    </>
  );
}
function TaskRows({ rows }: { rows: Task[] }) {
  return (
    <div className="sf task-page lc-task-list">
      <List
        items={rows}
        empty="No linked tasks."
        render={(t) => <TaskItem mode="list" key={t.id} task={t} />}
      />
    </div>
  );
}
function LinkedTasks({ rows, searching }: { rows: Task[]; searching: boolean }) {
  const [filter, set] = useState(searching ? 'All' : 'Open');
  const sorted = rows
    .filter((t) => filter === 'All' || t.done === (filter === 'Done'))
    .sort((a, b) => {
      function rank(t: Task) {
        return t.done ? 4 : t.date === today() ? 0 : !t.date ? 3 : t.date < today() ? 1 : 2;
      }
      return rank(a) - rank(b) || (a.date + (a.time || '24')).localeCompare(b.date + (b.time || '24'));
    });
  return (
    <>
      <Segments label="Linked tasks" values={['Open', 'Done', 'All']} value={filter} change={set} />
      {!sorted.length ? (
        <small>{rows.length ? 'No ' + filter.toLowerCase() + ' tasks.' : 'No linked tasks.'}</small>
      ) : (
        <TaskRows rows={sorted} />
      )}
    </>
  );
}

function SubjectCard({ row, term }: { row: Summary; term: string }) {
  const { data, save, go } = usePhone();
  const { subject, checks, tasks } = row;
  const [open, change] = useState('');
  if (!subject) return null;
  const belongs = (r: { subject: string }) => r.subject === subject.id;
  const materials = [
    ...data.notes
      .filter(belongs)
      .map((n) => ({
        id: n.id,
        title: n.title || 'Untitled',
        icon: NotebookPen,
        label: 'Note',
        page: 'Read' as const,
      })),
    ...data.decks
      .filter(belongs)
      .map((d) => ({
        id: d.id,
        title: d.title,
        icon: Layers,
        label: 'Flashcards',
        page: 'Deck' as const,
      })),
    ...data.quizzes
      .filter(belongs)
      .map((q) => ({
        id: q.id,
        title: q.title,
        icon: FileCheck2,
        label: 'Practice test',
        page: 'Take' as const,
      })),
  ];
  const ms = data.logs.filter(belongs).reduce((n, l) => n + l.ms, 0);
  const focused = ms > 0 && ms < 60000 ? '<1 min' : timeLabel(Math.floor(ms / 60000));
  const toggle = (key: string) => change(open === key ? '' : key);
  const style = { '--accent-line': subject.color } as CSSProperties;
  const searching = !!term && !subject.title.toLowerCase().includes(term);
  const matchesTitle = (r: { title: string }) => r.title.toLowerCase().includes(term);
  const topic = searching && checks.find(matchesTitle);
  const taskHits = searching ? tasks.filter(matchesTitle) : [];
  const libraryHits = searching ? materials.filter(matchesTitle) : [];
  const match = topic || taskHits[0] || libraryHits[0];
  const section = topic ? 'checks' : taskHits.length ? 'tasks' : 'library';
  const books = libraryHits.length ? libraryHits : materials;
  return (
    <Card className="lc-card lc-subject" style={style}>
      <div className="sub-cover">
        <SubjectArt title={subject.title} illustration={subject.illustration} />
        <div className="sub-heading">
          <h2>{subject.title}</h2>
          <Button
            variant="ghost"
            className="lc-pencil"
            aria-label={'Edit subject ' + subject.title}
            onClick={() => go('Subject', subject.id)}
          >
            <Pencil />
          </Button>
        </div>
        <div className="sub-meta">
          <span>
            <Clock3 />
            {focused} focused
          </span>
          <Button
            variant="ghost"
            className="sub-library"
            aria-expanded={open === 'library'}
            onClick={() => toggle('library')}
          >
            <BookOpen />
            Library · {materials.length}
            <ChevronDown />
          </Button>
        </div>
      </div>
      {match && open !== section && (
        <button type="button" className="lc-match" onClick={() => change(section)}>
          <span>
            {topic ? 'Topic' : taskHits.length ? 'Task' : libraryHits[0].label} · {match.title}
          </span>
          <ChevronDown size={16} />
        </button>
      )}
      <div className="sub-actions">
        {(
          [
            ['checks', 'Syllabus', checks],
            ['tasks', 'Tasks', tasks],
          ] as const
        ).map(([key, label, items]) => {
          const count = items.filter((r) => r.done).length;
          return (
            <button
              key={key}
              type="button"
              aria-expanded={open === key}
              aria-label={label + ', ' + count + ' of ' + items.length + ' complete'}
              onClick={() => toggle(key)}
            >
              <span>
                {label}
                <small>
                  {count}/{items.length}
                </small>
                <ChevronDown />
              </span>
              <Progress aria-label={label + ' progress'} value={(100 * count) / (items.length || 1)} />
            </button>
          );
        })}
      </div>
      {open && (
        <div className="lc-panel" key={open + term}>
          {open === 'checks' ? (
            <Syllabus
              rows={checks}
              initial={topic ? term : ''}
              toggle={(r) =>
                save({ subjects: put(data.subjects, { ...subject, topics: putCheck(checks, r) }) })
              }
            />
          ) : open === 'tasks' ? (
            <LinkedTasks
              rows={taskHits.length ? taskHits : tasks}
              searching={!!taskHits.length}
            />
          ) : (
            <div className="sub-materials">
              {!materials.length && <small>No notes, decks or tests linked yet.</small>}
              {books.map(({ id, title, icon: Icon, label, page }) => (
                <Button key={page + id} variant="ghost" onClick={() => go(page, id)}>
                  <Icon />
                  <span>
                    {title}
                    <small>{label}</small>
                  </span>
                  <ChevronRight />
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
function Deadline({ row }: { row: Summary }) {
  const locale = useDateLocale();
  if (row.complete)
    return (
      <span className="lc-date" data-status="done">
        <CheckCircle2 />
        Completed
      </span>
    );
  if (!row.deadline) return <span className="lc-date">No deadline</span>;
  const label = dateAt(row.deadline).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    ...(row.deadline.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}),
  });
  return (
    <span className="lc-date" data-status={row.overdue ? 'late' : 'open'}>
      <CalendarDays />
      {row.overdue ? 'Overdue · ' + label : row.deadline === today() ? 'Due today' : 'Due ' + label}
    </span>
  );
}

function GoalCard({ row, term }: { row: Summary; term: string }) {
  const { data, save, go } = usePhone();
  const { item, subject, checks, tasks, ratio, complete } = row;
  const [open, change] = useState('');
  const [draft, write] = useState('');
  if ('topics' in item) return null;

  const keys = checkKeys(checks);
  const update = (milestones: Check[]) =>
    save({ goals: put(data.goals, { ...item, milestones }) });
  const searching = !!term &&
    ![item.title, subject?.title || 'General'].some((s) => s.toLowerCase().includes(term));
  const matches = (r: Check | Task) => r.title.toLowerCase().includes(term);
  const hits = searching ? checks.filter(matches) : [];
  const taskHits = searching ? tasks.filter(matches) : [];
  const match = hits[0] || taskHits[0];
  const section = hits.length ? 'checks' : 'tasks';
  const style = { '--accent-line': subject?.color || 'var(--primary)' } as CSSProperties;

  return (
    <Card className="lc-card lc-goal" style={style}>
      <div className="sub-cover goal-cover">
        <GoalArt ratio={ratio} />
        <div className="goal-subject">{subject?.title || 'General'}</div>
        <h2>
          <button type="button" aria-label={'Edit goal ' + item.title} onClick={() => go('Goal', item.id)}>
            {item.title}
            <Pencil aria-hidden="true" />
          </button>
        </h2>
        <Deadline row={row} />
      </div>
      {match && open !== section && (
        <button type="button" className="lc-match" onClick={() => change(section)}>
          <span>{hits.length ? 'Milestone' : 'Task'} · {match.title}</span>
          <ChevronDown size={16} />
        </button>
      )}
      <div className="sub-actions lc-actions">
        {([['checks', 'Milestones', checks], ['tasks', 'Tasks', tasks]] as const).map(
          ([key, label, items]) => {
            if (key === 'tasks' && !tasks.length) return null;
            const count = items.filter((r) => r.done).length;
            const progress = (100 * count) / (items.length || 1);
            return (
              <button
                key={key}
                type="button"
                aria-expanded={open === key}
                onClick={() => change(open === key ? '' : key)}
              >
                <span>
                  {items.length ? label : 'Add milestone'}
                  {items.length ? <small>{count}/{items.length}</small> : <Plus />}
                  {!tasks.length && items.length > 0 && (
                    <strong>{complete ? 100 : Math.min(99, Math.round(progress))}%</strong>
                  )}
                  <ChevronDown />
                </span>
                {items.length > 0 && (
                  <Progress
                    aria-label={label + ' progress'}
                    style={items.length <= 20 ? { '--steps': items.length } as CSSProperties : undefined}
                    value={progress}
                  />
                )}
              </button>
            );
          },
        )}
      </div>
      {open === 'checks' && (
        <div className="lc-panel">
          <div className="lc-tree" key={term}>
            {(hits.length ? [...hits, ...checks.filter((r) => !matches(r))] : checks).map((r) => (
              <CheckRow key={keys.get(r)} row={r} toggle={() => update(putCheck(checks, r))} />
            ))}
          </div>
          <form
            className="goal-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim()) return;
              update([...checks, { id: id(), title: draft.trim(), done: false }]);
              write('');
              const list = e.currentTarget.previousElementSibling;
              if (list) requestAnimationFrame(() => list.scrollTop = list.scrollHeight);
            }}
          >
            <input
              aria-label="New milestone"
              placeholder="New milestone"
              value={draft}
              onChange={(e) => write(e.target.value)}
            />
            <Button className="primary" type="submit" aria-label="Add milestone" disabled={!draft.trim()}>
              <Plus />
            </Button>
          </form>
        </div>
      )}
      {open === 'tasks' && (
        <div className="lc-panel" key={term}>
          <LinkedTasks rows={taskHits.length ? taskHits : tasks} searching={!!taskHits.length} />
        </div>
      )}
    </Card>
  );
}
const statuses = ['All', 'Open', 'Overdue', 'Done'];
export function LearningCollections({ goals }: { goals: boolean }) {
  const { data, go } = usePhone();
  const [text, search] = useState('');
  const [status, filter] = useState('All');
  const [subject, pick] = useState('');
  const [sort, order] = useState('Default order');
  const term = text.toLowerCase().trim();
  const rows: Summary[] = (goals ? data.goals : data.subjects).map((item) => summarize(item, data));
  const found = rows.filter((r) => {
    if (subject && r.subject?.id !== subject) return false;
    if (!term) return true;
    const titles = [
      r.item.title,
      r.subject?.title || 'General',
      ...r.checks.map((c) => c.title),
      ...r.tasks.map((t) => t.title),
    ];
    if (!goals)
      titles.push(
        ...[...data.notes, ...data.decks, ...data.quizzes]
          .filter((m) => m.subject === r.item.id)
          .map((m) => m.title),
      );
    return titles.some((v) => v.toLowerCase().includes(term));
  });
  const matches = (r: Summary, s: string) =>
    s === 'All' || (s === 'Done' ? r.complete : s === 'Overdue' ? r.overdue : !r.complete);
  const visible = found.filter((r) => matches(r, status));
  if (sort === 'Due date')
    visible.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  if (sort === 'Progress') visible.sort((a, b) => b.ratio - a.ratio);
  if (sort === 'Name') visible.sort((a, b) => a.item.title.localeCompare(b.item.title));
  const type = goals ? 'Goal' : 'Subject';
  const LearningCard = goals ? GoalCard : SubjectCard;
  return (
    <div className="lc">
      <div className="lc-toolbar">
        <Query label={goals ? 'Search goals' : 'Search subjects'} value={text} change={search} />
        <Button className="primary" onClick={() => go(type)}>
          <Plus />
          Add {type.toLowerCase()}
        </Button>
      </div>
      {goals && (
        <>
          <div className="lc-filters">
            <Picker
              aria-label="Filter by subject"
              value={subject}
              onValueChange={pick}
              icon={<BookOpen size={16} />}
            >
              <option value="">All subjects</option>
              {data.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </Picker>
            <Picker
              aria-label="Sort goals"
              value={sort}
              onValueChange={order}
              icon={<ArrowUpDown size={16} />}
            >
              {['Default order', 'Due date', 'Progress', 'Name'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Picker>
          </div>
          <div role="group" aria-label="Goal status" className="lc-status">
            {statuses.map((s) => (
              <Button key={s} variant="ghost" aria-pressed={s === status} onClick={() => filter(s)}>
                {s}
                <span>{found.filter((r) => matches(r, s)).length}</span>
              </Button>
            ))}
          </div>
        </>
      )}
      {!rows.length ? (
        <Empty>
          {goals ? 'Add a goal to track milestones.' : 'Add a subject to organize your syllabus.'}
        </Empty>
      ) : !visible.length ? (
        <Empty>
          No matching {goals ? 'goals' : 'subjects'}.
          <Button
            onClick={() => {
              search('');
              pick('');
              filter('All');
            }}
          >
            Clear filters
          </Button>
        </Empty>
      ) : (
        visible.map((r) => <LearningCard key={r.item.id} row={r} term={term} />)
      )}
    </div>
  );
}
