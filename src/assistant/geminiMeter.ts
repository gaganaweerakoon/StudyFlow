import type { ChatEvent, ChatRequest } from './protocol';
import type { UsageEntry } from './usage';

export type RecordAttempt = (row: UsageEntry) => void;

export type GeminiLimits = Partial<Record<'rpm' | 'tpm' | 'rpd', number>>;
export function validLimits(value: unknown): GeminiLimits {
  const result: GeminiLimits = {};
  for (const key of ['rpm', 'tpm', 'rpd'] as const) {
    const n = (value as GeminiLimits | undefined)?.[key];
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) result[key] = n;
  }
  return result;
}

// One entry per dispatched call, including routing, repairs and transient retries.
// A failed privacy check or a local action never reaches the dispatch marker.
export async function* meterAttempt(
  request: Pick<ChatRequest, 'model' | 'provider'>,
  signal: AbortSignal,
  stream: (mark: () => void) => AsyncIterable<ChatEvent>,
  save: RecordAttempt,
  day: (date: Date) => string,
): AsyncGenerator<ChatEvent> {
  let row: UsageEntry | undefined;
  function mark() {
    if (row) return;
    const at = Date.now();
    row = { id: crypto.randomUUID(), at, day: day(new Date(at)), provider: request.provider,
      model: request.model, status: 'error' };
  }
  try {
    for await (const event of stream(mark)) {
      if (row) {
        if (event.type === 'usage') row.tokens = event.usage;
        if (event.type === 'error') row.errorStatus = event.status;
        if (event.type === 'done') row.status = event.truncated ? 'stopped' : 'complete';
      }
      yield event;
    }
  } finally {
    if (row) {
      if (signal.aborted && row.status !== 'complete' && !row.errorStatus) row.status = 'stopped';
      save(row);
    }
  }
}

const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function geminiActivity(rows: UsageEntry[], model: string, now = Date.now()) {
  const date = pacific.format(now);
  const totals = { rpm: 0, tpm: 0, rpd: 0, input: 0, output: 0, cached: 0, total: 0,
    missingMinute: 0, missingDay: 0, throttled: 0 };
  for (const row of rows) {
    const age = now - row.at;
    if (row.provider !== 'gemini' || row.model !== model || !Number.isFinite(age) || age < 0 || age >= 25 * 3600000) continue;
    if (age < 60000) {
      totals.rpm++;
      if (row.tokens) totals.tpm += row.tokens.input;
      else totals.missingMinute++;
    }
    if (pacific.format(row.at) !== date) continue;
    totals.rpd++;
    if (row.errorStatus === 429) totals.throttled++;
    if (!row.tokens) { totals.missingDay++; continue; }
    for (const key of ['input', 'output', 'cached', 'total'] as const) totals[key] += row.tokens[key];
  }
  return totals;
}
