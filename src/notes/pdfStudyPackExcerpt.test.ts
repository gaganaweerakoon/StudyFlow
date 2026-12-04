import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createPdfStudyNotePlan } from './pdfStudyNoteCoverage';
import { buildReviewedPdfStudyExcerpt, createPdfStudyPackCatalog, pdfStudyPackPageKey, REVIEWED_PDF_EXCERPT_MARKER } from './pdfStudyPackExcerpt';
import {beginPdfStudyBlockReview,listPdfStudyTextBlocks,updatePdfStudyBlockChoice,verifiedPdfStudyBlockReview,PDF_STUDY_BLOCK_MAX,PDF_STUDY_BLOCK_TEXT_LIMIT} from './pdfStudyTextBlocks';
import {createStructuredPdfStudyFixture} from './localPdfStructuredFixture';
import type { PdfStudyRunProviderRequest } from './pdfStudyNoteRun';
import {buildLocalPdfStudyOutline,type PdfStudyOutlineGroup} from './localPdfStudyOutline';
import type { PdfStudyRunInput } from './pdfStudyNoteRun';

const sources: PdfStudyRunInput['sources'] = [{
  sourceId: 'first', sourceVersion: 'first-version', contentSha256: 'a'.repeat(64),
  fileName: 'overlap.pdf', pageCount: 5, selectedPages: [1, 2, 3, 4, 5],
  pages: [
    {pageNumber: 1, textState: 'text', text: '1. What is UNSOLVED?\n2. Why is this another question?'},
    {pageNumber: 2, textState: 'text', text: 'Formula & full steps EXACT_ALPHA\nරසායන විද්‍යාව'},
    {pageNumber: 3, textState: 'scan'},
    {pageNumber: 4, textState: 'blank'},
  ],
}, {
  sourceId: 'second', sourceVersion: 'second-version', contentSha256: 'b'.repeat(64),
  fileName: 'overlap.pdf', pageCount: 2, selectedPages: [2],
  pages: [{pageNumber: 2, textState: 'text', text: 'What does it mean? A worked explanation EXACT_OMEGA'}],
}];
const catalog = createPdfStudyPackCatalog(sources, createPdfStudyNotePlan('run', sources));
const key = pdfStudyPackPageKey;

test('study pack accounts for page exclusion without implying completeness', () => {
  assert.deepEqual([catalog.total, catalog.reviewable.length, catalog.unavailable, catalog.blank, catalog.uninspected], [7, 3, 2, 1, 1]);
  const partial = buildReviewedPdfStudyExcerpt(catalog, 'study', new Map([
    [key('first', 1), 'include'], [key('first', 2), 'include'], [key('second', 2), 'exclude'], [key('first', 3), 'include'],
  ]));
  assert.equal(partial.text, REVIEWED_PDF_EXCERPT_MARKER + '\n\n### PDF 1, viewer page 2\n\n' + sources[0].pages[1].text);
  assert.deepEqual([partial.partial, partial.questionLists, partial.excluded, partial.unreviewed], [true, 1, 1, 0]);
  assert.doesNotMatch(partial.text, /UNSOLVED|OMEGA|overlap\.pdf/u);
});

test('faithful extracted-text mode permits question lists in physical document order without adding other pages', () => {
  const decisions = new Map([[key('second', 2), 'include'], [key('first', 1), 'include']] as const);
  const result = buildReviewedPdfStudyExcerpt(catalog, 'transcription', decisions);
  assert.equal(result.text, REVIEWED_PDF_EXCERPT_MARKER + '\n\n### PDF 1, viewer page 1\n\n' + sources[0].pages[0].text +
    '\n\n### PDF 2, viewer page 2\n\n' + sources[1].pages[0].text);
  assert.equal(result.questionLists, 0);
  assert.equal(result.unreviewed, 1);
  assert.doesNotMatch(result.text, /ALPHA/u);
  assert.equal(buildReviewedPdfStudyExcerpt(catalog, 'study', new Map()).text, '');
});

