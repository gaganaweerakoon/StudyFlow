import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { accentInk, fontStack, scheduledSubject, subjectAccent, textZoom } from './appearance';
import type { StudySession } from '../types/studyflow';

test('Smart Accent follows local day boundaries and skips non-study time', () => {
  const block: StudySession = { id: 'a', title: 'Heat', date: '2026-12-17', dayIndex: 3, subjectId: 'phy',
    startHour: 23, durationHours: 2, blockType: 'study', status: 'upcoming' };
  const at = new Date('2026-12-18T00:01:00+05:30');
  assert.equal(scheduledSubject([block], 'Asia/Colombo', at), 'phy');
  assert.equal(scheduledSubject([block], 'UTC', at), undefined);
  assert.equal(scheduledSubject([block], 'Asia/Colombo', new Date('2026-12-18T01:00:00+05:30')), undefined);
  assert.equal(scheduledSubject([{...block, countsTowardStudy: false}], 'Asia/Colombo', at), undefined);
  assert.equal(scheduledSubject([{...block, status: 'completed'}], 'Asia/Colombo', at), undefined);
});
test('appearance accepts only known fonts and safe colors and bounds imported zoom', () => {
  assert.equal(subjectAccent([{ id:'x', color:'#abc' }], 'x'), '#aabbcc');
  assert.equal(subjectAccent([{ id:'x', color:'#fff', archived:true }], 'x'), undefined);
  assert.equal(subjectAccent([{ id:'x', color:'invalid' }], 'x'), undefined);
  assert.equal(accentInk('#ffff00'), '#101118');
  assert.equal(accentInk('#000055'), '#fff');
  assert.equal(textZoom(999), 130);
  assert.equal(textZoom(0), 90);
  assert.equal(textZoom(NaN), 100);
  assert.equal(fontStack('default'), undefined);
  assert.match(fontStack('source')!, /Source Code Pro Variable/);
});
