import { plotSegments, zoomAt } from './plot';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  replyMaterial,
  related,
  offlineLesson,
  rank,
  requestFor,
  readSteps,
  partialSteps,
  defaults,
  chooseModel,
  questions,
  grade,
} from './lesson';
import { derivative, fmt, roots, value, run, analyze } from './math';
import { table } from './download';
import { plan, free, weaknesses } from './planning';
import type { PracticeQuiz } from '../../types/studyflow';
const sources = [{ label: 'Page 1', text: 'Ion: A charged particle\nCO: Carbon monoxide\nCo: Cobalt' }];
test('offline packs keep exact case and actionable attempt records', () => {
  const l = offlineLesson('Chemistry', sources);
  const qs = questions(l.steps);
  const result = grade(qs, { [qs[0].id]: 'Ion', [qs[1].id]: 'Co', [qs[2].id]: 'Co' });
  assert.equal(result.score, 67);
  assert.deepEqual(weaknesses([{ attempts: [result] } as PracticeQuiz]), [
    { topic: 'CO', miss: 1, total: 1 },
  ]);
  assert.throws(() => offlineLesson('', [{ label: 'x', text: 'Just one sentence.' }]));
});
test('only verbatim source matches survive even on a partial response', () => {
  const steps = [
    { term: 'CO', definition: 'gas', quote: 'Carbon monoxide', example: 'a } and " a quote' },
    { term: 'Co', definition: 'metal', quote: 'A fabricated quote' },
  ];
  const parsed = readSteps({ steps }, sources);
  assert.equal(parsed[0].source, 'Page 1');
  assert.equal(parsed[1].quote, '');
  assert.deepEqual(
    partialSteps(JSON.stringify({ steps }).slice(0, -2) + ',{"term":"broken', sources),
    parsed,
  );
});
test('rank relevant pages, redact personal data and credentials from preview', () => {
  const pages = rank([...sources, { label: 'Page 2', text: 'study '.repeat(900) + 'quantum' }], 'quantum');
  assert.equal(pages[0].i, 1);
  assert.match(pages[0].text, /quantum/);
  const r = requestFor(
    'topic',
    { ...defaults, goal: 'demo@example.com' },
    [{ label: 'S', text: 'api_key = private' }],
    [],
  );
  assert.doesNotMatch(r.context, /example|private/);
});
test('automatic selection respects measured caps, manual choices do not silently switch', () => {
  const first = chooseModel(defaults, [], undefined)!;
  const limits = { [first.id]: { rpm: 0 } };
  assert.notEqual(chooseModel(defaults, [], limits)?.id, first.id);
  assert.equal(chooseModel({ ...defaults, model: first.id }, [], limits), undefined);
});
test('strict numeric interpreter rejects unknowns, properties and executable JS', () => {
  assert.equal(run('a=3\n-a^2\n2^-2'), 'a = 3\n-9\n0.25');
  for (const s of ['unknown+3', 'x.y', 'fetch(1)', 'constructor', '1/0', '"abc"', 'sin('])
    assert.throws(() => run(s));
});
test('numerical solver finds crossings and tangent roots but rejects poles', () => {
  assert.deepEqual(roots((x) => x * x - 4, -5, 5).map(fmt), ['-2', '2']);
  assert.equal(fmt(roots((x) => (x - 0.234) ** 2, -5, 5)[0]), '0.234');
  assert.deepEqual(
    roots((x) => 1 / (x - 0.23), -5, 5),
    [],
  );
  assert.equal(value('sin(rad(90))'), 1);
});
test('analysis checks shape and computes population statistics and fit', () => {
  const d = analyze('1,2\n2,4\n3,6');
  assert.equal(d.average, 4);
  assert.equal(d.sd, Math.sqrt(8 / 3));
  assert.equal(d.r2, 1);
  assert.equal(d.slope, 2);
  assert.throws(() => analyze('1,2\n3'));
  assert.throws(() => analyze('1,\n2,5'));
});
test('escaped spreadsheet fields cannot start formulas', () => {
  assert.equal(table([['a"b', '=1+2']], ','), '"a""b","\'=1+2"');
  assert.equal(table([['term', 'line\nbreak']], '\t'), 'term\tline break');
});
test('five-day plan handles overnight occupancy and checks the approved time again', () => {
  const now = new Date('2026-03-10T07:00:00');
  const rows = plan(
    's',
    ['Ion'],
    8,
    30,
    (date) => (date === '2026-03-09' ? [{ date, startHour: 23, durationHours: 10 }] : []),
    now,
  );
  assert.equal(rows.length, 5);
  assert.equal(rows[0].startHour, 9);
  assert.equal(
    free(rows[0], (date) => [{ date, startHour: 9, durationHours: 1 }], now),
    false,
  );
  assert.equal(
    plan('s', ['Ion'], 8, 30, (date) => [{ date, startHour: 0, durationHours: 24 }], now).length,
    0,
  );
});

