import type { useState as StateHook } from 'react';
import type { Dialog as DialogKit } from 'radix-ui';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import type { FocusTimerState } from '../../domain/workspaceTypes';
import { correctFocusEnd, localInput, parseEnd } from '../../utils/focusRecovery';
import { formatFocusElapsedSeconds } from '../../utils/focusTimerLogic';
import { Button } from '../ui/button';
import './focusRecovery.css';

// The two desktop entry points install independent React and Radix runtimes.
// Bind the dialog to the rendering host, including in isolated offline builds.
type Icon = (props: { size: number }) => ReactNode;
type DialogParts = {
  [K in 'Root' | 'Portal' | 'Overlay' | 'Content' | 'Title' | 'Description']:
    (props: ComponentPropsWithoutRef<typeof DialogKit[K]>) => ReactNode | Promise<ReactNode>;
};
export function createFocusRecovery({useState, Dialog, Clock3, CalendarClock, Play}: {
  useState: typeof StateHook; Dialog: DialogParts;
  Clock3: Icon; CalendarClock: Icon; Play: Icon;
}) {
  return function FocusRecovery({ timer, subject, task, onContinue, onEnd }: {
    timer: FocusTimerState; subject?: string; task?: string;
    onContinue: () => void; onEnd: (end: number) => void;
  }) {
    const start = timer.startedAtMs!;
    const now = Date.now();
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState(() => localInput(now));
    const end = parseEnd(value);
    const corrected = editing ? correctFocusEnd(timer, end, now) : undefined;
    const error = !Number.isFinite(end) ? 'Enter a valid local date and time.'
      : end <= start ? 'Choose a time after the session started.'
      : end > now ? 'Choose a time no later than now.'
      : 'Choose a time with at least one recorded second of focus.';
    return <Dialog.Root open onOpenChange={open => { if (!open) onContinue(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-recovery-shade" />
        <Dialog.Content className="focus-recovery" onPointerDownOutside={event => event.preventDefault()}>
          <div className="recovery-heading">
            <span><Clock3 size={21}/></span>
            <Dialog.Title>Still studying?</Dialog.Title>
          </div>
          <Dialog.Description>Your timer is still running. Keep studying or choose when you finished.</Dialog.Description>
          <section>
            {(task || subject) && <header>{task && <strong>{task}</strong>}{subject && <span>{subject}</span>}</header>}
            <dl>
              <div><dt>Started</dt><dd>{new Date(start).toLocaleString(undefined, {dateStyle:'medium', timeStyle:'short'})}</dd></div>
              <div><dt>Recorded focus</dt><dd>{formatFocusElapsedSeconds(timer.elapsedSeconds)}</dd></div>
            </dl>
          </section>
          <Button variant="ghost" aria-expanded={editing} onClick={() => setEditing(!editing)}>
            <CalendarClock size={16}/>{editing ? 'Cancel correction' : 'Choose actual end time'}
          </Button>
          {editing && <form onSubmit={event => { event.preventDefault(); if (corrected) onEnd(end); }}>
            <label>Actual end time
              <input type="datetime-local" autoFocus required step="1" min={localInput(start)} max={localInput(now)}
                value={value} onChange={event => setValue(event.currentTarget.value)}
                aria-invalid={!corrected} aria-describedby="focus-preview" />
            </label>
            <p id="focus-preview" aria-live="polite">{corrected
              ? <>Corrected focus <strong>{formatFocusElapsedSeconds(corrected.elapsedSeconds)}</strong> · Pauses excluded</>
              : error}</p>
            <Button type="submit" disabled={!corrected}>Save corrected session</Button>
          </form>}
          <footer>
            <Button variant="outline" onClick={() => onEnd(Date.now())}>End focus now</Button>
            <Button onClick={onContinue}><Play size={15}/>Continue studying</Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>;
  };
}
