use rusqlite::{Connection, ErrorCode};
use serde_json::json;
use std::{fs, path::Path};
use studyflow_storage::{
    native_note_candidate::{
        v1_upgrade::{SyntheticSeedDocument, SyntheticV1Clone, UpgradeError},
        NativeNoteCandidate,
    },
    Document, Storage, StorageError,
};

const V1_ROWS: &str = "SELECT name,revision,CAST(data AS BLOB) FROM documents ORDER BY name";
const V2_ROWS: &str = "SELECT name,revision,CAST(data AS BLOB) FROM candidate_v1_ancillary
    UNION ALL SELECT 'workspace',revision,CAST(data AS BLOB) FROM candidate_workspace ORDER BY 1";
type Raw = (String, u64, Vec<u8>);

fn fixture_docs() -> Vec<SyntheticSeedDocument> {
    vec![
        row("workspace", 7, serde_json::to_string(&super::baseline()).unwrap()),
        // Whitespace, property order, and Unicode in ancillary docs need not
        // be canonical. Test the exact bytes and revision, not parsed JSON.
        row("assistant_history", 19, "{\r\n  \"conversations\": [], \"note\": \"සිංහල\", \"pdfNoteJournals\": []\r\n}\n"),
        row("assistant_usage", 4, " { \"records\": [ ], \"unrelated\": true }\n"),
    ]
}

fn row(name: &str, revision: u64, raw_json: impl Into<String>) -> SyntheticSeedDocument {
    SyntheticSeedDocument { name: name.into(), revision, raw_json: raw_json.into() }
}

fn raw(path: &Path, query: &str) -> Vec<Raw> {
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let mut stmt = db.prepare(query).unwrap();
    let rows = stmt.query_map([], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap()
        .collect::<rusqlite::Result<Vec<_>>>().unwrap();
    rows
}

fn current_v1_header() -> (u32, u32, Vec<String>) {
    (1, 0, vec!["documents".into(), "lan_changes".into(), "lan_identity".into(), "lan_peers".into()])
}

fn source_header(path: &Path) -> (u32, u32, Vec<String>) {
    let db = Connection::open(path).unwrap();
    let version: u32 = db.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
    let application: u32 = db.pragma_query_value(None, "application_id", |r| r.get(0)).unwrap();
    let mut stmt = db.prepare("SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").unwrap();
    let names = stmt.query_map([], |r| r.get::<_, String>(0)).unwrap()
        .collect::<rusqlite::Result<Vec<_>>>().unwrap();
    (version, application, names)
}

#[test]
fn v1_upgrade_preserves_exact_supported_documents_and_retires_even_already_open_writer() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let clone = fixture.clone_path();
    // This is the exact physical file upgraded below, not the separate seed or backup.
    let mut old = Storage::open(clone).unwrap();
    let legacy_seen = old.load(Document::Workspace).unwrap().unwrap();
    assert_eq!(legacy_seen.revision, 7);

    let baseline = raw(clone, V1_ROWS);
    let backup = fixture.prepare_backup().unwrap();
    assert_ne!(backup.backup_path(), clone);
    assert!(fs::metadata(backup.backup_path()).unwrap().permissions().readonly());
    assert!(fs::metadata(backup.manifest_path()).unwrap().permissions().readonly());
    let manifest_file: serde_json::Value = serde_json::from_slice(&fs::read(backup.manifest_path()).unwrap()).unwrap();
    assert_eq!(manifest_file["format_version"], 1);
    assert_eq!(manifest_file["documents"], json!(backup.manifest()));
    assert_eq!(raw(&backup.backup_path(), V1_ROWS), baseline);
    for (entry, (name, revision, bytes)) in backup.manifest().iter().zip(&baseline) {
        assert_eq!((&entry.name, entry.revision, entry.byte_len), (name, *revision, bytes.len()));
        assert_eq!(entry.sha256.len(), 32);
    }
    let receipt = fixture.upgrade(&backup).unwrap();
    assert_eq!(receipt.workspace_revision, 7);
    assert_eq!(receipt.manifest.as_slice(), backup.manifest());
    assert_eq!(raw(clone, V2_ROWS), baseline);
    assert_eq!(raw(&backup.backup_path(), V1_ROWS), baseline);
    assert!(!source_header(clone).2.iter().any(|name| name == "documents"));
    assert!(matches!(Storage::open(clone), Err(StorageError::NewerSchema(2))));

    let attempted = json!({"notes":[], "subjects":[], "overwrite": true});
    // Same-authority old writer and up-to-date revision, not just a stale CAS.
    for (doc, revision) in [
        (Document::Workspace, 7),
        (Document::AssistantHistory, 19),
        (Document::AssistantUsage, 4),
        (Document::Workspace, 0),
    ] {
        match old.save(doc, revision, &attempted) {
            Err(StorageError::Database(error)) => assert!(error.to_string().contains("no such table: documents"), "{error:?}"),
            other => panic!("old workspace mutated or was rejected for a different reason: {other:?}"),
        }
    }
    assert_eq!(raw(clone, V2_ROWS), baseline);

    let mut reopened = NativeNoteCandidate::reopen(clone).unwrap();
    let current = reopened.load().unwrap();
    assert_eq!(current.binding, receipt.binding);
    assert_eq!(current.revision, 7);
    assert!(current.pending_note.is_none());
    let submitted = reopened.submit_new_note(&current.binding, 7, super::OP, &super::draft()).unwrap();
    assert_eq!(submitted.revision, 8);
    drop(reopened);

    let loaded = NativeNoteCandidate::read_verified(clone, &current.binding, super::OP).unwrap();
    assert_eq!(loaded.note["content"].as_str(), Some(super::RAW_BODY));
    // Even the candidate's newest supplied revision can't bypass the retired name.
    assert!(matches!(old.save(Document::Workspace, 8, &attempted), Err(StorageError::Database(_))));
    drop(old);
    let mut reopened = NativeNoteCandidate::reopen(clone).unwrap();
    reopened.acknowledge_verified(&loaded).unwrap();
    assert!(reopened.load().unwrap().pending_note.is_none());
    assert_eq!(raw(clone, V2_ROWS)[..2], baseline[..2]); // Both ancillary docs unmodified.
    assert_eq!(raw(&backup.backup_path(), V1_ROWS), baseline);
}

