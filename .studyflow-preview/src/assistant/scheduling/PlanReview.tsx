import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../AssistantContext';
import { canonicalJsonSha256 } from '../../domain/canonicalJson';
import type { PipWriteReceipt } from '../../domain/workspaceTypes';
import { startTurn } from '../intelligence/controller';
import BatchReview from '../intelligence/actions/BatchReview';
import { time } from '../recovery/plan';
import { planBatch, type Live } from './batchPlan';
import type { Block, Calendar } from './calendar';

import type { batchHandle } from '../intelligence/actions/reconcile';
export type PlanHandle = ReturnType<typeof batchHandle>;

type Props = {
  mode: Live['mode'];
  blocks: Block[];
  existing: NonNullable<Live['existing']>;
  rebuild: () => Calendar;
  inspect: (handle: PlanHandle) => void;
};

// A completed write invalidates the old dialog in flushSync. Check the
// exact handle using a fresh read-only turn in the newly published workspace.
export async function inspectPlan(
  handle: PlanHandle,
  app: ReturnType<typeof useApp>,
  profile: string,
  zone: string,
  signal: AbortSignal,
) {
  if (signal.aborted || !app.inspectPipBatch) throw Error('Workspace unavailable.');
  await app.saveWorkspace();
  const epoch = app.getTaskWorkspaceEpoch(),
    revision = app.companionRevision();
  if (signal.aborted || epoch === undefined || revision === undefined) throw Error('Workspace changed.');
  const id = crypto.randomUUID(),
    expiresAt = Date.now() + 60000;
  const turn = startTurn({
    scope: () => ({
      turn: id,
      profile,
      workspaceRevision: String(app.companionRevision()),
      epoch: app.getTaskWorkspaceEpoch() ?? -1,
      retention: 'normal',
      transport: 'local',
      expiresAt,
    }),
    now: Date.now,
    signal,
    permittedSources: () => ({ study: true, files: false, history: false, notes: false, memory: false }),
    current: () => ({
      prompt: 'Check saved blocks',
      language: 'en',
      mode: 'source',
      selection: {
        live: [{ id: handle.subject, subject: handle.subject, profile, revision: String(revision) }],
        documents: [],
        preferences: [],
      },
    }),
    page: () => undefined,
    reviewed: () => false,
  });
  try {
    const result = await app.inspectPipBatch(handle, {
      turn,
      workspace: () => profile,
      now: Date.now,
      zone: () => zone,
    });
    turn.check();
    if (result.kind !== 'verified') throw Error('Check Planner.');
    return result.receipt;
  } finally {
    turn.stop();
  }
}

export function VerifiedRows({ receipt }: { receipt: PipWriteReceipt }) {
  const app = useApp();
  const rows = receipt.batch?.items.map((item) => {
    const hits = app.savedSessions.filter((s) => s.id === item.itemId);
    if (item.route !== 'planner' || hits.length !== 1 || canonicalJsonSha256(hits[0]) !== item.afterHash)
      return;
    return hits[0];
  });
  if (!rows?.length || rows.some((s) => !s))
    return <p role="alert">Saved rows changed. Reopen Planner to verify them.</p>;
  return (
    <section aria-label="Saved planner blocks">
      <strong>Saved in Planner · no study credit</strong>
      {rows.map(
        (s) =>
          s && (
            <p key={s.id}>
              {s.date} · {time(Math.round(s.startHour * 60))}–
              {time(Math.round((s.startHour + s.durationHours) * 60))} · {s.title}
            </p>
          ),
      )}
    </section>
  );
}

