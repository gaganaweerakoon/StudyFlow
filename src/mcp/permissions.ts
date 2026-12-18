import { request } from './contract';

export const permissions = {
  notes: [
    'Private notes',
    'ChatGPT can search and read note text, tags and study links. Notes may contain personal information.',
  ],
  edit: [
    'Edit study records',
    'ChatGPT can create and change study material, tasks, schedules, grades and goals. Changes save immediately to this workspace.',
  ],
  bulk: [
    'Bulk changes',
    'One request can rewrite many records, reschedule classes or restructure your syllabus. Review a preview before large edits.',
  ],
  history: [
    'Study history and grading',
    'ChatGPT can change logged study time, flashcard schedules and quiz results. This can affect progress and rewards.',
  ],
  timer: [
    'Control the focus timer',
    'ChatGPT can start, pause, finish or discard a focus session. Discarding loses unsaved time.',
  ],
  remove: [
    'Delete and undo',
    'ChatGPT can delete eligible records and reverse the last edit. Recovery is limited. Back up important study data first.',
  ],
} as const;
export type Permission = keyof typeof permissions;
export const names = Object.keys(permissions) as Permission[];
export const defaults = (): Record<Permission, boolean> => ({
  notes: false,
  edit: false,
  bulk: false,
  history: false,
  timer: false,
  remove: false,
});

// Check the complete parsed request in the desktop, including every member of a batch.
// This policy is local to the desktop session and is never writable over MCP.
export function required(input: unknown, prior?: { id: string; grants: Permission[] }): Permission[] {
  const call = request.parse(input);
  const need = new Set<Permission>();
  const record = (collection: string) => {
    if (collection === 'notes' || collection === 'folders') need.add('notes');
  };
  const write = (collection: string) => {
    record(collection);
    if (['focusHistory', 'flashcards', 'quizzes', 'exams'].includes(collection)) need.add('history');
  };
  switch (call.name) {
    case 'studyflow_inspect':
    case 'studyflow_plan':
      break;
    case 'studyflow_list':
    case 'studyflow_read':
      record(call.args.collection);
      break;
    case 'studyflow_timer':
      need.add('timer');
      if (call.args.action === 'finish') need.add('history');
      if (call.args.action === 'discard') need.add('remove');
      break;
    case 'studyflow_apply':
      need.add('edit');
      if (call.args.changes.length > 1) need.add('bulk');
      for (const c of call.args.changes) {
        record(c.collection);
        if (c.rating || c.answers) need.add('history');
        if (c.scope || c.repeatWeeks) need.add('bulk');
        if ('noteId' in c.values || 'sourceNoteId' in c.values) need.add('notes');
        if (c.collection === 'focusHistory' || 'mockHistory' in c.values || 'nextReviewDate' in c.values)
          need.add('history');
        if (['questions', 'milestones', 'subtasks'].some((k) => k in c.values) && c.id) need.add('bulk');
      }
      break;
    case 'studyflow_delete':
      need.add('edit');
      need.add('remove');
      write(call.args.collection);
      break;
    case 'studyflow_undo':
      if (!prior || prior.id !== call.args.targetOperationId) throw Error('No matching session edit');
      need.add('edit');
      need.add('remove');
      for (const p of prior.grants) need.add(p);
      break;
    default:
      throw Error('Unknown action');
  }
  return [...need];
}
