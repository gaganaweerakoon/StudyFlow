import { invoke, isTauri } from '@tauri-apps/api/core';
import { useState } from 'react';
import { snapshot } from '../outbound';
export function Search({ query }: { query: string }) {
  const [error, setError] = useState(false);
  const text = snapshot({ prompt: query }).prompt.trim();
  const url = 'https://www.google.com/search?q=' + encodeURIComponent(text);
  return (
    <div>
      <button
        disabled={!text || text.includes('[removed]')}
        onClick={() => {
          if (!window.confirm('Search Google in your browser for “' + text + '”?')) return;
          if (isTauri()) void invoke('open_note_link', { url }).catch(() => setError(true));
          else window.open(url, '_blank', 'noopener,noreferrer');
        }}
      >
        Search Google for topic ↗
      </button>
      {error && <p role="alert">Could not open the browser.</p>}
    </div>
  );
}
