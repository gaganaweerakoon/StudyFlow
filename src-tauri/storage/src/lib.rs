pub mod offline_backup;
pub mod enrollment;
pub mod restore;
pub mod recovery;
pub mod account;
mod legacy;
mod lan;
#[cfg(feature = "native-note-candidate")]
pub mod native_note_candidate;
pub use legacy::read_legacy_backup;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fmt, path::Path, time::Duration};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Document {
    Workspace,
    AssistantUsage,
    AssistantHistory,
}

impl Document {
    fn key(self) -> &'static str {
        match self {
            Self::Workspace => "workspace",
            Self::AssistantUsage => "assistant_usage",
            Self::AssistantHistory => "assistant_history",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Snapshot {
    pub revision: u64,
    pub data: Value,
}

#[derive(Debug)]
pub enum StorageError {
    Database(rusqlite::Error),
    Json(serde_json::Error),
    NewerSchema(u32),
    Conflict,
    InvalidDocument,
}

impl std::error::Error for StorageError {}

impl fmt::Display for StorageError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => error.fmt(formatter),
            Self::Json(error) => error.fmt(formatter),
            Self::NewerSchema(version) => {
                write!(formatter, "Workspace database uses newer schema {version}")
            }
            Self::Conflict => write!(
                formatter,
                "This workspace changed in another window. Reopen StudyFlow to reload it."
            ),
            Self::InvalidDocument => write!(formatter, "Invalid workspace data or revision"),
        }
    }
}

impl From<rusqlite::Error> for StorageError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

impl From<serde_json::Error> for StorageError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

pub struct Storage(Connection);

