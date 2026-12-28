// Independent 30-minute grid oracle. Only for the aligned, synthetic scenarios.
// Cartesian enumeration includes dropping any activity. No planner imports.
import assert from 'node:assert/strict';
const tick = (date, m) => Date.parse(date) / 60000 + m;
const time = (s) => Date.parse(s + 'Z') / 60000;
const intersects = (x, y) =>
  tick(x.date, x.start) < tick(y.date, y.end) && tick(y.date, y.start) < tick(x.date, x.end);
export function validate(input, blocks) {
  const ids = new Set();
  const all = [...input.fixed, ...blocks];
  for (const b of blocks) {
    const task = input.work.find((w) => w.id === b.id);
    assert.ok(task && !ids.has(b.id));
    ids.add(b.id);
    assert.equal(b.subject, task.subject);
    assert.equal(b.kind, task.kind);
    assert.ok(task.available && !(input.noPractice && b.kind === 'review'));
    assert.ok(Number.isInteger(b.start) && Number.isInteger(b.end));
    assert.equal(b.end - b.start, task.minutes);
    assert.ok(input.windows.some((w) => w.date === b.date && w.start <= b.start && w.end >= b.end));
    assert.ok(tick(b.date, b.end) <= time(task.deadline));
    assert.ok(b.date <= input.horizon && tick(b.date, b.start) >= time(input.now.slice(0, 16)));
    assert.ok(!all.some((x) => x !== b && intersects(x, b)));
    for (const pre of task.requires)
      assert.ok(blocks.some((p) => p.id === pre && tick(p.date, p.end) <= tick(b.date, b.start)));
    const day = all.filter((x) => x.date === b.date);
    assert.ok(new Set(day.map((x) => x.subject).filter(Boolean)).size <= input.caps.subjects);
    const limit = day.some((x) => x.kind === 'live') ? input.caps.classDay : input.caps.otherDay;
    assert.ok(day.filter((x) => x.kind === 'recording').length <= limit);
  }
}
export function exhaustive(input) {
  const options = input.work.map((w) => {
    const candidates = [null];
    if (w.kind === 'review' && input.noPractice) return candidates;
    for (const window of input.windows) {
      for (let a = window.start; a + w.minutes <= window.end; a += 30) {
        const b = { ...w, date: window.date, start: a, end: a + w.minutes };
        if (tick(b.date, b.end) <= time(w.deadline) && !input.fixed.some((x) => intersects(x, b)))
          candidates.push(b);
      }
    }
    return candidates;
  });
  let best = -1,
    optional = -1,
    feasible = 0;
  function visit(i, chosen) {
    if (i < options.length) {
      for (const b of options[i]) {
        if (!b) visit(i + 1, chosen);
        else if (!chosen.some((x) => intersects(x, b))) visit(i + 1, [...chosen, b]);
      }
      return;
    }
    for (const b of chosen)
      for (const id of b.requires)
        if (!chosen.find((p) => p.id === id && tick(p.date, p.end) <= tick(b.date, b.start))) return;
    for (const date of new Set(chosen.map((b) => b.date))) {
      const rows = chosen.concat(input.fixed).filter((b) => b.date === date);
      if (new Set(rows.flatMap((b) => (b.subject ? [b.subject] : []))).size > input.caps.subjects) return;
      if (
        rows.filter((b) => b.kind === 'recording').length >
        (rows.some((b) => b.kind === 'live') ? input.caps.classDay : input.caps.otherDay)
      )
        return;
    }
    feasible++;
    const mandatory = chosen.filter((x) => x.kind !== 'review').length;
    if (mandatory > best) {
      best = mandatory;
      optional = -1;
    }
    if (mandatory === best) optional = Math.max(optional, chosen.length - best);
  }
  visit(0, []);
  return { best, optional, feasible, full: best === input.work.filter((w) => w.kind !== 'review').length };
}
