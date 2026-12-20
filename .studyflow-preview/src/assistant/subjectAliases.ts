import type { Subject } from '../types/studyflow';

export type SubjectReferenceMatch =
  | { kind: 'matched'; subject: Subject }
  | { kind: 'ambiguous'; query: string; candidates: Subject[] }
  | { kind: 'none' };

export const normalizeSubjectQuery = (value: string): string =>
  value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Curated canonical English <-> Sinhala subject alias groups.
 * Kept strictly separate between Combined Mathematics and general Mathematics so
 * "com maths" / "Combined Maths" resolves uniquely to "සංයුක්ත ගණිතය" without
 * colliding with a separate "Mathematics" / "ගණිතය" subject.
 */
const CANONICAL_SUBJECT_ALIAS_GROUPS: readonly (readonly string[])[] = [
  [
    'combined mathematics',
    'combined maths',
    'combined math',
    'comb maths',
    'comb math',
    'com maths',
    'com math',
    'cmaths',
    'සංයුක්ත ගණිතය',
  ],
  ['physics', 'භෞතික විද්‍යාව'],
  ['chemistry', 'රසායන විද්‍යාව'],
  ['biology', 'ජීව විද්‍යාව'],
  [
    'information and communication technology',
    'ict',
    'තොරතුරු හා සන්නිවේදන තාක්ෂණය',
    'තොරතුරු තාක්ෂණය',
  ],
  ['mathematics', 'maths', 'math', 'ගණිතය'],
  ['accounting', 'ගිණුම්කරණය'],
  ['economics', 'ආර්ථික විද්‍යාව'],
  ['business studies', 'ව්‍යාපාර අධ්‍යයනය'],
  ['engineering technology', 'ඉංජිනේරු තාක්ෂණවේදය'],
  ['bio systems technology', 'biosystems technology', 'ජෛව පද්ධති තාක්ෂණවේදය'],
  ['science for technology', 'තාක්ෂණවේදය සඳහා විද්‍යාව'],
  ['english', 'ඉංග්‍රීසි'],
  ['sinhala', 'සිංහල'],
  ['history', 'ඉතිහාසය'],
  ['geography', 'භූගෝල විද්‍යාව'],
  ['logic', 'තර්ක ශාස්ත්‍රය'],
  ['political science', 'දේශපාලන විද්‍යාව'],
];

const NORMALIZED_GROUPS: readonly (readonly string[])[] = CANONICAL_SUBJECT_ALIAS_GROUPS.map((group) =>
  group.map(normalizeSubjectQuery),
);

const ALIAS_TO_GROUP = new Map<string, readonly string[]>();
for (const group of NORMALIZED_GROUPS) {
  for (const alias of group) {
    ALIAS_TO_GROUP.set(alias, group);
  }
}

const ALL_ALIASES_LONGEST_FIRST: readonly string[] = [...ALIAS_TO_GROUP.keys()].sort(
  (a, b) => b.length - a.length,
);

function activeVisibleSubjects(subjects: Subject[]): Subject[] {
  return subjects.filter((subject) => !subject.archived);
}

function matchesPhraseOrPrefix(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  if (haystack === needle) return true;
  if (
    haystack.startsWith(needle + ' ') ||
    haystack.startsWith(needle + '-') ||
    haystack.startsWith(needle + '–') ||
    haystack.startsWith(needle + '—') ||
    haystack.startsWith(needle + '(') ||
    haystack.startsWith(needle + ':')
  ) {
    return true;
  }
  if (haystack.includes('(' + needle + ')')) return true;
  return false;
}

function subjectBelongsToGroup(subject: Subject, group: readonly string[]): boolean {
  const normName = normalizeSubjectQuery(subject.name);
  const normCode = normalizeSubjectQuery(subject.code);
  return group.some(
    (alias) => matchesPhraseOrPrefix(normName, alias) || (Boolean(normCode) && normCode === alias),
  );
}

function groupsForSubject(subject: Subject): readonly (readonly string[])[] {
  return NORMALIZED_GROUPS.filter((group) => subjectBelongsToGroup(subject, group));
}

/**
 * Deterministically resolves a subject reference against active (non-archived) subjects:
 * 1. Exact stable ID token `{encodedId}`
 * 2. Exact normalized `subject.name`
 * 3. Unique normalized `subject.code`
 * 4. Unique canonical English <-> Sinhala alias group match
 * Fails closed with `{ kind: 'ambiguous' }` whenever multiple active subjects match.
 */
