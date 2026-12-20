import type React from 'react';
import {
  Brain,
  Code2,
  FlaskConical,
  LineChart as LineChartIcon,
  Sigma,
} from 'lucide-react';
import type { ChapterItem, Subject } from '../../domain/workspaceTypes';

export type DetailTab = 'chapters' | 'tasks' | 'notes' | 'flashcards' | 'performance';
export type RootSectionTab = 'subjects' | 'chapters';
export type ArchiveFilter = 'active' | 'archived';

export const SUBJECT_ICONS: Record<Subject['icon'], React.ComponentType<{ className?: string }>> = {
  code: Code2,
  sigma: Sigma,
  flask: FlaskConical,
  brain: Brain,
  chart: LineChartIcon,
};

export const SUBJECT_SWATCHES = ['#4F46E5', '#0D9488', '#D97706', '#E11D48', '#7C3AED', '#2563EB', '#059669'];

export function getChapterStats(chapter: ChapterItem) {
  const total = chapter.topics.length;
  const completed = chapter.topics.filter((t) => t.completed).length;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  const rated = chapter.topics.filter(t => t.confidenceSet !== false && t.confidence > 0);
  const avgConfidence =
    rated.length === 0
      ? 0
      : Number((rated.reduce((acc, t) => acc + t.confidence, 0) / rated.length).toFixed(1));
  const remaining = total - completed;
  return { total, completed, remaining, percent, avgConfidence };
}
