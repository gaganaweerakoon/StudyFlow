import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { UsageEntry } from './usage';
import { geminiActivity, validLimits, type GeminiLimits } from './geminiMeter';

const metrics = [
  ['rpm', 'Requests / min'],
  ['tpm', 'Input tokens / min'],
  ['rpd', 'Requests / day'],
] as const;

function StudioLink({ page }: { page: 'usage' | 'rate-limit' }) {
  const [failed, setFailed] = useState(false);
  const url = 'https://aistudio.google.com/' + page;
  return <span>
    <a href={url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2"
      onClick={event => {
        if (!isTauri()) return;
        event.preventDefault();
        setFailed(false);
        void invoke('open_note_link', { url }).catch(() => setFailed(true));
      }}>{page === 'usage' ? 'Project usage' : 'Project limits'}</a>
    {failed && <span role="alert" className="block break-all">Open {url} in your browser.</span>}
  </span>;
}

export function useUsageClock(enabled = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 5000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, [enabled]);
  return now;
}

export function GeminiActivity({ usage, model, now, limits = {}, onChange }: {
  usage: UsageEntry[]; model: string; now: number;
  limits?: GeminiLimits; onChange: (limits: GeminiLimits) => void;
}) {
  const data = geminiActivity(usage, model, now);
  return <section aria-label="Gemini activity" className="space-y-3 text-xs text-[var(--text-secondary)]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="text-[var(--text-primary)] break-all">Pip on this device · {model}</strong>
      <span className="flex flex-wrap gap-3 text-[var(--accent-text)]"><StudioLink page="usage" /><StudioLink page="rate-limit" /></span>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {metrics.map(([key, label]) => {
        const limit = limits[key];
        const unknown = key === 'tpm' && data.missingMinute > 0;
        return <div key={key} className="min-w-0 rounded-xl p-3 border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
          <div>{label} ({key.toUpperCase()})</div>
          <div className="mt-1 text-base tabular-nums break-words text-[var(--text-primary)]">
            <strong>{unknown && data.rpm === data.missingMinute ? 'Unknown' : data[key].toLocaleString()}</strong>
            {limit !== undefined && <span> / {limit.toLocaleString()}</span>}
          </div>
          {unknown && <span>Incomplete token data</span>}
          {limit !== undefined && !unknown && <div>
            {limit === 0 ? 'Saved limit is zero' : data[key] >= limit ? 'At or above saved limit' :
              Math.round(data[key] * 1000 / limit) / 10 + '% of saved limit'}
          </div>}
        </div>;
      })}
    </div>
    <p className="leading-relaxed tabular-nums">
      {data.rpd > data.missingDay
        ? <>Reported today · {data.input.toLocaleString()} input · {data.output.toLocaleString()} output including thinking · {data.total.toLocaleString()} total · {data.cached.toLocaleString()} cached within input</>
        : 'No token reports today.'}
      {data.missingDay > 0 && <> · Missing reports for {data.missingDay} of {data.rpd} requests</>}
      {data.throttled > 0 && <> · {data.throttled} rate limited (429)</>}
    </p>
    <p>Counts include finished attempts and retries. Minute counts use the last 60 seconds. The Gemini day resets at midnight Pacific time.</p>
    <details>
      <summary className="min-h-8 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">Set limits from Google AI Studio</summary>
      <p className="mt-2">Enter this model’s limits for your project. Leave unknown limits blank. These are local comparisons only. AI Studio shows usage across all devices and keys, and whether billing is enabled.</p>
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
        {metrics.map(([key, label]) => <label key={key}>{label}
          <input type="number" min={0} step={1} placeholder="Unknown" value={limits[key] ?? ''}
            className="block mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-2"
            onChange={e => onChange(validLimits({ ...limits, [key]: e.target.valueAsNumber }))} />
        </label>)}
      </div>
    </details>
  </section>;
}
