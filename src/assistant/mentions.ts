import type { ChapterItem, Subject, UnitItem } from '../types/studyflow';
import { isChapterArchived } from '../utils/syllabusHierarchy';
import { chapterOptions, commands, mentionToken, parseCommand, subjectOnlyReadScopeNotice, unitOptions, visibleSubjects, type CommandName } from './commands';
import { matchInlineSubjectAliasPrefix, resolveSubjectReference, subjectMatchesAliasQuery } from './subjectAliases';

export type WorkspaceChannelId =
  | 'tasks'
  | 'goals'
  | 'calendar'
  | 'exams'
  | 'notes'
  | 'flashcards'
  | 'practice'
  | 'focus'
  | 'syllabus';

export interface WorkspaceChannelDef {
  id: WorkspaceChannelId;
  tag: `#${WorkspaceChannelId}`;
  label: string;
  description: string;
  aliases: readonly string[];
}

export const WORKSPACE_CHANNELS: readonly WorkspaceChannelDef[] = [
  {
    id: 'tasks',
    tag: '#tasks',
    label: 'Tasks',
    description: 'Open & completed tasks, due dates, priorities',
    aliases: ['task', 'todo', 'todos', 'homework', 'assignment', 'assignments'],
  },
  {
    id: 'goals',
    tag: '#goals',
    label: 'Goals',
    description: 'Study goals, targets & milestones',
    aliases: ['goal', 'milestone', 'milestones', 'targets'],
  },
  {
    id: 'calendar',
    tag: '#calendar',
    label: 'Calendar',
    description: 'Scheduled sessions & open time slots',
    aliases: ['planner', 'schedule', 'session', 'sessions', 'event', 'events'],
  },
  {
    id: 'exams',
    tag: '#exams',
    label: 'Exams',
    description: 'Upcoming exams, rooms & weightings',
    aliases: ['exam', 'midterm', 'finals'],
  },
  {
    id: 'notes',
    tag: '#notes',
    label: 'Notes',
    description: 'Study notes & attached PDF excerpts',
    aliases: ['note'],
  },
  {
    id: 'flashcards',
    tag: '#flashcards',
    label: 'Flashcards',
    description: 'Decks & due recall cards',
    aliases: ['flashcard', 'deck', 'decks', 'cards'],
  },
  {
    id: 'practice',
    tag: '#practice',
    label: 'Practice',
    description: 'Practice tests & recent quiz scores',
    aliases: ['quiz', 'quizzes', 'test', 'tests'],
  },
  {
    id: 'focus',
    tag: '#focus',
    label: 'Focus',
    description: 'Active timer & focus session history',
    aliases: ['timer', 'pomodoro'],
  },
  {
    id: 'syllabus',
    tag: '#syllabus',
    label: 'Syllabus',
    description: 'Subjects, units, chapters & topic progress',
    aliases: ['subject', 'subjects', 'chapter', 'chapters', 'curriculum'],
  },
] as const;

const CHANNEL_ALIAS_MAP = new Map<string, WorkspaceChannelId>();
for (const def of WORKSPACE_CHANNELS) {
  CHANNEL_ALIAS_MAP.set(def.id, def.id);
  for (const alias of def.aliases) {
    CHANNEL_ALIAS_MAP.set(alias, def.id);
  }
}

export function getWorkspaceChannelDef(id: WorkspaceChannelId): WorkspaceChannelDef {
  return WORKSPACE_CHANNELS.find((c) => c.id === id) ?? WORKSPACE_CHANNELS[0];
}

