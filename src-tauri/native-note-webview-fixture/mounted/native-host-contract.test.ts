import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import test from 'node:test';
import {MOUNTED_COMMANDS} from './bridge';
import {BODY, TITLE, TASK, findMountedLabelControl, fixturePdf} from './native-scenario';

const root = (path: string) => new URL(path, import.meta.url);
const load = (path: string) => readFile(root(path), 'utf8');

function rustString(source: string, name: string) {
  const raw = new RegExp('const ' + name + ': &str = "([^"]+)";').exec(source)?.[1];
  assert.ok(raw, 'missing Rust fixture constant ' + name);
  return raw.replace(/\\u\{([0-9a-f]+)\}/giu, (_, point) => String.fromCodePoint(parseInt(point,16)))
    .replace(/\\n/gu, '\n');
}

test('mounted-only feature, alternate context and allowlist leave C3 untouched', async () => {
  const [cargo, host, context, mini, build] = await Promise.all([
    load('../Cargo.toml'), load('../src/mounted_main.rs'), load('./tauri.conf.json'),
    load('../src/main.rs'), load('../build.rs'),
  ]);
  assert.match(cargo, /name = "studyflow-mounted-notes-webview-fixture"\s+path = "src\/mounted_main.rs"\s+required-features = \["mounted-notes-webview"\]/u);
  assert.match(cargo, /^default = \[\]/mu);
  assert.match(host, /tauri::generate_context!\("mounted\/tauri.conf.json"\)/u);
  const configuration = JSON.parse(context);
  assert.deepEqual(configuration.build, {frontendDist:'dist'});
  assert.equal(configuration.identifier,'io.studyflow.mounted-notes-fixture');
  assert.equal(configuration.bundle.active,false);
  assert.match(configuration.app.security.csp,/worker-src 'self'/u);
  assert.match(build,/cfg\(feature = "mounted-notes-webview"\)/u);
  const registry = /generate_handler!\[([\s\S]*?)\]/u.exec(host)?.[1];
  assert.ok(registry);
  const sys = ['mounted_notes_request_close', 'mounted_notes_finalize_close','mounted_notes_fail'];
  assert.deepEqual(registry.split(',').map(x=>x.trim()).filter(Boolean).sort(),[...Object.values(MOUNTED_COMMANDS), ...sys].sort());
  assert.doesNotMatch(mini,/mounted_notes_(boot|finalize_close)/u);
  assert.doesNotMatch(registry,/save_snapshot|restore|wipe|provider/u);
});

test('native run and reopen map to the runner; event must prevent actual close before signaling renderer', async () => {
  const [host, launcher, driver] = await Promise.all([
    load('../src/mounted_main.rs'), load('../scripts/run-mounted-windows.ps1'), load('./native-scenario.ts'),
  ]);
  const phases = [...launcher.matchAll(/^\s*Invoke-Phase -Phase '([a-z-]+)' -ExpectedExit (\d+) -Session \$session$/gmu)]
    .map(([,phase,exit])=>[phase,Number(exit)]);
  assert.deepEqual(phases,[['interrupt',48],['recover',0],['run',0],['reopen',0]]);
  for (const [phase] of phases) assert.match(host,new RegExp('"'+phase+'"\\s*=>\\s*Ok\\(Self::','u'));
  assert.match(launcher,/Invoke-MountedScenario -Cold \$false\s+Invoke-MountedScenario -Cold \$true/u);
  assert.match(launcher,/Assert-SterileWebView2/u);
  assert.match(launcher,/STUDYFLOW_MOUNTED_NOTES_PREFLIGHT/u);
  assert.match(launcher,/studyflow-mounted-note-fixture-/u);
  assert.match(host,/get_webview_window\(WINDOW\)[^\n]*\.close\(\)/u);
  const event = /if let WindowEvent::CloseRequested \{ api, \.\. \} = event \{([\s\S]*?)\n {20}\}/u.exec(host)?.[1] ?? '';
  assert.match(event,/^\s*api\.prevent_close\(\);/u);
  assert.match(event,/close_requested\.swap\(true[\s\S]*?__STUDYFLOW_MOUNTED_ON_CLOSE__/u);
  assert.match(driver,/dirty && !closeSeen\) await closeOpened/u);
  assert.match(driver,/root\.inert = true[\s\S]*?releaseClose\(\)[\s\S]*?closeHook\(\)/u);
  assert.match(host,/!lane\.task_saved_during_close/u);
  assert.match(host,/fixture\.close_receipt\(&start, &receipt\.operation_id\)\?/u);
});

