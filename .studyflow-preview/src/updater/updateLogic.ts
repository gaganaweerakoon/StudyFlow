export const APP_VERSION = '2.5.1';
export const GITHUB_REPO_URL = 'https://github.com/gaganaweerakoon/StudyFlow';
export const GITHUB_RELEASES_URL = 'https://github.com/gaganaweerakoon/StudyFlow/releases';
export const GITHUB_LATEST_RELEASE_URL = 'https://github.com/gaganaweerakoon/StudyFlow/releases/latest';

export interface ReleaseChangelogEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const RELEASE_CHANGELOG: ReleaseChangelogEntry[] = [
  {
    version: '2.5.1',
    date: '1 January 2027',
    title: 'Recurring classes on paired phones',
    highlights: [
      'Sync recurring blocks for this month and next month, including rescheduled classes and exceptions.',
      'Keep your existing pairing. Open StudyFlow on both devices to refresh the phone planner.',
    ],
  },
  {
    version: '2.5.0',
    date: '1 January 2027',
    title: 'Recurring classes, Pip follow-ups and smaller Windows updates',
    highlights: [
      'Schedule Class blocks and choose an optional last day for any repeating block.',
      'Edit or delete one occurrence, this and future occurrences, or the entire series. Review deletions before confirming.',
      'Pip keeps the details you provide and asks for missing planner or timer settings. Ask Pip to set or clear an end date.',
      'Future compatible updates can download just the changes. See the size and savings before you start.',
      'Follow Pip’s progress as it prepares a reply and review completed steps afterward.',
    ],
  },
  {
    version: '2.4.1',
    date: '31 December 2026',
    title: 'Send Pip messages without extra prompts',
    highlights: [
      'Send from the main chat or pop-out without switching windows to confirm.',
      'Pip still respects the sources you enable in privacy settings.',
    ],
  },
  {
    version: '2.4.0',
    date: '31 December 2026',
    title: 'Take Pip with you and recover forgotten timers',
    highlights: [
      'Open the same Pip conversation in a separate window with your theme, draft and files.',
      'Follow request activity, reopen available attachments and choose when to review sharing before sending.',
      'Keep a long-running focus session going or correct its end time before it counts toward your progress.',
      'Pomodoro remembers your last study and break lengths, starting at 50 and 10 minutes. Listen for longer end cues.',
      'See medal progress and pinned badges more clearly. Open a Windows reminder or mark it as read.',
      'Keep editor drafts safe from the global search shortcut and read your planner at higher zoom.',
    ],
  },
  {
    version: '2.3.0',
    date: '30 December 2026',
    title: 'Plan your catch-up with Pip',
    highlights: [
      'Compare catch-up plans in Study Tools and review selected changes before saving.',
      'Choose what Pip can use and keep saved preferences out of temporary conversations.',
      'Open Pip in a separate window. Press Alt+P to select part of the screen and review it before sending.',
      'Test Windows alerts in Settings and use reduced motion when navigating.',
      'Set study and break lengths on the Pomodoro clock. Every fourth round earns a longer break.',
      'See the Delete button clearly when confirming a goal removal in light mode.',
    ],
  },
  {
    version: '2.2.7',
    date: '27 December 2026',
    title: 'Edit session history on your PC',
    highlights: [
      'Open Analytics → History to correct a session’s title, study time or focus rating.',
      'See the time you edited on Android in your Windows history and study totals after syncing.',
      'Find sessions by subject code as well as subject name.',
      'Share the remaining break time and pause state with compatible Android versions.',
    ],
  },
  {
    version: '2.2.6',
    date: '24 December 2026',
    title: 'Study reminders and a compact focus timer',
    highlights: [
      'Plan session, sleep and break reminders in Settings → Notifications. Use the gear beside your profile.',
      'Open a reminder to review the relevant page, snooze an alert or check what is coming up in the inbox.',
      'Drag the smaller floating timer into place. It fades when idle.',
      'Enable startup in General to see today’s plan when you sign in to Windows.',
    ],
  },
  {
    version: '2.2.1',
    date: '22 December 2026',
    title: 'Android companion on your local network',
    highlights: [
      'Pair an Android device in Mobile Companion and confirm matching codes.',
      'Review study records and create recovery copies before the first merge.',
      'Choose which conflicting changes to keep after working offline.',
    ],
  },
  {
    version: '2.2.0',
    date: '21 December 2026',
    title: 'A redesigned study workspace',
    highlights: [
      'Plan your day with a redesigned dashboard, sidebar, zoomable planner and focus timer.',
      'Expand subjects, units and chapters in the syllabus table to review progress and confidence.',
      'Search notes, organize flashcards, review practice tests and browse exams in the new calendar.',
      'Keep your local workspace, keyboard shortcuts, backups and in-app updates.',
    ],
  },
  {
    version: '2.1.7',
    date: '19 December 2026',
    title: 'Study with Pip using lessons, graphs and practice tests',
    highlights: [
      'Select Study this reply or open Study Tools to turn an explanation or your own text into practice questions.',
      'Explore equations and simulations, trace points and run short MicroPython programs offline.',
      'Practice with flashcards, take a timed quiz and review the questions you missed.',
      'For an optional Gemini lesson, choose a teaching style and review the excerpts before sending. Track usage and set limits in Settings.',
    ],
  },
  {
    version: '2.1.6',
    date: '19 December 2026',
    title: 'Customize Pip and explore your achievements',
    highlights: [
      'Give Pip a name, upload an avatar or create a random one offline. Choose from 1,920 combinations without an API key.',
      'See locked medals in color and preview titles and accessories before you earn them.',
      'Open Today in Pip to see your schedule, recordings and local check-ins without losing chat space.',
      'Try the larger Notes icons, three new themes and text size controls. Smart Accent now defaults to off.',
      'Charts, Goals, Focus Timer and Planner are easier to read at larger text sizes.',
    ],
  },
  {
    version: '2.1.5',
    date: '18 December 2026',
    title: 'Return to StudyFlow Offline',
    highlights: [
      'Removes the ChatGPT connection and bundled relay. Your workspace stays on this PC.',
      'If you started a Cloudflare tunnel in PowerShell, stop it with Ctrl+C.',
    ],
  },
  {
    version: '2.1.3',
    date: '18 December 2026',
    title: 'Text zoom, Smart Accent and SQLite export',
    highlights: [
      'Choose from six offline fonts, adjust text size from 90% to 130%, and use a separate monospace font for numbers and code.',
      'Smart Accent follows your current subject. You can also adjust contrast, motion and panel corners in Appearance.',
      'Open recordings from Pip Today in your browser. Charts show at most two decimal places for study hours.',
      'Export a verified SQLite file in Data & Backup and preview it on another PC before restoring.',
      'Pip now lists stable Gemini models. Saved preview selections fall back to Flash Lite.',
    ],
  },
  {
    version: '2.1.2',
    date: '18 December 2026',
    title: 'More accurate study time and safer restores',
    highlights: [
      'Overnight focus sessions now credit each day separately, even when you change the linked task or pause for a break.',
      'The Dashboard, Analytics and Pip use recorded study time. Completing a plan alone adds no minutes.',
      'StudyFlow checks backup contents and looks for recent edits before replacing your workspace.',
    ],
  },
  {
    version: '2.1.1',
    date: '18 December 2026',
    title: 'Local backups and study time recovery',
    highlights: [
      'Back up now or restore a verified snapshot in Settings → Data & Backup. Keep seven previous versions.',
      'Find the latest copy at %LOCALAPPDATA%\\StudyFlow\\Backups\\StudyFlow-Backup.studyflow.sqlite.',
      'Resume interrupted focus or save elapsed work. Log and edit study time in Focus Timer → History without completing the task.',
      'Split active study across midnight and keep same-title Pip tasks separate by subject.',
    ],
  },
  {
    version: '2.1.0',
    date: '18 December 2026',
    title: 'Achievements and Pip rewards',
    highlights: [
      'Explore 29 medals and two desk trophies. Pin up to three favorites to your showcase.',
      'Check the exact requirements for your next tier and see which past focus blocks qualify.',
      'Preview four accessories for Pip, equip compatible items and collect six study titles.',
      'Keep rewards in your local workspace. Celebrations wait until you return from focus.',
      'The floating timer background is 50% transparent while idle. Hover or use the keyboard for a solid background.',
    ],
  },
  {
    version: '2.0.2',
    date: '17 December 2026',
    title: 'Responsive Planner & Redesigned Focus Timer',
    highlights: [
      'Use the full workspace in all four Planner views. Open Tasks on narrow windows for study load and scheduling.',
      'Scroll the full task list and see upcoming study sessions when space allows.',
      'Pause and resume in the floating timer, expand session details or hide it until you choose to reopen it.',
      'The widget remembers its size and keeps clear of the Windows taskbar.',
    ],
  },
  {
    version: '2.0.1',
    date: '17 December 2026',
    title: 'Simpler navigation and readable lesson links',
    highlights: [
      'Search next to the sidebar toggle, with theme and notifications in the Dashboard greeting.',
      'Notes with Markdown web links open in Read mode. Select a lesson title to open your browser.',
      'Choose DM Sans, Plus Jakarta Sans, Lora or JetBrains Mono in Notes, even offline.',
    ],
  },
  {
    version: '2.0.0',
    date: 'Final Manual Windows x64 Release',
    title: 'Signed Auto-Updates, Always-on-Top Focus Window, Notes Ribbon & Faster Pip',
    highlights: [
      'Pip now clears sent messages immediately with an inline privacy preview and subtle thinking indicator — no recurring confirmation popups.',
      'Reclaimed the full top workspace bar into the left sidebar with compact tooltips, Ctrl+K search, quick create, theme popover, and notifications.',
      'Independent native Windows always-on-top Focus Timer overlay with compact/expanded modes and wall-clock sleep/resume reconciliation.',
      'Collapsible Office/Paint-style Notes ribbon (Home, Insert, Draw, View) with interactive ink drawings, equations, tables, and distraction-free mode.',
      'Consolidated 6-category Settings with branded SQLite database import, safe rollback backups, and signed automatic in-app updates.',
    ],
  },
];

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Returns >0 if `a > b`, <0 if `a < b`, 0 if equal.
 * Follows SemVer 2.0.0 precedence (prereleases sort lower than stable releases).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else {
      const diff = ai.localeCompare(bi);
      if (diff !== 0) return diff;
    }
  }
  return 0;
}

