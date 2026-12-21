# Optional drafting and export review · P13

**Recommendation: keep external drafting off.** The local checked answer is
available without an account. In this synthetic example a remote call adds
only a choice between two layouts. No measured benefit justifies disclosing
a learner's passage. No vendor, account tier or audience has been approved.
This evaluation leaves application settings, native dispatch and storage unchanged.

## What the experiment measures

Run `node --test tests/pip/providers/draft.test.mjs` with Node 24 from the
repository root. The injected provider is a function of a JSON string and an
abort signal. The mocks run in memory with no SDK, network, account or billing.
The trusted fixture supplies a P04 turn and binds one approved excerpt to
its citation index and P09's exact normalized rate. The host must independently
establish this binding. The adapter does not determine whether arbitrary text
supports a claim.

The only outbound fields are the pinned model version, turn-local passage
index, selected excerpt and exact checked value. The complete serialized
payload must pass beforeDispatch. Changing even the version requires fresh
review. The provider may return a compact or guided template choice and
echo the checked quantity and citation. Only host templates render text.
No generated prose, commands, edits, memory, grades or durable receipts
are accepted. Treat successful output as a draft awaiting learner review.

| Mock condition | Observed behavior |
|---|---|
| Local transport, ineligible user or absent payload approval | Zero provider calls. Render the local reference. |
| HTTP 429, unavailable version or malformed reply | One attempt. Discard response and show the local result. |
| Unresponsive provider | Abort at the deadline and return locally even if cancellation is ignored. |
| Provider eligibility lost during a request | Suppress the draft. Recheck local authority before showing the reference. |
| Turn cancelled or profile authority lost | Hold without exposing either result. Start a fresh authorized turn. |
| Substituted 0.095, unselected citation or extra action | Discard the whole draft. Local arithmetic remains 3/40 mol/L/s. |
| Valid response | Render only the selected host template with the checked quantity and bound citation. |

## Decisions required before any pilot

These are proposed controls. The mocks establish no provider-side guarantees.

* **Audience.** Determine minimum age, jurisdiction and school-managed account
  eligibility for the exact product and tier. Obtain required guardian or
  institution consent and verify rights to send textbook passages. Treat
  unknown status as ineligible. Avoid collecting birth dates in prompts.
* **Access.** Bind consent to one profile, purpose, destination, version and
  payload with a short expiry. Keep credentials outside prompts and logs.
  Recheck at dispatch and receipt. Revoke access and abort pending work on
  sign-out, profile change, deletion or consent withdrawal. Never retry through
  a different provider or switch to paid capacity without separate approval.
* **Retention.** Require documented processing regions, subprocessors, training
  use, abuse review, log and backup lifetimes and deletion deadlines. Decide
  whether temporary sessions can ever leave the device. Until resolved, keep
  them local. The mock adapter denies temporary sessions.
* **Deletion.** Cancel work and invalidate derived caches first. Remove local
  drafts, request remote erasure of payloads and derived records, track pending
  deletion through a content-free receipt and verify after the backup window.
  Report unverifiable copies honestly. Cancellation cannot recall a sent request.
* **Drift and quota.** Require immutable version identifiers, a reviewed change
  log and reruns of multilingual, citation, numerical and revocation tests on
  every change. An echoed version alone cannot detect silent drift. Establish
  limits per user and deployment, spending caps and cooldowns before enabling.
  Honor Retry-After for future attempts and require a fresh reviewed request.
  No provider price, retention period or quota was assumed here.

## Notebook export and managed search

A Notebook export would let the learner preview and save a specific local
artifact with source labels, revisions and selected ranges. It must omit
unselected text, hidden metadata, history and credentials. Saving a file
does not grant permission to upload it. Warn that copies imported by the
learner elsewhere fall outside StudyFlow's deletion controls.

Managed cloud search would create a separate remote corpus, ingestion jobs,
indexes and derived embeddings. It needs its own opt-in, tenant isolation,
per-document access checks before ranking, revision invalidation and verified
deletion through replicas, backups and caches. Never infer this grant from
draft review, export or OCR failure. Neither export nor cloud ingestion is
implemented or exercised by these tests.
