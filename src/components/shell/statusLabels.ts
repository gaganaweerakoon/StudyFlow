import type { UpdateContextValue } from '../../updater/UpdateContext';
import { formatBytes } from '../../updater/updateLogic';

export type UpdateOutcome = {
  state: 'full' | 'verifying' | 'deferred' | 'blocked';
  reason?: string;
  alreadyReceived?: number;
  fullBytes?: number;
};

const failure = 'StudyFlow could not complete the update. Try again.';
const web = 'Windows update checks are available in the StudyFlow desktop app.';

export function updateOutcomeLabel(outcome: UpdateOutcome) {
  const {state, reason, alreadyReceived, fullBytes} = outcome;
  if (state === 'full') {
    if (reason === 'patch_failed') {
      const extra = alreadyReceived != null && Number.isSafeInteger(alreadyReceived) && alreadyReceived > 0 &&
        fullBytes != null && Number.isSafeInteger(fullBytes) && fullBytes > 0
        ? ' ' + formatBytes(alreadyReceived) + ' already received. An additional ' + formatBytes(fullBytes) + ' is needed.' : '';
      return 'The smaller update failed. Downloading the complete update.' + extra;
    }
    if (['no_base','bootstrap','base_mismatch','insufficient_savings','patch_space'].includes(reason ?? '')) {
      return 'Downloading the complete update';
    }
  }
  if (state === 'verifying') return 'Checking the digital signature';
  if (state === 'deferred' && reason === 'focus') return 'Finish your focus session before restarting.';
  if (state === 'blocked' && reason === 'low_disk') return 'Free up disk space and try again.';
  if (state === 'blocked' && reason === 'untrusted_target') return 'StudyFlow could not verify this update.';
  return failure;
}

// Optional sanitized event from D. No raw paths, exception strings or guessed
// download phases. The existing provider exposes only the original statuses.
export function updateLabel(native: boolean, update: Pick<UpdateContextValue,
  'status'|'currentVersion'|'lastCheckedAt'|'availableUpdate'> & {outcome?: UpdateOutcome}, busy: boolean) {
  if (!native) return web;
  if (update.status === 'ready' && busy) return updateOutcomeLabel({state:'deferred', reason:'focus'});
  if (update.outcome) return updateOutcomeLabel(update.outcome);
  const version = update.availableUpdate?.version;
  switch (update.status) {
    case 'checking': return 'Checking GitHub Releases for signed updates…';
    case 'available': return version ? 'StudyFlow v' + version + ' is available' : failure;
    case 'downloading': return 'Downloading the update…';
    case 'ready': return version ? 'StudyFlow v' + version + ' is verified and ready to install' : failure;
    case 'installing': return 'Creating a safety backup and installing the update…';
    case 'error': return failure;
    case 'up_to_date': if (update.lastCheckedAt) return 'StudyFlow v' + update.currentVersion + ' is up to date';
  }
  return 'No update check confirmed this session.';
}

export function lastSyncLabel(seconds: number | null) {
  const time = new Date((seconds ?? 0) * 1000);
  return seconds && seconds > 0 && Number.isFinite(time.getTime())
    ? 'Last synced ' + time.toLocaleString() : 'No sync confirmed yet';
}