export function isNewerVersion(candidate: string, current = APP_VERSION): boolean {
  const pc = parseSemver(candidate);
  const pcur = parseSemver(current);
  if (!pc || !pcur) return false;
  return compareSemver(candidate, current) > 0;
}

/**
 * Exponential backoff for background update checks: 15m -> 30m -> 1h -> 2h -> 6h max.
 */
export function nextUpdateBackoffMs(consecutiveFailures: number): number {
  const baseMs = 15 * 60 * 1000;
  const maxMs = 6 * 60 * 60 * 1000;
  const exp = Math.max(0, Math.min(6, Math.floor(consecutiveFailures)));
  return Math.min(maxMs, baseMs * Math.pow(2, exp));
}

/**
 * Strict allowlist for external GitHub links opened from Settings > Updates & About.
 */
export function isAllowedGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname.toLowerCase() !== 'github.com') return false;
    const path = parsed.pathname.toLowerCase();
    return (
      path === '/gaganaweerakoon/studyflow' ||
      path.startsWith('/gaganaweerakoon/studyflow/')
    );
  } catch {
    return false;
  }
}

export interface ParsedLatestManifest {
  version: string;
  notes: string;
  pubDate?: string;
  downloadUrl: string;
  signature: string;
  sizeBytes: number | null;
}