test('an inventory does not accept text under a different source digest/version or absent viewer anchor', () => {
  const inventory = createPdfStudyNotePlan('old', sources);
  const result = createPdfStudyPackCatalog([{...sources[0], sourceVersion: 'new'}, sources[1]], inventory);
  assert.deepEqual(result.reviewable.map(page => page.key), [key('second', 2)]);
  assert.equal(result.unavailable, 4);
});

test('preview and clipboard share textarea-compatible LF while source text and selection stay unchanged', () => {
  const raw = 'Alpha\r\n  තාපය\r\n\rBeta  \rGamma';
  const source = {...sources[0], pages: [{pageNumber: 2, textState: 'text' as const, text: raw}]};
  const projection = createPdfStudyPackCatalog([source], createPdfStudyNotePlan('same-unmodified-source', [source]));
  const choice = key(source.sourceId, 2);
  const review = buildReviewedPdfStudyExcerpt(projection, 'transcription', new Map([[choice, 'include']]));
  const expected = REVIEWED_PDF_EXCERPT_MARKER + '\n\n### PDF 1, viewer page 2\n\nAlpha\n  තාපය\n\nBeta  \nGamma';
  assert.equal(review.text, expected);
  assert.equal(review.included[0].key, choice);
  assert.equal(review.included[0].text, raw);
  assert.equal(source.pages[0].text, raw);
  assert.equal(projection.runId, 'same-unmodified-source');
});


test('exact teaching blocks respect physical order, preserved Unicode, CRLF and explicit choices', () => {
  const raw = '  රසායන විද්‍යාව 👩🏽‍🔬 THEORY  \r\nQ1: UNSOLVED\n\nA: WORKED \u200CEND\rUNCLEAR';
  const [theory,exercise,answer,unclear] = listPdfStudyTextBlocks(raw).blocks;
  const page = {...catalog.reviewable[0],text:raw,questionList:true};
  const same = {...catalog,reviewable:[page]};
  assert.equal(theory.text,'  රසායන විද්‍යාව 👩🏽‍🔬 THEORY  ');
  assert.equal(answer.text,'A: WORKED \u200CEND');
  const fromSource = (block: typeof theory) => raw.slice(block.start,block.end);
  assert.equal(fromSource(theory),theory.text);
  assert.equal(fromSource(answer),answer.text);
  let review = beginPdfStudyBlockReview(catalog.runId,page.anchor);
  for (const [block,choice] of [[answer,'include'],[exercise,'exclude'],[theory,'include'],[unclear,'unclear']] as const) {
    const next = updatePdfStudyBlockChoice(review,catalog.runId,page.anchor,raw,block,choice);
    assert.ok(next);
    review = next;
  }
  const partial = buildReviewedPdfStudyExcerpt(same,'study',new Map(),new Map([[page.key,review]]));
  assert.equal(partial.partialPages,1);
  assert.match(partial.text,/THEORY[\s\S]*WORKED/u);
  assert.doesNotMatch(partial.text,/UNSOLVED|UNCLEAR/u);
  assert.deepEqual(partial.included[0].approvedBlocks?.map(block=>block.number),[1,3]);
  const literal = buildReviewedPdfStudyExcerpt(same,'transcription',new Map([[page.key,'include']]),new Map([[page.key,review]]));
  assert.equal(literal.partialPages,0);
  assert.match(literal.text,/UNSOLVED[\s\S]*UNCLEAR/u);
  assert.ok(literal.text.endsWith(raw.replace(/\r\n?/gu,'\n')));
});

