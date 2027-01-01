import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Repeat, Trash2, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { occurrenceKey, seriesSnapshot, type Scope } from '../../study/seriesChange';
import type { StudySession } from '../../types/studyflow';
import { formatHourLabel } from '../../utils/studyLogic';
import './removeBlock.css';

export function RemoveBlock({ session, initial = 'one', close, authorized }: {
  session: StudySession;
  initial?: Scope;
  close: (removed?: Scope) => void;
  authorized?: () => boolean;
}) {
  const app = useApp();
  const [baseline] = useState(() => ({
    epoch: app.getTaskWorkspaceEpoch(),
    snapshot: seriesSnapshot(app.legacyArchive, app.savedSessions, app.removedOccurrences, session.id),
  }));
  const date = occurrenceKey(session.id)?.[2];
  const [scope, choose] = useState<Scope>(date ? initial : 'one');
  const [review, setReview] = useState(!date);
  const [stale, setStale] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const locked = useRef(false);
  useEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  const labels = {
    one: 'Only this occurrence',
    future: 'This and future occurrences',
    series: 'Entire series',
  };
  const details = {
    one: 'Remove only the block on ' + session.date + '.',
    future: 'Remove every repeat originally scheduled from ' + date + ' onward. Earlier dates stay in the planner.',
    series: 'Remove all past and future occurrences, including individually edited dates.',
  };
  function remove() {
    if (locked.current) return;
    locked.current = true;
    if ((authorized && !authorized()) || baseline.epoch === undefined ||
        !app.removePlannerBlock(session, scope, baseline.epoch, baseline.snapshot)) {
      setStale(true);
      return;
    }
    close(scope);
  }
  return <dialog ref={ref} className="sf-remove" aria-label="Remove scheduled block"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>{review ? 'Confirm deletion' : 'Which repeats should I remove?'}</h2>
      <button aria-label="Close" onClick={() => close()}><X size={18}/></button></header>
    <div className="sf-remove-event"><CalendarDays size={19}/><div><strong>{session.title}</strong>
      <div>{session.date} · {formatHourLabel(session.startHour)}</div></div></div>
    {stale ? <p role="alert">This block or workspace changed. Close and select the block again.</p> :
      review ? <div role="status"><strong>{date ? labels[scope] : 'Remove this block?'}</strong>
        <p>{details[scope]} Your focus history will stay intact. This cannot be undone.</p></div> :
      <fieldset>{(['one','future','series'] as const).map(item =>
        <label key={item} data-selected={scope===item}>
          <input type="radio" name="removeScope" checked={scope===item} onChange={() => choose(item)}/>
          <span><strong>{labels[item]}</strong><span>{details[item]}</span></span>
        </label>)}</fieldset>}
    <footer>
      <button onClick={() => close()}>Cancel</button>
      {review && date && !stale && <button onClick={() => setReview(false)}>Back</button>}
      {!stale && (review ?
        <button className="sf-destroy" onClick={remove}><Trash2 size={16}/>
          {scope==='series' ? 'Delete series' : scope==='future' ? 'Delete repeats' : 'Delete block'}</button> :
        <button className="sf-review" onClick={() => setReview(true)}><Repeat size={16}/>Review deletion</button>)}
    </footer>
  </dialog>;
}
