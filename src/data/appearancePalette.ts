/** Shared by desktop, connected web and standalone Android. */
export const ACCENT_PRESETS = [
  { name: 'Indigo', hex: '#4F46E5' },
  { name: 'Teal', hex: '#0D9488' },
  { name: 'Cobalt', hex: '#2563EB' },
  { name: 'Emerald', hex: '#059669' },
  { name: 'Amber', hex: '#D97706' },
  { name: 'Rose', hex: '#E11D48' },
  { name: 'Violet', hex: '#7C3AED' },
  { name: 'Slate', hex: '#475569' },
] as const satisfies ReadonlyArray<{ name: string; hex: string }>;

export const DEFAULT_ACCENT = ACCENT_PRESETS[0].hex;

export function normalizeAccentHex(value: string): string | undefined {
  const hex = value.trim();
  return /^#?[0-9a-f]{6}$/i.test(hex) ? '#' + hex.replace('#', '').toUpperCase() : undefined;
}