test('offline prose creates grounded gap questions without made-up definitions', () => {
  const text = 'Mitochondria supply cellular energy. Ribosomes assemble proteins.';
  const result = offlineLesson('Cell biology', [{ label: 'Pip', text }]);
  assert.equal(result.steps.length, 2);
  for (const s of result.steps) {
    assert.ok(text.includes(s.definition));
    assert.equal(s.question.replace('Fill the gap — ', '').replace('____', s.term), s.definition);
  }
});
test('older relevant turns remain in chronological order without local or unfinished material', () => {
  const selected = related(
    [
      { role: 'user', text: 'old chemistry' },
      { role: 'assistant', text: 'private chemistry', localCommand: true, state: 'complete' },
      { role: 'assistant', text: 'unfinished chemistry', state: 'streaming' },
      ...Array.from({ length: 30 }, (_, i) => ({ role: 'user' as const, text: String(i) })),
    ],
    'chemistry',
  );
  assert.deepEqual(
    selected.map((s) => s.text),
    ['old chemistry', '27', '28', '29'],
  );
});
test('local tangent rejects a corner while following a smooth curve', () => {
  assert.equal(fmt(derivative((x) => x * x, 3, 20)), '6');
  assert.ok(Number.isNaN(derivative(Math.abs, 0, 20)));
});

test('inline graphs leave gaps at sampled and unsampled poles without breaking steep lines', () => {
  const bounds = { xMin: -1, xMax: 1, yMin: -5, yMax: 5 };
  for (const expr of ['1/x', '1/(x-0.005)']) {
    assert.equal(plotSegments(expr, bounds, {}).filter((p) => p.start).length, 2);
  }
  assert.equal(plotSegments('1200*(x-0.005)', bounds, {}).filter((p) => p.start).length, 1);
  assert.deepEqual(zoomAt(bounds, 0.25, 0.5), { xMin: -0.75, xMax: 0.25, yMin: -2.5, yMax: 2.5 });
});

test('study replies ignore widget JSON and code when extracting terms', () => {
  const text =
    'Parabolas represent quadratic functions. Symmetry divides the curve into two halves.\ny = x^2 - 2\n```pip-interactive\n{"title":"Compare curves"}\n```';
  assert.doesNotMatch(replyMaterial(text), /Compare curves/);
  assert.match(offlineLesson('Curves', [{ label: 'reply', text }]).steps[0].question, /Fill the gap/);
});

test('evidence labels match only selected sources and never treat redaction as evidence', () => {
  const row = { term: 'Ion', definition: 'A charged particle', quote: 'A charged particle' };
  const refs = [
    ...sources,
    { label: 'Second text', text: 'A charged particle.' },
    { label: 'Unrelated', text: 'Another subject' },
  ];
  assert.equal(readSteps({ steps: [row] }, refs)[0].source, 'Page 1 · Second text');
  assert.equal(
    readSteps({ steps: [{ ...row, quote: '[removed] material' }] }, [
      { label: 'Passage', text: '[removed] material' },
    ])[0].source,
    undefined,
  );
});
