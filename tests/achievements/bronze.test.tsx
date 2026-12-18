import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { snapshotWriter } from '../../src/desktop/storage.ts';
import { projectHistory } from '../../src/utils/focusCredits.ts';
import { bronze, evaluateFocus, type Completion } from '../../src/achievements/deepFocus.ts';
import { correctCorruption, emptyLedger, grantKey, grantOnce, mergeReviewed, pipEvent,
  readGrant, settleBronze, type Ledger } from '../../src/achievements/ledger.ts';
import { resolveScope } from '../../src/achievements/useBronze.ts';
import { BronzeGallery } from '../../src/achievements/BronzeGallery.tsx';
import expected from './pip-event.json' with { type: 'json' };

const scope = { owner: 'fixture-A', workspace: 'fixture-W' };
const zone = 'Asia/Colombo';
const start = Date.parse('2026-12-01T09:00:00+05:30');
const now = Date.parse('2027-01-02T00:00:00Z');
const pc = (id: string, minute: number, seconds = 1500): Completion => ({
  id, subjectId: 'maths', source: 'pc', qualityRating: 4,
  startedAtMs: start + minute * 60000, endedAtMs: start + minute * 60000 + seconds * 1000,
  durationMinutes: seconds / 60,
});
const seven = Array.from({ length: 7 }, (_, i) => pc(String(i), i * 1440));
const past = {
  start: '2026-12-31T23:50:00+05:30', end: '2027-01-01T00:20:00+05:30',
  breaks: [{ start: '2027-01-01T00:00:00+05:30', end: '2027-01-01T00:05:00+05:30' }],
  subjectId: 'maths', zone, source: 'pc' as const,
};
const last = projectHistory({ id: 'midnight', versions: [past] }, 'Vectors')!;
const full = [last, ...seven];
const evaluate = (rows: Completion[]) => evaluateFocus(rows, zone, now);
const result = evaluate(full);
const empty = emptyLedger(scope);
const earned = settleBronze(empty, scope, result, false);

test('seven blocks and a 90-minute plan do not grant Bronze', () => {
  const near = evaluate([...seven, { id: 'plan', durationHours: 1.5 } as unknown as Completion]);
  assert.equal(near.blocks.length, 7);
  assert.equal(settleBronze(empty, scope, near, false), empty);
});

test('Colombo midnight break gives one block on the start day and a single entitlement', () => {
  assert.equal(result.blocks.length, 8);
  assert.deepEqual(result.blocks.at(-1)?.dailySeconds, { '2026-12-31': 600, '2027-01-01': 900 });
  assert.equal(result.blocks.at(-1)?.day, '2026-12-31');
  assert.equal(result.blocks.at(-1)?.seconds, 1500);
  assert.deepEqual(Object.values(earned.grants).map(g => g.reward_id), [bronze.reward]);
  assert.deepEqual(pipEvent(readGrant(earned, scope)!), expected);
  assert.deepEqual(evaluate([...full, structuredClone(last)].reverse()), result);
});

test('duration edges, first block, separation from previous run and daily cap', () => {
  assert.deepEqual([1499, 1500, 5400, 5401].map(seconds => evaluate([pc('a',0,seconds)]).blocks.length), [0,1,1,0]);
  const series = (period: number) => Array.from({length: 6}, (_, i) => pc(String(i), i * period));
  assert.equal(evaluate(series(25)).blocks.length, 1);
  assert.equal(evaluate(series(29)).blocks.length, 1);
  assert.equal(evaluate(series(30)).blocks.length, 3);
  assert.equal(evaluate([pc('a',0),pc('b',30),pc('c',60),pc('d',90),pc('e',1440)]).blocks.length, 4);
});

test('unresolved captures, conflicting IDs, overlapping groups and reviewed phone runs', () => {
  const phone = { ...pc('phone',0), source: 'phone' as const, qualityRating: 0 };
  assert.equal(evaluate([phone]).held, 1);
  assert.equal(evaluateFocus([phone],zone,now,{acceptedPhone:new Set(['phone'])}).blocks.length, 1);
  assert.equal(evaluateFocus(full,zone,now,{pending:new Set(['midnight'])}).blocks.length, 7);
  assert.equal(evaluate([pc('a',0),pc('a',60)]).held, 1);
  const competition = evaluate([pc('a',0,5400),pc('b',10),pc('c',40),pc('d',70),pc('e',100)]);
  assert.equal(competition.held, 4);
  assert.deepEqual(competition.blocks.map(b => b.id), ['e']);
});

test('reject malformed or weak evidence without guessing pause placement', () => {
  const rows = [
    {...pc('x',1), qualityRating:0}, {...pc('y',2), startedAtMs:undefined},
    {...pc('z',3), durationMinutes:90}, {...last, interval:{...past,breaks:[...past.breaks,...past.breaks]}},
    {...pc('future', 10000000)}, {...pc('bad',3), durationMinutes:NaN},
  ];
  assert.equal(evaluate(rows).unsupported, rows.length);
  const legacy = {...last, interval:undefined, source:'pc' as const, qualityRating:4};
  assert.equal(evaluate([legacy]).blocks[0].dailySeconds, null);
  assert.equal(evaluate([legacy]).blocks[0].seconds, 1500);
});

