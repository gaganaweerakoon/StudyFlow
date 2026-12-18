import type { Definition } from './ledger';

export const families = [
  [
    'sustainable_rhythm',
    'Sustainable Rhythm',
    'balanced weeks',
    [3, 8, 16, 28],
    'Study for 25 minutes on two days and 90 minutes total in a Monday–Sunday week. Keep one day under 15 minutes. Only two hours per day count. Days over eight hours or sessions over three hours exclude the week.',
  ],
  [
    'deep_focus_craft',
    'Deep Focus Craft',
    'focus blocks',
    [8, 25, 65, 150],
    'Complete 25–90 minutes of focus. Leave five minutes between sessions. Up to three blocks count per day.',
  ],
  [
    'planning_accuracy',
    'Planning Accuracy',
    'two-week periods',
    [1, 3, 6, 12],
    'Plan four or more blocks of at least 20 minutes across both weeks, 180 minutes total. Start at least 75% and match 75% of planned time. Schedule at least 15 minutes ahead. Late cancellations count as missed.',
  ],
  [
    'meaningful_delivery',
    'Meaningful Delivery',
    'settled tasks',
    [10, 35, 90, 200],
    'Finish subject or goal tasks at least 10 minutes after first recording them. Leave them complete for 24 hours. Up to five count per day.',
  ],
  [
    'backlog_recovery',
    'Backlog Recovery',
    'recovered groups',
    [1, 3, 6],
    'From five or more tasks overdue by three days, finish at least four and 75% of the group across two days within 21 days. Include an hour of related focus.',
  ],
  [
    'milestone_finisher',
    'Milestone Finisher',
    'completed goals',
    [1, 4, 10, 20],
    'Complete a goal with two distinct tasks linked to milestones before completion and one hour of related focus. Keep it complete for 24 hours.',
  ],
  [
    'long_horizon',
    'Long Horizon',
    'active weeks',
    [10, 20, 34, 56],
    'Study for 20 minutes on two days or an hour in total per week. Weeks count after Sunday. Each week belongs to the month of its Monday.',
  ],
  [
    'personal_calibration',
    'Personal Calibration',
    'qualifying periods',
    [1, 3],
    'Build a baseline over eight active weeks and 16 timed sessions. Improve median follow-through by 10 points to at least 70% over four weeks, or sustain 88% for eight weeks if already at 85%. Silver needs three periods over six months.',
  ],
  [
    'subject_comeback',
    'Subject Comeback',
    'returns',
    [1],
    'After two hours across three days and a 21-day pause in one subject, return for 90 minutes across three days and two weeks.',
  ],
  [
    'quiet_recovery',
    'Quiet Recovery',
    'returns',
    [1],
    'After three active weeks and a 14-day pause, return for 20 minutes on two days within ten days while keeping your task list intact.',
  ],
] as const;

export const extras: Record<string, string[]> = {
  'medal.sustainable_rhythm.t1': ['Steady Pace'],
  'medal.sustainable_rhythm.t3': ['cosmetic.pip_lantern_scarf'],
  'medal.deep_focus_craft.t2': ['cosmetic.pip_brass_timer_pin'],
  'medal.planning_accuracy.t2': ['Clear Planner'],
  'medal.meaningful_delivery.t3': ['Finisher'],
  'medal.backlog_recovery.t1': ['Backlog Breaker'],
  'medal.subject_comeback.d1': ['cosmetic.pip_bookmark_satchel'],
  'medal.long_horizon.t3': ['cosmetic.pip_astrolabe_cap'],
  'trophy.four_season_astrolabe': ['Four-Season Scholar'],
  'medal.personal_calibration.t1': ['Self-Calibrated'],
};
export const equipment = {
  'cosmetic.pip_lantern_scarf': 'neck',
  'cosmetic.pip_brass_timer_pin': 'pin',
  'cosmetic.pip_bookmark_satchel': 'pin',
  'cosmetic.pip_astrolabe_cap': 'head',
} as const;
export const slot = (id: string): string => equipment[id as keyof typeof equipment] ?? 'title';
export const label = (id: string) =>
  id
    .replace('cosmetic.pip_', '')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
export type Award = Definition & {
  family: string;
  name: string;
  target: number;
  unit: string;
  tierName: string;
  months: number;
  discovery: boolean;
  trophy: boolean;
  description: string;
  gifts: string[];
};
export const awards: Award[] = families.flatMap(([family, name, unit, targets, description]) =>
  targets.map((target, index) => {
    const discovery = targets.length === 1;
    const trophy = index === 3 && ['milestone_finisher', 'long_horizon'].includes(family);
    const reward = trophy
      ? family === 'long_horizon'
        ? 'trophy.four_season_astrolabe'
        : 'trophy.milestone_obelisk'
      : 'medal.' + family + (discovery ? '.d1' : '.t' + (index + 1));
    return {
      family,
      name,
      unit,
      description,
      target,
      discovery,
      trophy,
      reward,
      id: 'ach.' + family,
      tier: index + 1,
      revision: 1,
      gifts: extras[reward] ?? [],
      months:
        family === 'long_horizon'
          ? [3, 6, 9, 15][index]
          : family === 'personal_calibration' && index === 1
            ? 6
            : 0,
      tierName: trophy
        ? family === 'long_horizon'
          ? 'Four-Season Astrolabe'
          : 'Milestone Obelisk'
        : discovery
          ? 'Discovery'
          : ['Bronze', 'Silver', 'Gold', 'Platinum'][index],
    };
  }),
);
