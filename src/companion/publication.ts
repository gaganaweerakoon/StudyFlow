// Receipts can cause the other device to delete its only local copy. An
// ordinary save may legitimately skip a write during restore or review.
export async function confirmPublication<T extends object>(
  expected: T, save: () => Promise<void>, current: () => T | undefined,
  durable: () => T | undefined,
) {
  if (current() === expected) {
    await save();
    if (current() === expected && durable() === expected) return;
  }
  throw Error('Workspace changed or is still saving. Retry after it is saved.');
}
