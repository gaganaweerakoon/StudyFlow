import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, version } from '../src/mcp/workspace.ts';
import { validateWorkspaceStructure } from '../src/domain/workspaceValidation.ts';
import { collections } from '../src/mcp/contract.ts';

const empty = {
  subjects: [],
  tasks: [],
  goals: [],
  notes: [],
  folders: [{ id: 'notes', name: 'Notes' }],
  sessions: [],
  exams: [],
  quizzes: [],
  focusHistory: [],
  flashcards: [],
  decks: [],
  preferences: { private: 'hidden', calendarZone: 'Asia/Colombo' },
};
const change = (collection, values, alias, id) => ({ collection, values, alias, id });
const apply = (w, ...changes) =>
  prepare(w, { name: 'studyflow_apply', args: { version: version(w), changes } }).next;
const remove = (w, collection, id) =>
  prepare(w, { name: 'studyflow_delete', args: { version: version(w), collection, id } }).next;
const read = (w, collection, id) => prepare(w, { name: 'studyflow_read', args: { collection, id } }).result;
const subjectId = '$subject',
  date = '2024-09-21',
  title = 'Revision';
const populated = () =>
  apply(
    empty,
    change('subjects', { name: 'Physics' }, 'subject'),
    change('units', { subjectId, title: 'Mechanics' }, 'unit'),
    change('chapters', { subjectId, title: 'Motion', unitId: '$unit' }, 'chapter'),
    change('topics', { subjectId, title: 'Acceleration', chapterId: '$chapter' }),
    change('folders', { subjectId, name: 'Course notes', unitId: '$unit' }, 'folder'),
    change('notes', {
      subjectId,
      title,
      folderId: '$folder',
      content: '## වේගය\n$subject',
      syllabusLinks: { chapterIds: ['$chapter'] },
    }),
    change('tasks', { subjectId, title, dueDate: date }, 'task'),
    change('sessions', { subjectId, title, date, startHour: 10, durationHours: 1.5, linkedTaskId: '$task' }),
    change('goals', {
      subjectId,
      title,
      category: 'tasks',
      unit: 'tasks',
      target: 1,
      deadline: date,
      milestones: [{ label: title, date, taskId: '$task' }],
    }),
    change('exams', { subjectId, title, date }),
    change('decks', { subjectId, title }, 'deck'),
    change('flashcards', { deckId: '$deck', front: 'SI unit of force?', back: 'Newton' }),
    change('quizzes', {
      subjectId,
      title,
      questions: [{ type: 'short', prompt: 'SI unit of force?', correctAnswer: 'Newton' }],
    }),
    change('focusHistory', {
      subjectId,
      date,
      time: '23:50',
      zone: 'Asia/Colombo',
      seconds: 1800,
      taskId: '$task',
    }),
  );

test('all collections create, link, list and read through a single valid snapshot', () => {
  const w = populated();
  validateWorkspaceStructure(JSON.parse(JSON.stringify(w)));
  for (const collection of collections) {
    const result = prepare(w, {
      name: 'studyflow_list',
      args: { collection, subjectId: w.subjects[0].id },
    }).result;
    assert.equal(result.items.length, 1, collection);
    assert.equal(read(w, collection, result.items[0].id).record.id, result.items[0].id);
  }
  assert.equal(w.sessions[0].dayIndex, 5);
  assert.equal(w.focusHistory[0].durationMinutes, 30);
  assert.equal(w.focusHistory[0].completedAt, '2024-09-22');
  assert.equal(w.notes[0].content, '## වේගය\n$subject');
  assert.equal(w.notes[0].syllabusLinks.chapterIds[0], w.subjects[0].chapters[0].id);
  const next = apply(w, change('tasks', { status: 'done' }, undefined, w.tasks[0].id));
  assert.equal(next.goals[0].current, 1);
  assert.equal(w.goals[0].current, 0);
  assert.equal(next.focusHistory.length, 1);
  assert.equal(empty.subjects.length, 0);
});

