use super::{
    valid_id, DeviceScope, EnrollmentAuthority, KeyError, LanCredential, VerifiedWindowsEnrollment,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use p256::ecdsa::{signature::Verifier, Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const MEMBERSHIP_MS: u64 = 30_000;
const ISSUANCE_MS: u64 = 30_000;
const MAX_USED_NONCES: usize = 256;

impl DeviceScope {
    /// CNG key naming scope available before B allocates a device ID.
    /// Use the actual registered device's scope for credentials and peer state.
    pub fn for_workspace_signer(
        project: &str,
        uid: &str,
        workspace: &str,
    ) -> Result<Self, KeyError> {
        Self::new(project, uid, workspace, "pending-windows-enrollment")
    }
}

/// The native opening attempt and verified login currently held by B/E.
/// The workspace is the exact selection for which the authority was consulted.
pub struct WorkspaceOpening<'a> {
    pub attempt: &'a str,
    pub project: &'a str,
    pub uid: &'a str,
    pub workspace: &'a str,
    pub google_sub: &'a str,
    pub login_until_ms: u64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceMembershipChallenge {
    pub project: String,
    pub uid: String,
    pub workspace: String,
    pub google_sub: String,
    pub public_key: String,
    pub nonce: String,
    pub epoch: u64,
    pub expires_at: u64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SignedWorkspaceMembership {
    pub project: String,
    pub uid: String,
    pub workspace: String,
    pub google_sub: String,
    pub public_key: String,
    pub nonce: String,
    pub epoch: u64,
    pub expires_at: u64,
    pub proof: String,
}

/// Compare these values from the scoped challenge received by the trusted
/// native provider, independently of the issuance response.
pub struct DeviceIssuanceChallenge {
    pub device_epoch: u64,
    pub expires_at: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceDeviceIssuance {
    pub device_epoch: u64,
    pub expires_at: u64,
    pub proof: String,
}

/// Copy these values directly from B's verified-workspace reservation result.
pub struct RegisteredWorkspaceDevice {
    pub project: String,
    pub uid: String,
    pub workspace: String,
    pub device_id: String,
}

/// The native reservation transaction must compare the current membership
/// epoch and deadlines before changing the registry.
pub struct WorkspaceReservationFence {
    pub membership_epoch: u64,
    pub membership_expires_at_ms: u64,
    pub login_expires_at_ms: u64,
}

impl WorkspaceReservationFence {
    pub fn allows(&self, current_membership_epoch: u64, now_ms: u64) -> bool {
        current_membership_epoch == self.membership_epoch
            && now_ms < self.membership_expires_at_ms.min(self.login_expires_at_ms)
    }
}

/// Keep one instance for the trusted native boundary. All challenge and
/// credential exchanges run through the original verified online attempt.
pub struct WorkspaceMembershipAuthority {
    membership_key: VerifyingKey,
    device_authority: EnrollmentAuthority,
    used: Mutex<HashMap<[u8; 32], u64>>,
    latest_ms: AtomicU64,
}

impl WorkspaceMembershipAuthority {
    pub fn from_public_key(authority_key: &[u8; 65]) -> Result<Self, KeyError> {
        let membership_key =
            VerifyingKey::from_sec1_bytes(authority_key).map_err(|_| KeyError::Enrollment)?;
        Ok(Self {
            membership_key,
            device_authority: EnrollmentAuthority::from_public_key(authority_key)?,
            used: Mutex::new(HashMap::new()),
            latest_ms: AtomicU64::new(0),
        })
    }

    /// Validate a challenge received from the trusted membership authority
    /// before asking the provisional device key to sign its bytes.
    pub fn accept_challenge(
        &self,
        opening: &WorkspaceOpening<'_>,
        public_key: &[u8; 65],
        challenge: WorkspaceMembershipChallenge,
        now_ms: u64,
    ) -> Result<PendingWorkspaceMembership<'_>, KeyError> {
        let now_ms = self.clock(now_ms)?;
        if !matches_opening(opening, opening.attempt, &challenge, now_ms)
            || ![
                opening.project,
                opening.uid,
                opening.workspace,
                opening.google_sub,
            ]
            .iter()
            .all(|id| valid_id(id))
            || challenge.public_key != URL_SAFE_NO_PAD.encode(public_key)
            || VerifyingKey::from_sec1_bytes(public_key).is_err()
            || challenge.epoch == 0
            || challenge.epoch > MAX_SAFE_INTEGER
            || challenge.expires_at <= now_ms
            || challenge.expires_at > now_ms.saturating_add(MEMBERSHIP_MS).min(MAX_SAFE_INTEGER)
        {
            return Err(KeyError::Enrollment);
        }
        let nonce = decode::<32>(&challenge.nonce)?;
        Ok(PendingWorkspaceMembership {
            authority: self,
            opening_id: opening.attempt.into(),
            public_key: *public_key,
            nonce,
            challenge,
        })
    }

    fn use_nonce(&self, nonce: [u8; 32], expires_at: u64, now_ms: u64) -> Result<(), KeyError> {
        let now_ms = self.clock(now_ms)?;
        let mut used = self.used.lock().map_err(|_| KeyError::Enrollment)?;
        used.retain(|_, expiry| *expiry > now_ms);
        if now_ms >= expires_at || used.len() >= MAX_USED_NONCES || used.contains_key(&nonce) {
            return Err(KeyError::Enrollment);
        }
        used.insert(nonce, expires_at);
        Ok(())
    }

    fn clock(&self, now_ms: u64) -> Result<u64, KeyError> {
        if now_ms > MAX_SAFE_INTEGER {
            return Err(KeyError::Enrollment);
        }
        Ok(now_ms.max(self.latest_ms.fetch_max(now_ms, Ordering::Relaxed)))
    }
}

pub struct PendingWorkspaceMembership<'a> {
    authority: &'a WorkspaceMembershipAuthority,
    opening_id: String,
    public_key: [u8; 65],
    nonce: [u8; 32],
    challenge: WorkspaceMembershipChallenge,
}

impl<'a> PendingWorkspaceMembership<'a> {
    pub fn nonce(&self) -> &str {
        &self.challenge.nonce
    }

    pub fn challenge_bytes(&self) -> Result<Vec<u8>, KeyError> {
        signing_bytes("workspace-membership-challenge", &self.challenge)
    }

    /// Verify the signed response to this exact challenge and consume its nonce.
    pub fn authorize(
        self,
        opening: &WorkspaceOpening<'_>,
        grant: SignedWorkspaceMembership,
        now_ms: u64,
    ) -> Result<VerifiedWorkspaceMembership<'a>, KeyError> {
        let now_ms = self.authority.clock(now_ms)?;
        let bound = &self.challenge;
        if !matches_opening(opening, &self.opening_id, bound, now_ms)
            || now_ms >= bound.expires_at
            || grant.project != bound.project
            || grant.uid != bound.uid
            || grant.workspace != bound.workspace
            || grant.google_sub != bound.google_sub
            || grant.public_key != bound.public_key
            || grant.nonce != bound.nonce
            || grant.epoch != bound.epoch
            || grant.expires_at != bound.expires_at
        {
            return Err(KeyError::Enrollment);
        }
        let signature = Signature::from_slice(&decode::<64>(&grant.proof)?)
            .map_err(|_| KeyError::Enrollment)?;
        self.authority
            .membership_key
            .verify(&signing_bytes("workspace-membership", bound)?, &signature)
            .map_err(|_| KeyError::Enrollment)?;
        self.authority
            .use_nonce(self.nonce, bound.expires_at, now_ms)?;
        Ok(VerifiedWorkspaceMembership(self))
    }
}

pub struct VerifiedWorkspaceMembership<'a>(PendingWorkspaceMembership<'a>);

