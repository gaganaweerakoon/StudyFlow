import type React from 'react';
import type { GoalStatus, GoalStatusFilter } from '../../utils/goalFilters';

export type ComposerTab = 'milestone' | 'existing_task' | 'new_task';

export function formatShortDate(iso: string): string {
  if (!iso) return 'No date';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const STATUS_TABS: Array<{ id: GoalStatusFilter; label: string }> = [
  { id: 'all', label: 'All Goals' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'completed', label: 'Completed' },
  { id: 'not_started', label: 'Not Started' },
  { id: 'overdue', label: 'Overdue' },
];

export const STATUS_META: Record<
  GoalStatus,
  { label: string; className: string; style?: React.CSSProperties }
> = {
  completed: {
    label: 'Completed',
    className:
      'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/25',
  },
  overdue: {
    label: 'Overdue',
    className: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/25',
  },
  in_progress: {
    label: 'In progress',
    className: '',
    style: {
      color: 'var(--accent)',
      backgroundColor: 'var(--accent-soft)',
      border: '1px solid var(--accent-border)',
    },
  },
  not_started: {
    label: 'Not started',
    className: 'text-[var(--text-muted)]',
    style: {
      backgroundColor: 'var(--bg-surface-subtle)',
      border: '1px solid var(--border-subtle)',
    },
  },
};