test('same-title edits use IDs, nested patches preserve children, notes retain private data', () => {
  const w = populated(),
    s = w.subjects[0],
    n = w.notes[0];
  n.attachments = [{ id: 'a', markdown: 'hidden' }];
  n.pdf = { bytes: 'hidden' };
  assert.doesNotMatch(JSON.stringify(read(w, 'notes', n.id)), /hidden|preferences|attachments/);
  const next = apply(
    w,
    change('chapters', { title: 'Chapter two' }, undefined, s.chapters[0].id),
    change('topics', { completed: true }, undefined, s.chapters[0].topics[0].id),
    change('notes', { title, content: 'B' }),
    change('notes', { content: 'A' }, undefined, n.id),
  );
  assert.deepEqual(
    next.notes.map((r) => r.content),
    ['A', 'B'],
  );
  assert.deepEqual(next.notes[0].attachments, n.attachments);
  assert.equal(next.subjects[0].chapters[0].topics[0].completed, true);
  assert.equal(s.chapters[0].topics[0].completed, false);
  assert.equal(next.subjects[0].chapters[0].title, 'Chapter two');
  assert.throws(() => remove(next, 'notes', n.id));
  assert.equal(remove(next, 'notes', next.notes[1].id).notes.length, 1);
});

test('invalid late operation, cross-subject links, unknown fields and stale replay fail closed', () => {
  const w = populated(),
    before = structuredClone(w);
  const edit = change('notes', { title: 'Changed' }, undefined, w.notes[0].id);
  for (const invalid of [
    change('preferences', { apiKey: 'no' }),
    change('notes', { title, pdf: {} }),
    change('notes', { title, subjectId: 'bad' }),
    change('notes', { title, syllabusLinks: { chapterIds: ['bad'] } }),
    change('chapters', { subjectId: w.subjects[0].id, unitId: 'bad', title }),
    change('tasks', { title, dueDate: '2025-02-29' }),
    change('tasks', { title, id: 'overwrite' }),
    change('goals', { title, unit: 'x', category: 'tasks', target: -1, deadline: date }),
    change('focusHistory', {
      subjectId: w.subjects[0].id,
      date,
      time: '23:55',
      zone: 'Asia/Colombo',
      seconds: 600,
    }),
  ])
    assert.throws(() => apply(w, edit, invalid));
  assert.deepEqual(w, before);
  assert.throws(
    () =>
      prepare(apply(w, edit), { name: 'studyflow_apply', args: { changes: [edit], version: version(w) } }),
    /changed/,
  );
  for (const c of ['subjects', 'tasks', 'decks']) assert.throws(() => remove(w, c, w[c][0].id), /dependents/);
  assert.throws(() => remove(w, 'chapters', w.subjects[0].chapters[0].id), /dependents/);
});

test('large note reads are paged and unrelated preference changes do not affect the version', () => {
  const content = 'x'.repeat(40000);
  const w = apply(empty, change('notes', { title, content }));
  assert.equal(version(w), version({ ...w, preferences: { theme: 'light' } }));
  let data = '',
    offset = 0;
  do {
    const r = prepare(w, {
      name: 'studyflow_read',
      args: { collection: 'notes', id: w.notes[0].id, offset },
    }).result;
    data += r.chunk;
    offset = r.nextOffset;
  } while (offset !== null);
  assert.equal(JSON.parse(data).content, content);
});

