import assert from 'node:assert/strict';
import { streamProvider } from '../../server/studyAssistantProviders';
import { PROVIDERS, type ChatRequest } from '../../src/assistant/protocol';
import { interpretTurn } from '../../src/assistant/turnMeaning';

const key = process.env.GEMINI_API_KEY;
if (!key) throw new Error('Set GEMINI_API_KEY to run the live multilingual Pip evaluation.');
const config = { provider: 'gemini' as const, model: process.env.PIP_EVAL_MODEL || PROVIDERS.gemini.model };
const corpus = [
  { id: 'sinhala-note', text: 'රෙඩොක්ස් ගැන සටහනක් සාදන්න.', tool: 'create_note' },
  { id: 'english-refusal', text: 'Do not delete my notes. Explain what oxidation is.', tool: undefined },
  { id: 'mixed-request', text: 'Redox note එකෙන් flashcards හදන්න.', tool: 'create_flashcards' },
  { id: 'sinhala-destination', text: 'තුන්වැනි ඒකකය', question: 'Which unit should hold the note?', clarification: 'destination' },
  { id: 'japanese-chat', text: '酸化反応を簡単に説明してください。', tool: undefined },
  { id: 'english-correction', text: 'Actually, don’t make a note. Just tell me how to make a flashcard.', tool: undefined },
] as const;
let failures = 0;

for (const item of corpus) {
  const started = performance.now();
  let tokens = 0;
  let firstReplyMs: number | undefined;
  let complete = false;
  const stream = (request: ChatRequest) => streamProvider(request, key, AbortSignal.timeout(30_000));
  const decision = await interpretTurn(item.text, config, async function* (request) {
    for await (const event of stream(request)) {
      if (event.type === 'usage') tokens += event.usage.total;
      yield event;
    }
  }, '2026-11-28 09:00 (Asia/Colombo)', 'question' in item ? item.question : undefined);
  const interpretationMs = Math.round(performance.now() - started);
  const expectedTool = 'tool' in item ? item.tool : undefined;
  const expectedClarification = 'clarification' in item ? item.clarification : undefined;
  const correct = !decision.failed && decision.tool === expectedTool &&
    decision.explicitWrite === Boolean(expectedTool) && decision.noteClarification === expectedClarification;

  // Measure a second call against synthetic input. No tools or writes execute in this fixture.
  try {
    for await (const event of stream({
      ...config, prompt: item.text, context: '', history: [], maxOutput: 16384,
      workspaceActions: false, allowedTools: [],
      clientContext: 'Respond briefly in the student’s language.',
    })) {
      if (event.type === 'text') firstReplyMs ??= Math.round(performance.now() - started);
      if (event.type === 'usage') tokens += event.usage.total;
      if (event.type === 'done') complete = !event.truncated;
    }
  } catch { /* Missing metrics fail the fixture without logging request or credential details. */ }
  console.log(JSON.stringify({ case: item.id, correct, interpretationFailed: Boolean(decision.failed),
    tool: decision.tool, clarification: decision.noteClarification, unintendedAuthorization: decision.explicitWrite && !expectedTool,
    interpretationMs, firstReplyMs, totalTokens: tokens, complete }));
  if (!correct || !complete || firstReplyMs === undefined || !tokens) failures += 1;
}

assert.equal(failures, 0, 'Live multilingual Pip cases failed');
