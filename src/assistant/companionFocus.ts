import type { Subject, TaskItem } from '../types/studyflow';
import type { CompanionMessage, CompanionSuggestion } from './companion';
import type { PipFocusStart } from './pipFocusStart';

type FocusSource = {
  tasks: readonly Pick<TaskItem, 'id' | 'subjectId' | 'title' | 'status'>[];
  subjects: readonly Pick<Subject, 'id' | 'archived'>[];
};

/** A card is a proposal, not authority to restart a task by name or pick a default subject. */
export function resolveCompanionFocus(
  messages: readonly CompanionMessage[], workspace: FocusSource, messageId: string, clicked: CompanionSuggestion,
): PipFocusStart | undefined {
  const sameId = messages.filter(message => message.id === messageId);
  const message = sameId.length === 1 ? sameId[0] : undefined;
  const suggestion = message?.suggestion;
  if (!message || message.role !== 'assistant' || message.state !== 'complete' ||
      !suggestion || suggestion !== clicked || suggestion.kind !== 'focus' || typeof suggestion.id !== 'string' || !suggestion.id ||
      suggestion.accepted || suggestion.dismissed) return;

  const duration = suggestion.minutes ?? 10;
  if (!Number.isFinite(duration)) return;
  const minutes = Math.max(5, Math.min(90, Math.round(duration)));
  const subjectId = suggestion.subjectId ?? '';
  if (typeof subjectId !== 'string' ||
      (subjectId && workspace.subjects.filter(subject => subject.id === subjectId && !subject.archived).length !== 1)) return;

  const taskBound = suggestion.taskId !== undefined || suggestion.id.startsWith('sug-task-') ||
    message.triggerKey?.startsWith('suggest/task/');
  let title = suggestion.taskTitle ?? suggestion.label;
  if (taskBound) {
    if (!suggestion.taskId) return;
    const tasks = workspace.tasks.filter(task => task.id === suggestion.taskId);
    const task = tasks.length === 1 ? tasks[0] : undefined;
    if (!task || task.status === 'done' || task.subjectId !== subjectId || task.title !== suggestion.taskTitle) return;
    title = task.title;
  }
  if (typeof title !== 'string' || !title.trim()) return;
  return { mode: 'Custom', minutes, subjectId, taskTitle: title };
}
