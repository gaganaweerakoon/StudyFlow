// Self-driving acceptance for the separately compiled disposable Windows host.
// No CDP, user file picker, credentials, live network or production bridge.
import type { NoteItem } from '../../../src/types/studyflow';
import { MOUNTED_COMMANDS, type MountedInvoke } from './bridge';

export const TITLE = 'Mounted exact Sinhala fixture';
export const BODY = '**තාපය** · ක\u200d්‍රමය / ක්\u200cරමය · Cafe\u0301\n\nEdited exact draft.  ';
export const TASK = 'Stage D unrelated fixture task';
const PAGE = 'Mounted synthetic page for local extraction.';
const HOST_CLOSE = 'mounted_notes_request_close';
const HOST_FINALIZE = 'mounted_notes_finalize_close';
const HOST_FAIL = 'mounted_notes_fail';

export function fixturePdf() {
  const page = 'BT /F1 12 Tf 40 700 Td (' + PAGE + ') Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + page.length + ' >>\nstream\n' + page + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let bytes = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const offset = bytes.length;
    bytes += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
    return offset;
  });
  const xref = bytes.length;
  bytes += 'xref\n0 6\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new File([bytes], 'mounted-synthetic-source.pdf', {type:'application/pdf'});
}

function waitFor<T>(label: string, predicate: () => T | undefined | false): Promise<T> {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      try {
        const found = predicate();
        if (found) { resolve(found); return; }
        if (performance.now() - start >= 12_000) {reject(new Error(label)); return;}
        window.setTimeout(tick, 25);
      } catch (error) { reject(error); }
    };
    tick();
  });
}

const normalized = (s: string | null | undefined) => (s ?? '').replace(/\s+/gu, ' ').trim();
const content = (test: string) => normalized(document.querySelector('[data-testid="' + test + '"]')?.textContent);
const activeDialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
const buttons = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('button')];
const textExists = (root: ParentNode, label: string) => [...root.querySelectorAll('p,span,input,textarea')]
  .some(item => normalized(item instanceof HTMLInputElement || item instanceof HTMLTextAreaElement ? item.value : item.textContent) === label);

async function click(label: string, root: () => ParentNode | null = () => document) {
  const target = await waitFor(label, () => {
    const node = root();
    return node ? buttons(node).find(b => !b.disabled && normalized(b.textContent) === label) : undefined;
  });
  target.click();
}

function labelled<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(label: string, selector: string) {
  return waitFor(label, () => {
    const dialog = activeDialog();
    if (!dialog) return undefined;
    for (const node of dialog.querySelectorAll('label')) {
      const first = [...node.childNodes].find(child => child.nodeType === Node.TEXT_NODE && normalized(child.textContent));
      if (normalized(first?.textContent) === label) {
        const field = node.querySelector<T>(selector);
        if (field && !field.disabled) return field;
      }
    }
    return undefined;
  });
}

function setInput(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  // The prototype setter mirrors normal input rather than changing React's
  // tracked value; the bubbled input event reaches the actual controlled editor.
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(prototype,'value')?.set;
  if (!set) throw new Error('fixture_input_setter_missing');
  set.call(field, value);
  field.dispatchEvent(new Event('input',{bubbles:true}));
}

async function select(label: string, value: string, asLabel = false) {
  const field = await labelled<HTMLSelectElement>(label,'select');
  const option = await waitFor(label, () => [...field.options].find(item => asLabel
    ? normalized(item.textContent) === value
    : item.value === value));
  field.value = option.value;
  field.dispatchEvent(new Event('change',{bubbles:true}));
}

declare global {
  interface Window {
    __STUDYFLOW_MOUNTED_ON_CLOSE__?: () => void;
  }
}

type CloseHook = () => Promise<unknown>;

export function createNativeScenario(native: MountedInvoke) {
  let dirty = false;
  let closeSeen = false;
  let releaseClose!: () => void;
  const closeOpened = new Promise<void>(resolve => {releaseClose = resolve;});
  let closeHook: CloseHook | undefined;

  async function fail(reason: unknown) {
    console.error('Mounted synthetic Notes phase failed', reason);
    await native(HOST_FAIL).catch(() => {});
  }

  const invoke: MountedInvoke = async (command,args) => {
    if (command === MOUNTED_COMMANDS.ordinary && dirty && !closeSeen) await closeOpened;
    const response = await native(command,args);
    if (command === MOUNTED_COMMANDS.submit) {
      if (dirty || content('mounted-notes-count') !== '0') throw new Error('fixture_note_visible_before_native_proof');
      // Actual AppProvider Task action while its modal still owns the pending
      // note. Hold only the later ordinary IPC until native close is signaled.
      dirty = true;
      await click('Add unrelated fixture task');
      await waitFor('fixture_held_task_not_rendered', () => content('mounted-notes-task') === TASK);
    }
    return response;
  };

  window.__STUDYFLOW_MOUNTED_ON_CLOSE__ = () => {
    if (closeSeen || !closeHook) { void fail('fixture_close_without_renderer'); return; }
    closeSeen = true;
    const root = document.getElementById('root');
    if (root) root.inert = true;
    releaseClose();
    void closeHook().then(proof => native(HOST_FINALIZE,{proof})).catch(fail);
  };

  return {
    invoke,
    registerClose(hook: CloseHook) {
      closeHook = hook;
      return () => { if (closeHook === hook) closeHook = undefined; };
    },
    async run(phase: 'run' | 'reopen', live: () => readonly NoteItem[] | undefined) {
      try {
        await waitFor('fixture_phase_not_rendered', () => content('mounted-notes-phase') === phase);
        if (phase === 'run') {
          await click('Inspect PDFs');
          const input = await labelled<HTMLInputElement>('Choose local PDF files', 'input[type=file]');
          const files = new DataTransfer();
          files.items.add(fixturePdf());
          input.files = files.files;
          input.dispatchEvent(new Event('change',{bubbles:true}));
          await select('Choose a readable viewer page to review', 'PDF 1, viewer page 1', true);
          await click('Include as teaching material',activeDialog);
          await click('Review exact excerpt',activeDialog);
          const excerpt = await labelled<HTMLTextAreaElement>('Exact text to copy','textarea');
          if (!excerpt.value.includes(PAGE)) throw new Error('fixture_local_pdf_excerpt_missing');
          await click('Open as note draft',activeDialog);
          setInput(await labelled<HTMLInputElement>('Draft title','input'),TITLE);
          setInput(await labelled<HTMLTextAreaElement>('Draft body','textarea'),BODY);
          await select('Draft subject','fixture-subject');
          await select('Draft unit','fixture-unit');
          await select('Draft chapter','fixture-chapter');
          await click('Confirm draft destination',activeDialog);
          await click('Review edited Markdown',activeDialog);
          await click('Save reviewed note in fixture',activeDialog);
          await click('Return to Notes after verified save',activeDialog);
          if (!dirty) throw new Error('fixture_never_held_unrelated_edit');
        }
        await waitFor('fixture_note_and_task_not_shown', () => {
          const notes = live();
          return notes?.length === 1 && notes[0].title === TITLE && notes[0].content === BODY &&
            notes[0].syllabusLinks?.chapterIds?.[0] === 'fixture-chapter' &&
            textExists(document,TITLE) && content('mounted-notes-task') === TASK;
        });
        await native(HOST_CLOSE);
      } catch (error) { await fail(error); }
    },
    fail,
  };
}
