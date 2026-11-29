import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaskItem } from '../types/studyflow';
import { filterAndSortTasks } from '../utils/studyLogic';
import { isLocalCommand, runLocalCommand } from './localCommands';

function task(title: string, dueDate: string, status: TaskItem['status'] = 'todo'): TaskItem {
  return { id: title, title, dueDate, status, subjectId: '', dueLabel: '',
    priority: 'medium', estimatedMinutes: 0, description: '', subtasks: [] };
}

test('due commands share open-task rules with Tasks and respect date rollover', () => {
  const tasks = [
    task('Past', '2026-11-28'),
    task('Read the dialogue', '2026-11-29', 'review'),
    task('Completed', '2026-11-29', 'done'),
    task('Vocabulary practice', '2026-11-30', 'in_progress'),
    task('Undated', ''),
  ];
  const sunday = '2026-11-29';
  const filters = [
    ['today', 'due-today', ['Read the dialogue']],
    ['overdue', 'overdue', ['Past']],
    ['tomorrow', 'tomorrow', ['Vocabulary practice']],
    ['this week', 'this-week', ['Read the dialogue']],
  ] as const;

  for (const [option, scope, titles] of filters) {
    const result = runLocalCommand('/due ' + option, tasks, sunday);
    assert.equal(result?.scope, scope);
    assert.deepEqual(filterAndSortTasks(tasks, { scope, todayIso: sunday }).map(item => item.title), [...titles]);
    assert.deepEqual(result?.text?.split('\n').slice(1), titles.map(title =>
      `• ${title} (${tasks.find(item => item.title === title)?.dueDate})`));
  }
  assert.match(runLocalCommand('/due', tasks, '2026-11-30')?.text ?? '', /Vocabulary practice/);
  assert.match(runLocalCommand('/due', [], sunday)?.text ?? '', /Today · 0/);
});

test('due reports the exact total and preserves Unicode titles', () => {
  const today = '2026-11-29';
  const tasks = Array.from({ length: 24 }, (_, index) => task(`読解 ${index}`, today));
  const result = runLocalCommand('/due', tasks, today);
  assert.match(result?.text ?? '', /Today · 24\nShowing 10 of 24\n• 読解 0/);
  assert.equal(result?.text?.split('\n').length, 12);
});

test('only registered slash commands bypass ordinary chat', () => {
  assert.equal(isLocalCommand('/DUE tomorrow'), true);
  assert.equal(isLocalCommand('/help'), true);
  assert.equal(isLocalCommand('/due/path'), false);
  assert.equal(isLocalCommand('Tell me about /due'), false);
  assert.equal(isLocalCommand('/unknown'), false);
  assert.ok(runLocalCommand('/due yesterday', [], '2026-11-29')?.error);
});
