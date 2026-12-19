import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geminiActivity, meterAttempt, validLimits } from './geminiMeter.ts';
import type { UsageEntry } from './usage';
import type { ChatEvent } from './protocol';

const request = { provider: 'gemini' as const, model: 'gemini-3.5-flash-lite' };
const tokens = { input: 300, output: 60, cached: 20, total: 360 };
const row = (at: number): UsageEntry => ({ ...request, at, id: String(at), day: 'local', status: 'complete', tokens });

test('Gemini minutes use only input, model and provider, with no extra cached tokens', () => {
  const now = Date.parse('2026-12-18T10:15:00Z');
  const results = geminiActivity([row(now), row(now-60000), row(now+1), { ...row(now), model: 'other' },
    { ...row(now), provider: 'openai' }, { ...row(now-1), tokens: undefined, status: 'error', errorStatus: 429 }],
    request.model, now);
  assert.deepEqual(results, { rpm: 2, tpm: 300, rpd: 3, missingMinute: 1, missingDay: 1, throttled: 1,
    input: 600, output: 120, total: 720, cached: 40 });
});

test('Pacific midnight resets only daily counters, even through DST and a 25-hour day', () => {
  for (const reset of ['2026-12-18T08:00:00Z','2026-07-01T07:00:00Z']) {
    const now = Date.parse(reset);
    const result = geminiActivity([row(now-1), row(now)], request.model, now);
    assert.equal(result.rpd, 1);
    assert.equal(result.rpm, 2);
  }
  assert.equal(geminiActivity([row(Date.parse('2026-11-01T07:01:00Z'))], request.model,
    Date.parse('2026-11-02T07:59:00Z')).rpd, 1);
});

test('manual comparisons keep zero distinct from unknown, reject invalid or unrelated fields', () => {
  assert.deepEqual(validLimits({rpm: 0, tpm: 250000, rpd: -1, key: 'private'}), {rpm: 0, tpm: 250000});
  assert.deepEqual(validLimits({rpm: NaN, tpm: 3.5, rpd: '5'}), {});
});

test('each dispatch contributes one row even on retry, consumer break or error, without prompt data', async () => {
  const records: UsageEntry[] = [];
  const signal = new AbortController().signal;
  async function run(events: ChatEvent[]) {
    const stream = meterAttempt(request, signal, async function* (mark) {
      mark(); mark(); yield* events;
    }, r => records.push(r), () => 'local');
    for await (const event of stream) if (event.type === 'done' || event.type === 'error') break;
  }
  await run([{type:'error',message:'private',status:503}]);
  await run([{type:'text',text:'private'}, {type:'usage',usage:tokens}, {type:'done'}]);
  await run([{type:'done',truncated:true}]);
  assert.deepEqual(records.map(r => r.status), ['error','complete','stopped']);
  assert.equal(records[0].errorStatus,503);
  assert.equal(records[1].tokens?.total,360);
  assert.equal(new Set(records.map(r => r.id)).size,3);
  assert.ok(!JSON.stringify(records).includes('private'));
});

test('pre-dispatch cancellation never bills a local action to the activity log', async () => {
  const records: UsageEntry[] = [];
  const stream = meterAttempt(request, new AbortController().signal, async function* () {
    throw new Error('review cancelled');
  }, r => records.push(r), () => 'local');
  await assert.rejects(stream.next(), /cancelled/);
  assert.equal(records.length,0);
});
