import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {
  createStudyGenerationScopeCatalog as create, resolveStudyGenerationScope as pick,
  MAX_STUDY_GENERATION_SOURCE_CHARACTERS as defaultCap,
  type StudyGenerationScopeCatalog, type StudyGenerationScopeChoice, type StudyGenerationScopeInput,
} from './studyGenerationScope';

const base = (body: string): StudyGenerationScopeInput =>
  ({noteId: 'local-note-id', noteVersion: 'version-a', body, bodyProvenance: 'note_text'});
function choice(catalog: StudyGenerationScopeCatalog, predicate: (value: StudyGenerationScopeChoice) => boolean) {
  const match = catalog.choices.find(predicate);
  assert.ok(match);
  return match;
}
function resolved(catalog: StudyGenerationScopeCatalog, option: StudyGenerationScopeChoice) {
  const result = pick(catalog, option);
  if (result.status !== 'ready') throw new Error('Expected authorized current option');
  assert.equal(result.text.length, option.contextCharacters);
  assert.ok(result.text.length <= catalog.cap);
  return result;
}

test('boundary includes exact transport labels, separators and literal text; one extra code unit rules out full scope', () => {
  const fixture: StudyGenerationScopeInput = {
    ...base('  Intro\r\nකාර්යය\n  '),
    pdfs: [{sourceId: 'pdf-private', viewerPageCount: 2, pages: [
      {viewerPage: 1, text: '  First page  '},
      {viewerPage: 2, text: 'Last viewer page PDF_TAIL_CANARY\n'},
    ]}],
  };
  const expected = 'Note text\n  Intro\r\nකාර්යය\n  \n\nPDF 1, viewer page 1\n  First page  \n\nPDF 1, viewer page 2\nLast viewer page PDF_TAIL_CANARY\n';
  const exact = create(fixture, expected.length);
  assert.equal(exact.entireNoteText, 'available');
  const whole = choice(exact, option => option.kind === 'entire_note_text');
  assert.equal(whole.label, 'Entire note text');
  assert.equal(resolved(exact, whole).text, expected);
  assert.ok(!JSON.stringify(whole).includes('PDF_TAIL_CANARY'));
  assert.deepEqual(whole.ranges.map(range => range.origin), ['note_body', 'pdf_page', 'pdf_page']);
  const clipped = create(fixture, expected.length - 1);
  assert.equal(clipped.entireNoteText, 'over_cap');
  assert.equal(clipped.choices.some(option => option.kind === 'entire_note_text'), false);
  assert.deepEqual(pick(clipped), {status:'blocked', reason:'select_scope'});
  assert.match(resolved(clipped, choice(clipped, option => option.label.endsWith('page 2'))).text, /PDF_TAIL_CANARY/u);
});

test('28,000 cap fits exact full text but refuses the old prefix behavior when one unit over', () => {
  const textPrefix = 'Note text\n';
  const ending = ' FINAL_END_HERE_12345';
  const essay = 'x'.repeat(defaultCap - textPrefix.length - ending.length - 1) + ending;
  assert.equal(essay.length + textPrefix.length, defaultCap - 1);
  const inside = create(base(essay + '!'));
  assert.equal(inside.entireNoteText, 'available');
  assert.equal(resolved(inside, inside.choices[0]).text.length, defaultCap);
  const over = create(base(essay + '!?'));
  assert.equal(over.entireNoteText, 'over_cap');
  assert.ok(over.choices.length > 0 && over.choices.every(option => option.kind === 'bounded_excerpt'));
  assert.deepEqual(pick(over), {status:'blocked', reason:'select_scope'});
  const suffix = resolved(over, choice(over, option => option.label.endsWith('tail')));
  assert.ok(suffix.text.endsWith('FINAL_END_HERE_12345!?'));
});