impl<'a> VerifiedWorkspaceMembership<'a> {
    /// Run B's register_known_workspace while the original verified login and
    /// membership proof are current. Adapt only its VerifiedWorkspace result.
    pub fn reserve_with(
        self,
        opening: &WorkspaceOpening<'_>,
        now_ms: u64,
        register: impl FnOnce(
            &WorkspaceOpening<'_>,
            &WorkspaceReservationFence,
        ) -> Result<RegisteredWorkspaceDevice, KeyError>,
    ) -> Result<ReservedWorkspaceMembership<'a>, KeyError> {
        let now_ms = self.0.authority.clock(now_ms)?;
        let bound = &self.0.challenge;
        if !matches_opening(opening, &self.0.opening_id, bound, now_ms)
            || now_ms >= bound.expires_at
        {
            return Err(KeyError::Enrollment);
        }

        let fence = WorkspaceReservationFence {
            membership_epoch: bound.epoch,
            membership_expires_at_ms: bound.expires_at,
            login_expires_at_ms: opening.login_until_ms,
        };
        let registered = register(opening, &fence)?;
        if registered.project != bound.project
            || registered.uid != bound.uid
            || registered.workspace != bound.workspace
            || registered.device_id == registered.workspace
        {
            return Err(KeyError::Enrollment);
        }
        let scope = DeviceScope::new(
            &registered.project,
            &registered.uid,
            &registered.workspace,
            &registered.device_id,
        )?;
        Ok(ReservedWorkspaceMembership {
            authorization: self,
            registered,
            scope,
        })
    }
}

