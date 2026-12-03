//! Unmounted native note writer. Only use with a newly created disposable DB.
//! No production Tauri command or startup migration uses this schema.

pub mod v1_upgrade;
pub mod wire;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs::OpenOptions, path::Path, time::Duration};

const APP_ID: u32 = 0x53464e43; // StudyFlow Note Candidate, not the shipping DB.
const VERSION: u32 = 2;
const MAX_SAFE: u64 = (1_u64 << 53) - 1;
const MAX_BODY_BYTES: usize = 512 * 1024;

const SCHEMA: &str = "
CREATE TABLE candidate_lineage (
  slot INTEGER PRIMARY KEY CHECK(slot = 1),
  workspace_id TEXT NOT NULL CHECK(length(workspace_id) = 32),
  generation INTEGER NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991)
) STRICT;
CREATE TABLE candidate_workspace (
  slot INTEGER PRIMARY KEY CHECK(slot = 1),
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
  data TEXT NOT NULL CHECK(json_valid(data))
) STRICT;
CREATE TABLE candidate_note_receipts (
  generation INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  baseline_revision INTEGER NOT NULL,
  note_digest BLOB NOT NULL CHECK(length(note_digest) = 32),
  baseline_digest BLOB NOT NULL CHECK(length(baseline_digest) = 32),
  snapshot_digest BLOB NOT NULL CHECK(length(snapshot_digest) = 32),
  subject_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  acknowledged INTEGER NOT NULL CHECK(acknowledged IN (0, 1)),
  PRIMARY KEY(generation, operation_id)
) STRICT;
CREATE UNIQUE INDEX candidate_one_pending_note
  ON candidate_note_receipts(generation) WHERE acknowledged = 0;
";

#[derive(Debug)]
pub enum CandidateError {
    Io(std::io::Error),
    Sql(rusqlite::Error),
    Json(serde_json::Error),
    WrongDatabase,
    InvalidWorkspace,
    StaleWorkspace,
    StaleRevision,
    InvalidDestination,
    InvalidDraft,
    OperationMismatch,
    NotCommitted,
    PendingVerification,
    Unverified,
}

