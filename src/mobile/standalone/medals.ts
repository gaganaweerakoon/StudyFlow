import type { Data } from './model';
import type { Route } from './shared';

// Titles are also the IDs used by existing Home pins and phone backups.
export const groups = ['Focus & habits', 'Study tools', 'Goals & practice'] as const;
export type Group = (typeof groups)[number];
export type Medal = {
  title: string;
  group: Group;
  artwork: string;
  page: Route;
  requirement: string;
  count: number;
  target: number;
};

export function collection(d: Data) {
  const badges: Medal[] = [
    {
      title: 'First session',
      group: 'Focus & habits',
      artwork: 'deep_focus_craft_t1',
      page: 'Focus',
      requirement: 'Finish a focus session',
      count: d.logs.length,
      target: 1,
    },
    {
      title: 'Five study days',
      group: 'Focus & habits',
      artwork: 'sustainable_rhythm_t1',
      page: 'Focus',
      requirement: 'Focus on 5 different days',
      count: new Set(d.logs.map((l) => l.date)).size,
      target: 5,
    },
    {
      title: 'One hour focused',
      group: 'Focus & habits',
      artwork: 'deep_focus_craft_t2',
      page: 'Focus',
      requirement: 'Log 60 minutes of focus',
      count: Math.floor(d.logs.reduce((n, l) => n + l.ms, 0) / 60000),
      target: 60,
    },
    {
      title: 'Ten tasks done',
      group: 'Focus & habits',
      artwork: 'meaningful_delivery_t1',
      page: 'Tasks',
      requirement: 'Complete 10 tasks',
      count: d.tasks.filter((t) => t.done).length,
      target: 10,
    },
    {
      title: 'Note keeper',
      group: 'Study tools',
      artwork: 'long_horizon_t2',
      page: 'Notes',
      requirement: 'Create 10 notes',
      count: d.notes.length,
      target: 10,
    },
    {
      title: 'Deck builder',
      group: 'Study tools',
      artwork: 'planning_accuracy_t1',
      page: 'Flashcards',
      requirement: 'Create 20 flashcards',
      count: d.cards.length,
      target: 20,
    },
    {
      title: 'Twenty reviews',
      group: 'Study tools',
      artwork: 'personal_calibration_t1',
      page: 'Flashcards',
      requirement: 'Review 20 flashcards',
      count: Object.values(d.reviews).reduce((n, x) => n + x, 0),
      target: 20,
    },
    {
      title: 'Syllabus explorer',
      group: 'Study tools',
      artwork: 'long_horizon_t1',
      page: 'Subjects',
      requirement: 'Complete 10 topics',
      count: d.subjects.flatMap((s) => s.topics).filter((t) => t.done).length,
      target: 10,
    },
    {
      title: 'Goal finisher',
      group: 'Goals & practice',
      artwork: 'meaningful_delivery_t2',
      page: 'Goals',
      requirement: 'Finish every milestone in a goal',
      count: d.goals.filter((g) => g.milestones.length && g.milestones.every((m) => m.done)).length,
      target: 1,
    },
    {
      title: 'First practice test',
      group: 'Goals & practice',
      artwork: 'personal_calibration_t2',
      page: 'Practice',
      requirement: 'Finish a practice test',
      count: d.attempts.length,
      target: 1,
    },
    {
      title: 'Exam ready',
      group: 'Goals & practice',
      artwork: 'planning_accuracy_t2',
      page: 'Practice',
      requirement: 'Get 3 perfect test scores',
      count: d.attempts.filter((t) => t.questions.length === t.score).length,
      target: 3,
    },
  ];
  const retained=new Set([...(d.earnedMedals??[]),...(d.progress?.phoneAwards??[])]);
  for(const badge of badges)if(retained.has(badge.title))badge.count=Math.max(badge.count,badge.target);
  const earned = badges.filter((b) => b.count >= b.target);
  const locked = badges.filter((b) => b.count < b.target);
  const next = locked.reduce<Medal | undefined>(
    (best, b) => (!best || b.count / b.target > best.count / best.target ? b : best),
    undefined,
  );
  return { badges, earned, locked, next };
}
