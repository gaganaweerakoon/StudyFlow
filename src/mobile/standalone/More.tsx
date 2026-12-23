import {AskOnline} from './Online';
import { Lan } from './Lan';
import { Recovery } from './Recovery';
import { copies } from './storage';
import { Preferences } from './Preferences';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, CalendarDays, ChevronRight, Plus, ShieldCheck, FileText } from 'lucide-react';
import { PipMark } from './PipMark';
import pipReading from './pip-reading.svg';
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
import { defaults, themes, empty, id, freshTask, put, today, duration, type Data } from './model';
import { backup, restore } from './storage';
import { ReminderSettings } from './ReminderSettings';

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
      <Link to="Flashcards" icon={Layers} hint={due + (due === 1 ? ' card due' : ' cards due')} />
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
    PhoneFiles?: { exportSqlite?:(base64:string)=>void; exportBackup: (json: string) => void };
  }
}
function workspaceCounts(data: Data) {
  return [
    data.tasks.length + (data.tasks.length === 1 ? ' task' : ' tasks'),
    data.notes.length + (data.notes.length === 1 ? ' note' : ' notes'),
    data.logs.length + (data.logs.length === 1 ? ' session' : ' sessions'),
  ].join(' · ');
}
export function Settings() {
  const { data, save, commit, go, entry } = usePhone();
  const [tab,openTab]=useState(entry.id === 'appearance' ? 1 : entry.id === 'notifications' ? 2 : 0);
  const reviewPanel = useRef<HTMLElement>(null);
  const [status, report] = useState(''),
    [pending, review] = useState<Data>();
  useEffect(() => {
    if (pending && tab === 4) {
      reviewPanel.current?.focus({ preventScroll: true });
      reviewPanel.current?.scrollIntoView({ block: 'center' });
    }
  }, [pending, tab]);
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
      <label>Settings section<select aria-label="Settings section" value={tab} onChange={e=>openTab(e.target.selectedIndex)}>
      {['General','Appearance','Notifications','Pip','Data & Backup','Updates & About'].map((label,i)=><option value={i} key={label}>{label}</option>)}</select></label>
      {tab===0 && <>
      <Lan/>
      <h2>General</h2>
      <Preferences group="General"/>
      </>}
      {tab===1 && <>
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
      <div role="group" aria-label="UI size">
        <h3>UI size</h3>
        <div className="size-options">
          {([['Small', .9], ['Medium', 1], ['Large', 1.1]] as const).map(([label, scale]) =>
            <button key={label} aria-pressed={data.scale === scale} onClick={() => save({ scale })}>
              {label}{scale === 1 && <small>Default</small>}
            </button>)}
        </div>
        <label>Text size
          <select value={data.scale} onChange={e => save({scale: Number(e.target.value)})}>
            {[...new Set([.9,.95,1,1.05,1.1,1.15,1.2,1.25,1.3,1.5,data.scale])].map(s =>
              <option key={s} value={s}>{Math.round(s * 100)}%</option>)}
          </select>
        </label>
      </div>
      <Preferences group="Appearance"/>
      </>}
      {tab===2 && <>
      <h2>Notifications</h2>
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
      <ReminderSettings enabled={data.notifications} change={(notifications) => save({ notifications })} />
      <Preferences group="Notifications"/>
      </>}
      {tab===3 && <>
      <h2>Pip</h2>
      <Preferences group="Pip"/>
      </>}
      {tab===4 && <>
      <h2>Data &amp; Backup</h2>
      <section>
        <Recovery review={review} report={report}/>
        <h2>Local data</h2>
        <p>
          {workspaceCounts(data)}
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
          <section className="backup-review" ref={reviewPanel} tabIndex={-1} aria-label="Review backup">
            <h3>Review backup</h3>
            <p>
              {workspaceCounts(pending)}
            </p>
            <button onClick={() => review(undefined)}>Cancel</button>
            <button
              className="danger"
              onClick={async () => {
                if (confirm('Replace all current phone data and any running timer with this backup?')) {
                   report('Saving…');
                  try{await copies.add(data)}catch{report('Could not save a safety copy. Restore cancelled.');return}
                   report('');
                  if (!await commit(data, { ...pending,lan:undefined,preferences:pending.preferences, notifications: data.notifications },true)) {
                    report('Restore cancelled. Review the current workspace before trying again.');
                    return;
                  }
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
          onClick={async () => {
            if (
              confirm('Erase the active workspace, files, chats and timer? Local recovery copies are retained.') &&
              confirm('This cannot be undone. Erase this workspace?')
            ) {
              if (!await commit(data, {...empty(),lan:undefined,preferences:undefined},true)) return;
              go('Today');
            }
          }}
        >
          Erase workspace
        </button>
      </section>
      </>}
      {tab===5 && <>
      <h2>App information</h2>
      <Link to="Updates" icon={Info} />
      {window.DirectUpdates||(window.AndroidUpdates&&JSON.parse(window.AndroidUpdates.installed()).origin)?
        <label className="row"><input type="checkbox" checked={!!data.preferences?.autoUpdate} onChange={e=>save({preferences:{...(data.preferences??defaults),autoUpdate:e.target.checked}})}/>Automatic update checks</label>
        :<small>Automatic checks require a configured Android release feed. This preview has none.</small>}
      <details><summary>What’s New</summary>Compact layout, local profile, appearance and reminder preferences.</details>
      </>}
    </>
  );
}

const quickCommands = [
  { label: 'Agenda', ask: 'What’s next?', icon: CalendarDays, tone: 'purple' },
  { label: 'Deadlines', ask: 'Upcoming deadlines', icon: ClipboardList, tone: 'orange' },
  { label: 'Progress', ask: 'My progress', icon: BarChart3, tone: 'green' },
] as const;

function prettyPipDate() {
  return new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

export function Pip() {
  const { data, entry, save, go, back } = usePhone();
  const [text, set] = useState('');
  const last = useRef<HTMLDivElement>(null);
  const historyPanel = useRef<HTMLDetailsElement>(null);
  const chat = data.chats.find((c) => c.id === entry.id);
  useEffect(() => {
    if (chat?.messages.length && !last.current?.closest('main')?.hidden)
      last.current?.scrollIntoView({ block: 'end' });
  }, [chat?.messages.length]);
  function start() {
    if (historyPanel.current) historyPanel.current.open = false;
    const c = { id: id(), title: 'New conversation', messages: [] };
    save({ chats: [c, ...data.chats] });
    go('Chat', c.id);
  }
  function send(input: string) {
    const ask = input.trim();
    if (!ask) return;
    const match = /^(?:add|create) (?:a )?task[: ]+(.+)/i.exec(ask);
    const proposal = match && match[1].trim() ? freshTask(match[1].trim()) : undefined;
    const upcoming = data.tasks
      .filter((t) => !t.done)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const exams = data.exams
      .filter((exam) => exam.date >= today())
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const deadlines = [
      ...upcoming.map((task) => ({ date: task.date, title: 'Task · ' + task.title })),
      ...exams.map((exam) => ({ date: exam.date, title: 'Exam · ' + exam.title })),
      ...data.goals.filter((goal) => goal.deadline >= today() && (!goal.milestones.length || goal.milestones.some((item) => !item.done)))
        .map((goal) => ({ date: goal.deadline, title: 'Goal · ' + goal.title })),
    ].filter((item) => item.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
    const agenda = /today|my day/i.test(ask) ? upcoming.filter((task) => task.date === today()) : upcoming;
    const reply = proposal
      ? 'Review this task before adding it.'
      : /deadline|exam/i.test(ask)
        ? deadlines.slice(0, 5).map(({ date, title }) => date + ' · ' + title).join('\n') || 'No upcoming deadlines in your workspace.'
        : /progress|focus|studied/i.test(ask)
          ? 'Today you focused for ' +
            duration(data.logs.filter((l) => l.date === today()).reduce((n, l) => n + l.ms, 0)) +
            '. You have ' + upcoming.length + (upcoming.length === 1 ? ' open task.' : ' open tasks.')
          : /next|agenda|plan|tasks/i.test(ask)
            ? agenda.slice(0, 5).map((t) => [t.date + (t.time ? ' ' + t.time : ''), t.title].join(' · ')).join('\n') ||
              'No open tasks. Try “Add task: Read chapter 1”.'
            : 'I can list your next tasks and deadlines, summarize focus progress, or suggest a task. Type “Add task: ” followed by its title.';
    const tone=data.preferences?.tone;
    const response=tone==='Formal and precise' ? 'Study summary · '+today()+'\n'+reply : tone==='Warm and encouraging' ? 'Let’s take it one step at a time. '+reply : tone==='Direct and concise' ? reply.split('Try “')[0] : reply;
    const conversation = chat ?? { id: id(), title: 'New conversation', messages: [] };
    const next = {
      ...conversation,
      title: conversation.messages.length ? conversation.title : ask.slice(0, 80),
      messages: [...conversation.messages, { ask, reply:response, proposal }],
    };
    save({ chats: chat ? put(data.chats, next) : [next, ...data.chats] });
    set('');
    if (!chat) go('Chat', next.id);
  }
  return (
    <div className="phone-pip">
      <div className="pip-tools">
        <details ref={historyPanel}>
          <summary aria-label="Chat history"><History size={17} /></summary>
          <div className="pip-history-panel">
            <List
              items={data.chats}
              empty="No conversations yet."
              render={(conversation) => (
                <button key={conversation.id} onClick={() => {
                  if (historyPanel.current) historyPanel.current.open = false;
                  go('Chat', conversation.id);
                }}>
                  <span>{conversation.title}</span><ChevronRight size={16} />
                </button>
              )}
            />
            {chat && (
              <button className="danger" onClick={() => {
                if (confirm('Delete this conversation?')) {
                  save({ chats: data.chats.filter((item) => item.id !== chat.id) });
                  back();
                }
              }}>Delete conversation</button>
            )}
          </div>
        </details>
        <button className="pip-new" aria-label="New conversation" type="button" onClick={start}><Plus size={20} /></button>
      </div>
      <div className="pip-chat-feed" role="log" aria-label="Conversation with Pip">
        {!chat?.messages.length ? (
          <div className="pip-welcome">
            <div className="pip-hero">
              <img src={pipReading} alt="" />
              <div className="pip-hero-content">
                <small>{prettyPipDate()}</small>
                <h1>Ready to study?</h1>
                <button className="primary" type="button" onClick={() => send('What’s on my agenda today?')}>
                  <CalendarDays size={16} /> My day
                </button>
              </div>
            </div>
            <h2>Quick actions</h2>
            <div className="pip-shortcuts">
              {quickCommands.map(({ label, ask, icon: Icon, tone }) => (
                <button key={label} type="button" onClick={() => send(ask)}>
                  <span className="pip-action-icon" data-tone={tone}><Icon size={18} /></span>
                  {label}
                </button>
              ))}
              <button type="button" onClick={() => go('Study')}>
                <span className="pip-action-icon" data-tone="blue"><BookOpen size={18} /></span>
                Study tools
              </button>
            </div>
            <h2>Study materials</h2>
            <button className="pip-sources" type="button" onClick={() => go('Notes')}>
              <span className="pip-action-icon" data-tone="purple"><FileText size={18} /></span>
              <span><strong>Review sources</strong><small>Open your notes and PDFs</small></span>
            </button>
          </div>
        ) : (
          chat.messages.map((m, i) => (
            <div className="pip-turn" key={i}>
              <p className="pip-user-text"><span className="sr-only">You: </span>{m.ask}</p>
              <section className="pip-response">
                <h2><PipMark />Pip</h2>
                <p className="answer">{m.reply}</p>
                {m.proposal && (
                  <div className="pip-proposal">
                    <h3>{m.proposal.title}</h3>
                    <p>{m.proposal.date} · {m.proposal.minutes} min</p>
                    {m.decision ? (
                      <small>{m.decision === 'applied' ? 'Task added' : 'Suggestion dismissed'}</small>
                    ) : (
                      <div className="wrap">
                        {(['applied', 'dismissed'] as const).map((decision) => (
                          <button
                            key={decision}
                            className={decision === 'applied' ? 'primary' : undefined}
                            onClick={() => {
                              const proposal = m.proposal!;
                              const existing = data.tasks.some((t) => t.id === proposal.id);
                              save({
                                tasks: decision === 'applied' && !existing ? [proposal, ...data.tasks] : data.tasks,
                                chats: put(data.chats, {
                                  ...chat,
                                  messages: chat.messages.map((row, index) => index === i ? { ...row, decision } : row),
                                }),
                              });
                            }}
                          >
                            {decision === 'applied' ? 'Apply task' : 'Dismiss'}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          ))
        )}
        <div ref={last} />
      </div>
      <AskOnline text={text}/>
      <form className="pip-composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <textarea
          aria-label="Message Pip"
          placeholder="Ask Pip…"
          value={text}
          onChange={(e) => set(e.target.value)}
          rows={1}
          maxLength={4000}
        />
        <span className="pip-device" title="Local only"><ShieldCheck size={17} aria-label="Local only" /></span>
        <button className="primary" aria-label="Send" disabled={!text.trim()}><ArrowUp size={19} /></button>
      </form>
    </div>
  );
}
