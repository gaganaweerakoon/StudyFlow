//! Offline migration. Caller holds the exclusive application writer/file barrier
//! from preview through activation and supplies trusted private paths only.
use super::{
    account::{Mutation, Owner, Repository},
    *,
};
use rusqlite::OpenFlags;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    path::PathBuf,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn require(ok: bool) -> Result<()> {
    if !ok {
        return Err("Recovery validation failed".into());
    }
    Ok(())
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn file_hash(path: &Path) -> Result<String> {
    require(fs::symlink_metadata(path)?.is_file())?;
    let mut digest = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut digest)?;
    Ok(format!("{:x}", digest.finalize()))
}
fn checked(path: &Path, version: i64) -> Result<Connection> {
    require(fs::symlink_metadata(path)?.is_file())?;
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    require(db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == version)?;
    require(db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? == "ok")?;
    require(!db.prepare("PRAGMA foreign_key_check")?.exists([])?)?;
    Ok(db)
}
fn copy_db(source: &Path, dest: &Path, version: i64) -> Result<String> {
    require(!dest.exists())?;
    checked(source, version)?.backup("main", dest, None)?;
    // Backing up a WAL source can carry its journal mode into the copy. Make
    // the checkpoint self-contained before validating or hashing it.
    let db = Connection::open(dest)?;
    db.pragma_update(None, "synchronous", "FULL")?;
    db.pragma_update(None, "journal_mode", "DELETE")?;
    drop(db);
    checked(dest, version)?;
    sync_file(dest)?;
    closed_db_hash(dest)
}
fn closed_db_hash(path: &Path) -> Result<String> {
    for suffix in ["-journal", "-wal", "-shm"] {
        let mut sidecar = path.as_os_str().to_owned();
        sidecar.push(suffix);
        require(
            fs::symlink_metadata(&sidecar).is_err_and(|err| err.kind() == io::ErrorKind::NotFound),
        )?;
    }
    file_hash(path)
}
#[derive(Serialize, PartialEq, Debug)]
pub struct Preview {
    pub owner: String,
    pub revision: u64,
    pub counts: BTreeMap<String, usize>,
    pub links: usize,
    pub fingerprint: String,
    pub files: Vec<String>,
}
fn documents(path: &Path) -> Result<BTreeMap<String, (u64, Value)>> {
    let db = checked(path, 1)?;
    let mut stmt = db.prepare("SELECT name,revision,data FROM documents ORDER BY name")?;
    let mut rows = stmt.query([])?;
    let mut all = BTreeMap::new();
    while let Some(r) = rows.next()? {
        let data: Value = serde_json::from_str(&r.get::<_, String>(2)?)?;
        let rev: u64 = r.get(1)?;
        require(data.is_object() && rev > 0 && all.insert(r.get(0)?, (rev, data)).is_none())?;
    }
    require(all.contains_key("workspace"))?;
    Ok(all)
}
fn ids(rows: &[Value]) -> Result<BTreeSet<&str>> {
    let mut ids = BTreeSet::new();
    for row in rows {
        let id = row["id"].as_str().ok_or("Missing ID")?;
        require(!id.is_empty() && ids.insert(id))?;
    }
    Ok(ids)
}
pub fn preview(source: &Path, owner: &Owner, files: &[PathBuf]) -> Result<Preview> {
    let all = documents(source)?;
    let (revision, w) = &all["workspace"];
    let mut counts = BTreeMap::new();
    for (name, val) in w.as_object().unwrap() {
        if let Some(rows) = val.as_array() {
            counts.insert(name.clone(), rows.len());
        }
    }
    let subjects = ids(w["subjects"].as_array().ok_or("Missing subjects")?)?;
    let tasks = w["tasks"].as_array().ok_or("Missing tasks")?;
    let sessions = w["sessions"].as_array().ok_or("Missing sessions")?;
    let task_ids = ids(tasks)?;
    ids(sessions)?;
    let mut links = 0;
    for row in tasks.iter().chain(sessions) {
        for (field, allowed) in [("subjectId", &subjects), ("linkedTaskId", &task_ids)] {
            if let Some(v) = row.get(field).filter(|v| !v.is_null() && **v != "") {
                require(allowed.contains(v.as_str().ok_or("Malformed link")?))?;
                links += 1;
            }
        }
    }
    let files = files
        .iter()
        .map(|p| file_hash(p))
        .collect::<Result<Vec<_>>>()?;
    Ok(Preview {
        owner: owner.key()?,
        revision: *revision,
        counts,
        links,
        fingerprint: hash(&serde_json::to_vec(&all)?),
        files,
    })
}
fn source_key(source: &Path) -> Result<String> {
    Ok(hash(source.canonicalize()?.as_os_str().as_encoded_bytes()))
}
fn check_claim(db: &Connection, source: &str, owner: &Owner) -> Result<()> {
    let prior: Option<String> = db
        .query_row("SELECT owner FROM claims WHERE source=?", [source], |r| {
            r.get(0)
        })
        .optional()?;
    let key = owner.key()?;
    require(prior.is_none_or(|p| p == key))
}

