import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.env.STUDYFLOW_DISPOSABLE !== '1') {
  throw Error('Today requires STUDYFLOW_DISPOSABLE=1 in a disposable checkout.');
}
const read = path => readFileSync(path, 'utf8');
const root = 'src/assistant';
if (resolve('offline/features/today') !== import.meta.dirname ||
    !existsSync('src/OfflineImport.tsx') ||
    JSON.parse(read('src-tauri/tauri.conf.json')).productName !== 'StudyFlow Offline') {
  throw Error('Run node offline/prepare.mjs first from the disposable repository root.');
}
if (existsSync(root + '/today')) throw Error('Today destination exists. Use a fresh prepared copy.');

// Validate every insertion before writing anything. Preserve surrounding edits and line endings.
const edits = new Map();
function insert(file, anchor, addition, before = false) {
  const path = root + '/' + file + '.tsx';
  const source = edits.get(path) ?? read(path);
  const index = source.indexOf(anchor);
  if (index < 0 || index !== source.lastIndexOf(anchor)) {
    throw Error('Today expected one anchor in ' + path + ' — ' + anchor);
  }
  const offset = before ? index : index + anchor.length;
  const text = source.includes('\r\n') ? addition.replaceAll('\n', '\r\n') : addition;
  edits.set(path, source.slice(0, offset) + text + source.slice(offset));
}

const context = 'AssistantContext';
const chat = 'AssistantChat';
const companion = 'CompanionInbox';
const intentImport = "\nimport { todayIntent } from './today/today';";
insert(context, "import { resolveCompanionFocus } from './companionFocus';", intentImport);
insert(context, "const [pipTab, setPipTab] = useState<'study' | 'companion'>('study');", `
  const [todayView, setTodayView] = useState<ReturnType<typeof todayIntent>>(null);`);
insert(context, '    setPipTab,', '\n    todayView, setTodayView,');
for (const [variable, draft, setter] of [
  ['overridePrompt', 'draft', 'setDraft'],
  ['overrideText', 'companionDraft', 'setCompanionDraft'],
]) {
  insert(context, 'const typed = (' + variable + ' ?? ' + draft + ').trim();', `
    const localToday = todayIntent(typed);
    if (localToday) {
      setTodayView(localToday);
      if (${variable} === undefined) ${setter}('');
      return;
    }
    setTodayView(null);`);
}

insert(chat, "import { localDay } from './workspaceContext';",
  intentImport + "\nimport { TodayPanel } from './today/TodayPanel';");
insert(chat, '          <div className="pip-mode-strip">', `
            <button type="button" className="pip-mode-tab pip-today-toggle"
              aria-expanded={!!assistant.todayView}
              onClick={() => assistant.setTodayView(assistant.todayView ? null : 'now')}>
              <CalendarClock size={14} aria-hidden="true" /> Today
            </button>`);
insert(chat, '          {isCompanionTab ? (', `          {assistant.todayView && (
            <TodayPanel app={app} timezone={assistant.settings.timezone} intent={assistant.todayView}
              paused={!assistant.includeContext || assistant.draftMentions.dismissedChannels.some(
                channel => ['calendar', 'tasks', 'syllabus', 'focus'].includes(channel))}
              close={() => assistant.setTodayView(null)} />
          )}
`, true);
insert(chat, '(!isLocalCommand(canonicalDraft.canonicalPrompt) &&', ' !todayIntent(assistant.draft) &&');
insert(companion, "import { useAssistant } from './AssistantContext';", intentImport);
insert(companion, 'disabled={!assistant.companionDraft.trim() || !assistant.available', ' && !todayIntent(assistant.companionDraft)');

const modules = ['today.ts', 'TodayPanel.tsx', 'today.css'].map(name => [
  name, read(resolve(import.meta.dirname, name.endsWith('.css') ? name : name + '.in')),
]);
mkdirSync(root + '/today');
for (const [name, source] of modules) writeFileSync(root + '/today/' + name, source, { flag: 'wx' });
for (const [path, source] of edits) writeFileSync(path, source);
console.log('Installed local Pip Today in Study Chats and Companion.');
