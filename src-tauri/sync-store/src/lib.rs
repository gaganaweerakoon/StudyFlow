//! Open exactly once from native verified session bootstrap. Do not expose
//! paths, owner selection or handle creation through renderer commands.
use serde_json::Value;
use std::path::Path;
use studyflow_storage::{
    account::{Mutation, Owner, Receipt, Repository},
    Snapshot, StorageError,
};

const KEY: &str = "sync:replica:v1";
pub struct Replica {
    store: Repository,
    owner: Owner,
}

impl Replica {
    pub fn open(root: &Path, owner: &Owner) -> Result<Self, StorageError> {
        Ok(Self {
            store: Repository::open(root, owner)?,
            owner: owner.clone(),
        })
    }

    // Content validation also runs in the shared protocol. Enforce the tenant
    // independently in native code, including pending and remote operations.
    pub fn validate_owned(owner: &Owner, state: &Value) -> Result<(), StorageError> {
        let scope = |v: &Value| v["ownerUid"] == owner.uid && v["workspaceId"] == owner.workspace;
        fn array(v: &Value) -> Result<&Vec<Value>, StorageError> {
            v.as_array().ok_or(StorageError::InvalidDocument)
        }
        let journal = &state["journal"];
        if state["project"] != owner.project
            || state["version"] != 1
            || !scope(journal)
            || !array(&journal["changes"])?.iter().all(scope)
            || !array(&state["local"])?
                .iter()
                .all(|row| scope(&row["operation"]))
        {
            return Err(StorageError::InvalidDocument);
        }
        for route in array(&state["routes"])? {
            let entries = array(&route["entries"])?;
            if route["cursor"].as_u64() != Some(entries.len() as u64)
                || !entries
                    .iter()
                    .enumerate()
                    .all(|(i, e)| e["sequence"] == i + 1 && scope(&e["operation"]))
            {
                return Err(StorageError::InvalidDocument);
            }
        }
        if let Some(logs) = state.get("pairJournals") {
            let mut pairs = std::collections::HashSet::new();
            for log in array(logs)? {
                let bound = &log["data"];
                let pair = bound["pairId"]
                    .as_str()
                    .ok_or(StorageError::InvalidDocument)?;
                let entries = array(&bound["entries"])?;
                if !scope(bound)
                    || bound["project"] != owner.project
                    || bound["version"] != 1
                    || pair.is_empty()
                    || !pairs.insert(pair)
                    || entries.len() > 128
                    || !entries.iter().enumerate().all(|(i, e)| {
                        let op = &e["operation"];
                        e["sequence"] == i + 1
                            && scope(op)
                            && op["deviceId"].is_string()
                            && (op["deviceId"] == bound["hostDevice"]
                                || op["deviceId"] == bound["peerDevice"])
                    })
                {
                    return Err(StorageError::InvalidDocument);
                }
            }
        }
        for review in array(&state["reviews"])? {
            if !array(&review["drafts"])?.iter().all(scope) {
                return Err(StorageError::InvalidDocument);
            }
        }
        Ok(())
    }

    pub fn read(&self) -> Result<Option<Snapshot>, StorageError> {
        let result = self.store.read(KEY)?;
        if let Some(snapshot) = &result {
            Self::validate_owned(&self.owner, &snapshot.data)?;
        }
        Ok(result)
    }

    pub fn save(&mut self, expected: u64, nonce: &str, value: Value) -> Result<u64, StorageError> {
        if nonce.is_empty() || nonce.len() > 128 {
            return Err(StorageError::InvalidDocument);
        }
        Self::validate_owned(&self.owner, &value)?;
        let receipt = self.store.commit(&Mutation {
            operation: format!("sync:{nonce}"),
            entity: KEY.into(),
            expected,
            value,
            envelope: None,
            derived: None,
            cursor: None,
        })?;
        Ok(receipt.revision)
    }

    pub fn close(self) -> Result<(), StorageError> {
        self.store.invalidate()
    }
}

// Share the verified workspace handle and its invalidation boundary.
fn check_device(owner: &Owner, device: &str, state: &Value) -> Result<(), StorageError> {
    Replica::validate_owned(owner, state)?;
    if device.is_empty()
        || state["local"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["operation"]["deviceId"] != device)
        || state["pairJournals"]
            .as_array()
            .is_some_and(|logs| logs.iter().any(|log| log["data"]["hostDevice"] != device))
    {
        return Err(StorageError::InvalidDocument);
    }
    Ok(())
}

pub fn read_bound(
    db: &Repository,
    owner: &Owner,
    device: &str,
) -> Result<Option<Snapshot>, StorageError> {
    let row = db.read(KEY)?;
    if let Some(snapshot) = &row {
        check_device(owner, device, &snapshot.data)?;
    }
    Ok(row)
}

