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
    let mut digest = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut digest)?;
    Ok(format!("{:x}", digest.finalize()))
}
fn checked(path: &Path, version: i64) -> Result<Connection> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    require(db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == version)?;
    require(db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? == "ok")?;
    require(!db.prepare("PRAGMA foreign_key_check")?.exists([])?)?;
    Ok(db)
}
fn copy_db(source: &Path, dest: &Path, version: i64) -> Result<String> {
    require(!dest.exists())?;
    checked(source, version)?.backup("main", dest, None)?;
    checked(dest, version)?;
    file_hash(dest)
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
fn check_claim(db: &Connection, source: &Path, owner: &Owner) -> Result<()> {
    let prior: Option<String> = db
        .query_row(
            "SELECT owner FROM claims WHERE source=?",
            [source_key(source)?],
            |r| r.get(0),
        )
        .optional()?;
    let key = owner.key()?;
    require(prior.is_none_or(|p| p == key))
}
fn registry(root: &Path) -> Result<Connection> {
    let db = Connection::open(root.join("selection.sqlite"))?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS claims(source TEXT PRIMARY KEY,owner TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS selection(owner TEXT PRIMARY KEY,folder TEXT NOT NULL,version INTEGER NOT NULL) STRICT;")?;
    Ok(db)
}
pub fn selected(root: &Path, owner: &Owner) -> Result<Option<PathBuf>> {
    let name: Option<String> = registry(root)?
        .query_row(
            "SELECT folder FROM selection WHERE owner=?",
            [owner.key()?],
            |r| r.get(0),
        )
        .optional()?;
    name.map(|n| {
        require(
            n.starts_with("stage-") && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
        )?;
        let dir = root.join(n);
        checked(&owner.path(&dir)?, 2)?;
        Ok(dir)
    })
    .transpose()
}
pub struct Staged {
    dir: tempfile::TempDir,
    source: PathBuf,
    files: Vec<PathBuf>,
    summary: Preview,
    db_hash: String,
    candidate_hash: String,
}
fn sync_file(path: &Path) -> Result<()> {
    fs::OpenOptions::new().write(true).open(path)?.sync_all()?;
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
    check_claim(&registry(root)?, source, owner)?;
    let summary = preview(source, owner, files)?;
    require(&summary == confirmed)?;
    let dir = tempfile::Builder::new().prefix("stage-").tempdir_in(root)?;
    let backup = dir.path().join("private-v1.sqlite");
    let db_hash = copy_db(source, &backup, 1)?;
    let mut copies = vec![];
    for (i, file) in files.iter().enumerate() {
        let to = dir.path().join(format!("attachment-{i}"));
        fs::copy(file, &to)?;
        sync_file(&to)?;
        copies.push(to);
    }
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
                | "removedOccurrences"
                | "pipWriteReceipts"
                | "notes"
                | "folders"
                | "decks"
                | "flashcards"
                | "cardReviews"
                | "quizzes"
                | "rewardLedger"
                | "challenges"
                | "xpPoints"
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
    let candidate_hash = file_hash(&owner.path(dir.path())?)?;
    let manifest = dir.path().join("manifest.json");
    fs::write(
        &manifest,
        serde_json::to_vec(
            &serde_json::json!({"schema":1,"summary":summary,"source":db_hash,"candidate":candidate_hash}),
        )?,
    )?;
    sync_file(&manifest)?;
    Ok(Staged {
        dir,
        source: source.into(),
        files: files.to_vec(),
        summary,
        db_hash,
        candidate_hash,
    })
}
impl Staged {
    pub fn activate(self, owner: &Owner) -> Result<PathBuf> {
        let path = self.dir.path();
        let root = path.parent().ok_or("Missing root")?;
        let mut db = registry(root)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        check_claim(&tx, &self.source, owner)?;
        tx.execute(
            "INSERT OR IGNORE INTO claims VALUES(?,?)",
            params![source_key(&self.source)?, owner.key()?],
        )?;
        require(preview(&self.source, owner, &self.files)? == self.summary)?;
        require(file_hash(&path.join("private-v1.sqlite"))? == self.db_hash)?;
        require(file_hash(&owner.path(path)?)? == self.candidate_hash)?;
        for (i, digest) in self.summary.files.iter().enumerate() {
            require(&file_hash(&path.join(format!("attachment-{i}")))? == digest)?;
        }
        let folder = path.file_name().unwrap().to_str().ok_or("Invalid folder")?;
        tx.execute(
            "INSERT INTO selection VALUES(?,?,1)",
            params![owner.key()?, folder],
        )?;
        // A crash after keep may leave an unselected directory, never a dangling pointer.
        let retained = self.dir.keep();
        tx.commit()?;
        Ok(retained)
    }
}
// Roll back to the untouched original only after exporting the complete later
// v2 database. Keep both generations and copied files for reviewed reconciliation.
pub fn rollback(root: &Path, owner: &Owner, expected: &Path) -> Result<PathBuf> {
    let mut db = registry(root)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    require(selected(root, owner)?.as_deref() == Some(expected))?;
    let manifest: Value = serde_json::from_slice(&fs::read(expected.join("manifest.json"))?)?;
    let old = expected.join("private-v1.sqlite");
    checked(&old, 1)?;
    require(manifest["source"] == file_hash(&old)?)?;
    let export = expected.join("later-edits.sqlite");
    copy_db(&owner.path(expected)?, &export, 2)?;
    tx.execute("DELETE FROM selection WHERE owner=?", [owner.key()?])?;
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
 "removedOccurrences":["2026-03-01"],"focusClock":{"timer":{"running":true}},"notes":[{"id":"n","pdf":"one.pdf"}],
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
        assert!(selected(root, &a)?.is_none());
        let bad = make()?;
        fs::write(a.path(bad.dir.path())?, b"corrupted")?;
        assert!(bad.activate(&a).is_err());
        let stale = make()?;
        fs::write(&pdf, b"changed")?;
        assert!(stale.activate(&a).is_err());
        assert!(selected(root, &a)?.is_none());
        fs::write(&pdf, b"%PDF-1.4\n%%EOF")?;
        let live = make()?.activate(&a)?;
        assert!(make()?.activate(&a).is_err());
        assert!(stage(root, &src, &b, None, &preview(&src, &b, &files)?, &files).is_err());
        assert_eq!(selected(root, &a)?, Some(live.clone()));
        let mut store = Repository::open(&live, &a)?;
        let imported = store.read("workspace")?.unwrap().data;
        for key in [
            "subjects",
            "tasks",
            "sessions",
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
        let saved = rollback(root, &a, &live)?;
        assert_eq!(
            Repository::at(&saved, &a)?.read("later")?.unwrap().data["v"],
            2
        );
        assert!(selected(root, &a)?.is_none());
        assert_eq!(file_hash(&src)?, original);
        fs::remove_file(pdf)?;
        assert!(make().is_err());
        Connection::open(&src)?.pragma_update(None, "user_version", 99)?;
        assert!(preview(&src, &a, &[]).is_err());
        fs::write(&src, b"corrupt")?;
        assert!(preview(&src, &a, &[]).is_err());
        Ok(())
    }
}
