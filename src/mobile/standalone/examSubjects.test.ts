import assert from 'node:assert/strict';
import test from 'node:test';
import { toPhone, fromPhone } from '../../companion/desktopRecords';
import { encodeRecords, decodeRecords, marks } from '../../companion/records';
import type { WorkspaceSnapshot } from '../../domain/workspaceTypes';
import { empty, put } from './model';
import { examSubjectIds, examSubjects, setExamSubjects, unlinkExamSubject } from './examSubjects';
import { resetSelected } from './reset';
import { restore, backup } from './storage';

const subjects = ['a', 'b', 'c'].map((id) => ({
  id,
  title: id.toUpperCase(),
  color: '#334455',
  topics: [],
}));
const exam = {
  id: 'exam',
  title: 'Final',
  date: '2027-04-01',
  time: '',
  room: '',
  grade: '',
  subject: 'a',
};

test('All subjects is derived from the complete selection, not a stored wildcard', () => {
  const selected = setExamSubjects(exam, ['a', 'b', 'a']);
  assert.equal(examSubjects(selected, subjects).label, 'A, B');
  assert.equal(examSubjects(selected, subjects.slice(0, 2)).label, 'All subjects');
  assert.equal(examSubjects(setExamSubjects(exam, []), []).label, 'General');
  const single = unlinkExamSubject(selected, 'a');
  assert.deepEqual(examSubjectIds(put([selected], single)[0]), ['b']);
  assert.equal(single.sync, undefined);
  assert.equal(
    resetSelected({ ...empty(), subjects, exams: [selected] }, ['Subjects']).exams[0].subject,
    '',
  );
  assert.deepEqual(
    examSubjectIds(
      resetSelected({ ...empty(), subjects, exams: [selected] }, ['Subjects']).exams[0],
    ),
    [],
  );
});

test('desktop, backup and phone sync retain multiple links and unrelated exam metadata', async () => {
  const initial = {
    tasks: [],
    sessions: [],
    subjects: [],
    goals: [],
    notes: [],
    folders: [],
    exams: [],
    quizzes: [],
    flashcards: [],
    decks: [],
    focusHistory: [],
  } as unknown as WorkspaceSnapshot;
  const desktop = await fromPhone(initial, { ...empty(), subjects, exams: [exam] });
  Object.assign(desktop.exams[0], {
    subjectIds: ['a', 'b', 'c'],
    targetGrade: 'A',
    prepProgress: 40,
  });
  const data = restore(await backup({ ...empty(), ...toPhone(desktop) }));
  assert.equal(examSubjects(data.exams[0], subjects).label, 'All subjects');
  let pc = desktop;
  for (const ids of [['b', 'c'], ['c'], [], ['a', 'c', 'b']]) {
    data.exams[0] = setExamSubjects({ ...data.exams[0], grade: '85' }, ids);
    const phone = decodeRecords(await encodeRecords(data));
    pc = await fromPhone(pc, phone);
    assert.deepEqual(pc.exams[0].subjectIds, ids);
    assert.equal(pc.exams[0].subjectId, ids[0] ?? '');
    assert.equal(pc.exams[0].targetGrade, 'A');
    assert.equal(pc.exams[0].prepProgress, 40);
    assert.deepEqual(await marks(toPhone(pc)), await marks(phone));
  }
});
