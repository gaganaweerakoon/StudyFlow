import assert from 'node:assert/strict';
import test from 'node:test';
import type { Subject } from '../types/studyflow';
import { executeReadCommand, parseCommand, resolveCommandScope, scopeReferences } from './commands';
import { buildCanonicalCommandInput, resolveInlineMentions } from './mentions';
import { resolveSubjectReference, subjectMatchesAliasQuery } from './subjectAliases';
import {
  isScopeTurnCommitValid,
  resolveConversationTurnScope,
  resolveLastReadScope,
  validateStructuredScopeIntent,
  type ConversationScopeBoundary,
  type ScopeMessageLike,
  type ScopeTurnGuardSnapshot,
} from './conversationScope';
import { interpretTurn } from './turnMeaning';

const combinedMaths: Subject = {
  id: 'sub-cmaths',
  code: '',
  name: 'සංයුක්ත ගණිතය',
  instructor: '',
  color: '#2563eb',
  icon: 'sigma',
  totalHours: 0,
  weeklyTargetHours: 6,
  lastStudied: '',
  nextExamDate: '',
  nextExamTitle: '',
  currentGrade: '',
  targetGrade: '',
  units: [{ id: 'unit-calc', title: 'කලනය' }],
  chapters: [{ id: 'ch-int', unitId: 'unit-calc', title: 'අනුකලනය', topics: [] }],
};

const physics: Subject = {
  id: 'sub-phys',
  code: '',
  name: 'භෞතික විද්‍යාව',
  instructor: '',
  color: '#7c3aed',
  icon: 'brain',
  totalHours: 0,
  weeklyTargetHours: 6,
  lastStudied: '',
  nextExamDate: '',
  nextExamTitle: '',
  currentGrade: '',
  targetGrade: '',
  units: [{ id: 'unit-mech', title: 'යාන්ත්‍ර විද්‍යාව' }],
  chapters: [{ id: 'ch-kin', unitId: 'unit-mech', title: 'චලිතය', topics: [] }],
};

const chemistry: Subject = {
  id: 'chem',
  code: 'CHEM',
  name: 'Chemistry',
  instructor: '',
  color: '#059669',
  icon: 'flask',
  totalHours: 0,
  weeklyTargetHours: 5,
  lastStudied: '',
  nextExamDate: '',
  nextExamTitle: '',
  currentGrade: '',
  targetGrade: '',
  units: [{ id: 'redox', title: 'Redox' }],
  chapters: [{ id: 'calculations', unitId: 'redox', title: 'Chemical Calculations', topics: [] }],
};

const subjects = [combinedMaths, physics, chemistry];

test('subjectAliases resolves English aliases to unique Sinhala-only subjects by stable ID and fails closed on ambiguity', () => {
  const physMatch = resolveSubjectReference('Physics', subjects);
  assert.equal(physMatch.kind, 'matched');
  assert.equal(physMatch.subject.id, physics.id);

  const comMathsMatch = resolveSubjectReference('com maths', subjects);
  assert.equal(comMathsMatch.kind, 'matched');
  assert.equal(comMathsMatch.subject.id, combinedMaths.id);

  const combinedMatch = resolveSubjectReference('Combined Maths', subjects);
  assert.equal(combinedMatch.kind, 'matched');
  assert.equal(combinedMatch.subject.id, combinedMaths.id);

  assert.equal(subjectMatchesAliasQuery(physics, 'phys'), true);
  assert.equal(subjectMatchesAliasQuery(combinedMaths, 'com m'), true);

  // Separate Mathematics subject must not collide with Combined Maths.
  const generalMaths: Subject = { ...combinedMaths, id: 'sub-maths', name: 'ගණිතය' };
  const distinctCom = resolveSubjectReference('com maths', [...subjects, generalMaths]);
  assert.equal(distinctCom.kind, 'matched');
  assert.equal(distinctCom.subject.id, combinedMaths.id);
  const distinctGen = resolveSubjectReference('Maths', [...subjects, generalMaths]);
  assert.equal(distinctGen.kind, 'matched');
  assert.equal(distinctGen.subject.id, generalMaths.id);

  // Duplicate Physics subjects must fail closed as ambiguous.
  const physicsPaper2: Subject = { ...physics, id: 'sub-phys-2', name: 'Physics Paper 2' };
  const ambiguous = resolveSubjectReference('Physics', [...subjects, physicsPaper2]);
  assert.equal(ambiguous.kind, 'ambiguous');
  assert.deepEqual(
    ambiguous.candidates.map((s) => s.id),
    [physics.id, physicsPaper2.id],
  );

  // Inline @Physics resolves uniquely to stable ID and sets ambiguousSubjects when ambiguous.
  const inlineUnique = resolveInlineMentions('/tasks @Physics', subjects);
  assert.equal(inlineUnique.subject?.id, physics.id);
  const canonical = buildCanonicalCommandInput('/tasks @Physics', subjects);
  assert.equal(canonical.canonicalPrompt, '/tasks @{sub-phys}');

  const inlineAmbiguous = resolveInlineMentions('Explain @Physics kinematics', [...subjects, physicsPaper2]);
  assert.equal(inlineAmbiguous.subject, undefined);
  assert.equal(inlineAmbiguous.ambiguousSubjects?.query, 'Physics');
  assert.equal(inlineAmbiguous.ambiguousSubjects?.options.length, 2);

  // Command scope resolution fails closed with disambiguation error on ambiguous ref.
  const cmdAmbiguous = resolveCommandScope(
    { name: 'agenda', refs: ['Physics'], instructions: '' },
    [...subjects, physicsPaper2],
  );
  assert.ok(cmdAmbiguous.error);
  assert.match(cmdAmbiguous.error, /Multiple subjects match/);
});