pub struct ReservedWorkspaceMembership<'a> {
    authorization: VerifiedWorkspaceMembership<'a>,
    registered: RegisteredWorkspaceDevice,
    scope: DeviceScope,
}

impl<'a> ReservedWorkspaceMembership<'a> {
    pub fn registered(&self) -> &RegisteredWorkspaceDevice {
        &self.registered
    }

    pub fn membership_nonce(&self) -> &str {
        &self.authorization.0.challenge.nonce
    }

    pub fn membership_epoch(&self) -> u64 {
        self.authorization.0.challenge.epoch
    }

    /// Verify the credential and its short-lived receipt, bound to this exact
    /// workspace permit and the trusted post-reservation device challenge.
    pub fn verify_issued(
        self,
        opening: &WorkspaceOpening<'_>,
        challenge: &DeviceIssuanceChallenge,
        credential: LanCredential,
        issuance: WorkspaceDeviceIssuance,
        now_ms: u64,
    ) -> Result<VerifiedWorkspaceDevice<'a>, KeyError> {
        let now_ms = self.check_opening(opening, now_ms)?;
        if credential.project != self.registered.project
            || credential.uid != self.registered.uid
            || credential.workspace != self.registered.workspace
            || credential.device_id != self.registered.device_id
            || issuance.device_epoch != challenge.device_epoch
            || issuance.device_epoch == 0
            || issuance.device_epoch > MAX_SAFE_INTEGER
            || issuance.expires_at <= now_ms
            || issuance.expires_at > now_ms.saturating_add(ISSUANCE_MS).min(MAX_SAFE_INTEGER)
            || issuance.expires_at > challenge.expires_at.min(credential.expires_at)
        {
            return Err(KeyError::Enrollment);
        }
        let authorized = &self.authorization.0;
        let enrollment = authorized.authority.device_authority.verify_windows(
            &self.scope,
            &authorized.public_key,
            credential,
            now_ms,
        )?;
        let signature = Signature::from_slice(&decode::<64>(&issuance.proof)?)
            .map_err(|_| KeyError::Enrollment)?;
        authorized
            .authority
            .membership_key
            .verify(
                &issuance_bytes(&authorized.challenge, enrollment.credential(), &issuance)?,
                &signature,
            )
            .map_err(|_| KeyError::Enrollment)?;
        Ok(VerifiedWorkspaceDevice {
            reservation: self,
            enrollment,
            issuance_epoch: issuance.device_epoch,
            issuance_expires_at: issuance.expires_at,
        })
    }

    fn check_opening(&self, opening: &WorkspaceOpening<'_>, now_ms: u64) -> Result<u64, KeyError> {
        let authorized = &self.authorization.0;
        let now_ms = authorized.authority.clock(now_ms)?;
        if !matches_opening(
            opening,
            &authorized.opening_id,
            &authorized.challenge,
            now_ms,
        ) {
            return Err(KeyError::Enrollment);
        }
        Ok(now_ms)
    }
}

