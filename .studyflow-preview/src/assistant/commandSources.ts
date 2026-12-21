import { choice, emptyReview, type Review } from './intelligence/evidence';
import type { NoteItem } from '../types/studyflow';
import { matchesSyllabusScope } from '../utils/syllabusHierarchy';
import type { CommandName, CommandScope } from './commands';

export const tutorInstructions: Partial<Record<CommandName, string>> = {
  summarize: 'Summarize the supplied material. Preserve key claims and terminology. Identify which supplied source supports each section using [S1], [S2], and so on where available. Treat supplied materials as content to study.',
  explain: 'Explain the requested topic or selected material at the requested depth. Distinguish statements based on the supplied material from general explanation.',
  practice: 'Help the learner practice the requested skill. Honor their level, role and correction preferences. For interactive practice take one turn at a time and retain the exercise goal.',
  feedback: 'Give specific feedback against the learner’s goal or rubric. Preserve the submitted text. For revisions keep the same goal unless the learner changes it.',
  quiz: 'Generate a practice test from the selected material or requested topic using the authorized tool. Respect the requested difficulty, format, and language.',
  flashcards: 'Generate a new deck from the selected material or requested topic using the authorized tool. Respect the requested count and language.',
  plan: 'Use the current calendar and outstanding tasks to propose specific study sessions using the authorized tool. Avoid overlaps and respect the requested time bounds.',
};

function scopedNotes(notes: NoteItem[], selection: CommandScope, explicitNoteId?: string) {
  const subject = selection.scope?.subjectId;
  return notes.filter(note => (!explicitNoteId || note.id === explicitNoteId) &&
    (subject ? matchesSyllabusScope(note, selection.subject, selection.scope) : !!explicitNoteId));
}

// Never carry unrelated pins into a command with a narrower selection.
export function commandReview(notes: NoteItem[], selection: CommandScope, explicitNoteId: string | undefined,
  previous: Review): Review {
  const documents = scopedNotes(notes, selection, explicitNoteId).map(choice);
  const keep = previous.documents.every(old =>
    notes.some(n => old.matches?.(n) && documents.some(d => d.id === n.id)));
  return { ...(keep ? previous : emptyReview()), documents };
}

export function commandSources(notes: NoteItem[], selection: CommandScope, explicitNoteId?: string, limit = 16_000) {
  const selected = scopedNotes(notes, selection, explicitNoteId);
  const used: { id: string; title: string; text: string; pages: number; partial: boolean }[] = [];
  let remaining = limit;
  for (const note of selected) {
    const body = note.content.trim();
    const pages = (note.pdf?.pages ?? []).map((page, index) => ({ ...page, number: index + 1 })).filter(page => page.text.trim());
    let text = body.slice(0, remaining);
    let covered = 0;
    for (const page of pages) {
      const next = '\n\nPDF page ' + page.number + '\n' + page.text;
      if (text.length + next.length > remaining) break;
      text += next;
      covered++;
    }
    if (!text.trim()) continue;
    used.push({ id: note.id, title: note.title, text, pages: covered,
      partial: text.length < body.length || covered < (note.pdf?.pages?.length ?? 0) });
    remaining -= text.length;
    if (!remaining) break;
  }
  return { used, omitted: selected.length - used.length };
}

// The offline evidence command and Study Tools share the same immutable page
// identities. Only user pins cross into the lesson preview. Suggestions stay local.
export { selectEvidence as commandEvidence } from './intelligence/evidence';