export function PlanReview(props: Props) {
  const app = useApp(),
    pip = useAssistant();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<ReturnType<typeof planBatch>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const binding = useRef({ props, app, pip, selected });
  const submitted = useRef<PlanHandle | undefined>(undefined);
  const turnRef = useRef<ReturnType<typeof startTurn> | undefined>(undefined);
  const mounted = useRef(false);
  const preparing = useRef(false);
  useLayoutEffect(() => {
    binding.current = { props, app, pip, selected };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      turnRef.current?.stop();
    };
  }, []);
  const candidates = props.blocks.filter(
    (b) =>
      !props.existing.some(
        (o) => o.id === b.id && o.date === b.date && o.start === b.start && o.end === b.end,
      ),
  );
  const subject = candidates.find((b) => selected.includes(b.id))?.subject;
  if (!candidates.length) return null;
  if (!app.previewPipBatch || !app.commitPipBatch || app.companionRevision() === undefined)
    return <p>Saving requires the offline workspace.</p>;
  function cancel() {
    turnRef.current?.stop();
    turnRef.current = undefined;
    setPending(undefined);
  }
  async function review() {
    if (!subject || busy || pending || preparing.current) return;
    preparing.current = true;
    setBusy(true);
    setError('');
    try {
      await app.saveWorkspace();
      if (!mounted.current) return;
      const id = crypto.randomUUID(),
        expiresAt = Date.now() + 120000;
      // Bind the revision of the displayed snapshot. B's exclusive writer
      // advances its own counter before publishing that snapshot to React.
      // Recheck the live revision separately in read() up to the CAS.
      const revision = binding.current.app.companionRevision();
      const scope = () => {
        const { app, pip } = binding.current;
        const epoch = app.getTaskWorkspaceEpoch();
        if (
          epoch === undefined ||
          revision === undefined ||
          !pip.learningPolicy.study ||
          pip.active.temporary
        )
          throw Error('Planner unavailable.');
        return {
          profile: pip.learningScope,
          workspaceRevision: String(revision),
          epoch,
          turn: id,
          expiresAt,
          retention: 'normal',
          transport: 'local',
        } as const;
      };
      const turn = startTurn({
        scope,
        signal: new AbortController().signal,
        now: Date.now,
        permittedSources: () => binding.current.pip.learningPolicy,
        current: () => {
          const { props, selected } = binding.current;
          const { profile, workspaceRevision: revision } = scope();
          const targets = [
            subject!,
            ...selected,
            ...props.existing.filter((b) => selected.includes(b.id)).map((b) => b.session),
          ];
          return {
            prompt: 'Review these Planner blocks',
            mode: 'source',
            language: 'en',
            selection: {
              documents: [],
              preferences: [],
              live: targets.map((id) => ({ id, subject: subject!, profile, revision })),
            },
          };
        },
        page: () => undefined,
        reviewed: () => false,
      });
      turnRef.current = turn;
      function read(): Live {
        const { props, app, pip, selected } = binding.current;
        const { profile, workspaceRevision } = scope();
        if (app.companionRevision() !== Number(workspaceRevision))
          throw Error('Compare the current calendar.');
        return {
          calendar: props.rebuild(),
          existing: props.existing,
          mode: props.mode,
          profile,
          workspace: profile,
          conversation: pip.active.id,
          revision: Number(workspaceRevision),
          selected,
          tasks: app.tasks,
          sessions: app.savedSessions,
        };
      }
      setPending(planBatch(turn, read, Date.now, () => scope().profile));
    } catch {
      cancel();
      setError('Check the selected tasks, their prerequisites and current availability. Compare again.');
    } finally {
      preparing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (pending)
    return (
      <BatchReview
        key={pending.batch.operation}
        {...pending}
        onCancel={cancel}
        onSubmitting={(handle) => {
          submitted.current = handle;
        }}
        onReconcile={props.inspect}
        onSaved={() => {
          if (submitted.current) props.inspect(submitted.current);
        }}
      />
    );
  return (
    <fieldset disabled={busy}>
      <legend>Choose blocks for Planner</legend>
      <small>
        Review one subject at a time. Include each unfinished prerequisite. Compare again after saving.
      </small>
      {candidates.map((b) => (
        <label key={b.id}>
          <input
            type="checkbox"
            disabled={!!subject && b.subject !== subject}
            checked={selected.includes(b.id)}
            onChange={(e) => {
              setError('');
              setSelected(e.target.checked ? [...selected, b.id] : selected.filter((id) => id !== b.id));
            }}
          />
          {props.existing.some((o) => o.id === b.id) ? 'Move' : 'Add'} ·{' '}
          {app.tasks.find((t) => t.id === b.id)?.title} · {b.date} {time(b.start)}–{time(b.end)}
        </label>
      ))}
      <button type="button" disabled={!selected.length} onClick={review}>
        Review selected blocks
      </button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
