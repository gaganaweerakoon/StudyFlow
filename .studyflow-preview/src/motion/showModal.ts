// Stable React 19 callback ref. Close before the dialog leaves the DOM so
// the browser can restore focus, including when switching between dialogs.
export function showModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  dialog.showModal();
  return () => dialog.close();
}
