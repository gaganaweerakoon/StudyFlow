import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { search } from './index.ts';
import { startTurn } from '../controller/index.ts';
import { development, heldOut } from '../../../../../tests/pip/evidence/fixtures.mjs';
import { report } from '../../../../../tests/pip/evidence/run.mjs';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../library/index.ts', import.meta.url))],
  bundle: true, write: false, format: 'esm', platform: 'node',
});
export const { createLibrary } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
export const open = () => new DatabaseSync(':memory:');
export function gate(notes = true) {
  return startTurn({
    scope: () => ({ profile: 'synthetic', turn: 't', workspaceRevision: 'r', epoch: 1,
      expiresAt: 2, transport: 'local', retention: 'temporary' }),
    now: () => 1, signal: new AbortController().signal, permittedSources: () => ({ notes }),
    current: () => ({ prompt: 'Search', language: 'en', mode: 'source',
      selection: { documents: [], preferences: [], live: [] } }),
    page: () => undefined, reviewed: () => false,
  });
}

function rank(method, query, sources) {
  const keys = sources.map(p => ({ profile: 'synthetic', id: p.document, revision: p.revision,
    kind: p.pdfIndex === null ? 'note' : 'pdf', pageIndex: p.pdfIndex ?? 0,
    origin: 'suggestion', crop: p.crop ?? undefined }));
  const find = k => sources.find(p => p.document === k.id && p.revision === k.revision &&
    (p.pdfIndex ?? 0) === k.pageIndex && JSON.stringify(p.crop) === JSON.stringify(k.crop ?? null));
  const library = createLibrary(key => {
    const p = find(key);
    if (!p) return;
    const pages = [];
    pages[key.pageIndex] = { text: p.text };
    return { profile: key.profile, revision: key.revision, extractionVersion: 'v1',
      printedLabel: p.printed, region: p.crop ? { text: p.text } : undefined,
      note: { id: key.id, content: p.text, pdf: { pages } } };
  });
  const result = search(gate(), library, keys, query, { method, open });
  if (result.fallback) throw Error('Cannot measure BM25 without FTS5');
  return result.suggestions.map(({ key, ref }) => ({
    id: find(key).id, document: ref.id, revision: ref.revision,
    pdfIndex: key.kind === 'note' ? null : ref.pageIndex, printed: ref.printedLabel,
    crop: key.crop ?? null, start: ref.start, end: ref.end,
  }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const split of [development, heldOut]) {
    for (const method of ['exact', 'bm25', 'aliases']) {
      for (const { language, rotations } of report(split, rank.bind(null, method))) {
        const summary = rotations.map(r => [r.recall1.toFixed(3), r.recall3.toFixed(3),
          r.complete, r.noMatch.length, r.falseHits.length]);
        console.log(split[0].split, method, language, ...new Set(summary.map(JSON.stringify)));
      }
    }
  }
}
