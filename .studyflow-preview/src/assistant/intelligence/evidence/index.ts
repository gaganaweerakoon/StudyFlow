import type { NoteItem } from '../../../types/studyflow';
import type { Request } from '../contracts';
import { startTurn } from '../controller';
import { createLibrary, type PageKey } from '../library';
import { search } from '../search';

export type Material = Pick<NoteItem, 'id' | 'updatedAt' | 'content' | 'pdf' | 'title'>;
export type Mode = Request['mode'];
export type Choice = { id: string; revision: string; matches(current: Material): boolean };
export type Review = { documents: Choice[]; pins: string[]; mode: Mode };
export const emptyReview = (): Review => ({ documents: [], pins: [], mode: 'source' });
// updatedAt can be a display string such as “Just now”. Bind the actual
// extraction too. The local predicate never enters serialization or history.
export function choice(note: Material): Choice {
  const { id, content, title, updatedAt:revision } = note;
  const pages = note.pdf?.pages?.map(({text,unreliableText,fontFamily}) => ({text,unreliableText,fontFamily}));
  return { id, revision, matches(current) {
    return current.id === id && current.updatedAt === revision && current.title === title &&
      current.content === content && pages?.length === current.pdf?.pages?.length &&
      (!pages || pages.every((page,i) => {
        const live = current.pdf?.pages?.[i];
        return live && live.text === page.text && live.unreliableText === page.unreliableText &&
          live.fontFamily === page.fontFamily;
      }));
  }};
}
const vocabularies = new WeakMap<Review, Map<string,string[]>>();

export function asksForEvidence(text:string, opened:boolean) {
  if (text.length > 600 || /^\s*(?:remember|forget|delete|move|schedule|create|save|make|generate|add)\b/i.test(text)) return false;
  return /\b(?:my|this|the|our|that|selected|these|those|both) (?:[\p{L}\p{M}-]+ ){0,2}(?:textbooks?|books?|notes?|pdfs?|passages?|sources?|documents?|marking schemes?|past papers?)\b|පෙළපොත|සටහන්වල/iu.test(text) ||
    opened && /\b(?:quote|cite|passage|chapter|section|on page|according to|in it|what about|explain (?:this|that|it)|summari[sz]e|compare them)\b/i.test(text);
}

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
  for (const { id, revision, matches: same } of review.documents) {
    const matches = materials.filter(m => m.id === id);
    if (matches.length !== 1 || !revision?.trim() || !same?.(matches[0])) {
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
  const library = createLibrary(key => {
    check();
    const note = selected.get(key.id);
    if (note && key.revision === note.updatedAt && key.profile === profile)
      return { note, profile, revision: note.updatedAt, extractionVersion: 'studyflow-text-v1' };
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
  const vocabulary = vocabularies.get(review) ?? new Map<string,string[]>();
  vocabularies.set(review, vocabulary);
  const { candidates, ...ranked } = search(gate, library, keys, topic, { method:'exact', vocabulary });
  const label = (key: PageKey) => selected.get(key.id)!.title +
    (key.kind === 'pdf' ? ' · page ' + (key.pageIndex + 1) : ' · note');
  for (const key of ranked.missing) missing.push(label(key) + ' · missing or unreliable text');
  const shown = new Set([...ranked.pins, ...ranked.suggestions].map(p => identity(p.key)));
  const others = candidates.filter(page => !shown.has(identity(page.key)));
  check();
  return { ...ranked, others, label, gaps: missing };
}

type Page = ReturnType<typeof selectEvidence>['pins'][number];
type Claim = { text: string; pages: Page[] };

export function explain(pages: Page[], mode: Mode, topic: string) {
  const gaps: string[] = [];
  const claims: Claim[] = [];
  if (!pages.length) gaps.push('Choose at least one readable passage.');
  const quotes = pages.map(page => ({ text: page.text, pages: [page] }));
  if (mode !== 'derivation') return { claims: quotes, gaps };
  if (!/\bforce\b|බලය/iu.test(topic)) {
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
  const law = pages.find(p => /^(?:Net force equals mass times acceleration|F\s*=\s*m\s*[×*]?\s*a)\.?$/i.test(p.text.trim()));
  if (!law) gaps.push('Missing force law (F = ma).');
  if (mass && acceleration && law) {
    if (new Set([mass.page, acceleration.page, law].map(p => p.key.id)).size !== 1) {
      gaps.push('Choose premises from the same document.');
    } else {
      claims.push({ text: 'F = ' + mass.value + ' kg × ' + acceleration.value + ' m/s² = ' +
        mass.value * acceleration.value + ' N', pages: [mass.page, acceleration.page, law] });
    }
  }
  return { claims: claims.length ? claims : quotes, gaps };
}