test('large Markdown offers genuine headings and last page; fenced pseudo-headings and duplicate labels do not confuse choices', () => {
  const note = {
    ...base('Intro material\n# Repeated\n' + 'b'.repeat(180) +
      '\n\x60\x60\x60md\n# Do not split a fenced example\n\x60\x60\x60\n# Repeated\nLATE_HEADING_CANARY ends here.'),
    pdfs: [{sourceId: 'reader', viewerPageCount: 3, pages: [1, 2, 3].map(viewerPage =>
      ({viewerPage, text: viewerPage === 3 ? 'LATE_PDF_PAGE_CANARY' : 'Earlier page'}))}],
  };
  const catalog = create(note, 105);
  assert.equal(catalog.entireNoteText, 'over_cap');
  assert.equal(catalog.choices.some(option => option.label.includes('Do not split')), false);
  const heading = choice(catalog, option => option.kind === 'heading' && option.label === 'Heading: Repeated');
  assert.match(resolved(catalog, heading).text, /LATE_HEADING_CANARY/u);
  const page = choice(catalog, option => option.kind === 'viewer_page' && option.label.endsWith('page 3'));
  assert.match(resolved(catalog, page).text, /LATE_PDF_PAGE_CANARY/u);
  assert.deepEqual(page.ranges[0], {origin:'pdf_page',sourceId:'reader',sourceNumber:1,viewerPage:3,start:0,end:20});
});

test('bounded excerpts never split a surrogate pair and the tail is explicit for an oversized PDF page', () => {
  const label = 'PDF 1, viewer page 4 · excerpt 1\n';
  const cap = label.length + 31;
  const body = 'x'.repeat(30) + '🚀' + 'e'.repeat(60) + ' TERMINAL_CANARY🚀';
  const catalog = create({...base(''), pdfs:[{sourceId:'reader',viewerPageCount:4,pages:[{viewerPage:4,text:body}]}]},cap);
  assert.equal(catalog.entireNoteText,'unverified_sources');
  assert.equal(catalog.choices.some(option => option.kind === 'viewer_page'),false);
  const first = resolved(catalog, choice(catalog,option=>option.label.endsWith('excerpt 1')));
  assert.equal(first.text,label+'x'.repeat(30));
  const options = catalog.choices.map(option => resolved(catalog, option));
  assert.ok(options.every(option => new TextDecoder().decode(new TextEncoder().encode(option.text)) === option.text));
  assert.ok(options.every(option => option.choice.ranges[0].origin === 'pdf_page' && option.choice.ranges[0].viewerPage === 4));
  const tail = options.find(option => option.choice.label.endsWith('tail'));
  assert.ok(tail?.text.endsWith('TERMINAL_CANARY🚀'));
  assert.equal(tail?.choice.ranges[0].end,body.length);
});

test('known scans, unreliable text, unobserved pages and unknown inventory cannot be promoted to entire text', () => {
  const note: StudyGenerationScopeInput = {...base('Trusted note body'), pdfs:[
    {sourceId:'primary',viewerPageCount:7,pages:[
      {viewerPage:1,text:'First selectable body',hasText:true},
      {viewerPage:2,unavailable:'scan',text:'UNREADABLE_SCAN_MUST_NOT_SEND'},
      {viewerPage:3,text:'UNRELIABLE_LAYER_MUST_NOT_SEND',unreliableText:true,ocrComplete:true},
      {viewerPage:4,text:'OCR-recovered text',hasText:false,ocrComplete:true},
      {viewerPage:5,text:'',unavailable:'blank'},
      {viewerPage:6,text:''},
    ]},
    {sourceId:'legacy-without-viewer-data'},
  ]};
  const catalog = create(note);
  assert.equal(catalog.entireNoteText,'unverified_sources');
  assert.deepEqual(catalog.pdfCoverage[0].readableViewerPages,[1,4]);
  assert.deepEqual(catalog.pdfCoverage[0].unreadableViewerPages,[2,3,6]);
  assert.deepEqual(catalog.pdfCoverage[0].blankViewerPages,[5]);
  assert.equal(catalog.pdfCoverage[0].missingViewerPageCount,1);
  assert.equal(catalog.pdfCoverage[1].inventoryUnverified,true);
  const content=catalog.choices.map(option=>resolved(catalog,option).text).join('\n');
  assert.match(content,/OCR-recovered text/u);
  assert.doesNotMatch(content,/UNREADABLE_SCAN|UNRELIABLE_LAYER/u);
  assert.equal(catalog.choices.some(option=>option.kind==='entire_note_text'),false);
});

