//! Open exactly once from native verified session bootstrap. Do not expose
//! paths, owner selection or handle creation through renderer commands.
use serde_json::Value;
use std::path::Path;
use studyflow_storage::{
    account::{Mutation, Owner, Repository},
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
