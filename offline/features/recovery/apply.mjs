import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

if (process.env.STUDYFLOW_DISPOSABLE !== '1') throw Error('Recovery requires STUDYFLOW_DISPOSABLE=1');
const load = path => readFileSync(path,'utf8');
if (!existsSync('src/OfflineImport.tsx') || !load('src/main.tsx').includes('window.offlineHost=host;') ||
    !load('src/assistant/AssistantChat.tsx').includes('function pipState('))
  throw Error('Run node offline/prepare.mjs in a disposable repository root before installing recovery');

const dest = 'src/assistant/recovery';
if (existsSync(dest)) throw Error('Recovery destination exists. Use a fresh disposable checkout.');
const edits = new Map();
function insert(path, anchor, replacement) {
  const text = edits.get(path) ?? load(path);
  if (text.split(anchor).length !== 2) throw Error('Recovery expected one anchor in '+path+': '+anchor);
  edits.set(path,text.replace(anchor,()=>replacement));
}
const shell = 'src/App.tsx';
const chat = 'src/assistant/AssistantChat.tsx';
const context = 'src/context/AppContext.tsx';
insert(shell, 'const StudyFlowShell: React.FC = () => {',
  "import { RecoveryDialog } from './assistant/recovery/Recovery';\nconst StudyFlowShell: React.FC = () => {");
insert(shell, '<QuickModals />', '<QuickModals />\n      <RecoveryDialog />');
insert(chat, 'export function AssistantChat(',
  "import { RecoveryButton } from './recovery/Recovery';\nexport function AssistantChat(");
insert(chat, '<div className="pip-composer-inner">', '<div className="pip-composer-inner">\n              <RecoveryButton />');
insert(context, 'hasPendingCalendarWrites: () => boolean;',
  'recoveryPending: () => boolean;\n  hasPendingCalendarWrites: () => boolean;');
insert(context, 'hasPendingCalendarWrites: () => !mountedWorkspaceRef.current',
  'recoveryPending: () => goalLinkWritesPendingNow() || latestFocusTimerOrder.current.through !== issuedFocusTimerDispatch.current,\n        hasPendingCalendarWrites: () => !mountedWorkspaceRef.current');
insert(context, "Partial<Pick<StudySession, 'title' | 'location' | 'alarms'>>",
  "Partial<Pick<StudySession, 'title' | 'location' | 'alarms' | 'notes'>>");
insert(context, "location: fields.location || 'Study Workspace', notes: task.description,",
  "location: fields.location || 'Study Workspace', notes: fields.notes ?? task.description,");

const sources = ['lessons.ts','plan.ts','changes.ts','Recovery.tsx'].map(file =>
  [dest+'/'+file,load('offline/features/recovery/'+file)]);
mkdirSync(dest);
for (const [file,text] of [...sources,...edits]) writeFileSync(file,text);
console.log('Installed offline Pip lesson recovery');
