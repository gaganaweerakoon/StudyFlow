import test from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteExport } from './databaseExport';
import { inspectSqliteDatabaseBytes, validateWorkspaceStructure } from './databaseImport';

test('SQLite export is restorable without account links and leaves live settings intact', async () => {
  const snapshot = validateWorkspaceStructure({
    subjects: [], tasks: [], goals: [], notes: [], sessions: [], flashcards: [], exams: [], focusHistory: [],
    preferences: { name: 'ආයුබෝවන්', textZoom: 120, googleAccount: { email: 'private@example.com' } },
    nativeCalendarSync: { enabled: true },
  });
  const source = structuredClone(snapshot);
  const bytes = await createSqliteExport(snapshot);
  const exported = await inspectSqliteDatabaseBytes(bytes, 'test.sqlite', { stripCloudIntegrations: false });
  assert.equal(exported.format, 'studyflow-v2');
  assert.equal(exported.integrityStatus, 'ok');
  assert.equal(exported.workspace.preferences.name, 'ආයුබෝවන්');
  assert.equal(exported.workspace.preferences.textZoom, 120);
  assert.equal(exported.workspace.preferences.googleAccount, undefined);
  assert.equal(exported.workspace.nativeCalendarSync, undefined);
  assert.deepEqual(snapshot, source);
});
