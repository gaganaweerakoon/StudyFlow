//! Publish a verified portable study snapshot as a separate local workspace.
//! The native caller supplies the verified owner and private paths and keeps
//! its session lock through publish. This module never changes the active store.
use super::{
    account::{Mutation, Owner, Repository},
    *,
};
use rusqlite::OpenFlags;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, io, path::PathBuf};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const WORKSPACE: &str = "workspace";
const METADATA: &str = "portable_restore";
const MAX_BYTES: usize = 5 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

fn require(valid: bool) -> Result<()> {
    if valid {
        Ok(())
    } else {
        Err(StorageError::InvalidDocument.into())
    }
}

/// Native digest of the stored value, carried separately from the renderer's
/// portable JSON checksum so each runtime can use its exact numeric encoding.
pub fn snapshot_hash(snapshot: &Value) -> Result<String> {
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(snapshot)?)
    ))
}

fn rows<'a>(value: &'a Value, allowed: &[&str]) -> Result<&'a [Value]> {
    let rows = value.as_array().ok_or(StorageError::InvalidDocument)?;
    require(rows.len() <= MAX_ROWS)?;
    for row in rows {
        let fields = row.as_object().ok_or(StorageError::InvalidDocument)?;
        for (key, value) in fields {
            require(allowed.contains(&key.as_str()))?;
            match key.as_str() {
                "units" => {
                    rows_for(value, &["id", "title", "archived"])?;
                }
                "chapters" => {
                    rows_for(value, &["id", "title", "unitId", "archived", "topics"])?;
                }
                "topics" => {
                    rows_for(
                        value,
                        &[
                            "id",
                            "title",
                            "completed",
                            "difficulty",
                            "confidence",
                            "revisionStatus",
                        ],
                    )?;
                }
                "subtasks" => {
                    rows_for(value, &["id", "title", "done"])?;
                }
                "milestones" => {
                    rows_for(value, &["id", "label", "date", "done", "taskId"])?;
                }
                "alarms" => {
                    let alarms = value.as_object().ok_or(StorageError::InvalidDocument)?;
                    require(alarms.iter().all(|(key, value)| match key.as_str() {
                        "advanceNoticeMin" => matches!(value.as_u64(), Some(0 | 10 | 15)),
                        "ringAtStart" | "remindAtBedtime" | "wakeAtEnd" => value.is_boolean(),
                        _ => false,
                    }))?;
                }
                _ => require(!value.is_array() && !value.is_object())?,
            }
        }
    }
    Ok(rows)
}

fn rows_for(value: &Value, allowed: &[&str]) -> Result<()> {
    ids(rows(value, allowed)?)?;
    Ok(())
}

fn ids(rows: &[Value]) -> Result<BTreeSet<&str>> {
    let mut ids = BTreeSet::new();
    for row in rows {
        let id = row["id"].as_str().ok_or(StorageError::InvalidDocument)?;
        require(
            !id.is_empty()
                && id.len() <= 2048
                && !id.chars().any(char::is_control)
                && ids.insert(id),
        )?;
    }
    Ok(ids)
}

fn link(row: &Value, field: &str, targets: &BTreeSet<&str>) -> Result<()> {
    if let Some(value) = row.get(field) {
        let id = value.as_str().ok_or(StorageError::InvalidDocument)?;
        require(id.is_empty() || targets.contains(id))?;
    }
    Ok(())
}

