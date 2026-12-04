import { useState } from 'react';
import { PDF_STUDY_OUTLINE_GROUPS, type PdfStudyOutlineGroup, type PdfStudyOutlineItem } from './localPdfStudyOutline';

const ITEMS_PER_VIEW = 20;

export function LocalPdfStudyOutlineGroups({items,onChoose}: {
  readonly items: readonly PdfStudyOutlineItem[];
  readonly onChoose:(key:string,group:PdfStudyOutlineGroup)=>void;
}) {
  const [offset,setOffset]=useState(0);
  return <section aria-label="Outline categories" className="space-y-2">
    <p className="text-xs">Choose a category for each piece you want to group. Everything else stays in Unsorted and is still included. Only the headings are added.</p>
    <ol className="space-y-2">
      {items.slice(offset,offset+ITEMS_PER_VIEW).map(item=><li key={item.key} className="rounded border border-[var(--border-subtle)] p-2">
        <label className="block break-words text-xs">{item.citation}
          <select value={item.group} className="mt-1 block max-w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5"
            onChange={event=>{
              const value=event.currentTarget.value;
              const choice=PDF_STUDY_OUTLINE_GROUPS.find(([id])=>id===value);
              if(choice) onChoose(item.key,choice[0]);
            }}>
            {PDF_STUDY_OUTLINE_GROUPS.map(([id,heading])=><option key={id} value={id}>{heading}</option>)}
          </select>
        </label>
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer">Read selected text</summary>
          <pre dir="auto" className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">{item.text}</pre>
        </details>
      </li>)}
    </ol>
    {items.length>ITEMS_PER_VIEW && <div className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" disabled={!offset} className="underline disabled:opacity-50"
        onClick={()=>setOffset(Math.max(0,offset-ITEMS_PER_VIEW))}>Previous pieces</button>
      <p aria-live="polite">Pieces {offset+1}–{Math.min(offset+ITEMS_PER_VIEW,items.length)} of {items.length}</p>
      <button type="button" disabled={offset+ITEMS_PER_VIEW>=items.length} className="underline disabled:opacity-50"
        onClick={()=>setOffset(offset+ITEMS_PER_VIEW)}>Next pieces</button>
    </div>}
  </section>;
}
