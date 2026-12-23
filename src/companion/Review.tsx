import { useSyncExternalStore } from 'react';
import { reviews } from './desktopExchange';

const useView = () => useSyncExternalStore(reviews.subscribe, reviews.read);

export function SyncStatus() {
  const v = useView();
  const label = v.state === 'awaiting-review' ? 'syncing' : v.state.replaceAll('-', ' ');
  return (
    <div className="sync-status space-y-2 text-sm" aria-live="polite">
      <p>
        Workspace sync · {label} {v.message}
      </p>
      <button type="button" className="block underline" onClick={() => reviews.pause(v.state !== 'paused')}>
        {v.state === 'paused' ? 'Resume sync' : 'Pause sync'}
      </button>
    </div>
  );
}

export function ReviewSurface() {
  return null;
}
