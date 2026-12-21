import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useApp } from '../../../context/AppContext';
import { startTurn } from '../controller';
import type { Proposal } from '../contracts';
import type { StudyAction } from './index';

type Kind = Exclude<StudyAction['change']['kind'], 'pack'|'blocks'>;
type Review = { input: StudyAction; proposal: Proposal; turn: ReturnType<typeof startTurn> };

function change(kind: Kind, data: FormData): StudyAction['change'] {
  const read = (field: string) => String(data.get(field) ?? '').trim();
  const title = read('title');
  const minutes = Number(read('minutes'));
  switch (kind) {
    case 'note': return { kind, title, content: read('content') };
    case 'card': return { kind, deckId: read('deck'), front: read('front'), back: read('back') };
    case 'practice': return { kind, title, minutes, prompt: read('question'),
      answer: read('answer'), explanation: read('explanation') };
    case 'schedule': return { kind, title, minutes, date: read('date') };
  }
}

export default function ActionReview({ profile, notes }: { profile: string; notes: boolean }) {
  const app = useApp();
  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [kind, setKind] = useState<Kind>(notes ? 'note' : 'schedule');
  const [review, setReview] = useState<Review>();
  const [generation, setGeneration] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState<ReturnType<NonNullable<typeof app.pipFeedback>>>();
  const lifetime = useRef(new AbortController());
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const subjects = app.subjects.filter(s => !s.archived);
  const selected = subjects.find(s => s.id === subject);
  const topics = selected?.chapters.flatMap(c => c.topics) ?? [];
  const target = topics.find(t => t.id === topic);
  const decks = app.decks.filter(d => d.subjectId === subject && d.syllabusLinks?.topicIds?.includes(topic));

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  useLayoutEffect(() => {
    if (review) heading.current?.focus();
  }, [review]);
  useLayoutEffect(() => { setFeedback(undefined); }, [subject, topic, app.readPipPractice]);

  function context() {
    const epoch = app.getTaskWorkspaceEpoch();
    const revision = app.readPipPractice?.().revision;
    if (epoch === undefined || revision === undefined || !target) throw Error('Refresh study context.');
    const expiresAt = Date.now() + 120000;
    const scope = { profile, workspaceRevision: String(revision), turn: crypto.randomUUID(),
      epoch, expiresAt, transport: 'local', retention: 'normal' } as const;
    const turn = startTurn({
      scope: () => scope, signal: lifetime.current.signal, now: Date.now,
      permittedSources: () => ({ notes, study: true, memory: false, files: false, history: false }),
      current: () => ({ prompt: 'Review study action', language: 'en', mode: 'source',
        selection: { documents: [], preferences: [], live: [{ id: topic, subject, profile, revision: String(revision) }] } }),
      page: () => undefined, reviewed: () => false,
    });
    return { turn, revision, expiresAt };
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (review || busy.current || !app.previewPipAction) return;
    try {
      const { turn, revision, expiresAt } = context();
      const input = { profile, topic, subject, expectedRevision: revision,
        operation: crypto.randomUUID(), change: change(kind, new FormData(event.currentTarget)) };
      const proposal = app.previewPipAction(input, turn, expiresAt);
      setReview({ turn, proposal, input });
      setMessage('');
    } catch {
      setMessage('Check your entries and current topic, then preview again.');
    }
  }

  async function confirm() {
    if (!review || busy.current || !app.commitPipAction) return;
    const { turn, proposal, input } = review;
    busy.current = true;
    setSaving(true);
    try {
      if (turn.scope.epoch !== app.getTaskWorkspaceEpoch() ||
          input.expectedRevision !== app.readPipPractice?.().revision ||
          !target || Date.now() >= proposal.expiresAt) {
        setMessage('Preview expired or workspace changed. Review again.');
        return;
      }
      const token = turn.approve(proposal, proposal.expiresAt);
      const receipt = await app.commitPipAction(input, { turn, token });
      setGeneration(n => n + 1);
      setMessage(receipt.summary + ' · Receipt ' + receipt.link?.itemId);
    } catch {
      setMessage('Save not verified. Check the workspace before creating another item.');
    } finally {
      turn.stop();
      busy.current = false;
      setSaving(false);
      setReview(undefined);
    }
  }

  return <section className="st-stack" aria-label="Create study materials" style={{ overflowWrap: 'anywhere' }}>
    <h3>Create study materials</h3>
    <form className="st-stack" onSubmit={preview}>
      <fieldset className="st-stack" disabled={!!review} style={{ minWidth: 0 }}>
        <legend>Choose a destination</legend>
        <label>Study subject<select required value={subject} onChange={e => {
          setSubject(e.target.value); setTopic(''); setMessage('');
        }}>
          <option value="">Select subject</option>
          {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <label>Syllabus topic<select required value={topic} onChange={e => setTopic(e.target.value)}>
          <option value="">Select topic</option>
          {topics.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select></label>
        {target && <button type="button" onClick={() => {
          try {
            const { turn } = context();
            setFeedback(app.pipFeedback?.(subject, turn));
            turn.stop();
          } catch { setMessage('Refresh the subject to see feedback.'); }
        }}>Show subject feedback</button>}
        {feedback && <p role="status">{feedback.independent.length} independent · {feedback.hinted.length} hinted.
          {' '}{feedback.suggestion?.message ?? 'No independent recommendation yet.'}</p>}
        <label>Create<select value={kind} onChange={e => setKind(e.target.value as Kind)}>
          {notes && <option value="note">Note</option>}
          <option value="card">Flashcard</option>
          <option value="practice">Practice question</option>
          <option value="schedule">Dated task</option>
        </select></label>
        <div key={JSON.stringify([kind, subject, topic, generation])} className="st-stack">
          {kind !== 'card' && <label>Title<input required name="title" /></label>}
          {kind === 'note' && <label>Note text<textarea required name="content" /></label>}
          {kind === 'card' && <>
            <label>Linked deck<select required name="deck">
              <option value="">{decks.length ? 'Select deck' : 'Link a deck to this topic first'}</option>
              {decks.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select></label>
            <label>Front<input required name="front" /></label>
            <label>Back<textarea required name="back" /></label>
          </>}
          {kind === 'practice' && <>
            <label>Question<textarea required name="question" /></label>
            <label>Answer<input required name="answer" /></label>
            <label>Explanation<textarea required name="explanation" /></label>
          </>}
          {kind === 'schedule' && <label>Due date<input required type="date" name="date" /></label>}
          {(kind === 'practice' || kind === 'schedule') &&
            <label>Minutes<input required type="number" min="1" max="1440" name="minutes" defaultValue="15" /></label>}
        </div>
        <button type="submit" disabled={!target || (kind === 'card' && !decks.length)}>Preview creation</button>
      </fieldset>
    </form>
    {review && <div className="st-stack">
      <h4 tabIndex={-1} ref={heading}>Review {kind} · {selected?.name} / {target?.title}</h4>
      <p>One item will be added. Review the exact fields and receipt before saving.</p>
      <dl>
        {Object.entries(review.input.change).filter(([field]) => field !== 'kind').map(([field, value]) =>
          <div key={field}>
            <dt>{field === 'deckId' ? 'Deck' : field[0].toUpperCase() + field.slice(1)}</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>{field === 'deckId'
              ? decks.find(d => d.id === value)?.title ?? value : value}</dd>
          </div>)}
      </dl>
      <details>
        <summary>Exact record and receipt</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(JSON.parse(review.proposal.diff), null, 2)}</pre>
      </details>
      <div className="st-line">
        <button disabled={saving} onClick={() => {
          review.turn.stop(); setReview(undefined); setMessage('Cancelled. Nothing saved.');
        }}>Cancel creation</button>
        <button className="st-primary" disabled={saving} onClick={confirm}>{saving ? 'Saving…' : 'Confirm creation'}</button>
      </div>
    </div>}
    <p role="status">{message}</p>
  </section>;
}
