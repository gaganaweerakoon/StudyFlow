import { SubjectAppearance } from './SubjectArt';
import { LibraryBar } from './WorkspaceUI';
import { Button } from '../../components/ui/button';
import { LearningCollections } from './LearningCollections';
import { Pencil, CalendarDays } from 'lucide-react';
import { isPlannerBlock } from './model';
import { Picker } from './Picker';
import { Card } from '../../components/ui/card';
import { Clock3, Flag, BookMarked } from 'lucide-react';
import { useState } from 'react';
import { pretty, today, shift, freshTask, put, repeat, id, type Task } from './model';
import { usePhone, Editor, Empty, SubjectSelect, SubjectName, Search, Checklist } from './shared';

export { Plan } from './Planner';
export function TaskEditor() {
  const { entry, data, save } = usePhone();
  const old = data.tasks.find((t) => t.id === entry.id);
  const [t, set] = useState(
    () =>
      old || {
        ...freshTask('', entry.parent),
        ...(entry.parent ? { id: 'event:' + id() } : {}),
        time: entry.parent ? '09:00' : '',
      },
  );
  const [days, interval] = useState(0),
    [count, times] = useState(4);
  const patch = (v: Partial<Task>) => set({ ...t, ...v });
  return (
    <Editor
      label={isPlannerBlock(t) ? 'Save block' : 'Save task'}
      submit={() =>
        save({ tasks: old ? put(data.tasks, t) : [...repeat(t, days ? count : 1, days), ...data.tasks] })
      }
      remove={old ? () => save({ tasks: data.tasks.filter((v) => v.id !== t.id) }) : undefined}
    >
      <Card className="edit-panel">
        <label>
          {isPlannerBlock(t) ? 'Block name' : 'Task name'}
          <input
            required
            pattern=".*\S.*"
            placeholder="What do you need to do?"
            value={t.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <fieldset>
          <legend>Priority</legend>
          <div className="priority-options">
            {(['Low', 'Normal', 'High'] as const).map((level) => (
              <button
                key={level}
                type="button"
                data-level={level}
                aria-pressed={level === t.priority}
                onClick={() => patch({ priority: level })}
              >
                <Flag size="1em" fill={level === t.priority ? 'currentColor' : 'none'} />
                {level}
              </button>
            ))}
          </div>
        </fieldset>
      </Card>
      <Card className="edit-panel">
        <h2>
          <Clock3 />
          {t.id.startsWith('event:') ? 'Planner block' : 'Schedule'}
        </h2>
        <div className="edit-grid">
          <label>
            Date
            <input
              type="date"
              required={t.id.startsWith('event:') || !!days || !!t.time}
              value={t.date}
              onChange={(e) => patch({ date: e.target.value })}
            />
          </label>
          <label>
            Minutes
            <input
              type="number"
              inputMode="numeric"
              required
              min={1}
              max={600}
              value={t.minutes || ''}
              onChange={(e) => patch({ minutes: +e.target.value })}
            />
          </label>
          <label>
            Start time{!t.id.startsWith('event:') && <small> (optional)</small>}
            <input
              type="time"
              required={t.id.startsWith('event:')}
              value={t.time}
              onChange={(e) => patch({ time: e.target.value })}
            />
          </label>
          {!old ? (
            <label>
              Repeat
              <Picker value={days} onValueChange={(value) => interval(+value)}>
                <option value={0}>Once</option>
                <option value={1}>Daily</option>
                <option value={7}>Weekly</option>
              </Picker>
            </label>
          ) : (
            <label className="edit-check">
              <input
                type="checkbox"
                checked={t.done}
                onChange={(e) => patch({ done: e.target.checked })}
              />
              Completed
            </label>
          )}
        </div>
        {!!days && (
          <label>
            Total occurrences
            <input
              type="number"
              inputMode="numeric"
              required
              min={2}
              max={52}
              value={count || ''}
              onChange={(e) => times(+e.target.value)}
            />
          </label>
        )}
        {old?.series && <small>Changes affect this occurrence only.</small>}
      </Card>
      <Card className="edit-panel">
        <h2>
          <BookMarked />
          Study details
        </h2>
        <SubjectSelect value={t.subject} onChange={(subject) => patch({ subject })} />
        <label>
          Goal
          <Picker value={t.goal} onValueChange={(goal) => patch({ goal })}>
            <option value="">None</option>
            {data.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </Picker>
        </label>
        <label>
          Details
          <textarea
            rows={3}
            placeholder="Notes, links or instructions"
            value={t.details}
            onChange={(e) => patch({ details: e.target.value })}
          />
        </label>
      </Card>
    </Editor>
  );
}
export function Collections() {
  const {
    entry: { page },
    data,
    go,
  } = usePhone();
  const [query, search] = useState('');
  if (page !== 'Exams') return <LearningCollections key={page} goals={page === 'Goals'} />;
  const items = [...data.exams].sort((a, b) => a.date.localeCompare(b.date));
  const filtered = items.filter((v) => v.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <LibraryBar label="Exams" count={items.length} add="Add exam" open={() => go('Exam')} />
      {!items.length && <Empty>Add an exam date to your planner.</Empty>}
      {items.length > 6 && <Search value={query} set={search} />}
      {!!items.length && !filtered.length && <Empty>No matches.</Empty>}
      {filtered.map((v) => (
        <Card className="ws-collection" key={v.id}>
          <div className="ws-bar">
            <h2>{v.title}</h2>
            <Button
              variant="ghost"
              className="ws-edit"
              aria-label={'Edit exam ' + v.title}
              onClick={() => go('Exam', v.id)}
            >
              <Pencil />
            </Button>
          </div>
          <SubjectName value={v.subject} />
          <p className="ws-when">
            <CalendarDays size={16} />
            {[pretty(v.date) + ', ' + v.date.slice(0, 4), v.time, v.room].filter(Boolean).join(' · ')}
          </p>
          <small>{v.grade ? 'Result · ' + v.grade : 'Result pending'}</small>
        </Card>
      ))}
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
  const [illustration, chooseDesign] = useState(
    original && 'topics' in original ? original.illustration : undefined,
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
      label={subject ? 'Save subject' : goal ? (original ? 'Save goal' : 'Create goal') : undefined}
      remove={original ? remove : undefined}
      submit={() => {
        const base = { id: v.id, title, subject: link };
        if (subject) save({ subjects: put(data.subjects, { id: v.id, title, color, illustration, topics: rows }) });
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
        <SubjectAppearance
          title={title}
          color={color}
          illustration={illustration}
          onColor={(color) => set({ ...v, color })}
          onDesign={chooseDesign}
        />
      ) : (
        <SubjectSelect value={link} onChange={(subject) => set({ ...v, subject })} />
      )}
      {goal && (
        <>
          <label>
            Deadline
            <input
              type="date"
              value={deadline}
              onChange={(e) => set({ ...v, deadline: e.target.value })}
            />
          </label>
          <div className="goal-dates" role="group" aria-label="Quick deadline">
            {[
              ['Today', today()],
              ['In a week', shift(today(), 7)],
              ['No deadline', ''],
            ].map(([name, day]) => (
              <Button
                key={name}
                type="button"
                variant="outline"
                aria-pressed={deadline === day}
                onClick={() => set({ ...v, deadline: day })}
              >
                {name}
              </Button>
            ))}
          </div>
        </>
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
