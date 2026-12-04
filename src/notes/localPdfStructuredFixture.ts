import { buildLocalPdfStudyOutline, type PdfStudyOutlineGroup } from './localPdfStudyOutline';
import { REVIEWED_PDF_EXCERPT_MARKER, type buildReviewedPdfStudyExcerpt } from './pdfStudyPackExcerpt';
import { validatePdfStudyBatchResult, type PdfStudyBatch, type PdfStudyDraft, type PdfStudyProviderResponse } from './pdfStudyNoteCoverage';
import { createPdfStudyRunController, type PdfStudyRunInput, type PdfStudyRunProvider } from './pdfStudyNoteRun';
import type { PdfStudyPageAnchor, PdfStudyTextBlock } from './pdfStudyTextBlocks';

/** Separate, test-only injection. Never discovered through settings or a URL by the app. */
export type StructuredPdfStudyFixturePort = Readonly<{
  generate:PdfStudyRunProvider;
  /** Separate dedicated loopback consent rehearsal, injected only by its test mount. */
  reviewBeforeSend?:true;
}>;

type Reviewed = ReturnType<typeof buildReviewedPdfStudyExcerpt>;
type EvidencePiece = Readonly<{
  text:string; citation:string; example:boolean; anchor:PdfStudyPageAnchor; block?:PdfStudyTextBlock;
}>;
const MAX_PIECES=24;
const MAX_PIECE_CHARS=7500;
const MAX_PIECE_BYTES=16000;
const encoder=new TextEncoder();

// An already approved example is indivisible. Each labelled field must be
// the next exact span of that one piece, ignoring only inter-field spacing.
function partitionsPiece(text:string, fields:readonly string[]):boolean {
  let remaining=text.trimStart();
  for (const field of fields) {
    if (!remaining.startsWith(field)) return false;
    remaining=remaining.slice(field.length);
    if (remaining && !/^\s/u.test(remaining)) return false;
    remaining=remaining.trimStart();
  }
  return !remaining;
}

export function createStructuredPdfStudyFixture(
  review:Reviewed, runId:string, groups:ReadonlyMap<string,PdfStudyOutlineGroup>,
  port:StructuredPdfStudyFixturePort, signal:AbortSignal, stillCurrent:()=>boolean,
) {
  const projection=buildLocalPdfStudyOutline(review,runId,groups);
  if (!projection || projection.items.length>(port.reviewBeforeSend ? 1 : MAX_PIECES)) return;
  const segments=review.included.flatMap(page=>(page.approvedBlocks ?? [undefined])
    .map(block=>({anchor:page.anchor,block})));
  const pieces:readonly EvidencePiece[]=Object.freeze(projection.items.map((item,index)=>Object.freeze({
    text:item.text,citation:item.citation,example:item.group==='example',...segments[index],
  })));
  if (pieces.some(piece=>piece.text.length>MAX_PIECE_CHARS || encoder.encode(piece.text).length>MAX_PIECE_BYTES)) return;
  // Synthetic positions only. Original slot, IDs, workspace, chapter and raw
  // unapproved text are never supplied to the controller or fixture port.
  const scope=Object.freeze({workspaceId:'synthetic-outline-fixture',runId:crypto.randomUUID()});
  const input:PdfStudyRunInput=Object.freeze({
    scope,outputLanguage:'und',
    sources:Object.freeze([Object.freeze({
      sourceId:'approved-synthetic-pieces',sourceVersion:'local-fixture-v1',contentSha256:'0'.repeat(64),
      fileName:'synthetic input',pageCount:pieces.length,
      pages:Object.freeze(pieces.map((piece,index)=>Object.freeze({pageNumber:index+1,text:piece.text,textState:'text' as const}))),
    })]),
    limits:Object.freeze({maxChunks:1,maxTextBytes:MAX_PIECE_BYTES}),
    requestLimits:Object.freeze(port.reviewBeforeSend
      ? {deadlineMs:60000,maxCalls:2,maxRequestBytes:36000,maxAttemptsPerBatch:2}
      : {deadlineMs:8000,maxCalls:48,maxRequestBytes:512000,maxAttemptsPerBatch:2}),
  });
  function admit(batch:PdfStudyBatch,envelope:PdfStudyProviderResponse):PdfStudyProviderResponse {
    const check=validatePdfStudyBatchResult(batch,envelope);
    const chunk=batch.chunks.length===1 ? batch.chunks[0] : undefined;
    const piece=chunk && pieces[chunk.page.pageNumber-1];
    const reject=()=>({finishReason:'STOP',response:null});
    if (!check.ok) return {finishReason:check.reason==='nonterminal_finish' ? 'NOT_STOP' : 'STOP',response:null};
    if (!chunk || !piece || chunk.text!==piece.text) return reject();
    if (check.result.chunks[0].disposition==='excluded') return {finishReason:'STOP',response:check.result};
    const section=check.result.sections.length===1 ? check.result.sections[0] : undefined;
    if (!section) return reject();
    if (section.kind==='worked_example') {
      if (!piece.example || !partitionsPiece(piece.text,[section.setup,...section.steps,section.conclusion])) return reject();
      return {finishReason:'STOP',response:{...check.result,sections:[{...section,heading:'Worked example'}]}};
    }
    if ((section.paragraphs.length!==1 || section.paragraphs[0]!==piece.text.trim()) || piece.example) return reject();
    const heading=section.kind==='formula' ? 'Formula' : section.kind==='definition' ? 'Definition' : 'Concept';
    return {finishReason:'STOP',response:{...check.result,sections:[{...section,heading}]}};
  }
  const controller=createPdfStudyRunController(input,{
    signal,readLiveIdentity:()=>stillCurrent()?input:undefined,provider:port.generate,admitReturnedBatch:admit,
  });
  function inspect(draft:PdfStudyDraft) {
    const used=new Map<number,EvidencePiece>();
    const items=draft.sections.flatMap(section=>{
      const index=section.sources.length===1 ? section.sources[0].pageNumber-1 : -1;
      const piece=pieces[index];
      if (!piece || used.has(index)) return [];
      used.set(index,piece);
      return [{
        citation:piece.citation,heading:section.heading,text:piece.text,
        ...(section.kind==='worked_example' && {worked:{setup:section.setup,steps:section.steps,conclusion:section.conclusion}}),
      }];
    });
    const anchors=new Map<string,PdfStudyPageAnchor & {approvedBlocks?:readonly PdfStudyTextBlock[]}>();
    for (const piece of used.values()) {
      const key=JSON.stringify([piece.anchor.sourceId,piece.anchor.sourceVersion,piece.anchor.pageNumber]);
      const previous=anchors.get(key);
      anchors.set(key,{...piece.anchor,...(piece.block && {approvedBlocks:[...(previous?.approvedBlocks??[]),piece.block]})});
    }
    const markdown=items.length ? REVIEWED_PDF_EXCERPT_MARKER+'\n\n'+items.map(item=>[
      '### '+item.heading,item.citation,item.text,
    ].join('\n\n')).join('\n\n') : '';
    return {items,markdown,anchors:[...anchors.values()],approved:pieces.length,used:used.size,partial:review.partial||used.size<pieces.length};
  }
  return Object.freeze({controller,inspect,approved:pieces.length});
}
