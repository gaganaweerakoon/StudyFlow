import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudySession, Subject, TaskItem } from '../types/studyflow';
import { filterAndSortTasks } from '../utils/studyLogic';
import { commandResultLines, executeReadCommand, isLocalCommand, mentionToken, parseCommand, resolveCommandScope } from './commands';
import { commandComposer } from './commandComposer';

const subject: Subject = {
  id: 'subject-x', code: 'LANG', name: '日本語 会話', instructor: '', color: '', icon: 'brain',
  totalHours: 0, weeklyTargetHours: 0, lastStudied: '', nextExamDate: '', nextExamTitle: '',
  currentGrade: '', targetGrade: '',
  units: [{ id: 'unit-x', title: '第一課' }, { id: 'unit-y', title: '第二課' }],
  chapters: [
    { id: 'chapter-x', unitId: 'unit-x', title: '挨拶', topics: [] },
    { id: 'chapter-y', unitId: 'unit-y', title: '挨拶', topics: [] },
    ...Array.from({ length: 45 }, (_, index) => ({ id: 'other-' + index, title: 'Chapter ' + index, unitId: 'unit-x', topics: [] })),
  ],
};

function task(title: string, dueDate: string, status: TaskItem['status'] = 'todo'): TaskItem {
  return { id: title, title, dueDate, status, subjectId: subject.id, dueLabel: '',
    priority: 'medium', estimatedMinutes: 0, description: '', subtasks: [] };
}

function text(reply: ReturnType<typeof run>) {
  return 'text' in reply ? reply.text : '';
}

function run(prompt: string, tasks: TaskItem[] = [], today = '2026-11-29', subjects = [subject]) {
  const part = parseCommand(prompt);
  assert.ok(part);
  const scope = resolveCommandScope(part, subjects);
  if (scope.error !== undefined) return scope;
  return executeReadCommand(part, scope, { tasks, notes: [], decks: [], quizzes: [], subjects, sessions: [] }, today);
}

test('Pip shares deadline rules and sorting with Tasks and recomputes the date', () => {
  const tasks = [
    task('Past', '2026-11-28'), task('Read the dialogue', '2026-11-29', 'review'),
    task('Completed', '2026-11-29', 'done'), task('Vocabulary practice', '2026-11-30', 'in_progress'), task('Undated', ''),
  ];
  const sunday = '2026-11-29';
  const options = [
    ['today', 'due-today', 'Read the dialogue'],
    ['overdue', 'overdue', 'Past'],
    ['tomorrow', 'tomorrow', 'Vocabulary practice'],
    ['this week', 'this-week', 'Read the dialogue'],
  ] as const;
  for (const [option, scope, title] of options) {
    const result = run('/due ' + mentionToken(subject.id) + ' ' + option, tasks, sunday);
    assert.ok('links' in result);
    assert.equal(result.links?.[0]?.subjectId, subject.id);
    assert.equal(result.links?.[0]?.taskScope, scope);
    assert.deepEqual(result.links?.slice(1).map(item => item.itemId),
      filterAndSortTasks(tasks, { scope, todayIso: sunday }).map(item => item.id));
    assert.equal(result.links?.[1]?.label, title);
  }
  assert.match(text(run('/due', tasks, '2026-11-30')), /Vocabulary practice/);
  assert.match(text(run('/due')), /Today · 0/);
  assert.match(text(run('/tasks undated', tasks)), /Undated/);
});

test('due reports exact totals and preserves Unicode titles', () => {
  const result = run('/due', Array.from({ length: 24 }, (_, index) => task('読解 ' + index, '2026-11-29')));
  assert.match(text(result), /Today · 24\nShowing 10 of 24\n• 読解 0/);
  assert.equal(text(result).split('\n').length, 12);
});

test('composer selects stable subject and chapter IDs with disambiguating paths', () => {
  const first = commandComposer('/syllabus @日本', [subject]);
  assert.equal(first.menu[0].label, subject.name);
  const scoped = commandComposer(first.menu[0].value, [subject]);
  const second = commandComposer(scoped.update('/syllabus @挨拶'), [subject]);
  assert.equal(second.chips?.subject?.id, subject.id);
  assert.equal(second.menu.length, 2);
  assert.match(second.menu[1].detail, /第二課/);
  const picked = second.menu[1].value;
  assert.match(text(run(picked)), /第二課/);
  assert.match(text(run(picked, [], undefined, [{ ...subject, name: 'Renamed' }])), /Renamed/);
  const ambiguous = run('/syllabus @"日本語 会話" @挨拶');
  assert.ok('error' in ambiguous);
  assert.match(ambiguous.error ?? '', /第一課.*第二課/);
  assert.match(text(run('/syllabus @"日本語 会話"')), /Chapter 44/);
});