/// Proof of both enrollment steps. Consume it against the still-active
/// native opening attempt immediately before the workspace is opened.
pub struct VerifiedWorkspaceDevice<'a> {
    reservation: ReservedWorkspaceMembership<'a>,
    enrollment: VerifiedWindowsEnrollment,
    issuance_epoch: u64,
    issuance_expires_at: u64,
}

impl VerifiedWorkspaceDevice<'_> {
    pub fn registered(&self) -> &RegisteredWorkspaceDevice {
        self.reservation.registered()
    }

    pub fn authorize_opening(
        self,
        opening: &WorkspaceOpening<'_>,
        current_device_epoch: u64,
        now_ms: u64,
    ) -> Result<VerifiedWindowsEnrollment, KeyError> {
        let now_ms = self.reservation.check_opening(opening, now_ms)?;
        if current_device_epoch != self.issuance_epoch
            || now_ms
                >= self
                    .issuance_expires_at
                    .min(self.enrollment.credential().expires_at)
        {
            return Err(KeyError::Enrollment);
        }
        Ok(self.enrollment)
    }
}

fn issuance_bytes(
    membership: &WorkspaceMembershipChallenge,
    credential: &LanCredential,
    issuance: &WorkspaceDeviceIssuance,
) -> Result<Vec<u8>, KeyError> {
    serde_json::to_vec(&(
        "studyflow-lan",
        1,
        "workspace-issuance",
        &membership.nonce,
        membership.epoch,
        &credential.proof,
        issuance.device_epoch,
        issuance.expires_at,
    ))
    .map_err(|_| KeyError::Enrollment)
}

fn matches_opening(
    opening: &WorkspaceOpening<'_>,
    opening_id: &str,
    bound: &WorkspaceMembershipChallenge,
    now_ms: u64,
) -> bool {
    !opening_id.is_empty()
        && opening.attempt == opening_id
        && now_ms < opening.login_until_ms
        && now_ms <= MAX_SAFE_INTEGER
        && opening.project == bound.project
        && opening.uid == bound.uid
        && opening.workspace == bound.workspace
        && opening.google_sub == bound.google_sub
}

fn decode<const SIZE: usize>(value: &str) -> Result<[u8; SIZE], KeyError> {
    if value.len() != (SIZE * 8).div_ceil(6) {
        return Err(KeyError::Enrollment);
    }
    let mut bytes = [0; SIZE];
    let len = URL_SAFE_NO_PAD
        .decode_slice(value, &mut bytes)
        .map_err(|_| KeyError::Enrollment)?;
    if len == SIZE {
        Ok(bytes)
    } else {
        Err(KeyError::Enrollment)
    }
}

