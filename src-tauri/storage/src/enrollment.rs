//! Device-local bindings established by trusted native authentication code.
//! Online callers must verify the Firebase identity and Google subject before
//! enrolling. Offline callers must obtain the exact binding from the unlocked
//! platform credential store. This registry neither discovers profiles nor
//! grants cloud authorization.
use super::{account::Owner, StorageError};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};
use std::{fs, io, path::Path};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EnrollmentKind {
    Local,
    VerifiedWorkspace,
}

pub struct Enrollment {
    pub owner: Owner,
    pub device: String,
    pub kind: EnrollmentKind,
}

pub struct EnrollmentRegistry(Connection);

impl EnrollmentRegistry {
    /// Open a registry in the application's private, device-local directory.
    pub fn open(root: &Path) -> Result<Self> {
        let path = root.join("enrollment.sqlite");
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Ok(_) => return Err(StorageError::Conflict.into()),
            Err(error) => return Err(error.into()),
        }
        let mut db = Connection::open(path)?;
        db.pragma_update(None, "synchronous", "FULL")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version = tx.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
        if version == 0 && !tx.prepare("SELECT 1 FROM sqlite_schema")?.exists([])? {
            tx.execute_batch(
                "CREATE TABLE profiles (
                    identity TEXT PRIMARY KEY,
                    subject TEXT NOT NULL UNIQUE,
                    workspace TEXT NOT NULL,
                    device TEXT NOT NULL UNIQUE,
                    known INTEGER NOT NULL CHECK(known IN (0,1)),
                    revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
                    CHECK(workspace <> device)
                 ) STRICT;
                 PRAGMA user_version=1;",
            )?;
        } else if version != 1 {
            return Err(StorageError::NewerSchema(version).into());
        }
        tx.commit()?;
        Ok(Self(db))
    }

    /// Resolve an existing enrollment or generate a new local-only binding for
    /// the verified online identity. Existing workspace IDs are immutable.
    pub fn enroll_local(
        &mut self,
        project: &str,
        uid: &str,
        google_sub: &str,
    ) -> Result<Enrollment> {
        self.enroll(project, uid, google_sub, None, || true)
    }

    /// Register a workspace whose ownership the native caller already verified
    /// through an explicitly authorized enrollment flow. Generates a fresh
    /// local device ID. Conflicts with an existing local or different binding.
    pub fn register_known_workspace(
        &mut self,
        owner: &Owner,
        google_sub: &str,
    ) -> Result<Enrollment> {
        self.reserve_known_workspace(owner, google_sub, || true)
    }

    /// Check current native membership under the write lock, including retries.
    /// A reservation only assigns an ID. Opening requires a separate issuance.
    pub fn reserve_known_workspace(
        &mut self,
        owner: &Owner,
        google_sub: &str,
        authorized: impl Fn() -> bool,
    ) -> Result<Enrollment> {
        owner.key()?;
        self.enroll(
            &owner.project,
            &owner.uid,
            google_sub,
            Some(&owner.workspace),
            authorized,
        )
    }

    fn enroll(
        &mut self,
        project: &str,
        uid: &str,
        google_sub: &str,
        known: Option<&str>,
        authorized: impl Fn() -> bool,
    ) -> Result<Enrollment> {
        let (identity, subject) = claims(project, uid, google_sub)?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !authorized() {
            return Err(StorageError::Conflict.into());
        }
        let prior = tx
            .query_row(
                "SELECT workspace,device,known,revoked,subject FROM profiles WHERE identity=?",
                [&identity],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, bool>(2)?,
                        row.get::<_, bool>(3)?,
                        row.get::<_, String>(4)?,
                    ))
                },
            )
            .optional()?;
        let (workspace, device, kind) =
            if let Some((workspace, device, is_known, revoked, verified_subject)) = prior {
                if revoked
                    || subject != verified_subject
                    || known.is_some_and(|requested| !is_known || requested != workspace)
                {
                    return Err(StorageError::Conflict.into());
                }
                let kind = if is_known {
                    EnrollmentKind::VerifiedWorkspace
                } else {
                    EnrollmentKind::Local
                };
                (workspace, device, kind)
            } else {
                if tx
                    .prepare("SELECT 1 FROM profiles WHERE subject=?")?
                    .exists([&subject])?
                {
                    return Err(StorageError::Conflict.into());
                }
                let (workspace, kind) = match known {
                    Some(workspace) => (workspace.to_owned(), EnrollmentKind::VerifiedWorkspace),
                    None => (random_id(&tx, "w_")?, EnrollmentKind::Local),
                };
                let device = random_id(&tx, "d_")?;
                tx.execute(
                "INSERT INTO profiles(identity,subject,workspace,device,known) VALUES(?,?,?,?,?)",
                params![
                    identity,
                    subject,
                    workspace,
                    device,
                    kind == EnrollmentKind::VerifiedWorkspace
                ],
            )?;
                (workspace, device, kind)
            };
        if !authorized() {
            return Err(StorageError::Conflict.into());
        }
        tx.commit()?;
        Ok(Enrollment {
            owner: Owner {
                project: project.into(),
                uid: uid.into(),
                workspace,
            },
            device,
            kind,
        })
    }

    /// Check only the exact trusted-vault binding. A missing, mismatched, or
    /// revoked binding has the same result and never returns personal data.
    pub fn verify_offline(&self, owner: &Owner, device: &str, google_sub: &str) -> Result<()> {
        self.verify_kind(owner, device, google_sub, EnrollmentKind::Local)
    }

    pub fn verify_kind(
        &self,
        owner: &Owner,
        device: &str,
        google_sub: &str,
        kind: EnrollmentKind,
    ) -> Result<()> {
        owner.key()?;
        let (identity, subject) = claims(&owner.project, &owner.uid, google_sub)?;
        let exists = self.0.prepare(
            "SELECT 1 FROM profiles WHERE identity=? AND workspace=? AND device=? AND subject=? AND revoked=0 AND known=?",
        )?.exists(params![identity, owner.workspace, device, subject,kind==EnrollmentKind::VerifiedWorkspace])?;
        if !exists {
            return Err(StorageError::Conflict.into());
        }
        Ok(())
    }

    /// Persist a verified revocation of this exact local device enrollment.
    /// Replaying a revocation is harmless, and does not clear private data.
    pub fn revoke(&mut self, owner: &Owner, device: &str) -> Result<()> {
        owner.key()?;
        let identity = digest("identity", &owner.project, &owner.uid)?;
        let changed = self.0.execute(
            "UPDATE profiles SET revoked=1 WHERE identity=? AND workspace=? AND device=?",
            params![identity, owner.workspace, device],
        )?;
        if changed != 1 {
            return Err(StorageError::Conflict.into());
        }
        Ok(())
    }
}

