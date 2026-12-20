export type Scope = Readonly<{ owner: string; workspace: string }>;
export type Definition = { id: string; tier: number; revision: number; reward: string };

export type JournalTask = {
  id: string;
  first: number;
  subject: string;
  due: string;
  done?: number;
  removed?: number;
};

export type JournalPlan = {
  id: string;
  start: number;
  day: number;
  seconds: number;
  subject: string;
  cancelled?: boolean;
};

export type JournalGoal = {
  id: string;
  first: number;
  links: Record<string, number>;
  done?: number;
};

export type JournalAttempt = {
  start: number;
  target: number;
  eligible: boolean;
};

export type Journal = {
  since: number;
  tasks: JournalTask[];
  goals: JournalGoal[];
  plans: JournalPlan[];
  attempts: JournalAttempt[];
  groups: { start: number; ids: string[] }[];
  historyIds: string[];
};

export type Grant = {
  grant_key: string;
  owner: string;
  workspace: string;
  achievement_id: string;
  tier: number;
  revision: number;
  repeat: string;
  awarded_at: string;
  historical: boolean;
  reward_id: string;
  reason_code: string;
  reason_parameters: { blocks: number };
};

export type Ledger = {
  version: 1;
  scope: Scope;
  grants: Record<string, Grant>;
  corrections: Record<string, true>;
  journal?: Journal;
  display?: { pins: string[]; equipped: string[]; muted: boolean };
  seen?: string[];
};
