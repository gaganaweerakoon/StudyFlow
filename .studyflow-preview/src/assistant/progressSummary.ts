import type { FocusHistoryItem, StudySession, Subject, TaskItem } from '../types/studyflow';
import { isChapterArchived, type SyllabusScope } from '../utils/syllabusHierarchy';
import { studyChart } from '../utils/workspaceMetrics';
import { filterAndSortTasks } from '../utils/studyLogic';

export function progressSnapshot(workspace: {
  subjects: Subject[];
  tasks: TaskItem[];
  sessions: StudySession[];
  focusHistory: FocusHistoryItem[];
}, scope: SyllabusScope, today: string, zone?:string) {
  const subjects = workspace.subjects.filter(subject => !subject.archived &&
    (!scope.subjectId || subject.id === scope.subjectId));
  const subjectIds = new Set(subjects.map(subject => subject.id));
  const inScope = (id: string) => scope.subjectId ? subjectIds.has(id) : !id || subjectIds.has(id);
  const topics = subjects.flatMap(subject => subject.chapters
    .filter(chapter => !isChapterArchived(subject, chapter) &&
      (!scope.unitId || chapter.unitId === scope.unitId) && (!scope.chapterId || chapter.id === scope.chapterId))
    .flatMap(chapter => chapter.topics));
  const tasks = workspace.tasks.filter(task => inScope(task.subjectId));
  const history = workspace.focusHistory.filter(log => inScope(log.subjectId));
  const week = studyChart('weekly', workspace.sessions.filter(session => inScope(session.subjectId ?? '')), history, {
    creditCompletedBlocks: false, zone, date: new Date(today + 'T12:00:00'),
  });
  return {week,summary:{
    totalHours: history.reduce((sum, log) => sum + log.durationMinutes, 0) / 60,
    scheduledHours: week.reduce((sum, day) => sum + day.planned, 0),
    recordedHours: week.reduce((sum, day) => sum + day.actual, 0),
    completedTopics: topics.filter(topic => topic.completed).length,
    totalTopics: topics.length,
    completedTasks: tasks.filter(task => task.status === 'done').length,
    totalTasks: tasks.length,
    overdue: filterAndSortTasks(tasks, { scope: 'overdue', todayIso: today }).length,
  }};
}

// Keep the existing review payload independent of display-only chart data.
export function progressSummary(...args:Parameters<typeof progressSnapshot>) {
  return progressSnapshot(...args).summary;
}
export type ProgressSummary = ReturnType<typeof progressSummary>;
export const progressReviewAreas = ['Overview', 'Schedule', 'Syllabus', 'Tasks'] as const;
export type ProgressReviewArea = typeof progressReviewAreas[number];
