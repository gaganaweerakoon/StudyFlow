// Self-driving acceptance for the separately compiled disposable Windows host.
// No CDP, user file picker, credentials, live network or production bridge.
import type { NoteItem } from '../../../src/types/studyflow';
import { MOUNTED_COMMANDS, type MountedInvoke, type MountedPhase } from './bridge';
import type { ReviewedNoteFixtureBinding } from '../../../src/notes/reviewedNoteFixtureSave';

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

type LabelledField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function findMountedLabelControl<T extends LabelledField>(dialog: HTMLDialogElement, label: string, selector: string) {
  for (const node of dialog.querySelectorAll('label')) {
    const field = node.control as T | null;
    if (!field || field.disabled || !dialog.contains(field) || !field.matches(selector)) continue;
    const first = [...node.childNodes].find(child => child.nodeType === child.TEXT_NODE && normalized(child.textContent));
    if (normalized(first?.textContent) === label) return field;
  }
  return undefined;
}

function labelled<T extends LabelledField>(label: string, selector: string) {
  return waitFor(label, () => {
    const dialog = activeDialog();
    return dialog ? findMountedLabelControl<T>(dialog, label, selector) : undefined;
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
type ColdDriver = {
  reference: {readonly binding: ReviewedNoteFixtureBinding; readonly revision: number; readonly operationId: string};
  hydrate(): Promise<void>;
  acknowledge(): Promise<void>;
};
const sameTitleBody = 'Unrelated same-title synthetic note; never replace it.';

function hasMountedExact(notes: readonly NoteItem[] | undefined, requireNeighbor?: boolean): boolean {
  const imported = notes?.filter(note => note.id.startsWith('notebook-import-')) ?? [];
  const note = imported[0];
  return Boolean(notes && imported.length === 1 && note.title === TITLE && note.content === BODY &&
    note.syllabusLinks?.chapterIds?.length === 1 && note.syllabusLinks.chapterIds[0] === 'fixture-chapter' &&
    (requireNeighbor === true || (requireNeighbor === undefined && notes.length === 2)
      ? notes.length === 2 && notes.some(other => other.id === 'unrelated-same-title' &&
          other.title === TITLE && other.content === sameTitleBody)
      : notes.length === 1));
}

async function expectDenied(native: MountedInvoke, command: string, args: Record<string, unknown>, code: string) {
  try { await native(command,args); }
  catch (error) {
    if (String(error).includes(code)) return;
    throw new Error('unexpected_cold_fixture_denial_' + command);
  }
  throw new Error('unexpected_cold_fixture_admission_' + command);
}

export function createNativeScenario(native: MountedInvoke) {
  let dirty = false;
  let phaseNow: MountedPhase | undefined;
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
      if (phaseNow !== 'run') throw new Error('interrupt_must_not_return_an_ipc_reply');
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
    async run(phase: MountedPhase, live: () => readonly NoteItem[] | undefined, cold?: ColdDriver) {
      phaseNow = phase;
      try {
        await waitFor('fixture_phase_not_rendered', () => content('mounted-notes-phase') === phase);
        if (phase === 'run' || phase === 'interrupt') {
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
          if (phase === 'interrupt') {
            // The native fixture must genuinely terminate before IPC returns.
            await waitFor('interrupt_process_did_not_terminate', () => undefined);
            return;
          }
          await click('Return to Notes after verified save',activeDialog);
          if (!dirty) throw new Error('fixture_never_held_unrelated_edit');
        }
        if (phase === 'recover') {
          if (!cold) throw new Error('cold_recovery_driver_missing');
          const {reference} = cold;
          await waitFor('cold_provisional_app_not_mounted', () => {
            const notes = live();
            return notes?.length === 1 && notes[0].id === 'unrelated-same-title' &&
              content('mounted-notes-recovery') === 'Cold recovery pending; no save receipt.';
          });
          const current = {...reference,revision:reference.revision + 1};
          await expectDenied(native,MOUNTED_COMMANDS.ordinary,{request:{
            version:1,binding:reference.binding,revision:current.revision,
            snapshotJson:'{"notes":[],"subjects":[]}',
          }},'fixture_ordinary_held_until_native_close');
          await expectDenied(native,MOUNTED_COMMANDS.acknowledge,{receipt:current},'fixture_readback_required');
          await expectDenied(native,MOUNTED_COMMANDS.inspect,{intent:{
            ...reference,binding:{...reference.binding,generation:reference.binding.generation+1},
          }},'fixture_operation_mismatch');
          await expectDenied(native,MOUNTED_COMMANDS.inspect,{intent:{...reference,revision:current.revision}},'fixture_operation_mismatch');
          await expectDenied(native,HOST_CLOSE,{},'fixture_close_not_yet_ready');
          await cold.hydrate();
          await waitFor('cold_exact_note_not_hydrated', () => hasMountedExact(live(),true) &&
            content('mounted-notes-recovery') === 'Cold recovery pending; no save receipt.');
          await expectDenied(native,MOUNTED_COMMANDS.acknowledge,{receipt:{
            ...current,revision:current.revision+1,
          }},'fixture_ack_mismatch');
          await expectDenied(native,MOUNTED_COMMANDS.acknowledge,{receipt:{
            ...current,binding:{...current.binding,generation:current.binding.generation+1},
          }},'fixture_ack_mismatch');
          await cold.acknowledge();
          await waitFor('cold_fresh_unlocked_head_not_displayed', () =>
            content('mounted-notes-recovery') === 'Cold recovery verified and unlocked.');
          dirty = true;
          await click('Add unrelated fixture task');
        }
        await waitFor('fixture_note_and_task_not_shown', () => hasMountedExact(live()) &&
          textExists(document,TITLE) && content('mounted-notes-task') === TASK);
        await native(HOST_CLOSE);
      } catch (error) { await fail(error); }
    },
    fail,
  };
}
