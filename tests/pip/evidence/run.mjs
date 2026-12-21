import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { development, heldOut, languages, pages, version } from './fixtures.mjs'

export function cite({ id, document, revision, pdfIndex, printed, crop, text }) {
  return { id, document, revision, pdfIndex, printed, crop, start: 0, end: Buffer.byteLength(text) }
}

const tokens = text => new Set(text.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu))

export function lexical(query, sources) {
  const terms = tokens(query)
  return sources.map(source => {
    const words = tokens(source.text)
    const score = [...terms].filter(t => words.has(t)).length
    return { source, score }
  }).filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3).map(row => cite(row.source))
}

export function evaluate(item, offset, rank = lexical) {
  const rotated = pages.slice(offset).concat(pages.slice(0, offset))
  const selected = rotated.filter(p => !item.exclude.includes(p.id))
  const results = rank(item.query, structuredClone(selected)).slice(0, 3)
  const gold = item.required.map(id => cite(selected.find(p => p.id === id)))
  const hits = k => gold.filter(g => results.slice(0, k).some(r => r.id === g.id)).length
  return {
    id: item.id, offset, results, relevant: gold.length,
    recall1: gold.length ? hits(1) / gold.length : null,
    recall3: gold.length ? hits(3) / gold.length : null,
    complete: gold.length > 0 && gold.every(g => results.some(r => isDeepStrictEqual(g, r))),
  }
}

export function report(items, rank = lexical) {
  return languages.map(language => {
    const cases = items.filter(item => item.language === language)
    const rotations = pages.map((_, offset) => {
      const rows = cases.map(item => evaluate(item, offset, rank))
      const positive = rows.filter(r => r.relevant)
      const unsupported = rows.filter(r => !r.relevant)
      const mean = key => positive.reduce((sum, r) => sum + r[key], 0) / positive.length
      return {
        offset, recall1: mean('recall1'), recall3: mean('recall3'),
        complete: positive.filter(r => r.complete).length,
        noMatch: positive.filter(r => !r.results.length).map(r => r.id),
        abstained: unsupported.filter(r => !r.results.length).map(r => r.id),
        falseHits: unsupported.filter(r => r.results.length).map(r => r.id),
        rows,
      }
    })
    return { language, positives: cases.filter(c => c.required.length).length,
      unsupported: cases.filter(c => !c.required.length).length, rotations }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const split = process.argv[2] ?? 'dev'
  if (!['dev', 'held'].includes(split)) throw new Error('Expected dev or held')
  console.log(JSON.stringify({ version, split, metrics: report(split === 'dev' ? development : heldOut) }))
}