test('DST fall-back uses elapsed seconds instead of local labels', () => {
  const interval = {...past, zone:'America/New_York', start:'2026-11-01T01:45:00-04:00',
    end:'2026-11-01T01:15:00-05:00', breaks:[]};
  assert.equal(evaluate([{...last, interval}]).blocks[0].seconds, 1800);
});

test('different owners, demo, private site and revoked sessions never resolve to the same grant', () => {
  const host = {demo:false, desktop:true};
  assert.equal(resolveScope({...host,demo:true}, 'test'), undefined);
  assert.equal(resolveScope({...host,browserUserId:'private-site'}, 'test'), undefined);
  assert.deepEqual(resolveScope(host,'profile'), {owner:'local',workspace:'profile'});
  const controller = new AbortController();
  const session = {project:'p',uid:'one',workspace:'w',signal:controller.signal};
  assert.ok(resolveScope({...host,session},'test'));
  controller.abort();
  assert.equal(resolveScope({...host,session},'test'), undefined);
  for (const other of [{...scope,owner:'fixture-B'}, {...scope,workspace:'other'}]) {
    assert.equal(readGrant(earned, other), undefined);
    assert.throws(() => mergeReviewed(emptyLedger(other),other,earned));
  }
  assert.notEqual(grantKey({owner:'a:b',workspace:'c'}),grantKey({owner:'a',workspace:'b:c'}));
});

test('historical backfill stays quiet and edits do not confiscate a legitimate medal', () => {
  const historical = settleBronze(empty, scope, result, true);
  assert.equal(pipEvent(readGrant(historical,scope)!).historical,true);
  assert.equal(settleBronze(historical,scope,evaluate(seven),false), historical);
  assert.equal(mergeReviewed(earned,scope,historical),earned);
});

test('definition revision cannot mint twice but another definition can grant independently', () => {
  const evidence = {awardedAt:now,historical:false,reason:'test',blocks:8};
  assert.equal(grantOnce(earned,scope,{...bronze,revision:2},evidence),earned);
  const other = {...bronze,id:'test.other',reward:'fixture.only'};
  const two = grantOnce(earned,scope,other,evidence);
  assert.equal(Object.keys(two.grants).length,2);
  assert.equal(readGrant(two,scope,other)?.reward_id,'fixture.only');
});

test('correction survives stale sync, restore replay and recalculation in both orders', () => {
  const revoked = correctCorruption(earned,scope,bronze);
  for (const ledger of [mergeReviewed(revoked,scope,earned),mergeReviewed(earned,scope,revoked)]) {
    assert.equal(readGrant(ledger,scope),undefined);
    assert.equal(settleBronze(ledger,scope,result,true),ledger);
  }
});

test('existing writer with disposable SQLite recovers a lost ACK and restart without duplicating inventory', async () => {
  const directory = mkdtempSync(join(tmpdir(),'studyflow-bronze-'));
  const path = join(directory,'workspace.sqlite');
  let db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE workspace(revision INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    type Snapshot = { achievements: Ledger; other: string };
    const load = async () => {
      const row = db.prepare('SELECT * FROM workspace ORDER BY revision DESC LIMIT 1').get();
      return row ? {revision:Number(row.revision),data:JSON.parse(String(row.data)) as Snapshot} : null;
    };
    const save = async (_doc: string, rev: number, data: Snapshot) => {
      db.prepare('INSERT INTO workspace VALUES (?,?)').run(rev+1, JSON.stringify(data));
      throw new Error('lost acknowledgement');
    };
    const writer = snapshotWriter<Snapshot>('workspace',0,{load,save});
    await assert.rejects(writer.save({achievements:earned,other:'unchanged'}),/lost acknowledgement/);
    db.close();
    db = new DatabaseSync(path);
    const restored = (await load())!;
    const next = settleBronze(restored.data.achievements,scope,evaluate([...full,...full]),true);
    assert.equal(next,restored.data.achievements);
    assert.equal(restored.data.other,'unchanged');
    assert.equal(Object.keys(next.grants).length,1);
    assert.equal(readGrant(next,scope)?.reward_id,bronze.reward);
  } finally {
    db.close();
    rmSync(directory,{recursive:true,force:true});
  }
});

test('gallery distinguishes a durable award, failed save, and seven-block near miss', () => {
  const render = (progress: typeof result, failed=false) => renderToStaticMarkup(
    <BronzeGallery detail={{progress,failed,pending:failed,grant:failed?undefined:readGrant(earned,scope)}}/>);
  assert.match(render(result),/Bronze earned/);
  assert.doesNotMatch(render(result,true),/Bronze earned/);
  assert.match(render(result,true),/Save failed/);
  assert.match(renderToStaticMarkup(<BronzeGallery detail={{progress:evaluate(seven),pending:false,failed:false}}/>),/7 \/ 8 blocks/);
  assert.equal(renderToStaticMarkup(<BronzeGallery />),'');
});

test('manifest counts masters once and resolves the current reward without an art download', async () => {
  const { default: manifest } = await import('../../docs/achievements/manifest.json', { with: { type: 'json' } });
  const ids = Object.entries(manifest.planned_raster_masters).flatMap(([family, variants]) =>
    variants.map(v => family + '.' + v));
  assert.equal(ids.length, 36);
  assert.equal(new Set(ids).size, 36);
  assert.ok(ids.includes(bronze.reward));
  assert.ok(manifest.active[bronze.reward]);
  assert.equal(manifest.shipped_art_files.length, 102);
  assert.ok(manifest.shipped_art_bytes <= manifest.budget_bytes);
});
