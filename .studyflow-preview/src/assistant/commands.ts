import type { ChapterItem, NavRoute, Subject, TaskItem, StudySession, UnitItem } from '../types/studyflow';
import { filterAndSortTasks, OPEN_DUE_SCOPES, type TaskScope } from '../utils/studyLogic';
import { formatChapterTitle, formatUnitTitle, groupedChapters, isChapterArchived, matchesSyllabusScope, type SyllabusScope } from '../utils/syllabusHierarchy';
import type { SyllabusResource } from '../utils/syllabusResources';
import { resolveSubjectReference } from './subjectAliases';
import { isAgendaDate } from '../utils/agendaDate';

export const commands = {
  due: { kind: 'read', description: 'List open deadlines by subject. Today, overdue, tomorrow, or this week.', scope: true },
  tasks: { kind: 'read', description: 'List all, open, completed, or undated tasks by subject.', scope: true },
  syllabus: { kind: 'read', description: 'Browse your subjects, chapters, and linked resources.', scope: true },
  find: { kind: 'read', description: 'Find notes, tasks, decks, and practice tests by title.', scope: true },
  agenda: { kind: 'read', description: 'Show sessions and deadlines for a date, optionally filtered by subject.', scope: true },
  progress: { kind: 'read', description: 'Open a progress card with study time, tasks, and syllabus completion.', scope: true },
  example: { kind: 'read', description: 'Explore a worked physics example with a graph and Python code.', scope: false },
  remember: { kind: 'memory', description: 'Save a preference. Use /remember field: preference.', scope: false },
  forget: { kind: 'memory', description: 'Remove a saved preference. Use /forget field.', scope: false },
  recall: { kind: 'read', description: 'Find matching passages in your saved chats.', scope: false },
  help: { kind: 'read', description: 'Show commands and examples.', scope: false },
  summarize: { kind: 'tutor', description: 'Summarize selected material or pasted text.', scope: true },
  explain: { kind: 'tutor', description: 'Explain a topic or selected material.', scope: true },
  practice: { kind: 'tutor', description: 'Practice a skill, dialogue, or topic interactively.', scope: true },
  feedback: { kind: 'tutor', description: 'Get feedback on your work and revisions.', scope: true },
  save: { kind: 'write', description: 'Review saving the previous reply as a note.', scope: true, tool: 'create_note' },
  quiz: { kind: 'write', description: 'Generate a practice test for review.', scope: true, tool: 'create_practice_test' },
  flashcards: { kind: 'write', description: 'Generate a set of flashcards for review.', scope: true, tool: 'create_flashcards' },
  plan: { kind: 'write', description: 'Review a proposed study schedule.', scope: true, tool: 'create_events' },
} as const;

export type CommandName = keyof typeof commands;
export const workspaceReadNames = ['due', 'tasks', 'syllabus', 'find', 'agenda', 'progress'] as const;
export type WorkspaceReadName = typeof workspaceReadNames[number];
export type CommandPart = { name: CommandName; refs: string[]; instructions: string };

export function parseCommand(text: string): CommandPart | undefined {
  const match = text.trimStart().match(/^\/([a-z]+)(?=\s|$)/i);
  const name = match?.[1]?.toLowerCase();
  if (!match || !name || !Object.hasOwn(commands, name)) return;
  let instructions = text.trimStart().slice(match[0].length).trimStart();
  const refs: string[] = [];
  if (commands[name as CommandName].scope) {
    while (refs.length < 3) {
      const mention = instructions.match(/^@(?:\{([^}]+)\}|"([^"]+)"|([^\s@]+))(?=\s|$)/);
      if (!mention) break;
      refs.push(mention[1] ? '{' + mention[1] + '}' : mention[2] ?? mention[3]);
      instructions = instructions.slice(mention[0].length).trimStart();
    }
  }
  return { name: name as CommandName, refs, instructions };
}

export const mentionToken = (id: string) => '@{' + encodeURIComponent(id) + '}';
const normalize = (value: string) => value.normalize('NFC').trim().toLowerCase();

export function visibleSubjects(subjects: Subject[]) {
  return subjects.filter(subject => !subject.archived);
}

