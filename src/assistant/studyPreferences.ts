export const memoryFields = [
  { key: 'materials', label: 'Study materials', example: 'Use worked examples and keep technical terms from the source', relevant: /notes?|explain|pdf|materials?|flashcards?|practice|teach/i },
  { key: 'lessons', label: 'Lesson times', example: 'Prefer sessions when my calendar is open', relevant: /schedul|calendar|plan|lessons?|session|available/i },
  { key: 'homework', label: 'Protected homework time', example: 'Keep my personal commitments free', relevant: /homework|schedul|calendar|plan|lessons?|session|available/i },
] as const;
export type StudyPreferences = Partial<Record<typeof memoryFields[number]['key'], string>>;
export function relevantPreferences(prompt: string, values?: StudyPreferences) {
  return Object.fromEntries(memoryFields.filter(field => field.relevant.test(prompt) && values?.[field.key]?.trim())
    .map(field => [field.label, values![field.key]!.slice(0, 300)]));
}
