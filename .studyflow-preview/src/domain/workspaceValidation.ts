import { parseScopedMemory } from '../assistant/intelligence/memory/scoped';
import { readRecovery } from '../assistant/intelligence/recovery';
import type { WorkspaceSnapshot } from './workspaceTypes';

const VALID_FOCUS_MODES = new Set(['Pomodoro', 'Countdown', 'Stopwatch', 'Custom']);
const VALID_FOCUS_PHASES = new Set(['focus', 'break']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Older workspaces have neither field. Only validate receipts owned by this
// version of the batch adapter, preserving unrelated legacy receipts.
function validatePipActions(data: Omit<WorkspaceSnapshot,'previousWorkspace'>) {
  if (data.preferences?.pipScopedMemory !== undefined) parseScopedMemory(data.preferences.pipScopedMemory);
  const digest = (s:unknown) => typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
  for (const [key,receipt] of Object.entries(data.pipWriteReceipts ?? {})) {
    if (!/^batch-[a-f0-9]{64}$/.test(key) && receipt?.batch===undefined) continue;
    const batch = receipt?.batch;
    if (!/^batch-[a-f0-9]{64}$/.test(key) || !batch || batch.version!==1 || !digest(batch.payload) ||
        (batch.scope!==undefined && !digest(batch.scope)) ||
        !Number.isSafeInteger(batch.revision) || batch.revision<1 || !Array.isArray(batch.items) ||
        !batch.items.length || batch.items.length>100 || typeof receipt.summary!=='string' ||
        batch.items.some(item => !item || typeof item.row!=='string' || !item.row.trim() ||
          typeof item.itemId!=='string' || !item.itemId.trim() || !digest(item.afterHash) ||
          (item.zone!==undefined && (item.route!=='planner' || typeof item.zone!=='string' || !item.zone.trim())) ||
          (item.topic!==undefined && (item.route!=='flashcards' || typeof item.topic!=='string' || !item.topic.trim())) ||
          !['tasks','notes','flashcards','planner','settings'].includes(item.route)) ||
        new Set(batch.items.map(item=>item.row)).size!==batch.items.length ||
        receipt.link?.route!==batch.items[0].route || receipt.link.itemId!==batch.items[0].itemId)
      throw Error('Invalid Pip batch receipt.');
  }
}

function validateFocusTimer(timer: unknown): void {
  if (!isPlainObject(timer)) {
    throw new Error('Workspace focusClock is missing a valid timer.');
  }
  if (typeof timer.mode !== 'string' || !VALID_FOCUS_MODES.has(timer.mode)) {
    throw new Error('Workspace focusClock timer has an invalid mode.');
  }
  if (typeof timer.phase !== 'string' || !VALID_FOCUS_PHASES.has(timer.phase)) {
    throw new Error('Workspace focusClock timer has an invalid phase.');
  }
  for (const field of ['secondsLeft', 'totalSeconds', 'elapsedSeconds'] as const) {
    const val = timer[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      throw new Error(`Workspace focusClock timer has an invalid "${field}" value.`);
    }
  }
  if (typeof timer.running !== 'boolean') {
    throw new Error('Workspace focusClock timer is missing a valid running flag.');
  }
  if ('pausedFocus' in timer && timer.pausedFocus !== undefined) {
    if (!isPlainObject(timer.pausedFocus)) {
      throw new Error('Workspace focusClock timer has a malformed pausedFocus snapshot.');
    }
    const pf = timer.pausedFocus;
    if (
      typeof pf.mode !== 'string' ||
      !VALID_FOCUS_MODES.has(pf.mode) ||
      typeof pf.secondsLeft !== 'number' || !Number.isFinite(pf.secondsLeft) || pf.secondsLeft < 0 ||
      typeof pf.totalSeconds !== 'number' || !Number.isFinite(pf.totalSeconds) || pf.totalSeconds < 0 ||
      typeof pf.elapsedSeconds !== 'number' || !Number.isFinite(pf.elapsedSeconds) || pf.elapsedSeconds < 0
    ) {
      throw new Error('Workspace focusClock timer has a malformed pausedFocus snapshot.');
    }
  }
}

/**
 * Validates that an imported or restored workspace document has structurally
 * sound collections, subjects/chapters, sessions, focusHistory, preferences,
 * and focusClock. Malformed subjects without chapters or focusClock without a
 * valid timer are rejected before workspace replacement so accepted data always
 * reopens cleanly.
 */
export function validateWorkspaceStructure(raw: unknown): WorkspaceSnapshot {
  if (!isPlainObject(raw)) {
    throw new Error('The database workspace document is malformed.');
  }
  const w = raw;
  for (const key of ['subjects', 'sessions', 'goals', 'tasks', 'notes'] as const) {
    const items = w[key];
    if (!Array.isArray(items)) {
      throw new Error(`Missing required "${key}" collection in workspace.`);
    }
    const seen = new Set<string>();
    for (const item of items) {
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) {
        throw new Error(`Invalid entry without a valid string id in "${key}".`);
      }
      if (seen.has(item.id)) {
        throw new Error(`Duplicate id "${item.id}" detected in "${key}".`);
      }
      seen.add(item.id);
    }
  }

  // Validate subject syllabus hierarchy (chapters + topics arrays)
  for (const subject of w.subjects as Record<string, unknown>[]) {
    if (!Array.isArray(subject.chapters)) {
      throw new Error(`Subject "${String(subject.id)}" is missing a valid chapters array.`);
    }
    const chapterIds = new Set<string>();
    for (const chapter of subject.chapters) {
      if (!isPlainObject(chapter) || typeof chapter.id !== 'string' || !chapter.id) {
        throw new Error(`Subject "${String(subject.id)}" contains an invalid chapter entry.`);
      }
      if (chapterIds.has(chapter.id)) {
        throw new Error(`Duplicate chapter id "${chapter.id}" in subject "${String(subject.id)}".`);
      }
      chapterIds.add(chapter.id);
      if ('topics' in chapter && !Array.isArray(chapter.topics)) {
        throw new Error(`Chapter "${chapter.id}" is missing a valid topics array.`);
      }
      if (Array.isArray(chapter.topics)) {
        for (const topic of chapter.topics) {
          if (!isPlainObject(topic) || typeof topic.id !== 'string' || !topic.id) {
            throw new Error(`Chapter "${chapter.id}" contains an invalid topic entry.`);
          }
        }
      }
    }
    if ('units' in subject && subject.units !== undefined && !Array.isArray(subject.units)) {
      throw new Error(`Subject "${String(subject.id)}" has an invalid units collection.`);
    }
  }

  for (const task of w.tasks as Record<string, unknown>[]) {
    if ('subtasks' in task && task.subtasks !== undefined && !Array.isArray(task.subtasks)) {
      throw new Error(`Task "${String(task.id)}" has an invalid subtasks array.`);
    }
  }

  for (const goal of w.goals as Record<string, unknown>[]) {
    if ('milestones' in goal && goal.milestones !== undefined && !Array.isArray(goal.milestones)) {
      throw new Error(`Goal "${String(goal.id)}" has an invalid milestones array.`);
    }
  }

  if (!isPlainObject(w.preferences)) {
    throw new Error('Workspace preferences are missing or corrupted.');
  }

  // Validate focusClock when present (reject focusClock without a valid timer)
  if ('focusClock' in w && w.focusClock !== undefined && w.focusClock !== null) {
    if (!isPlainObject(w.focusClock)) {
      throw new Error('Workspace focusClock is malformed.');
    }
    if (typeof w.focusClock.at !== 'number' || !Number.isFinite(w.focusClock.at)) {
      throw new Error('Workspace focusClock is missing a valid timestamp.');
    }
    validateFocusTimer(w.focusClock.timer);
  }

  for (const key of ['focusHistory', 'flashcards', 'exams', 'quizzes', 'decks', 'folders', 'challenges', 'notifications'] as const) {
    if (key in w && !Array.isArray(w[key])) {
      throw new Error(`Invalid ${key} collection.`);
    }
  }

  const ids = new Set<string>();
  for (const item of (w.focusHistory ?? []) as WorkspaceSnapshot['focusHistory']) {
    if (
      !item?.id ||
      ids.has(item.id) ||
      typeof item.completedAt !== 'string' ||
      !Number.isFinite(item.durationMinutes) ||
      item.durationMinutes < 0
    ) {
      throw new Error('Invalid or duplicate study record.');
    }
    ids.add(item.id);
  }

  const sessions = w.sessions as Array<Record<string, unknown>>;
  for (const r of sessions) {
    if (
      typeof r.date !== 'string' ||
      !Number.isFinite(r.startHour) ||
      !Number.isFinite(r.durationHours) ||
      (r.durationHours as number) <= 0 ||
      (r.durationHours as number) > 24 ||
      (r.startHour as number) < 0 ||
      (r.startHour as number) >= 24
    ) {
      throw new Error('Schedule session bounds are invalid in this database.');
    }
  }

  const workspace = w as unknown as WorkspaceSnapshot;
  validatePipActions(workspace);
  if (workspace.previousWorkspace) validatePipActions(workspace.previousWorkspace);
  readRecovery(workspace.pipRecovery);
  readRecovery(workspace.previousWorkspace?.pipRecovery);
  return workspace;
}