fn validate(snapshot: &Value, zone: &str) -> Result<()> {
    const EMPTY: &[&str] = &[
        "notes",
        "flashcards",
        "exams",
        "quizzes",
        "focusHistory",
        "challenges",
        "notifications",
    ];
    const FIELDS: &[&str] = &[
        "theme",
        "accentColor",
        "density",
        "dashboardWidgets",
        "folders",
        "decks",
        "subjects",
        "tasks",
        "sessions",
        "goals",
        "removedOccurrences",
        "legacyArchive",
        "xpPoints",
        "preferences",
    ];
    const PREFERENCES: &[&str] = &[
        "name",
        "email",
        "major",
        "onboarding",
        "pomodoroFocusMin",
        "pomodoroBreakMin",
        "breaksEnabled",
        "autoStartBreaks",
        "ambientSound",
        "desktopNotifications",
        "examReminders",
        "weeklyDigest",
        "reducedMotion",
        "highContrastText",
        "showFocusStreak",
        "localBackupAuto",
    ];
    require(serde_json::to_vec(snapshot)?.len() <= MAX_BYTES)?;
    require(
        zone.len() <= 128
            && zone.starts_with(|c: char| c.is_ascii_alphabetic())
            && zone
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_+/-".contains(&b)),
    )?;
    let fields = snapshot.as_object().ok_or(StorageError::InvalidDocument)?;
    for (key, value) in fields {
        if EMPTY.contains(&key.as_str()) {
            require(value.as_array().is_some_and(Vec::is_empty))?;
        } else {
            require(FIELDS.contains(&key.as_str()))?;
        }
    }
    if let Some(preferences) = fields.get("preferences") {
        let object = preferences
            .as_object()
            .ok_or(StorageError::InvalidDocument)?;
        require(object.iter().all(|(key, value)| {
            PREFERENCES.contains(&key.as_str())
                && (value.is_string() || value.is_boolean() || value.is_number())
        }))?;
        for key in ["email", "major"] {
            require(object.get(key).is_none_or(|value| value == ""))?;
        }
    }
    for key in ["theme", "accentColor", "density"] {
        require(fields.get(key).is_none_or(Value::is_string))?;
    }
    if let Some(widgets) = fields.get("dashboardWidgets") {
        let widgets = rows(widgets, &["id", "label", "visible"])?;
        require(widgets.len() <= 8)?;
        ids(widgets)?;
        for widget in widgets {
            require(widget["label"].is_string() && widget["visible"].is_boolean())?;
        }
    }
    if let Some(folders) = fields.get("folders") {
        let folders = rows(folders, &["id", "name"])?;
        require(
            folders.is_empty() || folders == [serde_json::json!({"id":"notes","name":"Notes"})],
        )?;
    }
    if let Some(decks) = fields.get("decks") {
        let decks = rows(
            decks,
            &[
                "id",
                "title",
                "subjectId",
                "description",
                "lastReviewed",
                "retentionRate",
            ],
        )?;
        require(
            decks.is_empty()
                || decks
                    == [serde_json::json!({
                        "id":"review","title":"General Review","subjectId":"","description":"","lastReviewed":"","retentionRate":0
                    })],
        )?;
    }
    require(fields.get("xpPoints").is_none_or(|value| value == 0))?;
    let subjects = rows(
        &snapshot["subjects"],
        &[
            "id",
            "code",
            "name",
            "instructor",
            "color",
            "icon",
            "totalHours",
            "weeklyTargetHours",
            "lastStudied",
            "nextExamDate",
            "nextExamTitle",
            "currentGrade",
            "targetGrade",
            "chapters",
            "units",
            "archived",
        ],
    )?;
    let tasks = rows(
        &snapshot["tasks"],
        &[
            "id",
            "title",
            "subjectId",
            "dueDate",
            "dueLabel",
            "priority",
            "status",
            "estimatedMinutes",
            "description",
            "subtasks",
        ],
    )?;
    let sessions = rows(
        &snapshot["sessions"],
        &[
            "id",
            "title",
            "subjectId",
            "dayIndex",
            "date",
            "startHour",
            "durationHours",
            "status",
            "linkedTaskId",
            "countsTowardStudy",
            "blockType",
            "alarms",
            "recurring",
            "location",
        ],
    )?;
    let goals = rows(
        &snapshot["goals"],
        &[
            "id",
            "title",
            "category",
            "current",
            "target",
            "unit",
            "deadline",
            "milestones",
            "subjectId",
            "createdAt",
            "completedAt",
        ],
    )?;
    let subject_ids = ids(subjects)?;
    let task_ids = ids(tasks)?;
    ids(sessions)?;
    ids(goals)?;
    for row in tasks.iter().chain(sessions).chain(goals) {
        link(row, "subjectId", &subject_ids)?;
        link(row, "linkedTaskId", &task_ids)?;
    }
    for row in goals {
        for milestone in rows(
            &row["milestones"],
            &["id", "label", "date", "done", "taskId"],
        )? {
            link(milestone, "taskId", &task_ids)?;
        }
    }
    if let Some(legacy) = snapshot.get("legacyArchive") {
        let tables = legacy.as_object().ok_or(StorageError::InvalidDocument)?;
        require(tables.keys().all(|key| {
            [
                "recurring_events",
                "recurrence_exceptions",
                "recurrence_overrides",
                "tasks",
            ]
            .contains(&key.as_str())
        }))?;
        require(legacy["tasks"].as_array().is_some_and(Vec::is_empty))?;
        let mut rules = BTreeSet::new();
        for rule in rows(
            &legacy["recurring_events"],
            &[
                "id",
                "title",
                "weekdays",
                "valid_from",
                "valid_until",
                "start_time",
                "end_time",
                "subject_id",
                "studyflowSubjectId",
                "blockType",
                "countsTowardStudy",
                "alarms",
                "location",
            ],
        )? {
            let id = rule["id"].as_u64().ok_or(StorageError::InvalidDocument)?;
            require(id > 0 && rules.insert(id))?;
            link(rule, "studyflowSubjectId", &subject_ids)?;
        }
        let exceptions = rows(&legacy["recurrence_exceptions"], &["series_id", "date"])?;
        let overrides = rows(
            &legacy["recurrence_overrides"],
            &[
                "series_id",
                "occurrence_date",
                "scheduled_date",
                "start_time",
                "end_time",
            ],
        )?;
        for row in exceptions.iter().chain(overrides) {
            require(
                row["series_id"]
                    .as_u64()
                    .is_some_and(|id| rules.contains(&id)),
            )?;
        }
    }
    if let Some(removed) = snapshot.get("removedOccurrences") {
        let values = removed.as_array().ok_or(StorageError::InvalidDocument)?;
        require(values.len() <= MAX_ROWS && values.iter().all(Value::is_string))?;
    }
    Ok(())
}