test('hard native interruption precedes IPC reply; cold launch uses pending SQLite proof and not an old draft', async () => {
  const [host, launcher, driver, entry] = await Promise.all([
    load('../src/mounted_main.rs'), load('../scripts/run-mounted-windows.ps1'), load('./native-scenario.ts'), load('./entry.tsx'),
  ]);
  const submit = host.split('fn mounted_notes_submit_reviewed')[1].split('#[tauri::command]')[0];
  assert.match(submit,/submit_new_note\([\s\S]*?if state.phase == Phase::Interrupt \{[\s\S]*?exit\(48\)[\s\S]*?let response/u);
  assert.match(host,/phase == Phase::Recover[\s\S]*?start.pending_operation_id[\s\S]*?read_verified\(&fixture.path[\s\S]*?proof:None/u);
  assert.match(launcher,/Interrupted process emitted a false success marker/u);
  const recovery = driver.split("if (phase === 'recover')")[1].split("await native(HOST_CLOSE);")[0];
  assert.doesNotMatch(recovery,/MOUNTED_COMMANDS\.submit|Save reviewed note in fixture/u);
  assert.match(recovery,/fixture_readback_required[\s\S]*?cold\.hydrate\(\)[\s\S]*?cold\.acknowledge\(\)[\s\S]*?Add unrelated fixture task/u);
  assert.match(entry,/inert=\{bridge.phase === 'recover' && !recoveryVerified\}/u);
  assert.match(entry,/key='verified-native-snapshot'|key:'verified-native-snapshot'/u);
});

test('renderer and native host use exactly the same synthetic fixture text and local PDF offsets', async () => {
  const source = await load('../src/mounted_main.rs');
  assert.equal(rustString(source,'TITLE'),TITLE);
  assert.equal(rustString(source,'BODY'),BODY);
  assert.equal(rustString(source,'TASK_TITLE'),TASK);
  const file = fixturePdf();
  assert.equal(file.type,'application/pdf');
  const pdf = await file.text();
  assert.match(pdf,/Mounted synthetic page for local extraction\./u);
  const xref = Number(/startxref\n(\d+)\n/u.exec(pdf)?.[1]);
  assert.equal(pdf.slice(xref,xref+4),'xref');
  let object = 0;
  for (const [, offset] of pdf.matchAll(/^(\d{10}) 00000 n $/gmu)) {
    assert.equal(pdf.slice(Number(offset), Number(offset)+7), (++object)+' 0 obj');
  }
  assert.equal(object,5);
});

test('the native scenario finds the exact excerpt through its explicit label association', () => {
  const textarea = {disabled:false, matches:(selector: string) => selector === 'textarea'};
  const label = {
    childNodes:[{nodeType:3, TEXT_NODE:3, textContent:' Exact text to copy '}],
    control:textarea,
    querySelector:() => null, // The explicitly associated textarea is a sibling.
  };
  let containsField = true;
  const dialog = {
    querySelectorAll:() => [label],
    contains:(node: unknown) => containsField && node === textarea,
  } as unknown as HTMLDialogElement;

  assert.equal(findMountedLabelControl(dialog,'Exact text to copy','textarea'),textarea);
  assert.equal(findMountedLabelControl(dialog,'Exact text to copy','input'),undefined);
  textarea.disabled = true;
  assert.equal(findMountedLabelControl(dialog,'Exact text to copy','textarea'),undefined);
  textarea.disabled = false;
  containsField = false;
  assert.equal(findMountedLabelControl(dialog,'Exact text to copy','textarea'),undefined);
});

test('extensionless Notes imports are unambiguous on Windows and load a real default-export editor', async () => {
  const notes = root('../../../src/notes/');
  const modules = new Map<string,string>();
  for (const file of await readdir(notes)) {
    if (!/\.tsx?$/u.test(file)) continue;
    // Windows' case folding plus extensionless Vite resolution can choose
    // a .ts helper in place of a separately spelled .tsx component.
    const stem = file.replace(/\.tsx?$/u,'').normalize('NFC').toLowerCase();
    assert.ok(!modules.has(stem), 'Ambiguous Notes module stems: ' + modules.get(stem) + ' and ' + file);
    modules.set(stem,file);
  }
  const modal = await readFile(new URL('NotesPdfLocalPreviewModal.tsx',notes),'utf8');
  const imported = /import ReviewedPdfNoteDraft from '\.\/([A-Za-z]+)'/u.exec(modal)?.[1];
  assert.ok(imported);
  assert.equal(imported,'ReviewedPdfNoteDraftEditor');
  assert.equal(modules.get(imported.toLowerCase()),imported+'.tsx');
  assert.match(await readFile(new URL(imported+'.tsx',notes),'utf8'),/export default function ReviewedPdfNoteDraft/u);
  assert.equal(modules.get('reviewedpdfnotedraft'),'reviewedPdfNoteDraft.ts');
});
