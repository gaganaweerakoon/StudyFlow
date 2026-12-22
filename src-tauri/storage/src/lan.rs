//! Sync metadata stays out of workspace documents. The save CAS, pending keys
//! and (for a received transaction) the peer receipt share one SQLite commit.
use super::*;
use serde_json::json;
use std::collections::BTreeMap;

pub(super) fn migrate(db: &Connection) -> Result<(), StorageError> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS lan_identity (
           singleton INTEGER PRIMARY KEY CHECK(singleton=1), workspace TEXT NOT NULL,
           revision INTEGER NOT NULL, epoch INTEGER NOT NULL
         ) STRICT;
         INSERT OR IGNORE INTO lan_identity VALUES(1,lower(hex(randomblob(16))),0,0);
         CREATE TABLE IF NOT EXISTS lan_changes (
           key TEXT PRIMARY KEY, revision INTEGER NOT NULL, deleted INTEGER NOT NULL,
           origin TEXT
         ) STRICT;
         CREATE TABLE IF NOT EXISTS lan_peers (
           peer TEXT PRIMARY KEY, serial INTEGER NOT NULL, state TEXT NOT NULL CHECK(json_valid(state))
         ) STRICT;"
    )?;
    Ok(())
}

fn index<'a>(data: &'a Value, category: &str) -> Option<BTreeMap<&'a str, &'a Value>> {
    let mut rows = BTreeMap::new();
    for row in data[category].as_array()? {
        let id = row["id"].as_str().filter(|s| !s.is_empty())?;
        if rows.insert(id, row).is_some() {
            return None;
        }
    }
    Some(rows)
}

// These collections use the day or occurrence itself as the stable key.
// Reject malformed inputs as a whole to avoid recording false removals.
fn keyed<'a>(data: &'a Value, category: &str) -> Option<BTreeMap<&'a str, &'a Value>> {
    let mut result = BTreeMap::new();
    if category == "cardReviews" {
        for (day, count) in data[category].as_object()? {
            count.as_u64()?;
            result.insert(day.as_str(), count);
        }
    } else {
        for occurrence in data[category].as_array()? {
            let key = occurrence.as_str().filter(|key| !key.is_empty())?;
            if result.insert(key, occurrence).is_some() {
                return None;
            }
        }
    }
    Some(result)
}

fn attempts(data: &Value) -> Option<BTreeMap<String, &Value>> {
    let mut rows = BTreeMap::new();
    for quiz in data["quizzes"].as_array()? {
        let quiz_id = quiz["id"].as_str()?;
        let Some(items) = quiz.get("attempts") else {
            continue;
        };
        for (i, row) in items.as_array()?.iter().enumerate() {
            let id = match row["id"].as_str() {
                Some(id) if !id.is_empty() => id.to_string(),
                _ => format!("{}-{}-{}", quiz_id, row["at"].as_str()?, i),
            };
            if rows.insert(id, row).is_some() {
                return None;
            }
        }
    }
    Some(rows)
}

fn revision(db: &Connection) -> Result<u64, StorageError> {
    Ok(db.query_row(
        "SELECT coalesce((SELECT revision FROM documents WHERE name='workspace'),0)",
        [],
        |r| r.get(0),
    )?)
}

