import { invoke, isTauri } from '@tauri-apps/api/core';
import type { NotificationItem } from '../types/studyflow';

export function permission() {
  if (isTauri()) return 'native';
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

// Native limits are UTF-8 byte counts. Keep long localized names readable
// without dropping the entire alert or splitting a surrogate pair.
function line(text: string, limit: number) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const encoder = new TextEncoder();
  if (encoder.encode(clean).length <= limit) return clean;
  let result = '';
  let remaining = limit - 3;
  for (const character of clean) {
    remaining -= encoder.encode(character).length;
    if (remaining < 0) break;
    result += character;
  }
  return result.trimEnd() + '…';
}

export async function sendAlert(item: Pick<NotificationItem, 'id' | 'title' | 'detail'>, silent: boolean, open: () => void) {
  if (isTauri()) {
    await invoke('show_study_reminder', { id: item.id, title: line(item.title, 256), detail: line(item.detail, 4096), silent });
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
export async function testWindowsAlert(enabled: boolean, sound: boolean, signal?: AbortSignal, quiet = () => false):
  Promise<'off' | 'quiet' | 'blocked' | 'sent' | 'failed' | {code: string}> {
  if (!enabled || !isTauri()) return 'off';
  if (quiet()) return 'quiet';
  try {
    if (!(await invoke<boolean>('reminder_enabled'))) return 'blocked';
    if (signal?.aborted) return 'off';
    if (quiet()) return 'quiet';
    await sendAlert({
      id: 'pc:test',
      title: 'StudyFlow test notification',
      detail: sound ? 'Sound is on. Select this alert to review notification settings.' : 'This is a silent test. Select it to review notification settings.',
    }, !sound, () => {});
    return 'sent';
  } catch (error) {
    // IPC errors may contain system details. Only expose the Windows result code.
    const code = String(error).match(/0x[0-9a-f]{8}/i)?.[0];
    return code ? {code} : 'failed';
  }
}
