//! Opt-in upgrade experiment for self-created disposable synthetic v1 clones.
//! No API accepts a source DB path, accesses real application data, or mounts
//! a production writer. A separate verified backup is never an active writer.
use super::{encode_workspace, read_binding, sha, Binding, CandidateError, APP_ID, MAX_SAFE, SCHEMA, VERSION};
use crate::{Storage, StorageError};
use rusqlite::{params, Connection, OpenFlags, Transaction, TransactionBehavior};
use serde::{de::{self, MapAccess, Visitor}, Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use std::{fmt, fs::{self, OpenOptions, Permissions}, io::Write, path::{Path, PathBuf}, time::Duration};
use tempfile::{Builder, TempDir};

const SCHEMA_V1: &str = "CREATE TABLE documents (
    name TEXT PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision > 0),
    data TEXT NOT NULL CHECK (json_valid(data))
) STRICT";

// Baselines before LAN support have only documents. Later v1 files must
// have the complete known set. Never treat an arbitrary lan_* object as safe.
const LAN_SCHEMA: [(&str, &str); 3] = [
    ("lan_changes", "CREATE TABLE lan_changes (
        key TEXT PRIMARY KEY, revision INTEGER NOT NULL, deleted INTEGER NOT NULL,
        origin TEXT ) STRICT"),
    ("lan_identity", "CREATE TABLE lan_identity (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), workspace TEXT NOT NULL,
        revision INTEGER NOT NULL, epoch INTEGER NOT NULL ) STRICT"),
    ("lan_peers", "CREATE TABLE lan_peers (
        peer TEXT PRIMARY KEY, serial INTEGER NOT NULL, state TEXT NOT NULL CHECK(json_valid(state))
        ) STRICT"),
];

#[derive(PartialEq, Eq)]
struct V1Snapshot {
    documents: Vec<RawDocument>,
    lan_sha256: Option<[u8; 32]>,
}

#[derive(Debug)]
pub enum UpgradeError {
    Io(std::io::Error),
    Sql(rusqlite::Error),
    Legacy(StorageError),
    Candidate(CandidateError),
    InvalidV1Schema,
    CorruptDatabase,
    UnknownDocument,
    InvalidDocumentShape,
    UnresolvedA04,
    WorkspaceNotExact,
    BackupMismatch,
    StaleBaseline,
    VerificationFailed,
    UnsafeScratchPath,
}