pub struct Staged {
    file: tempfile::TempPath,
    source_owner: Owner,
    destination: Owner,
    path: PathBuf,
    hash: String,
    file_hash: String,
    time_zone: String,
}

fn closed_file_hash(path: &Path) -> Result<String> {
    require(fs::symlink_metadata(path)?.is_file())?;
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sidecar = path.as_os_str().to_owned();
        sidecar.push(suffix);
        require(
            fs::symlink_metadata(sidecar).is_err_and(|err| err.kind() == io::ErrorKind::NotFound),
        )?;
    }
    let mut hash = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reopened {
    pub snapshot: Value,
    pub time_zone: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    pub workspace_id: String,
}

pub fn stage(root: &Path, owner: &Owner, snapshot: Value, time_zone: String) -> Result<Staged> {
    owner.key()?;
    validate(&snapshot, &time_zone)?;
    let file = tempfile::Builder::new()
        .prefix("restore-")
        .rand_bytes(32)
        .tempfile_in(root)?
        .into_temp_path();
    let workspace = file
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(StorageError::InvalidDocument)?
        .to_owned();
    require(workspace != owner.workspace)?;
    let destination = Owner {
        workspace,
        ..owner.clone()
    };
    let path = destination.path(root)?;
    let hash = snapshot_hash(&snapshot)?;
    let mut repo = Repository::at(&file, &destination)?;
    for (entity, value) in [
        (WORKSPACE, snapshot),
        (METADATA, serde_json::json!({"timeZone": time_zone})),
    ] {
        repo.commit(&Mutation {
            operation: format!("portable-restore:{entity}"),
            entity: entity.into(),
            expected: 0,
            value,
            envelope: None,
            derived: None,
            cursor: None,
        })?;
    }
    drop(repo);
    fs::OpenOptions::new().write(true).open(&file)?.sync_all()?;
    let staged = Staged {
        file_hash: closed_file_hash(&file)?,
        file,
        source_owner: owner.clone(),
        destination,
        path,
        hash,
        time_zone,
    };
    staged.reopen()?;
    Ok(staged)
}