test('legacy mixed Markdown can only be a bounded unverified excerpt; headings do not invent PDF viewer positions', () => {
  const catalog = create({
    ...base('# PDF Page 90\nNOT_AN_ACTUAL_VIEWER_PAGE'), bodyProvenance:'legacy_mixed',
    pdfs:[{sourceId:'cached'}],
  });
  assert.equal(catalog.entireNoteText,'unverified_sources');
  const [option] = catalog.choices;
  assert.equal(option.kind,'bounded_excerpt');
  assert.match(option.label,/coverage unverified/u);
  assert.match(resolved(catalog,option).text,/NOT_AN_ACTUAL_VIEWER_PAGE/u);
  assert.equal(option.ranges[0].origin,'note_body');
  assert.equal(catalog.choices.some(entry=>entry.kind==='heading'||entry.kind==='viewer_page'),false);
});

test('wrong-note, stale same-ID or deserialized selection has no fallback', () => {
  const a = create(base('# Shared title\nOne exact source'));
  const other = create({...base('# Shared title\nDifferent note'),noteId:'another-note'});
  const edited = create({...base('# Shared title\nChanged behind the picker'),noteVersion:'version-a'});
  const original = choice(a, option=>option.kind==='heading');
  for (const foreign of [other,edited]) {
    assert.equal(choice(foreign,option=>option.kind==='heading').id,original.id);
    assert.deepEqual(pick(foreign,original),{status:'blocked',reason:'wrong_or_stale_scope'});
  }
  assert.deepEqual(pick(a,JSON.parse(JSON.stringify(original))),{status:'blocked',reason:'wrong_or_stale_scope'});
  assert.match(resolved(a,original).text,/One exact source/u);
});

test('duplicate viewer positions, bad inventory and empty text fail closed without picking one range arbitrarily', () => {
  const catalog=create({...base(''),pdfs:[
    {sourceId:'bad-index',viewerPageCount:2,pages:[
      {viewerPage:1,text:'AMBIGUOUS_PAGE_ONE'},
      {viewerPage:1,text:'ALTERNATE_AMBIGUOUS_PAGE_ONE'},
      {viewerPage:3,text:'OUT_OF_VIEWER_RANGE'},
    ]},
    {sourceId:'colliding',viewerPageCount:1,pages:[{viewerPage:1,text:'COLLISION_ONE'}]},
    {sourceId:'colliding',viewerPageCount:1,pages:[{viewerPage:1,text:'COLLISION_TWO'}]},
  ]});
  assert.equal(catalog.entireNoteText,'no_readable_text');
  assert.equal(catalog.choices.length,0);
  assert.equal(catalog.pdfCoverage[0].inventoryUnverified,true);
  assert.deepEqual(catalog.pdfCoverage[0].unreadableViewerPages,[1]);
  assert.equal(create(base('    \n')).entireNoteText,'no_readable_text');
  assert.throws(()=>create(base('text'),defaultCap+1),/cap/iu);
});

test('known blank inventory is accounted separately but does not invent a context page', () => {
  const source={...base('Body'),pdfs:[{sourceId:'clean',viewerPageCount:2,pages:[
    {viewerPage:2,text:'One known page'},
    {viewerPage:1,unavailable:'blank' as const},
  ]}]};
  const catalog=create(source);
  assert.equal(catalog.entireNoteText,'available');
  const all=resolved(catalog,choice(catalog,option=>option.kind==='entire_note_text'));
  assert.match(all.text,/PDF 1, viewer page 2/u);
  assert.doesNotMatch(all.text,/PDF 1, viewer page 1/u);
  assert.deepEqual(catalog.pdfCoverage[0].blankViewerPages,[1]);
  const conflicting=create({...source,pdfs:[{...source.pdfs[0],pages:[
    {viewerPage:1,hasText:true,unavailable:'blank'},
    {viewerPage:2,text:'One known page'},
  ]}]});
  assert.equal(conflicting.entireNoteText,'unverified_sources');
});