#[test]
fn v1_upgrade_rejects_changed_revision_before_touching_schema_and_requires_new_backup() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let clone = fixture.clone_path();
    let prepared = fixture.prepare_backup().unwrap();
    let mut old = Storage::open(clone).unwrap();
    let mut next = super::baseline();
    next["tasks"][0]["done"] = json!(true);
    assert_eq!(old.save(Document::Workspace, 7, &next).unwrap(), 8);
    let updated = raw(clone, V1_ROWS);
    assert!(matches!(fixture.upgrade(&prepared), Err(UpgradeError::StaleBaseline)));
    assert_eq!(source_header(clone), current_v1_header());
    assert_eq!(raw(clone, V1_ROWS), updated);
    assert_ne!(raw(&prepared.backup_path(), V1_ROWS), updated);
    let current = fixture.prepare_backup().unwrap();
    assert_eq!(fixture.upgrade(&current).unwrap().workspace_revision, 8);
}

#[test]
fn v1_manifest_catches_different_raw_bytes_even_at_same_revision() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let clone = fixture.clone_path();
    let backup = fixture.prepare_backup().unwrap();
    let db = Connection::open(clone).unwrap();
    assert_eq!(db.execute(
        "UPDATE documents SET data = ?1 WHERE name = 'assistant_usage' AND revision=4",
        ["{\"records\":[],\"unrelated\":true}"],
    ).unwrap(), 1);
    let changed = raw(clone,V1_ROWS);
    assert!(matches!(fixture.upgrade(&backup), Err(UpgradeError::StaleBaseline)));
    assert_eq!(source_header(clone), current_v1_header());
    assert_eq!(raw(clone,V1_ROWS), changed);
}

