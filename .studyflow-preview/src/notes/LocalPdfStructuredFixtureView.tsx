import { useLayoutEffect, useRef, useState } from 'react';
import { createStructuredPdfStudyFixture, type StructuredPdfStudyFixturePort } from './localPdfStructuredFixture';
import type { PdfStudyOutlineGroup } from './localPdfStudyOutline';
import type { buildReviewedPdfStudyExcerpt } from './pdfStudyPackExcerpt';
import type { PdfStudyProviderResponse } from './pdfStudyNoteCoverage';
import type { PdfStudyRunPreview,PdfStudyRunProviderRequest } from './pdfStudyNoteRun';

type FixtureRun = NonNullable<ReturnType<typeof createStructuredPdfStudyFixture>>;
type FixtureResult = ReturnType<FixtureRun['inspect']>;
export type StructuredPdfFixtureDraft = Readonly<Pick<FixtureResult,'markdown'|'anchors'|'used'|'approved'|'partial'>>;

const action='rounded border border-[var(--border-subtle)] px-2 py-1 text-xs disabled:opacity-50';

type SendReview = {
  readonly request:PdfStudyRunProviderRequest;
  readonly signal:AbortSignal;
  readonly allow:()=>void;
  readonly deny:()=>void;
};

export function LocalPdfStructuredFixtureView({review,runId,groups,port,knownSelectedPages,unknownSelectedFiles,isReviewCurrent,onOpen}: {
  readonly review:ReturnType<typeof buildReviewedPdfStudyExcerpt>;
  readonly runId:string;
  readonly groups:ReadonlyMap<string,PdfStudyOutlineGroup>;
  readonly port:StructuredPdfStudyFixturePort;
  readonly knownSelectedPages:number;
  readonly unknownSelectedFiles:number;
  readonly isReviewCurrent:()=>boolean;
  readonly onOpen:(result:StructuredPdfFixtureDraft)=>void;
}) {
  const mounted=useRef(false);
  const active=useRef<{run:FixtureRun;abort:AbortController}|undefined>(undefined);
  const busy=useRef(false);
  const [running,setRunning]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const [view,setView]=useState<PdfStudyRunPreview>();
  const [ack,setAck]=useState<PdfStudyRunPreview>();
  const [sendReview,setSendReview]=useState<SendReview>();
  useLayoutEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;active.current?.abort.abort();active.current=undefined;};
  },[]);
  const result=view?.status==='active' ? active.current?.run.inspect(view.draft) : undefined;
  const stale=!mounted.current || !isReviewCurrent() || (view && view.status!=='active');
  async function runPending() {
    if (!mounted.current || !isReviewCurrent() || busy.current) return;
    setUnavailable(false);
    if (!active.current) {
      const abort=new AbortController();
      const fresh=()=>mounted.current && isReviewCurrent() && !abort.signal.aborted && active.current?.abort===abort;
      try {
        const guardedPort:StructuredPdfStudyFixturePort = !port.reviewBeforeSend ? port : {
          reviewBeforeSend:true,
          generate(request,signal) {
            signal.throwIfAborted();
            return new Promise<PdfStudyProviderResponse>((resolve,reject)=>{
              let active=true;
              const claim=()=>{
                if (!active) return false;
                active=false;
                signal.removeEventListener('abort',deny);
                if (fresh()) setSendReview(previous=>previous===decision ? undefined : previous);
                return true;
              };
              const deny=()=>{
                if (claim()) reject(new DOMException('Synthetic send cancelled','AbortError'));
              };
              const decision:SendReview=Object.freeze({request,signal,deny,allow:()=>{
                if (!fresh() || signal.aborted) {deny();return;}
                if (!claim()) return;
                // This is the only dispatch boundary. Abort after it may
                // discard a response but cannot undo an already sent batch.
                Promise.resolve().then(()=>{
                  if (!fresh()) throw new DOMException('Current review changed','AbortError');
                  signal.throwIfAborted();
                  return port.generate(request,signal);
                }).then(resolve,reject);
              }});
              signal.addEventListener('abort',deny,{once:true});
              setSendReview(decision);
            });
          },
        };
        const run=createStructuredPdfStudyFixture(review,runId,groups,guardedPort,abort.signal,fresh);
        if (!run) {setUnavailable(true);return;}
        active.current={run,abort};
      } catch {setUnavailable(true);return;}
    }
    const owner=active.current;
    setAck(undefined);
    busy.current=true;
    setRunning(true);
    try {
      const next=await owner.run.controller.runPending();
      if (mounted.current && isReviewCurrent() && active.current===owner) setView(next);
    } catch {if (mounted.current && isReviewCurrent() && active.current===owner) setUnavailable(true);}
    finally {busy.current=false;if (mounted.current && isReviewCurrent() && active.current===owner) setRunning(false);}
  }

  function cleanCurrent() {
    return !busy.current && mounted.current && isReviewCurrent() && view?.status==='active' && view.generation==='settled' &&
      !!result?.used && active.current?.run.controller.preview()===view;
  }
  function approvePartial() {
    if (!cleanCurrent() || !result?.partial || view?.status!=='active') return;
    if (view.requiresPartialAcknowledgement && !active.current?.run.controller.acknowledgePartial(view)) return;
    setAck(view);
  }
  function open() {
    if (!cleanCurrent() || !result || (result.partial && ack!==view)) return;
    onOpen(result);
  }

  return <section aria-label="Synthetic structured study fixture" className="space-y-2 rounded border border-[var(--border-subtle)] p-3">
    <h4 className="text-sm font-semibold">Synthetic structured study fixture</h4>
    <p className="text-xs">Only approved text is tested locally. No live model or uploads. For worked examples, mark one complete approved piece as a Worked example in the offline outline first.</p>
    {!view && <button type="button" disabled={running||!review.included.length} className={action}
      onClick={()=>void runPending()}>{port.reviewBeforeSend ? 'Review before sending' : 'Run synthetic structured preview'}</button>}
    {sendReview && !sendReview.signal.aborted && <section aria-label="Review before sending PDF note" className="space-y-2 rounded border border-[var(--border-subtle)] p-3">
      <h5 className="font-semibold">Review before sending</h5>
      <p>Destination: Gemini-shaped stub · gemini-3.8-flash · loopback test only.</p>
      <p>Real provider cost and retention aren't verified. No live provider is connected.</p>
      <p>One piece per approval, up to 16,000 source bytes. Each explicit confirmation expires after 30 seconds and permits one attempt. The rehearsal allows one retry with fresh confirmation.</p>
      <p>Source: {review.included[0].label}{review.included[0].approvedBlocks?.[0] && ` · text block ${review.included[0].approvedBlocks[0].number} (partial page)`}.
        {' '}1 approved piece of {knownSelectedPages} known selected viewer pages. Unapproved text is withheld.
        {unknownSelectedFiles>0 && ' Some PDF totals are unknown.'}</p>
      <p>{review.excluded} viewer pages excluded by you · {review.questionLists} apparent question lists withheld · {review.unreviewed} viewer pages not approved.</p>
      <p>Original PDFs, filenames, workspace and chapter details are not sent. Closing later discards the response; it cannot recall a sent request.</p>
      <pre aria-label="Exact synthetic request" dir="auto" className="max-h-52 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(sendReview.request)}</pre>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={action} onClick={sendReview.allow}>Confirm one synthetic send</button>
        <button type="button" className={action} onClick={sendReview.deny}>Cancel without sending</button>
      </div>
    </section>}
    {running && !sendReview && <p role="status" className="text-xs">{port.reviewBeforeSend ? 'Preparing or checking synthetic request…' : 'Testing approved text…'}</p>}
    {unavailable && <p role="alert" className="text-xs">{port.reviewBeforeSend
      ? 'Synthetic send review requires exactly one short approved piece.' : 'Synthetic preview unavailable. Use one to 24 short approved pieces and try again.'}</p>}
    {stale && view && <p role="status" className="text-xs">This result no longer belongs to the current review.</p>}
    {view?.status==='active' && result && <>
      <p className="text-xs">Source review: {review.included.length} accepted viewer pages of {knownSelectedPages} known selected{unknownSelectedFiles ? ' (some PDF totals unknown)' : ''}.</p>
      <p className="text-xs">Synthetic coverage: {result.used} of {result.approved} approved pieces verified.</p>
      {result.partial && <p className="text-xs font-medium">Partial result. Some source text or approved pieces are not represented.</p>}
      {!result.used && <p className="text-xs">No verified study text yet. Nothing can be opened as a draft.</p>}
      <ol aria-label="Verified synthetic sources" className="space-y-2 text-xs">
        {result.items.map(item=><li key={item.citation} className="rounded border border-[var(--border-subtle)] p-2">
          <h5 className="font-semibold">{item.heading}</h5>
          <p>{item.citation}</p>
          {item.worked ? <div className="mt-1 space-y-1">
            <p className="whitespace-pre-wrap break-words">Setup: {item.worked.setup}</p>
            <ol className="list-decimal pl-5">{item.worked.steps.map((step,index)=><li key={index}
              className="whitespace-pre-wrap break-words">{step}</li>)}</ol>
            <p className="whitespace-pre-wrap break-words">Conclusion: {item.worked.conclusion}</p>
          </div> : <pre dir="auto" className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words">{item.text}</pre>}
        </li>)}
      </ol>
      {view.budget.retryableBatches>0 && <button type="button" className={action} disabled={running}
        onClick={()=>void runPending()}>Retry unverified pieces</button>}
      {Object.values(view.budget.cappedBatches).some(Boolean) && <p className="text-xs">Some pieces reached the fixture retry or request limit.</p>}
      {result.used>0 && result.partial && <button type="button" className={action} disabled={running||ack===view}
        onClick={approvePartial}>Acknowledge partial synthetic result</button>}
      {result.used>0 && <button type="button" className={action} disabled={running||(result.partial&&ack!==view)}
        onClick={open}>Open synthetic note draft</button>}
    </>}
  </section>;
}