impl From<std::io::Error> for UpgradeError {
    fn from(value: std::io::Error) -> Self { Self::Io(value) }
}
impl From<rusqlite::Error> for UpgradeError {
    fn from(value: rusqlite::Error) -> Self { Self::Sql(value) }
}
impl From<StorageError> for UpgradeError {
    fn from(value: StorageError) -> Self { Self::Legacy(value) }
}
impl From<CandidateError> for UpgradeError {
    fn from(value: CandidateError) -> Self { Self::Candidate(value) }
}
type Result<T> = std::result::Result<T, UpgradeError>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyntheticSeedDocument {
    pub name: String,
    pub revision: u64,
    pub raw_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManifestEntry {
    pub name: String,
    pub revision: u64,
    pub byte_len: usize,
    pub sha256: [u8; 32],
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RawDocument {
    name: String,
    revision: u64,
    bytes: Vec<u8>,
}
impl RawDocument {
    fn entry(&self) -> ManifestEntry {
        ManifestEntry {
            name: self.name.clone(),
            revision: self.revision,
            byte_len: self.bytes.len(),
            sha256: sha(&self.bytes),
        }
    }
}

pub struct SyntheticV1Clone {
    directory: TempDir,
    clone: PathBuf,
}

#[derive(Debug)]
pub struct PreparedV1Backup {
    directory: TempDir,
    target: PathBuf,
    manifest: Vec<ManifestEntry>,
    lan_sha256: Option<[u8; 32]>,
    original_backup_permissions: Permissions,
    original_manifest_permissions: Permissions,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ManifestOnDisk {
    format_version: u8,
    documents: Vec<ManifestEntry>,
    lan_sha256: Option<[u8; 32]>,
}

impl Drop for PreparedV1Backup {
    fn drop(&mut self) {
        for (path, permissions) in [
            (self.backup_path(), &self.original_backup_permissions),
            (self.manifest_path(), &self.original_manifest_permissions),
        ] {
            if fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.file_type().is_file()) {
                // Let TempDir remove its own frozen files on Windows.
                let _ = fs::set_permissions(path, permissions.clone());
            }
        }
    }
}

impl PreparedV1Backup {
    /// Kept in its own TempDir until dropped; for fixture validation only.
    pub fn backup_path(&self) -> PathBuf { self.directory.path().join("verified-v1-backup.sqlite") }
    pub fn manifest_path(&self) -> PathBuf { self.directory.path().join("verified-v1-manifest.json") }
    pub fn manifest(&self) -> &[ManifestEntry] { &self.manifest }

    fn verify_manifest_file(&self) -> Result<()> {
        let path = self.manifest_path();
        let metadata = fs::symlink_metadata(&path)?;
        if !metadata.file_type().is_file() || !metadata.permissions().readonly() || metadata.len() > 16 * 1024 {
            return Err(UpgradeError::BackupMismatch);
        }
        let manifest: ManifestOnDisk =
            serde_json::from_slice(&fs::read(path)?).map_err(|_| UpgradeError::BackupMismatch)?;
        if manifest.format_version != 1 || manifest.documents != self.manifest
            || manifest.lan_sha256 != self.lan_sha256
        {
            return Err(UpgradeError::BackupMismatch);
        }
        Ok(())
    }
}

#[derive(Debug)]
pub struct UpgradeReceipt {
    pub binding: Binding,
    pub workspace_revision: u64,
    pub manifest: Vec<ManifestEntry>,
}

impl SyntheticV1Clone {
    /// Builds an official v1-shaped seed solely from synthetic inline inputs,
    /// clones it with SQLite, and destroys the seed. Only the clone can become
    /// an active fixture. Tests may seed invalid documents to check rejection.
    pub fn create(documents: &[SyntheticSeedDocument]) -> Result<Self> {
        let directory = Builder::new().prefix("studyflow-disposable-v1-upgrade-").tempdir()?;
        let seed_dir = Builder::new().prefix("seed-").tempdir_in(directory.path())?;
        let seed = seed_dir.path().join("synthetic-seed.sqlite");
        drop(Storage::open(&seed)?);
        let mut db = connect(&seed, false)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        for doc in documents {
            tx.execute(
                "INSERT INTO documents(name,revision,data) VALUES (?1,?2,?3)",
                params![&doc.name, doc.revision, &doc.raw_json],
            )?;
        }
        tx.commit()?;
        let clone = directory.path().join("active-test-clone.sqlite");
        copy_database(&db, &clone)?;
        drop(db);
        seed_dir.close()?;
        Ok(Self { directory, clone })
    }

    /// Exposes only the generated clone for native fixture connections.
    pub fn clone_path(&self) -> &Path { &self.clone }

    pub fn prepare_backup(&self) -> Result<PreparedV1Backup> {
        let directory = Builder::new().prefix("retained-verified-backup-").tempdir_in(self.directory.path())?;
        let path = directory.path().join("verified-v1-backup.sqlite");
        let db = connect(&self.clone, true)?;
        copy_database(&db, &path)?;
        let backup = snapshot_backup(&path)?;
        // Verify the copied snapshot and source match once here, then repeat
        // under the migration's reserved writer transaction before applying it.
        let mut source = connect(&self.clone, true)?;
        let read = source.transaction_with_behavior(TransactionBehavior::Deferred)?;
        let original = inspect_v1(&read)?;
        if original != backup { return Err(UpgradeError::StaleBaseline); }
        read.commit()?;
        let manifest = manifest(&backup.documents);
        let manifest_path = directory.path().join("verified-v1-manifest.json");
        let manifest_bytes = serde_json::to_vec(&ManifestOnDisk { format_version: 1, documents: manifest.clone(), lan_sha256: backup.lan_sha256 })
            .map_err(|_| UpgradeError::BackupMismatch)?;
        let mut sidecar = OpenOptions::new().write(true).create_new(true).open(&manifest_path)?;
        sidecar.write_all(&manifest_bytes)?;
        sidecar.sync_all()?;
        drop(sidecar);
        // VACUUM INTO alone is not the fixture's durability claim.
        OpenOptions::new().write(true).open(&path)?.sync_all()?;
        let frozen_backup = PreparedV1Backup {
            target: self.clone.clone(), manifest, lan_sha256: backup.lan_sha256,
            original_backup_permissions: fs::metadata(&path)?.permissions(),
            original_manifest_permissions: fs::metadata(&manifest_path)?.permissions(),
            directory,
        };
        freeze_file(&path)?;
        freeze_file(&manifest_path)?;
        #[cfg(unix)]
        fs::File::open(frozen_backup.directory.path())?.sync_all()?;
        frozen_backup.verify_manifest_file()?;
        Ok(frozen_backup)
    }

    /// Executes the only in-place upgrade path, and only on this owned clone.
    /// The public app's v1 open and startup flow cannot call this API.
    pub fn upgrade(&self, prepared: &PreparedV1Backup) -> Result<UpgradeReceipt> {
        if prepared.target != self.clone { return Err(UpgradeError::BackupMismatch); }
        prepared.verify_manifest_file()?;
        if !fs::symlink_metadata(prepared.backup_path())?.permissions().readonly() {
            return Err(UpgradeError::BackupMismatch);
        }
        // Keep the validated backup under a rollback-mode read lease until the
        // source transaction commits. A concurrently changed or unreadable copy
        // cannot authorize an upgrade of the active clone.
        let mut backup_db = connect(&prepared.backup_path(), true)?;
        let backup_guard = backup_db.transaction_with_behavior(TransactionBehavior::Deferred)?;
        require_backup_journal(&backup_guard)?;
        let backup = inspect_v1(&backup_guard)?;
        if manifest(&backup.documents) != prepared.manifest || backup.lan_sha256 != prepared.lan_sha256 {
            return Err(UpgradeError::BackupMismatch);
        }

        let mut connection = connect(&self.clone, false)?;
        connection.pragma_update(None, "synchronous", "FULL")?;
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = inspect_v1(&tx)?;
        // Complete byte-by-byte plus digest/revision checks while same-file
        // already-open v1 writers cannot acquire the write transaction.
        if current != backup || manifest(&current.documents) != prepared.manifest {
            return Err(UpgradeError::StaleBaseline);
        }

        tx.execute_batch("ALTER TABLE documents RENAME TO candidate_v1_ancillary;")?;
        tx.execute_batch(SCHEMA)?;
        if tx.execute(
            "INSERT INTO candidate_workspace(slot,revision,data)
             SELECT 1,revision,data FROM candidate_v1_ancillary WHERE name='workspace'", [],
        )? != 1
            || tx.execute("DELETE FROM candidate_v1_ancillary WHERE name='workspace'", [])? != 1
        {
            return Err(UpgradeError::VerificationFailed);
        }
        tx.execute("INSERT INTO candidate_lineage VALUES (1,lower(hex(randomblob(16))),1)", [])?;
        tx.pragma_update(None, "application_id", APP_ID)?;
        tx.pragma_update(None, "user_version", VERSION)?;

        let upgraded = raw_documents(
            &tx,
            "SELECT name,revision,CAST(data AS BLOB) FROM candidate_v1_ancillary
             UNION ALL SELECT 'workspace',revision,CAST(data AS BLOB) FROM candidate_workspace ORDER BY 1",
        )?;
        let legacy_name: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='documents' COLLATE NOCASE)", [], |row| row.get(0),
        )?;
        let pending: u32 = tx.query_row("SELECT count(*) FROM candidate_note_receipts", [], |row| row.get(0))?;
        if legacy_name || pending != 0 || upgraded != current.documents
            || manifest(&upgraded) != prepared.manifest
            || (current.lan_sha256.is_some() && Some(lan_digest(&tx)?) != current.lan_sha256)
        {
            return Err(UpgradeError::VerificationFailed);
        }

        let binding = read_binding(&tx)?;
        let workspace_revision = upgraded.iter().find(|doc| doc.name == "workspace")
            .ok_or(UpgradeError::VerificationFailed)?.revision;
        tx.commit()?;
        drop(backup_guard);
        Ok(UpgradeReceipt { binding, workspace_revision, manifest: prepared.manifest.clone() })
    }
}

