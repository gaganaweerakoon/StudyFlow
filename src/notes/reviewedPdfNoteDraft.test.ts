import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { PdfStudyNoteDestinationScope, PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';
import {
  canOpenReviewedPdfNoteDraft, REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT, listReviewedPdfNoteDestinations,
  verifyExplicitReviewedPdfNoteDestination,
} from './reviewedPdfNoteDraft';

const scope: PdfStudyNoteDestinationScope = {workspaceId: 'workspace', runId: 'selected-excerpt'};
const subject: PdfStudyNoteSyllabusSubject = {
  id: 'subject', name: 'Subject', code: 'SC', units: [
    {id: 'unit', title: 'Unit'}, {id: 'other-unit', title: 'Other unit'},
    {id: 'archived-unit', title: 'Archived unit', archived: true},
    {id: 'unit-default-subject', title: 'Unassigned'},
  ],
  chapters: [
    {id: 'chapter', unitId: 'unit', title: 'Distinct chapter'},
    {id: 'duplicate-label-a', unitId: 'unit', title: 'Ambiguous Title'},
    {id: 'duplicate-label-b', unitId: 'unit', title: ' ambiguous   title '},
    {id: 'allowed-in-other-unit', unitId: 'other-unit', title: 'Ambiguous Title'},
    {id: 'archived', unitId: 'unit', title: 'Archived chapter', archived: true},
    {id: 'child-in-archived-unit', unitId: 'archived-unit', title: 'Hidden'},
    {id: 'orphan', unitId: 'unit-default-subject', title: 'Missing real parent'},
  ],
};
const path = {subjectId: 'subject', unitId: 'unit', chapterId: 'chapter'};

test('draft has an exact UTF-16 editor ceiling and does not silently slice overlong text', () => {
  assert.equal(canOpenReviewedPdfNoteDraft(''), false);
  const exactly = 'a'.repeat(REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT - 2) + '📘';
  assert.equal(exactly.length, REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT);
  assert.equal(canOpenReviewedPdfNoteDraft(exactly), true);
  assert.equal(canOpenReviewedPdfNoteDraft(exactly + 'a'), false);
});

test('only explicitly selected, live, supported complete subject-unit-chapter paths are offered', () => {
  const options = listReviewedPdfNoteDestinations([subject], scope);
  assert.deepEqual(options, [{
    id: 'subject', label: 'Subject (SC)', units: [
      {id: 'unit', label: 'Unit', chapters: [{id: 'chapter', label: 'Distinct chapter'}]},
      {id: 'other-unit', label: 'Other unit', chapters: [{id: 'allowed-in-other-unit', label: 'Ambiguous Title'}]},
    ],
  }]);
  const explicit = verifyExplicitReviewedPdfNoteDestination([subject], scope, path);
  assert.ok(explicit);
  assert.deepEqual(explicit.binding.scope, {...scope, subjectId: undefined});
  assert.deepEqual(explicit.binding.path, path);
  for(const blocked of [
    {...path, chapterId: undefined}, {...path, chapterId:'archived'},
    {...path, chapterId:'duplicate-label-a'}, {...path, chapterId:'allowed-in-other-unit'},
    {...path, unitId:'archived-unit', chapterId:'child-in-archived-unit'},
    {...path, unitId:'unit-default-subject', chapterId:'orphan'},
  ]) assert.equal(verifyExplicitReviewedPdfNoteDestination([subject], scope, blocked), undefined);
});

test('duplicate IDs, indistinguishable visible labels, and a moved catalogue path fail closed', () => {
  const duplicateChapter = {...subject, chapters: [...subject.chapters, {...subject.chapters[0],title:'Other display label'}]};
  assert.deepEqual(listReviewedPdfNoteDestinations([duplicateChapter], scope), []);
  assert.deepEqual(listReviewedPdfNoteDestinations([subject, {...subject, id:'other-subject'}], scope), []);
  assert.deepEqual(listReviewedPdfNoteDestinations([subject, {...subject,name:'Other display name'}], scope), []);
  assert.deepEqual(listReviewedPdfNoteDestinations([{...subject, archived:true}], scope), []);
  assert.deepEqual(listReviewedPdfNoteDestinations([subject], {...scope, subjectId:'different-subject'}), []);
  const moved = {...subject, chapters: [{...subject.chapters[0],unitId:'other-unit'}]};
  assert.equal(verifyExplicitReviewedPdfNoteDestination([moved], scope, path), undefined);
});
