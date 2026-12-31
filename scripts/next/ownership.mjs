// Run from the repository root. The integration branch supplies the trusted PR copy.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const branches = new Map([
  ['work/pip-intelligence','pip'], ['work/app-motion','motion'],
  ['work/pip-interface','window'], ['work/bug-fixes','bugs'], ['work/achievements','awards']
]);

export function owner(file) {
  const evidence = /^(?:docs\/next\/status\/(pip|motion|window|bugs|awards)\.md$|tests\/next\/(pip|motion|window|bugs|awards)\/)/.exec(file);
  if (evidence) return evidence[1] || evidence[2];
  const path = file.replace(/^\.studyflow-preview\//, '');
  if (/^src\/(components\/shell\/(AchievementGallery\.tsx|achievementGallery\.css)|achievements\/|companion\/ProgressPanel\.)/.test(path)) return 'awards';
  if (/^src\/(assistant\/(PipWindow\.|pipDesktop\.|pipWindow\.|window\/)|main\.offline\.tsx$|reminders\/|components\/views\/SettingsView\.tsx$)/.test(path)) return 'window';
  if (/^src\/(assistant\/(AssistantChat\.|FloatingAssistant\.|ChatBubble\.|AssistantMarkdown\.|chat\.css|assistant\.css|ui\/|components\/PipChatPrimitives\.)|components\/ui\/pip\/)/.test(path)) return 'motion';
  if (/^src\/(assistant\/|desktop\/assistantBridge\.)/.test(path) || /^(tests\/pip\/|offline\/(pip-learning\.cjs|features\/context\/)|src-tauri\/assistant\/src\/)/.test(file)) return 'pip';
  if (/^src\/(components\/(focus\/|views\/FocusTimerView\.)|context\/AppContext\.|domain\/workspace(Types|Validation)\.|study\/history\.|utils\/(focus|soundAlert|studyRecords|pomodoro)|desktop\/databaseImport\.|account\/restoreStore\.)/.test(path) || /^(pomodoro\.|tests\/companion-pomodoro-overtime\/|src-tauri\/src\/focus_(geometry|window)\.rs$)/.test(path)) return 'bugs';
  if (/^(src-tauri\/(src\/(main|pip_snip|pip_window|reminders|reminder_windows|single_instance)\.rs|capabilities\/pip\.json|Cargo\.(lock|toml)|tauri(\.offline)?\.conf\.json|icons\/)|\.studyflow-preview\/reminders\.test\.ts$|offline\/windows-ui\.py$|tests\/pip-window\/)/.test(file)) return 'window';
  return 'coordinator';
}

export function check(branch, paths) {
  const lane = branches.get(branch);
  if (!lane) throw Error('Expected one of the five assigned work branches');
  const errors = paths.filter(p=>owner(p)!==lane).map(p=>JSON.stringify(p)+' belongs to '+owner(p));
  if (errors.length) throw Error(errors.join('\n'));
  return lane;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args)=>execFileSync('git', args, {encoding:'utf8'}).trimEnd();
  const [branch=git('branch','--show-current'),base='origin/integration/next',head='HEAD'] = process.argv.slice(2);
  const revision = ref=>git('rev-parse','--verify','--end-of-options',ref+'^{commit}');
  const start = git('merge-base',revision(base),revision(head));
  const paths = git('diff','--no-renames','--name-only','-z',start,revision(head),'--').split('\0').filter(Boolean);
  console.log('Checked', paths.length, 'committed paths for', check(branch,paths));
}
