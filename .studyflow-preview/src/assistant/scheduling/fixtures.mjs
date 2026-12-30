import { readFileSync } from 'node:fs';
export const fixture = JSON.parse(readFileSync(new URL('./Planner-example.json', import.meta.url)));
const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export function calendar(test = fixture.tests[0]) {
  const { now, zone, availability, fixedClasses, rules, work } = fixture;
  const windows = Object.entries(availability).flatMap(([date, rows]) =>
    rows.map(([a, b]) => ({ date, start: min(a), end: min(b) })),
  );
  const fixed = fixedClasses.map(([subject, date, a, b], i) => ({
    id: 'class' + i,
    kind: 'live',
    subject,
    date,
    start: min(a),
    end: min(b),
  }));
  const busy = test.busy.map(([date, a, b], i) => ({ id: 'phone' + i, date, start: min(a), end: min(b) }));
  return {
    zone,
    now,
    horizon: '2027-01-06',
    revision: test.id,
    windows,
    fixed: [...fixed, ...busy],
    caps: {
      subjects: rules.maxSubjectsIncludingFixed,
      classDay: rules.maxRecordingsClassDay,
      otherDay: rules.maxRecordingsOtherDay,
    },
    noPractice: !!test.suppressOptionalReview,
    work: work.map(([id, subject, kind, minutes, requires, d, t]) => ({
      id,
      subject,
      kind: kind === 'recording' ? kind : 'review',
      minutes,
      requires,
      deadline: d + 'T' + t,
      available: true,
    })),
  };
}
export function seeded(seed) {
  let state = seed;
  function pick(n) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  }
  const days = ['2027-01-04', '2027-01-05', '2027-01-06'].slice(0, 2 + pick(2));
  const windows = days.map((date) => ({ date, start: 540, end: 630 + 30 * pick(3) }));
  const fixed = days.map((date, i) => ({ id: 'night' + i, date, start: 1380, end: 1740, kind: 'sleep' }));
  const d = pick(days.length),
    start = 540 + 30 * pick(3);
  fixed.push({ id: 'lock', date: days[d], start, end: start + 30, kind: 'live', subject: 'S' + pick(3) });
  const work = Array.from({ length: 2 + pick(3) }, (_, i) => {
    const hour = pick(4);
    return {
      id: 'W' + i,
      subject: 'S' + pick(3),
      kind: 'recording',
      minutes: 30 * (1 + pick(3)),
      available: true,
      requires: i === 1 ? ['W0'] : [],
      deadline: days[pick(days.length)] + 'T' + ['09:30', '10:00', '10:30', '11:00'][hour],
    };
  });
  return { ...calendar(), revision: String(seed), windows, fixed, work, horizon: days.at(-1) };
}
