import { defaults, groups, select, type Choice, type Group, type Snapshot } from './outbound';
import './review.css';

const names = { history:'Recent chat', study:'Study data', notes:'Selected notes',
  files:'Attachments', memory:'Persistent memory' };

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

// One native modal for both the floating and full-page composers. No HTML from
// the workspace, markdown renderers, remote images or binary previews.
export async function review(data: Snapshot, signal: AbortSignal, initial = defaults,
  mode: 'chat'|'classify'|'additional'|'progress' = 'chat', requiresAll = false): Promise<Choice | null> {
  if (signal.aborted || document.querySelector('dialog.pip-review')) return null;
  const dialog = element('dialog');
  dialog.className = 'pip-review';
  dialog.setAttribute('aria-labelledby', 'pip-review-title');
  const title = element('h2', 'What Pip will send');
  title.id = 'pip-review-title';
  const intro = element('header');
  intro.append(element('strong', 'Gemini · Online'), title,
    element('p', mode === 'additional'
      ? 'Gemini already received the question. This follow-up needs a different selection. Skip to send nothing further.'
      : mode === 'classify'
        ? 'Gemini may first interpret your question. Only the reply request uses the selected material. Your choices apply to this turn and its retries.'
        : 'Only the selected material goes to Gemini for this turn and its retries.'));
  const body = element('section');
  body.append(element('b','Prompt'), element('pre',data.prompt || (data.image ? 'Image only' : '')));
  const choice = { ...initial };
  const values = {
    study: data.study, notes: data.notes, memory: data.memory, files: data.files.join('\n'),
    history: [data.priorPrompt, ...data.history.map(m => (m.role === 'user' ? 'You' : 'Pip') + ' · ' + m.text)]
      .filter(Boolean).join('\n\n'),
  };
  const inputs = new Map<Group, HTMLInputElement>();
  const warning = element('p');
  warning.setAttribute('role','status');
  const approve = element('button',mode === 'additional' ? 'Allow follow-up' : 'Send to Gemini');
  function refresh() {
    const effective = select(choice);
    const locked = !select({...choice, history:true}).history;
    for (const [key, input] of inputs) {
      input.checked = effective[key];
      input.disabled = key === 'history' && locked;
      input.closest('details')!.dataset.included = String(effective[key]);
    }
    const needsConsent = (requiresAll || mode === 'additional') && !effective.history;
    warning.textContent = [
      locked && values.history ? 'Recent chat stays out because it may quote excluded material.' : '',
      needsConsent ? 'This action needs the selections above. Leave it out by closing the preview.' :
        mode === 'progress' && !choice.study ? 'This review needs study metrics.' :
        !effective.history ? 'Pip will answer without workspace tools.' : '',
      data.files.length && choice.files ? 'Check files for sensitive content before sending.' : '',
    ].filter(Boolean).join(' ');
    approve.disabled = (!data.prompt.trim() && !(data.image && effective.files)) || (mode === 'progress' && !choice.study) ||
      needsConsent;
  }
  for (const key of groups) {
    if (!values[key]) {
      body.append(element('p',names[key] + ' · None'));
      continue;
    }
    const details = element('details');
    const summary = element('summary');
    const input = element('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label','Include ' + names[key]);
    input.onchange = () => { choice[key] = input.checked; refresh(); };
    inputs.set(key,input);
    summary.append(input, element('b', names[key]), element('span', new TextEncoder().encode(values[key]).length.toLocaleString() + ' bytes'));
    details.append(summary, element('pre',values[key]));
    details.open = key === 'files';
    body.append(details);
  }
  body.append(element('p','Required instructions and authorized tool definitions are separate. No saved key is shown here.'), warning);
  const footer = element('footer');
  const cancel = element('button', mode === 'additional' ? 'Skip follow-up' : 'Cancel');
  cancel.autofocus = true;
  footer.append(cancel, approve);
  dialog.append(intro,body,footer);
  refresh();
  document.body.append(dialog);
  return new Promise(resolve => {
    function finish(result: Choice | null) {
      signal.removeEventListener('abort', stop);
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(result);
    }
    const stop = () => finish(null);
    signal.addEventListener('abort',stop,{once:true});
    cancel.onclick = stop;
    dialog.oncancel = event => { event.preventDefault(); stop(); };
    dialog.onclose = stop;
    approve.onclick = () => finish(signal.aborted ? null : select(choice));
    try { dialog.showModal(); } catch { stop(); }
  });
}
