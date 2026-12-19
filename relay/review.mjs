// Same tool validation and projection as the desktop, without a device key or socket.
import { project } from './desktop/project.ts';

const zone = 'Asia/Colombo';
const date = '2026-01-02';
const fixture = {
  timezone: zone,
  subjects: [
    {
      id: 'chem',
      name: 'Chemistry',
      nextExamDate: '2026-01-09',
      units: [],
      chapters: [{ id: 'bonding', topics: [{ completed: true }, { completed: false }] }],
    },
    { id: 'phys', name: 'Physics', units: [], chapters: [] },
  ],
  tasks: [{ subjectId: 'chem', title: 'Ionic bonds', dueDate: date, priority: 'medium', status: 'todo' }],
  history: [{ id: 'f', subjectId: 'chem', completedAt: date, durationMinutes: 20 }],
};
const sessions = [
  {
    subjectId: 'chem',
    title: 'Bond revision',
    startHour: 14,
    durationHours: 1,
    blockType: 'study',
    status: 'upcoming',
  },
];

// Configure only a randomly generated, 256-bit base64url Worker secret during review.
export function enabled(env) {
  return typeof env.REVIEW_PASSWORD === 'string' && /^[A-Za-z0-9_-]{43}$/.test(env.REVIEW_PASSWORD);
}
const bytes = (s) => new TextEncoder().encode(s);

export function authenticate(env, form) {
  const password = form.get('password');
  return (
    enabled(env) &&
    form.get('username') === 'reviewer' &&
    typeof password === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(password) &&
    crypto.subtle.timingSafeEqual(bytes(password), bytes(env.REVIEW_PASSWORD))
  );
}

async function version(env, id) {
  const digest = await crypto.subtle.digest('SHA-256', bytes(id + ':' + env.REVIEW_PASSWORD));
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}

export async function startReview(env, write) {
  const id = 'review-' + crypto.randomUUID();
  return { review: true, id, version: await version(env, id), expires: Date.now() + 86400000, write };
}

export async function activeReview(env, props) {
  return (
    enabled(env) &&
    props.review === true &&
    /^review-[a-f0-9-]{36}$/.test(props.id) &&
    props.expires > Date.now() &&
    props.version === (await version(env, props.id))
  );
}

export async function reviewTool(env, props, name, args) {
  if (!(await activeReview(env, props))) return { error: 'Demo ended. Reconnect to start a fresh demo.' };
  let result;
  try {
    result = project(name, args, { ...fixture, sessions: args.date === date ? sessions : [] });
  } catch {
    return { demo: true, error: 'Check the date range or choose a subject from the demo overview.' };
  }
  if (name !== 'create_note') return { demo: true, ...result };
  if (!props.write) return { demo: true, error: 'Note creation was not enabled in this demo.' };
  // Only this server-generated namespace can hold samples. Desktop room names are 24 hex digits.
  const receipt = await env.ROOM.getByName(props.id).saveReviewNote(props.expires, result);
  return { demo: true, ...receipt };
}