fn freeze_file(path: &Path) -> Result<()> {
    let mut permissions = fs::metadata(path)?.permissions();
    permissions.set_readonly(true);
    fs::set_permissions(path, permissions)?;
    Ok(())
}

fn connect(path: &Path, readonly: bool) -> Result<Connection> {
    if !fs::symlink_metadata(path)?.file_type().is_file() {
        return Err(UpgradeError::UnsafeScratchPath);
    }
    let flags = if readonly { OpenFlags::SQLITE_OPEN_READ_ONLY } else { OpenFlags::SQLITE_OPEN_READ_WRITE };
    let db = Connection::open_with_flags(path, flags)?;
    // The whole fixture uses tiny documents. A competing real connection
    // must cause a bounded failure rather than blind retries in a suspending job.
    db.busy_timeout(Duration::from_millis(500))?;
    Ok(db)
}

fn copy_database(db: &Connection, target: &Path) -> Result<()> {
    if target.exists() { return Err(UpgradeError::BackupMismatch); }
    let target = target.to_str().ok_or(UpgradeError::BackupMismatch)?;
    // VACUUM INTO yields a standalone, consistent SQLite copy. A later source
    // mutation cannot retroactively update the validated backup/manifest.
    db.execute("VACUUM main INTO ?1", [target])?;
    Ok(())
}

