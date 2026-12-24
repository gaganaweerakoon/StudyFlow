import { unlinkExamSubject } from './examSubjects';
import { SubjectAppearance } from './SubjectArt';
import { Button } from '../../components/ui/button';
import { LearningCollections } from './LearningCollections';
import { isPlannerBlock } from './model';
import { Picker } from './Picker';
import { Card } from '../../components/ui/card';
import { Clock3, Flag, BookMarked } from 'lucide-react';
import { useState } from 'react';
import { today, shift, freshTask, put, repeat, id, type Task } from './model';
import { usePhone, Editor, SubjectSelect, Checklist } from './shared';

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
  const [initial] = useState(t);
  const [days, interval] = useState(0),
    [count, times] = useState(4);
  const patch = (v: Partial<Task>) => set({ ...t, ...v });
  return (
    <Editor
      changed={days !== 0 || JSON.stringify(initial) !== JSON.stringify(t)}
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
  const { entry: { page } } = usePhone();
  return <LearningCollections key={page} goals={page === 'Goals'} />;
}
export function CollectionEditor() {
  const { entry, data, save } = usePhone();
  const subject = entry.page === 'Subject';
  const original = (subject ? data.subjects : data.goals).find(
    (x) => x.id === entry.id,
  );
  const [illustration, chooseDesign] = useState(
    original && 'topics' in original ? original.illustration : undefined,
  );
  const [v, set] = useState(() => ({
    title: '',
    id: id(),
    color: '#4f46e5',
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
  const { title, subject: link, deadline, color } = v;
  function remove() {
    if (subject) {
      const unlink = <T extends { subject: string }>(x: T) =>
        x.subject === v.id ? { ...x, subject: '' } : x;
      save({
        subjects: data.subjects.filter((s) => s.id !== v.id),
        tasks: data.tasks.map(unlink),
        goals: data.goals.map(unlink),
        exams: data.exams.map((exam) => unlinkExamSubject(exam, v.id)),
        notes: data.notes.map(unlink),
        decks: data.decks.map(unlink),
        quizzes: data.quizzes.map(unlink),
        logs: data.logs.map(unlink),
        draft: data.draft && unlink(data.draft),
        timer: data.timer && unlink(data.timer),
      });
    } else
      save({
        goals: data.goals.filter((g) => g.id !== v.id),
        tasks: data.tasks.map((t) => (t.goal === v.id ? { ...t, goal: '' } : t)),
      });
  }
  return (
    <Editor
      label={subject ? 'Save subject' : original ? 'Save goal' : 'Create goal'}
      remove={original ? remove : undefined}
      submit={() => {
        const base = { id: v.id, title, subject: link };
        if (subject) save({ subjects: put(data.subjects, { id: v.id, title, color, illustration, topics: rows }) });
        else save({ goals: put(data.goals, { ...base, deadline, milestones: rows }) });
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
      {!subject && (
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
      <Checklist rows={rows} change={change} name={subject ? 'Syllabus' : 'Milestones'} />
    </Editor>
  );
}