#[test]
fn v1_backup_tamper_or_foreign_clone_never_authorizes_upgrade() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let other = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let backup = fixture.prepare_backup().unwrap();
    assert!(matches!(other.upgrade(&backup), Err(UpgradeError::BackupMismatch)));
    // Purposefully simulate out-of-band tamper in the disposable backup only.
    let file = backup.backup_path();
    let frozen = fs::metadata(&file).unwrap().permissions();
    let mut writable = frozen.clone();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        writable.set_mode(writable.mode() | 0o200);
    }
    #[cfg(windows)]
    writable.set_readonly(false);
    fs::set_permissions(&file, writable).unwrap();
    let db = Connection::open(&file).unwrap();
    db.execute("UPDATE documents SET revision=revision+1 WHERE name='assistant_usage'", []).unwrap();
    drop(db);
    fs::set_permissions(&file, frozen).unwrap();
    let baseline = raw(fixture.clone_path(),V1_ROWS);
    assert!(matches!(fixture.upgrade(&backup), Err(UpgradeError::BackupMismatch)));
    assert_eq!(raw(fixture.clone_path(),V1_ROWS), baseline);
    assert_eq!(source_header(fixture.clone_path()), current_v1_header());
    assert_eq!(source_header(other.clone_path()), current_v1_header());
}

#[test]
fn v1_missing_manifest_sidecar_never_authorizes_write() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let clone = fixture.clone_path();
    let backup = fixture.prepare_backup().unwrap();
    let path = backup.manifest_path();
    #[cfg(windows)]
    {
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(false);
        fs::set_permissions(&path, permissions).unwrap();
    }
    fs::remove_file(path).unwrap();
    let before = raw(clone, V1_ROWS);
    assert!(matches!(fixture.upgrade(&backup), Err(UpgradeError::Io(_))));
    assert_eq!(source_header(clone), current_v1_header());
    assert_eq!(raw(clone,V1_ROWS), before);
}

#[test]
fn v1_rejects_pending_or_ambiguous_a04_unknown_namespace_and_nonexact_workspace() {
    for (invalid, classify) in [
        (row("assistant_history", 19, "{\"conversations\":[],\"pdfNoteJournals\":[{\"status\":\"pending_commit\"}]}"), 0),
        (row("assistant_history", 19, "{\"conversations\":[],\"pdfNoteJournals\":null}"), 0),
        (row("assistant_history", 19, "{\"conversations\":[],\"pdfNoteJournals\":[{}],\"pdfNoteJournals\":[]}"), 1),
        (row("assistant_usage", 4, "{\"records\":null}"), 1),
        (row("workspace", 7, " {\"notes\":[],\"subjects\":[]}\n"), 2),
        (row("workspace", 7, "{\"notes\":null,\"subjects\":[]}"), 2),
        (row("unknown_namespace", 3, "{}"), 3),
    ] {
        let mut docs = fixture_docs();
        docs.retain(|entry| entry.name != invalid.name);
        docs.push(invalid);
        let fixture = SyntheticV1Clone::create(&docs).unwrap();
        let clone = fixture.clone_path();
        let before = raw(clone,V1_ROWS);
        let failure = fixture.prepare_backup().unwrap_err();
        assert!(match classify {
            0 => matches!(failure, UpgradeError::UnresolvedA04),
            1 => matches!(failure, UpgradeError::InvalidDocumentShape),
            2 => matches!(failure, UpgradeError::WorkspaceNotExact),
            3 => matches!(failure, UpgradeError::UnknownDocument),
            _ => false,
        });
        assert_eq!(raw(clone,V1_ROWS), before);
        assert_eq!(source_header(clone), current_v1_header());
    }
}

#[test]
fn v1_rejects_uninitialized_and_unexpected_sqlite_schema_without_changes() {
    let no_workspace = SyntheticV1Clone::create(&fixture_docs()[1..]).unwrap();
    assert!(matches!(no_workspace.prepare_backup(), Err(UpgradeError::InvalidDocumentShape)));
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let path = fixture.clone_path();
    let db = Connection::open(path).unwrap();
    db.execute_batch("CREATE VIEW legacy_alias AS SELECT * FROM documents;").unwrap();
    let before = raw(path,V1_ROWS);
    let header = source_header(path);
    assert!(matches!(fixture.prepare_backup(), Err(UpgradeError::InvalidV1Schema)));
    assert_eq!(raw(path,V1_ROWS), before);
    assert_eq!(source_header(path), header);
}