fn store_peer(db: &Connection, update: &Value) -> Result<(), StorageError> {
    let peer = update["peer"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or(StorageError::InvalidDocument)?;
    let serial = update["serial"]
        .as_u64()
        .ok_or(StorageError::InvalidDocument)?;
    if !update["state"].is_object() {
        return Err(StorageError::InvalidDocument);
    }
    let body = serde_json::to_string(&update["state"])?;
    let count = if serial == 0 {
        db.execute(
            "INSERT INTO lan_peers VALUES(?1,1,?2) ON CONFLICT DO NOTHING",
            params![peer, body],
        )?
    } else {
        db.execute(
            "UPDATE lan_peers SET serial=serial+1,state=?2 WHERE peer=?1 AND serial=?3",
            params![peer, body, serial],
        )?
    };
    if count != 1 {
        return Err(StorageError::Conflict);
    }
    Ok(())
}

pub(super) fn record(
    db: &Connection,
    before: &Value,
    after: &Value,
    rev: u64,
    update: Option<&Value>,
) -> Result<(), StorageError> {
    let reset = update.is_some_and(|u| u["restore"] == true);
    if reset {
        // Old peer state cannot authorize a write into a restored document.
        db.execute_batch(
            "DELETE FROM lan_changes; DELETE FROM lan_peers;
            UPDATE lan_identity SET epoch=epoch+1;",
        )?;
    } else if let Some(u) = update {
        if u["revision"] != rev - 1 {
            return Err(StorageError::Conflict);
        }
        store_peer(db, u)?;
    }
    let origin = update.and_then(|u| u["peer"].as_str());
    let mut dirty = reset;
    let mut put = db.prepare("INSERT OR REPLACE INTO lan_changes VALUES(?1,?2,?3,?4)")?;
    for (category, prefix) in [
        ("cardReviews", "reviews/"),
        ("removedOccurrences", "exceptions/"),
        ("tasks", "tasks/"),
        ("sessions", "tasks/event:"),
        ("subjects", "subjects/"),
        ("goals", "goals/"),
        ("exams", "exams/"),
        ("focusHistory", "logs/"),
        ("notes", "notes/"),
        ("decks", "decks/"),
        ("flashcards", "cards/"),
        ("quizzes", "quizzes/"),
    ] {
        if !reset && before[category] == after[category] {
            continue;
        }
        dirty = true;
        let get_rows = match category {
            "cardReviews" | "removedOccurrences" => keyed,
            _ => index,
        };
        let old = if reset {
            BTreeMap::new()
        } else {
            get_rows(before, category).unwrap_or_default()
        };
        let Some(new) = get_rows(after, category) else {
            // Missing or malformed is never an empty authoritative collection.
            continue;
        };
        for (id, row) in &new {
            if old.get(id) != Some(row) {
                put.execute(params![format!("{prefix}{id}"), rev, false, origin])?;
            }
        }
        for id in old.keys().filter(|id| !new.contains_key(*id)) {
            put.execute(params![format!("{prefix}{id}"), rev, true, origin])?;
        }
    }
    if reset || before["quizzes"] != after["quizzes"] {
        if let Some(new) = attempts(after) {
            let old = if reset {
                BTreeMap::new()
            } else {
                attempts(before).unwrap_or_default()
            };
            for (id, row) in &new {
                if old.get(id) != Some(row) {
                    put.execute(params![format!("attempts/{id}"), rev, false, origin])?;
                }
            }
            for id in old.keys().filter(|id| !new.contains_key(*id)) {
                put.execute(params![format!("attempts/{id}"), rev, true, origin])?;
            }
        }
    }
    if dirty {
        db.execute("UPDATE lan_identity SET revision=?1", [rev])?;
    }
    Ok(())
}

impl Storage {
    /// Reopen the copy independently of the live connection. A quick_check
    /// alone cannot establish that the copy contains the reviewed version.
    pub fn lan_backup(&self, path: &Path, expected: u64) -> Result<(), StorageError> {
        let source = self
            .load(Document::Workspace)?
            .ok_or(StorageError::InvalidDocument)?;
        if source.revision != expected {
            return Err(StorageError::Conflict);
        }
        self.backup_verified(path)?;
        std::fs::OpenOptions::new()
            .write(true)
            .open(path)
            .and_then(|f| f.sync_all())
            .map_err(|_| StorageError::InvalidDocument)?;
        let copy = Self(Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?);
        let check = copy
            .load(Document::Workspace)?
            .ok_or(StorageError::InvalidDocument)?;
        if check.revision != expected || check.data != source.data || revision(&self.0)? != expected
        {
            return Err(StorageError::Conflict);
        }
        Ok(())
    }

    pub fn lan_state(&self, peer: &str) -> Result<Value, StorageError> {
        let db = self.0.unchecked_transaction()?;
        let (id, rev, epoch): (String, u64, u64) = db.query_row(
            "SELECT workspace,revision,epoch FROM lan_identity",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let (serial, body): (u64, String) = db
            .query_row(
                "SELECT serial,state FROM lan_peers WHERE peer=?1",
                [peer],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .unwrap_or((0, "{}".into()));
        let state: Value = serde_json::from_str(&body)?;
        let mut query = db.prepare(
            "SELECT key,revision,deleted FROM lan_changes WHERE origin IS NOT ?1 ORDER BY key",
        )?;
        let changes = query
            .query_map([peer], |r| {
                let key: String = r.get(0)?;
                let revision: u64 = r.get(1)?;
                let deleted: bool = r.get(2)?;
                Ok(json!({"key":key, "revision":revision, "deleted":deleted}))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(
            json!({"pc":id,"pcRev":rev,"epoch":epoch,"revision":revision(&db)?,"serial":serial,"state":state,"changes":changes}),
        )
    }

    pub fn lan_update(&mut self, update: &Value) -> Result<(), StorageError> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if update["revision"] != revision(&tx)? {
            return Err(StorageError::Conflict);
        }
        store_peer(&tx, update)?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_history_survives_upgrade_restart_undo_and_restore() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("v1.sqlite");
        let old = Connection::open(&path).unwrap();
        old.execute_batch("PRAGMA user_version=1; CREATE TABLE documents(name TEXT PRIMARY KEY,revision INTEGER,data TEXT);
          INSERT INTO documents VALUES('workspace',7,'{\"tasks\":[{\"id\":\"a\"}],\"notes\":[{\"id\":\"b\"}]}');").unwrap();
        drop(old);
        let mut db = Storage::open(&path).unwrap();
        let id = db.lan_state("pair").unwrap()["pc"].clone();
        db.save(Document::Workspace, 7, &json!({"tasks":[]}))
            .unwrap();
        drop(db);
        let mut db = Storage::open(&path).unwrap();
        let state = db.lan_state("pair").unwrap();
        assert_eq!(state["pc"], id);
        assert_eq!(
            state["changes"],
            json!([{"key":"tasks/a","deleted":true,"revision":8}])
        );
        for rev in 8..60 {
            db.save(
                Document::Workspace,
                rev,
                &json!({"tasks":[{"id":"a","title":rev}]}),
            )
            .unwrap();
        }
        assert_eq!(
            db.lan_state("pair").unwrap()["changes"],
            json!([{"key":"tasks/a","deleted":false,"revision":60}])
        );
        db.lan_update(&json!({"peer":"pair","revision":60,"serial":0,"state":{"baseline":"old"}}))
            .unwrap();
        db.save_with_lan(
            Document::Workspace,
            60,
            &json!({"tasks":[]}),
            Some(&json!({"restore":true})),
        )
        .unwrap();
        let reset = db.lan_state("pair").unwrap();
        assert_eq!(reset["changes"], json!([]));
        assert_eq!(reset["state"], json!({}));
        assert_eq!(reset["epoch"], 1);
    }

    #[test]
    fn days_and_exceptions_require_explicit_removal_and_survive_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history");
        let mut db = Storage::open(&path).unwrap();
        let content = json!({"cardReviews":{"2026-12-22":5},"removedOccurrences":["a"]});
        db.save(Document::Workspace, 0, &content).unwrap();
        db.save(
            Document::Workspace,
            1,
            &json!({"removedOccurrences":[null]}),
        )
        .unwrap();
        let changes = db.lan_state("peer").unwrap()["changes"].clone();
        assert!(changes
            .as_array()
            .unwrap()
            .iter()
            .all(|v| v["deleted"] == false));
        db.save(Document::Workspace, 2, &content).unwrap();
        db.save(
            Document::Workspace,
            3,
            &json!({"cardReviews":{},"removedOccurrences":[]}),
        )
        .unwrap();
        drop(db);
        let db = Storage::open(&path).unwrap();
        assert_eq!(
            db.lan_state("peer").unwrap()["changes"],
            json!([
                {"key":"exceptions/a","revision":4,"deleted":true},
                {"key":"reviews/2026-12-22","revision":4,"deleted":true}
            ])
        );
    }

    #[test]
    fn sqlite_full_interrupts_restore_without_losing_the_previous_peer() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("live");
        let mut db = Storage::open(&path).unwrap();
        db.save(Document::Workspace, 0, &json!({"tasks":[{"id":"a"}]}))
            .unwrap();
        db.lan_update(&json!({"peer":"pair","revision":1,"serial":0,
            "state":{"baseline":"b","pending":["tasks/a"]}}))
            .unwrap();
        let before = db.lan_state("pair").unwrap();
        let pages: i64 =
            db.0.pragma_query_value(None, "page_count", |r| r.get(0))
                .unwrap();
        db.0.pragma_update(None, "max_page_count", pages).unwrap();
        let large = json!({"tasks":[{"id":"b","title":"X".repeat(1_000_000)}]});
        let failed = db.save_with_lan(
            Document::Workspace,
            1,
            &large,
            Some(&json!({"restore":true})),
        );
        assert!(
            matches!(failed,Err(StorageError::Database(rusqlite::Error::SqliteFailure(error,_)))
            if error.code==rusqlite::ErrorCode::DiskFull)
        );
        drop(db);
        let reopened = Storage::open(&path).unwrap();
        assert_eq!(before, reopened.lan_state("pair").unwrap());
        assert_eq!(
            reopened.load(Document::Workspace).unwrap().unwrap().data["tasks"][0]["id"],
            "a"
        );
    }

    #[test]
    fn verified_review_copy_remains_recoverable_after_later_writes() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Storage::open(&dir.path().join("db")).unwrap();
        let data = json!({"tasks":[{"id":"a","title":"before"}]});
        db.save(Document::Workspace, 0, &data).unwrap();
        let path = dir.path().join("before.sqlite");
        assert!(db.lan_backup(&path, 0).is_err());
        assert!(db
            .lan_backup(&dir.path().join("unavailable/file"), 1)
            .is_err());
        db.lan_backup(&path, 1).unwrap();
        db.save(Document::Workspace, 1, &json!({"tasks":[]}))
            .unwrap();
        assert!(db.lan_backup(&path, 2).is_err());
        drop(db);
        assert_eq!(
            Storage::open(&path)
                .unwrap()
                .load(Document::Workspace)
                .unwrap()
                .unwrap()
                .data,
            data
        );
    }

    #[test]
    fn receipts_and_document_commit_together_without_echo() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let mut db = Storage::open(&path).unwrap();
        let update = json!({"peer":"pair","serial":0,"revision":0,"state":{"commit":"tx"}});
        let data = json!({"tasks":[{"id":"a"}]});
        db.save_with_lan(Document::Workspace, 0, &data, Some(&update))
            .unwrap();
        drop(db);
        let mut db = Storage::open(&path).unwrap();
        assert_eq!(db.lan_state("pair").unwrap()["changes"], json!([]));
        assert_eq!(db.lan_state("pair").unwrap()["state"], update["state"]);
        assert_eq!(db.lan_state("another").unwrap()["state"], json!({}));
        let stale = json!({"peer":"pair","serial":0,"revision":1,"state":{}});
        assert!(db
            .save_with_lan(Document::Workspace, 1, &json!({"tasks":[]}), Some(&stale))
            .is_err());
        assert_eq!(db.load(Document::Workspace).unwrap().unwrap().data, data);
        db.0.execute_batch("CREATE TRIGGER disk_full BEFORE INSERT ON lan_changes BEGIN SELECT RAISE(ABORT,'disk full'); END;").unwrap();
        assert!(db
            .save(Document::Workspace, 1, &json!({"tasks":[]}))
            .is_err());
        assert_eq!(db.load(Document::Workspace).unwrap().unwrap().revision, 1);
        assert_eq!(db.lan_state("pair").unwrap()["serial"], 1);
    }
}