test('OAuth rejects an expired access token while the desktop is still connected', async (t) => {
  const { installOAuth } = await import('./oauth.mjs');
  const express = (await import('express')).default;
  const app = express(),
    session = { id: 'test', pin: '123' };
  const issuer = new URL('https://studyflow.example');
  const middleware = installOAuth(app, issuer, () => session);
  app.get('/mcp', middleware, (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const { client_id } = await (
    await fetch(base + '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' }),
    })
  ).json();
  const verifier = 'v'.repeat(43);
  const challenge = (await import('node:crypto')).createHash('sha256').update(verifier).digest('base64url');
  const auth = await fetch(
    base +
      '/authorize?' +
      new URLSearchParams({
        client_id,
        redirect_uri,
        response_type: 'code',
        code_challenge_method: 'S256',
        code_challenge: challenge,
      }),
  );
  const nonce = (await auth.text()).match(/name="nonce" value="([^"]+)"/)[1];
  const consent = await fetch(base + '/consent', {
    redirect: 'manual',
    method: 'POST',
    headers: { origin: issuer.origin, cookie: auth.headers.get('set-cookie').split(';')[0] },
    body: new URLSearchParams({ nonce, pin: '123' }),
  });
  const code = new URL(consent.headers.get('location')).searchParams.get('code');
  const { access_token } = await (
    await fetch(base + '/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id,
        redirect_uri,
        code,
        code_verifier: verifier,
      }),
    })
  ).json();
  const headers = { Authorization: 'Bearer ' + access_token };
  assert.equal((await fetch(base + '/mcp', { headers })).status, 204);
  const later = Date.now() + 1900000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await fetch(base + '/mcp', { headers })).status, 401);
});

test('operation receipts survive reopen, reject ID reuse, and never log note text', () => {
  const call = {
    name: 'studyflow_apply',
    args: {
      operationId: 'create_01',
      version: version(empty),
      changes: [change('notes', { title, content: 'sensitive content' })],
    },
  };
  const { next, result } = prepare(empty, call);
  const reopened = JSON.parse(JSON.stringify(next));
  const retry = prepare(reopened, call);
  assert.equal(retry.next, undefined);
  assert.equal(retry.result.replayed, true);
  assert.deepEqual(retry.result.ids, [result.results[0].id]);
  assert.doesNotMatch(JSON.stringify(next.mcpReceipts), /sensitive content/);
  call.args.changes[0].values.content = 'different';
  assert.throws(() => prepare(reopened, call), /already used/);
});

test('undo restores one coordinated edit and refuses concurrent changes', () => {
  const w = populated();
  const after = apply(
    w,
    change('tasks', { status: 'done' }, undefined, w.tasks[0].id),
    change('notes', { title: 'Revised' }, undefined, w.notes[0].id),
  );
  const undo = (current) =>
    prepare(
      current,
      {
        name: 'studyflow_undo',
        args: {
          operationId: 'undo_001',
          version: version(current),
          targetOperationId: after.mcpReceipts.at(-1).id,
        },
      },
      { before: w, after, epoch: 1 },
    );
  const restored = undo(after).next;
  for (const key of ['tasks', 'goals', 'notes']) assert.deepEqual(restored[key], w[key]);
  assert.throws(
    () => undo({ ...after, notes: after.notes.map((n) => ({ ...n, drawings: [{}] })) }),
    /changed/,
  );
});

const inspect = (w, view, options = {}) =>
  prepare(w, { name: 'studyflow_inspect', args: { view, ...options } }).result;