pub fn commit_bound(
    db: &mut Repository,
    owner: &Owner,
    device: &str,
    expected: u64,
    operation: String,
    value: Value,
) -> Result<Receipt, StorageError> {
    check_device(owner, device, &value)?;
    let nonce = operation
        .strip_prefix("sync:")
        .ok_or(StorageError::InvalidDocument)?;
    if nonce.is_empty()
        || nonce.len() > 128
        || !nonce
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err(StorageError::InvalidDocument);
    }
    let receipt = db.commit(&Mutation {
        operation,
        entity: KEY.into(),
        expected,
        value,
        envelope: None,
        derived: None,
        cursor: None,
    })?;
    if db.receipt(&receipt.operation)?.as_ref() != Some(&receipt) {
        return Err(StorageError::InvalidDocument);
    }
    Ok(receipt)
}

#[test]
fn bound_replica_uses_live_workspace_and_fences_device_and_generation() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let owner = Owner {
        project: "project".into(),
        uid: "user".into(),
        workspace: "space".into(),
    };
    let mut db = Repository::open(dir.path(), &owner).unwrap();
    let data = json!({"version":1,"project":"project","journal":{"ownerUid":"user","workspaceId":"space","changes":[]},
        "local":[{"operation":{"ownerUid":"user","workspaceId":"space","deviceId":"pc"}}],"routes":[],"reviews":[]});
    let save = |db: &mut Repository, device, op: &str, expected| {
        commit_bound(db, &owner, device, expected, op.into(), data.clone())
    };
    assert!(save(&mut db, "phone", "sync:one", 0).is_err());
    assert!(save(&mut db, "pc", "workspace", 0).is_err());
    assert!(read_bound(&db, &owner, "pc").unwrap().is_none());
    let first = save(&mut db, "pc", "sync:one", 0).unwrap();
    assert_eq!(first, save(&mut db, "pc", "sync:one", 0).unwrap());
    assert!(save(&mut db, "pc", "sync:two", 0).is_err());
    assert!(read_bound(&db, &owner, "phone").is_err());
    Repository::open(dir.path(), &owner)
        .unwrap()
        .invalidate()
        .unwrap();
    let reopened = Repository::open(dir.path(), &owner).unwrap();
    assert!(save(&mut db, "pc", "sync:two", 1).is_err());
    assert_eq!(
        read_bound(&reopened, &owner, "pc").unwrap().unwrap().data,
        data
    );
}

#[test]
fn replay_restart_switch() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let mut owner = Owner {
        project: "demo-studyflow".into(),
        uid: "ownerA".into(),
        workspace: "pilot1".into(),
    };
    let pilot: Value =
        serde_json::from_str(include_str!("../../../contracts/sync/v1/pilot.json")).unwrap();
    let ops = &pilot["operations"];
    let state = json!({"version":1,"project":owner.project,"journal":{"ownerUid":owner.uid,"workspaceId":owner.workspace,
        "changes":[ops["subject"],ops["task"]]},"local":[{"operation":ops["task"]}],"reviews":[],
        "routes":[{"cursor":1,"entries":[{"sequence":1,"operation":ops["subject"]}],"pending":["task"]}]});
    let mut nested = state.clone();
    nested["pairJournals"] = json!([{"revision":1,"data":{"version":1,"project":owner.project,
        "ownerUid":owner.uid,"workspaceId":owner.workspace,"pairId":"pair1","hostDevice":"pc1","peerDevice":"phone1",
        "entries":[{"sequence":1,"operation":ops["subject"]}]}}]);
    Replica::validate_owned(&owner, &nested).unwrap();
    nested["pairJournals"][0]["data"]["entries"][0]["operation"]["ownerUid"] = json!("ownerB");
    assert!(Replica::validate_owned(&owner, &nested).is_err());
    let mut a = Replica::open(dir.path(), &owner).unwrap();
    for pointer in [
        "/journal/ownerUid",
        "/journal/changes/0/ownerUid",
        "/local/0/operation/ownerUid",
        "/routes/0/entries/0/operation/ownerUid",
        "/routes/0/cursor",
        "/project",
    ] {
        let mut wrong = state.clone();
        *wrong.pointer_mut(pointer).unwrap() = json!("ownerB");
        assert!(a.save(0, "bad", wrong).is_err());
        assert!(a.read().unwrap().is_none());
    }
    assert_eq!(a.save(0, "save", state.clone()).unwrap(), 1);
    drop(a);
    let mut a = Replica::open(dir.path(), &owner).unwrap();
    assert_eq!(a.read().unwrap().unwrap().data, state);
    assert_eq!(a.save(0, "save", state.clone()).unwrap(), 1);
    assert!(a.save(0, "stale", state.clone()).is_err());
    let mut delayed = Replica::open(dir.path(), &owner).unwrap();
    a.close().unwrap();
    assert!(delayed.save(1, "late", state).is_err());
    owner.uid = "ownerB".into();
    assert!(Replica::open(dir.path(), &owner)
        .unwrap()
        .read()
        .unwrap()
        .is_none());
}
