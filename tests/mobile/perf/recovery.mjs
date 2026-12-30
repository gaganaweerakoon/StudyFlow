// No test hooks in the app. Execute these same UI actions and durable-state
// assertions in a fresh Chromium profile and the emulator's debug WebView.
import assert from 'node:assert/strict';
import readPhone from './read-phone.cjs';

export async function populate(onboard = true) {
  const wait = async probe => {
    for (let i = 0; i < 300; i++) {
      const value = probe();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Missing synthetic recovery control');
  };
  const click = async name => (await wait(() => [...document.querySelectorAll('button')].find(b =>
    b.offsetWidth && !b.disabled && (b.ariaLabel === name || b.innerText.trim() === name)))).click();
  const input = async (selector, text) => {
    const field = await wait(() => document.querySelector('main:not([hidden]) ' + selector));
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, text);
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
  };
  const saved = async action => {
    const result = new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('Save not confirmed')), 10000);
      window.addEventListener('studyflow-lan-saved', () => { clearTimeout(timer); ok(); }, { once: true });
    });
    await action();
    await result;
  };
  if (onboard) {
    await click('Continue without pairing');
    await click('Skip for now');
  }
  await click('Tasks');
  await click('Add task');
  await input('input', 'Recovery task');
  await saved(() => click('Save task'));
  await click('Focus');
  await saved(() => click('Start focus'));
  await click('More');
  await click('Notes');
  await saved(() => click('New note'));
  const files = new DataTransfer();
  files.items.add(new File(['synthetic content'], 'offline.txt', { type: 'text/plain' }));
  const upload = await wait(() => document.querySelector('main:not([hidden]) input[type=file]'));
  await saved(() => {
    upload.files = files.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await saved(() => input('textarea.writing', 'confirmed text'));
}

export async function snapshot(read) {
  const data = await read();
  const journal = await read('sync-v2');
  const asset = data.draft.assets[0];
  return { welcome: localStorage.getItem('phone.welcome'), tasks: data.tasks, timer: data.timer,
    notes: data.notes.length, draft: data.draft.body, draftId: data.draft.id, fileId: asset.id,
    files: data.draft.assets.length, text: await asset.file.text(), notifications: data.notifications,
    pending: journal.pending, phone: journal.phone, paired: Boolean(data.lan) };
}
export const probe = '(' + snapshot + ')(' + readPhone + ')';
export function validate(state) {
  assert.equal(state.welcome, '1');
  assert.deepEqual(state.tasks.map(t => t.title), ['Recovery task']);
  assert.equal(state.timer.mode, 'focus');
  assert.equal(state.notes, 0);
  assert.equal(state.draft, 'confirmed text');
  assert.equal(state.files, 1);
  assert.equal(state.text, 'synthetic content');
  assert.equal(state.notifications, false);
  assert.equal(state.pending.length, 1);
  assert.equal(state.paired, false);
}
