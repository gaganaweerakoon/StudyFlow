import { BookOpen, Brain, Files, History, NotebookText, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Checkbox } from '../../components/ui/checkbox';
import { groups, select, type Choice, type Snapshot } from '../outbound';
import './sendReview.css';

export type ReviewMode = 'chat' | 'image' | 'classify' | 'additional' | 'progress';

const sources = {
  history: ['Recent chat', History, 'Follow up on earlier questions'],
  study: ['Study data', BookOpen, 'Use your study records'],
  notes: ['Selected notes', NotebookText, 'Refer to these passages'],
  files: ['Attachments', Files, 'Read the included files'],
  memory: ['Persistent memory', Brain, 'Use saved preferences for this reply only'],
} as const;

interface Props {
  data: Snapshot;
  initial: Choice;
  mode: ReviewMode;
  requiresAll: boolean;
  finish: (choice: Choice | null) => void;
}

// All previews are text from the sanitized outbound snapshot. Never render
// Markdown, embedded media, provider instructions or opaque file bodies here.
export function SendReview({data, initial, mode, requiresAll, finish}: Props) {
  const [choice, setChoice] = useState(initial);
  const effective = select(choice);
  const values = {
    study: data.study, notes: data.notes, memory: data.memory, files: data.files.join('\n'),
    history: [data.priorPrompt, ...data.history.map(m => (m.role === 'user' ? 'You' : 'Pip') + ' · ' + m.text)]
      .filter(Boolean).join('\n\n'),
  };
  const visible = groups.filter(key => initial[key] && values[key]);
  const locked = !select({...choice, history:true}).history;
  const followUp = mode === 'additional';
  const warning = (requiresAll || followUp) && !effective.history
    ? 'This action needs all its sources. Restore them or cancel.'
    : mode === 'progress' && !effective.study ? 'This review needs study data.'
    : (mode === 'image' || !data.prompt.trim()) && !(data.image && effective.files) ? 'Include the image or cancel to add a question.' : '';
  return <>
    <header>
      <div className="send-eyebrow"><ShieldCheck size={16}/> Online request</div>
      <h2 id="pip-review-title">What Pip will send</h2>
      <p id="pip-review-description">{followUp
        ? 'Your question was already sent. Skip to share nothing further.'
        : mode === 'classify' ? 'Pip may send the question first to identify the request.'
        : 'Choose what to share for this message and its retries. Your saved settings stay the same.'}</p>
    </header>
    <section aria-label="Request contents">
      <b>Your message</b>
      <pre className="send-question">{data.prompt || 'Image only'}</pre>
      {visible.length > 0 && <div className="send-count" aria-live="polite">
        {visible.filter(key => effective[key]).length} of {visible.length} sources included
      </div>}
      {visible.map(key => {
        const [name, Icon, reason] = sources[key];
        const count = key === 'files' ? data.files.length : new TextEncoder().encode(values[key]).length;
        return <div className="send-source" key={key}>
          <Checkbox aria-label={'Include ' + name} checked={effective[key]} disabled={key === 'history' && locked}
            onCheckedChange={v => setChoice(prev => ({...prev, [key]: v === true && initial[key]}))}/>
          <details open={key === 'files'}>
            <summary><Icon size={15}/> <b>{name}</b> · {key === 'files' ? count + (count === 1 ? ' file' : ' files')
              : count.toLocaleString() + ' bytes'}
              <small>{reason}</small>
            </summary>
            <pre>{values[key]}</pre>
            {key === 'files' && data.documents?.map((doc,i) => doc.text &&
              <details key={i}><summary>Extracted text · {doc.name}</summary><pre>{doc.text}</pre></details>)}
          </details>
        </div>;
      })}
      <p role="status">
        {locked && values.history && 'Recent chat stays out because it may quote excluded material. '}
        {warning || (!effective.history && 'Pip will answer without workspace tools. ')}
        {!!data.files.length && effective.files && ' Check files for sensitive content before sending.'}
      </p>
      <p>Pip also sends instructions and any permitted tool definitions. Saving a change needs separate approval.</p>
    </section>
    <footer>
      <Button type="button" autoFocus variant="outline" onClick={() => finish(null)}>{followUp ? 'Skip follow-up' : 'Cancel'}</Button>
      <Button type="button" disabled={!!warning} onClick={() => finish(effective)}>{followUp ? 'Allow follow-up' : 'Send online'}</Button>
    </footer>
  </>;
}
