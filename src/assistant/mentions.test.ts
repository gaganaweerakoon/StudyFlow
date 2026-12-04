import assert from 'node:assert/strict';
import test from 'node:test';
import type { Subject, TaskItem } from '../types/studyflow';
import {
  buildCanonicalCommandInput,
  buildComposerPopover,
  extractExplicitChannels,
  hasUnresolvedScopeMention,
  normalizeChannelToken,
  removeChannelTokenFromText,
  removeMentionTokenFromText,
  resolveInlineMentions,
} from './mentions';
import { executeReadCommand, parseCommand, resolveCommandScope } from './commands';
import { explicitlyRequestsCalendarAvailability, workspaceContext } from './workspaceContext';

const subjects: Subject[] = [
  {
    id: 'sub-bio',
    code: 'BIO101',
    name: 'Biology',
    instructor: '',
    color: '#10b981',
    icon: 'flask',
    totalHours: 0,
    weeklyTargetHours: 0,
    lastStudied: '',
    nextExamDate: '',
    nextExamTitle: '',
    currentGrade: '',
    targetGrade: '',
    units: [
      { id: 'u1', title: 'Foundations' },
      { id: 'u2', title: 'Genetics' },
    ],
    chapters: [
      { id: 'c1', unitId: 'u1', title: 'Cell Structure', topics: [] },
      { id: 'c2', unitId: 'u2', title: 'Cell Structure', topics: [] },
      { id: 'c3', unitId: 'u2', title: 'DNA Replication', topics: [] },
    ],
  },
  {
    id: 'sub-jp',
    code: 'JP1',
    name: '日本語 会話',
    instructor: '',
    color: '#6366f1',
    icon: 'brain',
    totalHours: 0,
    weeklyTargetHours: 0,
    lastStudied: '',
    nextExamDate: '',
    nextExamTitle: '',
    currentGrade: '',
    targetGrade: '',
    units: [{ id: 'uj1', title: '第一課' }],
    chapters: [{ id: 'cj1', unitId: 'uj1', title: '挨拶', topics: [] }],
  },
];

test('channel mentions normalize aliases and strip cleanly from text', () => {
  assert.equal(normalizeChannelToken('#Tasks'), 'tasks');
  assert.equal(normalizeChannelToken('#todo'), 'tasks');
  assert.equal(normalizeChannelToken('planner'), 'calendar');
  assert.equal(normalizeChannelToken('#deck'), 'flashcards');
  assert.equal(normalizeChannelToken('#unknown-tag'), undefined);

  const raw = 'Review #todo and #goals, plus #unknown-tag';
  assert.deepEqual(extractExplicitChannels(raw), ['tasks', 'goals']);
  assert.equal(removeChannelTokenFromText(raw, 'tasks'), 'Review and #goals, plus #unknown-tag');
});

test('inline @mentions resolve multilingual subjects, chapters, and ignore emails', () => {
  const emailOnly = resolveInlineMentions('Send notes to student@example.edu about #tasks', subjects);
  assert.equal(emailOnly.subject, undefined);
  assert.deepEqual(emailOnly.explicitChannels, ['tasks']);

  const jp = resolveInlineMentions('Summarize @日本語 会話 @挨拶 #notes', subjects);
  assert.equal(jp.subject?.id, 'sub-jp');
  assert.equal(jp.chapter?.id, 'cj1');
  assert.deepEqual(jp.explicitChannels, ['notes']);

  // Duplicate chapter titles report ambiguity unless pinned by stable ID
  const dup = resolveInlineMentions('@Biology @Cell Structure', subjects);
  assert.equal(dup.subject?.id, 'sub-bio');
  assert.equal(dup.chapter, undefined);
  assert.equal(dup.ambiguousChapters?.options.length, 2);

  const pinned = resolveInlineMentions('@Biology @Cell Structure #tasks', subjects, {
    subject: { id: 'sub-bio', label: 'Biology' },
    chapter: { id: 'c2', subjectId: 'sub-bio', label: 'Cell Structure', path: 'Biology / Unit 2 · Genetics / Cell Structure' },
  });
  assert.equal(pinned.chapter?.id, 'c2');
  assert.equal(pinned.ambiguousChapters, undefined);

  const withoutSub = removeMentionTokenFromText('@Biology @DNA Replication help', 'Biology', 'sub-bio');
  assert.equal(withoutSub, '@DNA Replication help');
});

test('canonical command builder converts inline mentions and strips #channels from filter args', () => {
  const built = buildCanonicalCommandInput('/due @Biology #tasks today', subjects);
  assert.deepEqual(built.resolved.explicitChannels, ['tasks']);
  const parsed = parseCommand(built.canonicalPrompt);
  assert.ok(parsed);
  assert.equal(parsed.name, 'due');
  assert.deepEqual(parsed.refs, ['{sub-bio}']);
  assert.equal(parsed.instructions, 'today');
});

