//! Managed offline snapshots. All paths are derived from the native known folder.
use super::{Connection, Document, Storage, TransactionBehavior, Value};
use rusqlite::OpenFlags;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tempfile::NamedTempFile;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
pub fn slot(root: &Path, index: u8) -> Result<PathBuf> {
    Ok(match index {
        0 => root.join("StudyFlow-Backup.studyflow.sqlite"),
        1..=7 => root
            .join("History")
            .join(format!("StudyFlow-Backup-{index:02}.studyflow.sqlite")),
        _ => return Err("Unknown backup slot".into()),
    })
}
fn owned(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_file() => Ok(true),
        Ok(_) => Err("Backup path is not a regular file".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}
fn folder(path: &Path) -> Result<()> {
    fs::create_dir_all(path)?;
    if !fs::symlink_metadata(path)?.is_dir() {
        return Err("Invalid backup directory".into());
    }
    Ok(())
}
fn fingerprint(db: &Connection) -> Result<Vec<u8>> {
    let mut sha = Sha256::new();
    let mut q = db.prepare("SELECT name,data FROM documents ORDER BY name")?;
    let mut rows = q.query([])?;
    while let Some(row) = rows.next()? {
        let name: String = row.get(0)?;
        let data: String = row.get(1)?;
        sha.update(name.as_bytes());
        sha.update([0]);
        if name == "workspace" {
            // Reopening the app refreshes the capture time, even when the
            // paused/idle clock and all study data remain identical. Only
            // a running clock uses this timestamp as a recovery anchor.
            let mut workspace: Value = serde_json::from_str(&data)?;
            if workspace["focusClock"]["timer"]["running"] == false {
                if let Some(clock) = workspace
                    .get_mut("focusClock")
                    .and_then(Value::as_object_mut)
                {
                    clock.remove("at");
                }
            }
            sha.update(serde_json::to_vec(&workspace)?);
        } else {
            sha.update(data.as_bytes());
        }
        sha.update([0]);
    }
    Ok(sha.finalize().to_vec())
}
fn valid(work: &Value) -> Result<bool> {
    let mut populated = false;
    if !work["preferences"].is_object() {
        return Err("Invalid workspace preferences".into());
    }
    if let Some(clock) = work.get("focusClock") {
        if !clock.is_null() {
            let valid_timer = clock
                .as_object()
                .and_then(|obj| obj.get("timer"))
                .is_some_and(Value::is_object);
            if !valid_timer {
                return Err("Invalid focus clock state".into());
            }
        }
    }
    for name in [
        "tasks",
        "subjects",
        "sessions",
        "goals",
        "notes",
        "focusHistory",
        "flashcards",
        "exams",
        "quizzes",
        "decks",
    ] {
        if work.get(name).is_none()
            && !matches!(name, "tasks" | "subjects" | "sessions" | "goals" | "notes")
        {
            continue;
        }
        let rows = work[name]
            .as_array()
            .ok_or("Invalid workspace collection")?;
        populated |= !rows.is_empty();
        let mut ids = std::collections::HashSet::new();
        for row in rows {
            let id = row["id"]
                .as_str()
                .filter(|id| !id.is_empty())
                .ok_or("Missing record ID")?;
            if !ids.insert(id) {
                return Err("Duplicate record ID".into());
            }
            if name == "subjects"
                && row.get("chapters").is_some_and(|chapters| !chapters.is_array())
            {
                return Err("Invalid subject chapters".into());
            }
            if name == "focusHistory"
                && (!row["completedAt"].is_string()
                    || !row["durationMinutes"].as_f64().is_some_and(|x| x >= 0.))
            {
                return Err("Invalid study history".into());
            }
            if name == "sessions"
                && (!row["date"].is_string()
                    || !row["startHour"]
                        .as_f64()
                        .is_some_and(|x| (0.0..24.0).contains(&x))
                    || !row["durationHours"]
                        .as_f64()
                        .is_some_and(|x| x > 0. && x <= 24.))
            {
                return Err("Invalid schedule".into());
            }
        }
    }
    Ok(populated)
}
struct Checked {
    data: Value,
    rev: u64,
    key: Vec<u8>,
    populated: bool,
}
fn checked(path: &Path) -> Result<Checked> {
    if !owned(path)? {
        return Err("No backup in this slot".into());
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    if db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? != 1
        || db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok"
    {
        return Err("Backup integrity or schema check failed".into());
    }
    let key = fingerprint(&db)?;
    let row = Storage(db)
        .load(Document::Workspace)?
        .ok_or("No saved workspace")?;
    let populated = valid(&row.data)?;
    Ok(Checked {
        data: row.data,
        rev: row.revision,
        key,
        populated,
    })
}
fn stamp(path: &Path) -> Result<u64> {
    Ok(path
        .metadata()?
        .modified()?
        .duration_since(UNIX_EPOCH)?
        .as_millis() as u64)
}
pub fn preview(root: &Path, index: u8) -> Result<Value> {
    let path = slot(root, index)?;
    let snapshot = checked(&path)?;
    Ok(
        serde_json::json!({"name":path.file_name().unwrap().to_string_lossy(),"modified":stamp(&path)?,"workspace":snapshot.data}),
    )
}
pub fn status(root: &Path) -> Result<Value> {
    let primary = slot(root, 0)?;
    let mut times = Vec::new();
    for i in 0..=7 {
        let path = slot(root, i)?;
        times.push(if owned(&path)? {
            Some(stamp(&path)?)
        } else {
            None
        });
    }
    let error = if times[0].is_some() {
        checked(&primary).err().map(|e| e.to_string())
    } else {
        None
    };
    Ok(serde_json::json!({"path":primary,"times":times,"error":error}))
}
fn stage(db: &Storage, dir: &Path) -> Result<(NamedTempFile, Checked)> {
    let tmp = NamedTempFile::new_in(dir)?;
    db.backup_verified(tmp.path())?;
    // A portable backup must never carry a live peer binding, a previously
    // approved transaction, or content still awaiting the user's decision.
    Connection::open(tmp.path())?.execute_batch(
        "PRAGMA trusted_schema=OFF;
         PRAGMA secure_delete=ON;
         DROP TABLE IF EXISTS lan_peers;
         DROP TABLE IF EXISTS lan_changes;
         DROP TABLE IF EXISTS lan_identity;"
    )?;
    tmp.as_file().sync_all()?;
    let info = checked(tmp.path())?;
    Ok((tmp, info))
}
pub fn save(live: &Path, root: &Path, revision: u64, action: &str) -> Result<PathBuf> {
    publish(live, root, revision, action, |next, path| {
        next.persist(path)?;
        Ok(())
    })
}
fn publish(
    live: &Path,
    root: &Path,
    revision: u64,
    action: &str,
    replace: impl FnOnce(NamedTempFile, &Path) -> Result<()>,
) -> Result<PathBuf> {
    folder(root)?;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join(".backup.lock"))?;
    lock.lock()?;
    let primary = slot(root, 0)?;
    let dest = match action {
        "backup" => primary.clone(),
        "import" | "restore" | "update" => root
            .join("Safety")
            .join(format!("StudyFlow-pre-{action}.studyflow.sqlite")),
        _ => return Err("Unknown backup action".into()),
    };
    let dir = dest.parent().unwrap();
    folder(dir)?;
    let mut db = Storage::open(live)?;
    let (next, info) = stage(&db, dir)?;
    if revision != info.rev {
        return Err("Workspace changed. Retry after saving.".into());
    }
    // Fence concurrent processes from the final revision check until publication.
    let tx =
        db.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if fingerprint(&tx)? != info.key
        || tx.query_row(
            "SELECT revision FROM documents WHERE name='workspace'",
            [],
            |r| r.get::<_, u64>(0),
        )? != revision
    {
        return Err("Workspace changed during backup".into());
    }
    if owned(&dest)? {
        let previous = checked(&dest)?;
        if previous.populated && !info.populated {
            return Err("Empty workspace. Kept the previous populated backup.".into());
        }
        if dest == primary && previous.key != info.key {
            let history = root.join("History");
            folder(&history)?;
            let mut keys = vec![info.key];
            let mut staged = Vec::new();
            // Read and verify all predecessors before touching any destination. This
            // also repairs duplicate slots left by an interrupted oldest-first rotation.
            for i in 0..=7 {
                let path = slot(root, i)?;
                if !owned(&path)? {
                    continue;
                }
                let old = Storage(Connection::open_with_flags(
                    &path,
                    OpenFlags::SQLITE_OPEN_READ_ONLY,
                )?);
                let (file, meta) = stage(&old, &history)?;
                if keys.contains(&meta.key) {
                    continue;
                }
                keys.push(meta.key);
                let target = slot(root, staged.len() as u8 + 1)?;
                staged.push((file, target, fs::metadata(path)?.modified()?));
                if staged.len() == 7 {
                    break;
                }
            }
            for (tmp, target, modified) in staged.into_iter().rev() {
                owned(&target)?;
                tmp.as_file().set_modified(modified)?;
                tmp.persist(target)?;
            }
        }
    }
    // tempfile::persist uses a same-volume replace on Windows. Never unlink
    // the destination, including on sharing violations or disk-full errors.
    replace(next, &dest)?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn sample(n: i32) -> Value {
        json!({"subjects":[{"id":"chem","name":"Chemistry"}],"tasks":[{"id":"day1","subjectId":"chem","title":"Chemical Kinetics – Day 01","status":"todo"}],"preferences":{"name":"QA"},"notes":[{"id":"n","content":"රසායන විද්‍යාව"}],"sessions":[{"id":"event","date":"2026-11-30","startHour":9,"durationHours":1}],"goals":[{"id":"g"}],"focusHistory":[{"id":"record","taskId":"day1","completedAt":"2026-11-30","durationMinutes":150}],"xpPoints":n,"achievements":{"pinned":["desk"]}})
    }
    #[test]
    fn portable_copy_does_not_restore_authority_or_pending_peer_content() {
        let temp = tempfile::tempdir().unwrap();
        let live = temp.path().join("live.sqlite");
        let mut db = Storage::open(&live).unwrap();
        db.save(Document::Workspace, 0, &sample(1)).unwrap();
        db.lan_update(&json!({"peer":"pair","revision":1,"serial":0,
            "state":{"commit":"synthetic-pending-receipt"}})).unwrap();
        let backup = save(&live, temp.path(), 1, "backup").unwrap();
        let copy = Storage::open(&backup).unwrap();
        let original = db.lan_state("pair").unwrap();
        let restored = copy.lan_state("pair").unwrap();
        assert_ne!(original["pc"],restored["pc"]);
        assert_eq!(restored["state"],json!({}));
        assert_eq!(copy.load(Document::Workspace).unwrap().unwrap().data,sample(1));
        assert_eq!(original["serial"],1);
    }

    #[test]
    fn reopening_an_idle_clock_does_not_evict_distinct_history() {
        let temp = tempfile::tempdir().unwrap();
        let live = temp.path().join("studyflow.sqlite");
        let root = temp.path().join("Backups");
        let mut db = Storage::open(&live).unwrap();
        let mut state = sample(1);
        let mut rev = 0;
        for at in 1..=12 {
            state["focusClock"] = json!({"at":at,"timer":{"running":false,"elapsedSeconds":0}});
            rev = db.save(Document::Workspace, rev, &state).unwrap();
            save(&live, &root, rev, "backup").unwrap();
        }
        assert!(!slot(&root, 1).unwrap().exists());
        assert_eq!(preview(&root, 0).unwrap()["workspace"], state);
        state["focusClock"]["timer"]["elapsedSeconds"] = json!(10);
        rev = db.save(Document::Workspace, rev, &state).unwrap();
        save(&live, &root, rev, "backup").unwrap();
        assert_eq!(
            preview(&root, 1).unwrap()["workspace"]["focusClock"]["at"],
            12
        );
    }
    #[test]
    fn wal_rotation_reopen_safety_and_repeated_restore() {
        let temp = tempfile::tempdir().unwrap();
        let live = temp.path().join("studyflow.sqlite");
        let root = temp.path().join("Backups");
        let mut db = Storage::open(&live).unwrap();
        db.0.pragma_update(None, "journal_mode", "WAL").unwrap();
        let mut rev = 0;
        for n in 0..10 {
            rev = db.save(Document::Workspace, rev, &sample(n)).unwrap();
            save(&live, &root, rev, "backup").unwrap();
        }
        rev = db.save(Document::Workspace, rev, &sample(9)).unwrap();
        save(&live, &root, rev, "backup").unwrap();
        for i in 0..=7 {
            assert_eq!(
                preview(&root, i).unwrap()["workspace"],
                sample(9 - i as i32)
            )
        }
        for action in ["update", "import", "restore"] {
            let path = save(&live, &root, rev, action).unwrap();
            assert_eq!(
                path,
                root.join("Safety")
                    .join(format!("StudyFlow-pre-{action}.studyflow.sqlite"))
            );
            assert_eq!(checked(&path).unwrap().data, sample(9));
        }
        let saved = preview(&root, 1).unwrap()["workspace"].clone();
        for _ in 0..2 {
            save(&live, &root, rev, "restore").unwrap();
            rev = db.save(Document::Workspace, rev, &saved).unwrap();
            save(&live, &root, rev, "backup").unwrap();
            let restored = Storage::open(&live)
                .unwrap()
                .load(Document::Workspace)
                .unwrap()
                .unwrap();
            assert_eq!(restored.data, sample(8));
            assert_eq!(
                restored.data["focusHistory"][0]["durationMinutes"]
                    .as_u64()
                    .unwrap()
                    * 60,
                9000
            );
        }
        let mut edit = saved.clone();
        edit["focusHistory"][0]["durationMinutes"] = json!(165);
        rev = db.save(Document::Workspace, rev, &edit).unwrap();
        save(&live, &root, rev, "backup").unwrap();
        let next = checked(&slot(&root, 0).unwrap()).unwrap().data;
        assert_eq!(next["tasks"][0]["status"], "todo");
        assert_eq!(next["focusHistory"].as_array().unwrap().len(), 1);
        assert_eq!(
            next["focusHistory"][0]["durationMinutes"].as_u64().unwrap() * 60,
            9900
        );
    }
    #[test]
    fn rejects_stale_empty_corrupt_or_blocked_rotations() {
        let temp = tempfile::tempdir().unwrap();
        let live = temp.path().join("studyflow.sqlite");
        let root = temp.path().join("Backups");
        let mut db = Storage::open(&live).unwrap();
        db.save(Document::Workspace, 0, &sample(1)).unwrap();
        let primary = save(&live, &root, 1, "backup").unwrap();
        let empty =
            json!({"tasks":[],"subjects":[],"notes":[],"goals":[],"sessions":[],"preferences":{}});
        db.save(Document::Workspace, 1, &empty).unwrap();
        assert!(save(&live, &root, 2, "backup").is_err());
        db.save(Document::Workspace, 2, &json!({"tasks":false}))
            .unwrap();
        assert!(save(&live, &root, 3, "backup").is_err());
        db.save(Document::Workspace, 3, &sample(2)).unwrap();
        assert!(save(&live, &root, 1, "backup").is_err());
        let invalid = slot(&root, 1).unwrap();
        folder(invalid.parent().unwrap()).unwrap();
        fs::write(&invalid, b"invalid").unwrap();
        assert!(save(&live, &root, 4, "backup").is_err());
        assert_eq!(checked(&primary).unwrap().data, sample(1));
        assert_eq!(
            db.load(Document::Workspace).unwrap().unwrap().data,
            sample(2)
        );
    }

    #[test]
    fn replacement_errors_keep_the_previous_copy_and_live_revision() {
        let temp = tempfile::tempdir().unwrap();
        let live = temp.path().join("studyflow.sqlite");
        let root = temp.path().join("Backups");
        let mut db = Storage::open(&live).unwrap();
        db.save(Document::Workspace, 0, &sample(1)).unwrap();
        let primary = save(&live, &root, 1, "backup").unwrap();
        db.save(Document::Workspace, 1, &sample(2)).unwrap();
        for kind in [
            std::io::ErrorKind::StorageFull,
            std::io::ErrorKind::PermissionDenied,
            std::io::ErrorKind::WouldBlock,
            std::io::ErrorKind::Interrupted,
        ] {
            let result = publish(&live, &root, 2, "backup", |_, _| {
                Err(std::io::Error::from(kind).into())
            });
            assert!(result.is_err());
            assert_eq!(checked(&primary).unwrap().data, sample(1));
            assert_eq!(
                db.load(Document::Workspace).unwrap().unwrap().data,
                sample(2)
            );
        }
        save(&live, &root, 2, "backup").unwrap();
        assert_eq!(checked(&slot(&root, 1).unwrap()).unwrap().data, sample(1));
    }
    #[test]
    fn rejects_malformed_focus_clock_and_non_array_subject_chapters() {
        let mut bad_clock = sample(1);
        bad_clock["focusClock"] = json!({"at": 100});
        assert!(valid(&bad_clock).is_err());

        let mut bad_chapters = sample(1);
        bad_chapters["subjects"][0]["chapters"] = json!("corrupt");
        assert!(valid(&bad_chapters).is_err());

        let mut good = sample(1);
        good["subjects"][0]["chapters"] = json!([]);
        good["focusClock"] = json!({"at": 100, "timer": {"running": false}});
        assert_eq!(valid(&good).unwrap(), true);
    }

    #[cfg(windows)]
    #[test]
    fn locked_primary_is_not_removed() {
        use std::os::windows::fs::OpenOptionsExt;
        let temp = tempfile::tempdir().unwrap();
        let live = temp.path().join("studyflow.sqlite");
        let root = temp.path().join("Backups");
        let mut db = Storage::open(&live).unwrap();
        db.save(Document::Workspace, 0, &sample(1)).unwrap();
        let primary = save(&live, &root, 1, "backup").unwrap();
        let file = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&primary)
            .unwrap();
        db.save(Document::Workspace, 1, &sample(2)).unwrap();
        assert!(save(&live, &root, 2, "backup").is_err());
        drop(file);
        assert_eq!(checked(&primary).unwrap().data, sample(1));
    }
}