export function normalizeChannelToken(raw: string): WorkspaceChannelId | undefined {
  const clean = raw.trim().toLowerCase().replace(/^#/, '');
  return CHANNEL_ALIAS_MAP.get(clean);
}

const CHANNEL_MENTION_RE = /(^|[\s([{"'])#([a-z0-9_-]+)(?=$|[\s.,!?;:)\]}"'])/gi;

export function extractExplicitChannels(text: string): WorkspaceChannelId[] {
  const found: WorkspaceChannelId[] = [];
  const seen = new Set<WorkspaceChannelId>();
  for (const match of text.matchAll(CHANNEL_MENTION_RE)) {
    const channel = normalizeChannelToken(match[2]);
    if (channel && !seen.has(channel)) {
      seen.add(channel);
      found.push(channel);
    }
  }
  return found;
}

export function stripRecognizedChannels(text: string): string {
  return text
    .replace(CHANNEL_MENTION_RE, (full, prefix: string, token: string) =>
      normalizeChannelToken(token) ? prefix : full,
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^ +| +$/gm, '')
    .trim();
}

export function removeChannelTokenFromText(text: string, channelId: WorkspaceChannelId): string {
  return text
    .replace(CHANNEL_MENTION_RE, (full, prefix: string, token: string) =>
      normalizeChannelToken(token) === channelId ? prefix : full,
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/^\s+/, (lead) => (lead.includes('\n') ? lead : ''));
}

export interface PinnedMentionScope {
  subject?: { id: string; label: string };
  unit?: { id: string; subjectId: string; label: string };
  chapter?: { id: string; subjectId: string; label: string; path: string };
}

export interface ResolvedInlineMentions {
  subject?: Subject;
  subjectToken?: string;
  chapter?: ChapterItem;
  unit?: UnitItem;
  unitToken?: string;
  chapterPath?: string;
  chapterToken?: string;
  explicitChannels: WorkspaceChannelId[];
  ambiguousSubjects?: { query: string; token: string; options: Subject[] };
  ambiguousChapters?: { query: string; options: { chapter: ChapterItem; label: string }[] };
}

const normalize = (value: string) => value.normalize('NFC').trim().toLowerCase();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findInlineTokenForLabel(text: string, label: string, id?: string): string | undefined {
  if (id) {
    const idToken = mentionToken(id);
    if (text.includes(idToken)) return idToken;
  }
  const cleanLabel = label.trim();
  if (!cleanLabel) return undefined;
  const quoted = new RegExp(`(?:^|\\s)(@"${escapeRegExp(cleanLabel)}")(?=$|[\\s.,!?;:)])`, 'i');
  const quotedMatch = text.match(quoted);
  if (quotedMatch) return quotedMatch[1];

  const plain = new RegExp(`(?:^|\\s)(@${escapeRegExp(cleanLabel)})(?=$|[\\s.,!?;:)])`, 'i');
  const plainMatch = text.match(plain);
  if (plainMatch) return plainMatch[1];
  return undefined;
}

export function removeMentionTokenFromText(text: string, label: string, id?: string): string {
  let next = text;
  if (id) {
    next = next.replace(new RegExp(`(?:^|\\s)${escapeRegExp(mentionToken(id))}(?=$|\\s)`, 'g'), (m) =>
      m.startsWith(' ') ? ' ' : '',
    );
  }
  const cleanLabel = label.trim();
  if (cleanLabel) {
    const quoted = new RegExp(`(^|\\s)@"${escapeRegExp(cleanLabel)}"(?=$|[\\s.,!?;:)])`, 'gi');
    next = next.replace(quoted, '$1');
    const plain = new RegExp(`(^|\\s)@${escapeRegExp(cleanLabel)}(?=$|[\\s.,!?;:)])`, 'gi');
    next = next.replace(plain, '$1');
  }
  return next.replace(/[ \t]{2,}/g, ' ').replace(/^\s+/, '');
}

function matchAtPositions(text: string): Array<{ index: number; rest: string }> {
  const positions: Array<{ index: number; rest: string }> = [];
  const re = /(?:^|\s)@/g;
  for (const match of text.matchAll(re)) {
    const atIndex = match.index! + (match[0].length - 1);
    positions.push({ index: atIndex, rest: text.slice(atIndex + 1) });
  }
  return positions;
}

/** Check subject/child selector-shaped tokens, not email addresses or a bare "@".
 * Used to fail closed when the outbound task/calendar scope cannot be verified.
 */
export function hasUnresolvedScopeMention(text: string, resolved: ResolvedInlineMentions): boolean {
  const tokens = [resolved.subjectToken, resolved.unitToken, resolved.chapterToken]
    .filter((token): token is string => Boolean(token));
  let consumedThrough = 0;
  for (const spot of matchAtPositions(text)) {
    if (spot.index < consumedThrough || !/^[{"\p{L}\p{N}]/u.test(spot.rest)) continue;
    const index = tokens.findIndex(token => text.startsWith(token, spot.index) &&
      /^(?:$|[\s.,!?;:)])/.test(text.slice(spot.index + token.length)));
    if (index < 0) return true;
    consumedThrough = spot.index + tokens[index].length;
    tokens.splice(index, 1);
  }
  return false;
}

export function resolveInlineMentions(
  text: string,
  subjects: Subject[],
  pinned?: PinnedMentionScope,
): ResolvedInlineMentions {
  const activeSubjects = visibleSubjects(subjects);
  const explicitChannels = extractExplicitChannels(text);

  let subject: Subject | undefined;
  let subjectToken: string | undefined;

  // 1. Prefer pinned subject if its inline token or ID is still present in text
  if (pinned?.subject) {
    const candidate = activeSubjects.find((s) => s.id === pinned.subject!.id);
    if (candidate) {
      const token =
        findInlineTokenForLabel(text, candidate.name, candidate.id) ??
        findInlineTokenForLabel(text, pinned.subject.label, candidate.id);
      if (token) {
        subject = candidate;
        subjectToken = token;
      }
    }
  }

  // 2. Otherwise match inline @Subject tokens in the text
  const atSpots = matchAtPositions(text);
  const sortedSubjects = [...activeSubjects].sort((a, b) => b.name.length - a.name.length);
  let ambiguousSubjects: ResolvedInlineMentions['ambiguousSubjects'];
  if (!subject) {
    for (const spot of atSpots) {
      const idMatch = spot.rest.match(/^\{([^}]+)\}(?=$|\s)/);
      if (idMatch) {
        const candidate = activeSubjects.find((s) => mentionToken(s.id).slice(1) === `{${idMatch[1]}}`);
        if (candidate) {
          subject = candidate;
          subjectToken = `@${idMatch[0]}`;
          break;
        }
      }
      const quotedMatch = spot.rest.match(/^"([^"]+)"(?=$|[\s.,!?;:])/);
      if (quotedMatch) {
        const match = resolveSubjectReference(quotedMatch[1], activeSubjects);
        if (match.kind === 'matched') {
          subject = match.subject;
          subjectToken = `@"${quotedMatch[1]}"`;
          break;
        }
        if (match.kind === 'ambiguous') {
          ambiguousSubjects = {
            query: match.query,
            token: `@"${quotedMatch[1]}"`,
            options: match.candidates,
          };
          break;
        }
      }
      const lowerRest = spot.rest.normalize('NFC').toLowerCase();
      for (const candidate of sortedSubjects) {
        const target = candidate.name.normalize('NFC').toLowerCase();
        if (
          target &&
          lowerRest.startsWith(target) &&
          (lowerRest.length === target.length || /^[\s.,!?;:)]/.test(spot.rest.slice(candidate.name.length)))
        ) {
          const sameName = activeSubjects.filter((s) => normalize(s.name) === normalize(candidate.name));
          if (sameName.length === 1) {
            subject = candidate;
            subjectToken = `@${spot.rest.slice(0, candidate.name.length)}`;
          } else {
            ambiguousSubjects = {
              query: candidate.name,
              token: `@${spot.rest.slice(0, candidate.name.length)}`,
              options: sameName,
            };
          }
          break;
        }
      }
      if (subject || ambiguousSubjects) break;

      const aliasHit = matchInlineSubjectAliasPrefix(spot.rest, activeSubjects);
      if (aliasHit) {
        if (aliasHit.match.kind === 'matched') {
          subject = aliasHit.match.subject;
          subjectToken = `@${spot.rest.slice(0, aliasHit.tokenLength)}`;
          break;
        }
        if (aliasHit.match.kind === 'ambiguous') {
          ambiguousSubjects = {
            query: aliasHit.match.query,
            token: `@${spot.rest.slice(0, aliasHit.tokenLength)}`,
            options: aliasHit.match.candidates,
          };
          break;
        }
      }
    }
  }

  if (ambiguousSubjects) {
    return { explicitChannels, ambiguousSubjects };
  }

  if (!subject) {
    return { explicitChannels };
  }

  const subjectEnd = text.indexOf(subjectToken ?? '') + (subjectToken?.length ?? 0);
  const nestedText = text.slice(subjectEnd);
  const units = unitOptions(subject);
  const unitMatches = units.flatMap(({ unit, label }) => {
    const token = findInlineTokenForLabel(nestedText, label, unit.id) ?? findInlineTokenForLabel(nestedText, unit.title);
    return token ? [{ unit, label, token }] : [];
  });
  const pickedUnit = unitMatches.find(({ unit }) => unit.id === pinned?.unit?.id)
    ?? (unitMatches.length === 1 ? unitMatches[0] : undefined);
  let unit = pickedUnit?.unit;
  const unitToken = pickedUnit?.token;
  const unitEnd = unitToken ? subjectEnd + nestedText.indexOf(unitToken) + unitToken.length : subjectEnd;
  const chapterText = text.slice(unitEnd);
  const subjectChapters = chapterOptions(subject).filter(entry => !unit || entry.unit.id === unit.id);
  let chapter: ChapterItem | undefined;
  let chapterPath = pickedUnit ? `${subject.name} / ${pickedUnit.label}` : undefined;
  let chapterToken: string | undefined;
  let ambiguousChapters: ResolvedInlineMentions['ambiguousChapters'];

  if (pinned?.chapter && pinned.chapter.subjectId === subject.id) {
    const found = subjectChapters.find((entry) => entry.chapter.id === pinned.chapter!.id);
    if (found) {
      const token =
        findInlineTokenForLabel(chapterText, found.chapter.title, found.chapter.id) ??
        findInlineTokenForLabel(chapterText, pinned.chapter.label, found.chapter.id);
      if (token) {
        chapter = found.chapter;
        unit = found.unit;
        chapterPath = `${subject.name} / ${found.label}`;
        chapterToken = token;
      }
    }
  }

  if (!chapter) {
    const sortedChapters = [...subjectChapters].sort(
      (a, b) => Math.max(b.chapter.title.length, b.label.length) - Math.max(a.chapter.title.length, a.label.length),
    );
    for (const spot of atSpots) {
      if (spot.index < unitEnd) continue;
      const idMatch = spot.rest.match(/^\{([^}]+)\}(?=$|\s)/);
      if (idMatch) {
        const found = subjectChapters.find((entry) => mentionToken(entry.chapter.id).slice(1) === `{${idMatch[1]}}`);
        if (found) {
          chapter = found.chapter;
          unit = found.unit;
          chapterPath = `${subject.name} / ${found.label}`;
          chapterToken = `@${idMatch[0]}`;
          break;
        }
      }
      const quotedMatch = spot.rest.match(/^"([^"]+)"(?=$|[\s.,!?;:])/);
      if (quotedMatch) {
        const q = normalize(quotedMatch[1]);
        const hits = subjectChapters.filter(
          (entry) => normalize(entry.chapter.title) === q || normalize(entry.label) === q,
        );
        if (hits.length === 1) {
          chapter = hits[0].chapter;
          unit = hits[0].unit;
          chapterPath = `${subject.name} / ${hits[0].label}`;
          chapterToken = `@"${quotedMatch[1]}"`;
          break;
        }
        if (hits.length > 1) {
          ambiguousChapters = {
            query: quotedMatch[1],
            options: hits.map((h) => ({ chapter: h.chapter, label: h.label })),
          };
          break;
        }
      }
      const lowerRest = spot.rest.normalize('NFC').toLowerCase();
      for (const candidate of sortedChapters) {
        const titleTarget = candidate.chapter.title.normalize('NFC').toLowerCase();
        if (
          titleTarget &&
          lowerRest.startsWith(titleTarget) &&
          (lowerRest.length === titleTarget.length || /^[\s.,!?;:)]/.test(spot.rest.slice(candidate.chapter.title.length)))
        ) {
          const sameTitle = subjectChapters.filter(
            (entry) => normalize(entry.chapter.title) === normalize(candidate.chapter.title),
          );
          if (sameTitle.length === 1) {
            chapter = candidate.chapter;
            unit = candidate.unit;
            chapterPath = `${subject.name} / ${candidate.label}`;
            chapterToken = `@${spot.rest.slice(0, candidate.chapter.title.length)}`;
          } else {
            ambiguousChapters = {
              query: candidate.chapter.title,
              options: sameTitle.map((h) => ({ chapter: h.chapter, label: h.label })),
            };
          }
          break;
        }
      }
      if (chapter || ambiguousChapters) break;
    }
  }

  return {
    subject,
    subjectToken,
    chapter,
    unit,
    unitToken,
    chapterPath,
    chapterToken,
    explicitChannels,
    ambiguousChapters,
  };
}

/**
 * Normalizes a slash command draft (which may contain inline subject, unit, chapter, and #channel mentions)
 * into a canonical command string with stable `@{id}` refs for `parseCommand` / `executeReadCommand`.
 */
export function buildCanonicalCommandInput(
  rawText: string,
  subjects: Subject[],
  pinned?: PinnedMentionScope,
): {
  canonicalPrompt: string;
  displayText: string;
  resolved: ResolvedInlineMentions;
  commandName?: CommandName;
} {
  const resolved = resolveInlineMentions(rawText, subjects, pinned);
  const cmdMatch = rawText.trimStart().match(/^\/([a-z]+)(?=\s|$)/i);
  const cmdNameRaw = cmdMatch?.[1]?.toLowerCase();
  if (!cmdMatch || !cmdNameRaw || !Object.hasOwn(commands, cmdNameRaw)) {
    return {
      canonicalPrompt: rawText.trim(),
      displayText: rawText.trim(),
      resolved,
    };
  }
  const commandName = cmdNameRaw as CommandName;
  const spec = commands[commandName];
  if (!spec.scope) {
    const cleanInstructions = stripRecognizedChannels(rawText.trimStart().slice(cmdMatch[0].length));
    const canonical = (`/${commandName}` + (cleanInstructions ? ` ${cleanInstructions}` : '')).trim();
    return {
      canonicalPrompt: canonical,
      displayText: rawText.trim(),
      resolved,
      commandName,
    };
  }

  if (resolved.ambiguousSubjects) {
    return {
      canonicalPrompt: rawText.trim(),
      displayText: rawText.trim(),
      resolved,
      commandName,
    };
  }

  const parsedExisting = parseCommand(rawText);
  if (parsedExisting?.refs.length && (
    parsedExisting.refs.every(ref => ref.startsWith('{')) || !resolved.subjectToken
  )) {
    const refs = parsedExisting.refs.map(ref => ref.startsWith('{') ? '@' + ref : '@"' + ref + '"');
    return {
      canonicalPrompt: [`/${commandName}`, ...refs, stripRecognizedChannels(parsedExisting.instructions)].filter(Boolean).join(' '),
      displayText: rawText.trim(),
      resolved,
      commandName,
    };
  }

  let body = rawText.trimStart().slice(cmdMatch[0].length);
  for (const token of [resolved.subjectToken, resolved.unitToken, resolved.chapterToken]) {
    if (token) body = body.replace(token, ' ');
  }

  const instructions = stripRecognizedChannels(body).replace(/\s{2,}/g, ' ').trim();
  const refs: string[] = [];
  if (resolved.subject) refs.push(mentionToken(resolved.subject.id));
  if (resolved.unitToken && resolved.unit) refs.push(mentionToken(resolved.unit.id));
  if (resolved.chapter) refs.push(mentionToken(resolved.chapter.id));

  const canonicalPrompt = [`/${commandName}`, ...refs, instructions].filter(Boolean).join(' ').trim();
  return {
    canonicalPrompt,
    displayText: rawText.trim(),
    resolved,
    commandName,
  };
}

export type PopoverMode = 'command' | 'subject' | 'unit' | 'chapter' | 'channel';

export interface PopoverItem {
  key: string;
  mode: PopoverMode;
  label: string;
  detail: string;
  badge?: string;
  color?: string;
  id?: string;
  subjectId?: string;
  path?: string;
  channelId?: WorkspaceChannelId;
  insertText: string;
  replaceStart: number;
  replaceEnd: number;
}

export interface ComposerPopoverState {
  mode: PopoverMode;
  title: string;
  subtitle?: string;
  query: string;
  replaceStart: number;
  replaceEnd: number;
  items: PopoverItem[];
  canSwitchSubject?: boolean;
}

export interface ChannelCountsSummary {
  tasks?: number;
  goals?: number;
  calendar?: number;
  exams?: number;
  notes?: number;
  flashcards?: number;
  practice?: number;
  focus?: number;
  syllabus?: number;
}

/** The picker follows the same scope contract as local read execution. */
export function composerAllowsChildScope(draft: string): boolean {
  return !subjectOnlyReadScopeNotice(parseCommand(draft)?.name);
}

export function buildComposerPopover(params: {
  draft: string;
  cursorIndex: number;
  subjects: Subject[];
  resolved: ResolvedInlineMentions;
  channelCounts?: ChannelCountsSummary;
  forceSubjectPicker?: boolean;
  nextScope?: 'unit' | 'chapter';
  nextScopeStart?: number;
}): ComposerPopoverState | null {
  const { draft, cursorIndex, subjects, resolved, channelCounts, forceSubjectPicker, nextScopeStart } = params;
  const clampedCursor = Math.max(0, Math.min(cursorIndex, draft.length));
  const beforeCursor = draft.slice(0, clampedCursor);

  // 1. Slash commands at the very start of the composer
  const slashMatch = beforeCursor.match(/^\/([a-z]*)$/i);
  if (slashMatch) {
    const partial = slashMatch[1].toLowerCase();
    if (!Object.hasOwn(commands, partial)) {
      const items: PopoverItem[] = Object.entries(commands)
        .filter(([name]) => name.startsWith(partial))
        .map(([name, spec]) => ({
          key: `cmd-${name}`,
          mode: 'command' as const,
          label: `/${name}`,
          detail: spec.description,
          badge: spec.kind === 'read' ? 'Lookup' : spec.kind === 'tutor' ? 'Tutor' : 'Action',
          insertText: `/${name} `,
          replaceStart: 0,
          replaceEnd: clampedCursor,
        }));
      return {
        mode: 'command',
        title: 'Pip commands',
        subtitle: 'Type to filter commands',
        query: partial,
        replaceStart: 0,
        replaceEnd: clampedCursor,
        items,
      };
    }
  }

  // 2. Discord-style #channel picker anywhere after whitespace or start
  const hashMatch = beforeCursor.match(/(?:^|\s)#([a-z0-9_-]*)$/i);
  if (hashMatch) {
    const query = hashMatch[1].toLowerCase();
    const hashStart = beforeCursor.length - hashMatch[1].length - 1;
    const items: PopoverItem[] = WORKSPACE_CHANNELS.filter(
      (ch) =>
        ch.id.includes(query) ||
        ch.label.toLowerCase().includes(query) ||
        ch.aliases.some((a) => a.includes(query)),
    ).map((ch) => {
      const count = channelCounts?.[ch.id];
      return {
        key: `ch-${ch.id}`,
        mode: 'channel',
        channelId: ch.id,
        label: ch.tag,
        detail: ch.description,
        badge: typeof count === 'number' ? `${count}` : undefined,
        insertText: `${ch.tag} `,
        replaceStart: hashStart,
        replaceEnd: clampedCursor,
      };
    });
    return {
      mode: 'channel',
      title: 'Workspace channels',
      subtitle: 'Include specific StudyFlow data in this request',
      query,
      replaceStart: hashStart,
      replaceEnd: clampedCursor,
      items,
    };
  }

  // An optional next step opens at the caret, without putting a dangling @ in the message.
  const allowsChildScope = composerAllowsChildScope(draft);
  const nextScope = allowsChildScope ? params.nextScope : undefined;
  const atMatch = nextScope ? null : beforeCursor.match(/(?:^|\s)@([^\n@]*)$/);
  if (atMatch || nextScope) {
    const atStart = atMatch
      ? clampedCursor - atMatch[1].length - 1 : nextScopeStart ?? clampedCursor;
    if (!allowsChildScope && resolved.subject && !forceSubjectPicker) {
      const pickedStart = resolved.subjectToken ? draft.indexOf(resolved.subjectToken) : -1;
      // Let students edit their first @ mention, but do not offer a second scope.
      if (pickedStart < 0 || atStart !== pickedStart) return null;
    }
    const rawSearch = atMatch?.[1] ?? beforeCursor.slice(atStart);
    const term = normalize(rawSearch);
    const matches = (value: string) => !term || normalize(value).includes(term);
    const completedTokens = [resolved.subjectToken, resolved.unitToken, resolved.chapterToken];
    if (atMatch && completedTokens.some(token => token &&
      (normalize(token.slice(1)) === term || rawSearch.toLowerCase().startsWith(token.slice(1).toLowerCase() + ' ')))) return null;

    const subject = !allowsChildScope || forceSubjectPicker ? undefined : resolved.subject;
    if (subject) {
      const unit = resolved.unitToken ? resolved.unit : undefined;
      const mode = unit ? 'chapter' : 'unit';
      const options = unit
        ? chapterOptions(subject).filter(entry => entry.unit.id === unit.id).map(entry => ({
          id: entry.chapter.id, label: entry.chapter.title, detail: unit.title, path: `${subject.name} / ${entry.label}`,
        }))
        : unitOptions(subject).map(entry => ({
          id: entry.unit.id, label: entry.unit.title, detail: entry.label,
          path: `${subject.name} / ${entry.label}`,
        }));
      const items: PopoverItem[] = options.filter(option => matches(option.label) || matches(option.detail)).map(option => ({
        ...option,
        key: `${mode}-${option.id}`,
        mode,
        subjectId: subject.id,
        insertText: `@${option.label} `,
        replaceStart: atStart,
        replaceEnd: clampedCursor,
      }));
      if (!items.length && (Boolean(term && nextScope) || /\s/.test(rawSearch.trim()))) return null;
      return {
        mode,
        title: unit ? `Chapters in ${unit.title}` : `Units in ${subject.name}`,
        subtitle: unit ? 'Optional chapter' : 'Optional unit',
        query: rawSearch,
        replaceStart: atStart,
        replaceEnd: clampedCursor,
        items,
        canSwitchSubject: true,
      };
    }

    const activeSubs = visibleSubjects(subjects);
    const items: PopoverItem[] = activeSubs
      .filter((s) => subjectMatchesAliasQuery(s, rawSearch))
      .map((s) => {
        const chCount = s.chapters.filter((ch) => !isChapterArchived(s, ch)).length;
        return {
          key: `sub-${s.id}`,
          mode: 'subject',
          id: s.id,
          label: s.name,
          detail: s.code ? `${s.code} · ${chCount} chapters` : `${chCount} chapters`,
          color: s.color,
          insertText: `@${s.name} `,
          replaceStart: atStart,
          replaceEnd: clampedCursor,
        };
      });
    if (!items.length && /\s/.test(rawSearch.trim())) return null;
    return {
      mode: 'subject',
      title: 'Mention a subject',
      subtitle: allowsChildScope ? 'Choose a subject, then optionally a unit and chapter' : 'This command filters by subject only',
      query: rawSearch,
      replaceStart: atStart,
      replaceEnd: clampedCursor,
      items,
    };
  }

  return null;
}
