import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Search as Lens, Inbox } from 'lucide-react';
import { Picker } from './Picker';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Check as Tick, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { id, type Data, type Check, type Task } from './model';

export const titles = {
  Today: 'Today',
  Plan: 'Planner',
  Focus: 'Focus timer',
  Study: 'Study',
  Lab: 'Study lab',
  Find: 'Search workspace',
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
export type CommitChange = [patch: Partial<Data>, restore?: false] | [snapshot: Data, restore: true];
interface Context {
  exchange: ReturnType<typeof import('./Exchange').useLanExchange>;
  data: Data;
  commit: (source: Data, ...change: CommitChange) => Promise<boolean>;
  save: (patch: Partial<Data>, restore?: boolean) => void;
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
    <Button variant="ghost" className="link" onClick={() => go(to)}>
      <span className="symbol">
        <Icon size={22} />
      </span>
      <span className="grow">
        {children || titles[to]}
        {hint && <small>{hint}</small>}
      </span>
      <ChevronRight size={18} />
    </Button>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <Card className="ws-empty">
      <Inbox size={24} />
      {children}
    </Card>
  );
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
        <button onClick={() => more(limit + 30)}>
          {moreLabel} ({items.length - limit})
        </button>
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
      <Picker value={value} onValueChange={(picked) => onChange(picked)}>
        <option value="">General</option>
        {data.subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </Picker>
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
  changed,
  disabled,
}: {
  children: ReactNode;
  submit: () => void;
  remove?: () => void;
  label?: string;
  changed?: boolean;
  disabled?: boolean;
}) {
  const { back, entry } = usePhone();
  const [interacted, set] = useState(false);
  const dirty = changed ?? interacted;
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const confirmation = useRef<HTMLDialogElement>(null);
  const deleteButton = remove && (
    <button
      type="button"
      className="danger"
      onClick={(event) => {
        event.stopPropagation();
        confirmation.current?.showModal();
      }}
    >
      <Trash2 size={18} />
      Delete
    </button>
  );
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
        if (disabled) return;
        submit();
        back();
      }}
    >
      {entry.page === 'Task' || entry.page === 'Exam' || entry.page === 'Record' ? children : <Card className="ws-form">{children}</Card>}
      <div className="save">
        {deleteButton}
        {entry.page === 'Task' ? (
          <button className="primary">{label}</button>
        ) : (
          <Button type="submit" disabled={disabled} className="primary">
            <Tick />
            {label}
          </Button>
        )}
      </div>
      {remove && (
        <dialog
          className="editor-confirm"
          ref={confirmation}
          aria-label="Confirm deletion"
          onClick={(e) => e.stopPropagation()}
        >
          <h2>{entry.page === 'Subject' ? 'Delete subject?' : entry.page === 'Goal' ? 'Delete goal?' : entry.page === 'Exam' ? 'Delete exam?'  : entry.page === 'Record' ? 'Delete session?' : 'Delete this item?'}</h2>
          <p>
            {entry.page === 'Subject'
              ? 'The subject and its syllabus will be deleted. Linked items will be kept without a subject.'
              : entry.page === 'Goal'
                ? 'The goal and its milestones will be deleted. Linked tasks will be kept.'
                : entry.page === 'Exam' ? 'This removes the exam and its result from your planner. Subject tasks will be kept.' : 'This cannot be undone.'}
          </p>
          <div>
            <button type="button" onClick={() => confirmation.current?.close()}>Cancel</button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                confirmation.current?.close();
                remove();
                back();
              }}
            >
              Delete
            </button>
          </div>
        </dialog>
      )}
    </form>
  );
}
// Restored topics and milestones can share an ID. Keep each row distinct
// across filtering and grouping without changing IDs used by a paired PC.
export function checkKeys(rows: Check[]) {
  return new Map(rows.map((row, index) => [row, index + ':' + row.id]));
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
  const [query, search] = useState('');
  const [editing, edit] = useState('');
  const keys = checkKeys(rows);
  const matches = rows.filter((r) =>
    [r.title, r.unit, r.chapter].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  function add() {
    if (!text.trim()) return;
    change([...rows, { id: id(), title: text.trim(), done: false }]);
    set('');
    search('');
  }
  return (
    <section className="ws-checklist">
      <div className="ws-bar">
        <h2>{name}</h2>
        <span className="ws-count">
          {rows.filter((r) => r.done).length} / {rows.length}
        </span>
      </div>
      <div className="row">
        <input
          aria-label={'New ' + name}
          placeholder="Add an item"
          value={text}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button
          type="button"
          className="primary"
          aria-label="Add item"
          disabled={!text.trim()}
          onClick={add}
        >
          <Plus />
        </Button>
      </div>
      {(rows.length > 7 || query) && <Search value={query} set={search} />}
      {query && !matches.length && <small>No matching items.</small>}
      <div className="ws-items">
        {matches.map((r) => {
          const key = keys.get(r)!;
          const patch = (partial: Partial<Check>) =>
            change(rows.map((row) => (row === r ? { ...row, ...partial } : row)));
          return (
            <div key={key}>
              <div className="ws-line">
                <button type="button" aria-pressed={r.done} onClick={() => change(putCheck(rows, r))}>
                  <span>{r.done && <Tick />}</span>
                  {r.title}
                </button>
                {name === 'Syllabus' && (
                  <Button
                    type="button"
                    aria-label={'Organize ' + r.title}
                    aria-expanded={editing === key}
                    onClick={() => edit(editing === key ? '' : key)}
                  >
                    <ChevronRight />
                  </Button>
                )}
                <Button
                  type="button"
                  aria-label={'Remove ' + r.title}
                  onClick={() => {
                    edit('');
                    change(rows.filter((v) => v !== r));
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
              {editing === key && (
                <div className="ws-fields">
                  {(['unit', 'chapter'] as const).map((k) => (
                    <label key={k}>
                      {k === 'unit' ? 'Unit' : 'Chapter'}
                      <input value={r[k] ?? ''} onChange={(e) => patch({ [k]: e.target.value })} />
                    </label>
                  ))}
                  <label>
                    Confidence
                    <Picker
                      value={r.confidence ?? 3}
                      onValueChange={(picked) => patch({ confidence: +picked })}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </Picker>
                  </label>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
export function putCheck(rows: Check[], r: Check) {
  return rows.map((v) => (v === r ? { ...v, done: !v.done } : v));
}
export function Search({ value, set, label = 'Search' }: { label?: string; value: string; set: (value: string) => void }) {
  return (
    <label className="ws-search">
      <Lens size={17} />
      <input
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
        aria-label={label}
        placeholder={label}
        type="search"
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
