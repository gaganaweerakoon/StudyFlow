import assert from 'node:assert/strict';
import test from 'node:test';
import { protectsHistoryFromRewrite } from './historyEdit';
import type { WorkspaceEdit } from './workspaceEdit';

test('verified, unresolved and legacy action receipts each protect the turn from replacement', () => {
  for (const row of [
    { writeLocked: true }, { savePending: true }, { appliedActions: ['Saved a task'] },
    { actionLinks: [{ route: 'planner' as const, itemId: 'exact', label: 'Open Planner' }] },
  ]) assert.equal(protectsHistoryFromRewrite(row), true, JSON.stringify(row));
});

test('pending review forms and explicitly saved memory outcomes cannot be removed by resend', () => {
  const edit: WorkspaceEdit = { action: 'create_task', title: 'Proposed task', apply: () => false };
  for (const row of [
    { commandReview: { raw: ['proposed'] } }, { edit }, { pendingEdits: [edit] },
    { memoryProposal: { update: { action: 'forget' as const, field: 'feedback' as const } } },
    { memoryProposal: { update: { action: 'forget' as const, field: 'feedback' as const }, status: 'saved' as const } },
  ]) assert.equal(protectsHistoryFromRewrite(row), true);
});

test('ordinary results and retired or empty controls do not lock ordinary edits', () => {
  assert.equal(protectsHistoryFromRewrite({}), false);
  assert.equal(protectsHistoryFromRewrite({ appliedActions: [], actionLinks: [], pendingEdits: [], writeLocked: false }), false);
  assert.equal(protectsHistoryFromRewrite({
    memoryProposal: { update: { action: 'forget', field: 'feedback' }, status: 'dismissed' },
  }), false);
});