test('explicit ambiguous inline alias asks once and never falls back to older Combined Maths scope', () => {
  const physicsPaper2: Subject = { ...physics, id: 'sub-phys-2', name: 'Physics Paper 2' };
  const allSubjects = [...subjects, physicsPaper2];
  const history: ScopeMessageLike[] = [
    {
      id: 'u1',
      role: 'user',
      text: '/tasks @සංයුක්ත ගණිතය',
      turnContext: { scope: { subjectId: combinedMaths.id } },
    },
    {
      id: 'a1',
      role: 'assistant',
      text: 'Tasks · all · සංයුක්ත ගණිතය · 1',
      readScope: { name: 'tasks', refs: scopeReferences({ subjectId: combinedMaths.id }), instructions: '' },
    },
  ];
  const inline = resolveInlineMentions('Check @Physics deadlines', allSubjects);
  const resolved = resolveConversationTurnScope({
    baseMessages: history,
    subjects: allSubjects,
    includeWorkspace: true,
    excludedChannels: [],
    inline,
  });
  assert.equal(resolved.status, 'ambiguous');
  assert.equal(resolved.scope, undefined);
  assert.equal(resolved.selection, undefined);
  assert.ok(resolved.error);
  assert.equal(resolved.ambiguousSubjects?.options.length, 2);
});