/**
 * Validates a Tauri updater `latest.json` manifest for `windows-x86_64`, enforcing
 * HTTPS asset URLs, non-empty Ed25519 signature (never unsigned), and real byte size.
 */
export function parseLatestJsonMetadata(raw: unknown): ParsedLatestManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Update manifest is not a valid JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  if (!parseSemver(version)) {
    throw new Error('Update manifest has an invalid semantic version.');
  }
  const platforms = obj.platforms as Record<string, unknown> | undefined;
  const win = (platforms?.['windows-x86_64'] ?? platforms?.['windows-x86_64-nsis']) as
    | Record<string, unknown>
    | undefined;
  if (!win || typeof win !== 'object') {
    throw new Error('Update manifest does not contain a Windows x64 package.');
  }
  const downloadUrl = typeof win.url === 'string' ? win.url.trim() : '';
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(downloadUrl);
  } catch {
    throw new Error('Update package URL is invalid.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Update package URL must use HTTPS.');
  }
  const signature = typeof win.signature === 'string' ? win.signature.trim() : '';
  if (!signature || signature.length < 16) {
    throw new Error('Update package is missing a cryptographic signature and cannot be installed.');
  }
  const rawSize = win.size;
  const sizeBytes =
    typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize > 0
      ? Math.floor(rawSize)
      : null;

  return {
    version,
    notes: typeof obj.notes === 'string' ? obj.notes : '',
    pubDate: typeof obj.pub_date === 'string' ? obj.pub_date : undefined,
    downloadUrl: parsedUrl.href,
    signature,
    sizeBytes,
  };
}

export function buildUpdateNotificationId(version: string): string {
  return `studyflow-update-${version.replace(/[^0-9A-Za-z.-]/g, '')}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return 'Size verified on download';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDownloadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec < 1024 * 1024) return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}