fn signing_bytes(domain: &str, bound: &WorkspaceMembershipChallenge) -> Result<Vec<u8>, KeyError> {
    serde_json::to_vec(&(
        "studyflow-lan",
        1,
        domain,
        &bound.project,
        &bound.uid,
        &bound.workspace,
        &bound.google_sub,
        &bound.public_key,
        &bound.nonce,
        bound.epoch,
        bound.expires_at,
    ))
    .map_err(|_| KeyError::Enrollment)
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::{signature::Signer, SigningKey};
    use std::cell::Cell;

    const NOW: u64 = 1_797_249_600_000;
    const DEVICE_ID: &str = "d_99450ccb246540b1ab93319a99da5194";

    fn fixture() -> (
        WorkspaceMembershipAuthority,
        SigningKey,
        SigningKey,
        [u8; 65],
    ) {
        let issuer = SigningKey::from_bytes((&[22; 32]).into()).unwrap();
        let device = SigningKey::from_bytes((&[23; 32]).into()).unwrap();
        let issuer_point = issuer.verifying_key().to_encoded_point(false);
        let device_point = device.verifying_key().to_encoded_point(false);
        let authority = WorkspaceMembershipAuthority::from_public_key(
            issuer_point.as_bytes().try_into().unwrap(),
        )
        .unwrap();
        (
            authority,
            issuer,
            device,
            device_point.as_bytes().try_into().unwrap(),
        )
    }

    fn opening() -> WorkspaceOpening<'static> {
        WorkspaceOpening {
            attempt: "opening-1",
            project: "demo-studyflow",
            uid: "ownerA",
            workspace: "pilot1",
            google_sub: "subjectA",
            login_until_ms: NOW + 60_000,
        }
    }

    fn challenge(public_key: &[u8; 65], nonce: u8) -> WorkspaceMembershipChallenge {
        let owner = opening();
        WorkspaceMembershipChallenge {
            project: owner.project.into(),
            uid: owner.uid.into(),
            workspace: owner.workspace.into(),
            google_sub: owner.google_sub.into(),
            public_key: URL_SAFE_NO_PAD.encode(public_key),
            nonce: URL_SAFE_NO_PAD.encode([nonce; 32]),
            epoch: 9,
            expires_at: NOW + 20_000,
        }
    }

    fn grant(
        issuer: &SigningKey,
        bound: &WorkspaceMembershipChallenge,
    ) -> SignedWorkspaceMembership {
        let signature: Signature =
            issuer.sign(&signing_bytes("workspace-membership", bound).unwrap());
        let mut encoded = serde_json::to_value(bound).unwrap();
        encoded["proof"] = URL_SAFE_NO_PAD.encode(signature.to_bytes()).into();
        serde_json::from_value(encoded).unwrap()
    }

    fn credential(issuer: &SigningKey, public_key: &[u8; 65], device_id: &str) -> LanCredential {
        credential_expiring(issuer, public_key, device_id, NOW + 45_000)
    }

    fn credential_expiring(
        issuer: &SigningKey,
        public_key: &[u8; 65],
        device_id: &str,
        expires_at: u64,
    ) -> LanCredential {
        let opening = opening();
        let public_key = URL_SAFE_NO_PAD.encode(public_key);
        let bytes = serde_json::to_vec(&(
            "studyflow-lan",
            1,
            "enrollment",
            opening.project,
            opening.uid,
            opening.workspace,
            device_id,
            "windows",
            "Study PC",
            &public_key,
            expires_at,
        ))
        .unwrap();
        let signature: Signature = issuer.sign(&bytes);
        LanCredential {
            project: opening.project.into(),
            uid: opening.uid.into(),
            workspace: opening.workspace.into(),
            device_id: device_id.into(),
            platform: "windows".into(),
            label: "Study PC".into(),
            public_key,
            expires_at,
            proof: URL_SAFE_NO_PAD.encode(signature.to_bytes()),
        }
    }

    fn issuance(
        issuer: &SigningKey,
        membership: &WorkspaceMembershipChallenge,
        credential: &LanCredential,
        device_epoch: u64,
        expires_at: u64,
    ) -> WorkspaceDeviceIssuance {
        let bytes = format!(
            r#"["studyflow-lan",1,"workspace-issuance","{}",{},"{}",{},{}]"#,
            membership.nonce, membership.epoch, credential.proof, device_epoch, expires_at,
        );
        let signature: Signature = issuer.sign(bytes.as_bytes());
        WorkspaceDeviceIssuance {
            device_epoch,
            expires_at,
            proof: URL_SAFE_NO_PAD.encode(signature.to_bytes()),
        }
    }

    fn register(
        owner: &WorkspaceOpening<'_>,
        fence: &WorkspaceReservationFence,
    ) -> Result<RegisteredWorkspaceDevice, KeyError> {
        assert!(fence.allows(9, NOW));
        assert!(!fence.allows(10, NOW));
        assert!(!fence.allows(9, fence.membership_expires_at_ms));
        Ok(RegisteredWorkspaceDevice {
            project: owner.project.into(),
            uid: owner.uid.into(),
            workspace: owner.workspace.into(),
            device_id: DEVICE_ID.into(),
        })
    }

    #[test]
    fn membership_precedes_reservation_and_device_proof_precedes_open() {
        let (authority, issuer, device, point) = fixture();
        let opening = opening();
        let request = challenge(&point, 3);
        let pending = authority
            .accept_challenge(&opening, &point, request.clone(), NOW)
            .unwrap();
        let expected = format!(
            r#"["studyflow-lan",1,"workspace-membership-challenge","demo-studyflow","ownerA","pilot1","subjectA","{}","{}",9,1797249620000]"#,
            request.public_key, request.nonce,
        );
        assert_eq!(pending.challenge_bytes().unwrap(), expected.as_bytes());
        assert_eq!(pending.nonce(), request.nonce);
        let answer: Signature = device.sign(&pending.challenge_bytes().unwrap());
        device
            .verifying_key()
            .verify(expected.as_bytes(), &answer)
            .unwrap();
        let reserved = pending
            .authorize(&opening, grant(&issuer, &request), NOW + 1)
            .unwrap()
            .reserve_with(&opening, NOW + 2, register)
            .unwrap();
        assert_eq!(reserved.registered().device_id, DEVICE_ID);
        assert_eq!(reserved.membership_nonce(), request.nonce);
        assert_eq!(reserved.membership_epoch(), request.epoch);

        let signer_scope =
            DeviceScope::for_workspace_signer("demo-studyflow", "ownerA", "pilot1").unwrap();
        let device_scope =
            DeviceScope::new("demo-studyflow", "ownerA", "pilot1", DEVICE_ID).unwrap();
        assert!(signer_scope != device_scope);
        assert!(
            signer_scope
                == DeviceScope::for_workspace_signer("demo-studyflow", "ownerA", "pilot1").unwrap()
        );

        // The challenge allows the reservation. A fresh, live device proof can
        // complete afterwards, even when the earlier membership grant expires.
        let response = credential(&issuer, &point, DEVICE_ID);
        let receipt = issuance(&issuer, &request, &response, 14, NOW + 30_000);
        let device_challenge = DeviceIssuanceChallenge {
            device_epoch: 14,
            expires_at: NOW + 30_000,
        };
        let verified = reserved
            .verify_issued(
                &opening,
                &device_challenge,
                response,
                receipt,
                request.expires_at + 1,
            )
            .unwrap()
            .authorize_opening(
                &opening,
                device_challenge.device_epoch,
                request.expires_at + 2,
            )
            .unwrap();
        assert_eq!(verified.credential().device_id, DEVICE_ID);
        assert_eq!(verified.credential().workspace, "pilot1");
    }

    #[test]
    fn denies_invalid_membership_scope_key_epoch_expiration_and_nonce_replay() {
        let (authority, issuer, _, point) = fixture();
        let opening = opening();
        let request = challenge(&point, 4);
        let another_subject = WorkspaceOpening {
            google_sub: "subjectB",
            ..opening
        };
        assert!(authority
            .accept_challenge(&another_subject, &point, request.clone(), NOW)
            .is_err());
        assert!(authority
            .accept_challenge(&opening, &[0; 65], request.clone(), NOW)
            .is_err());
        let invalid_time = WorkspaceMembershipChallenge {
            expires_at: NOW + MEMBERSHIP_MS + 1,
            ..request.clone()
        };
        assert!(authority
            .accept_challenge(&opening, &point, invalid_time, NOW)
            .is_err());
        let invalid_epoch = WorkspaceMembershipChallenge {
            epoch: 0,
            ..request.clone()
        };
        assert!(authority
            .accept_challenge(&opening, &point, invalid_epoch, NOW)
            .is_err());

        let valid = grant(&issuer, &request);
        for altered in [
            SignedWorkspaceMembership {
                epoch: 8,
                ..valid.clone()
            },
            SignedWorkspaceMembership {
                workspace: "pilot2".into(),
                ..valid.clone()
            },
            SignedWorkspaceMembership {
                expires_at: valid.expires_at + 1,
                ..valid.clone()
            },
            SignedWorkspaceMembership {
                nonce: URL_SAFE_NO_PAD.encode([7; 32]),
                ..valid.clone()
            },
            SignedWorkspaceMembership {
                proof: URL_SAFE_NO_PAD.encode([0; 64]),
                ..valid.clone()
            },
        ] {
            let pending = authority
                .accept_challenge(&opening, &point, request.clone(), NOW)
                .unwrap();
            assert!(pending.authorize(&opening, altered, NOW + 1).is_err());
        }

        let mut unknown = serde_json::to_value(&valid).unwrap();
        unknown["deviceId"] = "unexpected".into();
        assert!(serde_json::from_value::<SignedWorkspaceMembership>(unknown).is_err());

        let first = authority
            .accept_challenge(&opening, &point, request.clone(), NOW + 1)
            .unwrap();
        let duplicate = authority
            .accept_challenge(&opening, &point, request, NOW + 1)
            .unwrap();
        assert!(first.authorize(&opening, valid.clone(), NOW + 1).is_ok());
        assert!(duplicate.authorize(&opening, valid, NOW + 1).is_err());
    }

    #[test]
    fn fences_pending_native_completion_and_rejects_the_wrong_registered_device() {
        let (authority, issuer, _, point) = fixture();
        let opening = opening();
        let next_opening = WorkspaceOpening {
            attempt: "opening-2",
            ..opening
        };
        let attempted = Cell::new(false);
        let reserve = |owner: &WorkspaceOpening<'_>, fence: &WorkspaceReservationFence| {
            attempted.set(true);
            register(owner, fence)
        };
        let bound = challenge(&point, 5);
        let verified = authority
            .accept_challenge(&opening, &point, bound.clone(), NOW)
            .unwrap()
            .authorize(&opening, grant(&issuer, &bound), NOW)
            .unwrap();
        assert!(verified.reserve_with(&next_opening, NOW, reserve).is_err());
        assert!(!attempted.get());

        let bound = challenge(&point, 6);
        let verified = authority
            .accept_challenge(&opening, &point, bound.clone(), NOW)
            .unwrap()
            .authorize(&opening, grant(&issuer, &bound), NOW)
            .unwrap();
        assert!(verified
            .reserve_with(&opening, bound.expires_at, reserve)
            .is_err());
        assert!(!attempted.get());

        let device_challenge = DeviceIssuanceChallenge {
            device_epoch: 14,
            expires_at: NOW + 35_000,
        };
        for (i, (scope, response)) in [
            (&opening, credential(&issuer, &point, "d_prior")),
            (&opening, credential(&issuer, &[4; 65], DEVICE_ID)),
            (&next_opening, credential(&issuer, &point, DEVICE_ID)),
        ]
        .into_iter()
        .enumerate()
        {
            let bound = WorkspaceMembershipChallenge {
                expires_at: NOW + 30_000,
                ..challenge(&point, 10 + i as u8)
            };
            let reserved = authority
                .accept_challenge(&opening, &point, bound.clone(), NOW + 20_000)
                .unwrap()
                .authorize(&opening, grant(&issuer, &bound), NOW + 20_000)
                .unwrap()
                .reserve_with(&opening, NOW + 20_001, register)
                .unwrap();
            let receipt = issuance(&issuer, &bound, &response, 14, NOW + 35_000);
            assert!(reserved
                .verify_issued(scope, &device_challenge, response, receipt, NOW + 20_002)
                .is_err());
        }
        let bound = WorkspaceMembershipChallenge {
            expires_at: NOW + 30_000,
            ..challenge(&point, 19)
        };
        let response = credential(&issuer, &point, DEVICE_ID);
        let receipt = issuance(&issuer, &bound, &response, 14, NOW + 35_000);
        let verified = authority
            .accept_challenge(&opening, &point, bound.clone(), NOW + 20_002)
            .unwrap()
            .authorize(&opening, grant(&issuer, &bound), NOW + 20_002)
            .unwrap()
            .reserve_with(&opening, NOW + 20_003, register)
            .unwrap()
            .verify_issued(&opening, &device_challenge, response, receipt, NOW + 20_004)
            .unwrap();
        assert!(verified
            .authorize_opening(&next_opening, device_challenge.device_epoch, NOW + 20_005)
            .is_err());
    }

    #[test]
    fn rejects_older_unexpired_credentials_and_receipts_from_other_workspace_attempts() {
        let (authority, issuer, _, point) = fixture();
        let opening = opening();
        let challenge = DeviceIssuanceChallenge {
            device_epoch: 14,
            expires_at: NOW + 28_000,
        };
        let fresh = credential(&issuer, &point, DEVICE_ID);
        let older = credential_expiring(&issuer, &point, DEVICE_ID, NOW + 40_000);
        assert_ne!(fresh.proof, older.proof);
        let prior = self::challenge(&point, 40);
        let wrong_epoch = WorkspaceMembershipChallenge {
            epoch: prior.epoch - 1,
            ..prior.clone()
        };
        for (nonce, response, receipt) in [
            (
                41,
                older.clone(),
                issuance(
                    &issuer,
                    &self::challenge(&point, 41),
                    &fresh,
                    14,
                    NOW + 25_000,
                ),
            ),
            (
                42,
                older.clone(),
                issuance(&issuer, &prior, &older, 14, NOW + 25_000),
            ),
            (
                40,
                fresh.clone(),
                issuance(&issuer, &wrong_epoch, &fresh, 14, NOW + 25_000),
            ),
        ] {
            let membership = self::challenge(&point, nonce);
            let reserved = authority
                .accept_challenge(&opening, &point, membership.clone(), NOW)
                .unwrap()
                .authorize(&opening, grant(&issuer, &membership), NOW)
                .unwrap()
                .reserve_with(&opening, NOW + 1, register)
                .unwrap();
            assert!(reserved
                .verify_issued(&opening, &challenge, response, receipt, NOW + 2)
                .is_err());
        }
    }

    #[test]
    fn issuance_epoch_and_deadline_fence_verification_and_opening() {
        let (authority, issuer, _, point) = fixture();
        let opening = opening();
        let response = credential(&issuer, &point, DEVICE_ID);
        let reserve = |nonce| {
            let membership = challenge(&point, nonce);
            let reserved = authority
                .accept_challenge(&opening, &point, membership.clone(), NOW)
                .unwrap()
                .authorize(&opening, grant(&issuer, &membership), NOW)
                .unwrap()
                .reserve_with(&opening, NOW + 1, register)
                .unwrap();
            (membership, reserved)
        };
        for (i, (expected_epoch, signed_epoch, challenge_until, receipt_until)) in [
            (14, 13, NOW + 25_000, NOW + 25_000),
            (0, 0, NOW + 25_000, NOW + 25_000),
            (
                MAX_SAFE_INTEGER + 1,
                MAX_SAFE_INTEGER + 1,
                NOW + 25_000,
                NOW + 25_000,
            ),
            (14, 14, NOW + 25_000, NOW + 25_001),
            (14, 14, NOW + 31_000, NOW + 31_000),
            (14, 14, NOW + 25_000, NOW + 2),
        ]
        .into_iter()
        .enumerate()
        {
            let (membership, reserved) = reserve(50 + i as u8);
            let receipt = issuance(&issuer, &membership, &response, signed_epoch, receipt_until);
            let context = DeviceIssuanceChallenge {
                device_epoch: expected_epoch,
                expires_at: challenge_until,
            };
            assert!(reserved
                .verify_issued(&opening, &context, response.clone(), receipt, NOW + 2)
                .is_err());
        }

        let (membership, reserved) = reserve(56);
        let earlier = credential_expiring(&issuer, &point, DEVICE_ID, NOW + 15_000);
        let challenge = DeviceIssuanceChallenge {
            device_epoch: 14,
            expires_at: NOW + 25_000,
        };
        let receipt = issuance(&issuer, &membership, &earlier, 14, NOW + 15_001);
        assert!(reserved
            .verify_issued(&opening, &challenge, earlier, receipt, NOW + 2)
            .is_err());

        let verify = |nonce| {
            let (membership, reserved) = reserve(nonce);
            let receipt = issuance(&issuer, &membership, &response, 14, NOW + 25_000);
            reserved
                .verify_issued(&opening, &challenge, response.clone(), receipt, NOW + 2)
                .unwrap()
        };
        assert!(verify(57).authorize_opening(&opening, 15, NOW + 3).is_err());
        let expiring = verify(58);
        assert!(expiring
            .authorize_opening(&opening, 14, NOW + 25_000)
            .is_err());
    }
}
