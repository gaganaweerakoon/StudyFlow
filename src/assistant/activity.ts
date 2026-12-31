// Closed vocabulary only. No provider strings, arguments, filenames, reasoning
// tokens or workspace fields are accepted into the activity log.
export const activities = {
  intent: ['Checking the request', 'Checked the request'],
  study: ['Reviewing study data', 'Reviewed study data'],
  notes: ['Searching notes', 'Searched notes'],
  files: ['Preparing attachments', 'Prepared attachments'],
  review: ['Waiting for your review', 'Reviewed sharing choices'],
  answer: ['Preparing a reply', 'Started the reply'],
  retry: ['Waiting to retry', 'Retried the request'],
  reply: ['Writing the answer', 'Wrote the answer'],
  proposal: ['Checking a proposed change', 'Checked a proposed change'],
  tool: ['Applying approved changes', 'Processed approved changes'],
  repair: ['Rebuilding the diagram', 'Checked the diagram'],
} as const;

export type Activity = keyof typeof activities;
export type Step = {activity: Activity; state: 'active' | 'done' | 'error' | 'stopped'};

export function trackActivity(publish: (steps: Step[]) => void, previous: Step[] = []) {
  let steps = previous;
  function settle(state: Exclude<Step['state'], 'active'>) {
    const last = steps.at(-1);
    if (last?.state !== 'active') return false;
    steps = [...steps.slice(0,-1), {...last,state}];
    return true;
  }
  return {
    start(activity: Activity) {
      const last = steps.at(-1);
      if (last?.activity === activity && last.state === 'active') return;
      settle(activity === 'retry' ? 'error' : 'done');
      steps = [...steps.slice(-23), {activity, state:'active'}];
      publish(steps);
    },
    finish(state: Exclude<Step['state'], 'active'> = 'done') {
      if (settle(state)) publish(steps);
    },
    read: () => steps,
  };
}

export type ActivityStep = {
  id: string;
  label: string;
  state: 'running' | 'done' | 'failed' | 'stopped';
};

export function displaySteps(steps: readonly Step[] = []): ActivityStep[] {
  return steps.map(({activity,state}, index) => ({
    id: String(index),
    label: activities[activity][state === 'done' ? 1 : 0],
    state: state === 'active' ? 'running' : state === 'error' ? 'failed' : state,
  }));
}
