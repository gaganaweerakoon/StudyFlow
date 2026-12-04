import { practiceQuizWireMetadata, projectPracticeQuizzes } from './practiceDiagnostics';
import { enabledMemory, relevantPreferences } from './studyPreferences';
import { isChapterArchived, chapterNumber, groupedChapters, matchesSyllabusScope, stripSyllabusNumberPrefix } from '../utils/syllabusHierarchy';
import type { useApp } from '../context/AppContext';
import { computeWorkspaceDiagnostics, findOpenSlotsForDay } from './workspaceDiagnostics';
import { extractExplicitChannels, stripRecognizedChannels, type WorkspaceChannelId } from './mentions';

type Workspace = ReturnType<typeof useApp>;
export type WorkspacePage = Workspace['route'];

export interface WorkspaceContextOptions {
  includedChannels?: WorkspaceChannelId[];
  excludedChannels?: WorkspaceChannelId[];
  subjectId?: string;
  chapterId?: string;
  unitId?: string;
  /** A separate verified Practice scope; false explicitly removes practice data. */
  practiceScope?: false | { subjectId?: string; unitId?: string; chapterId?: string; quizId?: string };
  /** Ordinary no-tool Gemini turns only; rows and counts are projected before ranking. */
  taskCalendarProjection?: {
    subjectId: string;
    availabilityRequested: boolean;
  };
}