fn snapshot_backup(path: &Path) -> Result<V1Snapshot> {
    let mut connection = connect(path, true)?;
    let tx = connection.transaction_with_behavior(TransactionBehavior::Deferred)?;
    require_backup_journal(&tx)?;
    let snapshot = inspect_v1(&tx)?;
    tx.commit()?;
    Ok(snapshot)
}

fn require_backup_journal(tx: &Transaction<'_>) -> Result<()> {
    let mode: String = tx.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
    if mode != "delete" { return Err(UpgradeError::BackupMismatch); }
    Ok(())
}

fn manifest(docs: &[RawDocument]) -> Vec<ManifestEntry> {
    docs.iter().map(RawDocument::entry).collect()
}

fn raw_documents(tx: &Transaction<'_>, query: &str) -> Result<Vec<RawDocument>> {
    let mut statement = tx.prepare(query)?;
    let rows = statement.query_map([], |row| Ok(RawDocument {
        name: row.get(0)?,
        revision: row.get(1)?,
        bytes: row.get(2)?,
    }))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

// Stable key order and arrays retain row boundaries, nulls and raw peer JSON.
fn lan_digest(tx: &Transaction<'_>) -> Result<[u8; 32]> {
    let rows: String = tx.query_row(
        "SELECT json_array(
            (SELECT json_group_array(json_array(singleton,workspace,revision,epoch) ORDER BY singleton) FROM lan_identity),
            (SELECT json_group_array(json_array(key,revision,deleted,origin) ORDER BY key) FROM lan_changes),
            (SELECT json_group_array(json_array(peer,serial,state) ORDER BY peer) FROM lan_peers)
        )", [], |row| row.get(0),
    )?;
    Ok(sha(rows.as_bytes()))
}

