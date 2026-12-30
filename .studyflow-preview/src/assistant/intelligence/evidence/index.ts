import type { NoteItem } from '../../../types/studyflow';
import type { Request } from '../contracts';
import { startTurn } from '../controller';
import { createLibrary, type PageKey } from '../library';
import { excerpt, pageLabel, printedRequest, uncertainty } from './passages';
import { passageScore, search } from '../search';

export type Material = Pick<NoteItem, 'id' | 'updatedAt' | 'content' | 'pdf' | 'title'>;
export type Mode = Request['mode'];
export type Choice = { id: string; revision: string };
export type Review = { documents: Choice[]; pins: string[]; mode: Mode };
export const emptyReview = (): Review => ({ documents: [], pins: [], mode: 'source' });
export const choice = (note: Material): Choice => ({ id: note.id, revision: note.updatedAt });

export function identity(key: PageKey) {
  return JSON.stringify([key.profile, key.id, key.revision, key.kind, key.pageIndex]);
}

// Only explicitly opened revisions are candidates. Topic changes reorder suggestions,
// never pins. A deleted or superseded revision cannot resolve by title.
export function selectEvidence(profile: string, materials: readonly Material[], review: Review, topic: string,
  check: () => void) {
  check();
  const selected = new Map<string, Material>();
  const missing: string[] = [];
  for (const { id, revision } of review.documents) {
    const matches = materials.filter(m => m.id === id);
    if (matches.length !== 1 || !revision?.trim() || matches[0].updatedAt !== revision) {
      missing.push('Source changed or unavailable. Reopen the current revision.');
    } else selected.set(id, matches[0]);
  }
  const keys: PageKey[] = [];
  for (const note of selected.values()) {
    function add(kind: PageKey['kind'], pageIndex: number) {
      const key: PageKey = { profile, id: note.id, revision: note.updatedAt, kind, pageIndex, origin: 'suggestion' };
      keys.push(review.pins.includes(identity(key)) ? { ...key, origin: 'pin' } : key);
    }
    if (note.content.trim() || !note.pdf) add('note', 0);
    note.pdf?.pages?.forEach((_, i) => add('pdf', i));
    if (note.pdf && !note.pdf.pages?.length) missing.push(note.title + ' · PDF text unavailable');
  }
  const printed = (key: PageKey) => key.kind === 'pdf'
    ? pageLabel(selected.get(key.id)?.pdf?.pages?.[key.pageIndex]) : null;
  const library = createLibrary(key => {
    check();
    const note = selected.get(key.id);
    if (note && key.revision === note.updatedAt && key.profile === profile)
      return { note, profile, printedLabel: printed(key), revision: note.updatedAt, extractionVersion: 'studyflow-text-v1' };
  });
  // A synchronous, disposable read of the caller's already filtered materials.
  // Bind this exact revision set. No provider, history, preferences or live data.
  const scope = {
    profile, workspaceRevision: JSON.stringify(review.documents), epoch: 0,
    turn: 'passage-review', expiresAt: Date.now() + 60_000,
    transport: 'local', retention: 'temporary',
  } as const;
  const gate = startTurn({
    scope: () => scope, signal: new AbortController().signal, now: Date.now,
    permittedSources: () => ({ notes: true, files: false, study: false, memory: false, history: false }),
    current: () => {
      check();
      return { prompt: topic.trim() || 'Review passages', mode: review.mode, language: 'en',
        selection: { documents: [], preferences: [], live: [] } };
    },
    page: () => undefined, reviewed: () => false,
  });
  const request = printedRequest(topic);
  const candidates = request ? keys.filter(key => key.origin === 'pin' || printed(key) === request.label) : keys;
  if (request && !candidates.some(key => printed(key) === request.label))
    missing.push('Printed page ' + request.label + ' is unavailable. Check the original and choose a PDF page manually.');
  const ranked = search(gate, library, candidates, request?.query ?? topic, {
    method: 'lexical', printedLabel: request?.label,
  });
  const label = (key: PageKey) => selected.get(key.id)!.title +
    (key.kind === 'pdf' ? ' · page ' + (key.pageIndex + 1) +
      (printed(key) ? ' · printed ' + printed(key) : ' · printed label unknown') +
      ' · PDF index ' + key.pageIndex : ' · note');
  for (const key of ranked.missing) missing.push(label(key) + ' · missing or unreliable text');
  const shown = new Set([...ranked.pins, ...ranked.suggestions].map(p => identity(p.key)));
  const others = keys.flatMap(key => {
    if (shown.has(identity(key))) return [];
    const page = library.read(key);
    return page?.status === 'ready' ? [page] : [];
  });
  check();
  return { ...ranked, others, label, gaps: missing };
}

