import type { startTurn } from '../controller';
import type { createLibrary, PageKey } from '../library';

type Library = ReturnType<typeof createLibrary>;
type Page = Extract<ReturnType<Library['read']>, { status: 'ready' }>;
type Gate = Pick<ReturnType<typeof startTurn>, 'check' | 'allowed' | 'scope'>;

export interface MemoryDatabase {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...values: (number | string)[]): unknown;
    all(...values: string[]): Record<string, unknown>[];
  };
  close(): void;
}

export interface Options {
  method: 'exact' | 'bm25' | 'aliases';
  // Discard with the review. Only read after the live gate and library checks.
  vocabulary?: Map<string, string[]>;
  // A new private, in-memory SQLite connection per invocation. Never a workspace DB.
  open?: () => MemoryDatabase;
}

// Reviewed development vocabulary only. No automatic translation of identifiers.
const synonyms = new Map([
  ['මණ්ඩලයේ', 'board'], ['වත්මන්', 'current'], ['dan', 'current'],
  ['භෞතික', 'physics'], ['සමත්', 'pass'], ['ලකුණ', 'mark'],
  ['කරත්තයේ', 'cart'], ['ස්කන්ධය', 'mass'], ['ත්වරණය', 'acceleration'],
  ['සම්ප්‍රයුක්ත', 'net'], ['බලය', 'force'], ['plant', 'ශාක'], ['growth', 'වර්ධනයට'],
]);

function tokens(text: string, aliases: boolean) {
  const words = text.normalize('NFC').match(/[+−-]?\d+(?:\.\d+)?(?:[eE][+−-]?\d+|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+|\^[+−-]?\d+)?|[\p{L}\p{M}\p{N}\u200c\u200d]+/gu) ?? [];
  return words.map(word => {
    const key = /^[A-Z][a-z]{2,}$/.test(word) ? word.toLowerCase() : word;
    return aliases ? synonyms.get(key) ?? key : key;
  });
}

// SQLite unicode61 folds case and strips some marks. Encode each whole token
// as one ASCII word before indexing to preserve our exact equality relation.
function encode(token: string) {
  return 't' + Array.from(new TextEncoder().encode(token), b => b.toString(16).padStart(2, '0')).join('');
}

function bm25(open: () => MemoryDatabase, rows: string[][], terms: string[]) {
  const db = open();
  try {
    db.exec('CREATE VIRTUAL TABLE passages USING fts5(words)');
    const insert = db.prepare('INSERT INTO passages(rowid, words) VALUES (?, ?)');
    rows.forEach((words, i) => insert.run(i + 1, words.map(encode).join(' ')));
    const scores = rows.map((): number => 0);
    const query = db.prepare('SELECT rowid, bm25(passages) AS score FROM passages WHERE passages MATCH ?');
    for (const row of query.all(terms.map(encode).join(' OR '))) {
      scores[Number(row.rowid) - 1] = -Number(row.score);
    }
    return scores;
  } finally {
    db.close();
  }
}

const negatives = new Set(['not', 'no', 'never', 'without', 'නැත', 'නොවේ', 'නෑ', 'ne', 'na']);
const units = new Set(['kg', 'g', 'mg', 'm', 'cm', 's', 's²', 'mol', 'L', 'mmol']);
const protectedTerm = (word: string) => negatives.has(word) || units.has(word) || /\d|^[A-Z]{1,2}$|^[A-Z][a-z]$/.test(word);

function identity(page: Page) {
  const { id, revision, pageIndex, extraction } = page.ref;
  return JSON.stringify([id, revision, pageIndex, extraction]);
}

// Pass only host-reviewed candidate keys. Library.read must recheck each permission.
export function search(gate: Gate, library: Pick<Library, 'read'>, keys: readonly PageKey[],
  query: string, options: Options = { method: 'exact' }) {
  gate.check();
  const pages = new Map<string, Page>();
  const missing: PageKey[] = [];
  if (gate.allowed.notes) {
    for (const key of keys) {
      if (key.profile !== gate.scope.profile) continue;
      gate.check();
      const page = library.read(key);
      if (!page) continue;
      if (page.status !== 'ready') {
        missing.push(key);
        continue;
      }
      const id = identity(page);
      if (page.ref.origin === 'pin' || !pages.has(id)) pages.set(id, page);
    }
  }
  gate.check();
  const pins = [...pages.values()].filter(p => p.ref.origin === 'pin');
  const candidates = [...pages.values()].filter(p => p.ref.origin === 'suggestion');
  const aliases = options.method === 'aliases';
  // Question scaffolding alone cannot identify a passage. Preserve chemical
  // case, negation, quantities, Sinhala vowel marks and superscript signs.
  const words = tokens(query, aliases);
  const terms = [...new Set(words.filter(w =>
    !/^(?:a|an|the|what|where|which|when|why|how|is|are|was|were|do|does|did|of|to|in|on|and|for|from|my|this|that|it|please|can|you|explain|show|me|according|textbook|source|page|notes|eka)$/u.test(w)))];
  const required = terms.filter(protectedTerm);
  const quantities = terms.length ? words.flatMap((value, i, all) =>
    /\d/.test(value) && units.has(all[i + 1]) ? [[value, all[i + 1]]] : []) : [];
  const rows = candidates.map(p => {
    if (!terms.length) return [];
    const cache = options.method === 'exact' ? options.vocabulary : undefined;
    const existing = cache?.get(p.text);
    if (existing) return existing;
    const row = tokens(p.text, aliases);
    if (cache && cache.size < 512 && p.text.length <= 8192) cache.set(p.text, row);
    return row;
  });
  const exact = rows.map(words => {
    const set = new Set(words);
    return terms.filter(t => set.has(t)).length;
  });
  let scores = exact;
  let fallback = false;
  if (options.method !== 'exact' && terms.length && rows.length) {
    try {
      if (!options.open) throw Error('FTS5 unavailable');
      scores = bm25(options.open, rows, terms);
    } catch {
      fallback = true;
    }
  }
  const ranked = candidates.flatMap((page, i) => {
    const words = rows[i];
    // One incidental word in a multi-concept question does not justify a
    // suggestion. Manual reading and pins remain available on a miss.
    if (terms.length >= 4 && exact[i] < 2) return [];
    if (!(scores[i] > 0) || !required.every(t => words.includes(t))
      || !quantities.every(([value, unit]) => words.some((word, j) => word === value && words[j + 1] === unit))
      || words.some(w => negatives.has(w) && !terms.includes(w))) return [];
    return [{ page, score: scores[i], id: identity(page) }];
  });
  ranked.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  gate.check();
  return { pins, missing, candidates, suggestions: ranked.slice(0, 3).map(r => r.page),
    fallback, manual: fallback || !ranked.length || !!missing.length };
}
