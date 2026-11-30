import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowWorkspaceActions,
  canRegenerateMessage,
  finalizeRegeneratedReceipt,
  MISSING_REGENERATE_ATTACHMENT_NOTICE,
  MISSING_REGENERATE_CONTEXT_NOTICE,
  requiresOriginalAttachments,
  resolveRegenerateBaseMessages,
  resolveTurnAllowedTools,
  shouldRunTurnIntent,
  streamingRegenerateMessage,
} from './regeneration';
import { responsePreferences } from './responsePreferences';
import { splitWorkspaceResponse } from './workspaceEdit';

test('canRegenerateMessage allows committed appliedActions replies while blocking unsafe states', () => {
  const committedNoteReply = {
    id: 'msg-note-1',
    role: 'assistant' as const,
    savePending: false,
    appliedActions: ['Created note “රෙඩොක්ස්” in Chemistry · Unit 1.'],
    actionLinks: [{ route: 'notes', label: 'Open note', itemId: 'note-1' }],
  };

  assert.equal(canRegenerateMessage(committedNoteReply, 1, false), true);
  assert.equal(canRegenerateMessage(committedNoteReply, 1, true), false);
  assert.equal(canRegenerateMessage(committedNoteReply, 0, false), false);
  assert.equal(canRegenerateMessage({ ...committedNoteReply, role: 'user' }, 1, false), false);
  assert.equal(canRegenerateMessage({ ...committedNoteReply, savePending: true }, 1, false), false);
  assert.equal(
    canRegenerateMessage({ ...committedNoteReply, commandReview: { raw: ['{}'] } }, 1, false),
    false,
  );
  assert.equal(canRegenerateMessage({ ...committedNoteReply, id: 'pip/outreach-1' }, 1, false), false);
});

test('requiresOriginalAttachments catches both legacy attachment and attachments array for post-reload guard', () => {
  assert.equal(requiresOriginalAttachments({}), false);
  assert.equal(requiresOriginalAttachments({ attachments: [] }), false);
  assert.equal(requiresOriginalAttachments({ attachment: 'redox.pdf' }), true);
  assert.equal(requiresOriginalAttachments({ attachments: [{ name: 'redox.pdf' }] }), true);
  assert.equal(
    MISSING_REGENERATE_ATTACHMENT_NOTICE,
    'Attach the original file again to regenerate this reply.',
  );
});

test('read-only regeneration skips turn_intent and hard-locks all write tools and forced actions', () => {
  assert.equal(shouldRunTurnIntent({ hasCommand: false, toolsAllowed: true, readOnly: true }), false);
  assert.equal(shouldRunTurnIntent({ hasCommand: false, toolsAllowed: true, readOnly: false }), true);
  assert.equal(shouldRunTurnIntent({ hasCommand: true, toolsAllowed: true, readOnly: false }), false);

  assert.deepEqual(
    resolveTurnAllowedTools({
      readOnly: true,
      commandTool: 'create_note',
      replyToClarification: true,
      writesAllowed: true,
      candidateTools: ['create_note', 'create_event'],
      hasSourceNote: false,
    }),
    [],
  );

  assert.deepEqual(
    resolveTurnAllowedTools({
      readOnly: false,
      writesAllowed: true,
      candidateTools: ['create_note'],
      hasSourceNote: false,
    }),
    ['create_note'],
  );

  assert.equal(
    allowWorkspaceActions({ readOnly: true, allowedTools: ['create_note'], provider: 'gemini', action: 'create_note' }),
    false,
  );
  assert.equal(
    allowWorkspaceActions({ readOnly: true, allowedTools: [], provider: 'gemini' }),
    false,
  );
  assert.equal(
    allowWorkspaceActions({ readOnly: false, allowedTools: ['create_note'], provider: 'gemini', action: 'create_event' }),
    false,
  );
  assert.equal(
    allowWorkspaceActions({ readOnly: false, allowedTools: ['create_note'], provider: 'gemini', action: 'create_note' }),
    true,
  );
});

test('forced fenced pip-edit text blocks are stripped during read-only regeneration', () => {
  const payload =
    'Redox review\n\n```pip-edit\n' +
    JSON.stringify({
      action: 'create_event',
      title: 'Untrusted text action',
      date: '2027-01-11',
      startHour: 9,
      durationHours: 1,
    }) +
    '\n```';
  const parsed = splitWorkspaceResponse(payload, true);
  assert.equal(parsed.text, 'Redox review');
});

