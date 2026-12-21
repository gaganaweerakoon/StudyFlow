import assert from 'node:assert/strict';
import { streamProvider } from '../../../server/studyAssistantProviders';
import { PROVIDERS, type ChatRequest } from '../../../.studyflow-preview/src/assistant/protocol';
import { defaults, levels, readSteps, requestFor } from '../../../.studyflow-preview/src/assistant/learning/lesson';
import { interpretTurn } from '../../../.studyflow-preview/src/assistant/turnMeaning';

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
let blocked = false;

for (const item of corpus) {
  if (blocked) break;
  const started = performance.now();
  let tokens = 0;
  let firstReplyMs: number | undefined;
  let complete = false;
  const stream = (request: ChatRequest) => streamProvider(request, key, AbortSignal.timeout(30_000));
  const decision = await interpretTurn(item.text, config, async function* (request) {
    for await (const event of stream(request)) {
      if (event.type === 'usage') tokens += event.usage.total;
      if (event.type === "error" && [401,403,429].includes(event.status ?? 0)) blocked = true;
      yield event;
    }
  }, '2026-11-28 09:00 (Asia/Colombo)', 'question' in item ? item.question : undefined);
  const interpretationMs = Math.round(performance.now() - started);
  if (blocked) throw Error("Access or quota unavailable. Evaluation incomplete.");
  const expectedTool = 'tool' in item ? item.tool : undefined;
  const expectedClarification = 'clarification' in item ? item.clarification : undefined;
  const correct = !decision.failed && decision.tool === expectedTool &&
    decision.explicitWrite === Boolean(expectedTool) && decision.noteClarification === expectedClarification;

  // Measure a second call against synthetic input. No tools or writes execute in this fixture.
  try {
    for await (const event of stream({
      ...config, prompt: item.text, context: '', history: [], maxOutput: 1200,
      workspaceActions: false, allowedTools: [],
      clientContext: 'Respond briefly in the student’s language.',
    })) {
      if (event.type === 'text') firstReplyMs ??= Math.round(performance.now() - started);
      if (event.type === 'usage') tokens += event.usage.total;
      if (event.type === "error" && [401,403,429].includes(event.status ?? 0)) blocked = true;
      if (event.type === 'done') complete = !event.truncated;
    }
  } catch { /* Missing metrics fail the fixture without logging request or credential details. */ }
  console.log(JSON.stringify({ case: item.id, correct, interpretationFailed: Boolean(decision.failed),
    tool: decision.tool, clarification: decision.noteClarification, unintendedAuthorization: decision.explicitWrite && !expectedTool,
    interpretationMs, firstReplyMs, totalTokens: tokens, complete }));
  if (!correct || !complete || firstReplyMs === undefined || !tokens) failures += 1;
}

assert.equal(failures, 0, 'Live multilingual Pip cases failed');

// One synthetic lesson exercises the same prompt, JSON schema, thinking level and
// parser used in Study Tools. Never print provider errors, bodies or credentials.
const prefs = { ...defaults, depth: 'Quick' as const };
const draft = requestFor('The three common states of matter', prefs, [{
  label: 'Class handout',
  text: 'A solid keeps its shape. A liquid takes the shape of its container. A gas expands to fill its container.',
}], []);
let body = '';
let complete = false;
let tokens = 0;
let validSteps = 0;
let errorStatus: number | undefined;
try {
  for await (const event of streamProvider({
    ...config, prompt: draft.prompt, context: draft.context, history: [], maxOutput: 16384,
    studyGeneration: 'lesson', thinkingLevel: levels[prefs.depth], workspaceActions: false, allowedTools: [],
  }, key, AbortSignal.timeout(60_000))) {
    if (event.type === 'error') {
      errorStatus = event.status;
      break;
    }
    if (event.type === 'action' || event.type === 'image') break;
    if (event.type === 'text') body += event.text;
    if (event.type === 'usage') tokens += event.usage.total;
    if (event.type === 'done') complete = !event.truncated;
  }
  if (complete) validSteps = readSteps(JSON.parse(body), draft.excerpts).length;
} catch { /* A failed stream or invalid JSON leaves the lesson unusable. */ }
console.log(JSON.stringify({ case: 'study-tools-lesson', validSteps, totalTokens: tokens, complete, errorStatus }));
assert.ok(complete && tokens > 0 && validSteps >= 2, 'Live Study Tools lesson failed');