test('a stale source, offset or reordered decision cannot fall back to whole-page approval', () => {
  const page = {...catalog.reviewable[0],text:'Theory\nExercise\nAnswer',questionList:false};
  const same = {...catalog,reviewable:[page]};
  const selected = listPdfStudyTextBlocks(page.text).blocks;
  const initial = beginPdfStudyBlockReview(catalog.runId,page.anchor);
  const selection = updatePdfStudyBlockChoice(initial,catalog.runId,page.anchor,page.text,selected[0],'include');
  assert.ok(selection);
  const decisions = new Map([[page.key,'include']] as const);
  const stale = (runId: string, alteredPage=page) => buildReviewedPdfStudyExcerpt({...same,runId,reviewable:[alteredPage]},
    'study',decisions,new Map([[page.key,selection]])).text;
  assert.equal(stale('new-source-run'),'');
  assert.equal(stale(catalog.runId,{...page,anchor:{...page.anchor,sourceVersion:'new-version'}}),'');
  assert.equal(stale(catalog.runId,{...page,anchor:{...page.anchor,pageNumber:2}}),'');
  assert.equal(stale(catalog.runId,{...page,text:' '+page.text}),'');
  assert.equal(updatePdfStudyBlockChoice(initial,catalog.runId,page.anchor,page.text,{...selected[0],start:1},'include'),undefined);
  const example = updatePdfStudyBlockChoice(selection,catalog.runId,page.anchor,page.text,selected[2],'include');
  assert.ok(example);
  assert.equal(verifiedPdfStudyBlockReview({...example,decisions:example.decisions.slice().reverse()},catalog.runId,page.anchor,page.text),undefined);
});

test('block review never silently truncates a line inside an oversized page', () => {
  const skipped = listPdfStudyTextBlocks('x'.repeat(PDF_STUDY_BLOCK_TEXT_LIMIT+1)+'\r\nwhole second block');
  assert.equal(skipped.incomplete,true);
  assert.deepEqual(skipped.blocks.map(block=>[block.number,block.text]),[[2,'whole second block']]);
  const limited = listPdfStudyTextBlocks(Array.from({length:PDF_STUDY_BLOCK_MAX+1},()=> 'Full block').join('\n'));
  assert.equal(limited.incomplete,true);
  assert.equal(limited.blocks.length,PDF_STUDY_BLOCK_MAX);
});

