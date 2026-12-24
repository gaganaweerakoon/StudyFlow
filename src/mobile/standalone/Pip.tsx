import { useDateLocale } from './dateLocale';
import { profileNames } from './model';
import { isPlannerBlock } from './model';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  ShieldCheck,
  FileText,
  ClipboardList,
  BarChart3,
  BookOpen,
  History,
  ListPlus,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { AskOnline } from './Online';
import { PipMark } from './PipMark';
import { usePhone } from './shared';
import { id, freshTask, put, today, duration, pretty, dateAt } from './model';
import pipReading from './pip-reading.svg';

const quickCommands = [
  {
    label: 'What’s next?',
    short: 'What’s next?',
    ask: 'What’s next?',
    icon: CalendarDays,
    tone: 'purple',
  },
  {
    label: 'Upcoming deadlines',
    short: 'Deadlines',
    ask: 'Upcoming deadlines',
    icon: ClipboardList,
    tone: 'orange',
  },
  {
    label: 'Focus progress',
    short: 'Progress',
    ask: 'My progress',
    icon: BarChart3,
    tone: 'green',
  },
] as const;

function Reply({ text }: { text: string }) {
  const locale = useDateLocale();
  const lines = text.split('\n');
  return (
    <div className="pip-answer">
      {lines.map((line, i) => {
        const match = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))? · (.+)$/.exec(
          line,
        );
        if (!match) return <p key={i}>{line}</p>;
        const [, date, time, title] = match;
        return (
          <div className="pip-result" key={i}>
            <time dateTime={date}>
              {time ||
                dateAt(date).toLocaleDateString(locale, {
                  month: 'short',
                  day: 'numeric',
                })}
            </time>
            <span>
              {title}
              {time && date !== today() && <small>{pretty(date, locale)}</small>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function Pip() {
  const locale = useDateLocale();
  const { data, entry, save, go, now } = usePhone();
  const [text, set] = useState('');
  const last = useRef<HTMLDivElement>(null);

  const chat = data.chats.find((c) => c.id === entry.id);
  useEffect(() => {
    if (chat?.messages.length && !last.current?.closest('main')?.hidden)
      last.current?.scrollIntoView({ block: 'end' });
  }, [chat?.messages.length]);
  function send(input: string) {
    const ask = input.trim();
    if (!ask || /^add task:$/i.test(ask)) return;
    const match = /^(?:add|create) (?:a )?task[: ]+(.+)/i.exec(ask);
    const proposal =
      match && match[1].trim() ? freshTask(match[1].trim()) : undefined;
    const upcoming = data.tasks
      .filter((t) => !isPlannerBlock(t) && !t.done)
      .sort((a, b) =>
        (a.date + (a.time || '24')).localeCompare(b.date + (b.time || '24')),
      );
    const exams = data.exams
      .filter((exam) => exam.date >= today())
      .sort((a, b) =>
        (a.date + (a.time || '24')).localeCompare(b.date + (b.time || '24')),
      );
    const deadlines = [
      ...upcoming.map((task) => ({
        date: task.date,
        title: 'Task · ' + task.title,
      })),
      ...exams.map((exam) => ({
        date: exam.date,
        title: 'Exam · ' + exam.title,
      })),
      ...data.goals
        .filter(
          (goal) =>
            goal.deadline >= today() &&
            (!goal.milestones.length ||
              goal.milestones.some((item) => !item.done)),
        )
        .map((goal) => ({
          date: goal.deadline,
          title: 'Goal · ' + goal.title,
        })),
    ]
      .filter((item) => item.date >= today())
      .sort((a, b) => a.date.localeCompare(b.date));
    const isToday = /today|my day/i.test(ask);
    const agenda = isToday
      ? upcoming.filter((t) => !isPlannerBlock(t) && t.date === today())
      : /next/i.test(ask)
        ? upcoming.filter(
            (t) =>
              t.date > today() ||
              (t.date === today() &&
                (!t.time ||
                  Date.parse(t.date + 'T' + t.time) + t.minutes * 60000 > now)),
          )
        : upcoming;
    const focused = data.logs
      .filter((l) => l.date === today())
      .reduce((sum, l) => sum + l.ms, 0);
    const planned = data.tasks.filter((t) => !isPlannerBlock(t) && t.date === today());
    const progress = [
      focused
        ? 'Focus time today: ' + duration(focused) + '.'
        : 'No focus time recorded today.',
      planned.length
        ? 'You’ve completed ' +
          planned.filter((t) => t.done).length +
          ' of ' +
          planned.length +
          ' tasks scheduled for today.'
        : 'No tasks scheduled for today.',
    ].join(' ');
    const reply = proposal
      ? 'Review this task before adding it.'
      : /deadline|exam/i.test(ask)
        ? deadlines
            .slice(0, 5)
            .map(({ date, title }) => date + ' · ' + title)
            .join('\n') || 'No upcoming deadlines in your workspace.'
        : /progress|focus|studied/i.test(ask)
          ? progress
          : /next|agenda|plan|tasks|my day|today/i.test(ask)
            ? agenda
                .slice(0, 5)
                .map((t) =>
                  t.date
                    ? [t.date + (t.time ? ' ' + t.time : ''), t.title].join(
                        ' · ',
                      )
                    : t.title,
                )
                .join('\n') ||
              (isToday
                ? 'No open tasks for today.'
                : /next/i.test(ask)
                  ? 'No upcoming tasks scheduled.'
                  : 'No open tasks. Try “Add task: Read chapter 1”.')
            : 'I can list your next tasks and deadlines, summarize focus progress, or suggest a task. Type “Add task: ” followed by its title.';
    const tone = data.preferences?.tone;
    const response =
      tone === 'Formal and precise'
        ? 'Study summary · ' + today() + '\n' + reply
        : tone === 'Warm and encouraging'
          ? 'Let’s take it one step at a time. ' + reply
          : tone === 'Direct and concise'
            ? reply.split('Try “')[0]
            : reply;
    const conversation = chat ?? {
      id: id(),
      title: 'New conversation',
      messages: [],
    };
    const next = {
      ...conversation,
      title: conversation.messages.length
        ? conversation.title
        : ask.slice(0, 80),
      messages: [...conversation.messages, { ask, reply: response, proposal }],
    };
    save({ chats: [next, ...data.chats.filter((c) => c.id !== next.id)] });
    if (input === text) set('');
    if (!chat) go('Chat', next.id);
  }
  const openToday = data.tasks.filter(
    (t) => !isPlannerBlock(t) && t.date === today() && !t.done,
  ).length;
  const due = data.cards.filter(
    (c) => !c.nextReviewDate || c.nextReviewDate <= today(),
  ).length;
  const name = profileNames(data.preferences).firstName.trim() || 'there';
  const input = useRef<HTMLTextAreaElement>(null);
  const recent = data.chats.find((c) => c.messages.length);
  return (
    <div className="phone-pip pip-page">
      <div
        className="pip-chat-feed"
        role="log"
        aria-label="Conversation with Pip"
      >
        {!chat?.messages.length ? (
          <div className="pip-start">
            <Card className="pip-cover">
              <img src={pipReading} alt="" />
              <div>
                <h2>Hi, {name}!</h2>
                <p>
                  {openToday
                    ? openToday +
                      (openToday === 1 ? ' task left' : ' tasks left') +
                      ' today'
                    : 'All clear today'}
                </p>
                <Button
                  type="button"
                  onClick={() => send('What’s on my agenda today?')}
                >
                  <CalendarDays />
                  My day
                </Button>
              </div>
            </Card>
            <Card className="pip-ask">
              <h2>Ask Pip</h2>
              {quickCommands.map(({ label, ask, icon: Icon, tone }) => (
                <Button
                  variant="ghost"
                  key={label}
                  type="button"
                  onClick={() => send(ask)}
                >
                  <span className="pip-action-icon" data-tone={tone}>
                    <Icon />
                  </span>
                  {label}
                  <ArrowUpRight />
                </Button>
              ))}
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  if (!/^(add|create) (a )?task[: ]/i.test(text.trimStart()))
                    set('Add task: ' + text.trimStart());
                  input.current?.focus();
                }}
              >
                <span className="pip-action-icon" data-tone="blue">
                  <ListPlus />
                </span>
                Add a task
                <ArrowUpRight />
              </Button>
            </Card>
            <div className="pip-library">
              <Button variant="outline" onClick={() => go('Notes')}>
                <span className="pip-action-icon">
                  <FileText />
                </span>
                <span>
                  Notes<small>{data.notes.length} saved</small>
                </span>
              </Button>
              <Button variant="outline" onClick={() => go('Study')}>
                <span className="pip-action-icon" data-tone="green">
                  <BookOpen />
                </span>
                <span>
                  Study tools
                  <small>
                    {due} {due === 1 ? 'card' : 'cards'} due
                  </small>
                </span>
              </Button>
            </div>
            {recent && (
              <Button
                className="pip-recent"
                variant="ghost"
                onClick={() => go('Chat', recent.id)}
              >
                <History />
                <span>
                  <small>Continue chat</small>
                  {recent.title}
                </span>
                <ChevronRight />
              </Button>
            )}
          </div>
        ) : (
          chat.messages.map((m, i) => (
            <div className="pip-turn" key={i}>
              <p className="pip-user-text">
                <span className="sr-only">You: </span>
                {m.ask}
              </p>
              <Card className="pip-response">
                <h2>
                  <PipMark />
                  Pip
                </h2>
                <Reply text={m.reply} />
                {m.proposal && (
                  <div className="pip-proposal">
                    <h3>{m.proposal.title}</h3>
                    <p>
                      {pretty(m.proposal.date, locale)} · {m.proposal.minutes} min
                    </p>
                    {m.decision ? (
                      <small>
                        {m.decision === 'applied'
                          ? 'Task added'
                          : 'Suggestion dismissed'}
                      </small>
                    ) : (
                      <div className="wrap">
                        {(['applied', 'dismissed'] as const).map((decision) => (
                          <button
                            key={decision}
                            className={
                              decision === 'applied' ? 'primary' : undefined
                            }
                            onClick={() => {
                              const proposal = m.proposal!;
                              const existing = data.tasks.some(
                                (t) => t.id === proposal.id,
                              );
                              save({
                                tasks:
                                  decision === 'applied' && !existing
                                    ? [proposal, ...data.tasks]
                                    : data.tasks,
                                chats: put(data.chats, {
                                  ...chat,
                                  messages: chat.messages.map((row, index) =>
                                    index === i ? { ...row, decision } : row,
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
                  </div>
                )}
              </Card>
            </div>
          ))
        )}
        <div ref={last} />
      </div>
      {chat && (
        <div className="pip-followups" aria-label="Quick questions">
          {quickCommands.map(({ ask, short }) => (
            <Button key={ask} variant="outline" onClick={() => send(ask)}>
              {short}
            </Button>
          ))}
        </div>
      )}
      <AskOnline text={text} />
      <form
        className="pip-composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <textarea
          aria-label="Message Pip"
          ref={input}
          placeholder="Message Pip…"
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              window.matchMedia('(pointer:fine)').matches
            ) {
              event.preventDefault();
              send(text);
            }
          }}
          value={text}
          onChange={(e) => set(e.target.value)}
          rows={1}
          maxLength={4000}
        />
        <span className="pip-device" title="Local only">
          <ShieldCheck size={17} aria-label="Local only" />
        </span>
        <Button
          type="submit"
          className="primary"
          aria-label="Send"
          disabled={!text.trim() || /^add task:$/i.test(text.trim())}
        >
          <ArrowUp size={19} />
        </Button>
      </form>
    </div>
  );
}