export function chapterOptions(subject: Subject) {
  return groupedChapters(subject).flatMap(({ unit, number, chapters }) =>
    chapters.filter(chapter => !isChapterArchived(subject, chapter)).map(chapter => ({
      chapter, unit, label: formatUnitTitle(number, unit.title) + ' / ' + formatChapterTitle(subject, chapter),
    })));
}

function matchesReference(ref: string, id: string, title: string) {
  return ref.startsWith('{') ? ref === mentionToken(id).slice(1) : normalize(ref) === normalize(title);
}

export function unitOptions(subject: Subject) {
  return groupedChapters(subject).filter(({ unit }) => !unit.archived)
    .map(({ unit, number }) => ({ unit, label: formatUnitTitle(number, unit.title) }));
}

export const planMention=(ids:string[])=>ids.length===1?mentionToken(ids[0]):'@{set:'+ids.map(id=>encodeURIComponent(id)).join(',')+'}';
export type CommandScope = { planSubjects?:Subject[]; scope: SyllabusScope; subject?: Subject; unit?: UnitItem; chapter?: ChapterItem; chapterPath?: string; error?: never };
type MissingScope = { error: string; scope?: never; subject?: never; unit?: never; chapter?: never; chapterPath?: never };

export function resolveCommandScope(part: CommandPart, subjects: Subject[]): CommandScope | MissingScope {
  const scopeNotice=subjectOnlyReadScopeNotice(part.name);
  if (scopeNotice && part.refs.length>1) return {error:scopeNotice};
  const [subjectRef, unitRef, chapterRef] = part.refs;
  if(part.name==='plan' && subjectRef?.startsWith('{set:') && subjectRef.endsWith('}')){
    const keys=new Set(subjectRef.slice(5,-1).split(','));
    const planSubjects=visibleSubjects(subjects).filter(s=>keys.has(encodeURIComponent(s.id)));
    if(part.refs.length!==1||!planSubjects.length||planSubjects.length!==keys.size)return {error:'Review the subjects linked to this exam.'};
    return {scope:{subjectId:''},planSubjects};
  }
  if (!subjectRef) return { scope: { subjectId: '' } };
  const subjectMatch = resolveSubjectReference(subjectRef, subjects);
  if (subjectMatch.kind === 'ambiguous') {
    return {
      error: `Multiple subjects match “${subjectMatch.query}”: ${subjectMatch.candidates.map(item => item.name).join(' · ')}. Choose a specific subject from the @ picker.`,
    };
  }
  if (subjectMatch.kind !== 'matched') return { error: 'Choose a subject from the @ picker.' };
  const subject = subjectMatch.subject;
  if (!unitRef) return { subject, scope: { subjectId: subject.id } };
  const units = unitOptions(subject).filter(({ unit, label }) =>
    matchesReference(unitRef, unit.id, unit.title) || normalize(unitRef) === normalize(label));
  if (units.length > 1) return { error: 'Choose a specific unit from the picker.' };
  const pickedUnit = units[0];
  if (pickedUnit && !chapterRef) {
    return { subject, unit: pickedUnit.unit, chapterPath: subject.name + ' / ' + pickedUnit.label,
      scope: { subjectId: subject.id, unitId: pickedUnit.unit.id } };
  }
  if (chapterRef && !pickedUnit) return { error: 'Choose an available unit before choosing a chapter.' };
  const ref = chapterRef ?? unitRef;
  // Older commands stored a chapter immediately after the subject.
  const chapters = chapterOptions(subject).filter(({ chapter, unit, label }) =>
    (!pickedUnit || unit.id === pickedUnit.unit.id) &&
    (matchesReference(ref, chapter.id, chapter.title) || normalize(ref) === normalize(label)));
  if (chapters.length !== 1) return { error: chapters.length
    ? 'Choose a specific chapter from its unit. ' + chapters.map(({ label }) => label).join(' · ')
    : 'Choose an available unit or chapter from the picker.' };
  const [{ chapter, unit, label }] = chapters;
  return { subject, unit, chapter, chapterPath: subject.name + ' / ' + label,
    scope: { subjectId: subject.id, unitId: unit.id, chapterId: chapter.id } };
}

