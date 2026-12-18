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
  preferences: { private: 'hidden' },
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
