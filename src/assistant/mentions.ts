import type { ChapterItem, Subject, UnitItem } from '../types/studyflow';
import { formatUnitTitle, groupedChapters, isChapterArchived } from '../utils/syllabusHierarchy';
import { chapterOptions, commands, mentionToken, parseCommand, visibleSubjects, type CommandName } from './commands';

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
  chapter?: { id: string; subjectId: string; label: string; path: string };
}

export interface ResolvedInlineMentions {
  subject?: Subject;
  subjectToken?: string;
  chapter?: ChapterItem;
  unit?: UnitItem;
  chapterPath?: string;
  chapterToken?: string;
  explicitChannels: WorkspaceChannelId[];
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
        const candidate = activeSubjects.find((s) => normalize(s.name) === normalize(quotedMatch[1]));
        if (candidate) {
          subject = candidate;
          subjectToken = `@"${quotedMatch[1]}"`;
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
          subject = candidate;
          subjectToken = `@${spot.rest.slice(0, candidate.name.length)}`;
          break;
        }
      }
      if (subject) break;
    }
  }

  if (!subject) {
    return { explicitChannels };
  }

  // 3. Resolve chapter under the resolved subject
  const subjectChapters = chapterOptions(subject);
  let chapter: ChapterItem | undefined;
  let unit: UnitItem | undefined;
  let chapterPath: string | undefined;
  let chapterToken: string | undefined;
  let ambiguousChapters: ResolvedInlineMentions['ambiguousChapters'];

  if (pinned?.chapter && pinned.chapter.subjectId === subject.id) {
    const found = subjectChapters.find((entry) => entry.chapter.id === pinned.chapter!.id);
    if (found) {
      const token =
        findInlineTokenForLabel(text, found.chapter.title, found.chapter.id) ??
        findInlineTokenForLabel(text, pinned.chapter.label, found.chapter.id);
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
      const rawAt = `@${spot.rest}`;
      if (subjectToken && rawAt.toLowerCase().startsWith(subjectToken.toLowerCase()) && (spot.rest.length === subjectToken.length - 1 || /^[\s.,!?;:)]/.test(spot.rest.slice(subjectToken.length - 1)))) {
        continue;
      }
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
    chapterPath,
    chapterToken,
    explicitChannels,
    ambiguousChapters,
  };
}

/**
 * Normalizes a slash command draft (which may contain clean inline @Subject, @Chapter, and #channel mentions)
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

  // If the command already starts with valid parseCommand @{id} tokens and passes resolveCommandScope,
  // still strip #channel tokens from instructions so filters like "today" work cleanly.
  let body = rawText.trimStart().slice(cmdMatch[0].length);
  if (resolved.subjectToken) {
    body = body.replace(resolved.subjectToken, ' ');
  }
  if (resolved.chapterToken) {
    body = body.replace(resolved.chapterToken, ' ');
  }
  // Also strip literal prefix @{id} refs if any
  const parsedExisting = parseCommand(rawText);
  if (parsedExisting && !resolved.subjectToken && parsedExisting.refs.length > 0) {
    body = parsedExisting.instructions;
  }

  const instructions = stripRecognizedChannels(body).replace(/\s{2,}/g, ' ').trim();
  const refs: string[] = [];
  if (resolved.subject) refs.push(mentionToken(resolved.subject.id));
  if (resolved.chapter) refs.push(mentionToken(resolved.chapter.id));

  const canonicalPrompt = [`/${commandName}`, ...refs, instructions].filter(Boolean).join(' ').trim();
  return {
    canonicalPrompt,
    displayText: rawText.trim(),
    resolved,
    commandName,
  };
}

export type PopoverMode = 'command' | 'subject' | 'chapter' | 'channel';

export interface PopoverItem {
  key: string;
  mode: PopoverMode;
  label: string;
  detail: string;
  group?: string;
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

export function buildComposerPopover(params: {
  draft: string;
  cursorIndex: number;
  subjects: Subject[];
  resolved: ResolvedInlineMentions;
  channelCounts?: ChannelCountsSummary;
  forceSubjectPicker?: boolean;
}): ComposerPopoverState | null {
  const { draft, cursorIndex, subjects, resolved, channelCounts, forceSubjectPicker } = params;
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

  // 3. Discord-style @subject -> @chapter two-stage inline picker anywhere after whitespace or start
  const atMatch = beforeCursor.match(/(?:^|\s)@([^\n@]*)$/);
  if (atMatch) {
    const rawSearch = atMatch[1];
    const atStart = beforeCursor.length - rawSearch.length - 1;
    const term = rawSearch.normalize('NFC').trim().toLowerCase();

    // If this @ spot starts right at an already-resolved subject/chapter and user already typed whitespace after it,
    // don't keep the popover open while they write the rest of their message.
    const startsAtResolvedSubject =
      resolved.subject &&
      (rawSearch.toLowerCase().startsWith(resolved.subject.name.toLowerCase() + ' ') ||
        rawSearch.toLowerCase() === resolved.subject.name.toLowerCase() ||
        (resolved.subjectToken && rawSearch.startsWith(resolved.subjectToken.slice(1) + ' ')));
    const startsAtResolvedChapter =
      resolved.chapter &&
      (rawSearch.toLowerCase().startsWith(resolved.chapter.title.toLowerCase() + ' ') ||
        rawSearch.toLowerCase() === resolved.chapter.title.toLowerCase() ||
        (resolved.chapterToken && rawSearch.startsWith(resolved.chapterToken.slice(1) + ' ')));
    if (startsAtResolvedSubject || startsAtResolvedChapter) {
      return null;
    }

    const pickChapter = Boolean(resolved.subject) && !forceSubjectPicker;
    if (pickChapter && resolved.subject) {
      const subject = resolved.subject;
      const items: PopoverItem[] = [];
      for (const { unit, number, chapters } of groupedChapters(subject)) {
        const unitLabel = formatUnitTitle(number, unit.title);
        for (const ch of chapters) {
          if (isChapterArchived(subject, ch)) continue;
          const detail = `${unitLabel} / ${ch.title}`;
          if (
            term &&
            !(ch.title + ' ' + unitLabel).normalize('NFC').toLowerCase().includes(term)
          ) {
            continue;
          }
          items.push({
            key: `chap-${ch.id}`,
            mode: 'chapter',
            id: ch.id,
            subjectId: subject.id,
            label: ch.title,
            detail: unitLabel,
            group: unitLabel,
            path: `${subject.name} / ${detail}`,
            insertText: `@${ch.title} `,
            replaceStart: atStart,
            replaceEnd: clampedCursor,
          });
        }
      }
      // Avoid popping open an empty "No matches" menu if user just typed random multi-word text after @
      if (!items.length && /\s/.test(rawSearch.trim())) return null;
      return {
        mode: 'chapter',
        title: `Chapters in ${subject.name}`,
        subtitle: 'Choose a chapter or switch subject',
        query: rawSearch,
        replaceStart: atStart,
        replaceEnd: clampedCursor,
        items,
        canSwitchSubject: true,
      };
    }

    const activeSubs = visibleSubjects(subjects);
    const items: PopoverItem[] = activeSubs
      .filter((s) => !term || `${s.name} ${s.code}`.normalize('NFC').toLowerCase().includes(term))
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
      subtitle: 'Pick a subject, then @ again to narrow by chapter',
      query: rawSearch,
      replaceStart: atStart,
      replaceEnd: clampedCursor,
      items,
    };
  }

  return null;
}
