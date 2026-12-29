// Run from the repository root. The integration branch supplies the trusted PR copy.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const branches = new Map([
  ['work/pip-intelligence','pip'], ['work/app-motion','motion'],
  ['work/pip-interface','window'], ['work/bug-fixes','bugs']
]);

export function owner(file) {
  const evidence = /^(?:docs\/next\/status\/(pip|motion|window|bugs)\.md$|tests\/next\/(pip|motion|window|bugs)\/)/.exec(file);
  if (evidence) return evidence[1] || evidence[2];
  const desk = file.replace(/^\.studyflow-preview\/src\//, '');
  if (desk !== file) {
    if (/^assistant\/(AssistantChat\.tsx|FloatingAssistant\.tsx|ChatBubble\.tsx|PipWindow\.tsx|pipDesktop\.ts|pipWindow\.css|chat\.css|assistant\.css|window\/.*)$/.test(desk) || desk==='main.offline.tsx') return 'window';
    if (/^(assistant\/|context\/AppContext\.tsx$|domain\/workspace(Types|Validation)\.ts$)/.test(desk)) return 'pip';
    if (/^(index\.css$|motion\/|components\/(shell|ui)\/|components\/views\/PlannerView\.tsx$)/.test(desk)) return 'motion';
    if (/^(reminders\/|companion\/|updater\/|components\/views\/SettingsView\.tsx$)/.test(desk)) return 'bugs';
  }
  if (/^(tests\/pip\/|offline\/pip-learning\.cjs$)/.test(file)) return 'pip';
  if (/^(src-tauri\/(src\/(main|pip_snip|pip_window)\.rs|assistant\/src\/lib\.rs|capabilities\/pip\.json|Cargo\.(lock|toml))|src\/assistant\/AssistantChat\.tsx)$/.test(file)) return 'window';
  if (/^(src\/mobile\/standalone\/(motion\/.*|[^/]+\.css|PhoneNavigation\.tsx|Welcome\.tsx)|tests\/mobile\/perf\/transitions\.mjs|tests\/standalone\/layout\.cjs)$/.test(file)) return 'motion';
  if (/^(src\/(mobile\/|companion\/|updater\/|components\/views\/SettingsView\.tsx$)|android\/app\/src\/main\/java\/|tests\/(mobile|lan|standalone|verification)\/|\.studyflow-preview\/reminders\.test\.ts$|offline\/windows-ui\.py$|src-tauri\/(restore-offline\.nsh|src\/(reminders?|reminder_windows|updater|android_catalog)\.rs)$|(?:\.studyflow-preview\/)?public\/android-download\.svg$)/.test(file)) return 'bugs';
  return 'coordinator';
}

export function check(branch, paths) {
  const lane = branches.get(branch);
  if (!lane) throw Error('Expected one of the four assigned work branches');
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
