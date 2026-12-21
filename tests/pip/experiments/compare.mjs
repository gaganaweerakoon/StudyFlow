import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLibrary, gate, open } from '../../../.studyflow-preview/src/assistant/intelligence/search/compare.mjs';
import { search } from '../../../.studyflow-preview/src/assistant/intelligence/search/index.ts';
import { corpus, queries } from './fixtures.mjs';

const keys = corpus.map(p => ({
  profile: 'synthetic', id: p.document, revision: p.revision, origin: 'suggestion',
  pageIndex: p.pdfIndex ?? 0, kind: p.pdfIndex === null ? 'note' : 'pdf', crop: p.crop ?? undefined,
}));
const source = key => corpus[keys.findIndex(k => k.id === key.id && k.revision === key.revision
  && k.pageIndex === key.pageIndex && JSON.stringify(k.crop) === JSON.stringify(key.crop))];
const library = createLibrary(key => {
  const p = source(key);
  const pages = [];
  pages[key.pageIndex] = { text: p.text };
  return { profile: key.profile, revision: key.revision, extractionVersion: 'fixture-v1',
    note: { id: key.id, content: p.text, pdf: { pages } },
    printedLabel: p.printed, region: p.crop ? { text: p.text } : undefined };
});

export function lexical(query) {
  const result = search(gate(), library, keys, query, { method: 'aliases', open });
  if (result.fallback) throw Error('SQLite FTS5 required for comparison');
  return result.suggestions.map(p => source(p.key).id);
}

export function fuse(...lists) {
  const scores = new Map();
  for (const list of lists) {
    [...new Set(list)].slice(0, 3).forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + i)));
  }
  return [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || (a < b ? -1 : 1)).slice(0, 3);
}

// Optimistic simulated review. Ground truth is used only after ranking.
export function confirm(ids, required) {
  return ids.slice(0, 3).filter(id => required.includes(id));
}

export function score(rows) {
  const positives = rows.filter(r => r.required.length);
  const unsupported = rows.filter(r => !r.required.length);
  const hit = (r, k) => r.required.every(id => r.ids.slice(0, k).includes(id));
  return {
    n: positives.length, top1: positives.filter(r => hit(r, 1)).length,
    top3: positives.filter(r => hit(r, 3)).length,
    misses: positives.filter(r => !hit(r, 3)).map(r => r.id),
    empty: positives.filter(r => !r.ids.length).length,
    unsupported: unsupported.length, falseHits: unsupported.filter(r => r.ids.length).length,
  };
}

export function installed(folder) {
  return !!folder && ['tokenizer.json', 'model_quantized.onnx'].every(file => existsSync(join(folder, file)));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const start = performance.now();
  const times = [];
  const baseline = queries.map(q => {
    const before = performance.now();
    const ids = lexical(q.query);
    times.push(performance.now() - before);
    return ids;
  });
  const first = times.shift();
  times.sort((a, b) => a - b);
  console.log('lexical first / median / p95 ms', first, times[11], times[21]);
  console.log('lexical batch ms', performance.now() - start, 'peak KiB', process.resourceUsage().maxRSS);
  const methods = { lexical: baseline };
  if (installed(process.argv[2])) {
    const run = spawnSync('python', [fileURLToPath(new URL('./measure.py', import.meta.url)), process.argv[2]], {
      encoding: 'utf8', input: JSON.stringify({ passages: corpus.map(p => p.text), queries: queries.map(q => q.query) }),
    });
    if (run.status !== 0) throw Error(run.stderr || 'Local evaluator failed');
    const { ranks, ...stats } = JSON.parse(run.stdout);
    console.log(stats);
    methods.dense = ranks.map(row => row.map(i => corpus[i].id));
    methods.fusion = baseline.map((ids, i) => fuse(ids, methods.dense[i]));
  }
  for (const [name, lists] of Object.entries(methods)) {
    for (const split of ['held', 'probe']) {
      for (const language of ['en', 'si', 'singlish']) {
        const rows = queries.map((q, i) => ({ ...q, ids: lists[i] }))
          .filter(q => q.split === split && q.language === language);
        const reviewed = rows.map(r => ({ ...r, ids: confirm(r.ids, r.required) }));
        console.log(name, split, language, JSON.stringify({ ...score(rows), confirmed: score(reviewed).top1 }));
      }
    }
  }
}
