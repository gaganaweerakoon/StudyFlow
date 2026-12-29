import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { startTurn } from '../controller';
import type { Proposal } from '../contracts';
import { previewRecovery, type Operation, type Recovery } from '../recovery';
import { canonicalJson } from '../../../domain/canonicalJson';
import { coaching, type RateAssistance } from './adapt';
import { rateKey, rateProblem, teachRate, type ReadRate, type RateSource } from './tutor';

type Props = { assistance?: RateAssistance; source: RateSource; read: ReadRate; profile: string; canSave: boolean; notes: boolean; files: boolean };
type Attempt = Recovery['entries'][number];
type Review = { erasedCount: number; turn: ReturnType<typeof startTurn>; op: Operation; proposal: Proposal };
const empty = () => ({ loss: '', rate: '', unit: 'mol/L/s', key: '', confirmed: false });

export default function RateTutor(props: Props) {
  if (props.source.ref.profile !== props.profile || !(props.notes || props.files) || !rateProblem(props.source)) return null;
  return <Exercise {...props} />;
}

function Exercise({ assistance, source, read, profile, canSave, notes, files }: Props) {
  const app = useApp();
  const [fresh, setFresh] = useState(false);
  const [localHint, setAssisted] = useState(false);
  const assisted = localHint || !!assistance?.wasAssisted(source.ref, fresh);
  const [answer, setAnswer] = useState(empty);
  const [result, setResult] = useState<ReturnType<typeof teachRate>>();
  const [subject, setSubject] = useState('');
  const [saved, setSaved] = useState('');
  const [correction, setCorrection] = useState('');
  const [review, setReview] = useState<Review>();
  const [dismissed, setDismissed] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const lifetime = useRef(new AbortController());
  const liveReader = useRef(read);
  useLayoutEffect(() => { liveReader.current = read; }, [read]);
  useLayoutEffect(() => {
    const control = new AbortController();
    lifetime.current = control;
    return () => control.abort();
  }, []);
  const problem = rateProblem(source, fresh)!;
  const linked = canSave && notes ? app.notes.find(note => note.id === source.ref.id)?.subjectId : undefined;
  const subjects = canSave ? app.subjects.filter(s => !s.archived && (!linked || s.id === linked)) : [];
  const selected = subjects.find(s => s.id === subject);
  const writable = canSave && !!app.readPipPractice && !!app.commitPipPractice;
  function progressNow() {
    if (!writable || !selected || !app.readPipPractice) return;
    try {
      const { ledger, revision } = app.readPipPractice();
      const progress = coaching(ledger, profile, selected.id);
      // A stored v1 attempt has no source identifier. Only offer it for the
      // same subject and exact verified measurements, never by title alone.
      const expected = canonicalJson(problem);
      const attempts = ledger?.entries.filter(entry => entry.subject === selected.id &&
        canonicalJson(entry.problem) === expected) ?? [];
      return { ...progress, attempts, revision };
    } catch {
      return undefined;
    }
  }
  const progress = progressNow();
  const suggestion = progress?.suggestion;
  const entry = progress?.attempts.find(attempt => attempt.id === saved);
  const challenged = entry?.disputed;
  const latest = entry?.history.at(-1)?.decision;
  const savedScore = latest?.status === 'checked' ? latest.score : null;
  const token = (value: string, unit = answer.unit) => ({ value, unit, confirmed: answer.confirmed });
  const submission = { disappearance: token(answer.loss), normalized: token(answer.rate) };
  const key = answer.key ? rateKey(problem, answer.key, answer.confirmed) : undefined;
  const canRecord = answer.confirmed && result?.recordable === true;

  useLayoutEffect(() => {
    if (!review || writing.current) return;
    const expire = () => {
      if (writing.current) return;
      review.turn.stop();
      setReview(undefined);
      setNotice('Practice review expired. Check the current source and preview again.');
    };
    if (progress?.revision !== review.op.expectedRevision || selected?.id !== review.proposal.subject)
      return expire();
    try { review.turn.check(); } catch { return expire(); }
    const timer = window.setTimeout(expire, Math.max(0, review.proposal.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [review, progress?.revision, selected?.id, read, assisted]);

  function current() {
    const page = liveReader.current();
    if (!page || lifetime.current.signal.aborted || page.text !== source.text ||
        canonicalJson(page.ref) !== canonicalJson(source.ref)) throw Error('Reopen the selected source.');
    return page;
  }

  function teach(mode: 'hint' | 'worked' | 'check') {
    setNotice('');
    setReview(undefined);
    try {
      const response = teachRate(current, mode, { submission, key, fresh, assisted });
      if (response.kind === 'hint' || response.kind === 'worked') {
        assistance?.markAssisted(source.ref, fresh);
        setAssisted(true);
      }
      setResult(response);
    } catch {
      setResult(undefined);
      setNotice('Reopen the current source before continuing.');
    }
  }

  function openAttempt(attempt?: Attempt) {
    if (attempt) {
      // Inspecting a prior solution helps the same exercise, but never
      // changes the assistance recorded on the original submission.
      assistance?.markAssisted(source.ref, fresh);
      setAssisted(true);
    }
    setSaved(attempt?.id ?? '');
    setCorrection('');
    setNotice('');
  }

  function preview(kind: Operation['change']['kind']) {
    setNotice('');
    try {
      if (!writable || !selected || !app.readPipPractice || review || writing.current) throw Error();
      const page = current();
      const epoch = app.getTaskWorkspaceEpoch();
      if (epoch === undefined) throw Error();
      const { revision, ledger, rollback } = app.readPipPractice();
      const id = kind === 'record' ? crypto.randomUUID() : saved;
      if (kind !== 'record' && (!entry ||
          canonicalJson(ledger?.entries.find(row => row.id === saved) ?? null) !== canonicalJson(entry))) throw Error();
      let change: Operation['change'];
      if (kind === 'record') {
        if (!canRecord || saved) throw Error();
        change = { kind, key: key ?? null, attempt: { id, subject, parents: [], problem, submission, assisted, places: null } };
      } else if (kind === 'challenge' || kind === 'erase') {
        change = { kind, id };
      } else {
        const correctedKey = rateKey(problem, correction, true);
        if (!correctedKey) throw Error();
        change = { kind, id, key: correctedKey };
      }
      const op = { operation: crypto.randomUUID(), profile, expectedRevision: revision, change };
      const plan = previewRecovery(ledger, op, rollback);
      if (plan.kind !== 'preview' || plan.subject !== subject || plan.target !== id) throw Error();
      const expiresAt = Date.now() + 120000;
      const scope = { profile, workspaceRevision: String(revision), epoch, turn: crypto.randomUUID(),
        transport: 'local', retention: 'normal', expiresAt } as const;
      const target = { profile, id, revision: String(revision) };
      const turn = startTurn({
        scope: () => scope, now: Date.now, signal: lifetime.current.signal,
        permittedSources: () => ({ study: canSave, notes, files, history: false, memory: false }),
        current: () => {
          if (app.getTaskWorkspaceEpoch() !== epoch) throw Error();
          const pinned = current();
          if (kind === 'record' && !assisted && assistance?.wasAssisted(pinned.ref, fresh))
            throw Error('Assistance changed. Review this attempt again.');
          return { mode: 'source', language: 'en', prompt: 'Review practice ' + kind,
            selection: { documents: notes ? [pinned.ref] : [], preferences: [], live: [{ ...target, subject }] } };
        },
        page: ref => canonicalJson(ref) === canonicalJson(page.ref) ? current().text : undefined,
        reviewed: () => false,
      });
      const erasedCount = kind === 'erase' && ledger ? ledger.entries.length - plan.next.entries.length : 0;
      setReview({ erasedCount, turn, op, proposal: { target, operation: op.operation, subject, expiresAt, diff: plan.diff } });
    } catch {
      setNotice('Check the key and current selection. Preview the change again.');
    }
  }

  async function confirm() {
    if (!review || writing.current || !writable || !app.commitPipPractice) return;
    const { turn, op, proposal } = review;
    writing.current = true;
    setBusy(true);
    try {
      current();
      if (app.readPipPractice?.().revision !== op.expectedRevision || selected?.id !== proposal.subject)
        throw Error();
      const grant = turn.approve(proposal, proposal.expiresAt);
      const revision = await app.commitPipPractice(op, { turn, token: grant });
      if (lifetime.current.signal.aborted) return;
      if (op.change.kind === 'erase') {
        openAttempt();
        setNotice('Practice erased at workspace revision ' + revision + '.');
      } else {
        setSaved(proposal.target.id);
        setCorrection('');
        if (op.change.kind === 'record') {
          setAnswer(empty());
          setResult(undefined);
        }
        setNotice('Practice saved at workspace revision ' + revision + '.');
      }
    } catch {
      setNotice('Save could not be verified. Check practice history before retrying.');
    } finally {
      turn.stop();
      writing.current = false;
      setBusy(false);
      setReview(undefined);
    }
  }

  function edit(patch: Partial<typeof answer>) {
    setAnswer({ ...answer, confirmed: false, ...patch });
    setResult(undefined);
    setNotice('');
  }

  return <section aria-label="Offline rate tutor" className="st-stack">
    <h3>{fresh ? 'Independent practice' : 'Check the two rates'}</h3>
    <p>{fresh ? 'New exercise using the selected reaction. ' : 'From your pinned passage. '}
      2A → 3B at fixed volume. [A] falls from {problem.initial.value} to {problem.final.value} mol/L
      in {problem.elapsed.value} s.</p>
    {!saved && <fieldset disabled={!!review || busy} className="st-stack">
      <legend>Your attempt</legend>
      <label>Disappearance of A<input maxLength={48} value={answer.loss}
        onChange={e => edit({ loss: e.target.value })} /></label>
      <label>Normalized reaction rate<input maxLength={48} value={answer.rate}
        onChange={e => edit({ rate: e.target.value })} /></label>
      <label>Units for both answers<select value={answer.unit} onChange={e => edit({ unit: e.target.value })}>
        {['mol/L/s', 'mmol/L/s', 'mol/L/min', 'mol/L'].map(u => <option key={u}>{u}</option>)}
      </select></label>
      <label>Optional normalized answer key in mol/L/s<input maxLength={48} value={answer.key}
        onChange={e => edit({ key: e.target.value })} /></label>
      <label><input type="checkbox" checked={answer.confirmed}
        onChange={e => edit({ confirmed: e.target.checked })} /> I checked the reaction, signs, powers and units.</label>
      <div className="st-line">
        <button type="button" onClick={() => teach('hint')}>Hint only</button>
        <button type="button" onClick={() => teach('check')}>Check my steps</button>
        <button type="button" onClick={() => teach('worked')}>Show worked answer</button>
      </div>
    </fieldset>}
    {entry && <section aria-label="Saved attempt">
      <h4>Saved attempt · {selected?.name}</h4>
      <p>Disappearance of A {entry.submission.disappearance.value} {entry.submission.disappearance.unit}
        {' · '}Normalized reaction rate {entry.submission.normalized.value} {entry.submission.normalized.unit}</p>
      <details>
        <summary>Decision history ({entry.history.length})</summary>
        <ol>{entry.history.map(({ key, decision }, i) => <li key={i}>
          {key ? 'Normalized key ' + key.normalized.value + ' ' + key.normalized.unit : 'Calculated key'}
          {' · '}{decision.status === 'checked' ? decision.score + '/2' : 'Held'}
        </li>)}</ol>
      </details>
    </section>}
    <div role="status">
      {challenged ? <p>Disputed. This attempt is excluded from coaching until resolved.</p>
        : entry ? <p>{savedScore === null ? 'Mark on hold. Check the saved answer key.' : 'Score ' + savedScore + '/2.'}</p>
        : saved ? <p>Saved attempt unavailable. Check the current workspace.</p>
        : result && <p>{result.text} {result.kind === 'checked' && 'Score ' + result.score + '/2.'}</p>}
      {(saved ? entry?.assisted : assisted) && <small>Assisted practice does not count toward independent mastery.</small>}
      {notice && <p>{notice}</p>}
    </div>
    {writable && !review && !busy && <>
      {!saved && <label>Practice subject<select value={subject} onChange={e => setSubject(e.target.value)}>
        <option value="">Choose subject</option>
        {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>}
      {progress && <aside aria-label="Rate practice history">
        <p>{progress.independent} independent · {progress.assisted} assisted · {progress.disputed} disputed
          {' · '}{progress.corrected} corrected</p>
        {!saved && progress.attempts.length > 0 && <div className="st-stack">
          <p>Saved attempts for this problem</p>
          {progress.attempts.map((attempt, index) => <div className="st-line" key={attempt.id}>
            <button type="button" onClick={() => openAttempt(attempt)}>Open attempt {index + 1}</button>
            <small>{attempt.disputed ? 'Disputed' : attempt.assisted ? 'Assisted' : 'Independent'}</small>
          </div>)}
        </div>}
        {suggestion && dismissed !== suggestion.practiceRevision && <>
          <p>{suggestion.reason}</p>
          <details><summary>Why this suggestion?</summary>
            <p>Only consecutive independent errors on this step count. A correction or challenge updates this advice.</p>
            <small style={{ overflowWrap: 'anywhere' }}>Attempt {suggestion.attempt} · Revision {suggestion.practiceRevision}</small>
          </details>
          <button type="button" onClick={() => setDismissed(suggestion.practiceRevision)}>Dismiss suggestion</button>
        </>}
        {!suggestion && progress.independent > 0 && <p>Your latest independent attempt passed both steps.</p>}
      </aside>}
      {!saved && canRecord &&
        <button type="button" disabled={!selected} onClick={() => preview('record')}>Review attempt</button>}
      {entry && !challenged &&
        <button type="button" onClick={() => preview('challenge')}>Review challenge</button>}
      {saved && challenged && <>
        <label>Confirmed corrected normalized key in mol/L/s<input maxLength={48} value={correction}
          onChange={e => setCorrection(e.target.value)} /></label>
        <button type="button" disabled={!correction.trim()} onClick={() => preview('correct')}>Review correction</button>
      </>}
      {entry && <button type="button" onClick={() => preview('erase')}>Review erasure</button>}
      {saved && <button type="button" onClick={() => openAttempt()}>Back to practice</button>}
    </>}
    {review && <section className="st-stack" aria-label="Review practice change">
      <h4>Review {review.op.change.kind} · {selected?.name}</h4>
      <p>Attempt {review.proposal.target.id} · {(entry?.assisted ?? assisted) ? 'Assisted' : 'Independent'}</p>
      {review.op.change.kind === 'record' && <p>Answers {answer.loss} and {answer.rate} {answer.unit}.
        {answer.key && ' Normalized key ' + answer.key + ' mol/L/s.'}</p>}
      {review.op.change.kind === 'correct' && <p>New normalized key {correction} mol/L/s.</p>}
      {review.op.change.kind === 'challenge' && <p>Exclude this attempt from coaching.</p>}
      {review.op.change.kind === 'erase' && <p>Erase this attempt
        {review.erasedCount > 1 && ' and ' + (review.erasedCount - 1) + ' dependent attempt(s)'}
        {' '}from the workspace and its local rollback copy. Separate backups are unchanged.</p>}
      <details><summary>Exact change</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {review.proposal.diff}</pre></details>
      <button type="button" disabled={busy} onClick={confirm}>Confirm practice change</button>
      <button type="button" disabled={busy} onClick={() => { review.turn.stop(); setReview(undefined); }}>Cancel</button>
    </section>}
    {!fresh && !review && !busy && !challenged && <button type="button" onClick={() => {
      setFresh(true); setAssisted(false); setAnswer(empty()); setResult(undefined);
      openAttempt();
    }}>Try a fresh problem</button>}
  </section>;
}
