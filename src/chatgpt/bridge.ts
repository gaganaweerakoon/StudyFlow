import { requestClock } from '../domain/dateTime';
import { computeDeterministicPdfNoteId, computePdfNoteContentHash } from '../assistant/pdfNoteContinuation';
import type { useApp } from '../context/AppContext';

type App = ReturnType<typeof useApp>;
export type Draft = { subjectId: string; subjectName: string; title: string; content: string };

// Nothing from the desktop is copied to the worker until a scoped tool call.
// In particular no previous notes, PDFs, URLs, settings or chat transcripts.
export function snapshot(app: App, name: string, date?: string) {
  const timezone = app.preferences.calendarZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const subjects = app.subjects
    .filter((s) => !s.archived)
    .map(({ id, name: label, chapters, units, nextExamDate }) => ({
      id,
      name: label,
      ...(name === 'study_overview' && {
        nextExamDate,
        units: units?.map(({ id, archived }) => ({ id, archived })),
        chapters: chapters.map(({ id, unitId, archived, topics }) => ({
          id,
          unitId,
          archived,
          topics: topics.map(({ completed }) => ({ completed })),
        })),
      }),
    }));
  if (name === 'study_tasks')
    return {
      timezone,
      subjects,
      tasks: app.tasks.map(({ subjectId, title, status, dueDate, priority }) => ({
        subjectId,
        title,
        status,
        dueDate,
        priority,
      })),
    };
  if (name === 'study_focus')
    return {
      timezone,
      subjects,
      history: app.focusHistory.map(
        ({ id, subjectId, interval, completedAt, durationMinutes, startedAtMs, endedAtMs }) => ({
          id,
          subjectId,
          interval,
          completedAt,
          durationMinutes,
          startedAtMs,
          endedAtMs,
        }),
      ),
    };
  if (name === 'study_agenda') {
    const day = date || requestClock(timezone).date;
    return {
      timezone,
      subjects,
      day,
      sessions: app
        .readAgendaDateSessions(day)
        .map(({ subjectId, title, blockType, startHour, durationHours, status }) => ({
          subjectId,
          title,
          blockType,
          startHour,
          durationHours,
          status,
        })),
    };
  }
  return { timezone, subjects };
}

export async function saveDraft(app: App, draft: Draft, isAuthorized: () => boolean) {
  if (
    !isAuthorized() ||
    !app.exactDurablePipNoteReady ||
    !draft.subjectId ||
    !draft.title.trim() ||
    !draft.content.trim() ||
    draft.title.length > 150 ||
    draft.content.length > 12000
  )
    return { error: 'Note creation is unavailable.' };
  const noteHash = computePdfNoteContentHash({ ...draft, syllabusLinks: { unitIds: [] } });
  const operationId = 'chatgpt-' + noteHash;
  const noteId = computeDeterministicPdfNoteId(operationId);
  const result = await app.commitDurablePipNote({
    ...draft,
    operationId,
    noteHash,
    noteId,
    isAuthorized,
    tags: ['ChatGPT'],
    summary: 'Saved a ChatGPT note',
  });
  if (result.ok) {
    app.pushToast('ChatGPT saved a note in ' + draft.subjectName);
    return { saved: true, duplicate: false };
  }
  const check = await app.inspectDurableReceipt(operationId, noteId, noteHash, isAuthorized);
  if (check.status === 'present_live_synced' || check.status === 'present_live_reconciled')
    return { saved: true, duplicate: true };
  return {
    error: 'Save unconfirmed. Check Notes before retrying. Edited or deleted notes will not be recreated.',
  };
}
