export type StarterKind = 'file' | 'plan' | 'quiz' | 'note' | 'schedule' | 'chat';

export interface ActivityStarterItem {
  id: string;
  title: string;
  prompt: string;
  source: 'generic' | 'activity';
  kind: StarterKind;
}

export interface ActivityDigestInput {
  conversations: Array<{
    id: string;
    title: string;
    messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  }>;
  subjects: Array<{ id: string; name: string; code?: string }>;
  notes: Array<{
    id: string;
    title: string;
    subjectId?: string;
    updatedAt: string;
    content: string;
    pdf?: { pages?: unknown[] };
  }>;
  selectedNoteId?: string;
  tasks: Array<{ title: string; status: string; priority: string; dueDate?: string }>;
  exams: Array<{ title: string; date: string; syllabusTopics?: string[] }>;
  sessions: Array<{ title: string; status: string; date: string; subjectId?: string }>;
  focusHistory: Array<{
    taskTitle: string;
    subjectId?: string;
    durationMinutes: number;
    completedAt: string;
  }>;
  quizzes: Array<{ title: string; lastScore?: number }>;
}

export interface ActivityDigestResult {
  hasActivity: boolean;
  digest: string;
  fingerprint: string;
  fallbackActivityStarters: ActivityStarterItem[];
}

const VALID_KINDS = new Set<StarterKind>(['file', 'plan', 'quiz', 'note', 'schedule', 'chat']);

function compactLine(value: string, maxLen = 110): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function hashFingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildGenericStarters(includeExtra = false): ActivityStarterItem[] {
  const base: ActivityStarterItem[] = [
    {
      id: 'generic-file',
      title: 'Study a PDF or document',
      prompt: '',
      source: 'generic',
      kind: 'file',
    },
    {
      id: 'generic-week',
      title: 'Analyze my week and priorities',
      prompt:
        'Analyze my workload, upcoming exams, and due tasks, and give me a focused study plan.',
      source: 'generic',
      kind: 'plan',
    },
  ];
  if (includeExtra) {
    base.push({
      id: 'generic-schedule',
      title: 'Schedule next study block',
      prompt:
        'Schedule a 1h study session for my highest-priority subject in my next open slot today.',
      source: 'generic',
      kind: 'schedule',
    });
  }
  return base;
}

