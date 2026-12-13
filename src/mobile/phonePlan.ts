export interface PhoneEntry {
  id: string;
  label: string;
  date: string;
  time: string;
  minutes: number;
  done: boolean;
}

export function localDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

export function readPlan(raw: string | null): PhoneEntry[] {
  if (!raw) return [];
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.some(r => !r || typeof r.label !== 'string' ||
    typeof r.id !== 'string' || typeof r.time !== 'string' || typeof r.date !== 'string' ||
    !Number.isInteger(r.minutes) || r.minutes < 1 || r.minutes > 600 || typeof r.done !== 'boolean')) {
    throw Error('Unreadable phone plan');
  }
  return rows;
}

export function isSystemEntry(row: {id:string; name:string; category:string}) {
  return row.category === 'System' || /(?:^|\.)(?:systemui|launcher\d*|homescreen|inputmethod|keyguard|permissioncontroller)(?:\.|$)/i.test(row.id)
    || /^(?:home ?screen|system ui|launcher|home|lock screen|android system)$/i.test(row.name.trim());
}

export function plannedEvents(plan:PhoneEntry[], now:number) {
  return plan.filter(r => !r.done && r.time).map(r => {
    const start = new Date(r.date + 'T' + r.time).getTime();
    return { title:r.label, start, end:start + r.minutes * 60000 };
  }).filter(e => Number.isFinite(e.start) && e.end > now);
}
