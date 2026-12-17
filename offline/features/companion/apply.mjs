// Run once from the root of a freshly prepared, disposable offline checkout.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

if (process.env.STUDYFLOW_DISPOSABLE !== '1')
  throw Error('Local Pip requires STUDYFLOW_DISPOSABLE=1 in a disposable checkout');
const read = (file) => readFileSync(file, 'utf8');
if (
  !existsSync('src/OfflineImport.tsx') ||
  JSON.parse(read('src-tauri/tauri.conf.json')).identifier !== 'io.github.gaganaweerakoon.studyflowoffline'
)
  throw Error('Run node offline/prepare.mjs first from the disposable StudyFlow root');

const target = 'src/assistant/localCompanion';
if (existsSync(target)) throw Error(target + ' already exists. Use a fresh prepared checkout.');
const edits = new Map();
function patch(name, change) {
  const file = 'src/assistant/' + name + '.tsx';
  let source = read(file);
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  source = source.replaceAll('\r\n', '\n');
  const index = (anchor) => {
    const pos = source.indexOf(anchor);
    if (pos < 0 || pos !== source.lastIndexOf(anchor))
      throw Error(file + ': expected exactly one anchor ' + JSON.stringify(anchor));
    return pos;
  };
  const replace = (anchor, replacement) => {
    const start = index(anchor);
    source = source.slice(0, start) + replacement + source.slice(start + anchor.length);
  };
  const range = (first, stop, replacement) => {
    const start = index(first),
      end = index(stop);
    if (end <= start) throw Error(file + ': reversed anchors ' + first + ' and ' + stop);
    source = source.slice(0, start) + replacement + '\n\n' + source.slice(end);
  };
  const component = (symbol, anchor) =>
    replace(anchor, 'import { ' + symbol + " } from './localCompanion/LocalPip';" + '\n' + anchor);
  change({ replace, range, component });
  edits.set(file, source.replaceAll('\n', eol));
}

patch('FloatingAssistant', ({ replace, component }) => {
  component('LocalPrompt', "import { useFloatingPosition } from '../hooks/useFloatingPosition';");
  const anchor = '      {petOpen && (';
  replace(
    anchor,
    '      {!petOpen && <LocalPrompt anchor={panelStyle} restore={() => launcher.current?.focus()} />}\n' +
      anchor,
  );
});
patch('CompanionInbox', ({ replace, component }) => {
  component('LocalAgenda', "import { useAssistant } from './AssistantContext';");
  const strip = '      {/* Upcoming Agreed Follow-ups Strip (only when scheduled follow-ups exist) */}';
  replace(
    strip,
    '      <LocalAgenda settings={assistant.openSettings} close={() => assistant.setPetOpen(false)} />\n' +
      strip,
  );
  replace(
    'const outreachEnabled = Boolean(app.preferences.pipCheckIns?.enabled);',
    'const local = app.preferences.localPip;\n  const outreachEnabled = local?.before || local?.after || local?.recap;',
  );
  replace(
    'Want Pip to text first occasionally while StudyFlow is open?',
    'Want a local reminder while StudyFlow is open?',
  );
  replace('Turn on Companion check-ins', 'Set up local check-ins');
});
patch('AssistantSettings', ({ range, component }) => {
  component('LocalSettings', "import { useAssistant } from './AssistantContext';");
  range('  const checkIns = preferences.pipCheckIns;', '  const openModal = (tab: UsageModalTab)', '');
  range(
    '      {/* 3. Companion & Local Check-ins */}',
    '      <div className="pt-5 space-y-2" style={{ borderTop: \'1px solid var(--border-subtle)\' }}>\n        <label htmlFor="pip-tone"',
    '      <LocalSettings />',
  );
});
patch('AssistantContext', ({ range }) => {
  range(
    '  const pastMilestones = useRef<Set<string> | undefined>(undefined);',
    '  const keys = useRef<Partial<Record<Provider, string>>>({});',
    '',
  );
  range(
    '  // Unified local Companion outreach & scheduled follow-up delivery loop',
    '  // Handle queued askPip triggers cleanly once UI switches',
    '  // Only LocalPrompt schedules outreach in the offline edition.\n  const runCompanionOutreachCheck = useCallback(async () => {}, []);',
  );
});

const files = ['rules.ts', 'LocalPip.tsx', 'local.css'].map((name) => {
  const source = new URL(name + (name.endsWith('.tsx') ? '.in' : ''), import.meta.url);
  if (!existsSync(source)) throw Error('Missing local Pip source ' + source);
  return [source, target + '/' + name];
});
// Validate every anchor and source before writing anything.
mkdirSync(target);
for (const [from, to] of files) copyFileSync(from, to);
for (const [file, content] of edits) writeFileSync(file, content);
console.log('Installed offline local Pip check-ins');
