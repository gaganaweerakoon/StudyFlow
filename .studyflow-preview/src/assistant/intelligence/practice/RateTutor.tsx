import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { startTurn } from '../controller';
import type { Proposal } from '../contracts';
import { previewRecovery, type Operation } from '../recovery';
import { canonicalJson } from '../../../domain/canonicalJson';
import { coaching, type RateAssistance } from './adapt';
import { rateKey, rateProblem, teachRate, type ReadRate, type RateSource } from './tutor';

type Props = { assistance?: RateAssistance; source: RateSource; read: ReadRate; profile: string; canSave: boolean; notes: boolean; files: boolean };
type Review = { turn: ReturnType<typeof startTurn>; op: Operation; proposal: Proposal };
const empty = () => ({ loss: '', rate: '', unit: 'mol/L/s', key: '', confirmed: false });

export default function RateTutor(props: Props) {
  if (!rateProblem(props.source)) return null;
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
  const [challenged, setChallenged] = useState(false);
  const [corrected, setCorrected] = useState(false);
  const [correction, setCorrection] = useState('');
  const [review, setReview] = useState<Review>();
  const [dismissed, setDismissed] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const lifetime = useRef(new AbortController());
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
      const { ledger } = app.readPipPractice();
      return coaching(ledger, profile, selected.id);
    } catch {
      return undefined;
    }
  }
  const progress = progressNow();
  const suggestion = progress?.suggestion;
  const token = (value: string, unit = answer.unit) => ({ value, unit, confirmed: answer.confirmed });
  const submission = { disappearance: token(answer.loss), normalized: token(answer.rate) };
  const key = answer.key ? rateKey(problem, answer.key, answer.confirmed) : undefined;
  const canRecord = answer.confirmed && result?.recordable === true;

  function current() {
    const page = read();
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

  function preview(kind: 'record' | 'challenge' | 'correct') {
    setNotice('');
    try {
      if (!writable || !selected || !app.readPipPractice || !answer.confirmed) throw Error();
      const page = current();
      const epoch = app.getTaskWorkspaceEpoch();
      if (epoch === undefined) throw Error();
      const { revision, ledger, rollback } = app.readPipPractice();
      const id = kind === 'record' ? crypto.randomUUID() : saved;
      let change: Operation['change'];
      if (kind === 'record') {
        if (!canRecord || saved) throw Error();
        change = { kind, key: key ?? null, attempt: { id, subject, parents: [], problem, submission, assisted, places: null } };
      } else if (kind === 'challenge') {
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
      setReview({ turn, op, proposal: { target, operation: op.operation, subject, expiresAt, diff: plan.diff } });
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
      setSaved(proposal.target.id);
      setChallenged(op.change.kind === 'challenge');
      if (op.change.kind === 'correct') {
        setCorrected(true);
        setResult(teachRate(current, 'check', { submission, key: op.change.key, assisted, fresh }));
      }
      setNotice('Practice saved at workspace revision ' + revision + '.');
    } catch {
      setNotice('Save could not be verified. Check practice history before retrying.');
    } finally {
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
    <fieldset disabled={!!review || busy || !!saved} className="st-stack">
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
    </fieldset>
    <div role="status">
      {challenged ? <p>Disputed. This attempt is excluded from coaching until resolved.</p>
        : result && <p>{result.text} {result.kind === 'checked' && 'Score ' + result.score + '/2.'}</p>}
      {assisted && <small>Assisted practice does not count toward independent mastery.</small>}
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
      {saved && !challenged && !corrected &&
        <button type="button" onClick={() => preview('challenge')}>Review challenge</button>}
      {saved && challenged && <>
        <label>Confirmed corrected normalized key in mol/L/s<input maxLength={48} value={correction}
          onChange={e => setCorrection(e.target.value)} /></label>
        <button type="button" disabled={!correction.trim()} onClick={() => preview('correct')}>Review correction</button>
      </>}
    </>}
    {review && <section className="st-stack" aria-label="Review practice change">
      <h4>Review {review.op.change.kind} · {selected?.name}</h4>
      <p>Attempt {review.proposal.target.id} · {assisted ? 'Assisted' : 'Independent'}</p>
      <p>Answers {answer.loss} and {answer.rate} {answer.unit}.
        {review.op.change.kind === 'correct' && ' New normalized key ' + correction + ' mol/L/s.'}
        {review.op.change.kind === 'challenge' && ' Exclude this attempt from coaching.'}</p>
      <details><summary>Exact change</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {review.proposal.diff}</pre></details>
      <button type="button" disabled={busy} onClick={confirm}>Confirm practice change</button>
      <button type="button" disabled={busy} onClick={() => { review.turn.stop(); setReview(undefined); }}>Cancel</button>
    </section>}
    {!fresh && !review && !busy && !challenged && <button type="button" onClick={() => {
      setFresh(true); setAssisted(false); setAnswer(empty()); setResult(undefined);
      setSaved(''); setCorrected(false); setCorrection(''); setNotice('');
    }}>Try a fresh problem</button>}
  </section>;
}
