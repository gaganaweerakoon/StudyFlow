import assert from 'node:assert/strict';
import test from 'node:test';
import { fromPhone } from '../../src/companion/desktopRecords';
import type { FocusTimerState, WorkspaceSnapshot } from '../../src/domain/workspaceTypes';
import { empty } from '../../src/mobile/standalone/model';

test('incoming completed history preserves an engaged Windows timer and rejects its own run IDs', async () => {
  const timer: FocusTimerState = {
    mode: 'Countdown', phase: 'break', running: false, runId: 'windows-run', mobileRunId: 'phone-run',
    elapsedSeconds: 0, secondsLeft: 180, totalSeconds: 300, subjectId: '', taskTitle: 'Study',
    cycleCount: 1, miniVisible: false, completionModalOpen: false, lastCompletedMinutes: 15,
  };
  const focusClock = { at: 1, timer };
  const workspace = {
    focusClock, tasks: [], sessions: [], subjects: [], goals: [], notes: [], folders: [],
    exams: [], quizzes: [], flashcards: [], decks: [], focusHistory: [],
  } as unknown as WorkspaceSnapshot;
  const source = empty();
  const row = { id: 'separate-run', title: 'Offline', subject: '', task: '', ms: 30_000, date: '2026-12-22', rating: 3 };
  source.logs = [row];
  const merged = await fromPhone(workspace, source);
  assert.equal(merged.focusClock, focusClock);
  assert.equal(merged.focusHistory[0].id, row.id);

  for (const id of [timer.runId!, timer.mobileRunId!]) {
    source.logs = [{ ...row, id }];
    await assert.rejects(fromPhone(workspace, source), /Finish the current Windows timer/);
  }
  assert.deepEqual(workspace.focusHistory, []);
  assert.equal(workspace.focusClock, focusClock);
});
