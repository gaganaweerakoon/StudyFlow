# Subject preferences and resume points

Keep the workspace's existing `pipMemory` object and its general, feedback, materials, lessons and homework values. The optional sibling `pipScopedMemory` contains at most 128 explicit entries. Its absence means no scoped entries. Only the workspace host writes it.

An example upgrade adds this sibling without changing any legacy field.

```json
{
  "version": 1,
  "entries": [{
    "id": "r1", "profile": "one", "workspace": "desk", "subject": "physics",
    "revision": "1", "source": {"kind": "user"},
    "rule": {"kind": "language", "language": "si"}
  }]
}
```

For a resume point use a distinct entry ID, a source such as `{"kind":"note","id":"book","revision":"v2","edition":"4"}` and a rule such as `{"kind":"checkpoint","pageIndex":3,"cue":"Next exercise"}`. The index is zero-based. The cue is optional learner input. Never fill it with extracted content. A lesson uses the same source shape with kind `lesson`. Verify the page or lesson against current authorization, edition and revision every time. Ask the learner to review a changed source without opening it or quoting the old cue.

User rules also support `{"kind":"hints"}` and `{"kind":"protectedTime","start":840,"end":900}`. Time is a same-day half-open range in local minutes. Optional entry expiry is exclusive Unix milliseconds. Version 1 supports one entry per rule kind and subject within a profile and workspace. Editing preserves identity and increments the decimal revision.

## Host integration

1. Provide current profile, workspace, subject, epoch and revision from the trusted host. Recreate the controller on scope changes. Pass its permissions to `preferenceRefs` when rebuilding selection. Supply the existing memory resolver's review through `legacy()` and the optional workspace field or null through `read()`. Keep profile, workspace and permission checks independent of the provider.
2. Call `preferenceContext` with an optional explicit language for this turn. Its view separates legacy fields, scoped rules and a reference-only checkpoint. The controller language is the fallback. Recheck the context before dispatch, rendering, retry and approval. Discard any invalidated view or draft. A disabled channel excludes all saved rules. Temporary chats cannot read or write durable preferences.
3. A trusted editor calls `proposePreference` with a complete entry or null to forget. Display only the changed entry from `preview`. Dismissal consumes the draft. Calling `take()` produces one inert change for the host's batch review. Keep the full operation private. Revalidate revision, permissions, source and exact before/after state at commit. A successful save must be verified by the durable host.
4. Forget removes the entry and drops the optional field when empty. Advance the permission epoch, invalidate cached context, purge derived summaries and retire outstanding drafts and retry bodies. Disable preserves stored entries. Never recreate a deleted rule from old chat.

## Recovery

Before rollback retain a separate verified backup. On a disposable copy omit only `pipScopedMemory` for an older reader and confirm the five original fields and study progress. Preserve the newer copy separately. An older backup may still contain a forgotten rule. Forget changes the current workspace and does not rewrite exported backups. Verify imports and restores before using them.

Run `node --test .studyflow-preview/src/assistant/intelligence/memory/*.test.mjs` from the repository root. The fresh-process test uses a serialized fixture. Verify native persistence separately.
