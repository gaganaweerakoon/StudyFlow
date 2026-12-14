//! Windows LAN keys for a trusted native StudyFlow owner session.
//!
//! The caller derives the scope from its verified session and retains the
//! original owner repository for every protected peer state read or CAS.

use sha2::{Digest, Sha256};
use std::fmt;

mod enrollment;
pub use enrollment::{EnrollmentAuthority, LanCredential, VerifiedWindowsEnrollment};
mod membership;
pub use membership::{
    DeviceIssuanceChallenge, PendingWorkspaceMembership, RegisteredWorkspaceDevice,
    ReservedWorkspaceMembership, SignedWorkspaceMembership, VerifiedWorkspaceDevice,
    VerifiedWorkspaceMembership, WorkspaceDeviceIssuance, WorkspaceMembershipAuthority,
    WorkspaceMembershipChallenge, WorkspaceOpening, WorkspaceReservationFence,
};
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::{protect_peer_state, unprotect_peer_state, WindowsDeviceSigner};

pub const MAX_PEER_STATE_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum KeyError {
    Scope,
    InvalidInput,
    NotFound,
    Exists,
    KeyPolicy,
    Provider,
    Protection,
    Enrollment,
}

impl fmt::Display for KeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Scope => "Invalid LAN device scope",
            Self::InvalidInput => "Invalid LAN key or peer state input",
            Self::NotFound => "Windows LAN signing key is missing",
            Self::Exists => "Windows LAN signing key already exists",
            Self::KeyPolicy => "Windows LAN signing key does not match its enrollment policy",
            Self::Provider => "Windows could not use the LAN signing key",
            Self::Protection => "Windows could not protect or open the LAN peer state",
            Self::Enrollment => "Windows LAN device enrollment could not be verified",
        })
    }
}

impl std::error::Error for KeyError {}

/// Scope from an authenticated native session. Never use renderer-supplied IDs.
#[derive(Clone, PartialEq, Eq)]
pub struct DeviceScope {
    binding: [u8; 32],
}

impl DeviceScope {
    pub fn new(
        project: &str,
        uid: &str,
        workspace: &str,
        device_id: &str,
    ) -> Result<Self, KeyError> {
        let ids = [project, uid, workspace, device_id];
        if !ids.iter().all(|id| valid_id(id)) {
            return Err(KeyError::Scope);
        }

        let mut hash = Sha256::new();
        hash.update(b"StudyFlow LAN device scope v1");
        for id in ids {
            hash.update([id.len() as u8]);
            hash.update(id.as_bytes());
        }
        Ok(Self {
            binding: hash.finalize().into(),
        })
    }

    /// Stable per-device entity key for the native owner repository.
    pub fn peer_record_key(&self) -> String {
        let mut hash = Sha256::new();
        hash.update(b"StudyFlow LAN peer state v1");
        hash.update(self.binding);
        format!("sync:lan-peers:v1:{:x}", hash.finalize())
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binds_names_to_all_owner_and_device_components() {
        let base = DeviceScope::new("demo-studyflow", "ownerA", "pilot1", "pc1").unwrap();
        let record_key = base.peer_record_key();
        assert_eq!(
            record_key,
            DeviceScope::new("demo-studyflow", "ownerA", "pilot1", "pc1")
                .unwrap()
                .peer_record_key()
        );
        for (project, uid, workspace, device) in [
            ("demo-studyflow2", "ownerA", "pilot1", "pc1"),
            ("demo-studyflow", "ownerB", "pilot1", "pc1"),
            ("demo-studyflow", "ownerA", "pilot2", "pc1"),
            ("demo-studyflow", "ownerA", "pilot1", "pc2"),
        ] {
            assert_ne!(
                record_key,
                DeviceScope::new(project, uid, workspace, device)
                    .unwrap()
                    .peer_record_key()
            );
        }
        assert!(!record_key.contains("ownerA"));
        assert!(!record_key.contains("pilot1"));
        assert_ne!(
            DeviceScope::new("ab", "c", "ws", "device").unwrap().binding,
            DeviceScope::new("a", "bc", "ws", "device").unwrap().binding
        );
    }

    #[test]
    fn rejects_empty_path_and_non_protocol_scope_components() {
        for invalid in [
            "",
            " ",
            "A/B",
            "A\0B",
            "owner@example.com",
            "ő",
            &"A".repeat(129),
        ] {
            assert!(matches!(
                DeviceScope::new("project", invalid, "workspace", "device"),
                Err(KeyError::Scope)
            ));
        }
    }
}