impl From<std::io::Error> for CandidateError {
    fn from(error: std::io::Error) -> Self { Self::Io(error) }
}
impl From<rusqlite::Error> for CandidateError {
    fn from(error: rusqlite::Error) -> Self { Self::Sql(error) }
}
impl From<serde_json::Error> for CandidateError {
    fn from(error: serde_json::Error) -> Self { Self::Json(error) }
}
type Result<T> = std::result::Result<T, CandidateError>;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub workspace_id: String,
    pub generation: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Destination {
    pub subject_id: String,
    pub unit_id: String,
    pub chapter_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteDraft {
    pub title: String,
    pub content: String,
    pub destination: Destination,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Submitted {
    pub note_id: String,
    pub revision: u64,
}

#[derive(Debug)]
pub struct VerifiedNote {
    pub note: Value,
    pub revision: u64,
    proof: Proof,
}

#[derive(Debug)]
struct Proof {
    scope: Binding,
    operation: String,
    digest: [u8; 32],
}

#[derive(Debug, PartialEq, Eq)]
pub struct PendingNote {
    pub operation_id: String,
    pub baseline_revision: u64,
}

#[derive(Debug)]
pub struct Workspace {
    pub binding: Binding,
    pub revision: u64,
    pub data: Value,
    /// Reopen can recover its pending receipt without the original draft.
    pub pending_note: Option<PendingNote>,
}

struct DiskWorkspace {
    revision: u64,
    encoded: String,
    data: Value,
}

struct Receipt {
    baseline_revision: u64,
    note_digest: Vec<u8>,
    baseline_digest: Vec<u8>,
    snapshot_digest: Vec<u8>,
    destination: Destination,
}

pub struct NativeNoteCandidate(Connection);

impl NativeNoteCandidate {
    /// Refuse ANY existing path. Never invoke it for the live StudyFlow database.
    pub fn create_new(path: &Path, initial: &Value) -> Result<Self> {
        let encoded = encode_workspace(initial)?;
        // Reserving with create_new avoids opening/migrating an existing file,
        // including a live v1 DB or a symlink. Failure can leave a disposable file.
        drop(OpenOptions::new().write(true).create_new(true).open(path)?);
        let mut connection = candidate_connection(path)?;
        connection.pragma_update(None, "synchronous", "FULL")?;
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(SCHEMA)?;
        tx.execute(
            "INSERT INTO candidate_lineage VALUES (1, lower(hex(randomblob(16))), 1)", [],
        )?;
        tx.execute("INSERT INTO candidate_workspace VALUES (1, 1, ?1)", [&encoded])?;
        tx.pragma_update(None, "application_id", APP_ID)?;
        tx.pragma_update(None, "user_version", VERSION)?;
        tx.commit()?;
        Ok(Self(connection))
    }

    /// Open only the explicit candidate format, never a shipping database.
    pub fn reopen(path: &Path) -> Result<Self> {
        let connection = candidate_connection(path)?;
        let app: u32 = connection.pragma_query_value(None, "application_id", |row| row.get(0))?;
        let version: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if app != APP_ID || version != VERSION {
            return Err(CandidateError::WrongDatabase);
        }
        connection.pragma_update(None, "synchronous", "FULL")?;
        Ok(Self(connection))
    }

    /// Reads lineage, revision and data in a single consistent snapshot.
    pub fn load(&mut self) -> Result<Workspace> {
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Deferred)?;
        let binding = read_binding(&tx)?;
        let stored = read_workspace(&tx)?;
        let pending_note = find_pending(&tx, &binding)?;
        tx.commit()?;
        Ok(Workspace { binding, revision: stored.revision, data: stored.data, pending_note })
    }

    /// The only ordinary writer for the candidate DB.
    pub fn save_workspace(&mut self, scope: &Binding, revision: u64, data: &Value) -> Result<u64> {
        let encoded = encode_workspace(data)?;
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_scope(&tx, scope)?;
        require_revision(&tx, revision)?;
        require_no_pending(&tx, scope)?;
        let next = cas(&tx, revision, &encoded)?;
        tx.commit()?;
        Ok(next)
    }

    /// Replacement and lineage rotation are atomic; queued old invocations can't
    /// target a replacement even if they are passed its current revision.
    pub fn replace_workspace(
        &mut self, scope: &Binding, revision: u64, data: &Value,
    ) -> Result<(Binding, u64)> {
        let encoded = encode_workspace(data)?;
        let next_generation = advance(scope.generation)?;
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_scope(&tx, scope)?;
        require_revision(&tx, revision)?;
        require_no_pending(&tx, scope)?;
        let next = cas(&tx, revision, &encoded)?;
        tx.execute("UPDATE candidate_lineage SET generation=?1 WHERE slot=1", [next_generation])?;
        tx.execute("DELETE FROM candidate_note_receipts", [])?;
        let fresh = read_binding(&tx)?;
        tx.commit()?;
        Ok((fresh, next))
    }

    /// Atomically append one note and the content-free operation receipt.
    /// Receipt means the SQLite transaction completed; the caller must still
    /// independently read/verify before publishing an end-user success.
    pub fn submit_new_note(
        &mut self, scope: &Binding, revision: u64, op: &str, draft: &NoteDraft,
    ) -> Result<Submitted> {
        let next = advance(revision)?;
        let note = note_for(op, draft)?;
        let note_id = note_id(op);
        let digest = sha(&serde_json::to_vec(&note)?);
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_scope(&tx, scope)?;
        let mut current = read_workspace(&tx)?;
        if let Some(receipt) = read_receipt(&tx, scope, op)? {
            if receipt.baseline_revision != revision || receipt.destination != draft.destination
                || receipt.note_digest.as_slice() != digest.as_slice()
            {
                return Err(CandidateError::OperationMismatch);
            }
            // Strict same-operation recovery: never execute a second CAS.
            verify(&current, scope, op, &receipt)?;
            tx.commit()?;
            return Ok(Submitted { note_id, revision: next });
        }
        if current.revision != revision {
            return Err(CandidateError::StaleRevision);
        }
        require_no_pending(&tx, scope)?;
        require_destination(&current.data, &draft.destination)?;
        // Refuse a noncanonical, damaged or lossy baseline before any SQL write.
        // The whole snapshot is rewritten; parsing an unrelated value must not
        // silently alter it or strand us behind an unverifiable receipt.
        if encode_workspace(&current.data)? != current.encoded {
            return Err(CandidateError::Unverified);
        }
        let notes = notes_mut(&mut current.data)?;
        if notes.iter().any(|item| item.get("id").and_then(Value::as_str) == Some(note_id.as_str())) {
            return Err(CandidateError::OperationMismatch);
        }
        notes.insert(0, note);
        let encoded = encode_workspace(&current.data)?;
        cas(&tx, revision, &encoded)?;
        // Only IDs, revisions and native digests are persisted beside the snapshot.
        tx.execute(
            "INSERT INTO candidate_note_receipts VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,0)",
            params![scope.generation, op, revision, digest.as_slice(),
                sha(current.encoded.as_bytes()).as_slice(), sha(encoded.as_bytes()).as_slice(),
                &draft.destination.subject_id, &draft.destination.unit_id, &draft.destination.chapter_id],
        )?;
        tx.commit()?;
        Ok(Submitted { note_id, revision: next })
    }

    /// Verify via a fresh SQLite connection, never the submitted result or draft.
    /// If the snapshot has already diverged, fail closed instead of re-saving.
    pub fn read_verified(path: &Path, scope: &Binding, op: &str) -> Result<VerifiedNote> {
        if !valid_operation(op) {
            return Err(CandidateError::InvalidDraft);
        }
        let mut connection = Self::reopen(path)?;
        let tx = connection.0.transaction_with_behavior(TransactionBehavior::Deferred)?;
        require_scope(&tx, scope)?;
        let receipt = read_receipt(&tx, scope, op)?.ok_or(CandidateError::NotCommitted)?;
        let current = read_workspace(&tx)?;
        let result = verify(&current, scope, op, &receipt)?;
        tx.commit()?;
        Ok(result)
    }

    /// Release a committed receipt's overwrite fence only after the owner has
    /// synchronously merged the verified note into its future autosave snapshot.
    /// Native storage can validate the disk proof, not inspect a renderer merge.
    pub fn acknowledge_verified(&mut self, verified: &VerifiedNote) -> Result<()> {
        let proof = &verified.proof;
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_scope(&tx, &proof.scope)?;
        let receipt = read_receipt(&tx, &proof.scope, &proof.operation)?.ok_or(CandidateError::NotCommitted)?;
        let current = read_workspace(&tx)?;
        let read_back = verify(&current, &proof.scope, &proof.operation, &receipt)?;
        if verified.revision != read_back.revision || verified.note != read_back.note
            || proof.digest != read_back.proof.digest
        {
            return Err(CandidateError::Unverified);
        }
        if tx.execute(
            "UPDATE candidate_note_receipts SET acknowledged=1 WHERE generation=?1 AND operation_id=?2",
            params![proof.scope.generation, &proof.operation],
        )? != 1 {
            return Err(CandidateError::Unverified);
        }
        tx.commit()?;
        Ok(())
    }
}

fn candidate_connection(path: &Path) -> Result<Connection> {
    // No CREATE flag: reopen on a missing file cannot materialize a new path.
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    Ok(connection)
}

fn advance(revision: u64) -> Result<u64> {
    if revision == 0 || revision >= MAX_SAFE { return Err(CandidateError::StaleRevision); }
    Ok(revision + 1)
}

fn sha(bytes: &[u8]) -> [u8; 32] { Sha256::digest(bytes).into() }

fn read_binding(tx: &Transaction<'_>) -> Result<Binding> {
    Ok(tx.query_row(
        "SELECT workspace_id,generation FROM candidate_lineage WHERE slot=1", [],
        |row| Ok(Binding { workspace_id: row.get(0)?, generation: row.get(1)? }),
    )?)
}

fn require_scope(tx: &Transaction<'_>, scope: &Binding) -> Result<()> {
    if read_binding(tx)? != *scope { return Err(CandidateError::StaleWorkspace); }
    Ok(())
}

fn require_revision(tx: &Transaction<'_>, expected: u64) -> Result<()> {
    let revision: u64 = tx.query_row("SELECT revision FROM candidate_workspace WHERE slot=1", [], |row| row.get(0))?;
    if revision != expected { return Err(CandidateError::StaleRevision); }
    Ok(())
}

fn find_pending(tx: &Transaction<'_>, scope: &Binding) -> Result<Option<PendingNote>> {
    Ok(tx.query_row(
        "SELECT operation_id,baseline_revision FROM candidate_note_receipts WHERE generation=?1 AND acknowledged=0",
        [scope.generation],
        |row| Ok(PendingNote { operation_id: row.get(0)?, baseline_revision: row.get(1)? }),
    ).optional()?)
}

fn require_no_pending(tx: &Transaction<'_>, scope: &Binding) -> Result<()> {
    if find_pending(tx, scope)?.is_some() { return Err(CandidateError::PendingVerification); }
    Ok(())
}

fn encode_workspace(data: &Value) -> Result<String> {
    if !data.is_object()
        || data.get("notes").and_then(Value::as_array).is_none()
        || data.get("subjects").and_then(Value::as_array).is_none()
    {
        return Err(CandidateError::InvalidWorkspace);
    }
    Ok(serde_json::to_string(data)?)
}

fn read_workspace(tx: &Transaction<'_>) -> Result<DiskWorkspace> {
    let (revision, encoded): (u64, String) = tx.query_row(
        "SELECT revision,data FROM candidate_workspace WHERE slot=1", [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let data: Value = serde_json::from_str(&encoded)?;
    if revision == 0 || revision > MAX_SAFE || !data.is_object()
        || data.get("notes").and_then(Value::as_array).is_none()
        || data.get("subjects").and_then(Value::as_array).is_none()
    {
        return Err(CandidateError::InvalidWorkspace);
    }
    Ok(DiskWorkspace { revision, encoded, data })
}

fn cas(tx: &Transaction<'_>, revision: u64, encoded: &str) -> Result<u64> {
    let next = advance(revision)?;
    if tx.execute(
        "UPDATE candidate_workspace SET revision=?1,data=?2 WHERE slot=1 AND revision=?3",
        params![next, encoded, revision],
    )? != 1 {
        return Err(CandidateError::StaleRevision);
    }
    Ok(next)
}

fn read_receipt(tx: &Transaction<'_>, scope: &Binding, op: &str) -> Result<Option<Receipt>> {
    Ok(tx.query_row(
        "SELECT baseline_revision,note_digest,baseline_digest,snapshot_digest,subject_id,unit_id,chapter_id
         FROM candidate_note_receipts WHERE generation=?1 AND operation_id=?2",
        params![scope.generation, op],
        |row| Ok(Receipt {
            baseline_revision: row.get(0)?,
            note_digest: row.get(1)?,
            baseline_digest: row.get(2)?,
            snapshot_digest: row.get(3)?,
            destination: Destination { subject_id: row.get(4)?, unit_id: row.get(5)?, chapter_id: row.get(6)? },
        }),
    ).optional()?)
}

fn valid_operation(op: &str) -> bool {
    (16..=96).contains(&op.len()) && op.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn note_id(op: &str) -> String { format!("notebook-import-{op}") }

fn trim_like_js(character: char) -> bool {
    matches!(character, '\u{0009}'..='\u{000d}' | '\u{0020}' | '\u{00a0}' | '\u{1680}'
        | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}'
        | '\u{3000}' | '\u{feff}')
}

fn note_for(op: &str, draft: &NoteDraft) -> Result<Value> {
    let title = draft.title.trim_matches(trim_like_js);
    if !valid_operation(op) || title.is_empty() || title.contains('\0') || title.encode_utf16().count() > 240
        || draft.content.trim_matches(trim_like_js).is_empty() || draft.content.contains('\0')
        || draft.content.len() > MAX_BODY_BYTES
        || !valid_id(&draft.destination.subject_id) || !valid_id(&draft.destination.unit_id)
        || !valid_id(&draft.destination.chapter_id)
    {
        return Err(CandidateError::InvalidDraft);
    }
    Ok(json!({
        "id": note_id(op), "folderId":"notes", "subjectId": &draft.destination.subject_id,
        "syllabusLinks": { "chapterIds": [&draft.destination.chapter_id], "unitIds": [] },
        "title": title, "updatedAt":"Just now", "pinned":false, "content": &draft.content,
        "tags": [], "linkedResources": [], "attachments": [], "pdfHighlights": [],
    }))
}

fn valid_id(value: &str) -> bool {
    !value.is_empty() && !value.contains('\0') && value == value.trim_matches(trim_like_js)
        && value.encode_utf16().count() <= 256
}

fn is_active(item: &Map<String, Value>) -> bool {
    matches!(item.get("archived"), None | Some(Value::Bool(false)))
}

fn unique_labeled(items: &[Value], fields: &[&str]) -> bool {
    let mut ids = HashSet::new();
    items.iter().all(|item| {
        item.is_object() && item.get("id").and_then(Value::as_str)
            .is_some_and(|id| valid_id(id) && ids.insert(id))
            && fields.iter().all(|field| item.get(*field).is_some_and(Value::is_string))
    })
}

fn active_by_id<'a>(items: &'a [Value], id: &str) -> Option<&'a Map<String, Value>> {
    // List IDs were checked for uniqueness before consulting the selected entry.
    let principal = items.iter().find(|x| x.get("id").and_then(Value::as_str) == Some(id))?.as_object()?;
    is_active(principal).then_some(principal)
}

fn require_destination(data: &Value, target: &Destination) -> Result<()> {
    let check = || -> Option<()> {
        let subjects = data.get("subjects")?.as_array()?;
        if !unique_labeled(subjects, &["name", "code"]) { return None; }
        let subject = active_by_id(subjects, &target.subject_id)?;
        let units = subject.get("units")?.as_array()?;
        let chapters = subject.get("chapters")?.as_array()?;
        if !unique_labeled(units, &["title"]) || !unique_labeled(chapters, &["title"])
            || target.unit_id == format!("unit-default-{}", target.subject_id)
        {
            return None;
        }
        let unit = active_by_id(units, &target.unit_id)?;
        let chapter = active_by_id(chapters, &target.chapter_id)?;
        for selected_label in [subject.get("name")?, unit.get("title")?, chapter.get("title")?] {
            if selected_label.as_str()?.trim_matches(trim_like_js).is_empty() { return None; }
        }
        if chapter.get("unitId")?.as_str()? != target.unit_id.as_str() { return None; }
        Some(())
    };
    check().ok_or(CandidateError::InvalidDestination)
}

fn notes_mut(data: &mut Value) -> Result<&mut Vec<Value>> {
    data.get_mut("notes").and_then(Value::as_array_mut).ok_or(CandidateError::InvalidWorkspace)
}

fn verify(current: &DiskWorkspace, scope: &Binding, op: &str, receipt: &Receipt) -> Result<VerifiedNote> {
    let expected_revision = advance(receipt.baseline_revision)?;
    if current.revision != expected_revision
        || sha(current.encoded.as_bytes()).as_slice() != receipt.snapshot_digest.as_slice()
    {
        return Err(CandidateError::Unverified);
    }
    require_destination(&current.data, &receipt.destination)?;
    let id = note_id(op);
    let mut inverse = current.data.clone();
    let notes = notes_mut(&mut inverse)?;
    let mut indexes = notes.iter().enumerate().filter_map(|(i, note)| {
        (note.get("id").and_then(Value::as_str) == Some(id.as_str())).then_some(i)
    });
    let index = indexes.next().ok_or(CandidateError::Unverified)?;
    if indexes.next().is_some() { return Err(CandidateError::Unverified); }
    let note = notes.remove(index);
    // Native compare against both note digest and the exact selected stable link.
    let digest = sha(&serde_json::to_vec(&note)?);
    if note.get("subjectId").and_then(Value::as_str) != Some(receipt.destination.subject_id.as_str())
        || note.pointer("/syllabusLinks/chapterIds") != Some(&json!([&receipt.destination.chapter_id]))
        || digest.as_slice() != receipt.note_digest.as_slice()
        || sha(encode_workspace(&inverse)?.as_bytes()).as_slice() != receipt.baseline_digest.as_slice()
    {
        return Err(CandidateError::Unverified);
    }
    Ok(VerifiedNote {
        note,
        revision: expected_revision,
        proof: Proof { scope: scope.clone(), operation: op.into(), digest },
    })
}
