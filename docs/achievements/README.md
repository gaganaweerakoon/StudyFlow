# StudyFlow Offline 2.1 achievements

The gallery reads settled grants from the workspace provider. The original Bronze evaluator remains the source for block eligibility. The earlier workspace.patch is an archived proposal. Its provider changes were reconciled with the current snapshot writer and gallery route.

## Catalogue

| Family | Thresholds | Evidence |
| --- | --- | --- |
| Sustainable Rhythm | 3, 8, 16, 28 weeks | Two 25-minute days, one day under 15 minutes, 90 minutes total capped at two hours per day. Skip weeks with sessions over three hours or days over eight hours. |
| Deep Focus Craft | 8, 25, 65, 150 blocks | Completed 25–90 minute runs, five minutes apart, maximum three per local start day. |
| Planning Accuracy | 1, 3, 6, 12 periods | Two complete weeks, four advance blocks, 180 minutes total, 75% started and aligned. Grace extends to 125% before excess adds to the denominator. |
| Meaningful Delivery | 10, 35, 90, 200 tasks | Subject or milestone tasks observed open for ten minutes and complete for 24 hours, up to five per day. |
| Backlog Recovery | 1, 3, 6 groups | Freeze at least five items three days overdue. Complete four and at least 75% across two days within 21 days with one hour of related focus. Keep removed items in the denominator. Wait another 14 days before a new group. |
| Milestone Finisher | 1, 4, 10 goals and trophy at 20 | Each goal must reach its target with all milestones done, two distinct prelinked settled tasks and one hour of subject focus. Count each linked task once. |
| Long Horizon | 10/3, 20/6, 34/9 weeks/months and trophy at 56/15 | Count closed weeks with two 20-minute days or an hour of work. Assign each to its Monday month. |
| Personal Calibration | 1, 3 periods | Observe at least 16 starts over eight active weeks. Exclude under-five-minute starts and targets below 15 minutes. Require eight sessions over four active weeks and a 10-point improvement to at least 70%, or eight weeks at 88% for a baseline of 85% or above. Silver requires six active months. |
| Subject Comeback | Discovery | Two hours over three days, subject history spanning 35 days, 21 days away, then 90 minutes across three days and two weeks within 21 days. |
| Quiet Recovery | Discovery | Three active weeks, 14 days away, then two 20-minute days within ten days without deleting over half of open tasks. |

## Offline data

Existing timestamped and verified Focus records qualify for block and week awards. Unrated switches, unreviewed phone data and planned hours cannot establish work. Legacy cross-midnight totals without reliable splits do not supply daily credit. Other rules collect task transitions, advance plans, targets and observed coverage from rollout. Old completed flags have no assumed timestamp. Ambiguous matches earn no plan credit. The first observed goal and task dates are conservative lower bounds for age. A removal from history resets coverage for discoveries. Dates on block awards use the completing run. Other awards record evaluation time.

The optional achievements field in the revision-checked SQLite workspace contains an audit journal, immutable grants, corrections, display choices and a separate acknowledgement list. The existing signed updater backs up the database before installation. No database schema change is needed. Import restores a full SQLite snapshot with its workspace identity. The study reset clears awards. Older snapshots without a ledger remain valid. Pre-2.1 clients may drop the field on resave. Keep the backup for rollback. This implementation provides local progression and reviewed phone evidence. It does not introduce a new sync protocol.

## Artwork

The runtime ZIP SHA-256 is e677ccc44e35977a3c169d71586a4a8b40601f477a8d3526c3843c1d31b0bfd2. The original manifest in source-manifest.json lists 36 masters and 102 WebP exports. Only the unchanged runtime WebPs ship, totaling 605,320 bytes. The PNG digests are reference metadata. The separate PNG archive was unavailable. The cap, scarf and pin use separate anchors. The satchel replaces the pin. Display choices are filtered through durable grant ownership.

Run Node 24 with `node --import tsx --test tests/achievements/bronze.test.tsx tests/achievements/cabinet.test.ts` and run the offline checks in a disposable copy. The Windows release workflow is manual.
