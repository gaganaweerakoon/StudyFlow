export const memoryFields = [
  { key: 'general', label: 'General preferences', example: 'Explain intermediate steps when solving a problem', relevant: /\S/ },
  { key: 'feedback', label: 'Feedback preferences', example: 'Point out the first mistake before showing a solution', relevant: /feedback|review|practice|check|quiz/i },
  { key: 'materials', label: 'Study materials', example: 'Use worked examples and keep technical terms from the source', relevant: /notes?|explain|pdf|materials?|flashcards?|practice|teach/i },
  { key: 'lessons', label: 'Lesson times', example: 'Prefer sessions when my calendar is open', relevant: /schedul|calendar|plan|lessons?|session|available/i },
  { key: 'homework', label: 'Protected homework time', example: 'Keep my personal commitments free', relevant: /homework|schedul|calendar|plan|lessons?|session|available/i },
] as const;
export type StudyPreferences = Partial<Record<typeof memoryFields[number]['key'] | SubjectKey, string>>;
export function relevantPreferences(prompt: string, values?: StudyPreferences) {
  return Object.fromEntries(memoryFields.filter(field => field.relevant.test(prompt) && typeof values?.[field.key] === 'string' && values[field.key]?.trim() && !liveFact(values[field.key]!))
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
    if (liveFact(value)) return { error: 'Keep deadlines, completion and progress in your live workspace. Save only a lasting preference.' };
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
  if (action === 'remember' && typeof value === 'string' && value.trim() && value.trim().length <= 300 && !liveFact(value)) {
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

// These values live in the existing local preferences document. They are never
// included in a generic memory projection or accepted from a provider tool.
export type SubjectKey = `subject:${string}:${string}`;
export function subjectKey(profile: string, id: string): SubjectKey {
  return `subject:${encodeURIComponent(profile)}:${encodeURIComponent(id)}`;
}

export function liveFact(value: string) {
  return /\b(?:just (?:this once|for now)|this (?:time|turn|reply|chat|session) only|this time|for (?:today|now|this (?:turn|reply|chat|session))|until tomorrow)\b/i.test(value)
    || /\b(?:due (?:on |by )?|deadline (?:is |was )?|(?:exam|class|lesson|test|task|session) (?:is |was )(?:on |at |today|tomorrow|next |yesterday)|(?:finished|completed) \d+|(?:tasks?|assignments?) (?:are|is) (?:all )?(?:done|complete|overdue)|(?:progress|finished|completed) (?:is )?\d+\s*%|\d{4}-\d\d-\d\d)|(?:අද|හෙට).*(?:විභාග|පන්තිය|භාර)/iu.test(value);
}
export function matchingSubjects(text: string, subjects: readonly { id:string; name:string; archived?:boolean }[]) {
  const words = (s:string) => ' ' + s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\u200d]+/gu,' ').trim() + ' ';
  const prompt = words(text);
  return subjects.filter(s => !s.archived && s.name.trim() && prompt.includes(words(s.name)));
}

// Only a direct request from the composer can open local review. Do not parse
// pasted blocks, quoted commands or assistant text as authorizations.
export function preferenceRequest(prompt:string) {
  const match = /^(?:please\s+)?(remember|forget)\s+(?:that\s+)?([^\r\n]{1,300})$/iu.exec(prompt.trim());
  if (!match) return;
  const value = match[2].trim();
  if (match[1].toLowerCase()==='forget') return { action:'forget' as const, value };
  return { action:'remember' as const, value };
}

// A visible expiry inside the existing string avoids a second metadata write.
// A timed rule stays inspectable and removable after it stops affecting replies.
export function subjectRule(input: string, now = Date.now()) {
  if (liveFact(input) || /^\[until /i.test(input)) return;
  const duration = /\s+for (?:the next )?(\d+) (hours?|days?|weeks?)[.!]?$/i.exec(input);
  if (!duration) {
    if (/\b(?:until|for (?:the next )?\d+ \w+|this (?:week|month) only)\b/i.test(input)) return;
    return input;
  }
  const hours = Number(duration[1]) * (/^week/i.test(duration[2]) ? 168 : /^day/i.test(duration[2]) ? 24 : 1);
  if (hours < 1 || hours > 365*24) return;
  const text = input.slice(0,duration.index).trim();
  const rule = '[Until '+new Date(now + hours*3600000).toISOString()+'] '+text;
  return text && rule.length <= 300 ? rule : undefined;
}

export function scopedPreference(memory: StudyPreferences | undefined, profile:string, subjectId?:string, now=Date.now()) {
  if (!subjectId) return;
  const value = memory?.[subjectKey(profile,subjectId)];
  if (typeof value !== 'string' || !value.trim() || value.length>300) return;
  const timed = /^\[Until ([^\]]+)\] (.+)$/.exec(value);
  if (timed && !(now < Date.parse(timed[1]))) return;
  const text = timed?.[2] ?? value;
  if (!liveFact(text) && !/^\[until /i.test(text)) return text;
}
