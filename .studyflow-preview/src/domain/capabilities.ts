export type EditionId = 'standard' | 'offline';

export interface EditionCapabilities {
  readonly edition: EditionId;
  /** Cloud account sign-in, Google Drive/Calendar sync, hosted AI proxy. */
  readonly cloudAccount: boolean;
  readonly googleWorkspaceSync: boolean;
  readonly hostedAssistant: boolean;
  /** Direct local Gemini API key configuration inside desktop native shell. */
  readonly directGeminiKey: boolean;
  /** Local companion LAN/phone sync panel without cloud account sign-in. */
  readonly localCompanionSync: boolean;
  /** Local SQLite backup import/restore UI in Settings. */
  readonly localBackupImport: boolean;
  /** Offline-scoped Pip context review panel and Today brief. */
  readonly pipContextReview: boolean;
  readonly pipTodayBrief: boolean;
  /** Independent core workspace guarantees (decoupled from achievements). */
  readonly interruptedFocusRecovery: boolean;
  readonly periodicTimerCheckpoints: boolean;
  readonly historyRecordEditing: boolean;
  /** Achievement cabinet evaluation in offline edition. */
  readonly offlineAchievements: boolean;
}

export interface WorkspaceCapabilityFlags {
  /** Whether interrupted running focus sessions freeze to a recoverable checkpoint on reload. */
  interruptedFocusRecovery?: boolean;
  /** Whether running timers write periodic checkpoints every 10 seconds. */
  periodicTimerCheckpoints?: boolean;
  /** Whether study history records can be edited and normalized cleanly. */
  historyRecordEditing?: boolean;
  /** Whether offline achievement cabinet evaluation is enabled. */
  offlineAchievements?: boolean;
}

export const STANDARD_EDITION: EditionCapabilities = Object.freeze({
  edition: 'standard',
  cloudAccount: true,
  googleWorkspaceSync: true,
  hostedAssistant: true,
  directGeminiKey: false,
  localCompanionSync: false,
  localBackupImport: false,
  pipContextReview: false,
  pipTodayBrief: false,
  interruptedFocusRecovery: true,
  periodicTimerCheckpoints: true,
  historyRecordEditing: true,
  offlineAchievements: false,
});

export const OFFLINE_EDITION: EditionCapabilities = Object.freeze({
  edition: 'offline',
  cloudAccount: false,
  googleWorkspaceSync: false,
  hostedAssistant: false,
  directGeminiKey: true,
  localCompanionSync: true,
  localBackupImport: true,
  pipContextReview: true,
  pipTodayBrief: true,
  interruptedFocusRecovery: true,
  periodicTimerCheckpoints: true,
  historyRecordEditing: true,
  offlineAchievements: true,
});

declare const __STUDYFLOW_EDITION__: EditionId | undefined;

let activeEdition: EditionCapabilities =
  typeof __STUDYFLOW_EDITION__ !== 'undefined' && __STUDYFLOW_EDITION__ === 'offline'
    ? OFFLINE_EDITION
    : STANDARD_EDITION;

export function setActiveEdition(edition: EditionId | EditionCapabilities): EditionCapabilities {
  activeEdition = typeof edition === 'string'
    ? (edition === 'offline' ? OFFLINE_EDITION : STANDARD_EDITION)
    : edition;
  return activeEdition;
}

export function getEditionCapabilities(): EditionCapabilities {
  return activeEdition;
}

export function isOfflineEdition(): boolean {
  return activeEdition.edition === 'offline';
}

export interface ResolvedWorkspaceCapabilities {
  readonly interruptedFocusRecovery: boolean;
  readonly periodicTimerCheckpoints: boolean;
  readonly historyRecordEditing: boolean;
  readonly offlineAchievements: boolean;
}

/**
 * Resolves runtime workspace capabilities.
 * Recovery, periodic timer checkpoints, and history editing are first-class
 * workspace capabilities independent of `offlineAchievements`.
 */
export function resolveWorkspaceCapabilities(
  input?: {
    capabilities?: WorkspaceCapabilityFlags;
    offlineAchievements?: boolean;
    hasDurableWriter?: boolean;
  },
): ResolvedWorkspaceCapabilities {
  const caps = input?.capabilities;
  const offlineAchievements = Boolean(
    caps?.offlineAchievements ?? input?.offlineAchievements ?? activeEdition.offlineAchievements,
  );
  // Keep recovery, checkpoints, and history editing independent of offlineAchievements.
  const interruptedFocusRecovery = caps?.interruptedFocusRecovery ?? true;
  const periodicTimerCheckpoints = caps?.periodicTimerCheckpoints ?? true;
  const historyRecordEditing = caps?.historyRecordEditing ?? true;
  return {
    interruptedFocusRecovery,
    periodicTimerCheckpoints,
    historyRecordEditing,
    offlineAchievements,
  };
}