fn claims(project: &str, uid: &str, google_sub: &str) -> Result<(String, String)> {
    if [project, uid, google_sub].iter().any(|value| {
        value.is_empty()
            || value.len() > 512
            || value.trim() != *value
            || value.chars().any(char::is_control)
    }) {
        return Err(StorageError::InvalidDocument.into());
    }
    Ok((
        digest("identity", project, uid)?,
        digest("subject", project, google_sub)?,
    ))
}

fn digest(domain: &str, project: &str, id: &str) -> Result<String> {
    let input = serde_json::to_vec(&("studyflow-enrollment-v1", domain, project, id))?;
    Ok(format!("{:x}", Sha256::digest(input)))
}

fn random_id(db: &Connection, prefix: &str) -> Result<String> {
    Ok(
        db.query_row("SELECT ?1 || lower(hex(randomblob(16)))", [prefix], |row| {
            row.get(0)
        })?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_profiles_reject_mismatches_and_device_revocation() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut registry = EnrollmentRegistry::open(root.path())?;
        let a = registry.enroll_local("test-project", "synthetic-a", "synthetic-sub-a")?;
        let b = registry.enroll_local("test-project", "synthetic-b", "synthetic-sub-b")?;
        assert_eq!(a.kind, EnrollmentKind::Local);
        assert!(a.owner.workspace.starts_with("w_") && a.device.starts_with("d_"));
        assert_ne!(a.owner.workspace, b.owner.workspace);
        assert_ne!(a.device, b.device);
        assert!(registry
            .enroll_local("test-project", "synthetic-a", "synthetic-sub-b")
            .is_err());
        assert!(registry
            .enroll_local("test-project", "synthetic-c", "synthetic-sub-a")
            .is_err());
        assert!(registry
            .verify_offline(&a.owner, &b.device, "synthetic-sub-a")
            .is_err());
        assert!(registry
            .verify_offline(&b.owner, &b.device, "synthetic-sub-a")
            .is_err());
        assert!(registry.revoke(&a.owner, &b.device).is_err());
        drop(registry);
        let mut registry = EnrollmentRegistry::open(root.path())?;
        let reopened = registry.enroll_local("test-project", "synthetic-a", "synthetic-sub-a")?;
        assert!(reopened.owner == a.owner);
        assert_eq!(reopened.device, a.device);
        registry.verify_offline(&a.owner, &a.device, "synthetic-sub-a")?;
        registry.revoke(&a.owner, &a.device)?;
        registry.revoke(&a.owner, &a.device)?;
        drop(registry);
        let mut registry = EnrollmentRegistry::open(root.path())?;
        assert!(registry
            .verify_offline(&a.owner, &a.device, "synthetic-sub-a")
            .is_err());
        assert!(registry
            .enroll_local("test-project", "synthetic-a", "synthetic-sub-a")
            .is_err());
        registry.verify_offline(&b.owner, &b.device, "synthetic-sub-b")?;
        let raw = fs::read(root.path().join("enrollment.sqlite"))?;
        let text = String::from_utf8_lossy(&raw);
        assert!(
            !text.contains("synthetic-sub-a")
                && !text.contains("synthetic-a")
                && !text.contains("test-project")
        );
        Ok(())
    }

    #[test]
    fn interrupted_registration_rolls_back_and_never_unlocks_as_local() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut registry = EnrollmentRegistry::open(root.path())?;
        let owner = Owner {
            project: "demo".into(),
            uid: "fixture".into(),
            workspace: "space".into(),
        };
        let valid = std::cell::Cell::new(true);
        assert!(registry
            .reserve_known_workspace(&owner, "sub", || valid.replace(false))
            .is_err());
        assert!(!registry.0.prepare("SELECT 1 FROM profiles")?.exists([])?);
        let device = registry
            .reserve_known_workspace(&owner, "sub", || true)?
            .device;
        assert!(registry
            .reserve_known_workspace(&owner, "sub", || false)
            .is_err());
        assert!(registry.verify_offline(&owner, &device, "sub").is_err());
        registry.verify_kind(&owner, &device, "sub", EnrollmentKind::VerifiedWorkspace)?;
        registry.revoke(&owner, &device)?;
        assert!(registry
            .verify_kind(&owner, &device, "sub", EnrollmentKind::VerifiedWorkspace)
            .is_err());
        Ok(())
    }

    #[test]
    fn explicitly_verified_workspace_stays_bound_and_is_distinct_from_its_device() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut registry = EnrollmentRegistry::open(root.path())?;
        let owner = Owner {
            project: "test".into(),
            uid: "synthetic".into(),
            workspace: "approved-workspace".into(),
        };
        assert!(registry
            .verify_offline(&owner, "d_missing", "subject")
            .is_err());
        let first = registry.register_known_workspace(&owner, "subject")?;
        assert_eq!(first.kind, EnrollmentKind::VerifiedWorkspace);
        assert!(first.owner == owner);
        assert_ne!(first.device, owner.workspace);
        assert_eq!(
            registry.register_known_workspace(&owner, "subject")?.device,
            first.device
        );
        assert_eq!(
            registry
                .enroll_local("test", "synthetic", "subject")?
                .device,
            first.device
        );
        let wrong = Owner {
            workspace: "unverified-legacy".into(),
            ..owner.clone()
        };
        assert!(registry
            .register_known_workspace(&wrong, "subject")
            .is_err());
        let local = registry.enroll_local("test", "other-synthetic", "other-subject")?;
        assert!(registry
            .register_known_workspace(&local.owner, "other-subject")
            .is_err());
        let other_project = registry.enroll_local("other-project", "synthetic", "subject")?;
        assert_ne!(other_project.device, first.device);
        Ok(())
    }
}
