import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActivityDigest,
  buildGenericStarters,
  parseAiStarterResponse,
} from './starterSuggestions.ts';

describe('starterSuggestions', () => {
  it('builds generic starters with optional extra item when no activity exists', () => {
    const basic = buildGenericStarters(false);
    assert.equal(basic.length, 2);
    assert.equal(basic[0].kind, 'file');
    assert.equal(basic[1].source, 'generic');

    const extended = buildGenericStarters(true);
    assert.equal(extended.length, 3);
    assert.equal(extended[2].kind, 'schedule');
  });

  it('summarizes previous chats, notes, exams, and focus logs into deterministic digest and fallbacks', () => {
    const summary = buildActivityDigest({
      conversations: [
        {
          id: 'c1',
          title: 'Velocity-time graphs in physics',
          messages: [{ role: 'user', text: 'Explain area under velocity-time graph' }],
        },
        {
          id: 'empty',
          title: 'New chat',
          messages: [],
        },
      ],
      subjects: [{ id: 'phy', name: 'Physics', code: 'PHY101' }],
      notes: [
        {
          id: 'n1',
          title: 'Kinematics Equations',
          subjectId: 'phy',
          updatedAt: '2026-11-28T10:00:00Z',
          content: 'v = u + at and s = ut + 1/2 at^2',
        },
      ],
      selectedNoteId: 'n1',
      tasks: [{ title: 'Finish Lab 3 graphs', status: 'todo', priority: 'high' }],
      exams: [{ title: 'Physics Midterm', date: '2026-12-05' }],
      sessions: [],
      focusHistory: [
        {
          taskTitle: 'Kinematics practice set',
          subjectId: 'phy',
          durationMinutes: 45,
          completedAt: '2026-11-28T09:00:00Z',
        },
      ],
      quizzes: [{ title: 'Motion Quiz', lastScore: 72 }],
    });

    assert.equal(summary.hasActivity, true);
    assert.match(summary.digest, /Velocity-time graphs in physics/);
    assert.match(summary.digest, /Kinematics Equations/);
    assert.match(summary.digest, /Physics Midterm/);
    assert.equal(summary.fallbackActivityStarters.length, 3);
    assert.ok(summary.fallbackActivityStarters.every((item) => item.source === 'activity'));
    assert.equal(summary.fingerprint.length, 8);
  });

  it('parses fenced or plain JSON arrays from Gemini into capped activity starters', () => {
    const raw = `\`\`\`json
[
  { "title": "Drill Kinematics graphs", "prompt": "Give me 3 velocity-time graph problems.", "kind": "quiz" },
  { "title": "Review Physics Midterm topics", "prompt": "Summarize weak topics for my midterm.", "kind": "plan" },
  { "title": "Drill Kinematics graphs", "prompt": "Duplicate should be skipped.", "kind": "quiz" },
  { "title": "Check Lab 3 notes", "prompt": "Review my Lab 3 note key points.", "kind": "note" },
  { "title": "Extra fourth item", "prompt": "Should be capped at 3 items.", "kind": "chat" }
]
\`\`\``;

    const parsed = parseAiStarterResponse(raw);
    assert.equal(parsed.length, 3);
    assert.deepEqual(
      parsed.map((item) => [item.title, item.kind, item.source]),
      [
        ['Drill Kinematics graphs', 'quiz', 'activity'],
        ['Review Physics Midterm topics', 'plan', 'activity'],
        ['Check Lab 3 notes', 'note', 'activity'],
      ],
    );
  });

  it('returns empty array safely for malformed AI responses', () => {
    assert.deepEqual(parseAiStarterResponse('Sorry, I cannot do that.'), []);
    assert.deepEqual(parseAiStarterResponse('[{"title": "ok"}]'), []);
  });
});
