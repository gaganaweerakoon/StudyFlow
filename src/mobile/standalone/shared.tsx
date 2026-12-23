import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, Check as Tick, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { id, type Data, type Check, type Task } from './model';

export const titles = {
  Today: 'Today',
  Plan: 'Planner',
  Focus: 'Focus timer',
  Study: 'Study',
  Lab:'Study lab',
  Find:'Search workspace',
  More: 'More',
  Tasks: 'Tasks',
  Goals: 'Goals',
  Subjects: 'Subjects',
  Exams: 'Exams',
  History: 'Focus history',
  Notes: 'Notes',
  Flashcards: 'Flashcards',
  Practice: 'Practice tests',
  Analytics: 'Analytics',
  Achievements: 'Achievements',
  Pip: 'Pip',
  Settings: 'Settings',
  Updates: 'Updates & About',
  Task: 'Task',
  Goal: 'Goal',
  Subject: 'Subject',
  Exam: 'Exam',
  Record: 'Edit session',
  Note: 'Write note',
  Read: 'Read note',
  Deck: 'Deck',
  Card: 'Card',
  Review: 'Review cards',
  Test: 'Test editor',
  Take: 'Practice',
  Result: 'Results',
  Chat: 'Conversation',
};
export type Route = keyof typeof titles;
export type Entry = { page: Route; id?: string; parent?: string };
interface Context {
  exchange: ReturnType<typeof import('./Exchange').useLanExchange>;
  data: Data;
  commit: (source: Data, patch: Partial<Data>, restore?: boolean) => Promise<boolean>;
  save: (patch: Partial<Data>, restore?:boolean) => void;
  go: (page: Route, id?: string, parent?: string) => void;
  back: () => void;
  entry: Entry;
  date: string;
  selectDate: (date: string) => void;
  start: (task: Task, custom?: boolean) => void;
  now: number;
}
export const Phone = createContext<Context>(null!);
export const usePhone = () => useContext(Phone);
export function Link({
  to,
  icon: Icon,
  hint,
  children,
}: {
  to: Route;
  icon: LucideIcon;
  hint?: string;
  children?: ReactNode;
}) {
  const { go } = usePhone();
  return (
    <button className="link" onClick={() => go(to)}>
      <span className="symbol">
        <Icon size={22} />
      </span>
      <span className="grow">
        {children || titles[to]}
        {hint && <small>{hint}</small>}
      </span>
      <ChevronRight size={18} />
    </button>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
export function List<T>({
  items,
  render,
  empty = 'Nothing here yet.',
  moreLabel = 'Show more',
}: {
  items: T[];
  render: (item: T) => ReactNode;
  empty?: string;
  moreLabel?: string;
}) {
  const [limit, more] = useState(30);
  return items.length ? (
    <>
      {items.slice(0, limit).map(render)}
      {items.length > limit && (
        <button onClick={() => more(limit + 30)}>{moreLabel} ({items.length - limit})</button>
      )}
    </>
  ) : (
    <Empty>{empty}</Empty>
  );
}
export function SubjectSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { data } = usePhone();
  return (
    <label>
      Subject
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">General</option>
        {data.subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
    </label>
  );
}
export function SubjectName({ value }: { value: string }) {
  const subject = usePhone().data.subjects.find((s) => s.id === value);
  return subject ? (
    <span className="subject">
      <i style={{ backgroundColor: subject.color }} />
      {subject.title}
    </span>
  ) : null;
}
export function Editor({
  children,
  submit,
  remove,
  label = 'Save',
}: {
  children: ReactNode;
  submit: () => void;
  remove?: () => void;
  label?: string;
}) {
  const { back } = usePhone();
  const [dirty, set] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  return (
    <form
      className="editor"
      data-dirty={dirty}
      onClick={(e) => {
        if ((e.target as Element).closest('button[type="button"]')) set(true);
      }}
      onChange={() => set(true)}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
        back();
      }}
    >
      {children}
      {remove && (
        <button
          type="button"
          className="danger"
          onClick={() => {
            if (confirm('Delete this item? This cannot be undone.')) {
              remove();
              back();
            }
          }}
        >
          <Trash2 size={18} />
          Delete
        </button>
      )}
      <div className="save">
        <button className="primary">{label}</button>
      </div>
    </form>
  );
}
export function Checklist({
  name,
  rows,
  change,
}: {
  name: string;
  rows: Check[];
  change: (rows: Check[]) => void;
}) {
  const [text, set] = useState('');
  return (
    <section>
      <h2>{name}</h2>
      {rows.map((r) => (
        <div className="row" key={r.id}>
          <button
            type="button"
            className="grow"
            aria-pressed={r.done}
            onClick={() => change(putCheck(rows, r))}
          >
            {r.done && <Tick />}
            {r.title}
          </button>
          <button
            type="button"
            aria-label={'Remove ' + r.title}
            onClick={() => change(rows.filter((v) => v.id !== r.id))}
          >
            <Trash2 size={18} />
          </button>
        </div>
      ))}
      {name==='Syllabus'&&rows.map(r=><details key={r.id}>
        <summary>Organize · {r.title}</summary>
        {(['unit','chapter'] as const).map(k=><label key={k}>{k==='unit'?'Unit':'Chapter'}
          <input value={r[k]??''} onChange={e=>change(rows.map(row=>row.id===r.id?{...r,[k]:e.target.value}:row))}/></label>)}
        <label>Confidence<select value={r.confidence??3} onChange={e=>change(rows.map(row=>row.id===r.id?{...r,confidence:+e.target.value}:row))}>
          {[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}
        </select></label>
      </details>)}
      <div className="row">
        <input
          aria-label={'New ' + name}
          placeholder="Add an item"
          value={text}
          onChange={(e) => set(e.target.value)}
        />
        <button
          type="button"
          aria-label="Add item"
          onClick={() => {
            if (text.trim()) {
              change([...rows, { id: id(), title: text.trim(), done: false }]);
              set('');
            }
          }}
        >
          <Plus />
        </button>
      </div>
    </section>
  );
}
export function putCheck(rows: Check[], r: Check) {
  return rows.map((v) => (v.id === r.id ? { ...v, done: !v.done } : v));
}
export function Search({ value, set }: { value: string; set: (value: string) => void }) {
  return (
    <input
      aria-label="Search"
      placeholder="Search"
      type="search"
      value={value}
      onChange={(e) => set(e.target.value)}
    />
  );
}