export function buildActivityDigest(input: ActivityDigestInput): ActivityDigestResult {
  const subjectNames = new Map(
    input.subjects.map((s) => [s.id, s.code ? `${s.code} (${s.name})` : s.name]),
  );

  const recentChats = input.conversations
    .filter((chat) => chat.messages.length > 0)
    .slice(0, 3)
    .map((chat) => {
      const lastUser = [...chat.messages].reverse().find((m) => m.role === 'user');
      return {
        id: chat.id,
        title: compactLine(chat.title || 'Previous chat', 64),
        lastTopic: compactLine(lastUser?.text || chat.title || '', 96),
      };
    });

  const sortedNotes = [...input.notes]
    .filter((n) => Boolean(n.title.trim()) && (n.content.trim().length > 0 || Boolean(n.pdf?.pages?.length)))
    .sort((a, b) => {
      if (a.id === input.selectedNoteId) return -1;
      if (b.id === input.selectedNoteId) return 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, 3);

  const recentFocus = [...input.focusHistory]
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
    .slice(0, 2);

  const upcomingExams = [...input.exams]
    .filter((e) => Boolean(e.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 2);

  const openTasks = input.tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const weight = { high: 0, medium: 1, low: 2 } as const;
      return (weight[a.priority as keyof typeof weight] ?? 2) - (weight[b.priority as keyof typeof weight] ?? 2);
    })
    .slice(0, 2);

  const recentQuizzes = input.quizzes
    .filter((q) => typeof q.lastScore === 'number')
    .slice(0, 2);

  const recentSessions = input.sessions
    .filter((s) => s.status === 'completed' || s.status === 'upcoming')
    .slice(0, 2);

  const digestLines: string[] = [];
  if (recentChats.length > 0) {
    digestLines.push(
      `Recent Pip chats: ${recentChats.map((c) => `"${c.title}" (${c.lastTopic})`).join('; ')}`,
    );
  }
  if (sortedNotes.length > 0) {
    digestLines.push(
      `Recent notes: ${sortedNotes
        .map((n) => {
          const subj = n.subjectId ? subjectNames.get(n.subjectId) : undefined;
          return subj ? `"${compactLine(n.title, 48)}" [${subj}]` : `"${compactLine(n.title, 48)}"`;
        })
        .join('; ')}`,
    );
  }
  if (recentFocus.length > 0) {
    digestLines.push(
      `Recent focus sessions: ${recentFocus
        .map((f) => `"${compactLine(f.taskTitle, 44)}" (${f.durationMinutes}m)`)
        .join('; ')}`,
    );
  }
  if (recentQuizzes.length > 0) {
    digestLines.push(
      `Recent quizzes: ${recentQuizzes
        .map((q) => `"${compactLine(q.title, 44)}" (${q.lastScore}%)`)
        .join('; ')}`,
    );
  }
  if (upcomingExams.length > 0) {
    digestLines.push(
      `Upcoming exams: ${upcomingExams
        .map((e) => `"${compactLine(e.title, 44)}" on ${e.date}`)
        .join('; ')}`,
    );
  }
  if (openTasks.length > 0) {
    digestLines.push(
      `Open tasks: ${openTasks.map((t) => `"${compactLine(t.title, 44)}"`).join('; ')}`,
    );
  }
  if (recentSessions.length > 0) {
    digestLines.push(
      `Calendar sessions: ${recentSessions
        .map((s) => `"${compactLine(s.title, 44)}" (${s.status}, ${s.date})`)
        .join('; ')}`,
    );
  }

  const fallbackActivityStarters: ActivityStarterItem[] = [];

  if (recentChats[0]) {
    const label = compactLine(
      recentChats[0].title !== 'New chat' ? recentChats[0].title : recentChats[0].lastTopic,
      54,
    );
    fallbackActivityStarters.push({
      id: `activity-chat-${recentChats[0].id}`,
      title: `Continue ${label}`,
      prompt: `Continue helping me with my recent topic "${label}". Summarize where we left off and walk me through a practice problem or next step.`,
      source: 'activity',
      kind: 'chat',
    });
  }

  if (sortedNotes[0]) {
    const noteTitle = compactLine(sortedNotes[0].title, 48);
    fallbackActivityStarters.push({
      id: `activity-note-${sortedNotes[0].id}`,
      title: `Quiz me on ${noteTitle}`,
      prompt: `From my note "${sortedNotes[0].title}", summarize the core concepts concisely and create 5 active-recall practice questions.`,
      source: 'activity',
      kind: 'quiz',
    });
  }

  if (upcomingExams[0] && fallbackActivityStarters.length < 3) {
    const examTitle = compactLine(upcomingExams[0].title, 48);
    fallbackActivityStarters.push({
      id: `activity-exam-${examTitle}`,
      title: `Prep plan for ${examTitle}`,
      prompt: `Build a focused exam prep plan for "${upcomingExams[0].title}" (${upcomingExams[0].date}) using my weak syllabus topics and open study slots.`,
      source: 'activity',
      kind: 'plan',
    });
  } else if (recentFocus[0] && fallbackActivityStarters.length < 3) {
    const focusTitle = compactLine(recentFocus[0].taskTitle, 46);
    fallbackActivityStarters.push({
      id: `activity-focus-0`,
      title: `Review ${focusTitle}`,
      prompt: `Based on my recent ${recentFocus[0].durationMinutes}-minute focus session on "${recentFocus[0].taskTitle}", quiz me on key takeaways and suggest the next step.`,
      source: 'activity',
      kind: 'note',
    });
  } else if (openTasks[0] && fallbackActivityStarters.length < 3) {
    const taskTitle = compactLine(openTasks[0].title, 46);
    fallbackActivityStarters.push({
      id: `activity-task-0`,
      title: `Schedule "${taskTitle}"`,
      prompt: `Find my next open calendar slot today and schedule a focused study session to complete "${openTasks[0].title}".`,
      source: 'activity',
      kind: 'schedule',
    });
  }

  const digest = digestLines.join('\n');
  const hasActivity = digest.length > 0 && fallbackActivityStarters.length > 0;

  return {
    hasActivity,
    digest,
    fingerprint: hashFingerprint(digest),
    fallbackActivityStarters: fallbackActivityStarters.slice(0, 3),
  };
}

export function buildStarterPrompt(digest: string): string {
  return [
    'Generate 2 or 3 concise, single-line starter action buttons for Pip (a study assistant) tailored to this student’s recent StudyFlow activity.',
    'Rules:',
    '- Return ONLY a valid JSON array of 2 to 3 objects. No markdown prose before or after.',
    '- Each object must have: "title" (4 to 8 words max, plain text, no quotes or emojis), "prompt" (a helpful 1-2 sentence prompt Pip will execute when clicked), and "kind" (one of "chat", "quiz", "note", "plan", "schedule").',
    '- Reference concrete subjects, notes, chats, quizzes, or exams from the activity below without inventing nonexistent records.',
    '- Keep each title crisp so it fits cleanly on a single list row.',
    '',
    'Recent student activity:',
    digest,
  ].join('\n');
}

export function parseAiStarterResponse(rawText: string): ActivityStarterItem[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
  const jsonSlice = arrayMatch ? arrayMatch[0] : cleaned;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const seenTitles = new Set<string>();
  const results: ActivityStarterItem[] = [];

  for (let i = 0; i < parsed.length && results.length < 3; i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const rawTitle = typeof record.title === 'string' ? record.title : '';
    const rawPrompt = typeof record.prompt === 'string' ? record.prompt : '';
    const title = compactLine(rawTitle.replace(/^["'`-]+|["'`]+$/g, ''), 64);
    const prompt = rawPrompt.replace(/\s+/g, ' ').trim().slice(0, 400);
    if (title.length < 4 || prompt.length < 8) continue;

    const normalizedKey = title.toLowerCase();
    if (seenTitles.has(normalizedKey)) continue;
    seenTitles.add(normalizedKey);

    const rawKind = typeof record.kind === 'string' ? record.kind.trim().toLowerCase() : 'chat';
    const kind: StarterKind = VALID_KINDS.has(rawKind as StarterKind) && rawKind !== 'file'
      ? (rawKind as StarterKind)
      : 'chat';

    results.push({
      id: `ai-activity-${i}-${hashFingerprint(normalizedKey)}`,
      title,
      prompt,
      source: 'activity',
      kind,
    });
  }

  return results;
}