test('scope resolution keeps the full hierarchy and limits syllabus results to the requested unit', () => {
  const { canonicalPrompt } = buildCanonicalCommandInput('/syllabus @Biology @Genetics @Cell Structure', subjects);
  const part = parseCommand(canonicalPrompt)!;
  const scope = resolveCommandScope(part, subjects);
  assert.deepEqual(scope.scope, { subjectId: 'sub-bio', unitId: 'u2', chapterId: 'c2' });

  const unitPart = parseCommand(buildCanonicalCommandInput('/syllabus @Biology @Genetics', subjects).canonicalPrompt)!;
  const unit = resolveCommandScope(unitPart, subjects);
  assert.equal(unit.scope?.unitId, 'u2');
  assert.equal(unit.scope?.chapterId, undefined);
  assert.equal(unit.error, undefined);
  if (unit.error) return;
  const result = executeReadCommand(unitPart, unit, { subjects, tasks: [], notes: [], decks: [], quizzes: [], sessions: [] }, '2026-11-29');
  assert.ok('text' in result && result.text.includes('DNA Replication'));
  assert.ok('text' in result && !result.text.includes('Foundations'));

  const stale = buildCanonicalCommandInput('/explain @{sub-bio} @{missing} clarify', subjects);
  assert.ok(resolveCommandScope(parseCommand(stale.canonicalPrompt)!, subjects).error);
});

test('composer popover switches cleanly between /, @subject, @chapter, and #channel at caret', () => {
  const slash = buildComposerPopover({
    draft: '/su',
    cursorIndex: 3,
    subjects,
    resolved: { explicitChannels: [] },
  });
  assert.equal(slash?.mode, 'command');
  assert.ok(slash?.items.some((i) => i.label === '/summarize'));

  const subPop = buildComposerPopover({
    draft: 'Explain @Bi',
    cursorIndex: 11,
    subjects,
    resolved: { explicitChannels: [] },
  });
  assert.equal(subPop?.mode, 'subject');
  assert.equal(subPop?.items[0]?.id, 'sub-bio');

  const subjectDraft = 'Explain @Biology ';
  const resolvedBio = resolveInlineMentions(subjectDraft, subjects);
  const unitPopover = buildComposerPopover({
    draft: subjectDraft, cursorIndex: subjectDraft.length, subjects,
    resolved: resolvedBio, nextScope: 'unit',
  });
  assert.equal(unitPopover?.mode, 'unit');
  assert.deepEqual(unitPopover?.items.map(item => item.id), ['u1', 'u2']);
  assert.equal(unitPopover?.replaceStart, subjectDraft.length);

  const unitDraft = subjectDraft + '@Genetics ';
  const chapterPopover = buildComposerPopover({
    draft: unitDraft, cursorIndex: unitDraft.length, subjects,
    resolved: resolveInlineMentions(unitDraft, subjects), nextScope: 'chapter',
  });
  assert.equal(chapterPopover?.mode, 'chapter');
  assert.deepEqual(chapterPopover?.items.map(item => item.id), ['c2', 'c3']);
  assert.equal(chapterPopover?.canSwitchSubject, true);

  const chPop = buildComposerPopover({
    draft: 'Check my @Biology #go',
    cursorIndex: 21,
    subjects,
    resolved: resolvedBio,
    channelCounts: { goals: 4, tasks: 9 },
  });
  assert.equal(chPop?.mode, 'channel');
  assert.equal(chPop?.items[0]?.channelId, 'goals');
  assert.equal(chPop?.items[0]?.badge, '4');

  // Emails must not open the subject picker
  const emailPop = buildComposerPopover({
    draft: 'Mail teacher@',
    cursorIndex: 13,
    subjects,
    resolved: { explicitChannels: [] },
  });
  assert.equal(emailPop, null);
});