fn inspect_v1(tx: &Transaction<'_>) -> Result<V1Snapshot> {
    let user: u32 = tx.pragma_query_value(None, "user_version", |r| r.get(0))?;
    let application: u32 = tx.pragma_query_value(None, "application_id", |r| r.get(0))?;
    let encoding: String = tx.pragma_query_value(None, "encoding", |r| r.get(0))?;
    let mut schema = tx.prepare("SELECT name,type,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name")?;
    let records = schema.query_map([], |row| Ok((
        row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?,
    )))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let has_lan = records.len() == 1 + LAN_SCHEMA.len();
    let expected = std::iter::once(("documents", SCHEMA_V1)).chain(LAN_SCHEMA);
    if user != 1 || application != 0 || encoding != "UTF-8" || (records.len() != 1 && !has_lan)
        || records.iter().zip(expected).any(|((name, kind, sql), (table, ddl))| {
            name != table || kind != "table"
                || sql.trim_end_matches(';').split_whitespace().ne(ddl.split_whitespace())
        })
    {
        return Err(UpgradeError::InvalidV1Schema);
    }
    let integrity: String = tx.pragma_query_value(None, "integrity_check", |r| r.get(0))?;
    if integrity != "ok" { return Err(UpgradeError::CorruptDatabase); }
    let docs = raw_documents(tx, "SELECT name,revision,CAST(data AS BLOB) FROM documents ORDER BY name")?;
    validate_documents(&docs)?;
    Ok(V1Snapshot {
        documents: docs,
        lan_sha256: has_lan.then(|| lan_digest(tx)).transpose()?,
    })
}

fn validate_documents(docs: &[RawDocument]) -> Result<()> {
    let mut workspace = false;
    for doc in docs {
        if !matches!(doc.name.as_str(), "workspace" | "assistant_history" | "assistant_usage") {
            return Err(UpgradeError::UnknownDocument);
        }
        if doc.revision == 0 || doc.revision > MAX_SAFE {
            return Err(UpgradeError::InvalidDocumentShape);
        }
        let StrictObject(data) =
            serde_json::from_slice::<StrictObject>(&doc.bytes).map_err(|_| UpgradeError::InvalidDocumentShape)?;
        match doc.name.as_str() {
            "workspace" => {
                if workspace { return Err(UpgradeError::InvalidDocumentShape); }
                workspace = true;
                let encoded = encode_workspace(&Value::Object(data))
                    .map_err(|_| UpgradeError::WorkspaceNotExact)?;
                if encoded.as_bytes() != doc.bytes.as_slice() {
                    return Err(UpgradeError::WorkspaceNotExact);
                }
            }
            "assistant_history" => {
                if let Some(journals) = data.get("pdfNoteJournals") {
                    if !journals.as_array().is_some_and(Vec::is_empty) {
                        return Err(UpgradeError::UnresolvedA04);
                    }
                }
                if !data.get("conversations").is_some_and(Value::is_array) {
                    return Err(UpgradeError::InvalidDocumentShape);
                }
            }
            "assistant_usage" => {
                if !data.get("records").is_some_and(Value::is_array) {
                    return Err(UpgradeError::InvalidDocumentShape);
                }
            }
            _ => return Err(UpgradeError::UnknownDocument),
        }
    }
    if !workspace { return Err(UpgradeError::InvalidDocumentShape); }
    Ok(())
}

struct StrictObject(Map<String, Value>);
impl<'de> Deserialize<'de> for StrictObject {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        struct StrictVisitor;
        impl<'de> Visitor<'de> for StrictVisitor {
            type Value = StrictObject;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "a JSON document object with unique top-level keys")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut source: A) -> std::result::Result<Self::Value, A::Error> {
                let mut values = Map::new();
                while let Some((key, value)) = source.next_entry::<String, Value>()? {
                    if values.insert(key, value).is_some() {
                        return Err(de::Error::custom("duplicate top-level v1 field"));
                    }
                }
                Ok(StrictObject(values))
            }
        }
        deserializer.deserialize_map(StrictVisitor)
    }
}