export function scopeReferences(scope: SyllabusScope): string[] {
  return [scope.subjectId, scope.unitId, scope.chapterId].filter((id): id is string => Boolean(id))
    .map(id => mentionToken(id).slice(1));
}

export type CommandLink = { route: NavRoute; itemId?: string; label: string; taskScope?: TaskScope; subjectId?: string; calendarDate?: string };
export type CommandReply = { text: string; links?: CommandLink[] } | { error: string };

const resultPrefixes: Partial<Record<NavRoute, RegExp>> = {
  tasks: /^• Task · /,
  planner: /^• \d{2}:\d{2} · /,
  notes: /^(?:• )?Note · /,
  flashcards: /^(?:• )?Deck · /,
  practice: /^(?:• )?Test · /,
};

/** Match result rows in saved replies as well as newly generated replies. */
export function commandResultLines(text: string, links: CommandLink[]) {
  const remaining = [...links];
  const lines = text.split('\n').map(line => {
    let start = 0;
    const index = remaining.findIndex(link => {
      if (!link.itemId) return false;
      const pattern = resultPrefixes[link.route];
      const prefix = pattern && line.match(pattern)?.[0];
      const starts = prefix ? [prefix.length] : [];
      if (link.route === 'tasks' && line.startsWith('• ')) starts.push(2);
      const found = starts.find(offset => {
        const row = line.slice(offset);
        return row === link.label || (link.route === 'tasks' && row.startsWith(link.label) &&
          /^ \(\d{4}-\d{2}-\d{2}\)$/.test(row.slice(link.label.length)));
      });
      if (found === undefined) return false;
      start = found;
      return true;
    });
    if (index < 0) return { text: line };
    const [link] = remaining.splice(index, 1);
    return { text: line, before: line.slice(0, start), after: line.slice(start + link.label.length), link };
  });
  return { lines, remaining };
}

export function commandDisplay(part: CommandPart, selection: CommandScope) {
  const subject = selection.planSubjects ? selection.planSubjects.map(s=>' @'+s.name).join('') : selection.subject ? ' @' + selection.subject.name : '';
  const chapter = selection.chapter ? ' @' + selection.chapter.title : '';
  const unit = selection.unit && (part.refs.length === 3 || !selection.chapter) ? ' @' + selection.unit.title : '';
  return ('/' + part.name + subject + unit + chapter + ' ' + part.instructions).trimEnd();
}

const dueOptions = {
  today: 'due-today',
  overdue: 'overdue',
  tomorrow: 'tomorrow',
  'this-week': 'this-week',
} as const;

type CommandWorkspace = {
  tasks: TaskItem[];
  subjects: Subject[];
  sessions: StudySession[];
  notes: SyllabusResource[];
  decks: SyllabusResource[];
  quizzes: SyllabusResource[];
};

/** These records have subject IDs, but no stable links to individual units/chapters. */
export function subjectOnlyReadScopeNotice(name: CommandName | undefined): string | undefined {
  return name === 'agenda' || name === 'due' || name === 'tasks'
    ? `/${name} supports subject filters only, not units or chapters. Choose only a subject from the @ picker, or clear conversation scope for all subjects.`
    : undefined;
}

