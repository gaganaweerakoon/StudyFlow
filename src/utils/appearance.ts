import type { StudySession, Subject } from '../types/studyflow';
import { requestClock, validTimeZone } from '../domain/dateTime';
import { plannedBlocksForDay } from './workspaceMetrics';

export const fonts = {
  default: 'StudyFlow default',
  dm: 'DM Sans',
  jakarta: 'Plus Jakarta Sans',
  lora: 'Lora',
  jetbrains: 'JetBrains Mono',
  roboto: 'Roboto Mono',
  source: 'Source Code Pro',
} as const;
export type FontChoice = keyof typeof fonts;

export function fontStack(key: FontChoice | undefined) {
  if (!key || !Object.hasOwn(fonts, key) || key === 'default') return undefined;
  const fallback = key === 'lora' ? 'serif' : ['dm', 'jakarta'].includes(key) ? 'sans-serif' : 'monospace';
  return `"${fonts[key]} Variable", ${fallback}`;
}

export function textZoom(value?: number) {
  return Number.isFinite(value) ? Math.max(90, Math.min(130, Math.round(value!))) : 100;
}

export function scheduledSubject(sessions: StudySession[], zone?: string, now = new Date()) {
  const clock = requestClock(validTimeZone(zone) ? zone : '', now);
  const [hour, minute] = clock.time.split(':').map(Number);
  const at = hour * 60 + minute;
  return plannedBlocksForDay(sessions, clock.date)
    .filter(({ session, from, to }) => session.status === 'upcoming' &&
      Math.round(from * 60) <= at && at < Math.round(to * 60))
    .sort((a, b) => b.from - a.from || a.session.id.localeCompare(b.session.id))[0]?.session.subjectId;
}

export function subjectAccent(subjects: Pick<Subject, 'id' | 'color' | 'archived'>[], id?: string | null) {
  const color = id && subjects.find(s => s.id === id && !s.archived)?.color;
  if (!color || !/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(color)) return undefined;
  return color.length === 4 ? '#' + color.slice(1).replace(/./g, '$&$&') : color;
}

export function accentInk(color: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126*r + 0.7152*g + 0.0722*b > 0.179 ? '#101118' : '#fff';
}
