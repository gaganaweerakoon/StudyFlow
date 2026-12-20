import type { QuizQuestion } from '../types/studyflow';

type ObjectiveKind = 'mcq' | 'multi';

function uniqueOptions(options: readonly string[], kind: ObjectiveKind): boolean {
  return options.length >= 2 &&
    options.every(option => typeof option === 'string' && Boolean(option.trim()) &&
      // Multi-answer storage and UI both use line breaks as separators.
      (kind !== 'multi' || !/[\r\n]/.test(option))) &&
    new Set(options).size === options.length;
}

/** The existing provider contract is exact choice text. Keep the legacy bare A–F reply
 * only when there is no literal choice and the letter is not a case typo for one. */
function matchGeneratedChoice(options: readonly string[], entry: unknown): string | undefined {
  if (typeof entry !== 'string' || !entry.trim()) return;
  const text = entry.trim();
  if (options.includes(text)) return text;
  if (!/^[A-F]$/.test(text) || options.some(option => option.toUpperCase() === text)) return;
  return options[text.charCodeAt(0) - 65];
}

/** Returns the existing on-disk shape, or refuses the complete objective key.
 * Do not remove invalid or repeated entries to salvage a partial answer key. */
export function readGeneratedObjectiveKey(kind: ObjectiveKind, rawOptions: unknown, rawAnswer: unknown) {
  if (!Array.isArray(rawOptions)) return;
  const optionEntries: unknown[] = Array.from(rawOptions);
  if (!optionEntries.every((entry): entry is string => typeof entry === 'string')) return;
  const options = optionEntries.map(option => option.trim());
  if (!uniqueOptions(options, kind)) return;
  let entries: unknown[] = Array.isArray(rawAnswer) ? rawAnswer : [rawAnswer];
  if (kind === 'multi' && typeof rawAnswer === 'string') {
    if (/[\r\n]/.test(rawAnswer)) {
      entries = rawAnswer.split(/\r?\n/);
    } else if (rawAnswer.includes(';')) {
      // Support an old semicolon list, but not when the text could also
      // denote semicolon-containing choice(s). Newline or array can disambiguate.
      const parts = rawAnswer.split(';');
      const exact = options.includes(rawAnswer.trim());
      if (exact && !parts.every(part => matchGeneratedChoice(options, part) !== undefined)) {
        entries = [rawAnswer];
      } else {
        if (parts.length > options.length) return;
        for (const option of options) {
          if (!option.includes(';')) continue;
          const width = option.split(';').length;
          for (let start = 0; start + width <= parts.length; start++) {
            if (parts.slice(start, start + width).join(';').trim() === option) return;
          }
        }
        entries = parts;
      }
    }
  }
  if (!entries.length || (kind === 'mcq' && entries.length !== 1)) return;

  const answers = new Set<string>();
  // for..of also tests sparse entries as undefined.
  for (const entry of entries) {
    const choice = matchGeneratedChoice(options, entry);
    if (choice === undefined || answers.has(choice)) return;
    answers.add(choice);
  }
  return { options, correctAnswer: [...answers].sort().join('\n') };
}

function readExactMulti(options: readonly string[], text: string): Set<string> | undefined {
  if (!text) return;
  const parts = text.split(/\r?\n/);
  const choices = new Set(parts);
  if (choices.size !== parts.length || !parts.every(part => options.includes(part))) return;
  return choices;
}

/** A current attempt compares exact displayed choices. Never interpret student selections
 * as model-provided option letters or use case/Unicode/whitespace folding. */
export function isExactObjectiveAnswer(question: QuizQuestion, actual: string): boolean {
  const { type, options, correctAnswer } = question;
  if (type === 'short' || !options || !uniqueOptions(options, type)) return false;
  if (type === 'mcq') return actual === correctAnswer && options.includes(actual);
  const expected = readExactMulti(options, correctAnswer);
  const selected = readExactMulti(options, actual);
  return Boolean(expected && selected && expected.size === selected.size &&
    [...expected].every(option => selected.has(option)));
}
