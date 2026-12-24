import test from 'node:test';
import assert from 'node:assert/strict';
import { collection } from './medals';
import { empty, freshTask } from './model';

test('new collections start with a focus session and preserve existing pin IDs', () => {
  const data = empty();
  const { badges, earned, locked, next } = collection(data);
  assert.equal(earned.length, 0);
  assert.equal(locked.length, 11);
  assert.equal(next?.title, 'First session');
  assert.equal(next?.page, 'Focus');
  assert.equal(new Set(badges.map((b) => b.title)).size, 11);
  data.pinnedBadge = 'Five study days';
  data.logs = [1, 1, 2, 3, 4].map((day, i) => ({
    id: String(i),
    title: 'Focus',
    task: '',
    subject: '',
    date: '2026-01-0' + day,
    ms: 719999,
    rating: 0,
  }));
  assert.deepEqual(
    collection(data).earned.map((b) => b.title),
    ['First session'],
  );
  data.logs.push({ ...data.logs[0], date: '2026-01-05', ms: 5, id: '5' });
  assert.deepEqual(
    collection(data).earned.map((b) => b.title),
    ['First session', data.pinnedBadge, 'One hour focused'],
  );
});

test('next medal uses relative progress and responds to edits without changing the workspace', () => {
  const d = empty();
  d.tasks = Array.from({ length: 5 }, () => ({ ...freshTask('Task'), done: true }));
  d.reviews = { '2026-01-01': 5, '2026-01-02': 4 };
  assert.equal(collection(d).next?.title, 'Ten tasks done');
  d.reviews['2026-01-02'] = 6;
  assert.equal(collection(d).next?.title, 'Twenty reviews');
  d.reviews['2026-01-02'] = 15;
  assert.equal(collection(d).next?.title, 'Ten tasks done');
  d.pinnedBadge = 'Twenty reviews';
  d.reviews = {};
  const before = structuredClone(d);
  assert.equal(collection(d).earned.length, 0);
  assert.deepEqual(d, before);
});

test('a goal needs at least one completed milestone and Exam ready needs three perfect scores', () => {
  const d = empty();
  const item = { id: 'a', title: 'Goal', subject: '' };
  d.goals = [{ ...item, deadline: '', milestones: [] }];
  assert.equal(collection(d).earned.length, 0);
  d.goals[0].milestones.push({ id: '1', title: 'Finish', done: true });
  d.attempts = [1, 0, 1].map((score, i) => ({
    ...item,
    id: String(i),
    quizId: 'test',
    date: '2026-02-02',
    answers: ['A'],
    score,
    questions: [{ prompt: 'Question', answer: 'A', reason: '', choices: ['A', 'B'] }],
  }));
  assert.deepEqual(
    collection(d).earned.map((b) => b.title),
    ['Goal finisher', 'First practice test'],
  );
  d.attempts[1].score = 1;
  assert.ok(collection(d).earned.some((b) => b.title === 'Exam ready'));
});
