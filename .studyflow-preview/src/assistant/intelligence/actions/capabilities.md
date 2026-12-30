# Pip action resolution

Create one `createActionResolver()` per chat. Call `resolve` on each learner turn before requesting a provider action. Use the controller's checked `context()` and a host reader limited to permitted workspace rows. Supply the stable conversation ID, previous turn ID, host clock, and any active subject and topic IDs. Never forward an answer, attachment, routing translation or tool call as the learner prompt. Clear on reset, switch, revocation and unmount. Controller errors end the turn.

| Requested change | Local input and live records | Review boundary |
| --- | --- | --- |
| Move a task | `Move the task "Workbook 6" to 2027-01-08` with selected task IDs | Reuse the exact task-date validator. Show subject, task ID and both civil dates. Ambiguous subjects get one question. No automatic fallback to another subject on a no-op. |
| Add a note | `Save a note "Rates": Check units` with Notes access and selected topic IDs | Resolve one active subject and topic. Preview the literal title and body. Use the existing note creation host after review. |
| Add a card | `Create a flashcard in my existing Chemistry deck: Unit? / mole` with selected topic and deck IDs | Require a live deck linked to that topic and subject. Ask for a unique destination when necessary. Never create a missing deck. |
| Schedule a block | `Schedule a 25-minute review block for Chemistry on 2027-01-09 at 18:30` with selected subject ID | Local time proposal only. Require the timed batch writer and live planner verification. The legacy schedule operation adds a task. |
| Change a preference | `/remember feedback: Keep examples short` or `/forget feedback` | Reuse the five-field parser and memory permission. The existing explicit memory host owns persistence. |
| Record practice | `Save this practice attempt` with one selected attempt ID and a host-provided checked record operation | Run the existing recovery preview. Preserve the operation and exact diff for the practice host. No score from chat. |
| Other task, note, event, goal, deck, exam, practice and Focus tools | Existing explicit feature routes, turnPermissions and workspaceEdit validators | Keep their existing review and Focus controls. This resolver grants no fallback write permission. |
| Unrecognized or mixed changes | No exact local candidate | Ask for one explicit supported action or use the dedicated feature. No inferred bulk change, guessed time or tool replay. |

The selected live references carry profile, subject, ID and workspace revision. The host must advance the permission epoch on exclusions or changes to authorized scope. Use a new turn ID on each request. Never persist an intermediate question or an approval in conversation history.

For two selected tasks in Physics and Chemistry, the first example yields `{kind:'clarify', choices:['Physics','Chemistry'], ...}`. An immediate `Chemistry` reply with unchanged scope and selection yields `{kind:'draft', change:{kind:'taskDate', taskId:'task1', subjectId:'s1', subjectName:'Chemistry', title:'Workbook 6', previousDate:'2027-01-04', requestedDate:'2027-01-08'}, ...}`. A changed target or expired question returns `unsupported`. An unrelated reply consumes the question. A standalone cancellation returns `{kind:'read', cancelled:true}` so chat can dismiss pending review. Ordinary reads continue through the read path with no action rights.

A draft is inert. The host must rebuild and review the exact selected operation against live state, check permission and revision again, and verify a durable receipt before reporting success. Temporary turns cannot draft lasting changes. No storage, model requests, approval tokens or callbacks to apply changes are exposed by this resolver.

For task moves, an exact quoted title may stand on its own after Move or Reschedule. Today and tomorrow (also අද, හෙට, ada, heta) resolve from the trusted local clock. Supply `zone:()=>currentZone` if the host sets a workspace time zone. Otherwise the device zone applies. A change of civil day or zone invalidates a relative follow-up. A two-choice question accepts a short ordinal only for its immediate response.

Pass the inert task, note, card or block draft through `actionRow(change, zone)` to get a single BatchRow with ID `action`. The outer host binds the selected subject, operation, current revision, profile, workspace, permissions, expiry and calendar. This conversion does not apply to preference or practice drafts. See [review and restart](batch.md).

Run from the repository root with the preview dependencies installed.

```sh
node --test .studyflow-preview/src/assistant/intelligence/actions/resolve.test.mjs
```