impl Storage {
    /// Capture every table, including committed WAL frames, while SQLite holds a consistent read snapshot.
    pub fn backup_verified(&self, dest: &Path) -> Result<(), StorageError> {
        self.0.execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])?;
        let copy = Connection::open_with_flags(dest, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let check: String = copy.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
        if check != "ok" { return Err(StorageError::InvalidDocument); }
        Ok(())
    }

    pub fn open(path: &Path) -> Result<Self, StorageError> {
        let mut connection = Connection::open(path)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        let migration = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: u32 = migration.pragma_query_value(None, "user_version", |row| row.get(0))?;
        match version {
            0 => {
                migration.execute_batch(
                    "CREATE TABLE documents (
                        name TEXT PRIMARY KEY,
                        revision INTEGER NOT NULL CHECK (revision > 0),
                        data TEXT NOT NULL CHECK (json_valid(data))
                    ) STRICT;",
                )?;
                migration.pragma_update(None, "user_version", 1)?;
            }
            1 => {}
            newer => return Err(StorageError::NewerSchema(newer)),
        }
        lan::migrate(&migration)?;
        migration.commit()?;
        Ok(Self(connection))
    }

    pub fn load(&self, document: Document) -> Result<Option<Snapshot>, StorageError> {
        let row = self
            .0
            .query_row(
                "SELECT revision, data FROM documents WHERE name = ?1",
                [document.key()],
                |row| Ok((row.get::<_, u64>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?;
        row.map(|(revision, data)| {
            Ok(Snapshot {
                revision,
                data: serde_json::from_str(&data)?,
            })
        })
        .transpose()
    }

    pub fn save(
        &mut self,
        document: Document,
        revision: u64,
        data: &Value,
    ) -> Result<u64, StorageError> {
        self.save_with_lan(document, revision, data, None)
    }

    pub fn save_with_lan(
        &mut self,
        document: Document,
        revision: u64,
        data: &Value,
        update: Option<&Value>,
    ) -> Result<u64, StorageError> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let prior = if matches!(document, Document::Workspace) {
            let prior: Option<String> = tx
                .query_row(
                    "SELECT data FROM documents WHERE name='workspace'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            Some(
                prior
                    .map(|raw| serde_json::from_str::<Value>(&raw))
                    .transpose()?
                    .unwrap_or_default(),
            )
        } else {
            None
        };
        if !data.is_object() || revision >= (1_u64 << 53) - 1 {
            return Err(StorageError::InvalidDocument);
        }
        let encoded = serde_json::to_string(data)?;
        let next = revision + 1;
        let changed = if revision == 0 {
            tx.execute(
                "INSERT INTO documents (name, revision, data) VALUES (?1, ?2, ?3)
                 ON CONFLICT(name) DO NOTHING",
                params![document.key(), next, encoded],
            )?
        } else {
            tx.execute(
                "UPDATE documents SET revision = ?2, data = ?3 WHERE name = ?1 AND revision = ?4",
                params![document.key(), next, encoded, revision],
            )?
        };
        if changed != 1 {
            return Err(StorageError::Conflict);
        }
        if let Some(before) = prior {
            lan::record(&tx, &before, data, next, update)?;
        }
        tx.commit()?;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn updater_backup_preserves_all_documents_and_revisions() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Storage::open(&dir.path().join("active.sqlite")).unwrap();
        let backup = dir.path().join("rollback.sqlite");
        let docs = [Document::Workspace, Document::AssistantUsage, Document::AssistantHistory];
        for doc in docs {
            db.save(doc, 0, &json!({"doc":doc.key()})).unwrap();
            db.save(doc, 1, &json!({"saved":doc.key()})).unwrap();
        }
        db.backup_verified(&backup).unwrap();
        db.save(Document::Workspace, 2, &json!({"other":true})).unwrap();
        assert!(db.backup_verified(&backup).is_err());
        let restored = Storage::open(&backup).unwrap();
        for doc in docs {
            let snapshot = restored.load(doc).unwrap().unwrap();
            assert_eq!(snapshot.revision, 2);
            assert_eq!(snapshot.data, json!({"saved":doc.key()}));
        }
    }


    #[test]
    fn workspace_survives_reopen_and_rejects_a_stale_writer() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("workspace.sqlite");
        let data = json!({ "tasks": [{ "id": "one", "done": true }], "notes": [] });
        let mut storage = Storage::open(&file).unwrap();
        assert!(storage.load(Document::Workspace).unwrap().is_none());
        assert_eq!(storage.save(Document::Workspace, 0, &data).unwrap(), 1);
        drop(storage);
        let mut storage = Storage::open(&file).unwrap();
        let snapshot = storage.load(Document::Workspace).unwrap().unwrap();
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.data, data);
        assert!(matches!(
            storage.save(Document::Workspace, 0, &json!({})),
            Err(StorageError::Conflict)
        ));
        assert_eq!(
            storage.load(Document::Workspace).unwrap().unwrap().data,
            data
        );
    }

    #[test]
    fn a04_journal_and_pre_commit_interruption_survive_reopen_without_workspace_mutation() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("a04-journal.sqlite");
        let initial_workspace = json!({
            "tasks": [{ "id": "task-1", "title": "Ordinary task" }],
            "notes": [],
            "pipWriteReceipts": {}
        });

        let mut storage = Storage::open(&file).unwrap();
        let ws_rev = storage
            .save(Document::Workspace, 0, &initial_workspace)
            .unwrap();
        assert_eq!(ws_rev, 1);

        // Interruption BEFORE assistant_history journal commit -> drop & reopen leaves 0 journal, 0 workspace mutation.
        drop(storage);
        let mut storage = Storage::open(&file).unwrap();
        assert!(storage.load(Document::AssistantHistory).unwrap().is_none());
        assert_eq!(
            storage.load(Document::Workspace).unwrap().unwrap().revision,
            1
        );

        // Persist write-ahead recovery journal in assistant_history, then simulate crash BEFORE workspace commit.
        let history_with_journal = json!({
            "conversations": [{ "id": "chat-1", "title": "PDF Note", "messages": [] }],
            "pdfNoteJournals": [{
                "version": 1,
                "operationId": "a04-op-001",
                "noteId": "note-a04-001",
                "status": "pending_commit",
                "title": "Stoichiometry Summary"
            }]
        });
        let hist_rev = storage
            .save(Document::AssistantHistory, 0, &history_with_journal)
            .unwrap();
        assert_eq!(hist_rev, 1);
        drop(storage);

        // Reopen fresh: journal is intact on disk, workspace revision is unchanged (0 note, 0 receipt).
        let storage = Storage::open(&file).unwrap();
        let loaded_history = storage.load(Document::AssistantHistory).unwrap().unwrap();
        assert_eq!(loaded_history.revision, 1);
        assert_eq!(
            loaded_history.data["pdfNoteJournals"][0]["operationId"],
            json!("a04-op-001")
        );
        let loaded_workspace = storage.load(Document::Workspace).unwrap().unwrap();
        assert_eq!(loaded_workspace.revision, 1);
        assert_eq!(loaded_workspace.data["notes"], json!([]));
        assert_eq!(loaded_workspace.data["pipWriteReceipts"], json!({}));
    }

    // Launched only as a child of the test below; the parent kills this
    // process while its Storage handle is still live (no Rust Drop/close).
    #[test]
    #[ignore]
    fn a04_storage_crash_child() {
        let directory = std::env::var_os("STUDYFLOW_A04_CRASH_DIR").unwrap();
        let directory = std::path::PathBuf::from(directory);
        let mut storage = Storage::open(&directory.join("workspace.sqlite")).unwrap();
        let journal = json!({ "pdfNoteJournals": [{ "operationId": "test-op", "noteId": "test-note" }] });
        storage.save(Document::AssistantHistory, 0, &journal).unwrap();

        if std::env::var_os("STUDYFLOW_A04_CRASH_AFTER_COMMIT").is_some() {
            let committed = json!({
                "notes": [{ "id": "test-note" }],
                "pipWriteReceipts": { "test-op": { "link": { "itemId": "test-note" } } }
            });
            storage.save(Document::Workspace, 1, &committed).unwrap();
        }

        std::fs::write(directory.join("ready"), b"ready").unwrap();
        // Keep the SQLite handle live to make the test exercise an abrupt exit.
        loop {
            assert!(storage.load(Document::AssistantHistory).unwrap().is_some());
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    #[test]
    fn a04_hard_kill_preserves_journal_and_atomic_note_receipt() {
        for after_commit in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let path = directory.path().join("workspace.sqlite");
            {
                let mut storage = Storage::open(&path).unwrap();
                storage.save(Document::Workspace, 0, &json!({
                    "notes": [],
                    "pipWriteReceipts": {}
                })).unwrap();
            }

            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command.args(["--ignored", "--exact", "tests::a04_storage_crash_child", "--nocapture"])
                .env("STUDYFLOW_A04_CRASH_DIR", directory.path())
                .env_remove("STUDYFLOW_A04_CRASH_AFTER_COMMIT");
            if after_commit {
                command.env("STUDYFLOW_A04_CRASH_AFTER_COMMIT", "1");
            }
            let mut child = command.spawn().unwrap();
            let marker = directory.path().join("ready");
            let deadline = std::time::Instant::now() + Duration::from_secs(15);
            while !marker.exists() {
                assert!(child.try_wait().unwrap().is_none(), "crash helper exited early");
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    panic!("crash helper did not acknowledge the write");
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            child.kill().unwrap();
            assert!(!child.wait().unwrap().success());

            let reopened = Storage::open(&path).unwrap();
            let journal = reopened.load(Document::AssistantHistory).unwrap().unwrap();
            assert_eq!(journal.data["pdfNoteJournals"][0]["operationId"], "test-op");
            let workspace = reopened.load(Document::Workspace).unwrap().unwrap();
            assert_eq!(workspace.revision, if after_commit { 2 } else { 1 });
            if after_commit {
                assert_eq!(workspace.data["notes"][0]["id"], "test-note");
                assert_eq!(workspace.data["pipWriteReceipts"]["test-op"]["link"]["itemId"], "test-note");
            } else {
                assert_eq!(workspace.data["notes"], json!([]));
                assert_eq!(workspace.data["pipWriteReceipts"], json!({}));
            }
        }
    }

    #[test]
    fn a04_pre_commit_stale_revision_cas_rejects_without_clobbering_ordinary_write() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("a04-cas-conflict.sqlite");
        let base_workspace = json!({
            "tasks": [],
            "notes": [],
            "pipWriteReceipts": {}
        });

        let mut handle_a = Storage::open(&file).unwrap();
        let base_rev = handle_a
            .save(Document::Workspace, 0, &base_workspace)
            .unwrap();
        assert_eq!(base_rev, 1);

        let mut handle_b = Storage::open(&file).unwrap();

        // Handle A commits an ordinary workspace edit (revision 1 -> 2).
        let ordinary_workspace = json!({
            "tasks": [{ "id": "task-ordinary", "title": "Keep my ordinary task" }],
            "notes": [],
            "pipWriteReceipts": {}
        });
        let next_rev = handle_a
            .save(Document::Workspace, base_rev, &ordinary_workspace)
            .unwrap();
        assert_eq!(next_rev, 2);

        // Handle B attempts an A04 note+receipt commit using stale revision 1 -> must fail closed with Conflict.
        let a04_workspace = json!({
            "tasks": [],
            "notes": [{ "id": "note-a04-002", "title": "PDF Note" }],
            "pipWriteReceipts": {
                "a04-op-002": { "summary": "Created PDF Note", "noteHash": "abc123" }
            }
        });
        assert!(matches!(
            handle_b.save(Document::Workspace, base_rev, &a04_workspace),
            Err(StorageError::Conflict)
        ));

        // Verify handle A's ordinary write is completely preserved and 0 A04 note/receipt was written.
        let persisted = handle_a.load(Document::Workspace).unwrap().unwrap();
        assert_eq!(persisted.revision, 2);
        assert_eq!(persisted.data, ordinary_workspace);
    }

    #[test]
    fn a04_post_commit_lost_ack_blocks_stale_ordinary_autosave_and_reconciles_on_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("a04-lost-ack.sqlite");
        let base_workspace = json!({
            "tasks": [],
            "notes": [],
            "pipWriteReceipts": {}
        });

        let mut storage = Storage::open(&file).unwrap();
        let base_rev = storage
            .save(Document::Workspace, 0, &base_workspace)
            .unwrap();
        assert_eq!(base_rev, 1);

        let history_with_journal = json!({
            "conversations": [{ "id": "chat-1", "title": "PDF Note", "messages": [] }],
            "pdfNoteJournals": [{
                "version": 1,
                "operationId": "a04-op-003",
                "noteId": "note-a04-003",
                "status": "pending_commit"
            }]
        });
        let hist_rev = storage
            .save(Document::AssistantHistory, 0, &history_with_journal)
            .unwrap();
        assert_eq!(hist_rev, 1);

        // A04 commits workspace revision 1 -> 2, while caller simulates lost ACK (local revision remains 1, journal not cleared).
        let committed_workspace = json!({
            "tasks": [],
            "notes": [{ "id": "note-a04-003", "title": "Verified PDF Note" }],
            "pipWriteReceipts": {
                "a04-op-003": {
                    "summary": "Created “Verified PDF Note” in Notes.",
                    "link": { "route": "notes", "label": "Open note", "itemId": "note-a04-003" },
                    "noteHash": "deadbeef"
                }
            }
        });
        let committed_rev = storage
            .save(Document::Workspace, base_rev, &committed_workspace)
            .unwrap();
        assert_eq!(committed_rev, 2);

        // Stale ordinary autosave at old revision 1 (missing the committed note) MUST be rejected with Conflict.
        let stale_ordinary = json!({
            "tasks": [{ "id": "task-concurrent", "title": "Edited during lost ACK" }],
            "notes": [],
            "pipWriteReceipts": {}
        });
        assert!(matches!(
            storage.save(Document::Workspace, base_rev, &stale_ordinary),
            Err(StorageError::Conflict)
        ));

        // Simulate app restart/reopen.
        drop(storage);
        let mut reopened = Storage::open(&file).unwrap();
        let ws = reopened.load(Document::Workspace).unwrap().unwrap();
        assert_eq!(ws.revision, 2);
        assert_eq!(ws.data["notes"].as_array().unwrap().len(), 1);
        assert_eq!(ws.data["notes"][0]["id"], json!("note-a04-003"));
        assert_eq!(
            ws.data["pipWriteReceipts"]["a04-op-003"]["noteHash"],
            json!("deadbeef")
        );

        let hist = reopened.load(Document::AssistantHistory).unwrap().unwrap();
        assert_eq!(hist.revision, 1);
        assert_eq!(hist.data["pdfNoteJournals"].as_array().unwrap().len(), 1);

        // Reconcile by clearing the journal in assistant_history WITHOUT touching workspace again.
        let cleaned_history = json!({
            "conversations": [{ "id": "chat-1", "title": "PDF Note", "messages": [] }]
        });
        let hist_rev_2 = reopened
            .save(Document::AssistantHistory, hist.revision, &cleaned_history)
            .unwrap();
        assert_eq!(hist_rev_2, 2);

        let final_ws = reopened.load(Document::Workspace).unwrap().unwrap();
        assert_eq!(final_ws.revision, 2);
        assert_eq!(final_ws.data["notes"].as_array().unwrap().len(), 1);
    }
}