#[test]
fn v1_failed_sqlite_commit_rolls_back_rename_schema_and_contents_then_restarts() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let clone = fixture.clone_path();
    let backup = fixture.prepare_backup().unwrap();
    let before = raw(clone,V1_ROWS);
    // Hold a real SHARED read lock in DELETE mode. BEGIN IMMEDIATE and tiny
    // transactional DDL are possible, but upgrading to EXCLUSIVE at commit is not.
    let mut reader = Connection::open(clone).unwrap();
    let journal: String = reader.pragma_query_value(None,"journal_mode",|r|r.get(0)).unwrap();
    assert_eq!(journal, "delete");
    let lock = reader.transaction().unwrap();
    let _: u64 = lock.query_row("SELECT revision FROM documents WHERE name='workspace'", [], |r|r.get(0)).unwrap();
    let failure = fixture.upgrade(&backup).unwrap_err();
    assert!(matches!(&failure,
        UpgradeError::Sql(rusqlite::Error::SqliteFailure(error, _)) if error.code == ErrorCode::DatabaseBusy
    ), "{failure:?}");
    assert_eq!(source_header(clone), current_v1_header());
    assert_eq!(raw(clone,V1_ROWS), before);
    assert_eq!(raw(&backup.backup_path(),V1_ROWS), before);
    lock.commit().unwrap();
    drop(reader);

    let reopened = Storage::open(clone).unwrap();
    assert_eq!(reopened.load(Document::Workspace).unwrap().unwrap().revision, 7);
    drop(reopened);
    let upgraded = fixture.upgrade(&backup).unwrap();
    assert_eq!(upgraded.workspace_revision, 7);
    assert_eq!(raw(clone,V2_ROWS), before);
}

#[test]
fn v1_sync_only_changes_invalidate_backup_and_fresh_upgrade_retains_all_tables() {
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let path = fixture.clone_path();
    let db = Connection::open(path).unwrap();
    let stale = fixture.prepare_backup().unwrap();
    db.execute_batch("UPDATE lan_identity SET epoch=4, revision=7;
        INSERT INTO lan_changes VALUES('notes/n',7,1,NULL);
        INSERT INTO lan_peers VALUES('peer',2,'{ \"receipt\": 12 }');").unwrap();
    assert!(matches!(fixture.upgrade(&stale), Err(UpgradeError::StaleBaseline)));
    assert_eq!(source_header(path), current_v1_header());
    let identity: String = db.query_row("SELECT workspace FROM lan_identity", [], |r| r.get(0)).unwrap();
    let fresh = fixture.prepare_backup().unwrap();
    fixture.upgrade(&fresh).unwrap();
    for db in [db, Connection::open(fresh.backup_path()).unwrap()] {
        let identity_row: (String, i64, i64) = db.query_row(
            "SELECT workspace,revision,epoch FROM lan_identity", [], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))
        ).unwrap();
        assert_eq!(identity_row, (identity.clone(),7,4));
        assert_eq!(db.query_row("SELECT count(*) FROM lan_changes WHERE key='notes/n' AND revision=7
            AND deleted=1 AND origin IS NULL", [], |r| r.get::<_,i64>(0)).unwrap(), 1);
        assert_eq!(db.query_row("SELECT state FROM lan_peers WHERE peer='peer' AND serial=2", [],
            |r| r.get::<_,String>(0)).unwrap(), r#"{ "receipt": 12 }"#);
    }
}

#[test]
fn v1_partial_or_modified_lan_schema_fails_closed_and_legacy_documents_still_upgrade() {
    for change in ["DROP TABLE lan_peers", "ALTER TABLE lan_identity ADD COLUMN extra INTEGER"] {
        let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
        let db = Connection::open(fixture.clone_path()).unwrap();
        db.execute_batch(change).unwrap();
        assert!(matches!(fixture.prepare_backup(), Err(UpgradeError::InvalidV1Schema)));
    }
    let fixture = SyntheticV1Clone::create(&fixture_docs()).unwrap();
    let path = fixture.clone_path();
    Connection::open(path).unwrap().execute_batch(
        "DROP TABLE lan_changes; DROP TABLE lan_identity; DROP TABLE lan_peers;"
    ).unwrap();
    let before = raw(path, V1_ROWS);
    let backup = fixture.prepare_backup().unwrap();
    fixture.upgrade(&backup).unwrap();
    assert_eq!(raw(path, V2_ROWS), before);
}
