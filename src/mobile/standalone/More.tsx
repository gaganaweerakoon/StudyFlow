import { useEffect, useState } from 'react';
import {
  MessagesSquare,
  BarChart3,
  Award,
  Settings as Gear,
  BookOpen,
  ClipboardList,
  GraduationCap,
  Target,
  NotebookPen,
  Layers,
  FileCheck2,
  Info,
  History,
} from 'lucide-react';
import { usePhone, Link, List } from './shared';
import { themes, empty, id, freshTask, put, today, duration, type Data } from './model';
import { backup, restore } from './storage';

export function Hub() {
  const { data, entry } = usePhone();
  const due = data.cards.filter((c) => !c.nextReviewDate || c.nextReviewDate <= today()).length;
  return entry.page === 'Study' ? (
    <>
      <Link
        to="Notes"
        icon={NotebookPen}
        hint={data.draft ? 'Resume your draft' : 'Read, write and annotate'}
      />
      <Link to="Flashcards" icon={Layers} hint={due + ' cards due'} />
      <Link
        to="Practice"
        icon={FileCheck2}
        hint={
          data.quizzes.some((t) => t.answers.length)
            ? 'Resume a test'
            : 'Create a test or review results'
        }
      />
      <Link to="Subjects" icon={BookOpen} hint="Syllabus and progress" />
      <Link to="Pip" icon={MessagesSquare} />
    </>
  ) : (
    <>
      <h2>Progress</h2>
      <Link to="Analytics" icon={BarChart3} />
      <Link to="History" icon={History} />
      <Link to="Achievements" icon={Award} />
      <h2>Workspace</h2>
      <Link to="Pip" icon={MessagesSquare} />
      <Link to="Settings" icon={Gear} hint="Appearance, backups and updates" />
      <h2>Planning</h2>
      <Link to="Tasks" icon={ClipboardList} />
      <Link to="Subjects" icon={BookOpen} />
      <Link to="Goals" icon={Target} />
      <Link to="Exams" icon={GraduationCap} />
    </>
  );
}
declare global {
  interface Window {
    PhoneFiles?: { exportBackup: (json: string) => void };
  }
}
export function Settings() {
  const { data, save, go } = usePhone();
  const [status, report] = useState(''),
    [pending, review] = useState<Data>();
  useEffect(() => {
    const done = (e: Event) => report((e as CustomEvent).detail.message);
    window.addEventListener('backup-result', done);
    return () => window.removeEventListener('backup-result', done);
  }, []);
  async function download() {
    try {
      const raw = await backup(data);
      if (window.PhoneFiles) {
        window.PhoneFiles.exportBackup(raw);
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      a.download = 'StudyFlow-' + today() + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch {
      report('Could not prepare a backup. Check storage and try again.');
    }
  }
  return (
    <>
      <Link to="Updates" icon={Info} />
      <h2>Appearance</h2>
      <label>
        Theme
        <select value={data.theme} onChange={(e) => save({ theme: e.target.value as Data['theme'] })}>
          {themes.map((t) => (
            <option key={t} value={t}>
              {t[0].toUpperCase() + t.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Text size
        <select value={data.scale} onChange={(e) => save({ scale: +e.target.value })}>
          {[1, 1.15, 1.3, 1.5].map((s) => (
            <option value={s} key={s}>
              {Math.round(s * 100)}%
            </option>
          ))}
        </select>
      </label>
      <label>
        Break length
        <select value={data.breakMinutes} onChange={(e) => save({ breakMinutes: +e.target.value })}>
          {[...new Set([5, 10, 15, 20, data.breakMinutes])].map((s) => (
            <option key={s} value={s}>
              {s} min
            </option>
          ))}
        </select>
      </label>
      <section>
        <h2>Local data</h2>
        <p>
          {data.tasks.length} tasks · {data.notes.length} notes · {data.logs.length} sessions
        </p>
        <small>
          Backups include private notes, files and conversations in plain text. Keep them somewhere safe.
        </small>
        <button onClick={download}>Export backup</button>
        <label>
          Restore phone backup
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              report('');
              review(undefined);
              if (file)
                try {
                  review(restore(await file.text()));
                } catch {
                  report('Cannot read this phone backup. Your data was left intact.');
                }
            }}
          />
        </label>
        {pending && (
          <section>
            <h3>Review backup</h3>
            <p>
              {pending.tasks.length} tasks · {pending.notes.length} notes · {pending.logs.length}{' '}
              sessions
            </p>
            <button onClick={() => review(undefined)}>Cancel</button>
            <button
              className="danger"
              onClick={() => {
                if (confirm('Replace all current phone data and any running timer with this backup?')) {
                  save(pending);
                  review(undefined);
                  go('Today');
                }
              }}
            >
              Replace local data
            </button>
          </section>
        )}
        {status && <p role="status">{status}</p>}
        <button
          className="danger"
          onClick={() => {
            if (
              confirm('Erase all standalone data, including files, chats and any timer?') &&
              confirm('This cannot be undone. Erase this workspace?')
            ) {
              save(empty());
              go('Today');
            }
          }}
        >
          Erase workspace
        </button>
      </section>
    </>
  );
}

export function Pip() {
  const { data, entry, save, go, back } = usePhone();
  const [text, set] = useState('');
  const chat = data.chats.find((c) => c.id === entry.id);
  if (!chat)
    return (
      <>
        <p>
          Local assistant · conversations stay on this device. Online AI is unavailable in this edition.
        </p>
        <button
          className="primary"
          onClick={() => {
            const c = { id: id(), title: 'New conversation', messages: [] };
            save({ chats: [c, ...data.chats] });
            go('Chat', c.id);
          }}
        >
          New conversation
        </button>
        <List
          items={data.chats}
          render={(c) => (
            <button key={c.id} onClick={() => go('Chat', c.id)}>
              {c.title}
            </button>
          )}
        />
      </>
    );
  function send(ask: string) {
    if (!chat || !ask.trim()) return;
    const match = /^(?:add|create) (?:a )?task[: ]+(.+)/i.exec(ask.trim());
    const proposal = match && match[1].trim() ? freshTask(match[1].trim()) : undefined;
    const upcoming = data.tasks
      .filter((t) => !t.done)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const reply = proposal
      ? 'Review this task before adding it.'
      : /progress|focus|studied/i.test(ask)
        ? 'Today you focused for ' +
          duration(data.logs.filter((l) => l.date === today()).reduce((n, l) => n + l.ms, 0)) +
          '. You have ' +
          upcoming.length +
          ' open tasks.'
        : /next|agenda|plan|tasks/i.test(ask)
          ? upcoming
              .slice(0, 5)
              .map((t) => t.date + ' ' + t.time + ' · ' + t.title)
              .join('\n') || 'No open tasks. Try “Add task: Read chapter 1”.'
          : 'I can show your next tasks, summarize focus progress or suggest a task. Type “Add task: ” followed by its title.';
    save({
      chats: put(data.chats, {
        ...chat,
        title: chat.messages.length ? chat.title : ask.slice(0, 80),
        messages: [...chat.messages, { ask, reply, proposal }],
      }),
    });
    set('');
  }
  return (
    <>
      <small>Offline commands · ask about your plan or add a task.</small>
      <div className="wrap">
        {['What’s next?', 'My progress', 'Add task: '].map((s) => (
          <button key={s} onClick={() => (s.startsWith('Add') ? set(s) : send(s))}>
            {s}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <label>
          Message Pip
          <input value={text} onChange={(e) => set(e.target.value)} />
        </label>
        <button className="primary">Send</button>
      </form>
      {[...chat.messages].reverse().map((m, i) => (
        <section key={i}>
          <strong>{m.ask}</strong>
          <p className="answer">{m.reply}</p>
          {m.proposal && (
            <>
              <h3>{m.proposal.title}</h3>
              <p>
                {m.proposal.date} · {m.proposal.minutes} min
              </p>
              {m.decision ? (
                <small>{m.decision}</small>
              ) : (
                <div className="wrap">
                  {(['applied', 'dismissed'] as const).map((decision) => (
                    <button
                      key={decision}
                      onClick={() => {
                        const proposal = m.proposal!;
                        if (decision === 'applied' && data.tasks.some((t) => t.id === proposal.id))
                          return;
                        save({
                          tasks: decision === 'applied' ? [proposal, ...data.tasks] : data.tasks,
                          chats: put(data.chats, {
                            ...chat,
                            messages: chat.messages.map((row) =>
                              row === m ? { ...row, decision } : row,
                            ),
                          }),
                        });
                      }}
                    >
                      {decision === 'applied' ? 'Apply task' : 'Dismiss'}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      ))}
      <button
        className="danger"
        onClick={() => {
          if (confirm('Delete this conversation?')) {
            save({ chats: data.chats.filter((c) => c !== chat) });
            back();
          }
        }}
      >
        Delete conversation
      </button>
    </>
  );
}
