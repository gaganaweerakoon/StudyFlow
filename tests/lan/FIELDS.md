# Workspace v2 field coverage

A stable key is the collection plus "/" plus the original ID. Arrays of top-level records compare by ID regardless of order. The PC retains an acknowledged record for each key. An absent category invalidates the snapshot. An absent row only proposes deletion with an ancestor and explicit tombstone. Missing evidence permits restoration or deferral. No decision uses a wall clock. Both clients must retain the optional sync object on edits. An unsupported conversion must stop preparation.

| Windows | Common Android fields | Preserved extension or local boundary |
|---|---|---|
| Tasks | tasks, title, details, subject, date, time, priority, minutes, goal, done, series | Empty date means undated. sync carries nonbinary status, exact long estimates, subtasks, prerequisite IDs, topic, note and lesson links. Recording URL stays local. |
| Planner | tasks with event: prefix, date, time, minutes, series, details, done | sync.kind session, linkedTaskId, recurring, blockType, location, countsTowardStudy, missed status and exact fractional time. removedOccurrences carries exception IDs. Device alarms stay local. |
| Subjects | title, color, topics with unit, chapter, confidence and progress | sync.units and sync.chapters retain PC hierarchy, archived flags, difficulty, revision status and stable IDs. Native instructor, icons and grade display stay local. |
| Goals | subject, title, deadline, milestones with IDs and completion | sync carries category, target, unit, current, milestone dates and task links. |
| Exams | subject, title, date, time, room, phone grade | sync carries weight, preparation, target grade, syllabus topics and mock history. |
| Notes | subject, title, body, folder label, ink, assets with ID, name, file and ink | sync carries linked resources, tags, syllabus links, highlights and PDF marks. Editor settings, PDF viewer state, cached pages and prior assistant rewrites stay local. |
| Decks and cards | deck ID, subject, title, front, back, hint, interval, ease, due flag, next/last review, count, lapses and mastery | sync carries deck description and syllabus links. reviews holds daily counts. |
| Quizzes | subject, title, prompt, choices, answer, reason, answers | sync carries source links, duration, difficulty and question IDs, types, topics and rubrics. Empty Windows drafts stay local. |
| Attempts | attempt ID, quiz ID, subject, date, score, questions, answers | Retain original grading and timestamp on unchanged Windows attempts. A missing quiz blocks a new attempt. |
| Focus | logs, stable ID, subject, task, title, date, ms, rating, handoff | sync preserves instants, interval with breaks, mode and calendar association. Paired devices exchange the active clock separately. Notifications and alarms remain local. |

Paired apps share display name, field of study, email, Pip reply tone, earned badges and badge pins. Windows returns confirmed XP, paid record IDs and study dates. Credentials, private conversations, unsaved drafts, device preferences, recovery history and the raw reward ledger stay local. Existing analytics read the committed domain records. Never combine aggregate study minutes from devices.

An automatic field merge requires independent top-level edits. Nested lists are atomic. A shared-field edit, ambiguous title, changed attachment, delete, exception or timer transfer needs review. Keep both is limited to unreferenced tasks, notes and cards with a fresh top-level ID. Dependent records must be selected together to avoid broken links. The selected keys alone advance their ancestors. The UI retains other rows for another decision.