impl Staged {
    pub fn reopen(&self) -> Result<Reopened> {
        require(closed_file_hash(&self.file)? == self.file_hash)?;
        let db = Connection::open_with_flags(&self.file, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        require(db.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))? == 2)?;
        require(
            db.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))? == "ok",
        )?;
        require(!db.prepare("PRAGMA foreign_key_check")?.exists([])?)?;
        require(Repository::binding(&db, &self.destination)? == 1)?;
        require(
            db.query_row("SELECT count(*) FROM records", [], |row| {
                row.get::<_, u64>(0)
            })? == 2,
        )?;
        require(
            !db.prepare("SELECT 1 FROM work UNION ALL SELECT 1 FROM cursors")?
                .exists([])?,
        )?;
        let (rev, snapshot) = current_record(&db, WORKSPACE)?;
        let (metadata_rev, metadata) = current_record(&db, METADATA)?;
        require(
            rev == 1
                && metadata_rev == 1
                && snapshot_hash(&snapshot)? == self.hash
                && metadata["timeZone"] == self.time_zone,
        )?;
        Ok(Reopened {
            snapshot,
            time_zone: self.time_zone.clone(),
        })
    }

    pub fn publish(
        self,
        source_database: &Path,
        owner: &Owner,
        generation: u64,
        revision: u64,
        expected_hash: &str,
    ) -> Result<Published> {
        if owner != &self.source_owner {
            return Err(StorageError::Conflict.into());
        }
        self.reopen()?;
        let mut db =
            Connection::open_with_flags(source_database, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        // This SQLite write reservation fences every ordinary source mutation
        // and invalidation while the already verified file is published.
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version = tx.query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))?;
        if version != 2 {
            return Err(StorageError::NewerSchema(version).into());
        }
        let epoch = Repository::binding(&tx, owner)?;
        let (actual_revision, current) = current_record(&tx, WORKSPACE)?;
        if epoch != generation
            || actual_revision != revision
            || snapshot_hash(&current)? != expected_hash
        {
            return Err(StorageError::Conflict.into());
        }
        let parent = self.path.parent().ok_or(StorageError::InvalidDocument)?;
        // Link the closed file without opening or replacing any destination.
        // An explicit directory flush follows publication on Unix.
        self.file.persist_noclobber(&self.path).map_err(|error| {
            if error.error.kind() == io::ErrorKind::AlreadyExists {
                Box::new(StorageError::Conflict) as Box<dyn std::error::Error>
            } else {
                Box::new(error.error)
            }
        })?;
        #[cfg(unix)]
        fs::File::open(parent)?.sync_all()?;
        #[cfg(not(unix))]
        let _ = parent;
        drop(tx);
        Ok(Published {
            workspace_id: self.destination.workspace,
        })
    }
}

