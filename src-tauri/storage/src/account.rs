//! Owner-scoped v2 store. Only a trusted native session chooses the owner and root.
//! A v1 Storage cannot open v2. No cloud calls are made inside a transaction.
use super::{StorageError as Error, *};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Serialize, PartialEq, Eq)]
pub struct Owner {
    pub project: String,
    pub uid: String,
    pub workspace: String,
}
impl Owner {
    pub fn key(&self) -> Result<String> {
        if [&self.project, &self.uid, &self.workspace]
            .iter()
            .any(|s| s.trim().is_empty() || s.len() > 512)
        {
            return Err(Error::InvalidDocument);
        }
        Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                &self.project,
                &self.uid,
                &self.workspace
            ))?)
        ))
    }
    pub fn path(&self, private_root: &Path) -> Result<PathBuf> {
        Ok(private_root.join(format!("{}.sqlite", self.key()?)))
    }
}
pub struct Repository(Connection, u64);
#[derive(Serialize)]
pub struct Mutation {
    pub operation: String,
    pub entity: String,
    pub expected: u64,
    pub value: Value,
    // None for local-only work. The sync owner supplies a projected envelope.
    pub envelope: Option<Value>,
    pub derived: Option<Value>,
    pub cursor: Option<(String, String)>,
}
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Receipt {
    pub operation: String,
    pub entity: String,
    pub revision: u64,
    pub digest: String,
}