export function localDay(date = new Date()) {
  const two = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function clip(text: string, length = 120) {
  return text.trim().replace(/\s+/g, ' ').slice(0, length);
}

export function validTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone || zone.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function requestClock(timezone = '', now = new Date()) {
  const timeZone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  return { date, time, label: `${date} ${time} (${timeZone}, ${parts.timeZoneName})` };
}

const ignored = new Set(
  'the for this that from with what when which and please about show today tomorrow next current schedule calendar session event tasks task notes note focus exam exams create update delete generate practice flashcards goals goal subject subjects analyze advice help plan week study work make give'.split(
    ' ',
  ),
);

function matchesAnyRecordTitle(lowerPrompt: string, titles: string[]): boolean {
  if (!lowerPrompt || !titles.length) return false;
  for (const rawTitle of titles) {
    const clean = rawTitle.normalize('NFC').trim().toLocaleLowerCase();
    if (clean.length >= 3 && lowerPrompt.includes(clean)) return true;
  }
  return false;
}

export function explicitlyRequestsCalendarAvailability(prompt: string): boolean {
  return /(?:^|[.!?]\s+|\band\s+)(?:please\s+)?(?:(?:find|show(?: me)?|list|check|suggest)\s+(?:(?:my|some|the|any)\s+)?(?:free time|free slots?|open slots?|calendar availability)|when (?:am I|will I be) free)\b/i.test(prompt);
}

export function workspaceContext(
  app: Pick<
    Workspace,
    | 'subjects'
    | 'tasks'
    | 'sessions'
    | 'exams'
    | 'goals'
    | 'notes'
    | 'selectedNoteId'
    | 'decks'
    | 'flashcards'
    | 'quizzes'
    | 'focusHistory'
    | 'focusTimer'
    | 'preferences'
  >,
  page: WorkspacePage,
  prompt: string,
  clock = requestClock(),
  options: WorkspaceContextOptions = {},
) {
  const explicitFromText = extractExplicitChannels(prompt);
  const includedSet = new Set<WorkspaceChannelId>([
    ...explicitFromText,
    ...(options.includedChannels ?? []),
  ]);
  const excludedSet = new Set<WorkspaceChannelId>(options.excludedChannels ?? []);
  const cleanPrompt = stripRecognizedChannels(prompt);
  const lower = cleanPrompt.normalize('NFC').toLocaleLowerCase().trim();
  const isGreetingOnly = /^(?:hi|hello|hey|thanks|thank you|good morning|good evening)(?: pip)?[!.? ]*$/.test(lower);

  if ((!lower || isGreetingOnly) && includedSet.size === 0 && !options.subjectId) {
    return {
      label: 'No workspace records',
      text: '',
      channels: [] as WorkspaceChannelId[],
      autoChannels: [] as WorkspaceChannelId[],
      explicitChannels: [] as WorkspaceChannelId[],
    };
  }

  const [hour, minute] = clock.time.split(':').map(Number);
  const currentHour = (Number.isFinite(hour) ? hour : 9) + (Number.isFinite(minute) ? minute : 0) / 60;

  const terms = [...new Set(lower.match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])].filter((term) => !ignored.has(term));
  const exact = (title: string) => title.length > 2 && lower.includes(title.normalize('NFC').toLocaleLowerCase());
  const relevance = (title: string) => {
    const norm = title.normalize('NFC').toLocaleLowerCase();
    return exact(title)
      ? 100
      : terms.reduce((total, term) => total + Number(norm.includes(term)), 0);
  };

  function best<T>(rows: T[], name: (row: T) => string, fallback = false, limit = 6, scopeMatch?: (row: T) => boolean) {
    return rows
      .map((row) => ({
        row,
        score: relevance(name(row)) + (scopeMatch?.(row) ? 25 : 0),
      }))
      .filter((item) => item.score || fallback)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((item) => item.row);
  }

  const sections: { name: string; rows: unknown[] }[] = [];
  const add = (name: string, rows: unknown[]) => {
    if (rows.length) sections.push({ name, rows });
  };

  const memory = relevantPreferences(cleanPrompt || prompt, enabledMemory(app.preferences));
  if (Object.keys(memory).length) add('Preferences set by the student', [memory]);

  const wantedProjection = options.taskCalendarProjection;
  const activeSubjects = app.subjects.filter((s) => !s.archived);
  const projectionSubjectId = wantedProjection?.subjectId;
  const projectionResolved = !wantedProjection ||
    (app.subjects.filter(subject => subject.id === projectionSubjectId).length === 1 &&
      activeSubjects.some(subject => subject.id === projectionSubjectId));
  // Apply this before detection, fallbacks, diagnostics, and overnight/upcoming selection.
  const tasks = !wantedProjection ? app.tasks
    : projectionResolved ? app.tasks.filter(row => row.subjectId === projectionSubjectId) : [];
  const sessions = !wantedProjection ? app.sessions
    : projectionResolved ? app.sessions.filter(row => row.subjectId === projectionSubjectId) : [];

  const asksAnalysisOrAdvice =
    /\b(analy[sz]e|advice|overview|summary|summarize|how am i doing|progress|workload|priorit|rebalance|recommend|suggest|what should i|study next|plan my|plan this|coach|weak|behind|overdue|ready|review my|check my|my work|my week|my day|today|this week|improve)\b/i.test(
      lower,
    );

  const asksDestructive =
    /\b(delete|remove|cancel|clear|drop|wipe|erase|purge|uncheck|reopen|undo|reset)\b/i.test(lower);

  const detectedCalendar =
    Boolean(wantedProjection?.availabilityRequested) ||
    asksAnalysisOrAdvice ||
    asksDestructive ||
    page === 'planner' ||
    /\b(calendar|schedule|reschedule|session|event|class|block|slot|free time|busy|book|move|shift|put|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|what.?s next|what.?s on|upcoming|rebalance|planner)\b/i.test(
      lower,
    ) ||
    matchesAnyRecordTitle(lower, sessions.map((s) => s.title));

  const detectedTasks =
    asksAnalysisOrAdvice ||
    asksDestructive ||
    page === 'tasks' ||
    /\b(goals?|milestones?)\b/i.test(lower) ||
    /\b(tasks?|to-?do|assignments?|deadlines?|homework|complete|finish|overdue|remind|priority|extract)\b/i.test(lower) ||
    matchesAnyRecordTitle(lower, tasks.map((t) => t.title));

  const detectedExams =
    (asksAnalysisOrAdvice && app.exams.length > 0) ||
    asksDestructive ||
    page === 'exams' ||
    /\b(exams?|finals?|midterms?|tests?|prep|grade|weight|mock|cheat sheet)\b/i.test(lower) ||
    matchesAnyRecordTitle(lower, app.exams.map((e) => e.title));

  const detectedGoals =
    (asksAnalysisOrAdvice && app.goals.length > 0) ||
    asksDestructive ||
    page === 'goals' ||
    /\b(goals?|targets?|milestones?)\b/i.test(lower) ||
    matchesAnyRecordTitle(
      lower,
      app.goals.flatMap((g) => [g.title, ...g.milestones.map((m) => m.label)]),
    );

  const detectedNotes =
    /\b(notes?|selected section|summarize|summary|from my|study guide|cheat sheet|explain|passage|extract|concepts?|formulas?)\b/i.test(
      lower,
    ) ||
    page === 'notes' ||
    matchesAnyRecordTitle(lower, app.notes.map((n) => n.title));

  const detectedFlashcards =
    (asksAnalysisOrAdvice && app.decks.length > 0) ||
    asksDestructive ||
    page === 'flashcards' ||
    /\b(flashcards?|decks?|cards?|spaced repetition|recall|due)\b/i.test(lower) ||
    matchesAnyRecordTitle(lower, app.decks.map((d) => d.title));

  const practiceScope = options.practiceScope ?? {
    subjectId:options.subjectId,unitId:options.unitId,chapterId:options.chapterId,
  };
  const visiblePractice = practiceScope === false ? [] :
    projectPracticeQuizzes(app.quizzes,app.subjects,practiceScope,6);
  const detectedPractice =
    (asksAnalysisOrAdvice && visiblePractice.length > 0) ||
    asksDestructive ||
    page === 'practice' ||
    /\b(practice|quiz|quizzes|mock|practice tests?|weak topics?|score)\b/i.test(lower) ||
    matchesAnyRecordTitle(lower, visiblePractice.map(q=>q.title));

  const detectedFocus =
    (asksAnalysisOrAdvice && (app.focusTimer.running || app.focusHistory.length > 0)) ||
    page === 'focus' ||
    /\b(focus|pomodoro|timer|stopwatch|deep work|hours|streak)\b/i.test(lower);

  const detectedSyllabus =
    page === 'subjects' ||
    Boolean(options.subjectId) ||
    /\b(syllabus|curriculum|subjects?|chapters?|units?|topics?)\b/i.test(lower) ||
    matchesAnyRecordTitle(
      lower,
      activeSubjects.flatMap((s) => [s.name, s.code, ...s.chapters.filter((c) => !isChapterArchived(s, c)).map((c) => c.title)]),
    );

  const rawAutoChannels: WorkspaceChannelId[] = [];
  if (detectedTasks) rawAutoChannels.push('tasks');
  if (detectedGoals) rawAutoChannels.push('goals');
  if (detectedCalendar) rawAutoChannels.push('calendar');
  if (detectedExams) rawAutoChannels.push('exams');
  if (detectedNotes) rawAutoChannels.push('notes');
  if (detectedFlashcards) rawAutoChannels.push('flashcards');
  if (detectedPractice) rawAutoChannels.push('practice');
  if (detectedFocus) rawAutoChannels.push('focus');
  if (detectedSyllabus) rawAutoChannels.push('syllabus');

  const autoChannels = rawAutoChannels.filter((id) => !includedSet.has(id));
  const activeChannelSet = new Set<WorkspaceChannelId>(
    [...includedSet, ...autoChannels].filter((id) => !excludedSet.has(id)),
  );
  const activeChannels = [...activeChannelSet];

  if (!projectionResolved) {
    return { label: 'No workspace records', text: '', channels: [], autoChannels: [], explicitChannels: [...includedSet] };
  }

  const asksCalendar = activeChannelSet.has('calendar');
  const asksTasks = activeChannelSet.has('tasks');
  const asksExams = activeChannelSet.has('exams');
  const asksGoals = activeChannelSet.has('goals');
  const asksNote = activeChannelSet.has('notes');
  const asksFlashcards = activeChannelSet.has('flashcards');
  const asksPractice = activeChannelSet.has('practice');
  const asksFocus = activeChannelSet.has('focus');
  const asksSyllabus = activeChannelSet.has('syllabus');

  const scopedSubject = options.subjectId ? activeSubjects.find((s) => s.id === options.subjectId) : undefined;
  const scopedSyllabusScope = scopedSubject
    ? {
        subjectId: scopedSubject.id,
        chapterId: options.chapterId,
        unitId: options.unitId,
      }
    : undefined;
  const matchesSubject = <T extends { subjectId?: string }>(row: T) =>
    Boolean(scopedSubject && row.subjectId === scopedSubject.id);

  const diag = computeWorkspaceDiagnostics(
    {
      subjects: app.subjects,
      tasks,
      sessions,
      exams: app.exams,
      goals: app.goals,
      notes: app.notes,
      decks: app.decks,
      flashcards: app.flashcards,
      quizzes: asksPractice ? visiblePractice : [],
      focusHistory: app.focusHistory,
      dailyGoalHours: app.preferences?.dailyGoalHours,
      weeklyGoalHours: app.preferences?.weeklyGoalHours,
    },
    clock.date,
    currentHour,
  );

  // Include compact workspace summary only for analysis/advice/planning queries, respecting excluded channels
  if (asksAnalysisOrAdvice && activeChannels.length > 0) {
    add('Workspace Overview', [
      {
        today: diag.today,
        ...(asksCalendar
          ? {
              todayPlannedHours: diag.todayPlannedHours,
              ...(!wantedProjection ? { openSlotsToday: diag.openSlotsToday.map((s) => s.label) } : {}),
            }
          : {}),
        ...(asksFocus
          ? {
              recordedStudyHoursToday: diag.recordedStudyHoursToday,
              completedFocusSessions: diag.completedFocusSessions,
              focusMinutesLogged: diag.focusMinutesLogged,
              avgFocusQuality: diag.avgFocusQuality,
            }
          : {}),
        ...(asksGoals
          ? {
              dailyGoalHours: diag.dailyGoalHours,
              weeklyGoalHours: diag.weeklyGoalHours,
            }
          : {}),
        ...(asksTasks
          ? {
              openTasksCount: diag.openTasksCount,
              overdueTasksCount: diag.overdueTasksCount,
            }
          : {}),
        ...(asksFlashcards ? { dueFlashcardsCount: diag.dueFlashcardsCount } : {}),
        ...(asksPractice ? { weakQuizTopics: diag.weakQuizTopics } : {}),
      },
    ]);
  }

  if (asksCalendar) {
    const nextDay = (offset: number) => {
      const day = new Date(clock.date + 'T00:00:00Z');
      day.setUTCDate(day.getUTCDate() + offset);
      return day.toISOString().slice(0, 10);
    };
    const chronological = [...sessions].sort(
      (a, b) => a.date.localeCompare(b.date) || a.startHour - b.startHour,
    );
    const tonight = lower.includes('tomorrow') ? nextDay(1) : clock.date;
    const upcoming = chronological.filter(
      (session) =>
        session.date >= tonight &&
        (session.date !== clock.date ||
          !/\b(next|upcoming|now)\b/.test(lower) ||
          session.startHour + session.durationHours > currentHour),
    );
    const activeOvernight = chronological.filter(
      (session) => session.date === nextDay(-1) && session.startHour + session.durationHours > 24 + currentHour,
    );
    const matching = best(
      chronological.filter((session) => session.date >= nextDay(asksDestructive ? -7 : -1)),
      (row) => row.title,
      false,
      asksDestructive ? 8 : 4,
      matchesSubject,
    );
    const targetDaySessions = asksDestructive
      ? chronological.filter((session) => session.date === tonight)
      : [];
    const current = lower.includes('tomorrow') ? [] : activeOvernight;
    const calendarLimit = asksDestructive ? 16 : 10;
    const relevant = [
      ...new Map(
        [...matching, ...targetDaySessions, ...current, ...upcoming.slice(0, 8)].map((row) => [row.id, row]),
      ).values(),
    ].slice(0, calendarLimit);
    add(
      'Calendar',
      relevant.map(({ id, title, date, startHour, durationHours, blockType, recurring, subjectId }) => ({
        id,
        title: clip(title, 120),
        date,
        startHour,
        durationHours,
        blockType: blockType ?? 'study',
        recurring: Boolean(recurring),
        subjectId,
      })),
    );
    if (!wantedProjection || wantedProjection.availabilityRequested) {
      const targetDay = lower.includes('tomorrow') ? nextDay(1) : clock.date;
      // Actual availability considers all busy intervals, but exports only anonymous gaps.
      const openSlots = findOpenSlotsForDay(app.sessions, targetDay, targetDay === clock.date ? Math.ceil(currentHour) : 0, 24);
      add(
        wantedProjection ? 'Available time across calendars' : 'Open Slots',
        openSlots.map(({ date, startHour, endHour, label }) => ({ date, startHour, endHour, label })),
      );
    }
  }

  if (asksTasks) {
    const wantsCompleted = /\b(completed|done|finished)\b/i.test(lower);
    const openFirst = [...tasks].sort((a, b) => {
      if (wantsCompleted) {
        if (a.status === 'done' && b.status !== 'done') return -1;
        if (a.status !== 'done' && b.status === 'done') return 1;
      } else {
        if (a.status === 'done' && b.status !== 'done') return 1;
        if (a.status !== 'done' && b.status === 'done') return -1;
      }
      return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
    });
    const picked = best(
      openFirst,
      (row) => `${row.title} ${row.description}`,
      true,
      asksDestructive ? 14 : asksGoals ? 40 : 12,
      matchesSubject,
    );
    add(
      'Tasks',
      picked.map(({ id, title, status, priority, dueDate, subjectId, estimatedMinutes }) => ({
        id,
        title: clip(title),
        status,
        priority,
        dueDate,
        subjectId,
        estimatedMinutes,
      })),
    );
  }

  if (asksExams) {
    add(
      'Exams',
      best(app.exams, (row) => row.title, true, 6, matchesSubject).map(
        ({ id, title, date, time, subjectId, prepProgress, weightPercent }) => ({
          id,
          title: clip(title),
          date,
          time,
          subjectId,
          prepProgress,
          weightPercent,
        }),
      ),
    );
  }

  if (asksGoals) {
    add(
      'Goals',
      best(app.goals, (row) => row.title, true, 6, matchesSubject).map(
        ({ id, title, current, target, unit, deadline, subjectId, milestones }) => ({
          id,
          title: clip(title),
          current,
          target,
          unit,
          deadline,
          subjectId,
          milestones: milestones?.map(({ id, label, date, done, taskId }) => ({ id, label: clip(label), date, done, taskId })),
        }),
      ),
    );
  }

  if (asksNote) {
    const selected = app.notes.find((note) => note.id === app.selectedNoteId);
    const scopeNotes = scopedSyllabusScope
      ? app.notes.filter((note) => matchesSyllabusScope(note, scopedSubject, scopedSyllabusScope))
      : app.notes;
    const matched = best(
      scopeNotes.filter((note) => note.id !== selected?.id),
      (row) => `${row.title} ${row.tags.join(' ')}`,
      Boolean(scopedSyllabusScope),
      3,
    );
    const notesToSend = [...(selected && (!scopedSyllabusScope || matchesSyllabusScope(selected, scopedSubject, scopedSyllabusScope)) ? [selected] : []), ...matched];
    if (notesToSend.length < 2 && app.notes.length > 0 && !scopedSyllabusScope) {
      for (const note of app.notes) {
        if (!notesToSend.some((n) => n.id === note.id)) {
          notesToSend.push(note);
        }
        if (notesToSend.length >= 3) break;
      }
    }
    add(
      'Notes',
      notesToSend.slice(0, 3).map((note, idx) => {
        const isPrimary = note.id === app.selectedNoteId || idx === 0;
        const contentLimit = isPrimary ? 8000 : 2400;
        const pdfPageLimit = isPrimary ? 6 : 2;
        return {
          id: note.id,
          title: clip(note.title),
          subjectId: note.subjectId,
          syllabusLinks: note.syllabusLinks,
          tags: note.tags.slice(0, 6),
          isSelected: note.id === app.selectedNoteId,
          content:
            note.content.slice(0, contentLimit) ||
            note.pdf?.pages
              ?.slice(0, pdfPageLimit)
              .map((part) => part.text.slice(0, 1200))
              .join('\n') ||
            '',
        };
      }),
    );
  } else if ((asksAnalysisOrAdvice || asksDestructive) && app.notes.length > 0 && !excludedSet.has('notes')) {
    add(
      'Notes Catalog',
      best(app.notes, (row) => row.title, true, asksDestructive ? 10 : 6, matchesSubject).map((note) => ({
        id: note.id,
        title: clip(note.title),
        subjectId: note.subjectId,
        syllabusLinks: note.syllabusLinks,
      })),
    );
  }

  if (asksFlashcards) {
    const deckRows = diag.decksSummary
      .map((d) => ({ summary: d, deck: app.decks.find((deck) => deck.id === d.id) }))
      .sort((a, b) => Number(scopedSubject && b.deck?.subjectId === scopedSubject.id) - Number(scopedSubject && a.deck?.subjectId === scopedSubject.id))
      .slice(0, 8);
    add(
      'Decks',
      deckRows.map(({ summary: d, deck }) => ({
        id: d.id,
        title: clip(d.title),
        syllabusLinks: deck?.syllabusLinks,
        subjectId: deck?.subjectId,
        due: d.due,
        total: d.total,
      })),
    );
  }

  if (asksPractice && practiceScope !== false && visiblePractice.length > 0) {
    add(
      'Practice Tests',
      visiblePractice.map(q => ({
        ...practiceQuizWireMetadata(q,app.subjects,practiceScope),
        topics: [...new Set(q.questions.flatMap(item => typeof item?.topic==='string' && item.topic.trim()
          ? [clip(item.topic)] : []))].slice(0, 4),
      })),
    );
  }

  // Provide subjects when syllabus channel is active OR when another active channel links records by subjectId (and syllabus isn't explicitly excluded)
  const needsSubjectIndex =
    asksSyllabus || (!excludedSet.has('syllabus') && activeChannels.length > 0);
  if (activeSubjects.length > 0 && needsSubjectIndex) {
    const matchedSubjects = scopedSubject
      ? [scopedSubject]
      : best(activeSubjects, (row) => `${row.code} ${row.name}`, true, 8);
    add(
      'Subjects',
      matchedSubjects.map((sub) => {
        const summary = diag.subjectsSummary.find((s) => s.id === sub.id);
        const includeDetail = asksSyllabus || (scopedSubject && sub.id === scopedSubject.id);
        const focusTopics =
          includeDetail || asksAnalysisOrAdvice || asksExams || asksPractice || asksFlashcards
            ? sub.chapters
                .filter((ch) => !isChapterArchived(sub, ch) && (sub.id !== scopedSubject?.id ||
                  ((!options.unitId || ch.unitId === options.unitId) && (!options.chapterId || ch.id === options.chapterId))))
                .flatMap((ch) => ch.topics)
                .filter((tp) => !tp.completed || tp.confidence <= 2)
                .slice(0, 6)
                .map((tp) => tp.title)
            : [];
        return {
          id: sub.id,
          code: sub.code,
          name: clip(sub.name),
          completionPercent: summary?.completionPercent ?? 0,
          ...(!wantedProjection || asksTasks ? { pendingTasks: summary?.pendingTasks ?? 0 } : {}),
          ...(focusTopics.length ? { weakOrPendingTopics: focusTopics } : {}),
          ...(includeDetail
            ? {
                syllabus: groupedChapters(sub)
                  .filter(({ unit }) => !unit.archived && (sub.id !== scopedSubject?.id || !options.unitId || unit.id === options.unitId))
                  .slice(0, 20)
                  .map(({ unit, number, chapters }) => ({
                    id: unit.id,
                    title: clip(stripSyllabusNumberPrefix(unit.title)),
                    number,
                    chapters: chapters
                      .filter((ch) => !ch.archived && (!options.chapterId || sub.id !== scopedSubject?.id || ch.id === options.chapterId))
                      .slice(0, 30)
                      .map((ch) => ({
                        id: ch.id,
                        title: clip(stripSyllabusNumberPrefix(ch.title)),
                        number: chapterNumber(sub, ch.id),
                      })),
                  })),
              }
            : {}),
        };
      }),
    );
  }

  if (asksFocus) {
    if (app.focusTimer.running) {
      const { taskTitle, mode, secondsLeft } = app.focusTimer;
      add('Active Focus', [{ title: clip(taskTitle), mode, secondsLeft }]);
    }
    if (app.focusHistory.length > 0) {
      add(
        'Recent Focus',
        app.focusHistory.slice(0, 5).map((f) => ({
          taskTitle: clip(f.taskTitle, 80),
          subjectId: f.subjectId,
          durationMinutes: f.durationMinutes,
          qualityRating: f.qualityRating,
          completedAt: f.completedAt,
        })),
      );
    }
  }

  const text = sections
    .map(({ name, rows }) => `${name}:\n${rows.map((row) => JSON.stringify(row)).join('\n')}`)
    .join('\n');
  const tokens = Math.ceil(new TextEncoder().encode(text).length / 4);
  return {
    label: sections.length ? `${sections.map((section) => section.name).join(', ')} · ~${tokens} tokens` : 'No workspace records',
    text,
    channels: activeChannels,
    autoChannels,
    explicitChannels: [...includedSet],
  };
}