export function resolveSubjectReference(rawRef: string, subjects: Subject[]): SubjectReferenceMatch {
  const visible = activeVisibleSubjects(subjects);
  const trimmed = rawRef.trim();
  if (!trimmed) return { kind: 'none' };

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const idHits = visible.filter((subject) => trimmed === '{' + encodeURIComponent(subject.id) + '}');
    return idHits.length === 1 ? { kind: 'matched', subject: idHits[0] } : { kind: 'none' };
  }

  const query = normalizeSubjectQuery(trimmed);
  if (!query) return { kind: 'none' };

  const exactName = visible.filter((subject) => normalizeSubjectQuery(subject.name) === query);
  if (exactName.length === 1) return { kind: 'matched', subject: exactName[0] };
  if (exactName.length > 1) return { kind: 'ambiguous', query: trimmed, candidates: exactName };

  const exactCode = visible.filter(
    (subject) => Boolean(subject.code) && normalizeSubjectQuery(subject.code) === query,
  );
  if (exactCode.length === 1) return { kind: 'matched', subject: exactCode[0] };
  if (exactCode.length > 1) return { kind: 'ambiguous', query: trimmed, candidates: exactCode };

  const group = ALIAS_TO_GROUP.get(query);
  if (group) {
    const aliasMatches = visible.filter((subject) => subjectBelongsToGroup(subject, group));
    if (aliasMatches.length === 1) return { kind: 'matched', subject: aliasMatches[0] };
    if (aliasMatches.length > 1) return { kind: 'ambiguous', query: trimmed, candidates: aliasMatches };
  }

  // If multiple visible subjects share this query as a leading prefix (e.g. "Robotics 1" & "Robotics 2"),
  // fail closed as ambiguous rather than falling back silently to an older conversation scope.
  if (query.length >= 2) {
    const prefixAmbiguous = visible.filter((subject) =>
      matchesPhraseOrPrefix(normalizeSubjectQuery(subject.name), query),
    );
    if (prefixAmbiguous.length > 1) {
      return { kind: 'ambiguous', query: trimmed, candidates: prefixAmbiguous };
    }
  }

  return { kind: 'none' };
}

function hasBoundaryAfter(rest: string, length: number): boolean {
  if (rest.length === length) return true;
  return /^[\s.,!?;:)]/.test(rest.slice(length));
}

/**
 * Matches an inline `@<alias|code|ambiguous-prefix>` token at the start of `restAfterAt`.
 * Returns the matched slice length together with its fail-closed `SubjectReferenceMatch`.
 */
export function matchInlineSubjectAliasPrefix(
  restAfterAt: string,
  subjects: Subject[],
): { match: SubjectReferenceMatch; tokenLength: number } | undefined {
  const visible = activeVisibleSubjects(subjects);
  if (!restAfterAt || !visible.length) return undefined;

  const lowerRest = restAfterAt.normalize('NFC').toLowerCase();

  // 1. Check canonical English/Sinhala aliases longest-first (e.g. "combined maths", "com maths", "physics")
  for (const alias of ALL_ALIASES_LONGEST_FIRST) {
    if (lowerRest.startsWith(alias) && hasBoundaryAfter(restAfterAt, alias.length)) {
      const slice = restAfterAt.slice(0, alias.length);
      const match = resolveSubjectReference(slice, visible);
      if (match.kind !== 'none') return { match, tokenLength: alias.length };
    }
  }

  // 2. Check subject codes longest-first (e.g. @PHY, @CMATHS)
  const codes = [...new Set(visible.map((s) => s.code.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  for (const code of codes) {
    const lowerCode = code.normalize('NFC').toLowerCase();
    if (lowerRest.startsWith(lowerCode) && hasBoundaryAfter(restAfterAt, code.length)) {
      const slice = restAfterAt.slice(0, code.length);
      const match = resolveSubjectReference(slice, visible);
      if (match.kind !== 'none') return { match, tokenLength: code.length };
    }
  }

  // 3. Check single-word prefix ambiguity for custom subjects (e.g. "@Robotics" with "Robotics 1" & "Robotics 2")
  const firstToken = restAfterAt.match(/^([^\s.,!?;:)]+)/)?.[1];
  if (firstToken && firstToken.length >= 2) {
    const match = resolveSubjectReference(firstToken, visible);
    if (match.kind === 'ambiguous') {
      return { match, tokenLength: firstToken.length };
    }
  }

  return undefined;
}

/**
 * Used by the `@` composer popover so typing English aliases like "Phys" or "com m"
 * surfaces Sinhala-only subjects such as "භෞතික විද්‍යාව" and "සංයුක්ත ගණිතය".
 */
export function subjectMatchesAliasQuery(subject: Subject, rawTerm: string): boolean {
  const term = normalizeSubjectQuery(rawTerm);
  if (!term) return true;
  if (`${subject.name} ${subject.code}`.normalize('NFC').toLowerCase().includes(term)) {
    return true;
  }
  return groupsForSubject(subject).some((group) => group.some((alias) => alias.includes(term)));
}
