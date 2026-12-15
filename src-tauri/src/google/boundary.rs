//! Native session boundary. E owns command registration. One instance per app.
//! Only trusted native code supplies the enrollment, root, and OAuth result.
use super::identity::Verified;
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use studyflow_storage::{
    account::{Mutation, Owner, Repository},
    recovery,
};
use studyflow_storage::{
    enrollment::{Enrollment, EnrollmentRegistry},
    restore,
};
use studyflow_sync_keys::{
    KeyError, RegisteredWorkspaceDevice, ReservedWorkspaceMembership, VerifiedWindowsEnrollment,
    VerifiedWorkspaceDevice, VerifiedWorkspaceMembership, WorkspaceOpening,
};
use studyflow_storage::enrollment::EnrollmentKind;
use uuid::Uuid;

const LOCKED: &str = "Session locked. Reopen with the verified owner.";
const RECOVER: &str = "Local store unavailable. Keep the recovery copy.";
pub trait Vault {
    fn remember(&self, o: &Owner, device: &str, proof: &Verified) -> Result<(), String>;
    fn trusted(&self, o: &Owner, device: &str) -> Result<Option<String>, String>;
    fn forget(&self, o: &Owner, device: &str) -> Result<(), String>;
}
#[cfg(windows)]
pub struct WindowsVault;
#[cfg(windows)]
impl Vault for WindowsVault {
    fn remember(&self, o: &Owner, d: &str, p: &Verified) -> Result<(), String> {
        use crate::credentials::scoped::Slot;
        Slot::Firebase.store(o, d, &p.refresh)?;
        if let Err(err) = Slot::Unlock.store(o, d, &p.google_sub) {
            Slot::Firebase.forget(o, d)?;
            return Err(err);
        }
        Ok(())
    }
    fn trusted(&self, o: &Owner, d: &str) -> Result<Option<String>, String> {
        crate::credentials::scoped::Slot::Unlock.load(o, d)
    }
    fn forget(&self, o: &Owner, d: &str) -> Result<(), String> {
        use crate::credentials::scoped::Slot;
        let first = Slot::Unlock.forget(o, d);
        first.and(Slot::Firebase.forget(o, d))
    }
}
struct Active {
    owner: Owner,
    vault_owner: Owner,
    device: String,
    sub: String,
    handle: String,
    db: Repository,
    root: std::path::PathBuf,
    database: std::path::PathBuf,
    stage: Option<(String, restore::Staged, bool)>,
    enrollment: Option<VerifiedWindowsEnrollment>,
    paused: bool,
    online_until: u64,
    calendar_until: u64,
}
#[derive(Default)]
enum State {
    #[default]
    Closed,
    Opening(String),
    Ready(Active),
    Recovery,
}
#[derive(Default)]
pub struct Boundary(Mutex<State>);
fn now() -> Result<u64, String> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| LOCKED)?
        .as_millis() as u64)
}
impl Boundary {
    pub fn begin(&self) -> Result<String, String> {
        let mut state = self.0.lock().map_err(|_| LOCKED)?;
        if !matches!(*state, State::Closed) {
            return Err(LOCKED.into());
        }
        let id = Uuid::new_v4().to_string();
        *state = State::Opening(id.clone());
        Ok(id)
    }
    pub fn cancel(&self, id: &str) {
        if let Ok(mut state) = self.0.lock() {
            if matches!(&*state,State::Opening(k) if k==id) {
                *state = State::Closed;
            }
        }
    }
    /// Resolve only after verified_login. An enrollment by itself does not unlock a store.
    pub fn enroll(
        &self,
        attempt: &str,
        root: &Path,
        proof: &Verified,
    ) -> Result<Enrollment, String> {
        let state = self.0.lock().map_err(|_| LOCKED)?;
        if !matches!(&*state,State::Opening(k) if k==attempt) || proof.until_ms <= now()? {
            return Err(LOCKED.into());
        }
        EnrollmentRegistry::open(root)
            .map_err(|_| RECOVER)?
            .enroll_local(&proof.project, &proof.uid, &proof.google_sub)
            .map_err(|_| LOCKED.into())
    }
    // These typed capabilities come from the native authority verifier only.
    // Epoch readers must inspect current trusted state without making network calls.
    pub fn reserve_workspace<'a>(
        &self,
        attempt: &str,
        root: &Path,
        proof: &Verified,
        workspace: &str,
        membership: VerifiedWorkspaceMembership<'a>,
        current_epoch: impl Fn() -> Option<u64>,
    ) -> Result<ReservedWorkspaceMembership<'a>, String> {
        let state = self.0.lock().map_err(|_| LOCKED)?;
        if !matches!(&*state, State::Opening(id) if id == attempt) {
            return Err(LOCKED.into());
        }
        let opening = WorkspaceOpening {
            attempt, project: &proof.project, uid: &proof.uid, workspace,
            google_sub: &proof.google_sub, login_until_ms: proof.until_ms,
        };
        let mut registry = EnrollmentRegistry::open(root).map_err(|_| RECOVER)?;
        membership.reserve_with(&opening, now()?, |verified, fence| {
            let owner = Owner {
                project: verified.project.into(), uid: verified.uid.into(),
                workspace: verified.workspace.into(),
            };
            let row = registry.reserve_known_workspace(&owner, verified.google_sub, || {
                matches!(&*state, State::Opening(id) if id == verified.attempt)
                    && current_epoch().is_some_and(|epoch|
                        now().is_ok_and(|time| fence.allows(epoch, time)))
            }).map_err(|_| KeyError::Enrollment)?;
            if row.kind != EnrollmentKind::VerifiedWorkspace {
                return Err(KeyError::Enrollment);
            }
            Ok(RegisteredWorkspaceDevice {
                project: row.owner.project, uid: row.owner.uid, workspace: row.owner.workspace,
                device_id: row.device,
            })
        }).map_err(|_| LOCKED.into())
    }

    pub fn open_issued(
        &self,
        attempt: &str,
        root: &Path,
        proof: &Verified,
        issued: VerifiedWorkspaceDevice<'_>,
        current_epoch: impl FnOnce() -> Option<u64>,
        vault: &impl Vault,
    ) -> Result<Value, String> {
        let registered = issued.registered();
        let owner = Owner {
            project: registered.project.clone(), uid: registered.uid.clone(),
            workspace: registered.workspace.clone(),
        };
        let device = registered.device_id.clone();
        let result = self.finish_with_primary(
            attempt, root, owner, device, Some(proof), vault, None,
            |owner, device| {
                EnrollmentRegistry::open(root).map_err(|_| RECOVER)?
                    .verify_kind(owner, device, &proof.google_sub, EnrollmentKind::VerifiedWorkspace)
                    .map_err(|_| LOCKED)?;
                let opening = WorkspaceOpening {
                    attempt, project: &proof.project, uid: &proof.uid, workspace: &owner.workspace,
                    google_sub: &proof.google_sub, login_until_ms: proof.until_ms,
                };
                issued.authorize_opening(&opening, current_epoch().ok_or(LOCKED)?, now()?)
                    .map(Some).map_err(|_| LOCKED.into())
            },
        );
        if result.is_err() {
            self.cancel(attempt);
        }
        result
    }

    pub fn open_enrolled(
        &self,
        attempt: &str,
        root: &Path,
        owner: Owner,
        device: String,
        proof: Option<&Verified>,
        vault: &impl Vault,
    ) -> Result<Value, String> {
        let result = (|| {
            let subject = match proof {
                Some(p) => p.google_sub.clone(),
                None => vault.trusted(&owner, &device)?.ok_or(LOCKED)?,
            };
            EnrollmentRegistry::open(root)
                .map_err(|_| RECOVER)?
                .verify_offline(&owner, &device, &subject)
                .map_err(|_| LOCKED)?;
            self.finish(attempt, root, owner, device, proof, vault)
        })();
        if result.is_err() {
            self.cancel(attempt)
        }
        result
    }
    /// Enter a separately restored workspace only from the enrolled owner's
    /// unlocked device. No new trust record or cloud grant is created.
    pub fn open_restored(
        &self,
        attempt: &str,
        root: &Path,
        primary: &Owner,
        device: &str,
        id: &str,
        vault: &impl Vault,
    ) -> Result<Value, String> {
        let result = (|| {
            let subject = vault.trusted(primary, device)?.ok_or(LOCKED)?;
            EnrollmentRegistry::open(root)
                .map_err(|_| RECOVER)?
                .verify_offline(primary, device, &subject)
                .map_err(|_| LOCKED)?;
            if !id.starts_with("restore-") || id == primary.workspace {
                return Err(LOCKED.into());
            }
            let owner = Owner {
                workspace: id.to_string(),
                ..primary.clone()
            };
            if !owner.path(root).map_err(|_| RECOVER)?.is_file() {
                return Err(RECOVER.into());
            }
            let db = Repository::open(root, &owner).map_err(|_| RECOVER)?;
            if db.read("portable_restore").map_err(|_| RECOVER)?.is_none() {
                return Err(RECOVER.into());
            }
            drop(db);
            self.finish_with_primary(
                attempt,
                root,
                owner,
                device.into(),
                None,
                vault,
                Some((primary.clone(), subject)),
                |_, _| Ok(None),
            )
        })();
        if result.is_err() {
            self.cancel(attempt)
        }
        result
    }
    // Internal final step only. Production callers must use open_enrolled.
    fn finish(
        &self,
        id: &str,
        root: &Path,
        owner: Owner,
        device: String,
        proof: Option<&Verified>,
        vault: &impl Vault,
    ) -> Result<Value, String> {
        self.finish_with_primary(id, root, owner, device, proof, vault, None, |_, _| Ok(None))
    }
    fn finish_with_primary(
        &self,
        id: &str,
        root: &Path,
        owner: Owner,
        device: String,
        proof: Option<&Verified>,
        vault: &impl Vault,
        primary: Option<(Owner, String)>,
        authorize: impl FnOnce(&Owner, &str) -> Result<Option<VerifiedWindowsEnrollment>, String>,
    ) -> Result<Value, String> {
        let mut state = self.0.lock().map_err(|_| LOCKED)?;
        if !matches!(&*state,State::Opening(k) if k==id) {
            return Err(LOCKED.into());
        }
        *state = State::Closed;
        if device.trim().is_empty() {
            return Err(LOCKED.into());
        }
        if let Some(p) = proof {
            if p.until_ms <= now()? {
                return Err(LOCKED.into());
            }
        }
        let (vault_owner, trusted) = match primary {
            Some((primary, sub)) => (primary, Some(sub)),
            None => (owner.clone(), vault.trusted(&owner, &device)?),
        };
        let sub = match proof {
            Some(p)
                if p.project == owner.project
                    && p.uid == owner.uid
                    && !p.google_sub.is_empty()
                    && trusted.as_ref().is_none_or(|t| t == &p.google_sub) =>
            {
                p.google_sub.clone()
            }
            None => trusted.filter(|s| !s.is_empty()).ok_or(LOCKED)?,
            _ => return Err(LOCKED.into()),
        };
        let dir = match recovery::selection_state(root, &owner).map_err(|_| RECOVER)? {
            recovery::Selection::Active(dir) => dir,
            recovery::Selection::Unselected => root.to_owned(),
            recovery::Selection::RolledBack => return Err(RECOVER.into()),
        };
        if proof.is_none() && !owner.path(&dir).map_err(|_| LOCKED)?.is_file() {
            return Err(RECOVER.into());
        }
        let enrollment = authorize(&owner, &device)?;
        let db = Repository::open(&dir, &owner).map_err(|_| RECOVER)?;
        if let Some(p) = proof {
            vault.remember(&owner, &device, p)?;
        }
        let handle = Uuid::new_v4().to_string();
        let result = json!({"project":owner.project,"uid":owner.uid,"workspace":owner.workspace,"device":device,"googleSub":sub,"handle":handle,"generation":db.generation(),"online":proof.is_some()});
        let database = owner.path(&dir).map_err(|_| RECOVER)?;
        *state = State::Ready(Active {
            vault_owner,
            root: root.to_owned(),
            database,
            stage: None,
            owner,
            device,
            sub,
            handle,
            db,
            enrollment,
            paused: false,
            online_until: proof.map_or(0, |p| p.until_ms),
            calendar_until: 0,
        });
        Ok(result)
    }
    fn with<T>(
        &self,
        handle: &str,
        f: impl FnOnce(&mut Active) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut state = self.0.lock().map_err(|_| LOCKED)?;
        match &mut *state {
            State::Ready(a) if a.handle == handle => f(a),
            _ => Err(LOCKED.into()),
        }
    }
    pub fn read(&self, h: &str, entity: &str) -> Result<Value, String> {
        self.with(h, |a| Ok(json!(a.db.read(entity).map_err(|_| RECOVER)?)))
    }
    // E prepares the mutation in native code. Do not expose unrestricted outbox IPC.
    pub fn commit(&self, h: &str, m: &Mutation) -> Result<Value, String> {
        self.with(h, |a| {
            if let Some(op) = &m.envelope {
                if op["ownerUid"] != a.owner.uid
                    || op["workspaceId"] != a.owner.workspace
                    || op["deviceId"] != a.device
                    || op["operationId"] != m.operation
                {
                    return Err(LOCKED.into());
                }
            }
            let r =
                a.db.commit(m)
                    .map_err(|_| "Write rejected. Check revision and storage.")?;
            if a.db.receipt(&r.operation).map_err(|_| RECOVER)?.as_ref() != Some(&r) {
                return Err(RECOVER.into());
            }
            Ok(json!(r))
        })
    }

    pub fn replica_read(&self, h: &str) -> Result<Value, String> {
        self.with(h, |a| {
            let enrolled = a.enrollment.as_ref().ok_or(LOCKED)?;
            if a.paused || a.stage.is_some() || enrolled.credential().expires_at <= now()? {
                return Err(LOCKED.into());
            }
            let row = studyflow_sync_store::read_bound(&a.db, &a.owner, &a.device)
                .map_err(|_| RECOVER)?;
            Ok(json!(row))
        })
    }

    pub fn replica_commit(
        &self, h: &str, expected: u64, operation: String, value: Value,
    ) -> Result<Value, String> {
        self.with(h, |a| {
            let enrolled = a.enrollment.as_ref().ok_or(LOCKED)?;
            if a.paused || a.stage.is_some() || enrolled.credential().expires_at <= now()? {
                return Err(LOCKED.into());
            }
            let receipt = studyflow_sync_store::commit_bound(
                &mut a.db, &a.owner, &a.device, expected, operation, value,
            ).map_err(|_| "Replica write rejected. Check owner, revision and storage.")?;
            Ok(json!(receipt))
        })
    }

    pub fn document_load(&self, h: &str, document: &str) -> Result<Value, String> {
        if !matches!(
            document,
            "workspace" | "assistant_usage" | "assistant_history"
        ) {
            return Err(LOCKED.into());
        }
        self.read(h, document)
    }
    pub fn document_save(
        &self,
        h: &str,
        document: &str,
        expected: u64,
        data: Value,
        operation: &str,
    ) -> Result<u64, String> {
        if !matches!(
            document,
            "workspace" | "assistant_usage" | "assistant_history"
        ) || Uuid::parse_str(operation).is_err()
        {
            return Err(LOCKED.into());
        }
        if document == "workspace" {
            let (owner, _, sub) = self.calendar_context(h)?;
            let account = &data["preferences"]["googleAccount"];
            let queue = &data["nativeCalendarSync"];
            let key = json!([owner.project, owner.uid, owner.workspace]).to_string();
            if (!account.is_null() && account["id"] != sub)
                || (!queue.is_null()
                    && (queue["ownerKey"] != key
                        || queue["workspaceId"] != owner.workspace
                        || (!queue["activeAccountSub"].is_null()
                            && queue["activeAccountSub"] != sub)))
            {
                return Err(LOCKED.into());
            }
        }
        let receipt = self.commit(
            h,
            &Mutation {
                entity: document.into(),
                operation: format!("document:{operation}"),
                expected,
                value: data,
                envelope: None,
                derived: None,
                cursor: None,
            },
        )?;
        receipt["revision"].as_u64().ok_or_else(|| RECOVER.into())
    }
    pub fn workspace_current(&self, h: &str) -> Result<Value, String> {
        self.with(h, |a| {
            let row = a.db.read("workspace").map_err(|_| RECOVER)?;
            let (revision, snapshot) = row.map(|v| (v.revision, v.data)).unwrap_or((0, json!({})));
            let hash = restore::snapshot_hash(&snapshot).map_err(|_| RECOVER)?;
            Ok(json!({"snapshot":snapshot,"revision":revision,"snapshotHash":hash}))
        })
    }
    pub fn restore_stage(
        &self,
        h: &str,
        snapshot: Value,
        time_zone: String,
    ) -> Result<String, String> {
        self.with(h, |a| {
            if a.stage.is_some() {
                return Err("Finish the existing restore first.".into());
            }
            let staged =
                restore::stage(&a.root, &a.owner, snapshot, time_zone).map_err(|_| RECOVER)?;
            let id = Uuid::new_v4().to_string();
            a.stage = Some((id.clone(), staged, false));
            Ok(id)
        })
    }
    pub fn restore_reopen(&self, h: &str, id: &str) -> Result<Value, String> {
        self.with(h, |a| {
            let (_, stage, verified) = a
                .stage
                .as_mut()
                .filter(|(key, _, _)| key == id)
                .ok_or(LOCKED)?;
            let row = stage.reopen().map_err(|_| RECOVER)?;
            *verified = true;
            Ok(json!(row))
        })
    }
    pub fn restore_publish(
        &self,
        h: &str,
        id: &str,
        revision: u64,
        snapshot_hash: &str,
    ) -> Result<Value, String> {
        self.with(h, |a| {
            if !a
                .stage
                .as_ref()
                .is_some_and(|(key, _, verified)| key == id && *verified)
            {
                return Err(LOCKED.into());
            }
            let (_, stage, _) = a.stage.take().ok_or(LOCKED)?;
            let result = stage
                .publish(
                    &a.database,
                    &a.owner,
                    a.db.generation(),
                    revision,
                    snapshot_hash,
                )
                .map_err(|_| RECOVER)?;
            Ok(json!(result))
        })
    }
    pub fn restore_discard(&self, h: &str, id: &str) -> Result<(), String> {
        self.with(h, |a| {
            if a.stage.as_ref().is_some_and(|(key, _, _)| key == id) {
                a.stage = None;
            }
            Ok(())
        })
    }
    pub fn with_calendar_context<T>(
        &self,
        h: &str,
        f: impl FnOnce(&Owner, &str, &str) -> Result<T, String>,
    ) -> Result<T, String> {
        self.with(h, |a| f(&a.owner, &a.device, &a.sub))
    }
    pub fn calendar_context(&self, h: &str) -> Result<(Owner, String, String), String> {
        self.with(h, |a| {
            Ok((a.owner.clone(), a.device.clone(), a.sub.clone()))
        })
    }
    pub fn clear_calendar(&self, h: &str) -> Result<(), String> {
        self.with(h, |a| {
            a.calendar_until = 0;
            Ok(())
        })
    }
    pub fn expected_google_sub(&self, h: &str) -> Result<String, String> {
        self.with(h, |a| {
            if a.online_until > now()? {
                Ok(a.sub.clone())
            } else {
                Err(LOCKED.into())
            }
        })
    }
    // Pass the direct response of google_calendar_connect, never renderer input.
    pub fn bind_calendar(&self, h: &str, result: &Value) -> Result<Value, String> {
        self.with(h,|a|{
 a.calendar_until=0;
 if a.online_until<=now()?||result["accountSub"]!=a.sub||result["grantedScopes"]!=json!([super::CALENDAR_APP_CREATED_SCOPE]){return Err(LOCKED.into())}
 let expires=result["expiresAtMs"].as_u64().ok_or(LOCKED)?.min(a.online_until);
 if expires<=now()?{return Err(LOCKED.into())}
 a.calendar_until=expires;
 Ok(json!({"project":a.owner.project,"uid":a.owner.uid,"workspace":a.owner.workspace,"service":"calendar","subject":a.sub,"expires":expires}))
 })
    }
    pub fn check_calendar(&self, h: &str, sub: &str) -> Result<(), String> {
        self.with(h, |a| {
            if a.online_until > now()? && a.sub == sub && a.calendar_until > now()? {
                Ok(())
            } else {
                Err(LOCKED.into())
            }
        })
    }
    pub fn pause(&self, h: &str) -> Result<(), String> {
        self.with(h, |a| {
            a.paused = true;
            a.online_until = 0;
            a.calendar_until = 0;
            Ok(())
        })
    }
    pub fn leave(&self, h: &str, vault: &impl Vault, sign_out: bool) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| LOCKED)?;
        if !matches!(&*state,State::Ready(a) if a.handle==h) {
            return Err(LOCKED.into());
        }
        if let State::Ready(a) = std::mem::replace(&mut *state, State::Recovery) {
            let clear = if sign_out {
                vault.forget(&a.vault_owner, &a.device)
            } else {
                Ok(())
            };
            a.db.invalidate().map_err(|_| RECOVER)?;
            clear?;
            *state = State::Closed;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, collections::HashMap};
    #[derive(Default)]
    struct Memory(RefCell<HashMap<(String, String), String>>);
    impl Vault for Memory {
        fn remember(&self, o: &Owner, d: &str, p: &Verified) -> Result<(), String> {
            self.0
                .borrow_mut()
                .insert((o.key().unwrap(), d.into()), p.google_sub.clone());
            Ok(())
        }
        fn trusted(&self, o: &Owner, d: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(&(o.key().unwrap(), d.into())).cloned())
        }
        fn forget(&self, o: &Owner, d: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(&(o.key().unwrap(), d.into()));
            Ok(())
        }
    }
    #[test]
    fn switch_with_private_sqlite() -> Result<(), String> {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let vault = Memory::default();
        let state = Boundary::default();
        let owner = |uid: &str| Owner {
            project: "demo".into(),
            uid: uid.into(),
            workspace: "one".into(),
        };
        let proof = |uid: &str| Verified {
            until_ms: now().unwrap() + 60_000,
            project: "demo".into(),
            uid: uid.into(),
            google_sub: format!("sub-{uid}"),
            refresh: "unused".into(),
        };
        let start = |uid: &str, verified: Option<&Verified>| {
            state.finish(
                &state.begin()?,
                &root,
                owner(uid),
                "pc".into(),
                verified,
                &vault,
            )
        };
        let cancelled = state.begin()?;
        state.cancel(&cancelled);
        assert!(state
            .finish(
                &cancelled,
                &root,
                owner("a"),
                "pc".into(),
                Some(&proof("a")),
                &vault
            )
            .is_err());
        assert!(start("a", Some(&proof("b"))).is_err());
        let a = start("a", Some(&proof("a")))?;
        let h = a["handle"].as_str().unwrap();
        assert!(state.replica_read(h).is_err());
        assert!(state.replica_commit(h, 0, "sync:local".into(), json!({})).is_err());
        let op = Mutation {
            entity: "focus".into(),
            operation: "one".into(),
            value: json!({"draft":"a"}),
            expected: 0,
            envelope: None,
            derived: None,
            cursor: None,
        };
        assert_eq!(state.commit(h, &op)?, state.commit(h, &op)?);
        let grant = |sub: &str| json!({"accountSub":sub,"grantedScopes":[super::super::CALENDAR_APP_CREATED_SCOPE],"expiresAtMs":now().unwrap()+5000});
        assert!(state.bind_calendar(h, &grant("sub-b")).is_err());
        state.bind_calendar(h, &grant("sub-a"))?;
        state.check_calendar(h, "sub-a")?;
        let current = state.workspace_current(h)?;
        assert_eq!(current["revision"], 0);
        let sample =
            json!({"subjects":[],"tasks":[],"sessions":[],"goals":[],"removedOccurrences":[]});
        let stage = state.restore_stage(h, sample.clone(), "Asia/Colombo".into())?;
        let digest = current["snapshotHash"].as_str().unwrap();
        assert!(state.restore_publish(h, &stage, 0, digest).is_err());
        assert_eq!(state.restore_reopen(h, &stage)?["snapshot"], sample);
        let published = state.restore_publish(h, &stage, 0, digest)?;
        assert_ne!(published["workspaceId"], "one");
        assert_eq!(state.workspace_current(h)?, current);
        assert!(state.restore_publish(h, &stage, 0, digest).is_err());
        state.clear_calendar(h)?;
        assert!(state.check_calendar(h, "sub-a").is_err());
        state.leave(h, &vault, false)?;
        let b = start("b", Some(&proof("b")))?;
        let hb = b["handle"].as_str().unwrap();
        assert!(state.read(hb, "focus")?.is_null());
        assert!(state.commit(h, &op).is_err());
        assert!(state.check_calendar(h, "sub-a").is_err());
        state.leave(hb, &vault, true)?;
        assert!(start("b", None).is_err());
        let again = start("a", None)?;
        let new = again["handle"].as_str().unwrap();
        assert_ne!(h, new);
        assert_eq!(again["generation"], 2);
        assert_eq!(state.read(new, "focus")?["data"]["draft"], "a");
        assert!(state.bind_calendar(new, &grant("sub-a")).is_err());
        state.leave(new, &vault, true)?;
        assert!(start("a", None).is_err());
        use studyflow_storage::{Document, Storage};
        let src = root.join("v1.sqlite");
        Storage::open(&src)
            .unwrap()
            .save(
                Document::Workspace,
                0,
                &json!({"subjects":[],"tasks":[],"sessions":[]}),
            )
            .unwrap();
        let o = owner("migration");
        let plan = recovery::preview(&src, &o, &[]).unwrap();
        let dir = recovery::stage(&root, &src, &o, None, &plan, &[])
            .unwrap()
            .activate(&o)
            .unwrap();
        recovery::rollback_with_files(&root, &o, &dir, &[]).unwrap();
        assert!(start("migration", Some(&proof("migration"))).is_err());
        assert!(!o.path(&root).unwrap().exists());
        let attempt = state.begin()?;
        let verified = proof("enrolled");
        let e = state.enroll(&attempt, &root, &verified)?;
        let opened = state.open_enrolled(
            &attempt,
            &root,
            e.owner.clone(),
            e.device.clone(),
            Some(&verified),
            &vault,
        )?;
        let token = opened["handle"].as_str().unwrap();
        let operation = Uuid::new_v4().to_string();
        assert!(state
            .document_save(
                token,
                "workspace",
                0,
                json!({"preferences":{"googleAccount":{"id":"other"}}}),
                &operation
            )
            .is_err());
        for _ in 0..2 {
            assert_eq!(
                state.document_save(
                    token,
                    "assistant_history",
                    0,
                    json!({"draft":"only A"}),
                    &operation
                )?,
                1
            );
        }
        state.leave(token, &vault, false)?;
        let reopened = state.open_enrolled(
            &state.begin()?,
            &root,
            e.owner.clone(),
            e.device.clone(),
            None,
            &vault,
        )?;
        let token = reopened["handle"].as_str().unwrap();
        assert_eq!(
            state.document_load(token, "assistant_history")?["data"]["draft"],
            "only A"
        );
        state.leave(token, &vault, false)?;
        let a = state.open_enrolled(
            &state.begin()?,
            &root,
            e.owner.clone(),
            e.device.clone(),
            None,
            &vault,
        )?;
        let h = a["handle"].as_str().unwrap();
        let stage = state.restore_stage(h, sample.clone(), "Asia/Colombo".into())?;
        state.restore_reopen(h, &stage)?;
        let copy = state.restore_publish(h, &stage, 0, digest)?;
        state.leave(h, &vault, false)?;
        let alternate = state.open_restored(
            &state.begin()?,
            &root,
            &e.owner,
            &e.device,
            copy["workspaceId"].as_str().unwrap(),
            &vault,
        )?;
        let token = alternate["handle"].as_str().unwrap();
        assert_eq!(state.workspace_current(token)?["snapshot"], sample);
        assert!(state.expected_google_sub(token).is_err());
        state.leave(token, &vault, true)?;
        assert!(state
            .open_enrolled(
                &state.begin()?,
                &root,
                e.owner.clone(),
                e.device.clone(),
                None,
                &vault
            )
            .is_err());
        EnrollmentRegistry::open(&root)
            .unwrap()
            .revoke(&e.owner, &e.device)
            .unwrap();
        assert!(state
            .open_enrolled(&state.begin()?, &root, e.owner, e.device, None, &vault)
            .is_err());
        std::fs::remove_dir_all(root).unwrap();
        Ok(())
    }
}
