import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {projectStudyGenerationNote as project} from './studyGenerationNoteSources';
import {createStudyGenerationScopeCatalog as plan, resolveStudyGenerationScope as pick} from './studyGenerationScope';

const note={id:'local',content:'  Plain note Markdown.  ',attachments:[]};
test('ordinary stored Markdown may be selected in full without claiming external figures or documents',()=>{
  const c=plan(project(note,'fresh'));
  assert.equal(c.entireNoteText,'available');
  assert.equal(pick(c,c.choices[0]).status,'ready');
  assert.deepEqual(c.pdfCoverage,[]);
});
test('same-name attachments are not assigned to the reader; cached count remains unverified',()=>{
  const c=plan(project({...note,pdf:{name:'duplicate.pdf',data:'JVBERi0-example',marks:[],pages:[
    {structured:true,hasText:true,text:'Cached viewer page one'},
    {structured:true,hasText:false,text:'UNREADABLE_CACHE'},
    {structured:true,hasText:false,ocrComplete:true,text:'OCR text on viewer page three'},
  ]},attachments:[
    {id:'a',name:'duplicate.pdf',type:'pdf',size:'unknown',markdown:'UNAPPROVED_ATTACHMENT'},
    {id:'b',name:'duplicate.pdf',type:'pdf',size:'unknown',markdown:'OTHER_ATTACHMENT'},
  ]},'fresh'));
  assert.equal(c.entireNoteText,'unverified_sources');
  assert.equal(c.pdfCoverage.length,3);
  assert.equal(c.pdfCoverage[0].viewerPageCount,undefined);
  assert.deepEqual(c.pdfCoverage[0].readableViewerPages,[1,3]);
  assert.deepEqual(c.pdfCoverage[0].unreadableViewerPages,[2]);
  const texts=c.choices.map(option=>pick(c,option)).flatMap(r=>r.status==='ready'?[r.text]:[]);
  assert.doesNotMatch(texts.join('\n'),/UNREADABLE_CACHE|UNAPPROVED_ATTACHMENT|OTHER_ATTACHMENT/u);
  assert.ok(c.choices.some(option=>option.label==='PDF 1, viewer page 3'));
});
test('unstructured cache and old Markdown page markers cannot assert viewer-page provenance',()=>{
  const c=plan(project({...note,content:'<!-- Page 50 -->\nNotes from unknown viewer coverage',
    pdf:{name:'loose.pdf',data:'JVBERi0-example',marks:[],pages:[
      {structured:false,hasText:true,text:'UNNUMBERED_CACHE'},
    ]}},'fresh'));
  assert.equal(c.entireNoteText,'unverified_sources');
  assert.equal(c.choices.some(option=>option.kind==='viewer_page'),false);
  assert.ok(c.choices.every(option=>option.label.includes('coverage unverified')));
});

test('reviewed local PDF excerpt remains an unverified source in existing study generation after paste', () => {
  const c = plan(project({...note, content: '<!-- StudyFlow PDF text excerpt -->\n\n### PDF 2, viewer page 69\n\nEXACT_FINAL_EXCERPT'}, 'fresh'));
  assert.equal(c.entireNoteText, 'unverified_sources');
  assert.ok(c.choices.length);
  const selection = pick(c, c.choices[0]);
  assert.equal(selection.status, 'ready');
  assert.match(selection.status === 'ready' ? selection.text : '', /EXACT_FINAL_EXCERPT/u);
  assert.ok(c.choices.every(option => option.kind !== 'viewer_page'));
});
