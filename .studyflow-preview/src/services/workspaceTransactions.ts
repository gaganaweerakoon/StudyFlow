/**
 * Centralized workspace transaction queue & commit coordination service.
 * Ensures exclusive operations (CAS commits, database imports, focus switches,
 * and history edits) serialize deterministically and respect write fences.
 */

export interface WorkspaceTransactionQueue {
  enqueue<T>(operation: () => Promise<T>): Promise<T>;
  isIdle(): boolean;
  pendingCount(): number;
  fence(reason: string): void;
  isFenced(): boolean;
  getFenceReason(): string | null;
}

export class WorkspaceTransactionFencedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'WorkspaceTransactionFencedError';
  }
}

export function createWorkspaceTransactionQueue(): WorkspaceTransactionQueue {
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;
  let fenceReason: string | null = null;

  return {
    enqueue<T>(operation: () => Promise<T>): Promise<T> {
      if (fenceReason !== null) {
        return Promise.reject(new WorkspaceTransactionFencedError(fenceReason));
      }
      pending += 1;
      const run = tail.then(async () => {
        if (fenceReason !== null) {
          throw new WorkspaceTransactionFencedError(fenceReason);
        }
        return operation();
      });
      tail = run.then(
        () => {
          pending = Math.max(0, pending - 1);
        },
        () => {
          pending = Math.max(0, pending - 1);
        },
      );
      return run;
    },

    isIdle(): boolean {
      return pending === 0;
    },

    pendingCount(): number {
      return pending;
    },

    fence(reason: string): void {
      fenceReason = reason || 'Workspace is locked after an unverified write. Reload to continue safely.';
    },

    isFenced(): boolean {
      return fenceReason !== null;
    },

    getFenceReason(): string | null {
      return fenceReason;
    },
  };
}
