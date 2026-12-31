import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { defaults, type Choice, type Snapshot } from './outbound';
import { SendReview, type ReviewMode } from './components/SendReview';
import './review.css';

// Keep native top-layer, focus restoration and Escape behavior even when the
// composer is inside another dialog. Only one review can own a send.
export async function review(data: Snapshot, signal: AbortSignal, initial = defaults,
  mode: ReviewMode = 'chat', requiresAll = false): Promise<Choice | null> {
  if (signal.aborted || document.querySelector('dialog.pip-review[open]')) return null;
  const dialog = document.createElement('dialog');
  dialog.className = 'pip-review pip-send-review';
  dialog.setAttribute('aria-labelledby', 'pip-review-title');
  dialog.setAttribute('aria-describedby', 'pip-review-description');
  document.body.append(dialog);
  const root = createRoot(dialog);
  return new Promise(resolve => {
    let settled = false;
    function finish(result: Choice | null) {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', stop);
      dialog.onclose = null;
      dialog.close();
      dialog.remove();
      queueMicrotask(() => root.unmount());
      resolve(signal.aborted ? null : result);
    }
    const stop = () => finish(null);
    signal.addEventListener('abort', stop, {once:true});
    dialog.oncancel = event => { event.preventDefault(); stop(); };
    dialog.onclose = stop;
    try {
      dialog.showModal();
      root.render(createElement(SendReview, { data, initial, mode, requiresAll, finish }));
    } catch { stop(); }
  });
}