test('structured outline reuses all exact approved pieces once; student picks labels and the rest stay unsorted', () => {
  const raw = '  රසායන විද්‍යාව 👩🏽‍🔬 THEORY  \r\nQ1: UNSOLVED\nFormula = 1 FORMULA\nA: WORKED \u200CEND';
  const first = {...catalog.reviewable[0],text:raw,questionList:true};
  const [concept,exercise,formula,worked] = listPdfStudyTextBlocks(raw).blocks;
  const reviewable = [first,...catalog.reviewable.slice(1)];
  const current = {...catalog,reviewable};
  let review = beginPdfStudyBlockReview(current.runId,first.anchor);
  for(const [block,choice] of [[worked,'include'],[exercise,'exclude'],[formula,'include'],[concept,'include']] as const) {
    const next = updatePdfStudyBlockChoice(review,current.runId,first.anchor,raw,block,choice);
    assert.ok(next);
    review=next;
  }
  const decisions = new Map([[reviewable[2].key,'include']] as const);
  const blocks = new Map([[first.key,review]]);
  const excerpt = buildReviewedPdfStudyExcerpt(current,'study',decisions,blocks);
  const original = buildLocalPdfStudyOutline(excerpt,current.runId,new Map());
  assert.ok(original);
  assert.match(original.text,/### Unsorted/u);
  const labels = new Map<string,PdfStudyOutlineGroup>([
    [original.items[0].key,'concept'],[original.items[1].key,'formula'],[original.items[2].key,'example'],
    ['unapproved-exercise','concept'],
  ]);
  const outline = buildLocalPdfStudyOutline(excerpt,current.runId,labels);
  assert.ok(outline);
  assert.deepEqual([outline.approvedPieces,outline.usedPieces,outline.usedPages,excerpt.partial],[4,4,2,true]);
  assert.deepEqual(outline.items.map(item=>item.text),[concept.text,formula.text,worked.text,reviewable[2].text]);
  assert.deepEqual(outline.items.map(item=>item.group),['concept','formula','example','unsorted']);
  assert.match(outline.text,/### Concepts[\s\S]*text block 1 \(partial page\)[\s\S]*### Formulas[\s\S]*text block 3[\s\S]*### Worked examples[\s\S]*text block 4[\s\S]*### Unsorted[\s\S]*PDF 2, viewer page 2/u);
  assert.doesNotMatch(outline.text,/UNSOLVED|EXACT_ALPHA/u);
  assert.equal(buildLocalPdfStudyOutline(excerpt,'foreign-run',labels),undefined);
  assert.equal(buildLocalPdfStudyOutline(buildReviewedPdfStudyExcerpt(current,'transcription',decisions,blocks),current.runId,labels),undefined);
  const rolled = {...current,runId:'fresh-after-retry'};
  const fresh = buildLocalPdfStudyOutline(buildReviewedPdfStudyExcerpt(rolled,'study',decisions,blocks),rolled.runId,labels);
  assert.deepEqual(fresh?.items.map(item=>item.group),['unsorted']);
  assert.doesNotMatch(fresh?.text??'',/THEORY|FORMULA|WORKED/u);

  const empty = {...excerpt,included:[{...excerpt.included[0],approvedBlocks:[]},excerpt.included[1]]};
  assert.equal(buildLocalPdfStudyOutline(empty,current.runId,labels),undefined);
  const duplicated = {...excerpt,included:[...excerpt.included,excerpt.included[0]]};
  assert.equal(buildLocalPdfStudyOutline(duplicated,current.runId,labels),undefined);
});

test('synthetic Notes fixture yields only request-safe exact evidence, retaining earlier batches across rejected example and retry', async () => {
  const setup='Given 2 W over 80 s.';
  const step='Multiply power by time to get energy.';
  const conclusion='So the energy is 160 J VERIFIED.';
  const work=[setup,step,conclusion].join('\n\n');
  const misleading='The reported energy is 160 J from a DIFFERENT example.';
  const workPage={...catalog.reviewable[0],text:work,questionList:false};
  const otherPage={...catalog.reviewable[2],text:misleading,questionList:false};
  const current={...catalog,reviewable:[workPage,otherPage]};
  const decisions=new Map([[workPage.key,'include'],[otherPage.key,'include']] as const);
  const review=buildReviewedPdfStudyExcerpt(current,'study',decisions);
  const overview=buildLocalPdfStudyOutline(review,current.runId,new Map());
  assert.ok(overview);
  const labels=new Map([[overview.items[0].key,'example']] as const);
  const requests:PdfStudyRunProviderRequest[]=[];
  let workedAttempts=0, live=true;
  const abort=new AbortController();
  const run=createStructuredPdfStudyFixture(review,current.runId,labels,{
    async generate(request) {
      requests.push(request);
      const {chunkId,text}=request.chunks[0];
      return {finishReason:'STOP',response:{batchId:request.batchId,chunks:[{chunkId,disposition:'noted'}],
        sections:[text===work ? {kind:'worked_example',heading:'Unsupported claims do not render',chunkIds:[chunkId],
          setup,steps:[step],conclusion:++workedAttempts===1 ? misleading : conclusion} :
          {kind:'concept',heading:'Another unsupported title',chunkIds:[chunkId],paragraphs:[text]}],
      }};
    },
  },abort.signal,()=>live);
  assert.ok(run);
  assert.equal(requests.length,0);
  const before=await run.controller.runPending();
  assert.equal(before.status,'active');
  assert.deepEqual(requests.map(request=>request.chunks[0].text),[work,misleading]);
  const raw=JSON.stringify(requests);
  assert.doesNotMatch(raw,/sourceVersion|pageNumber|fileName|overlap\.pdf|workspaceId|UNSOLVED|Unsupported claims/u);
  assert.equal(requests.every(request=>/^[a-f0-9-]{36}$/u.test(request.batchId) && /^[a-f0-9-]{36}$/u.test(request.chunks[0].chunkId)),true);
  const passed=run.inspect(before.draft);
  assert.equal(passed.used,1);
  assert.equal(passed.partial,true);
  assert.doesNotMatch(passed.markdown,/VERIFIED|Unsupported/u);
  assert.match(passed.markdown,/PDF 2, viewer page 2[\s\S]*DIFFERENT/u);
  assert.equal(run.controller.acknowledgePartial(before),true);
  const after=await run.controller.runPending();
  assert.equal(after.status,'active');
  assert.deepEqual(requests.map(request=>request.chunks[0].text),[work,misleading,work]);
  assert.equal(run.controller.acknowledgePartial(before),false);
  const complete=run.inspect(after.draft);
  assert.equal(complete.used,2);
  assert.deepEqual(complete.items[0].worked,{setup,steps:[step],conclusion});
  assert.doesNotMatch(complete.markdown,/Unsupported claims|Another unsupported/u);
  live=false;
  assert.equal(run.controller.preview().status,'stale');
});

test('synthetic fixture rejects reordered or fragmentary worked evidence and never starts from transcription', async () => {
  const page={...catalog.reviewable[0],text:'Given units.\nMultiply values.\nThe result is 160 J.',questionList:false};
  const thisCatalog={...catalog,reviewable:[page]};
  const exact=new Map([[page.key,'include']] as const);
  const review=buildReviewedPdfStudyExcerpt(thisCatalog,'study',exact);
  const outline=buildLocalPdfStudyOutline(review,catalog.runId,new Map());
  assert.ok(outline);
  const options=new Map([[outline.items[0].key,'example']] as const);
  const signal=new AbortController().signal;
  const port={async generate(request:PdfStudyRunProviderRequest) {
    const {chunkId}=request.chunks[0];
    return {finishReason:'STOP',response:{batchId:request.batchId,chunks:[{chunkId,disposition:'noted'}],
      sections:[{kind:'worked_example',heading:'Misordered evidence',chunkIds:[chunkId],setup:'Given units.',
        steps:['The result is 160 J.'],conclusion:'Multiply values.'}]}};
  }};
  assert.equal(createStructuredPdfStudyFixture(buildReviewedPdfStudyExcerpt(thisCatalog,'transcription',exact),
    catalog.runId,options,port,signal,()=>true),undefined);
  const run=createStructuredPdfStudyFixture(review,catalog.runId,options,port,signal,()=>true);
  assert.ok(run);
  const projected=await run.controller.runPending();
  assert.equal(projected.status,'active');
  assert.equal(run.inspect(projected.draft).used,0);
  assert.equal(run.controller.acknowledgePartial(projected),false);
});

test('a held synthetic result cannot publish after live review revision changes before unmount', async () => {
  const page={...catalog.reviewable[0],text:'Exact approved synthetic evidence',questionList:false};
  const current={...catalog,reviewable:[page]};
  const review=buildReviewedPdfStudyExcerpt(current,'study',new Map([[page.key,'include']]));
  let revision=1,release:()=>void=()=>{throw Error('Fixture has not started');};
  let markEntered:()=>void=()=>{};
  const entered=new Promise<void>(resolve=>{markEntered=resolve;});
  const abort=new AbortController();
  const run=createStructuredPdfStudyFixture(review,catalog.runId,new Map(),{
    async generate(request) {
      const {chunkId,text}=request.chunks[0];
      return new Promise(resolve=>{
        release=()=>resolve({finishReason:'STOP',response:{
          batchId:request.batchId,chunks:[{chunkId,disposition:'noted'}],
          sections:[{kind:'concept',heading:'Synthetic test',chunkIds:[chunkId],paragraphs:[text]}],
        }});
        markEntered();
      });
    },
  },abort.signal,()=>revision===1);
  assert.ok(run);
  const pending=run.controller.runPending();
  await entered;
  revision++;
  assert.equal(abort.signal.aborted,false); // React cleanup has not happened yet.
  release();
  assert.deepEqual(await pending,{status:'stale'});
  assert.deepEqual(run.controller.preview(),{status:'stale'});
});