impl Repository {
    pub fn open(root: &Path, owner: &Owner) -> Result<Self> {
        let path = owner.path(root)?;
        Self::at(&path, owner)
    }
    pub(super) fn at(path: &Path, owner: &Owner) -> Result<Self> {
        let key = owner.key()?;
        let mut db = Connection::open(path)?;
        db.pragma_update(None, "foreign_keys", true)?;
        db.pragma_update(None, "synchronous", "FULL")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: u32 = tx.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version == 0
            && tx.query_row("SELECT count(*) FROM sqlite_master", [], |r| {
                r.get::<_, i64>(0)
            })? == 0
        {
            tx.execute_batch("CREATE TABLE binding(slot INTEGER PRIMARY KEY CHECK(slot=1),owner TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 1) STRICT;
    CREATE TABLE records(id TEXT PRIMARY KEY, revision INTEGER NOT NULL,data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
    CREATE TABLE changes(op TEXT PRIMARY KEY,id TEXT NOT NULL REFERENCES records(id),revision INTEGER NOT NULL,digest TEXT NOT NULL, UNIQUE(id,revision)) STRICT;
    CREATE TABLE work(op TEXT PRIMARY KEY REFERENCES changes(op), envelope TEXT,derived TEXT) STRICT;
    CREATE TABLE cursors(stream TEXT PRIMARY KEY,position TEXT NOT NULL) STRICT;
    PRAGMA user_version=2;")?;
            tx.execute("INSERT INTO binding(slot,owner) VALUES(1,?)", [&key])?;
        } else if version != 2 {
            return Err(Error::NewerSchema(version));
        }
        let epoch = Self::binding(&tx, owner)?;
        tx.commit()?;
        Ok(Self(db, epoch))
    }
    pub(super) fn binding(db: &Connection, owner: &Owner) -> Result<u64> {
        let (actual, epoch): (String, u64) =
            db.query_row("SELECT owner,epoch FROM binding WHERE slot=1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?;
        if actual != owner.key()? || epoch == 0 {
            return Err(Error::Conflict);
        }
        Ok(epoch)
    }
    pub fn generation(&self) -> u64 {
        self.1
    }
    pub fn invalidate(self) -> Result<()> {
        if self
            .0
            .execute("UPDATE binding SET epoch=epoch+1 WHERE epoch=?", [self.1])?
            != 1
        {
            return Err(Error::Conflict);
        }
        Ok(())
    }
    fn check(db: &Connection, epoch: u64) -> Result<()> {
        if db.query_row("SELECT epoch FROM binding", [], |r| r.get::<_, u64>(0))? != epoch {
            return Err(Error::Conflict);
        }
        Ok(())
    }
    pub fn read(&self, id: &str) -> Result<Option<Snapshot>> {
        let tx = self.0.unchecked_transaction()?;
        Self::check(&tx, self.1)?;
        let row = tx
            .query_row("SELECT revision,data FROM records WHERE id=?", [id], |r| {
                Ok((r.get(0)?, r.get::<_, String>(1)?))
            })
            .optional()?;
        row.map(|(revision, s)| {
            Ok(Snapshot {
                revision,
                data: serde_json::from_str(&s)?,
            })
        })
        .transpose()
    }
    pub fn receipt(&self, op: &str) -> Result<Option<Receipt>> {
        let tx = self.0.unchecked_transaction()?;
        Self::check(&tx, self.1)?;
        Self::lookup(&tx, op)
    }
    fn lookup(db: &Connection, op: &str) -> Result<Option<Receipt>> {
        Ok(db
            .query_row(
                "SELECT op,id,revision,digest FROM changes WHERE op=?",
                [op],
                |r| {
                    Ok(Receipt {
                        operation: r.get(0)?,
                        entity: r.get(1)?,
                        revision: r.get(2)?,
                        digest: r.get(3)?,
                    })
                },
            )
            .optional()?)
    }
    pub fn cursor(&self, stream: &str) -> Result<Option<String>> {
        let tx = self.0.unchecked_transaction()?;
        Self::check(&tx, self.1)?;
        Ok(tx
            .query_row(
                "SELECT position FROM cursors WHERE stream=?",
                [stream],
                |r| r.get(0),
            )
            .optional()?)
    }
    pub fn pending(&self) -> Result<Vec<(String, Option<Value>, Option<Value>)>> {
        let tx = self.0.unchecked_transaction()?;
        Self::check(&tx, self.1)?;
        let mut stmt = tx.prepare("SELECT op,envelope,derived FROM work ORDER BY rowid")?;
        let mut rows = stmt.query([])?;
        let mut result = vec![];
        while let Some(r) = rows.next()? {
            let parse = |i: usize| -> Result<Option<Value>> {
                Ok(r.get::<_, Option<String>>(i)?
                    .map(|s| serde_json::from_str(&s))
                    .transpose()?)
            };
            result.push((r.get(0)?, parse(1)?, parse(2)?));
        }
        Ok(result)
    }
    pub fn acknowledge(&mut self, receipt: &Receipt) -> Result<()> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        Self::check(&tx, self.1)?;
        if Self::lookup(&tx, &receipt.operation)?.as_ref() != Some(receipt) {
            return Err(Error::Conflict);
        }
        tx.execute("DELETE FROM work WHERE op=?", [&receipt.operation])?;
        tx.commit()?;
        Ok(())
    }
    pub fn commit(&mut self, m: &Mutation) -> Result<Receipt> {
        if m.operation.trim().is_empty()
            || m.entity.trim().is_empty()
            || !m.value.is_object()
            || m.expected >= (1 << 53) - 1
        {
            return Err(Error::InvalidDocument);
        }
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        Self::check(&tx, self.1)?;
        let owner: String =
            tx.query_row("SELECT owner FROM binding WHERE slot=1", [], |r| r.get(0))?;
        let digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&(owner, m))?));
        if let Some(old) = Self::lookup(&tx, &m.operation)? {
            return if old.digest == digest {
                Ok(old)
            } else {
                Err(Error::Conflict)
            };
        }
        let rev: u64 = tx
            .query_row(
                "SELECT revision FROM records WHERE id=?",
                [&m.entity],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(0);
        if rev != m.expected {
            return Err(Error::Conflict);
        }
        let next = rev + 1;
        tx.execute("INSERT INTO records VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET revision=?2,data=?3",params![m.entity,next,m.value.to_string()])?;
        tx.execute(
            "INSERT INTO changes VALUES(?,?,?,?)",
            params![m.operation, m.entity, next, digest],
        )?;
        if m.envelope.is_some() || m.derived.is_some() {
            tx.execute(
                "INSERT INTO work VALUES(?,?,?)",
                params![
                    m.operation,
                    m.envelope.as_ref().map(Value::to_string),
                    m.derived.as_ref().map(Value::to_string)
                ],
            )?;
        }
        if let Some((stream, pos)) = &m.cursor {
            tx.execute(
                "INSERT INTO cursors VALUES(?1,?2) ON CONFLICT(stream) DO UPDATE SET position=?2",
                [stream, pos],
            )?;
        }
        tx.commit()?;
        Ok(Receipt {
            operation: m.operation.clone(),
            entity: m.entity.clone(),
            revision: next,
            digest,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn owner_atomic_replay() {
        let d = tempfile::tempdir().unwrap();
        let a = Owner {
            project: "test".into(),
            uid: "a".into(),
            workspace: "one".into(),
        };
        let b = Owner {
            uid: "b".into(),
            ..a.clone()
        };
        let open = || Repository::open(d.path(), &a).unwrap();
        let mut db = open();
        let mut m = Mutation {
            operation: "op".into(),
            entity: "task:1".into(),
            expected: 0,
            value: json!({"name":"පාඩම"}),
            envelope: Some(json!({"id":1})),
            derived: Some(json!({"alarm":true})),
            cursor: Some(("sync".into(), "1".into())),
        };
        let r = db.commit(&m).unwrap();
        drop(db);
        let mut db = open();
        assert_eq!(db.commit(&m).unwrap(), r);
        assert_eq!(db.pending().unwrap().len(), 1);
        assert!(Repository::at(&a.path(d.path()).unwrap(), &b).is_err());
        assert!(Repository::open(d.path(), &b)
            .unwrap()
            .read(&m.entity)
            .unwrap()
            .is_none());
        m.value = json!({"name":"second"});
        assert!(db.commit(&m).is_err());
        m.operation = "next".into();
        assert!(db.commit(&m).is_err());
        m.expected = 1;
        m.cursor = Some(("sync".into(), "2".into()));
        db.0.execute_batch("CREATE TEMP TRIGGER fail BEFORE INSERT ON cursors BEGIN SELECT RAISE(ABORT,'full'); END;").unwrap();
        assert!(db.commit(&m).is_err());
        assert_eq!(db.read(&m.entity).unwrap().unwrap().revision, 1);
        assert_eq!(db.cursor("sync").unwrap().unwrap(), "1");
        assert!(db.receipt("next").unwrap().is_none());
        db.acknowledge(&r).unwrap();
        assert!(open().pending().unwrap().is_empty());
        assert_eq!(open().receipt("op").unwrap(), Some(r));
        let mut stale = open();
        db.invalidate().unwrap();
        assert!(stale.commit(&m).is_err());
        assert!(stale.read(&m.entity).is_err());
        assert_eq!(open().generation(), 2);
    }
}