test('move and position a topic while keeping its identity, preserve a note on ambiguous edits', () => {
  const w = populated(),
    s = w.subjects[0],
    t = s.chapters[0].topics[0];
  const dest = apply(w, change('chapters', { title: 'Destination', subjectId: s.id, unitId: s.units[0].id }));
  const moved = apply(dest, {
    ...change('topics', { chapterId: dest.subjects[0].chapters[1].id }, undefined, t.id),
    position: 0,
  });
  assert.deepEqual(moved.subjects[0].chapters[1].topics, [t]);
  assert.equal(moved.subjects[0].chapters[0].topics.length, 0);
  const patch = {
    ...change('notes', {}, undefined, w.notes[0].id),
    replaceText: { find: '$subject', replacement: '$F=ma$' },
  };
  assert.match(apply(w, patch).notes[0].content, /F=ma/);
  assert.throws(() => apply(w, { ...patch, replaceText: { find: '#', replacement: 'x' } }), /exactly one/);
});
test('review and grade with the same domain scoring, preserve old quiz versions and reports', () => {
  const w = populated(),
    card = w.flashcards[0],
    q = w.quizzes[0],
    question = q.questions[0];
  assert.equal(inspect(w, 'practice', { id: q.id }).items[0].correctAnswer, undefined);
  assert.equal(inspect(w, 'due').items[0].back, undefined);
  const graded = apply(
    w,
    { ...change('flashcards', {}, undefined, card.id), rating: 'hard' },
    { ...change('quizzes', {}, undefined, q.id), answers: { [question.id]: 'watt' } },
  );
  assert.equal(graded.flashcards[0].reviewCount, 1);
  assert.equal(Object.values(graded.cardReviews)[0], 1);
  assert.equal(graded.quizzes[0].lastScore, 0);
  const edited = apply(
    graded,
    change('quizzes', { questions: [{ ...question, prompt: 'Rewritten' }] }, undefined, q.id),
  );
  assert.equal(inspect(edited, 'mistakes').items[0].prompt, question.prompt);
  assert.throws(() => apply(w, { ...change('quizzes', {}, undefined, q.id), answers: { fake: 'x' } }));
  const report = inspect(w, 'progress', { from: date, through: date });
  assert.equal(report.items[0].plannedSeconds, 5400);
  assert.equal(report.items[0].actualSeconds, 600);
  assert.equal(inspect(w, 'progress', { from: '2024-09-22' }).items[0].actualSeconds, 1200);
  const utc = { ...w, preferences: { ...w.preferences, calendarZone: 'UTC' } };
  assert.equal(inspect(utc, 'progress', { from: date }).items[0].actualSeconds, 1800);
});
test('planner keeps whole lessons, reports shortfall, uses dependencies and avoids existing slots', () => {
  const w = apply(
    empty,
    ...[1, 2, 3, 4, 5, 6].map((i) =>
      change('tasks', { title: 'Recording ' + i, recording: { totalSeconds: 10800 } }),
    ),
  );
  const args = {
    from: date,
    through: '2024-09-23',
    startHour: 8,
    endHour: 13,
    dailyMinutes: 300,
    taskIds: w.tasks.map((t) => t.id),
  };
  const draft = prepare(w, { name: 'studyflow_plan', args }).result;
  assert.equal(w.sessions.length, 0);
  assert.equal(draft.changes.length, 3);
  assert.equal(draft.unscheduledMinutes, 540);
  const fast = prepare(w, { name: 'studyflow_plan', args: { ...args, speed: 1.2 } }).result;
  assert.equal(fast.changes.length, 6);
  const saved = apply(w, ...fast.changes);
  assert.equal(saved.sessions.length, 6);
  assert.throws(() => apply(saved, ...fast.changes), /conflict/);
  const deps = apply(w, change('tasks', { prerequisiteIds: [w.tasks[1].id] }, undefined, w.tasks[0].id));
  assert.match(prepare(deps, { name: 'studyflow_plan', args }).result.unscheduled[0].reason, /prerequisite/);
  assert.throws(
    () => apply(deps, change('tasks', { prerequisiteIds: [w.tasks[0].id] }, undefined, w.tasks[1].id)),
    /Circular/,
  );
});
test('weekly blocks can be edited singly or from the selected week', () => {
  const w = apply(empty, {
    ...change('sessions', { date, title, startHour: 8, durationHours: 2 }),
    repeatWeeks: 4,
  });
  assert.equal(w.sessions.length, 4);
  const edits = apply(w, {
    ...change('sessions', { startHour: 9 }, undefined, w.sessions[2].id),
    scope: 'future',
  });
  assert.deepEqual(
    edits.sessions.map((s) => s.startHour),
    [8, 8, 9, 9],
  );
  assert.equal(inspect(w, 'agenda', { from: date, through: '2024-09-30' }).total, 2);
});
test('new connections deny every sensitive operation, including nested and indirect changes', async () => {
  const { required, defaults } = await import('../src/mcp/permissions.ts');
  assert.ok(Object.values(defaults()).every((x) => !x));
  const grants = required({
    name: 'studyflow_apply',
    args: {
      version: version(empty),
      changes: [change('tasks', { title }), change('notes', { title }), change('focusHistory', {})],
    },
  });
  assert.deepEqual(new Set(grants), new Set(['edit', 'bulk', 'notes', 'history']));
  assert.deepEqual(
    required({
      name: 'studyflow_timer',
      args: { operationId: 'test-123', version: version(empty), action: 'discard' },
    }),
    ['timer', 'remove'],
  );
});

