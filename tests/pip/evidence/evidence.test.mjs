import test from 'node:test'
import assert from 'node:assert/strict'
import { development, heldOut, languages, pages } from './fixtures.mjs'
import { cite, evaluate, lexical, report } from './run.mjs'

test('labels resolve uniquely and families stay together', () => {
  const items = [...development, ...heldOut]
  assert.equal(new Set(items.map(i => i.id)).size, items.length)
  assert.equal(new Set(pages.map(p => p.id)).size, pages.length)
  for (const item of items) {
    assert.equal(item.answer === null, !item.required.length)
    for (const id of item.required) assert.ok(pages.find(p => p.id === id)?.text)
    assert.equal(new Set(items.filter(i => i.family === item.family).map(i => i.split)).size, 1)
  }
})

test('authority and physical numbering survive the blank and rotation', () => {
  assert.equal(pages[1].text, '')
  const item = development[0]
  for (let offset = 0; offset < pages.length; offset++) {
    const [hit] = evaluate(item, offset).results
    assert.deepEqual([hit.id, hit.pdfIndex, hit.printed], ['current', 3, '3'])
  }
})

test('all three premises required and missing law withheld before ranking', () => {
  const force = development.find(i => i.id === 'force-en')
  const rank = (_, sources) => sources.filter(s => force.required.includes(s.id)).map(cite)
  const result = evaluate(force, 0, rank)
  assert.equal(result.recall1, 1/3)
  assert.equal(result.recall3, 1)
  assert.ok(result.complete)
  assert.equal(evaluate(force, 0, () => result.results.slice(1)).complete, false)
  const gap = development.find(i => i.id === 'gap-en')
  assert.deepEqual(evaluate(gap, 0, rank).results.map(r => r.id), ['mass', 'acc'])
})

test('correct IDs cannot hide incorrect crops, revisions or UTF-8 endpoints', () => {
  for (const [item, field] of [[heldOut[0], 'crop'], [development[0], 'revision'],
    [development.find(i => i.id === 'summary-si'), 'end']]) {
    const page = pages.find(p => p.id === item.required[0])
    const bad = { ...cite(page), [field]: field === 'end' ? page.text.length : null }
    const row = evaluate(item, 0, () => [bad])
    assert.equal(row.recall1, 1)
    assert.equal(row.complete, false)
  }
})

test('stable ties expose rotation and symbols retain case', () => {
  assert.equal(lexical('Co', pages)[0].id, 'co')
  assert.equal(lexical('CO', pages)[0].id, 'CO')
  assert.equal(new Set(pages.map((_, i) => evaluate({ ...heldOut[0], query: 'velocity' }, i).results[0].id)).size, 2)
})

test('repeatable language metrics separate positive misses from negative hits', () => {
  for (const split of [development, heldOut]) {
    const metrics = report(split)
    assert.deepEqual(metrics, report(split))
    assert.deepEqual(metrics.map(m => m.language), languages)
    for (const m of metrics) {
      assert.equal(m.rotations.length, pages.length)
      for (const r of m.rotations) {
        assert.ok(0 <= r.recall1 && r.recall1 <= r.recall3 && r.recall3 <= 1)
        assert.equal(r.abstained.length + r.falseHits.length, m.unsupported)
      }
    }
  }
  const row = report(development)[0].rotations[0]
  assert.ok(row.falseHits.includes('unknown-en'))
  assert.ok(row.noMatch.includes('summary-en'))
})
