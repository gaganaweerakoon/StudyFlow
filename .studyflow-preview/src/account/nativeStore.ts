import type { FocusSnapshot, OwnerStore } from '../assistant/focusRepository';
import type { Session, Sessions } from './session';

export interface FocusPort {
  read(handle: string): Promise<{revision: number; data: FocusSnapshot} | null>;
  commit(handle: string, expected: number, operation: string, value: FocusSnapshot):
    Promise<{operation: string; entity: string; revision: number}>;
}

// Bind exactly once at verified bootstrap. The native handle stays in the
// closure, never in the snapshot. Renderer revisions are not SQLite revisions.
export function focusStore(sessions: Sessions, original: Session, handle: string, port: FocusPort): OwnerStore {
  const check = (s: Session) => {
    sessions.check(s);
    if (!handle || s !== original) throw Error('Inactive native store');
  };
  const validate = (s: Session, {study}: FocusSnapshot) => {
    if (s.project !== study.project || s.uid !== study.ownerUid || s.workspace !== study.workspaceId)
      throw Error('Wrong workspace');
  };
  async function load(s: Session) {
    check(s);
    const row = await port.read(handle);
    check(s);
    if (!row || !Number.isSafeInteger(row.revision) || row.revision < 1)
      throw Error('Open a verified Focus workspace first.');
    validate(s, row.data);
    return structuredClone(row);
  }
  return {
    async read(s) { return (await load(s)).data; },
    async update(s, change) {
      const {revision, data} = await load(s);
      check(s);
      change(data);
      check(s);
      validate(s, data);
      const operation = crypto.randomUUID();
      const result = await port.commit(handle, revision, operation, data);
      check(s);
      if (result.entity !== 'focus' || result.operation !== operation || result.revision !== revision + 1)
        throw Error('Unexpected storage receipt');
    },
  };
}
