export const memoryFields = [
  { key: 'general', label: 'General preferences', example: 'Explain intermediate steps when solving a problem', relevant: /\S/ },
  { key: 'feedback', label: 'Feedback preferences', example: 'Point out the first mistake before showing a solution', relevant: /feedback|review|practice|check|quiz/i },
  { key: 'materials', label: 'Study materials', example: 'Use worked examples and keep technical terms from the source', relevant: /notes?|explain|pdf|materials?|flashcards?|practice|teach/i },
  { key: 'lessons', label: 'Lesson times', example: 'Prefer sessions when my calendar is open', relevant: /schedul|calendar|plan|lessons?|session|available/i },
  { key: 'homework', label: 'Protected homework time', example: 'Keep my personal commitments free', relevant: /homework|schedul|calendar|plan|lessons?|session|available/i },
] as const;
export type StudyPreferences = Partial<Record<typeof memoryFields[number]['key'], string>>;
export function relevantPreferences(prompt: string, values?: StudyPreferences) {
  return Object.fromEntries(memoryFields.filter(field => field.relevant.test(prompt) && values?.[field.key]?.trim())
    .map(field => [field.label, values![field.key]!.slice(0, 300)]));
}

export function enabledMemory(preferences?: { pipMemoryEnabled?: boolean; pipMemory?: StudyPreferences }) {
  return preferences?.pipMemoryEnabled === false ? undefined : preferences?.pipMemory;
}

export function updateSavedMemory(current: StudyPreferences | undefined, action: 'remember' | 'forget', input: string) {
  const keys = memoryFields.map(field => field.key).join(', ');
  const raw = input.trim();
  const named = raw.match(/^([a-z]+)\s*:\s*/i);
  const requested = action === 'forget' ? raw : named?.[1] ?? 'general';
  const field = memoryFields.find(item => item.key === requested.toLowerCase());
  if (!field) return { error: 'Choose a memory field: ' + keys + '.' };
  const next = { ...current };
  if (action === 'remember') {
    const value = raw.slice(named?.[0].length ?? 0).trim();
    if (!value || value.length > 300) return { error: 'Use /remember field: preference, up to 300 characters. Fields: ' + keys + '.' };
    next[field.key] = value;
  } else {
    delete next[field.key];
  }
  return { memory: next, label: field.label, field: field.key };
}

export type MemoryUpdate =
  | { action: 'remember'; field: keyof StudyPreferences; value: string }
  | { action: 'forget'; field: keyof StudyPreferences };

export function parseMemoryUpdate(data: unknown): MemoryUpdate | undefined {
  if (!data || typeof data !== 'object') return;
  const { action, field, value } = data as Record<string, unknown>;
  const key = memoryFields.find(item => item.key === field)?.key;
  if (!key) return;
  if (action === 'forget') return { action, field: key };
  if (action === 'remember' && typeof value === 'string' && value.trim() && value.trim().length <= 300) {
    return { action, field: key, value: value.trim() };
  }
}


export type ExplicitMemoryCommit = Readonly<{
  field: keyof StudyPreferences;
  before: string | undefined;
  value: string | undefined;
  action: 'remember' | 'forget';
  epoch: number;
  ownsAccount: () => boolean;
  ownsTurn: () => boolean;
}>;
export type ExplicitMemoryOutcome = 'saved' | 'unchanged' | 'changed' | 'unavailable' | 'unverified';

export function patchMemoryField(current: StudyPreferences | undefined, field: keyof StudyPreferences, value: string | undefined) {
  const memory = { ...current };
  if (value === undefined) delete memory[field];
  else memory[field] = value;
  return memory;
}
