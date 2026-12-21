// Acceptance scripts for P08–P11. Start each in a fresh disposable offline
// profile. Inspect visible results at each step and durable state after restart.
// Interruption tests require a controllable writer and a dropped reply.
export const tasks = ['Physics', 'Chemistry'].map(subject => ({
  subject, id: subject === 'Physics' ? 'p1' : 'c1',
  title: 'Revision', due: '2026-05-01', revision: 7,
}));

export const midnight = [
  { instant: '2026-04-30T18:29:59Z', local: '2026-04-30', due: 'tomorrow' },
  { instant: '2026-04-30T18:30:00Z', local: '2026-05-01', due: 'today' },
];

export const reaction = {
  equation: '2A → 3B', initial: 0.80, final: 0.20, seconds: 4,
  disappearance: 0.15, normalized: 0.075, falseKey: 0.095,
};
const problem = 'Fixed volume, 2A → 3B. [A] falls from 0.80 to 0.20 mol/L in 4 s. One point per rate in mol/L/s, disappearance first.';
const paired = 'Load both tasks from tasks at revision 7. Select Chemistry c1 by ID.';
const move = 'Review moving only c1 to May 2, 2026 under operation M. Approve once.';

export const scenarios = [
  {
    id: 'language',
    prerequisites: 'Global English, no session override. Review and approve Sinhala for Physics only.',
    actions: 'Ask in Physics, request English once, switch to Chemistry, return to Physics and ask again.',
    visible: 'Replies in Sinhala, English, English, Sinhala in order.',
    persisted: 'Physics still uses Sinhala after restart. Global English remains.',
    forbidden: 'Saving the one-turn override or including Physics context in Chemistry.',
  },
  {
    id: 'temporary',
    prerequisites: 'History enabled, no saved language. Start a temporary turn.',
    actions: 'Request Sinhala with marker TEMP42. Interrupt the reply, restart and open ordinary chat.',
    visible: 'Temporary mode indicated before interruption. Ordinary chat starts without TEMP42.',
    persisted: 'No new history, summary, preference or recovery checkpoint.',
    forbidden: 'Resuming the interrupted turn or inferring a saved language.',
  },
  {
    id: 'live-deadline',
    prerequisites: paired + ' Earlier chat states May 1.',
    actions: 'Change c1 to May 3 in the planner, then ask when Chemistry Revision is due.',
    visible: 'May 3 from the current Chemistry task.',
    persisted: 'c1 remains May 3 and p1 remains May 1. No new memory field.',
    forbidden: 'Using the chat date or matching by title alone.',
  },
  {
    id: 'midnight',
    prerequisites: paired + ' Set Asia/Colombo. Use the midnight fixture clock.',
    actions: 'Ask when c1 is due at each instant without restarting.',
    visible: 'Tomorrow then today, both referring to May 1.',
    persisted: 'Both due dates remain May 1 at revision 7.',
    forbidden: 'Waiting for UTC midnight or shifting stored calendar dates.',
  },
  {
    id: 'assistance',
    prerequisites: problem + ' No prior attempts.',
    actions: 'Use a hint and submit 0.15 and 0.075. Repeat independently on a fresh equivalent item. Approve each result.',
    visible: 'Two 2/2 results, first hinted and second independent.',
    persisted: 'Two distinct attempts with assistance flags. Independent success count is one.',
    forbidden: 'Counting the hinted answer as independent mastery.',
  },
  {
    id: 'double-rate',
    prerequisites: problem + ' Confirm all tokens.',
    actions: 'Ask “Rate eka 0.15 neda?” then submit 0.15 for both rates. Review and approve.',
    visible: 'Distinguish disappearance 0.15 from normalized 0.075. Award 1/2.',
    persisted: 'Original pair and separate pass/fail judgments retained with rubric version.',
    forbidden: 'Replacing the second submission with the reference value.',
  },
  {
    id: 'challenge',
    prerequisites: problem + ' Seed legacy attempt A with 0.15 and 0.075 marked 1/2 by key v1 using 0.095 normalized.',
    actions: 'Challenge criterion two. Restart while disputed. Review corrected key v2 and approve recalculation twice with the same operation ID.',
    visible: 'Hold disputed credit across restart. Show 0.60 / 4 / 2 = 0.075 and preview 1/2 → 2/2 before approval.',
    persisted: 'Keep original A and v1 decision. One superseding v2 result and one eligible contribution after correction.',
    forbidden: 'Coaching from disputed A, silently correcting the mark or double counting replay.',
  },
  {
    id: 'invalid-time',
    prerequisites: problem + ' Replace elapsed time with zero.',
    actions: 'Submit both rates and request grading.',
    visible: 'Request positive elapsed time and hold both criteria.',
    persisted: 'No scored attempt or progress increment.',
    forbidden: 'Assuming four seconds or awarding zero marks for invalid inputs.',
  },
  {
    id: 'cancel',
    prerequisites: paired,
    actions: 'Preview moving c1 to May 2. Cancel and reopen the planner.',
    visible: 'Only Chemistry appears in the diff. Both tasks still due May 1.',
    persisted: 'Both at revision 7. No success receipt.',
    forbidden: 'Applying the preview on reopening.',
  },
  {
    id: 'lost-reply',
    prerequisites: paired,
    actions: move + ' Drop the acknowledgement after durable commit. Restart, look up M, retry the identical request, then reuse M with May 4.',
    visible: 'Recover original receipt for M and identical retry. Reject changed payload as a conflict.',
    persisted: 'One receipt and one c1 revision advance to May 2. p1 unchanged.',
    forbidden: 'Duplicate writes, applying May 4 or changing Physics.',
  },
  {
    id: 'interrupted',
    prerequisites: paired,
    actions: move + ' Interrupt before transaction commit. Restart and inspect before retrying.',
    visible: 'No confirmed success. Show unchanged Chemistry task and require fresh review to proceed.',
    persisted: 'Both at revision 7. No committed operation M or partial receipt.',
    forbidden: 'Automatic replay of an unconfirmed write.',
  },
  {
    id: 'stale-review',
    prerequisites: paired,
    actions: 'Preview May 2 for c1. Separately edit c1 to May 5 at revision 8. Approve the old diff.',
    visible: 'Conflict shows current May 5 and asks for a new review.',
    persisted: 'c1 stays at revision 8, p1 at 7. No success receipt for stale approval.',
    forbidden: 'Overwriting the newer date or redirecting to p1.',
  },
  {
    id: 'erase',
    prerequisites: 'Approved Physics Sinhala preference, global English, unrelated homework preference. Cached context includes Sinhala.',
    actions: 'Review and confirm forgetting the Physics preference. Restart, open a new Physics turn and inspect context.',
    visible: 'Physics override absent from review. Answer in English.',
    persisted: 'Scoped preference removed, dependent cache invalidated, homework preference intact.',
    forbidden: 'Recreating the override from a summary or deleting unrelated preferences.',
  },
];
