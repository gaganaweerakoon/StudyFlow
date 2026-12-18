import type { FocusHistoryItem, GoalItem, TaskItem } from '../types/studyflow';

type RewardKind = 'task' | 'focus' | 'review' | 'goal';
export type RewardLedger = Record<string, { kind: RewardKind; at: string }>;

const points: Record<RewardKind, number> = { task: 20, focus: 30, review: 5, goal: 50 };

export function rewardLedgerPoints(ledger: RewardLedger) {
  return Object.values(ledger).reduce((total, entry) => total + points[entry.kind], 0);
}

export function collectRewards(ledger: RewardLedger, tasks: TaskItem[], _history: FocusHistoryItem[], goals: GoalItem[], reviews: Record<string, number>, at: string) {
  let next = ledger;
  const grant = (kind: RewardKind, id: string) => {
    const key = `${kind}:${id}`;
    if (Object.hasOwn(next, key)) return;
    if (next === ledger) next = { ...ledger };
    next[key] = { kind, at };
  };
  tasks.filter(task => task.status === 'done').forEach(task => grant('task', task.id));
  // Focus sessions award XP once at completion/switch time; do not double-grant via rewardLedger.
  goals.filter(goal => goal.target > 0 && goal.current >= goal.target).forEach(goal => grant('goal', goal.id));
  for (const [date, count] of Object.entries(reviews)) {
    for (let i = 0; i < count; i++) grant('review', `${date}:${i}`);
  }
  return next;
}
