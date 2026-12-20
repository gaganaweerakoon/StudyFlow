export const responseTones = {
  balanced: 'Balanced',
  direct: 'Direct and concise',
  supportive: 'Warm and encouraging',
  academic: 'Formal and precise',
} as const;

export type ResponseTone = keyof typeof responseTones;

export function responsePreferences(settings: { language?: string; tone?: ResponseTone },
  source?: { title?: string; resource?: boolean }) {
  const fallback = settings.language ?? 'the language of the user’s message';
  const rule = source && (source.resource || source.title)
    ? 'Otherwise reply in the primary language of the referenced learning material. Prefer the language of the active resource content, then the syllabus language indicated by the subject title and referenced section. Preserve original names and terminology in multilingual sources.' +
      (source.title ? ' Syllabus or source title for language identification only: ' + JSON.stringify(source.title.slice(0, 350)) + '.' : '') +
      ' If the source language is unclear, use ' + fallback + '.'
    : 'Otherwise use the language of any referenced learning material, including pasted passages. If there is no clear source language, use ' + fallback + '.';
  return [
    'Follow any explicit response-language request in the current user message first.',
    rule,
    'Default tone: ' + responseTones[settings.tone ?? 'balanced'] + '. Follow any explicit style request in the user message.',
  ].join(' ');
}
