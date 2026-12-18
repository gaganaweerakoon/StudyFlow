# Offline study recovery

Saved workspaces use the existing SQLite database. The primary backup is
`%LOCALAPPDATA%\StudyFlow\Backups\StudyFlow-Backup.studyflow.sqlite`.
History slots 01–07 hold previous distinct snapshots. Safety holds one verified
copy for each replacement action. Restore replaces the workspace document
(including its awards and preferences), leaving local chat and credentials alone.
Use Import SQLite Database to inspect an older installer rollback file.

Running clocks checkpoint every ten active seconds and on transitions. Open
sessions restart paused at the last saved elapsed time. An uncommitted fraction
of a checkpoint can be lost on power failure. Sleep while running continues to
use the existing wall clock. Unverified process downtime is excluded.

Daily credit follows active intervals, including breaks and local midnight.
An older entry with exact matching elapsed time and timestamps is contiguous.
When placement is unknown the original total stays on the recorded completion
day. No pauses are inferred. Editing time replaces old intervals with one
continuous span. Task completion is opt-in. A correction keeps the original
record ID and the existing award ledger.