export function executeReadCommand(
  part: CommandPart, selected: CommandScope, app: CommandWorkspace, today: string,
  readLiteralAgendaDate?: (date: string) => StudySession[],
): CommandReply {
  const { name } = part;
  const { scope, subject, chapter, chapterPath } = selected;
  const scopeNotice = subjectOnlyReadScopeNotice(name);
  if (scopeNotice && (scope.unitId || scope.chapterId || selected.unit || chapter || part.refs.length > 1))
    return { error:scopeNotice };
  const query = part.instructions.trim();
  const filter = query.toLowerCase().replace(/\s+/g, '-');
  const subjectId = subject?.id;
  const scopeTitle = chapterPath ?? subject?.name;
  const resources = [
    ...app.notes.map(item => ({ item, route: 'notes' as const, kind: 'Note' })),
    ...app.decks.map(item => ({ item, route: 'flashcards' as const, kind: 'Deck' })),
    ...app.quizzes.map(item => ({ item, route: 'practice' as const, kind: 'Test' })),
  ].filter(({ item }) => matchesSyllabusScope(item, subject, scope));

  switch (name) {
    case 'example':
      return { text: "## Distance under constant acceleration\nA cart starts from rest and accelerates at **2 m/s²**. How far does it travel in four seconds?\n\nWith zero initial speed, $s = \\tfrac{1}{2}at^2$. Substituting $a=2$ gives $s=t^2$.\n\n| Time (s) | Distance (m) |\n| ---: | ---: |\n| 0 | 0 |\n| 1 | 1 |\n| 2 | 4 |\n| 3 | 9 |\n| 4 | 16 |\n\nThe cart travels **16 m** in four seconds. The graph gets steeper as the cart speeds up.\n\n```python\ndef distance(t, acceleration=2):\n    return 0.5 * acceleration * t**2\n\nfor t in range(5):\n    print(t, distance(t))\n```\n\n> Try it yourself. If you double the travel time, how does the distance change?" };
    case 'help':
      return { text: Object.entries(commands).map(([key, value]) => '/' + key + ' — ' + value.description).join('\n') +
        '\n\nType @ to choose a subject, then optionally choose a unit and chapter. Press Tab to finish choosing.' };
    case 'due':
    case 'tasks': {
      const due = name === 'due';
      const selectedFilter = filter || (due ? 'today' : 'all');
      if (due ? !Object.hasOwn(dueOptions, selectedFilter) : !['all', 'open', 'completed', 'undated'].includes(selectedFilter)) {
        return { error: due ? 'Choose today, overdue, tomorrow, or this week.' : 'Choose all, open, completed, or undated.' };
      }
      const taskScope: TaskScope = due ? dueOptions[selectedFilter as keyof typeof dueOptions] : selectedFilter as TaskScope;
      const tasks = filterAndSortTasks(app.tasks, { subjectId, scope: taskScope, todayIso: today });
      const label = due ? OPEN_DUE_SCOPES[dueOptions[selectedFilter as keyof typeof dueOptions]] : selectedFilter;
      const heading = [due ? 'Open tasks' : 'Tasks', label, subject?.name, tasks.length].filter(value => value !== undefined).join(' · ');
      const rows = tasks.slice(0, 10).map(task => '• ' + task.title + (task.dueDate ? ' (' + task.dueDate + ')' : ''));
      if (rows.length < tasks.length) rows.unshift('Showing ' + rows.length + ' of ' + tasks.length);
      return { text: [heading, ...rows].join('\n'),
        links: [{ label: 'Open in Tasks', route: 'tasks', taskScope, subjectId },
          ...tasks.slice(0, 10).map(task => ({ label: task.title, route: 'tasks' as const, itemId: task.id, taskScope, subjectId }))] };
    }
    case 'syllabus': {
      if (query) return { error: 'Select a subject, unit, or chapter using @ to browse its syllabus.' };
      const subjects = subject ? [subject] : visibleSubjects(app.subjects);
      if (chapter) return { text: [chapterPath, ...chapter.topics.map(topic => '• ' + topic.title),
        '', ...resources.map(({ item, kind }) => '• ' + kind + ' · ' + item.title)].join('\n'),
        links: [{ route: 'subjects', itemId: chapter.id, subjectId, label: 'Open chapter' },
          ...resources.map(({ item, route }) => ({ route, itemId: item.id, label: item.title, subjectId }))] };
      return { text: subjects.length ? subjects.map(item => [item.name, ...groupedChapters(item)
        .filter(({ unit }) => !unit.archived && (!scope.unitId || unit.id === scope.unitId)).flatMap(({ unit, number, chapters }) => [
          '  ' + formatUnitTitle(number, unit.title),
          ...chapters.filter(ch => !ch.archived).map(ch => '    ' + formatChapterTitle(item, ch)),
        ])].join('\n')).join('\n\n') : 'No subjects in the workspace yet.',
        links: subjects.map(item => ({ route: 'subjects', subjectId: item.id, label: 'Open ' + item.name })) };
    }
    case 'find': {
      if (!query) return { error: 'Add a title or search term after /find.' };
      const hits: { item: SyllabusResource; kind: string; route: NavRoute }[] = resources.map(({ item, kind, route }) => ({ item, kind, route }));
      if (!scope.unitId) hits.push(...app.tasks.filter(task => !subjectId || task.subjectId === subjectId)
        .map(item => ({ item, route: 'tasks' as const, kind: 'Task' })));
      const matches = hits.filter(({ item }) => normalize(item.title).includes(normalize(query)));
      const rows = matches.slice(0, 20);
      return { text: ['Matches · ' + matches.length, ...rows.map(({ item, kind }) => '• ' + kind + ' · ' + item.title),
        ...(matches.length > rows.length ? ['Showing 20. Refine your search to narrow the results.'] : [])].join('\n'),
        links: rows.map(({ item, route }) => ({ route, itemId: item.id, subjectId: item.subjectId, label: item.title })) };
    }
    case 'agenda': {
      let date = !query || filter === 'today' ? today : query;
      if (filter === 'tomorrow' && isAgendaDate(today)) {
        const tomorrow = new Date(today + 'T00:00:00Z');
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
        date = tomorrow.toISOString().slice(0,10);
      }
      if (!isAgendaDate(date)) return { error: 'Use a real date in YYYY-MM-DD format, today, or tomorrow.' };
      // A slash caller may supply an exact-date reader. Relative dates and
      // natural-language reads retain their original calendar projection.
      const datedSessions = query === date ? readLiteralAgendaDate?.(date) : undefined;
      const sessions = (datedSessions ?? app.sessions)
        .filter(item => item.date === date && (!subjectId || item.subjectId === subjectId))
        .sort((a, b) => a.startHour - b.startHour);
      const tasks = filterAndSortTasks(app.tasks, { subjectId, scope: 'due-today', todayIso: date });
      return { text: ['Agenda · ' + date + (subject ? ' · ' + subject.name : ''), 'Scheduled sessions · ' + sessions.length,
        ...sessions.map(item => {
          const minutes = Math.round(item.startHour * 60);
          return '• ' + String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0') + ' · ' + item.title;
        }), 'Open deadlines · ' + tasks.length, ...tasks.map(item => '• ' + item.title)].join('\n'),
        links: [
          ...sessions.map(item => ({ route: 'planner' as const, itemId: item.id, label: item.title,
            ...(datedSessions !== undefined ? {calendarDate:date} : {}) })),
          ...tasks.map(item => ({ route: 'tasks' as const, itemId: item.id, label: item.title, subjectId, taskScope: date === today ? 'due-today' as const : 'all' as const })),
        ] };
    }
    case 'progress': {
      const subjects = subject ? [subject] : visibleSubjects(app.subjects);
      const topics = chapter ? chapter.topics : subjects.flatMap(item => chapterOptions(item).filter(({ unit }) => !scope.unitId || unit.id === scope.unitId).flatMap(({ chapter: ch }) => ch.topics));
      const tasks = app.tasks.filter(item => !subjectId || item.subjectId === subjectId);
      return { text: [
        'Progress' + (scopeTitle ? ' · ' + scopeTitle : ''),
        'Completed topics · ' + topics.filter(item => item.completed).length + ' of ' + topics.length,
        ...(scope.unitId ? [] : ['Completed tasks · ' + tasks.filter(item => item.status === 'done').length + ' of ' + tasks.length]),
      ].join('\n') };
    }
    default:
      return { error: 'This command requires Pip’s Gemini connection.' };
  }
}