fn content_key(summary: &Preview) -> String {
    format!("content:{}", summary.fingerprint)
}
fn registry(root: &Path) -> Result<Connection> {
    let db = Connection::open(root.join("selection.sqlite"))?;
    db.pragma_update(None, "foreign_keys", true)?;
    db.pragma_update(None, "synchronous", "FULL")?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS claims(source TEXT PRIMARY KEY,owner TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS selection(owner TEXT PRIMARY KEY,folder TEXT NOT NULL,version INTEGER NOT NULL) STRICT;")?;
    Ok(db)
}

#[derive(Debug, PartialEq, Eq)]
pub enum Selection {
    Unselected,
    Active(PathBuf),
    RolledBack,
}

pub fn selected(root: &Path, owner: &Owner) -> Result<Option<PathBuf>> {
    match selection_state(root, owner)? {
        Selection::Active(path) => Ok(Some(path)),
        Selection::Unselected | Selection::RolledBack => Ok(None),
    }
}

pub fn selection_state(root: &Path, owner: &Owner) -> Result<Selection> {
    selection_in(&registry(root)?, root, owner)
}

fn selection_in(db: &Connection, root: &Path, owner: &Owner) -> Result<Selection> {
    let entry = db
        .query_row(
            "SELECT folder,version FROM selection WHERE owner=?",
            [owner.key()?],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()?;
    match entry {
        None => Ok(Selection::Unselected),
        Some((_, 2)) => Ok(Selection::RolledBack),
        Some((name, 1)) => {
            require(
                name.starts_with("stage-")
                    && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
            )?;
            let dir = root.join(name);
            require(fs::symlink_metadata(&dir)?.is_dir())?;
            Repository::binding(&checked(&owner.path(&dir)?, 2)?, owner)?;
            Ok(Selection::Active(dir))
        }
        Some(_) => Err("Unsupported recovery selection version".into()),
    }
}
pub struct Staged {
    dir: tempfile::TempDir,
    source: PathBuf,
    files: Vec<PathBuf>,
    summary: Preview,
    db_hash: String,
    candidate_hash: String,
    manifest_hash: String,
}
fn sync_file(path: &Path) -> Result<()> {
    fs::OpenOptions::new().write(true).open(path)?.sync_all()?;
    Ok(())
}
fn sync_directory(path: &Path) -> Result<()> {
    #[cfg(unix)]
    fs::File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

#[derive(Deserialize, Serialize)]
struct ProtectedFile {
    source: PathBuf,
    sha256: String,
}

fn copy_files(dir: &Path, files: &[PathBuf]) -> Result<Vec<ProtectedFile>> {
    files
        .iter()
        .enumerate()
        .map(|(index, source)| {
            let sha256 = file_hash(source)?;
            let copy = dir.join(format!("attachment-{index}"));
            let mut output = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&copy)?;
            io::copy(&mut fs::File::open(source)?, &mut output)?;
            output.sync_all()?;
            drop(output);
            require(file_hash(&copy)? == sha256)?;
            Ok(ProtectedFile {
                source: source.clone(),
                sha256,
            })
        })
        .collect()
}

#[derive(Deserialize, Serialize)]
struct CheckpointManifest {
    schema: u32,
    owner: String,
    database: String,
    files: Vec<ProtectedFile>,
}

/// Make a private local v2 checkpoint. Hold the application writer and file
/// barrier for the whole operation and provide every associated local file.
pub fn checkpoint_v2(
    root: &Path,
    source: &Path,
    owner: &Owner,
    files: &[PathBuf],
) -> Result<PathBuf> {
    Repository::binding(&checked(source, 2)?, owner)?;
    let dir = tempfile::Builder::new()
        .prefix("checkpoint-")
        .tempdir_in(root)?;
    let database = dir.path().join("store.sqlite");
    let database_hash = copy_db(source, &database, 2)?;
    let inventory = copy_files(dir.path(), files)?;
    let manifest = dir.path().join("manifest.json");
    fs::write(
        &manifest,
        serde_json::to_vec(&CheckpointManifest {
            schema: 2,
            owner: owner.key()?,
            database: database_hash,
            files: inventory,
        })?,
    )?;
    sync_file(&manifest)?;
    verify_checkpoint_v2(&database, owner)?;
    sync_directory(dir.path())?;
    sync_directory(root)?;
    Ok(dir.keep().join("store.sqlite"))
}

/// Verify a private v2 checkpoint and its complete protected-file inventory.
pub fn verify_checkpoint_v2(database: &Path, owner: &Owner) -> Result<()> {
    let dir = database.parent().ok_or("Missing checkpoint directory")?;
    let manifest: CheckpointManifest =
        serde_json::from_slice(&fs::read(dir.join("manifest.json"))?)?;
    require(manifest.schema == 2 && manifest.owner == owner.key()?)?;
    require(closed_db_hash(database)? == manifest.database)?;
    Repository::binding(&checked(database, 2)?, owner)?;
    for (index, file) in manifest.files.iter().enumerate() {
        require(file_hash(&dir.join(format!("attachment-{index}")))? == file.sha256)?;
    }
    Ok(())
}
pub fn stage(
    root: &Path,
    source: &Path,
    owner: &Owner,
    prior: Option<&Owner>,
    confirmed: &Preview,
    files: &[PathBuf],
) -> Result<Staged> {
    require(prior.is_none_or(|p| p == owner))?;
    let db = registry(root)?;
    check_claim(&db, &source_key(source)?, owner)?;
    let summary = preview(source, owner, files)?;
    require(&summary == confirmed)?;
    check_claim(&db, &content_key(&summary), owner)?;
    let dir = tempfile::Builder::new().prefix("stage-").tempdir_in(root)?;
    let backup = dir.path().join("private-v1.sqlite");
    let db_hash = copy_db(source, &backup, 1)?;
    let inventory = copy_files(dir.path(), files)?;
    let copies: Vec<_> = (0..inventory.len())
        .map(|index| dir.path().join(format!("attachment-{index}")))
        .collect();
    require(preview(&backup, owner, &copies)? == summary)?;
    let all = documents(&backup)?;
    let mut workspace = all["workspace"].1.clone();
    // Unknown collections and legacy credentials remain in the private original.
    let fields = workspace.as_object_mut().unwrap();
    fields.retain(|k, _| {
        matches!(
            k.as_str(),
            "subjects"
                | "tasks"
                | "sessions"
                | "goals"
                | "exams"
                | "focusHistory"
                | "focusClock"
                | "archive"
                | "legacyArchive"
                | "removedOccurrences"
                | "pipWriteReceipts"
                | "companionSwitchReceipts"
                | "notes"
                | "folders"
                | "decks"
                | "flashcards"
                | "cardReviews"
                | "quizzes"
                | "rewardLedger"
                | "challenges"
                | "xpPoints"
                | "theme"
                | "accentColor"
                | "density"
                | "dashboardWidgets"
                | "notifications"
        )
    });
    let mut store = Repository::open(dir.path(), owner)?;
    store.commit(&Mutation {
        operation: "migration:v1".into(),
        entity: "workspace".into(),
        expected: 0,
        value: workspace.clone(),
        envelope: None,
        derived: None,
        cursor: None,
    })?;
    drop(store);
    for _ in 0..2 {
        checked(&owner.path(dir.path())?, 2)?;
        let repo = Repository::open(dir.path(), owner)?;
        require(
            repo.read("workspace")?.ok_or("No workspace")?.data == workspace
                && repo.pending()?.is_empty(),
        )?;
    }
    let candidate = owner.path(dir.path())?;
    sync_file(&candidate)?;
    let candidate_hash = closed_db_hash(&candidate)?;
    let manifest = dir.path().join("manifest.json");
    fs::write(
        &manifest,
        serde_json::to_vec(&serde_json::json!({
            "schema": 1,
            "summary": summary,
            "source": db_hash,
            "sourcePath": source.canonicalize()?,
            "candidate": candidate_hash,
            "protectedFiles": inventory,
        }))?,
    )?;
    sync_file(&manifest)?;
    let manifest_hash = file_hash(&manifest)?;
    Ok(Staged {
        dir,
        source: source.into(),
        files: files.to_vec(),
        summary,
        db_hash,
        candidate_hash,
        manifest_hash,
    })
}
impl Staged {
    pub fn activate(self, owner: &Owner) -> Result<PathBuf> {
        let path = self.dir.path();
        let root = path.parent().ok_or("Missing root")?;
        let mut db = registry(root)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let source = source_key(&self.source)?;
        let content = content_key(&self.summary);
        check_claim(&tx, &source, owner)?;
        check_claim(&tx, &content, owner)?;
        require(preview(&self.source, owner, &self.files)? == self.summary)?;
        require(file_hash(&path.join("manifest.json"))? == self.manifest_hash)?;
        require(closed_db_hash(&path.join("private-v1.sqlite"))? == self.db_hash)?;
        require(closed_db_hash(&owner.path(path)?)? == self.candidate_hash)?;
        for (i, digest) in self.summary.files.iter().enumerate() {
            require(&file_hash(&path.join(format!("attachment-{i}")))? == digest)?;
        }
        sync_directory(path)?;
        sync_directory(root)?;
        let folder = path.file_name().unwrap().to_str().ok_or("Invalid folder")?;
        let owner_key = owner.key()?;
        tx.execute(
            "INSERT OR IGNORE INTO claims VALUES(?1,?3),(?2,?3)",
            params![source, content, owner_key],
        )?;
        tx.execute(
            "INSERT INTO selection VALUES(?,?,1)",
            params![owner_key, folder],
        )?;
        // A crash after keep may leave an unselected directory, never a dangling pointer.
        let retained = self.dir.keep();
        tx.commit()?;
        Ok(retained)
    }
}
/// Release the migration selection after saving the later v2 store and its
/// migration-time protected files. Use `rollback_with_files` if the active
/// workspace can gain additional external files after activation.
pub fn rollback(root: &Path, owner: &Owner, expected: &Path) -> Result<PathBuf> {
    rollback_with_files(root, owner, expected, &[])
}

/// Release the migration selection after saving the later v2 store and its
/// protected files. Hold the application writer and file barrier and provide
/// any external files attached or revised since migration.
pub fn rollback_with_files(
    root: &Path,
    owner: &Owner,
    expected: &Path,
    current_files: &[PathBuf],
) -> Result<PathBuf> {
    let mut db = registry(root)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    require(selection_in(&tx, root, owner)? == Selection::Active(expected.to_path_buf()))?;
    let manifest: Value = serde_json::from_slice(&fs::read(expected.join("manifest.json"))?)?;
    require(manifest["schema"] == 1 && manifest["summary"]["owner"] == owner.key()?)?;
    let old = expected.join("private-v1.sqlite");
    checked(&old, 1)?;
    require(manifest["source"] == closed_db_hash(&old)?)?;
    if let Some(path) = manifest.get("sourcePath") {
        let source: PathBuf = serde_json::from_value(path.clone())?;
        documents(&source)?;
    }
    let hashes = manifest["summary"]["files"]
        .as_array()
        .ok_or("Missing protected files")?;
    let mut files = Vec::with_capacity(hashes.len());
    for (i, digest) in hashes.iter().enumerate() {
        let file = expected.join(format!("attachment-{i}"));
        require(digest == &file_hash(&file)?)?;
        files.push(file);
    }
    files.extend_from_slice(current_files);
    let export = checkpoint_v2(root, &owner.path(expected)?, owner, &files)?;
    // Keep a tombstone so retrying a v1 upgrade cannot divert newer edits to a
    // fresh candidate. The retained generations are available for reconciliation.
    require(
        tx.execute(
            "UPDATE selection SET version=2 WHERE owner=? AND version=1",
            [owner.key()?],
        )? == 1,
    )?;
    tx.commit()?;
    Ok(export)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn migration_boundaries_and_rollback() -> Result<()> {
        let d = tempfile::tempdir()?;
        let root = d.path();
        let src = root.join("original.sqlite");
        let pdf = root.join("one.pdf");
        fs::write(&pdf, b"%PDF-1.4\n%%EOF")?;
        let files = [pdf.clone()];
        let a = Owner {
            project: "test".into(),
            uid: "A".into(),
            workspace: "W".into(),
        };
        let b = Owner {
            uid: "B".into(),
            ..a.clone()
        };
        let w = json!({"subjects":[{"id":"s","name":"ගණිතය"}],"tasks":[{"id":"t","subjectId":"s"}],
 "sessions":[{"id":"p","startHour":23,"durationHours":2,"zone":"Asia/Colombo","linkedTaskId":"t","subjectId":"s","recurring":true,"exceptions":["2026-02-01"]}],
 "legacyArchive":{"series":[{"id":"template","dayOfWeek":2}]},"removedOccurrences":["2026-03-01"],
 "focusClock":{"timer":{"running":true}},"notes":[{"id":"n","pdf":"one.pdf"}],
 "nativeCalendarSync":{"activeAccountSub":"old"},"preferences":{"googleAccount":{"id":"old"}},"unknown":{"future":1}});
        let mut old = Storage::open(&src)?;
        old.save(Document::Workspace, 0, &w)?;
        old.save(Document::AssistantHistory, 0, &json!({"draft":"private"}))?;
        drop(old);
        let original = file_hash(&src)?;
        let plan = preview(&src, &a, &files)?;
        assert_eq!(plan.links, 3);
        let make = || stage(root, &src, &a, Some(&a), &plan, &files);
        assert!(stage(root, &src, &a, Some(&b), &plan, &files).is_err());
        assert!(make()?.activate(&b).is_err());
        drop(make()?);
        assert_eq!(selection_state(root, &a)?, Selection::Unselected);
        let bad = make()?;
        fs::write(a.path(bad.dir.path())?, b"corrupted")?;
        assert!(bad.activate(&a).is_err());
        let sidecar = make()?;
        let mut journal = a.path(sidecar.dir.path())?.into_os_string();
        journal.push("-wal");
        fs::write(journal, b"unverified WAL")?;
        assert!(sidecar.activate(&a).is_err());
        let stale = make()?;
        fs::write(&pdf, b"changed")?;
        assert!(stale.activate(&a).is_err());
        assert!(selected(root, &a)?.is_none());
        fs::write(&pdf, b"%PDF-1.4\n%%EOF")?;
        let selection_db = registry(root)?;
        selection_db.execute_batch(
            "CREATE TABLE fault_parent(id INTEGER PRIMARY KEY);
             CREATE TABLE fault_child(id INTEGER REFERENCES fault_parent(id) DEFERRABLE INITIALLY DEFERRED);
             CREATE TRIGGER fail_activation AFTER INSERT ON selection
             BEGIN INSERT INTO fault_child VALUES(1); END;",
        )?;
        assert!(make()?.activate(&a).is_err());
        assert_eq!(selection_state(root, &a)?, Selection::Unselected);
        assert_eq!(file_hash(&src)?, original);
        selection_db.execute_batch("DROP TRIGGER fail_activation;")?;
        let live = make()?.activate(&a)?;
        assert!(make()?.activate(&a).is_err());
        assert!(stage(root, &src, &b, None, &preview(&src, &b, &files)?, &files).is_err());
        let duplicate = root.join("duplicate.sqlite");
        fs::copy(&src, &duplicate)?;
        assert!(stage(
            root,
            &duplicate,
            &b,
            None,
            &preview(&duplicate, &b, &files)?,
            &files
        )
        .is_err());
        assert_eq!(selected(root, &a)?, Some(live.clone()));
        let mut store = Repository::open(&live, &a)?;
        let imported = store.read("workspace")?.unwrap().data;
        for key in [
            "subjects",
            "tasks",
            "sessions",
            "legacyArchive",
            "removedOccurrences",
            "focusClock",
            "notes",
        ] {
            assert_eq!(imported[key], w[key]);
        }
        assert!(imported.get("nativeCalendarSync").is_none());
        assert_eq!(
            documents(&live.join("private-v1.sqlite"))?["workspace"].1,
            w
        );
        store.commit(&Mutation {
            operation: "edit".into(),
            entity: "later".into(),
            expected: 0,
            value: json!({"v":2}),
            cursor: None,
            envelope: None,
            derived: None,
        })?;
        drop(store);
        let newer_pdf = root.join("two.pdf");
        fs::write(&newer_pdf, b"%PDF-1.4\n%%EOF new")?;
        let checkpoint_count = || -> Result<usize> {
            Ok(fs::read_dir(root)?
                .filter_map(std::result::Result::ok)
                .filter(|file| {
                    file.file_name()
                        .to_string_lossy()
                        .starts_with("checkpoint-")
                })
                .count())
        };
        selection_db.execute_batch(
            "CREATE TRIGGER fail_rollback AFTER UPDATE ON selection
             BEGIN INSERT INTO fault_child VALUES(1); END;",
        )?;
        assert!(rollback_with_files(root, &a, &live, std::slice::from_ref(&newer_pdf)).is_err());
        assert_eq!(selection_state(root, &a)?, Selection::Active(live.clone()));
        assert_eq!(checkpoint_count()?, 1);
        selection_db.execute_batch("DROP TRIGGER fail_rollback;")?;
        let saved = rollback_with_files(root, &a, &live, &[newer_pdf])?;
        assert_eq!(checkpoint_count()?, 2);
        verify_checkpoint_v2(&saved, &a)?;
        let second_copy = saved.parent().unwrap().join("attachment-1");
        assert_eq!(fs::read(&second_copy)?, b"%PDF-1.4\n%%EOF new");
        fs::write(&second_copy, b"damaged")?;
        assert!(verify_checkpoint_v2(&saved, &a).is_err());
        assert_eq!(
            Repository::at(&saved, &a)?.read("later")?.unwrap().data["v"],
            2
        );
        assert!(selected(root, &a)?.is_none());
        assert_eq!(selection_state(root, &a)?, Selection::RolledBack);
        assert!(make()?.activate(&a).is_err());
        assert_eq!(file_hash(&src)?, original);
        fs::remove_file(pdf)?;
        assert!(make().is_err());
        Connection::open(&src)?.pragma_update(None, "user_version", 99)?;
        assert!(preview(&src, &a, &[]).is_err());
        fs::write(&src, b"corrupt")?;
        assert!(preview(&src, &a, &[]).is_err());
        Ok(())
    }

    #[test]
    fn checkpoint_includes_wal_transactions_and_checks_binding() -> Result<()> {
        let root = tempfile::tempdir()?;
        let owner = Owner {
            project: "test".into(),
            uid: "A".into(),
            workspace: "W".into(),
        };
        let other = Owner {
            uid: "B".into(),
            ..owner.clone()
        };
        drop(Repository::open(root.path(), &owner)?);
        let source = owner.path(root.path())?;
        let db = Connection::open(&source)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "wal_autocheckpoint", 0)?;
        Repository::open(root.path(), &owner)?.commit(&Mutation {
            operation: "edit-in-wal".into(),
            entity: "later".into(),
            expected: 0,
            value: json!({"v":2}),
            envelope: None,
            derived: None,
            cursor: None,
        })?;
        assert!(checkpoint_v2(root.path(), &source, &other, &[]).is_err());
        let checkpoint = checkpoint_v2(root.path(), &source, &owner, &[])?;
        verify_checkpoint_v2(&checkpoint, &owner)?;
        assert!(verify_checkpoint_v2(&checkpoint, &other).is_err());
        assert_eq!(
            Repository::at(&checkpoint, &owner)?
                .read("later")?
                .unwrap()
                .data["v"],
            2
        );
        drop(db);
        Ok(())
    }
}