test('topic links follow moves and reject broken references or silent history deletion', async () => {
  const { matchesSyllabusScope, syllabusLinkLabels } = await import('../src/utils/syllabusHierarchy.ts');
  const w = populated(),
    s = w.subjects[0],
    topic = s.chapters[0].topics[0],
    note = w.notes[0],
    task = w.tasks[0];
  const links = { topicIds: [topic.id] };
  const linked = apply(
    w,
    change('notes', { syllabusLinks: links }, undefined, note.id),
    change('tasks', { noteId: note.id, topicId: topic.id }, undefined, task.id),
    change('chapters', { title: 'Destination', subjectId: s.id, unitId: s.units[0].id }, 'new'),
    change('topics', { chapterId: '$new' }, undefined, topic.id),
  );
  const subject = linked.subjects[0];
  assert.ok(
    matchesSyllabusScope(linked.notes[0], subject, { subjectId: s.id, chapterId: subject.chapters[1].id }),
  );
  assert.deepEqual(syllabusLinkLabels(subject, linked.notes[0].syllabusLinks), ['1. Mechanics', topic.title]);
  const unlinked = apply(linked, change('tasks', { noteId: null, topicId: null }, undefined, task.id));
  assert.equal(unlinked.tasks[0].noteId, undefined);
  assert.throws(() => remove(unlinked, 'topics', topic.id), /dependents/);
  assert.throws(
    () => apply(w, change('notes', { syllabusLinks: { topicIds: ['absent'] } }, undefined, note.id)),
    /ambiguous/,
  );
  const quiz = w.quizzes[0],
    card = w.flashcards[0];
  const answered = apply(
    w,
    { ...change('quizzes', {}, undefined, quiz.id), answers: { [quiz.questions[0].id]: 'Newton' } },
    { ...change('flashcards', {}, undefined, card.id), rating: 'good' },
  );
  assert.throws(() => remove(answered, 'quizzes', quiz.id), /protected/);
  assert.throws(() => remove(answered, 'flashcards', card.id), /protected/);
});

test('history corrections preserve breaks, split active time and reject impossible spans', () => {
  const w = populated(),
    id = w.focusHistory[0].id;
  const update = (before, values) => apply(before, change('focusHistory', values, undefined, id));
  const breaks = [{ offsetSeconds: 300, seconds: 600 }];
  const paused = update(w, { breaks });
  assert.deepEqual(read(paused, 'focusHistory', id).record.breaks, breaks);
  assert.equal(inspect(paused, 'progress', { from: date }).items[0].actualSeconds, 300);
  assert.equal(inspect(paused, 'progress', { from: '2024-09-22' }).items[0].actualSeconds, 1500);
  const shifted = update(paused, { time: '18:00', taskId: null });
  assert.deepEqual(read(shifted, 'focusHistory', id).record.breaks, breaks);
  assert.equal(shifted.focusHistory[0].taskId, undefined);
  assert.equal(shifted.focusHistory[0].endedAtMs - shifted.focusHistory[0].startedAtMs, 2400000);
  assert.throws(
    () => update(shifted, { breaks: [...breaks, { offsetSeconds: 600, seconds: 50 }] }),
    /break order/,
  );
  assert.throws(() => update(shifted, { seconds: 50 }), /break order/);
  const cleared = update(shifted, { breaks: [] });
  assert.deepEqual(read(cleared, 'focusHistory', id).record.breaks, []);
});
