import type { QuizQuestion } from '../types/studyflow';
import { readGeneratedObjectiveKey } from '../utils/objectiveQuiz';

const nonempty = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
export type GeneratedCard = { front: string; back: string };

export function readGeneratedCards(input: unknown, count?: number): GeneratedCard[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 30) {
    throw new Error('Incomplete flashcard set. Try again.');
  }
  const cleaned = input
    .filter((card): card is { front: string; back: string } => Boolean(card) && nonempty(card.front) && nonempty(card.back))
    .map(({ front, back }) => ({ front: front.trim(), back: back.trim() }));

  if (!cleaned.length) {
    throw new Error('Incomplete flashcard set. Try again.');
  }
  return count !== undefined ? cleaned.slice(0, count) : cleaned;
}

export function readGeneratedQuestions(input: unknown, topic: string, count?: number, kind = 'mixed'): QuizQuestion[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 30) {
    throw new Error('Incomplete test from provider.');
  }
  const results: QuizQuestion[] = [];
  for (const question of input) {
    const raw = (question ?? {}) as Record<string, unknown>;
    const type = raw.type;
    const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
    const explanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
    const rubric = typeof raw.rubric === 'string' ? raw.rubric.trim() : undefined;
    if ((type !== 'mcq' && type !== 'multi' && type !== 'short') ||
      (kind !== 'mixed' && kind !== type)) {
      continue;
    }
    if (!prompt || !explanation) {
      if (type !== 'short') throw new Error('An objective question is incomplete. Generate the test again.');
      continue;
    }

    if (type === 'short') {
      const answerStr = Array.isArray(raw.answer)
        ? raw.answer.filter(nonempty).map((s) => s.trim()).join('; ')
        : nonempty(raw.answer)
          ? raw.answer.trim()
          : '';
      if (!answerStr) continue;
      results.push({
        id: crypto.randomUUID(),
        type,
        prompt,
        explanation,
        topic: typeof raw.topic === 'string' && raw.topic.trim() ? raw.topic.trim() : topic,
        correctAnswer: answerStr,
        rubric: rubric || undefined,
      });
      continue;
    }

    const key = readGeneratedObjectiveKey(type, raw.options, raw.answer);
    if (!key) throw new Error('An objective answer key does not match its choices. Generate the test again.');
    results.push({
      ...key,
      id: crypto.randomUUID(),
      type,
      prompt,
      explanation,
      topic: typeof raw.topic === 'string' && raw.topic.trim() ? raw.topic.trim() : topic,
    });
  }

  if (!results.length) {
    throw new Error('Could not build valid questions from the AI response. Try again.');
  }
  return count !== undefined ? results.slice(0, count) : results;
}