fn current_record(db: &Connection, entity: &str) -> Result<(u64, Value)> {
    let row = db
        .query_row(
            "SELECT revision,data FROM records WHERE id=?",
            [entity],
            |row| Ok((row.get(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?;
    match row {
        Some((revision, data)) => Ok((revision, serde_json::from_str(&data)?)),
        None => Ok((0, serde_json::json!({}))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn owner() -> Owner {
        Owner {
            project: "synthetic".into(),
            uid: "A".into(),
            workspace: "active".into(),
        }
    }

    fn fixture() -> Value {
        json!({
            "subjects": [{"id": "s", "name": "ගණිතය"}],
            "tasks": [{"id": "t", "subjectId": "s", "dueDate": "2028-02-29"}],
            "sessions": [{"id": "legacy-series-1-2028-03-04", "subjectId": "s", "linkedTaskId": "t", "date": "2028-03-05", "startHour": 23.5, "durationHours": 2.0}],
            "goals": [{"id": "g", "subjectId": "s", "milestones": [{"id": "m", "taskId": "t"}]}],
            "legacyArchive": {
                "recurring_events": [{"id": 1, "studyflowSubjectId": "s"}],
                "recurrence_exceptions": [{"series_id": 1, "date": "2028-03-11"}],
                "recurrence_overrides": [{"series_id": 1, "occurrence_date": "2028-03-04", "scheduled_date": "2028-03-05"}],
                "tasks": [],
            },
            "removedOccurrences": ["legacy-series-1-2028-03-18"],
            "dashboardWidgets": [{"id":"kpi_strip","label":"Today","visible":true}],
            "folders": [{"id":"notes","name":"Notes"}],
            "decks": [{"id":"review","title":"General Review","subjectId":"","description":"","lastReviewed":"","retentionRate":0}],
            "notes": [], "preferences": {"name": "Student", "email": "", "major": ""},
        })
    }

    fn write_active(repo: &mut Repository, revision: u64) -> Result<Value> {
        let value = json!({"active": revision});
        repo.commit(&Mutation {
            operation: format!("active-{revision}"),
            entity: WORKSPACE.into(),
            expected: revision,
            value: value.clone(),
            envelope: Some(json!({"active":true})),
            derived: None,
            cursor: None,
        })?;
        Ok(value)
    }

    #[test]
    fn separate_restore_reopens_and_preserves_active_workspace() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let owner = owner();
        let mut active = Repository::open(dir.path(), &owner)?;
        let value = write_active(&mut active, 0)?;
        let source = owner.path(dir.path())?;
        let original = fs::read(&source)?;
        let stage = stage(dir.path(), &owner, fixture(), "Asia/Colombo".into())?;
        assert_eq!(stage.reopen()?.snapshot, fixture());
        assert_eq!(stage.reopen()?.time_zone, "Asia/Colombo");
        let receipt = stage.publish(
            &source,
            &owner,
            active.generation(),
            1,
            &snapshot_hash(&value)?,
        )?;
        assert_ne!(receipt.workspace_id, owner.workspace);
        let destination = Owner {
            workspace: receipt.workspace_id,
            ..owner
        };
        let restored = Repository::open(dir.path(), &destination)?;
        assert_eq!(restored.read(WORKSPACE)?.unwrap().data, fixture());
        assert_eq!(
            restored.read(METADATA)?.unwrap().data["timeZone"],
            "Asia/Colombo"
        );
        assert!(restored.pending()?.is_empty());
        assert_eq!(fs::read(&source)?, original);
        assert_eq!(active.pending()?.len(), 1);
        Ok(())
    }

    #[test]
    fn restore_rejects_stale_owner_epoch_revision_hash_and_existing_destination() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let owner = owner();
        let mut active = Repository::open(dir.path(), &owner)?;
        let old = write_active(&mut active, 0)?;
        let source = owner.path(dir.path())?;
        let make = || stage(dir.path(), &owner, fixture(), "UTC".into());
        let stale = make()?;
        let path = stale.path.clone();
        let latest = write_active(&mut active, 1)?;
        assert!(stale
            .publish(&source, &owner, 1, 1, &snapshot_hash(&old)?)
            .is_err());
        assert!(!path.exists());
        assert!(make()?
            .publish(&source, &owner, 1, 2, &snapshot_hash(&old)?)
            .is_err());
        let other = Owner {
            uid: "B".into(),
            ..owner.clone()
        };
        assert!(make()?
            .publish(&source, &other, 1, 2, &snapshot_hash(&latest)?)
            .is_err());
        active.invalidate()?;
        assert!(make()?
            .publish(&source, &owner, 1, 2, &snapshot_hash(&latest)?)
            .is_err());

        let collision = make()?;
        let occupied = collision.path.clone();
        fs::write(&occupied, b"existing workspace")?;
        assert!(collision
            .publish(&source, &owner, 2, 2, &snapshot_hash(&latest)?)
            .is_err());
        assert_eq!(fs::read(occupied)?, b"existing workspace");

        let corrupt = make()?;
        fs::write(&corrupt.file, b"corrupted candidate")?;
        assert!(corrupt
            .publish(&source, &owner, 2, 2, &snapshot_hash(&latest)?)
            .is_err());
        let mut invalid = fixture();
        invalid["sessions"][0]["linkedTaskId"] = json!("missing");
        assert!(stage(dir.path(), &owner, invalid, "UTC".into()).is_err());
        let mut private = fixture();
        private["preferences"]["googleAccount"] = json!({"accessToken":"private"});
        assert!(stage(dir.path(), &owner, private, "UTC".into()).is_err());
        assert_eq!(
            Repository::open(dir.path(), &owner)?
                .read(WORKSPACE)?
                .unwrap()
                .data,
            latest
        );
        Ok(())
    }
}
