import { invoke, isTauri } from '@tauri-apps/api/core';
import type { NotificationItem } from '../types/studyflow';

export function permission() {
  if (isTauri()) return 'native';
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

export async function sendAlert(item: Pick<NotificationItem, 'id' | 'title' | 'detail'>, silent: boolean, open: () => void) {
  if (isTauri()) {
    await invoke('show_study_reminder', { id: item.id, title: item.title, detail: item.detail, silent });
    return;
  }
  if (permission() !== 'granted') throw Error('Desktop alerts are unavailable');
  const toast = new Notification(item.title, { body: item.detail, tag: item.id, silent });
  toast.onclick = () => {
    toast.close();
    window.focus();
    open();
  };
}

// Intentionally bypass the inbox and schedule. Testing must never mark a
// real reminder delivered, enable alerts or expose workspace content.
export async function testWindowsAlert(enabled: boolean, sound: boolean, signal?: AbortSignal):
  Promise<'off' | 'blocked' | 'sent' | 'failed' | {code: string}> {
  if (!enabled || !isTauri()) return 'off';
  try {
    if (!(await invoke<boolean>('reminder_enabled'))) return 'blocked';
    if (signal?.aborted) return 'off';
    await sendAlert({
      id: 'pc:test',
      title: 'StudyFlow test notification',
      detail: 'Windows notifications are working on this PC.',
    }, !sound, () => {});
    return 'sent';
  } catch (error) {
    // IPC errors may contain system details. Only expose the Windows result code.
    const code = String(error).match(/0x[0-9a-f]{8}/i)?.[0];
    return code ? {code} : 'failed';
  }
}
