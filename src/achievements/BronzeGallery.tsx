import React from 'react';
import { Award, ChevronDown } from 'lucide-react';
import { bronze } from './deepFocus.ts';
import type { BronzeDetail } from './useBronze.ts';

export function BronzeGallery({ detail }: { detail?: BronzeDetail }) {
  if (!detail) return null;
  const { progress, grant, failed, pending } = detail;
  const count = progress.blocks.length;
  const label = grant ? 'Bronze earned' : failed ? 'Save failed' : pending ? 'Saving…' :
    `${Math.min(count, bronze.threshold)} / ${bronze.threshold} blocks`;
  return (
    <details className="group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
      data-achievement={bronze.id}>
      <summary className="flex list-none cursor-pointer items-center gap-2 p-3 text-sm focus-visible:outline-2">
        <Award size={20} aria-hidden="true" className="shrink-0" />
        <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <strong>{bronze.title}</strong>
          <span className="text-xs tabular-nums">{label}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
      </summary>
      <div className="px-3 pb-3 space-y-2 text-[13px] leading-relaxed">
        {grant && <p>Bronze medal earned for eight qualifying Focus blocks.</p>}
        {failed && <p role="status">Your medal is waiting for the workspace to save.</p>}
        <p>Complete eight 25–90 minute Focus blocks. Leave at least five minutes between sessions.
          Up to three count per day, on the day each starts.</p>
        <p>Current qualifying blocks: {count}</p>
        {!grant && <progress className="w-full" aria-label="Progress toward Bronze"
          value={Math.min(count, bronze.threshold)} max={bronze.threshold} />}
        {progress.held > 0 && <p>Awaiting review: {progress.held}</p>}
        {progress.unsupported > 0 && <p>Missing reliable timing or completion evidence: {progress.unsupported}</p>}
      </div>
    </details>
  );
}
