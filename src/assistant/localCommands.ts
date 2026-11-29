import type { TaskItem } from '../types/studyflow';
import { filterAndSortTasks, OPEN_DUE_SCOPES, type OpenDueScope } from '../utils/studyLogic';

const dueOptions = {
  today: 'due-today',
  overdue: 'overdue',
  tomorrow: 'tomorrow',
  'this-week': 'this-week',
} satisfies Record<string, OpenDueScope>;

export const localCommands = {
  due: 'Show open task deadlines. Defaults to today.',
  help: 'Show available commands and examples.',
};

export function isLocalCommand(text: string): boolean {
  const name = text.trim().match(/^\/([a-z]+)(?=\s|$)/i)?.[1]?.toLowerCase();
  return Boolean(name && Object.hasOwn(localCommands, name));
}

export function runLocalCommand(prompt: string, tasks: TaskItem[], todayIso: string) {
  const [command, ...args] = prompt.trim().toLowerCase().split(/\s+/);
  if (command === '/help') {
    return { text: Object.entries(localCommands).map(([name, description]) =>
      '/' + name + ' — ' + description).join('\n') +
      '\n\nExamples\n/due overdue\n/due tomorrow\n/due this-week' };
  }
  if (command !== '/due') return null;

  const filter = args.join('-') || 'today';
  if (!Object.hasOwn(dueOptions, filter)) {
    return { error: 'Select Today, Overdue, Tomorrow, or This week. For example, /due tomorrow.' };
  }

  const scope = dueOptions[filter as keyof typeof dueOptions];
  const matches = filterAndSortTasks(tasks, { scope, todayIso });
  const rows = matches.slice(0, 10);
  const heading = `Open tasks · ${OPEN_DUE_SCOPES[scope]} · ${matches.length}`;
  const summary = matches.length > rows.length ? `\nShowing ${rows.length} of ${matches.length}` : '';
  return {
    scope,
    text: [heading + summary, ...rows.map(task => `• ${task.title} (${task.dueDate})`)].join('\n'),
  };
}