type Page = ReturnType<typeof selectEvidence>['pins'][number];
type Claim = { text: string; pages: Page[] };

export function explain(pages: Page[], mode: Mode, topic: string) {
  const gaps: string[] = [];
  const claims: Claim[] = [];
  if (!pages.length) gaps.push('Choose at least one readable passage.');
  const request = printedRequest(topic);
  if (request) {
    pages = pages.filter(page => page.ref.printedLabel === request.label);
    if (pages.length !== 1) {
      gaps.push('Pin exactly one passage from printed page ' + request.label + '.');
      return { claims, gaps };
    }
  }
  const quotes = pages.flatMap(page => {
    const query = request?.query ?? topic;
    if (mode !== 'derivation' && passageScore(page.text, query) < 0) {
      gaps.push('Check the requested symbols and quantities against the selected passage.');
      return [];
    }
    const passage = excerpt(page, query);
    const hold = uncertainty(passage.text);
    if (hold) {
      gaps.push(hold);
      return [];
    }
    return [{ text: passage.text, pages: [passage] }];
  });
  if (gaps.length) return { claims: quotes, gaps };
  if (mode !== 'derivation') return { claims: quotes, gaps };
  if (!/\b(?:force|balaya)\b|බලය/iu.test(topic)) {
    gaps.push('No checked derivation for this topic. Inspect the selected passages.');
    return { claims: quotes, gaps };
  }
  // Deliberately narrow local template. No algebra from arbitrary source prose.
  function quantity(pattern: RegExp, name: string) {
    const hits = pages.flatMap(page => {
      const match = page.text.trim().match(pattern);
      return match ? [{ page, value: Number(match[1]) }] : [];
    });
    if (hits.length !== 1) gaps.push(hits.length ? 'Resolve conflicting ' + name : 'Missing ' + name);
    else return hits[0];
  }
  const mass = quantity(/^(?:cart )?mass (?:is |=[ ]?)([1-9]\d{0,5}) kg\.?$/i, 'mass in kg');
  const acceleration = quantity(/^(?:cart )?acceleration (?:is |=[ ]?)(\d{1,6}) m\/s(?:²|\^2)\.?$/i, 'acceleration in m/s²');
  const laws = pages.filter(p => /^(?:Net force equals|F\s*=)/i.test(p.text.trim()));
  const law = laws.length === 1 && /^(?:Net force equals mass times acceleration|F\s*=\s*m\s*[×*]?\s*a)\.?$/i.test(laws[0].text.trim())
    ? laws[0] : undefined;
  if (!law) gaps.push(laws.length ? 'Resolve the conflicting or unsupported force law.' : 'Missing force law (F = ma).');
  if (mass && acceleration && law) {
    if (new Set([mass.page, acceleration.page, law].map(p => JSON.stringify([p.key.profile, p.key.id, p.key.revision]))).size !== 1) {
      gaps.push('Choose premises from the same document.');
    } else {
      claims.push({ text: 'F = ' + mass.value + ' kg × ' + acceleration.value + ' m/s² = ' +
        mass.value * acceleration.value + ' N', pages: [mass.page, acceleration.page, law] });
    }
  }
  return { claims: claims.length ? claims : quotes, gaps };
}