test('persisted Clear marker is distinct from transient one-turn Skip and unset scope, and blocks stale lastRead', () => {
  // 1. Unset (absence of scope)
  const unset = resolveConversationTurnScope({
    baseMessages: [],
    subjects,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(unset.status, 'none');
  assert.equal(unset.scope, undefined);

  // 2. Active Combined Maths scope with child unit/chapter and overdue readScope
  const history: ScopeMessageLike[] = [
    {
      id: 'u1',
      role: 'user',
      text: '/due @සංයුක්ත ගණිතය overdue',
      turnContext: {
        scope: { subjectId: combinedMaths.id, unitId: 'unit-calc', chapterId: 'ch-int' },
      },
    },
    {
      id: 'a1',
      role: 'assistant',
      text: 'Open tasks · Overdue · සංයුක්ත ගණිතය · 1',
      readScope: {
        name: 'due',
        refs: scopeReferences({ subjectId: combinedMaths.id, unitId: 'unit-calc', chapterId: 'ch-int' }),
        instructions: 'overdue',
      },
    },
  ];

  const active = resolveConversationTurnScope({
    baseMessages: history,
    subjects,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(active.status, 'active');
  assert.equal(active.scope?.subjectId, combinedMaths.id);
  assert.equal(active.scope?.unitId, 'unit-calc');
  assert.equal(active.scope?.chapterId, 'ch-int');
  assert.equal(resolveLastReadScope(history, undefined, false, [])?.instructions, 'overdue');

  // 3. Transient one-turn Skip bypasses scope & lastRead for this turn only; next turn returns to Combined Maths
  const skipped = resolveConversationTurnScope({
    baseMessages: history,
    subjects,
    includeWorkspace: true,
    excludedChannels: [],
    skipScopeForTurn: true,
  });
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.scope, undefined);
  assert.equal(skipped.skippedSelection?.subject?.id, combinedMaths.id);
  assert.equal(resolveLastReadScope(history, undefined, true, []), undefined);

  const afterSkipTurn = resolveConversationTurnScope({
    baseMessages: [
      ...history,
      { id: 'u2', role: 'user', text: 'General question', turnContext: { scopeSkipped: true } },
      { id: 'a2', role: 'assistant', text: 'General answer' },
    ],
    subjects,
    includeWorkspace: true,
    excludedChannels: [],
    skipScopeForTurn: false,
  });
  assert.equal(afterSkipTurn.status, 'active');
  assert.equal(afterSkipTurn.scope?.subjectId, combinedMaths.id);

  // 4. Persisted Clear boundary blocks fallback and clears stale lastRead filters/children
  const clearBoundary: ConversationScopeBoundary = { afterMessageId: 'a1', clearedAt: 1000 };
  const cleared = resolveConversationTurnScope({
    baseMessages: history,
    subjects,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(cleared.status, 'cleared');
  assert.equal(cleared.scope, undefined);
  assert.equal(cleared.selection, undefined);
  assert.equal(resolveLastReadScope(history, clearBoundary, false, []), undefined);
});

test('immutable Clear boundary is never crossed when newer Physics switch is archived, deleted, truncated, or anchor missing', () => {
  const clearBoundary: ConversationScopeBoundary = { afterMessageId: 'clear-reply', clearedAt: 2000 };
  const messagesWithPhysics: ScopeMessageLike[] = [
    {
      id: 'u1',
      role: 'user',
      text: '/tasks @සංයුක්ත ගණිතය',
      turnContext: { scope: { subjectId: combinedMaths.id, unitId: 'unit-calc' } },
    },
    {
      id: 'a1',
      role: 'assistant',
      text: 'Maths tasks',
      readScope: {
        name: 'due',
        refs: scopeReferences({ subjectId: combinedMaths.id, unitId: 'unit-calc' }),
        instructions: 'overdue',
      },
    },
    { id: 'clear-user', role: 'user', text: 'Clear the subject context', scopeClearBoundary: true },
    { id: 'clear-reply', role: 'assistant', text: 'Cleared', scopeClearBoundary: true },
    {
      id: 'u-phys',
      role: 'user',
      text: '/agenda @Physics',
      turnContext: { scope: { subjectId: physics.id } },
    },
    {
      id: 'a-phys',
      role: 'assistant',
      text: 'Physics agenda',
      readScope: { name: 'agenda', refs: scopeReferences({ subjectId: physics.id }), instructions: '' },
    },
  ];

  // Newer Physics wins while active & valid
  const activePhys = resolveConversationTurnScope({
    baseMessages: messagesWithPhysics,
    subjects,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(activePhys.status, 'active');
  assert.equal(activePhys.scope?.subjectId, physics.id);

  // (a) Physics archived -> must stay 'cleared', NEVER resurrect Combined Maths
  const archivedSubjects = [combinedMaths, { ...physics, archived: true }, chemistry];
  const afterArchive = resolveConversationTurnScope({
    baseMessages: messagesWithPhysics,
    subjects: archivedSubjects,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(afterArchive.status, 'cleared');
  assert.equal(afterArchive.scope, undefined);

  // (b) Physics deleted -> must stay 'cleared', NEVER resurrect Combined Maths
  const withoutPhysics = [combinedMaths, chemistry];
  const afterDelete = resolveConversationTurnScope({
    baseMessages: messagesWithPhysics,
    subjects: withoutPhysics,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(afterDelete.status, 'cleared');
  assert.equal(afterDelete.scope, undefined);

  // (c) Physics turns truncated back to clear boundary -> stays 'cleared' and no stale pre-clear lastRead
  const truncatedToClear = messagesWithPhysics.slice(0, 4);
  const afterTruncate = resolveConversationTurnScope({
    baseMessages: truncatedToClear,
    subjects,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(afterTruncate.status, 'cleared');
  assert.equal(afterTruncate.scope, undefined);
  assert.equal(resolveLastReadScope(truncatedToClear, clearBoundary, false, []), undefined);

  // (d) Conversation clear anchor missing from live history -> fail closed ('cleared'), NEVER cross to older Combined Maths
  const missingAnchorMessages = messagesWithPhysics.slice(0, 2); // anchor 'clear-reply' missing
  const afterMissingAnchor = resolveConversationTurnScope({
    baseMessages: missingAnchorMessages,
    subjects,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
  });
  assert.equal(afterMissingAnchor.status, 'cleared');
  assert.equal(afterMissingAnchor.scope, undefined);
  assert.equal(resolveLastReadScope(missingAnchorMessages, clearBoundary, false, []), undefined);
});

test('older Retry / Regenerate snapshots remain chronology-specific and independent of later Clears and Physics switches', () => {
  const clearBoundary: ConversationScopeBoundary = { afterMessageId: 'clear-reply', clearedAt: 3000 };
  const earlierBase: ScopeMessageLike[] = [
    { id: 'u0', role: 'user', text: 'Schedule Chemistry lesson' },
    { id: 'a0', role: 'assistant', text: 'Scheduled.' },
  ];

  // Saved PDF turn originally had Chemistry scope snapshotted in turnContext
  const snapshotResolved = resolveConversationTurnScope({
    baseMessages: earlierBase,
    subjects,
    scopeClearBoundary: clearBoundary,
    includeWorkspace: true,
    excludedChannels: [],
    turnContextSnapshot: { scope: { subjectId: chemistry.id, unitId: 'redox' } },
    isHistoricalSnapshot: true,
  });
  assert.equal(snapshotResolved.status, 'snapshot');
  assert.equal(snapshotResolved.scope?.subjectId, chemistry.id);
  assert.equal(snapshotResolved.scope?.unitId, 'redox');

  // Legacy historical regeneration without turnContext: later clearBoundary (not in earlierBase) must not wipe earlier chronology
  const preClearBase: ScopeMessageLike[] = [
    {
      id: 'u1',
      role: 'user',
      text: '/tasks @සංයුක්ත ගණිතය',
      turnContext: { scope: { subjectId: combinedMaths.id } },
    },
    { id: 'a1', role: 'assistant', text: 'Tasks listed' },
  ];
  const legacyHistorical = resolveConversationTurnScope({
    baseMessages: preClearBase,
    subjects,
    scopeClearBoundary: clearBoundary, // recorded AFTER preClearBase
    includeWorkspace: true,
    excludedChannels: [],
    isHistoricalSnapshot: true,
  });
  assert.equal(legacyHistorical.status, 'active');
  assert.equal(legacyHistorical.scope?.subjectId, combinedMaths.id);
});

test('validateStructuredScopeIntent handles English, Sinhala, third-language, and mixed phrasing via stable subject IDs and fails closed on mismatch, ambiguity, and unsafe turns', () => {
  // 1. Standalone clear_all in English, Sinhala, Japanese (third language), and Singlish (mixed)
  for (const text of [
    'Clear the subject context',
    'Stop focusing on this subject',
    'මෙම විෂය සන්දර්භය ඉවත් කරන්න',
    'もうこの科目の絞り込みを解除して',
    'subject filter eka ain karanna',
  ]) {
    const res = validateStructuredScopeIntent({
      rawText: text,
      scopeIntent: { action: 'clear_all' },
      subjects,
      currentActiveSubjectId: combinedMaths.id,
    });
    assert.deepEqual(res, { kind: 'clear', action: 'clear_all' }, `Expected clear_all for: ${text}`);
  }

  // 2. Named drop_subject across English ("com maths"), Sinhala, Spanish (with subjectEnglish), and mixed phrasing
  const dropCases = [
    {
      rawText: 'I am not asking about com maths anymore',
      scopeIntent: { action: 'drop_subject' as const, subject: 'com maths' },
    },
    {
      rawText: "I'm not asking about com maths anymore",
      scopeIntent: { action: 'drop_subject' as const, subject: 'com maths' },
    },
    {
      rawText: 'මම දැන් සංයුක්ත ගණිතය ගැන අහන්නේ නෑ',
      scopeIntent: { action: 'drop_subject' as const, subject: 'සංයුක්ත ගණිතය' },
    },
    {
      rawText: 'Ya no pregunto sobre matemáticas combinadas',
      scopeIntent: {
        action: 'drop_subject' as const,
        subject: 'matemáticas combinadas',
        subjectEnglish: 'Combined Mathematics',
      },
    },
    {
      rawText: 'com maths filter eka dan epa',
      scopeIntent: { action: 'drop_subject' as const, subject: 'com maths' },
    },
  ];
  for (const item of dropCases) {
    const res = validateStructuredScopeIntent({
      rawText: item.rawText,
      scopeIntent: item.scopeIntent,
      subjects,
      currentActiveSubjectId: combinedMaths.id,
    });
    assert.equal(res.kind, 'clear', `Expected drop_subject clear for: ${item.rawText}`);
    if (res.kind === 'clear') {
      assert.equal(res.action, 'drop_subject');
      assert.equal(res.matchedSubject?.id, combinedMaths.id);
    }
  }

  // 3. Mismatched subject, unknown subject, or no active scope -> NO clear, NO silent scope mutation
  assert.equal(
    validateStructuredScopeIntent({
      rawText: 'I am not asking about Physics anymore',
      scopeIntent: { action: 'drop_subject', subject: 'Physics' },
      subjects,
      currentActiveSubjectId: combinedMaths.id,
    }).kind,
    'none',
  );
  assert.equal(
    validateStructuredScopeIntent({
      rawText: 'I am not asking about com maths anymore',
      scopeIntent: { action: 'drop_subject', subject: 'com maths' },
      subjects,
      currentActiveSubjectId: undefined,
    }).kind,
    'none',
  );
  assert.equal(
    validateStructuredScopeIntent({
      rawText: 'I am not asking about Geography anymore',
      scopeIntent: { action: 'drop_subject', subject: 'Geography' },
      subjects,
      currentActiveSubjectId: combinedMaths.id,
    }).kind,
    'none',
  );

  // 4. Ambiguous drop_subject (both primary and English fallback) fails closed and asks once
  const physicsPaper2: Subject = { ...physics, id: 'sub-phys-2', name: 'Physics Paper 2' };
  const ambiguousPrimary = validateStructuredScopeIntent({
    rawText: 'I am not asking about Physics anymore',
    scopeIntent: { action: 'drop_subject', subject: 'Physics' },
    subjects: [...subjects, physicsPaper2],
    currentActiveSubjectId: physics.id,
  });
  assert.equal(ambiguousPrimary.kind, 'ambiguous');
  if (ambiguousPrimary.kind === 'ambiguous') {
    assert.equal(ambiguousPrimary.candidates.length, 2);
  }
  const ambiguousThirdLang = validateStructuredScopeIntent({
    rawText: 'Ya no pregunto sobre física',
    scopeIntent: { action: 'drop_subject', subject: 'física', subjectEnglish: 'Physics' },
    subjects: [...subjects, physicsPaper2],
    currentActiveSubjectId: physics.id,
  });
  assert.equal(ambiguousThirdLang.kind, 'ambiguous');

  // 5. Structural & eligibility defense-in-depth rejects quotes, questions, multiline, attachments, replays, clarifications, and competing intents
  const rejectedInputs = [
    'How do I clear the subject context?',
    '¿Puedo borrar el contexto de la materia?',
    '科目フィルターを解除できますか？',
    '"Clear the subject context"',
    "He said 'clear the subject context'",
    'Line 1\nClear the subject context',
    '/tasks @Physics',
    'Check @Physics deadlines',
    'x'.repeat(205),
  ];
  for (const badText of rejectedInputs) {
    assert.equal(
      validateStructuredScopeIntent({
        rawText: badText,
        scopeIntent: { action: 'clear_all' },
        subjects,
        currentActiveSubjectId: combinedMaths.id,
      }).kind,
      'none',
      `Must reject structurally unsafe utterance: ${badText}`,
    );
  }

  for (const flag of [
    { hasCommand: true },
    { generateImage: true },
    { readOnly: true },
    { regenerating: true },
    { isHistoricalSnapshot: true },
    { hasAttachments: true },
    { hasSourceNote: true },
    { hasClarification: true },
    { hasInlineScopeOrChannel: true },
    { hasCompetingMeaning: true },
  ]) {
    assert.equal(
      validateStructuredScopeIntent({
        rawText: 'Clear the subject context',
        scopeIntent: { action: 'clear_all' },
        subjects,
        currentActiveSubjectId: combinedMaths.id,
        ...flag,
      }).kind,
      'none',
      `Must reject when ${JSON.stringify(flag)} is set`,
    );
  }

  // 6. End-to-end local /agenda verification: scoped Maths -> clear -> unscoped Maths+Physics -> explicit Physics switch -> Physics only
  const today = '2026-11-29';
  const workspace = {
    subjects,
    sessions: [
      { id: 's-m', title: 'Maths Session', date: today, dayIndex: 0, startHour: 9, durationHours: 1, subjectId: combinedMaths.id, status: 'upcoming' as const },
      { id: 's-p', title: 'Physics Session', date: today, dayIndex: 0, startHour: 11, durationHours: 1, subjectId: physics.id, status: 'upcoming' as const },
    ],
    tasks: [
      { id: 't-m', title: 'Maths Deadline', dueDate: today, status: 'todo' as const, subjectId: combinedMaths.id, dueLabel: '', priority: 'medium' as const, estimatedMinutes: 30, description: '', subtasks: [] },
      { id: 't-p', title: 'Physics Deadline', dueDate: today, status: 'todo' as const, subjectId: physics.id, dueLabel: '', priority: 'medium' as const, estimatedMinutes: 30, description: '', subtasks: [] },
    ],
    notes: [],
    decks: [],
    quizzes: [],
  };

  const bareAgenda = parseCommand('/agenda')!;
  const scopedMaths = resolveCommandScope({ ...bareAgenda, refs: scopeReferences({ subjectId: combinedMaths.id }) }, subjects);
  assert.ok(scopedMaths.error === undefined);
  const mathsAgenda = executeReadCommand(bareAgenda, scopedMaths, workspace, today);
  assert.ok('text' in mathsAgenda);
  assert.match(mathsAgenda.text, /Maths Session/);
  assert.match(mathsAgenda.text, /Maths Deadline/);
  assert.doesNotMatch(mathsAgenda.text, /Physics Session/);
  assert.doesNotMatch(mathsAgenda.text, /Physics Deadline/);

  const unscoped = resolveCommandScope(bareAgenda, subjects);
  assert.ok(unscoped.error === undefined);
  const allAgenda = executeReadCommand(bareAgenda, unscoped, workspace, today);
  assert.ok('text' in allAgenda);
  assert.match(allAgenda.text, /Maths Session/);
  assert.match(allAgenda.text, /Maths Deadline/);
  assert.match(allAgenda.text, /Physics Session/);
  assert.match(allAgenda.text, /Physics Deadline/);

  const physicsSwitch = resolveCommandScope({ ...bareAgenda, refs: ['Physics'] }, subjects);
  assert.ok(physicsSwitch.error === undefined);
  assert.equal(physicsSwitch.subject?.id, physics.id);
  const physAgenda = executeReadCommand(bareAgenda, physicsSwitch, workspace, today);
  assert.ok('text' in physAgenda);
  assert.match(physAgenda.text, /Physics Session/);
  assert.match(physAgenda.text, /Physics Deadline/);
  assert.doesNotMatch(physAgenda.text, /Maths Session/);
  assert.doesNotMatch(physAgenda.text, /Maths Deadline/);
});

test('deferred classifier response after switching away and back cannot commit a stale scope change (epoch + request identity race)', async () => {
  let activeChatId = 'chat-A';
  let scopeEpoch = 10;
  let currentRequestSeq = 1;
  let committedClear = false;

  const captured: ScopeTurnGuardSnapshot = {
    requestId: currentRequestSeq,
    chatId: 'chat-A',
    epoch: scopeEpoch,
    baseLength: 2,
    tailId: 'a1',
    boundaryAfterId: null,
    boundaryClearedAt: null,
  };

  // Start a deferred turn_intent classification in Chat A
  let releaseClassifier!: () => void;
  const deferredGate = new Promise<void>((resolve) => {
    releaseClassifier = resolve;
  });

  const pendingMeaning = interpretTurn(
    'I am not asking about com maths anymore',
    { provider: 'gemini', model: 'test' },
    async function* () {
      await deferredGate;
      yield {
        type: 'text',
        text: JSON.stringify({
          routingText: 'I am not asking about com maths anymore',
          explicitWrite: false,
          detailed: false,
          reminder: 'none',
          scopeIntent: { action: 'drop_subject', subject: 'com maths' },
        }),
      };
      yield { type: 'done' };
    },
    '2026-11-29 10:00',
    undefined,
    '/agenda @සංයුක්ත ගණිතය',
    { allowScopeIntent: true },
  );

  // While classifier is still in flight, user switches away to Chat B and back to Chat A!
  activeChatId = 'chat-B';
  scopeEpoch += 1;
  activeChatId = 'chat-A';
  scopeEpoch += 1;

  releaseClassifier();
  const meaning = await pendingMeaning;
  assert.deepEqual(meaning.scopeIntent, { action: 'drop_subject', subject: 'com maths' });

  // Even though activeChatId, baseLength, tailId, and boundary match Chat A again,
  // the monotonic epoch advanced on switch-away-and-back -> must NOT commit stale scope clear!
  const canCommitAfterSwitchBack = isScopeTurnCommitValid(captured, {
    aborted: false,
    isCurrentRequest: currentRequestSeq === captured.requestId,
    activeChatId,
    epoch: scopeEpoch,
    baseLength: 2,
    tailId: 'a1',
    boundaryAfterId: null,
    boundaryClearedAt: null,
  });
  assert.equal(canCommitAfterSwitchBack, false);
  if (canCommitAfterSwitchBack) committedClear = true;
  assert.equal(committedClear, false);

  // Superseded request ID (even if epoch were unchanged) must also be rejected
  currentRequestSeq = 2;
  assert.equal(
    isScopeTurnCommitValid(captured, {
      aborted: false,
      isCurrentRequest: currentRequestSeq === captured.requestId,
      activeChatId: 'chat-A',
      epoch: captured.epoch,
      baseLength: 2,
      tailId: 'a1',
      boundaryAfterId: null,
      boundaryClearedAt: null,
    }),
    false,
  );

  // Matching request identity, epoch, active chat, and unchanged turn snapshot IS allowed to commit
  assert.equal(
    isScopeTurnCommitValid(captured, {
      aborted: false,
      isCurrentRequest: true,
      activeChatId: 'chat-A',
      epoch: captured.epoch,
      baseLength: 2,
      tailId: 'a1',
      boundaryAfterId: null,
      boundaryClearedAt: null,
    }),
    true,
  );
});

test('restricted reads stop at a remembered unit/chapter instead of displaying older broad rows', () => {
  const older:ScopeMessageLike={id:'older-subject',role:'user',text:'Earlier Physics',turnContext:{scope:{subjectId:physics.id}}};
  const narrowChoices=[
    {subjectId:combinedMaths.id,unitId:'unit-calc'},
    {subjectId:combinedMaths.id,unitId:'unit-calc',chapterId:'ch-int'},
    {subjectId:combinedMaths.id,unitId:'removed-unit',chapterId:'removed-chapter'},
  ];
  for (const scope of narrowChoices) {
    const recent:ScopeMessageLike={id:'remembered-child',role:'user',text:'Captured syllabus selection',turnContext:{scope}};
    const options={baseMessages:[older,recent],subjects,includeWorkspace:true,excludedChannels:[],commandAllowsScope:true};
    for (const name of ['agenda','due','tasks']) {
      const command=parseCommand('/'+name)!;
      const inherited=resolveConversationTurnScope({...options,command});
      assert.equal(inherited.status,'ambiguous');
      assert.equal(inherited.selection,undefined);
      assert.match(inherited.error??'',/Choose only a subject from the @ picker/u);
      const legacy:ScopeMessageLike={id:recent.id,role:'user',text:recent.text,
        commandInput:'/syllabus '+scopeReferences(scope).map(ref=>'@'+ref).join(' ')};
      assert.equal(resolveConversationTurnScope({...options,baseMessages:[older,legacy],command}).status,'ambiguous');
      assert.equal(resolveConversationTurnScope({...options,command,turnContextSnapshot:{scope}}).status,'ambiguous');
      const cleared=resolveConversationTurnScope({...options,command,scopeClearBoundary:{afterMessageId:recent.id}});
      assert.equal(cleared.status,'cleared');
      assert.equal(cleared.selection,undefined);
      const skipped=resolveConversationTurnScope({...options,command,skipScopeForTurn:true});
      assert.equal(skipped.status,'skipped');
      assert.equal(skipped.selection,undefined);
      const explicit=resolveConversationTurnScope({...options,command:{...command,refs:scopeReferences({subjectId:physics.id})}});
      assert.equal(explicit.status,'explicit');
      assert.equal(explicit.selection?.scope.subjectId,physics.id);
    }
    const unrelated=resolveConversationTurnScope({...options,command:parseCommand('/syllabus')!});
    assert.equal(unrelated.status,'active');
  }
});

test('outbound-only strict scope refuses stale latest scope and cannot fall back to an older subject', () => {
  const subjectsWithArchived = [combinedMaths, { ...physics, archived: true }];
  const baseMessages: ScopeMessageLike[] = [
    { id: 'old', role: 'user', text: '@Maths', turnContext: { scope: { subjectId: combinedMaths.id } } },
    { id: 'stale', role: 'user', text: '@Physics', turnContext: { scope: { subjectId: physics.id } } },
  ];
  const params = { baseMessages, subjects: subjectsWithArchived, includeWorkspace: true, excludedChannels: [] };
  assert.equal(resolveConversationTurnScope(params).scope?.subjectId, combinedMaths.id);
  const strict = { ...params, rejectStaleScope: true };
  const stale = resolveConversationTurnScope(strict);
  assert.equal(stale.status, 'ambiguous');
  assert.equal(stale.scope, undefined);
  assert.equal(resolveConversationTurnScope({ ...strict, skipScopeForTurn: true }).scope, undefined);
  assert.equal(resolveConversationTurnScope({
    ...strict, scopeClearBoundary: { afterMessageId: 'stale' },
  }).status, 'cleared');
  assert.equal(resolveConversationTurnScope({
    ...strict, turnContextSnapshot: { scope: { subjectId: physics.id } }, isHistoricalSnapshot: true,
  }).status, 'ambiguous');
  const ref = scopeReferences({ subjectId: physics.id })[0];
  assert.equal(resolveConversationTurnScope({
    ...strict, baseMessages: [baseMessages[0], { id: 'legacy', role: 'user', text: '@Physics', commandInput: '/tasks @' + ref }],
  }).status, 'ambiguous');
});

test('canonical local task and agenda reads refuse unavailable remembered scope, even with context excluded', () => {
  const decoy: ScopeMessageLike = {
    id: 'older', role: 'user', text: '/tasks @Maths', turnContext: { scope: { subjectId: combinedMaths.id } },
  };
  const latest: ScopeMessageLike = {
    id: 'physics-remembered', role: 'user', text: '@Physics', turnContext: { scope: { subjectId: physics.id } },
  };
  const archived = { ...physics, archived: true };
  for (const name of ['tasks', 'due', 'agenda']) {
    const command = parseCommand('/' + name)!;
    for (const current of [[combinedMaths, archived], [combinedMaths], [combinedMaths, { ...physics, id: 'replacement-physics' }]]) {
      for (const baseMessages of [[decoy,latest], [latest], [decoy, {
        ...latest, turnContext: { scope: { subjectId: physics.id, unitId: 'unit-mech' } },
      }], [decoy,{
        ...latest, turnContext: undefined, commandInput: '/tasks @{sub-phys}',
      }]]) {
        const input = { baseMessages, subjects: current, command, includeWorkspace: true, excludedChannels: [] };
        for (const mode of [input, { ...input, includeWorkspace: false }, { ...input, excludedChannels: ['syllabus' as const] }]) {
          const unavailable = resolveConversationTurnScope(mode);
          assert.equal(unavailable.status, 'ambiguous');
          assert.equal(unavailable.unavailableRememberedScope, true);
          assert.equal(unavailable.selection, undefined);
          assert.match(unavailable.error ?? '', /Choose a current subject with @/u);
          const skipped = resolveConversationTurnScope({ ...mode, skipScopeForTurn: true });
          assert.equal(skipped.status, 'skipped');
          assert.equal(skipped.unavailableRememberedScope, true);
          assert.equal(skipped.skippedSelection, undefined);
          assert.equal(resolveConversationTurnScope({
            ...mode, command: parseCommand('/' + name + ' @{sub-cmaths}'),
          }).selection?.subject?.id, combinedMaths.id);
          assert.equal(resolveConversationTurnScope({
            ...mode, scopeClearBoundary: { afterMessageId: latest.id },
          }).unavailableRememberedScope, undefined);
        }
      }
    }
  }
});

test('valid disabled scopes and other command paths preserve existing behavior; stale local retry snapshot fails closed', () => {
  const input = {
    baseMessages: [
      { id:'old', role:'user' as const, text:'@Maths', turnContext:{scope:{subjectId:combinedMaths.id}} },
      { id:'latest', role:'user' as const, text:'@Physics', turnContext:{scope:{subjectId:physics.id}} },
    ],
    subjects, includeWorkspace: false, excludedChannels: [],
  };
  assert.equal(resolveConversationTurnScope({ ...input, command: parseCommand('/tasks') }).status, 'none');
  assert.equal(resolveConversationTurnScope({
    ...input, includeWorkspace: true, excludedChannels: ['syllabus'], command: parseCommand('/due'),
  }).status, 'none');
  assert.equal(resolveConversationTurnScope({
    ...input, includeWorkspace: true, command: parseCommand('/agenda'),
  }).scope?.subjectId, physics.id);
  const current = { ...input, includeWorkspace: true, subjects: [combinedMaths] };
  for (const draft of ['', 'ordinary text', '/plan', '/explain', '/syllabus']) {
    assert.equal(resolveConversationTurnScope({ ...current, command: parseCommand(draft) }).scope?.subjectId, combinedMaths.id);
  }
  const staleSnapshot = {
    ...current, includeWorkspace: false, command: parseCommand('/tasks'),
    turnContextSnapshot: { scope: { subjectId: physics.id } },
  };
  assert.equal(resolveConversationTurnScope(staleSnapshot).unavailableRememberedScope, true);
  assert.equal(resolveConversationTurnScope({
    ...staleSnapshot, turnContextSnapshot: { ...staleSnapshot.turnContextSnapshot, scopeSkipped: true },
  }).unavailableRememberedScope, undefined);
});

test('an unrelated inferred fallback cannot supersede an archived anchor for local reads; genuine explicit and legacy reads still work', () => {
  const older: ScopeMessageLike = { id:'old',role:'user',text:'/tasks @Maths',
    commandInput:'/tasks @{sub-cmaths}',turnContext:{scope:{subjectId:combinedMaths.id}} };
  const stale: ScopeMessageLike = { id:'stale',role:'user',text:'/tasks @Physics',
    commandInput:'/tasks @{sub-phys}',turnContext:{scope:{subjectId:physics.id}} };
  const inferred: ScopeMessageLike = { id:'infer',role:'user',text:'/syllabus',
    commandInput:'/syllabus',turnContext:{scope:{subjectId:combinedMaths.id}} };
  const explicit: ScopeMessageLike = { ...inferred, id:'explicit', text:'/syllabus @Maths', commandInput:'/syllabus @{sub-cmaths}' };
  const inline: ScopeMessageLike = { ...inferred, id:'inline', text:'Please help with @සංයුක්ත ගණිතය', commandInput:undefined };
  const input = { subjects:[combinedMaths,{...physics,archived:true}], includeWorkspace:true, excludedChannels:[] };
  for (const name of ['tasks','due','agenda']) {
    const command = parseCommand('/'+name);
    const blocked = { ...input, command, baseMessages:[older,stale,inferred] };
    assert.equal(resolveConversationTurnScope(blocked).unavailableRememberedScope,true);
    assert.equal(resolveConversationTurnScope({ ...blocked, includeWorkspace:false }).unavailableRememberedScope,true);
    assert.equal(resolveConversationTurnScope({ ...blocked, skipScopeForTurn:true }).status,'skipped');
    assert.equal(resolveConversationTurnScope({ ...blocked, scopeClearBoundary:{afterMessageId:stale.id} }).scope?.subjectId,combinedMaths.id);
    for (const latest of [explicit,inline]) {
      assert.equal(resolveConversationTurnScope({ ...blocked, baseMessages:[...blocked.baseMessages,latest] }).scope?.subjectId,combinedMaths.id);
    }
    assert.equal(resolveConversationTurnScope({ ...blocked,baseMessages:[inferred] }).scope?.subjectId,combinedMaths.id);
    assert.equal(resolveConversationTurnScope({ ...input, command:parseCommand('/syllabus'),baseMessages:blocked.baseMessages }).scope?.subjectId,combinedMaths.id);
  }
});
