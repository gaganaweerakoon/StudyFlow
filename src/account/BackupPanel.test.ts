import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WorkspaceSnapshot } from '../context/AppContext';
import { createV2, previewV2, type PortableV2Preview } from '../portableStudyBackupV2';
import { BackupPanel, BackupPreviewDetails, BackupReviewFlow, type BackupPanelControls } from './BackupPanel';
import { Sessions } from './session';

const identity = { project: 'pilot', uid: 'synthetic', workspace: 'workspace-a', device: 'test-pc', googleSub: 'test-subject' };
const teardown = { stopJobs: async () => {}, clearViews: async () => {}, flush: async () => {}, close: async () => {} };
const current: WorkspaceSnapshot = {
  theme: 'dark', accentColor: '#4F46E5', density: 'comfortable', dashboardWidgets: [],
  subjects: [], tasks: [], sessions: [], goals: [], folders: [], notes: [], decks: [], flashcards: [],
  exams: [], quizzes: [], focusHistory: [], challenges: [], notifications: [], xpPoints: 0,
  preferences: {
    name: 'Student', email: '', major: '', pomodoroFocusMin: 25, pomodoroBreakMin: 5, ambientSound: 'None',
    autoStartBreaks: false, desktopNotifications: false, examReminders: false, weeklyDigest: false,
    reducedMotion: false, highContrastText: false, showFocusStreak: false, localBackupAuto: false,
  },
};
const source = { createdAt: Date.parse('2028-02-29T00:00:00Z'), device: 'test-pc', timeZone: 'Asia/Colombo' };
const backupText = createV2({
  ...current,
  notes: [{ id: 'private-note', title: 'private title', content: 'private body', folderId: 'notes', subjectId: '',
    pinned: false, updatedAt: '2028-02-29', tags: [], linkedResources: ['private resource'],
    attachments: [{ id: 'pdf', name: 'private PDF', type: 'pdf', size: '1 kB', markdown: 'private data' }],
    pdfHighlights: [],
  }],
}, identity, source);
const file = new File([backupText], 'study-backup.json', { type: 'application/json' });

function setup(overrides: Partial<BackupPanelControls> = {}) {
  const sessions = new Sessions();
  const session = sessions.open(identity);
  const restored: { preview: PortableV2Preview; mode: 'separate' }[] = [];
  const controls: BackupPanelControls = {
    download: async () => {},
    inspectFile: async (session, file) => previewV2(await file.text(), session, { snapshot: current, revision: 0, session }),
    restore: async (_session, preview, mode) => {
      restored.push({ preview, mode });
      return { workspaceId: 'separate-restored' };
    },
    ...overrides,
  };
  return { controls, sessions, session, flow: new BackupReviewFlow(session, controls), restored };
}

test('file inspection renders v2 source, warnings, counts and excluded content before separate restore', async () => {
  const { flow, restored } = setup();
  const review = await flow.inspect({ file });
  const markup = renderToStaticMarkup(createElement(BackupPreviewDetails, { review }));
  assert.match(markup, /study-backup\.json/);
  for (const label of ['Version 2', 'test-pc', 'Asia/Colombo', 'Records in this backup', 'Added', 'Changed',
    'Skipped (matching)', 'Conflicting', 'Local only', 'Excluded content', 'Missing local dependencies',
    'separate workspace on this device']) {
    assert.ok(markup.includes(label), label);
  }
  assert.doesNotMatch(markup, /private body|private resource|private PDF/);
  assert.deepEqual(restored, []);
  await assert.rejects(flow.restore({ ...review }), /Inspect the backup again/);
  assert.equal((await flow.restore(review)).workspaceId, 'separate-restored');
  assert.deepEqual(restored, [{ preview: review.preview, mode: 'separate' }]);
  await assert.rejects(flow.restore(review), /Inspect the backup again/);
});

test('inspection errors, canceled reviews and expired sessions cannot restore', async () => {
  const { flow, restored, session, sessions } = setup();
  const canceled = await flow.inspect({ file });
  flow.cancel(canceled);
  await assert.rejects(flow.restore(canceled), /Inspect the backup again/);
  const previous = await flow.inspect({ file });
  await assert.rejects(flow.inspect({ file: new File(['corrupt'], 'bad.json') }), /Invalid StudyFlow portable backup/);
  await assert.rejects(flow.restore(previous), /Inspect the backup again/);
  const valid = await flow.inspect({ file });
  await sessions.leave(session, teardown);
  await assert.rejects(flow.restore(valid), { name: 'AbortError' });
  assert.deepEqual(restored, []);
});

test('Drive inspection is explicit and ignores a reply after an account switch', async () => {
  let resolve!: (value: PortableV2Preview) => void;
  const reply = new Promise<PortableV2Preview>(done => { resolve = done; });
  const calls: string[] = [];
  const { controls, flow, session, sessions, restored } = setup({
    drive: {
      status: async () => { calls.push('status'); return { authorization: 'connected', backups: [] }; },
      authorize: async () => { calls.push('authorize'); },
      upload: async () => { throw new Error('Unexpected upload'); },
      inspect: async (session, id) => { calls.push(session.uid + ' ' + id); return reply; },
    },
  });
  const markup = renderToStaticMarkup(createElement(BackupPanel, { controls, session }));
  assert.match(markup, /Connect Drive for backups/);
  assert.doesNotMatch(markup, /Back up to Drive now|Confirm separate workspace restore/);
  assert.deepEqual(calls, []);
  const driveItem = { ...source, id: 'chosen-drive-object', version: 2, byteSize: file.size };
  const prepared = previewV2(backupText, session, { snapshot: current, revision: 0, session });
  const inspecting = flow.inspect({ driveItem });
  await assert.rejects(flow.inspect({ file }), /in progress/);
  await sessions.leave(session, teardown);
  sessions.open({ ...identity, uid: 'different-account' });
  resolve(prepared);
  await assert.rejects(inspecting, { name: 'AbortError' });
  assert.deepEqual(calls, ['synthetic chosen-drive-object']);
  assert.deepEqual(restored, []);
});
