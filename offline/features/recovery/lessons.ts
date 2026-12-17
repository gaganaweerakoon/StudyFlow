import type { StudySession, TaskItem } from '../../../src/types/studyflow';

export type Row = StudySession;
export type Kind = 'live' | 'recording' | 'unknown';

export function study(row: Row) {
  return (row.blockType ?? 'study') === 'study' && row.countsTowardStudy !== false;
}

function field(text: string, key: string) {
  return new RegExp('^(?:' + key + '):[ \\t]*(.*)$', 'im').exec(text)?.[1].trim();
}

export function kind(row: Row): Kind {
  const notes = row.notes ?? '';
  if (/^(?:Replay of(?: session)?:|Lesson type: recording|Replay source ID:)/im.test(notes) || /^Replay · /i.test(row.title)) return 'recording';
  if (/\blive\b/i.test(row.title) || /^Lesson type: live/im.test(notes) || /^(?:provisional |fixed )?live class\b/im.test(notes)) return 'live';
  if (/\b(recordings?|replay|catch[- ]?up)\b/i.test(row.title) ||
      /^(?:original lesson|recording duration|recording reservation):/im.test(notes)) return 'recording';
  return 'unknown';
}

export function taskLinks(row: Row, tasks: TaskItem[]) {
  return tasks.filter(t => t.id === row.linkedTaskId ||
    field(t.description ?? '', 'Source calendar event ID') === row.id);
}

export function evidence(row: Row, task?: TaskItem) {
  const text = [row.notes, task?.description].join('\n');
  const raw = field(text, '(?:Recording|Replay) duration');
  const hms = raw?.match(/^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/);
  const minutes = hms ? Math.ceil(+hms[1]*60 + +hms[2] + Number(hms[3] ?? 0)/60)
    : raw?.match(/^(\d+)\s*min(?:utes?)?$/i)?.[1];
  return {
    minutes: Number(minutes) || undefined,
    deferred: /\b(?:defer(?:red)?|postponed|on hold|not yet released)\b/i.test(row.title+'\n'+text),
    practical: /\bpracticals?\b/i.test(row.title+'\n'+text),
    lesson: field(text, 'Original lesson'),
    chapter: field(text, 'Chapter(?: ID)?'),
    replayId: field(text, 'Replay(?: session)? ID'),
    originalDate: field(text, 'Original class date'),
    prerequisites: Array.from(text.matchAll(/^(?:Chapter )?Prerequisites?(?: chapter)?(?: IDs?)?:[ \t]*(.*)$/gim),
      match => match[1].split(',')).flat().map(x => x.trim()).filter(Boolean),
    deadlines: Array.from(text.matchAll(/^(?:(?:verified |recording |replay )*(?:expir(?:es|y|ation)|deadline|available until)):[ \t]*(.*)$/gim),
      match => match[1].trim()),
    unavailable: /^(?:replay|recording)(?: available)?:\s*(?:no|unavailable|expired)\s*$/im.test(text),
  };
}

export function replayOf(row: Row) {
  return field(row.notes ?? '', 'Replay of(?: session)?|Source (?:calendar event|session) ID|Replay source ID');
}

export function duplicate(source: Row, rows: Row[], task?: TaskItem) {
  const {lesson,replayId} = evidence(source, task);
  return rows.find(other => other.id !== source.id && study(other) && (
    other.id === replayId || replayOf(other) === source.id ||
    (task && other.linkedTaskId === task.id) ||
    (lesson && other.subjectId === source.subjectId && evidence(other).lesson === lesson && kind(other) !== 'live')
  ));
}