test('workspaceContext auto-detects channels language-neutrally and honors excludedChannels', () => {
  const tasks: TaskItem[] = [
    {
      id: 't1',
      title: 'गणित गृहकार्य',
      dueDate: '2026-11-30',
      status: 'todo',
      subjectId: 'sub-bio',
      dueLabel: '',
      priority: 'high',
      estimatedMinutes: 30,
      description: '',
      subtasks: [],
    },
  ];
  const baseApp = {
    subjects,
    tasks,
    sessions: [],
    exams: [],
    goals: [],
    notes: [],
    selectedNoteId: '',
    decks: [],
    flashcards: [],
    quizzes: [],
    focusHistory: [],
    focusTimer: {
      mode: 'Custom' as const,
      phase: 'focus' as const,
      running: false,
      secondsLeft: 1500,
      totalSeconds: 1500,
      elapsedSeconds: 0,
      subjectId: '',
      taskTitle: '',
      cycleCount: 0,
      miniVisible: false,
      completionModalOpen: false,
      lastCompletedMinutes: 25,
    },
    preferences: {
      name: 'Student',
      email: '',
      major: '',
      dailyGoalHours: 3,
      weeklyGoalHours: 18,
      pomodoroFocusMin: 25,
      pomodoroBreakMin: 5,
      autoStartBreaks: false,
      ambientSound: 'None' as const,
      desktopNotifications: false,
      examReminders: false,
      weeklyDigest: false,
      reducedMotion: false,
      highContrastText: false,
      showFocusStreak: false,
      localBackupAuto: false,
      pipMemory: {},
    },
  };
  const clock = { date: '2026-11-29', time: '10:00', label: '2026-11-29 10:00 (UTC, GMT)' };

  // Language-neutral detection via non-English record title match
  const matched = workspaceContext(baseApp, 'dashboard', 'मुझे गणित गृहकार्य कब पूरा करना है?', clock);
  assert.ok(matched.autoChannels.includes('tasks'));
  assert.ok(matched.channels.includes('tasks'));
  assert.match(matched.text, /गणित गृहकार्य/);

  // Excluding #tasks strips Tasks records AND task counts from overview
  const excluded = workspaceContext(baseApp, 'dashboard', 'Analyze my progress and homework today', clock, {
    excludedChannels: ['tasks'],
  });
  assert.ok(!excluded.channels.includes('tasks'));
  assert.doesNotMatch(excluded.text, /^Tasks:/m);
  assert.doesNotMatch(excluded.text, /openTasksCount/);

  for (const unavailableApp of [
    { ...baseApp, subjects: [] },
    { ...baseApp, subjects: [{ ...subjects[0], archived: true }] },
    { ...baseApp, subjects: [subjects[0], { ...subjects[0] }] },
  ]) {
    const unresolved = workspaceContext(unavailableApp, 'dashboard', 'Analyze my calendar and tasks today', clock, {
      subjectId: 'sub-bio', taskCalendarProjection: { subjectId: 'sub-bio', availabilityRequested: true },
    });
    assert.equal(unresolved.text, '');
    assert.deepEqual(unresolved.channels, []);
  }
});


test('subject-only read pickers never offer a child but still allow editing the first mention', () => {
  for (const name of ['tasks', 'due', 'agenda']) {
    const first = '/' + name + ' @';
    const subjectsMenu = buildComposerPopover({
      draft: first, cursorIndex: first.length, subjects, resolved: resolveInlineMentions(first, subjects),
    });
    assert.equal(subjectsMenu?.mode, 'subject');
    assert.equal(subjectsMenu?.items[0]?.id, 'sub-bio');
    assert.match(subjectsMenu?.subtitle ?? '', /subject only/);

    const selected = '/' + name + ' @Biology ';
    const resolved = resolveInlineMentions(selected, subjects);
    assert.equal(buildComposerPopover({ draft: selected, cursorIndex: selected.length, subjects,
      resolved, nextScope: 'unit', nextScopeStart: selected.length }), null);
    const child = selected + '@Gen';
    assert.equal(buildComposerPopover({ draft: child, cursorIndex: child.length, subjects,
      resolved: resolveInlineMentions(child, subjects) }), null);

    const firstMention = buildComposerPopover({
      draft: selected, cursorIndex: ('/' + name + ' @Bio').length, subjects, resolved,
    });
    assert.equal(firstMention?.mode, 'subject');
    assert.equal(firstMention?.items[0]?.id, 'sub-bio');
  }
});

test('subject-scope coverage distinguishes recognized selectors, unresolved selectors and email', () => {
  const unresolved = (text: string) => hasUnresolvedScopeMention(text, resolveInlineMentions(text, subjects));
  for (const text of ['@Biology?', '@"日本語 会話" help', 'See user@example.org', '@', '@Biology @Genetics']) {
    assert.equal(unresolved(text), false, text);
  }
  for (const text of ['@{removed}', '@NotASubject', '@Biology @日本語 会話', '@Biology @Biology']) {
    assert.equal(unresolved(text), true, text);
  }
});

test('scoped availability has a narrowly explicit opt-in, not incidental or negated phrases', () => {
  for (const request of ['Find free time today', 'When am I free?', 'Overview, and check my calendar availability']) {
    assert.equal(explicitlyRequestsCalendarAvailability(request), true, request);
  }
  for (const request of ["Don't show free time", 'I use my free time to study', 'What makes an open slot?', 'No free time please']) {
    assert.equal(explicitlyRequestsCalendarAvailability(request), false, request);
  }
});