export function isLocalCommand(text: string) {
  const part = parseCommand(text);
  return part !== undefined && (commands[part.name].kind === 'read' || commands[part.name].kind === 'memory');
}

// A deliberately small read grammar. Require the entire request to describe a
// single supported query. Never infer a write, a resource grant or a new scope.
export function localRead(input: string, previous?: CommandPart): CommandPart | undefined {
  if (input.length > 180 || /[\n\r;"“”@#]/u.test(input)) return;
  const q = normalize(input).replace(/[’']/g,"'").replace(/[.?!]+$/, '').replace(/\s+/g,' ')
    .replace(/^(?:please |(?:can|could|would) you (?:please )?)/,'').replace(/,? please$/,'')
    .replace(/^(?:show|list|display|check|give|tell)(?: me)? (?:all )?(?:of )?(?:my )?/,'')
    .replace(/^(?:my |the )/,'').trim();
  const part = (name:WorkspaceReadName,instructions='',refs:string[]=[]) => ({name,instructions,refs});
  if (previous && ['agenda','tasks','due'].includes(previous.name)) {
    const filter = q.replace(/^(?:and |only |no,? |actually,? |what about |how about )/,'').replace(/ (?:instead|ones)$/,'');
    const valid = previous.name==='tasks' ? ['completed','open','all','undated'] :
      previous.name==='due' ? ['today','tomorrow','this week','overdue'] : ['today','tomorrow'];
    if (valid.includes(filter)) return { ...previous, instructions:filter };
  }
  if (/^(?:progress|study progress|how (?:am i doing|far (?:have i got|am i))|(?:compare )?(?:my )?progress (?:across|for) (?:all )?(?:my )?subjects)$/.test(q))
    return part('progress');
  if (/^(?:syllabus|(?:course )?outline|units|chapters|subjects|(?:which|what) (?:units|chapters|topics) are in (?:my |the )?syllabus)$/.test(q))
    return part('syllabus');
  if (/^(?:(?:what|which) (?:tasks|assignments|deadlines|homework) (?:are |is )?|(?:any |my )?)(?:missed|late|overdue|past due)(?: (?:tasks|work|assignments|deadlines|homework))?$/.test(q) ||
      /^(?:backlog|what (?:have i fallen|am i) behind (?:on|with)|am i behind on anything)$/.test(q))
    return part('due','overdue');
  const day = /\btomorrow\b|හෙට|\bheta\b/u.test(q) ? 'tomorrow' :
    /\bthis week\b/.test(q) ? 'this-week' : 'today';
  const base = q.replace(/^(?:today|tomorrow)(?:'s)? | (?:by |for )?(?:today|tomorrow|this week)$/,'');
  if (/^(?:(?:what(?:'s| is)|anything|what do i have|(?:what|which) (?:tasks|assignments|homework) (?:is|are)) )?due$|^(?:any )?(?:deadlines|due dates|tasks due)$/.test(base) ||
      /^(?:අද|හෙට|ada|heta) (?:due|deadlines?|වැඩ) (?:මොනවද|මොනවාද|monawada)$/u.test(q))
    return part('due',day);
  if (day!=='this-week' && /^(?:(?:what(?:'s| is) on )?(?:my |the )?(?:agenda|calendar|schedule|timetable)|(?:what|which) (?:classes|sessions|lessons) do i have)$/.test(base))
    return part('agenda',day);
  if (base!==q) return;
  const task = q.match(/^(?:(?:what|which) )?(?:(open|pending|incomplete|unfinished|done|completed|finished|undated) )?(?:tasks|assignments)(?: (?:are (?:still )?)?(open|pending|incomplete|unfinished|done|completed|finished|undated|without dates|have no deadline|have i finished))?$/);
  if (!task || (task[1] && task[2])) return;
  const state = task[1] || task[2];
  return part('tasks',!state ? 'all' : /undated|without|deadline/.test(state) ? 'undated' :
    /^(done|completed|finished|have i finished)$/.test(state) ? 'completed' : 'open');
}

export function readBlocked(name:CommandName, excluded:readonly string[]) {
  const required: Partial<Record<CommandName,string[]>> = {
    tasks:['tasks'], due:['tasks'], agenda:['tasks','calendar'],
    progress:['tasks','calendar','focus','syllabus'], syllabus:['syllabus'],
    find:['tasks','notes','flashcards','practice'],
  };
  return required[name]?.some(channel=>excluded.includes(channel)) ?? false;
}