test('registered command handling keeps prose and tutoring outside local reads', () => {
  assert.equal(isLocalCommand('/DUE tomorrow'), true);
  assert.equal(isLocalCommand('/help'), true);
  assert.equal(isLocalCommand('/due/path'), false);
  assert.equal(isLocalCommand('Tell me about /due'), false);
  assert.equal(isLocalCommand('/explain subject'), false);
  assert.equal(parseCommand('/feedback I emailed name@example.test')?.instructions, 'I emailed name@example.test');
  assert.ok('error' in run('/due yesterday'));
});

test('local result lines link duplicate Unicode task titles to the correct records', () => {
  const tasks = [
    { ...task('ත්‍රිකෝණමිතිය', '2026-11-29'), id: 'first' },
    { ...task('ත්‍රිකෝණමිතිය', '2026-11-30'), id: 'second' },
  ];
  const result = run('/tasks', tasks);
  assert.ok('text' in result);
  const display = commandResultLines(result.text, 'links' in result ? result.links ?? [] : []);
  assert.deepEqual(display.lines.filter(line => line.link).map(line => [line.link?.itemId, line.after]), [
    ['first', ' (2026-11-29)'], ['second', ' (2026-11-30)'],
  ]);
  assert.deepEqual(display.remaining.map(link => link.label), ['Open in Tasks']);
});


test('agenda rejects impossible and inexact dates without treating arguments as relative names or returning links', () => {
  const invalidDates = ['2026-02-31','2026-14-01','2026-04-31','2027-02-29','1900-02-29','0000-02-29',
    '2026-00-01','2026-01-00','2026 02 28','2026-2-28','2026-02-28T00:00:00Z','2026-02-28 please',
    'tomorrow 2028-02-29','next today','+2028-02-29','tomor row'];
  for (const date of invalidDates) {
    const result=run('/agenda '+date);
    assert.deepEqual(result,{error:'Use a real date in YYYY-MM-DD format, today, or tomorrow.'},date);
  }
  for (const day of ['2028-02-29','2000-02-29','2026-04-30','0001-01-01','9999-12-31'])
    assert.ok(text(run('/agenda '+day)).startsWith('Agenda · '+day),day);
  assert.match(text(run('/agenda TODAY',[],'2028-02-29')),/^Agenda · 2028-02-29/u);
  assert.match(text(run('/agenda tomorrow',[],'2028-02-29')),/^Agenda · 2028-03-01/u);
  assert.match(text(run('/agenda tomorrow',[],'2026-12-31')),/^Agenda · 2027-01-01/u);
  assert.match(text(run('/agenda',[],'2028-02-29')),/^Agenda · 2028-02-29/u);
});

test('agenda, due and tasks reject explicit child scopes without opening subject-wide results', () => {
  const retained=[task('SUBJECT_ONLY_SYNTHETIC_TASK','2026-11-29')];
  const subjectRef=mentionToken(subject.id);
  const unitRef=mentionToken('unit-x');
  const chapterRef=mentionToken('chapter-x');
  for (const name of ['agenda','due','tasks']) {
    for (const refs of [[unitRef],[unitRef,chapterRef],[mentionToken('removed-child')]]) {
      const result=run('/'+name+' '+subjectRef+' '+refs.join(' '),retained);
      assert.equal('text' in result,false);
      assert.equal('links' in result,false);
      assert.ok('error' in result);
      assert.match(result.error??'',/subject filters only, not units or chapters.*Choose only a subject/u);
    }
    assert.match(text(run('/'+name+' '+subjectRef,retained)),/SUBJECT_ONLY_SYNTHETIC_TASK/u);
  }
});


test('only an explicitly dated agenda call with the local reader can expose date-bound links', () => {
  const target='2028-06-05', today='2028-02-29';
  const row: StudySession={id:'far',title:'Far scoped recurring row',date:target,dayIndex:0,subjectId:subject.id,
    startHour:9,durationHours:1,status:'upcoming'};
  const scoped={subjects:[subject],sessions:[],notes:[],decks:[],quizzes:[],tasks:[]};
  const ref=mentionToken(subject.id), dates:string[]=[];
  const reader=(date:string)=>{dates.push(date);return [row,{...row,id:'other',subjectId:'outside',title:'Outside subject'}];};
  const get=(input:string,allow:boolean)=>{
    const command=parseCommand('/agenda '+ref+' '+input)!;
    const resolved=resolveCommandScope(command,scoped.subjects);
    assert.equal(resolved.error,undefined);
    return executeReadCommand(command,resolved,scoped,today,allow?reader:undefined);
  };
  for(const input of ['today','tomorrow','','2028-02-30']){
    get(input,true);
    assert.deepEqual(dates,[]);
  }
  const relative=get(target,false);
  assert.deepEqual('links' in relative&&relative.links,[]);
  assert.deepEqual(dates,[],'classified path has no date reader');
  const literal=get(target,true);
  assert.deepEqual(dates,[target]);
  assert.deepEqual('links' in literal&&literal.links,[{route:'planner',itemId:'far',label:row.title,calendarDate:target}]);
});