test('exact saved Open note receipt survives streaming, forced writes, and completion', () => {
  const originalReceipt = {
    appliedActions: ['Created note “රෙඩොක්ස්” in Chemistry · Unit 1.'],
    actionLinks: [{ route: 'notes', label: 'Open note', itemId: 'note-redox-1' }],
  };
  const originalMessage = {
    id: 'assistant-1',
    role: 'assistant' as const,
    text: originalReceipt.appliedActions[0],
    state: 'complete' as const,
    errorMessage: 'Previous transient error',
    ...originalReceipt,
  };

  const streaming = streamingRegenerateMessage(originalMessage);
  assert.equal(streaming.text, '');
  assert.equal(streaming.state, 'streaming');
  assert.equal(streaming.errorMessage, undefined);
  assert.deepEqual(streaming.appliedActions, originalReceipt.appliedActions);
  assert.deepEqual(streaming.actionLinks, originalReceipt.actionLinks);

  // Even if something attempted to pass new actions during a read-only turn, prior verified receipt wins.
  const finalized = finalizeRegeneratedReceipt({
    readOnly: true,
    appliedActions: ['Forged duplicate note'],
    actionLinks: [{ route: 'notes', label: 'Open note', itemId: 'forged-note' }],
    previous: originalMessage,
  });
  assert.deepEqual(finalized.appliedActions, originalReceipt.appliedActions);
  assert.deepEqual(finalized.actionLinks, originalReceipt.actionLinks);
});

test('responsePreferences keeps explicit language override first and attached resource/syllabus language as default', () => {
  const instructions = responsePreferences(
    { language: 'English', tone: 'balanced' },
    { resource: true, title: 'රසායන විද්‍යාව' },
  );
  assert.match(instructions, /Follow any explicit response-language request in the current user message first\./);
  assert.match(instructions, /primary language of the referenced learning material/);
  assert.match(instructions, /රසායන විද්‍යාව/);
});

test('resolveRegenerateBaseMessages preserves prefix across consecutive failed retries and fails closed on missing anchor', () => {
  const messages = [
    { id: 'u1', text: 'Schedule lesson' },
    { id: 'a1', text: 'Scheduled lesson' },
    { id: 'u2', text: 'Save PDF note' },
    { id: 'a2', text: 'Saved PDF note' },
    { id: 'u3', text: 'FUTURE_SENTINEL_USER' },
    { id: 'a3', text: 'FUTURE_SENTINEL_REPLY' },
  ];

  // Normal non-regeneration sends return full activeMessages unchanged.
  assert.deepEqual(resolveRegenerateBaseMessages(messages), messages);

  // Explicit empty [] is a valid turn-0 prefix snapshot (must not fall back or return null).
  assert.deepEqual(
    resolveRegenerateBaseMessages(messages, { baseMessages: [], regenerating: { user: { id: 'u1' } } }),
    [],
  );

  // Explicit prefix snapshot preserved across initial regenerate and consecutive failed retries.
  const firstPrefix = messages.slice(0, 2);
  const retry1Prefix = resolveRegenerateBaseMessages(messages, {
    baseMessages: firstPrefix,
    regenerating: { user: { id: 'u2' } },
  });
  assert.deepEqual(retry1Prefix, firstPrefix);
  const retry2Prefix = resolveRegenerateBaseMessages(messages, {
    baseMessages: retry1Prefix ?? undefined,
    regenerating: { user: { id: 'u2' } },
  });
  assert.deepEqual(retry2Prefix, firstPrefix);
  assert.equal(JSON.stringify(retry2Prefix).includes('FUTURE_SENTINEL'), false);

  // Without snapshot, an existing anchor slices strictly up to that anchor.
  assert.deepEqual(
    resolveRegenerateBaseMessages(messages, { regenerating: { user: { id: 'u2' } } }),
    firstPrefix,
  );

  // Missing-anchor regression: regeneration without snapshot and missing user ID MUST fail closed (null),
  // never falling through to activeMessages.
  assert.equal(
    resolveRegenerateBaseMessages(messages, { regenerating: { user: { id: 'missing-user-id' } } }),
    null,
  );
  assert.equal(
    MISSING_REGENERATE_CONTEXT_NOTICE,
    'Could not restore the original conversation context for this reply. Send a new message instead.',
  );
});
