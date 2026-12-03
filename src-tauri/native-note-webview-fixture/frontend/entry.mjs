import { runFixture } from './flow.mjs';

const ipc = window.__TAURI__?.core?.invoke;
const holder = document.querySelector('#notes');
const held = document.querySelector('#held-edit');
const status = document.querySelector('#status');
const view = {
  status(text) { status.textContent = text; },
  render(notes, edit) {
    holder.replaceChildren(...notes.map(note => {
      const item = document.createElement('article');
      item.dataset.noteId = note.id;
      const heading = document.createElement('h2');
      heading.textContent = note.title;
      const content = document.createElement('pre');
      content.textContent = note.content;
      item.append(heading, content);
      return item;
    }));
    held.textContent = edit;
  },
  contains(note) {
    const item = Array.from(holder.children).find(element => element.dataset.noteId === note.id);
    return item?.querySelector('h2')?.textContent === note.title &&
      item?.querySelector('pre')?.textContent === note.content;
  },
  heldEdit() { return held.textContent; },
};
if (!ipc) {
  view.status('Fixture IPC is unavailable.');
} else {
  runFixture(ipc, view).catch(error => {
    view.status('Fixture failed: ' + String(error));
    void ipc('fail_fixture', { reason: String(error) });
  });
}
