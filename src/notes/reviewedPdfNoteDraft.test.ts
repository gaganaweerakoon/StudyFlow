import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { projectStudyGenerationNote } from './studyGenerationNoteSources';
import { createStudyGenerationScopeCatalog, resolveStudyGenerationScope } from './studyGenerationScope';
import type { PdfStudyNoteDestinationScope, PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';
import {
  canOpenReviewedPdfNoteDraft, REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT, listReviewedPdfNoteDestinations,
  verifyExplicitReviewedPdfNoteDestination, prepareReviewedPdfNoteMarkdown, suggestCurrentReviewedPdfNoteChapter, type ReviewedPdfNoteDraftSeed,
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


const seed: ReviewedPdfNoteDraftSeed = {
  scope, text:'Unchanged original source', mode:'study', includedPages:2,
  inspectedSelectionPages:69, unavailablePages:4, excludedFiles:1, partial:true,
};
const empty = {subjectId:'',unitId:'',chapterId:''};
const confirmed = verifyExplicitReviewedPdfNoteDestination([subject],scope,path);

test('portable edited Markdown preserves authored text and one current verified syllabus reference without private IDs', () => {
  const edited = '\n**Edited material**\r\n\rතාපය and a late section.  \r';
  const result = prepareReviewedPdfNoteMarkdown({
    seed, subjects:[subject], confirmed, selection:path, title:'My [draft] <title>', body:edited,
  });
  assert.equal(result.status,'ready');
  if(result.status!=='ready') return;
  assert.equal(result.hasDestination,true);
  assert.equal(result.bodyEdited,true);
  assert.match(result.text,/^<!-- StudyFlow PDF text excerpt -->\n\n# My \\\[draft\\\] \\<title\\>/u);
  assert.match(result.text,/Syllabus reference \(not assigned in StudyFlow\): Subject → Unit → Distinct chapter/u);
  assert.match(result.text,/2 included of 69 viewer pages.*4 unavailable.*1 PDF files excluded/u);
  assert.match(result.text,/not a faithful transcript.*Partial source.*does not verify full PDF coverage/u);
  assert.ok(result.text.endsWith('\n\n\n**Edited material**\n\nතාපය and a late section.  \n'));
  assert.doesNotMatch(result.text,/selected-excerpt|Unchanged original source/u);
});

test('unplaced is explicit, incomplete or stale destinations never silently fall back to unplaced', () => {
  const context = {seed, subjects:[subject],title:'Heading',body:seed.text};
  const unplaced = prepareReviewedPdfNoteMarkdown({...context,selection:empty});
  assert.ok(unplaced.status==='ready' && !unplaced.hasDestination && !unplaced.bodyEdited);
  if(unplaced.status==='ready') assert.match(unplaced.text,/None selected.*\n/u);
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,selection:path}).status,'destination_unconfirmed');
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,selection:{...empty,subjectId:path.subjectId}}).status,'destination_unconfirmed');
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,selection:empty,confirmed}).status,'destination_unconfirmed');
  const moved = {...subject,chapters:[{...subject.chapters[0],unitId:'other-unit'}]};
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,subjects:[moved],selection:path,confirmed}).status,'destination_unconfirmed');
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,seed:{...seed,scope:{...scope,runId:'new run'}},selection:path,confirmed}).status,'destination_unconfirmed');
});

test('blank and over-limit edited drafts do not create a truncated export', () => {
  const context = {seed,subjects:[subject],selection:empty,title:'Heading',body:'edited'};
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,title:'\r\n\t '}).status,'blank_title');
  assert.equal(prepareReviewedPdfNoteMarkdown({...context,body:'\n '}).status,'blank_body');
  assert.equal(prepareReviewedPdfNoteMarkdown({...context, body:'x'.repeat(REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT+1)}).status,'over_limit');
});

test('manually pasted portable export keeps PDF-origin coverage unverified in existing Practice Tests and Flashcards', () => {
  const markdown = prepareReviewedPdfNoteMarkdown({
    seed, subjects:[subject],selection:empty,title:'Edited study note',body:'### My selected section\n\nEdited grounded study canary.',
  });
  if(markdown.status!=='ready') throw new Error('Unexpected export blocker');
  const note = {id:'manual-pasted-note',content:markdown.text,attachments:[]};
  const catalogue = createStudyGenerationScopeCatalog(projectStudyGenerationNote(note,'manual-paste-version'));
  assert.equal(catalogue.entireNoteText,'unverified_sources');
  assert.ok(catalogue.choices.length > 0);
  assert.ok(catalogue.choices.every(choice => choice.kind !== 'viewer_page'));
  // Unverified PDF-derived notes intentionally offer bounded excerpts rather
  // than promising that Markdown headings map to original PDF viewer pages.
  const chosen = catalogue.choices.find(choice => {
    const selected = resolveStudyGenerationScope(catalogue,choice);
    return selected.status === 'ready' && selected.text.includes('Edited grounded study canary.');
  });
  assert.ok(chosen);
  const resolved = resolveStudyGenerationScope(catalogue,chosen);
  assert.ok(resolved.status==='ready' && resolved.text.includes('Edited grounded study canary.'));
});

test('chapter suggestion carries no binding and only reflects an unambiguous current Notes path', () => {
  const opened = {...scope,subjectId:subject.id};
  const suggestion = suggestCurrentReviewedPdfNoteChapter([subject],opened,path);
  assert.deepEqual(suggestion,{path,display:{subject:'Subject (SC)',unit:'Unit',chapter:'Distinct chapter'}});
  assert.ok(suggestion);
  assert.equal(Object.hasOwn(suggestion,'binding'),false);
  for (const chapterId of [undefined,'duplicate-label-a','archived','orphan','allowed-in-other-unit']) {
    assert.equal(suggestCurrentReviewedPdfNoteChapter([subject],opened,{...path,chapterId}),undefined);
  }
  assert.equal(suggestCurrentReviewedPdfNoteChapter([subject],{...opened,subjectId:'unrelated'},path),undefined);
  const moved = {...subject,chapters:subject.chapters.map(item=>item.id===path.chapterId
    ? {...item,unitId:'other-unit'} : item)};
  assert.equal(suggestCurrentReviewedPdfNoteChapter([moved],opened,path),undefined);
  assert.equal(suggestCurrentReviewedPdfNoteChapter([subject,{...subject,name:'Looks distinct'}],opened,path),undefined);
  const seed: ReviewedPdfNoteDraftSeed = {scope:opened,text:'Excerpt',mode:'study',
    includedPages:1,inspectedSelectionPages:2,unavailablePages:0,excludedFiles:0,partial:true,suggestedNotesChapter:path};
  const args = {seed,body:seed.text,title:'Explicit confirmation',subjects:[subject],selection:suggestion.path};
  assert.equal(prepareReviewedPdfNoteMarkdown(args).status,'destination_unconfirmed');
  const confirmed=verifyExplicitReviewedPdfNoteDestination([subject],opened,suggestion.path);
  assert.equal(prepareReviewedPdfNoteMarkdown({...args,confirmed}).status,'ready');
  assert.equal(prepareReviewedPdfNoteMarkdown({...args,confirmed,subjects:[moved]}).status,'destination_unconfirmed');
});
