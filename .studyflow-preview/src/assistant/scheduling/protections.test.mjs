import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendar } from './fixtures.mjs';
import { startTurn } from '../intelligence/controller/index.ts';
import { preferenceRefs } from '../intelligence/memory/preferences.ts';
import { withProtectedHours } from './protections.ts';
import { compare } from './schedule.ts';
import { verify } from './validate.ts';
function fixture(retention = 'normal') {
  const scope = {
    profile: 'p',
    workspaceRevision: 'original',
    epoch: 1,
    turn: 't',
    retention,
    transport: 'local',
    expiresAt: 1000,
  };
  const state = {
    profile: 'p',
    subject: 'Physics',
    workspace: 'w',
    now: 2,
    enabled: true,
    temporary: retention === 'temporary',
    permits: () => false,
  };
  const entry = {
    id: 'rule',
    revision: '1',
    profile: 'p',
    workspace: 'w',
    subject: 'Physics',
    source: { kind: 'user' },
    rule: { kind: 'protectedTime', start: 840, end: 900 },
    expiresAt: 800,
  };
  let reads = 0;
  const host = {
    state: () => ({ ...state }),
    read: () => {
      reads++;
      return { version: 1, entries: [entry] };
    },
    legacy: () => ({ preferences: [], rules: [] }),
  };
  const turn = startTurn({
    scope: () => scope,
    signal: new AbortController().signal,
    now: () => state.now,
    permittedSources: () => ({ study: true, history: false, notes: false, files: false, memory: true }),
    current: (allowed) => ({
      prompt: 'Check my available time',
      language: 'en',
      mode: 'source',
      selection: {
        live: [{ id: 'Physics', subject: 'Physics', revision: 'original', profile: 'p' }],
        preferences: preferenceRefs(host, allowed, 'original'),
        documents: [],
      },
    }),
    page: () => undefined,
    reviewed: () => false,
  });
  return { turn, host, entry, state, reads: () => reads };
}
test('A scoped Physics exclusion invalidates the old plan. Chemistry can still use 14:00.', () => {
  const f = fixture(),
    x = calendar();
  const protectedPlan = withProtectedHours(f.turn, x, 'w', [f.host]);
  const p = compare(protectedPlan).earliest;
  assert.equal(p.blocks.find((b) => b.id === 'P1').date, '2027-01-06');
  assert.equal(p.blocks.find((b) => b.id === 'R1').start, 840);
  assert.equal(verify(protectedPlan, compare(x).earliest.blocks), false);
  f.state.now = 800;
  assert.throws(() => withProtectedHours(f.turn, x, 'w', [f.host]));
});
test('Temporary scope cannot inspect preference rows. Wrong workspace cannot benefit from them.', () => {
  const f = fixture('temporary');
  assert.equal(withProtectedHours(f.turn, calendar(), 'w', [f.host]).protectedHours, undefined);
  assert.equal(f.reads(), 0);
  const wrong = fixture();
  assert.throws(() => withProtectedHours(wrong.turn, calendar(), 'other', [wrong.host]));
});

import { studyHours } from './protections.ts';
test('Study Tools only uses current, direct subject rules for this profile', () => {
  const { entry } = fixture();
  const x = calendar();
  const now = Date.parse(x.now);
  const saved = { version: 1, entries: [{ ...entry, workspace: 'p', expiresAt: now + 60_000 }] };
  const view = () => studyHours(x, 'p', 1, () => saved);
  assert.deepEqual(view().protectedHours, [{ subject: 'Physics', start: 840, end: 900 }]);
  assert.equal(compare(view()).earliest.blocks.find((b) => b.id === 'P1').date, '2027-01-06');
  assert.deepEqual(studyHours(x, 'other', 1, () => saved).protectedHours, []);
  x.now = new Date(now + 60_000).toISOString();
  assert.deepEqual(view().protectedHours, []);
});
