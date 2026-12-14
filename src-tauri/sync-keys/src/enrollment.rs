use super::{DeviceScope, KeyError};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use p256::ecdsa::{signature::Verifier, Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use unicode_general_category::{get_general_category, GeneralCategory};

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LanCredential {
    pub project: String,
    pub uid: String,
    pub workspace: String,
    pub device_id: String,
    pub platform: String,
    pub label: String,
    pub public_key: String,
    pub expires_at: u64,
    pub proof: String,
}

impl LanCredential {
    fn enrollment_bytes(&self) -> Result<Vec<u8>, KeyError> {
        // The fixed JSON array is the same encoding signed by the LAN authority.
        serde_json::to_vec(&(
            "studyflow-lan",
            1,
            "enrollment",
            &self.project,
            &self.uid,
            &self.workspace,
            &self.device_id,
            &self.platform,
            &self.label,
            &self.public_key,
            self.expires_at,
        ))
        .map_err(|_| KeyError::Enrollment)
    }
}

/// Construct this pin from trusted native configuration, outside IPC.
pub struct EnrollmentAuthority(VerifyingKey);

impl EnrollmentAuthority {
    pub fn from_public_key(authority_key: &[u8; 65]) -> Result<Self, KeyError> {
        VerifyingKey::from_sec1_bytes(authority_key)
            .map(Self)
            .map_err(|_| KeyError::Enrollment)
    }

    /// Verify a Windows grant before opening the owner’s LAN boundary.
    /// Both expected inputs come from trusted native state: verified login and
    /// workspace membership for scope, and the local CNG key for the pin.
    pub fn verify_windows(
        &self,
        expected_scope: &DeviceScope,
        expected_public_key: &[u8; 65],
        credential: LanCredential,
        now_ms: u64,
    ) -> Result<VerifiedWindowsEnrollment, KeyError> {
        let scope = DeviceScope::new(
            &credential.project,
            &credential.uid,
            &credential.workspace,
            &credential.device_id,
        )?;
        if &scope != expected_scope
            || credential.platform != "windows"
            || credential.public_key != URL_SAFE_NO_PAD.encode(expected_public_key)
            || VerifyingKey::from_sec1_bytes(expected_public_key).is_err()
            || now_ms >= credential.expires_at
            || credential.expires_at > MAX_SAFE_INTEGER
            || credential.label.trim().is_empty()
            || credential.label.encode_utf16().count() > 80
            || credential.label.chars().any(|ch| {
                matches!(
                    get_general_category(ch),
                    GeneralCategory::Control | GeneralCategory::Format
                )
            })
            || credential.proof.len() != 86
        {
            return Err(KeyError::Enrollment);
        }

        let mut signature = [0; 64];
        let decoded = URL_SAFE_NO_PAD
            .decode_slice(&credential.proof, &mut signature)
            .map_err(|_| KeyError::Enrollment)?;
        if decoded != signature.len() {
            return Err(KeyError::Enrollment);
        }
        let signature = Signature::from_slice(&signature).map_err(|_| KeyError::Enrollment)?;
        self.0
            .verify(&credential.enrollment_bytes()?, &signature)
            .map_err(|_| KeyError::Enrollment)?;
        Ok(VerifiedWindowsEnrollment { scope, credential })
    }
}

/// A verified native credential. Callers still fence its use to their live
/// owner generation and the credential expiration.
pub struct VerifiedWindowsEnrollment {
    scope: DeviceScope,
    credential: LanCredential,
}

impl VerifiedWindowsEnrollment {
    pub fn scope(&self) -> &DeviceScope {
        &self.scope
    }

    pub fn credential(&self) -> &LanCredential {
        &self.credential
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::{signature::Signer, SigningKey};

    fn fixture() -> (SigningKey, [u8; 65], LanCredential) {
        let authority = SigningKey::from_bytes((&[7; 32]).into()).unwrap();
        let device = SigningKey::from_bytes((&[8; 32]).into()).unwrap();
        let public_key: [u8; 65] = device
            .verifying_key()
            .to_encoded_point(false)
            .as_bytes()
            .try_into()
            .unwrap();
        let mut credential = LanCredential {
            project: "demo-studyflow".into(),
            uid: "ownerA".into(),
            workspace: "pilot1".into(),
            device_id: "pc1".into(),
            platform: "windows".into(),
            label: "PC / \"Å\"".into(),
            public_key: URL_SAFE_NO_PAD.encode(public_key),
            expires_at: 1_797_249_600_000,
            proof: String::new(),
        };
        let signature: Signature = authority.sign(&credential.enrollment_bytes().unwrap());
        credential.proof = URL_SAFE_NO_PAD.encode(signature.to_bytes());
        (authority, public_key, credential)
    }

    #[test]
    fn verifies_signed_windows_credential_and_canonical_bytes() {
        let (authority, public_key, credential) = fixture();
        let scope = DeviceScope::new("demo-studyflow", "ownerA", "pilot1", "pc1").unwrap();
        let pin = authority.verifying_key().to_encoded_point(false);
        let authority =
            EnrollmentAuthority::from_public_key(pin.as_bytes().try_into().unwrap()).unwrap();
        let expected = format!(
            r#"["studyflow-lan",1,"enrollment","demo-studyflow","ownerA","pilot1","pc1","windows","PC / \"Å\"","{}",1797249600000]"#,
            credential.public_key,
        );
        assert_eq!(credential.enrollment_bytes().unwrap(), expected.as_bytes());
        let result = authority
            .verify_windows(
                &scope,
                &public_key,
                credential.clone(),
                credential.expires_at - 1,
            )
            .unwrap();
        assert!(result.scope() == &scope);
        assert_eq!(result.credential().device_id, "pc1");
        assert_eq!(result.credential().public_key, credential.public_key);
    }

    #[test]
    fn verifies_the_lan_v1_openssl_signed_windows_grant() {
        // This authority and grant are the synthetic Windows proof in the v1 pair vector.
        let authority_public_key = "BF7L5NGmMwpEyPfvlR1L8WXmxrch762phftBZhvG5_1shzRkDEmY_343SwbOGmSi7NgqsDY4T7g9mnmxJ6J9UDI";
        let credential = LanCredential {
            project: "demo-studyflow".into(),
            uid: "ownerA".into(),
            workspace: "pilot1".into(),
            device_id: "pc1".into(),
            platform: "windows".into(),
            label: "Study PC".into(),
            public_key: "BOJTSjUy0I-7oC3eZZ7mK9ADH-LbeFWW71CTAkRrAwhS4PFXWkxjPMcZ3-5f2oYtdk78lsPzDuAFXELCPxhO2MY".into(),
            expires_at: 1_797_336_000_000,
            proof: "_17cp3zbam1yNgzoJTXYaGOof6QaL6FDTLXsnqlgIVtSfQ6Hxju0tWtBBdu7FCkRVPjUMpo_YM5aYJ6nqdX51A".into(),
        };
        let authority = URL_SAFE_NO_PAD.decode(authority_public_key).unwrap();
        let device = URL_SAFE_NO_PAD.decode(&credential.public_key).unwrap();
        let scope = DeviceScope::new("demo-studyflow", "ownerA", "pilot1", "pc1").unwrap();
        let pin =
            EnrollmentAuthority::from_public_key(authority.as_slice().try_into().unwrap()).unwrap();
        assert!(pin
            .verify_windows(
                &scope,
                device.as_slice().try_into().unwrap(),
                credential,
                1_797_249_600_000
            )
            .is_ok());
    }

    #[test]
    fn rejects_other_scope_pins_versions_and_expired_or_tampered_proofs() {
        let (authority, public_key, credential) = fixture();
        let scope = DeviceScope::new("demo-studyflow", "ownerA", "pilot1", "pc1").unwrap();
        let another = DeviceScope::new("demo-studyflow", "ownerB", "pilot1", "pc1").unwrap();
        let pin = authority.verifying_key().to_encoded_point(false);
        let authority =
            EnrollmentAuthority::from_public_key(pin.as_bytes().try_into().unwrap()).unwrap();
        let now = credential.expires_at - 1;
        assert!(authority
            .verify_windows(&another, &public_key, credential.clone(), now)
            .is_err());
        assert!(authority
            .verify_windows(&scope, &[0; 65], credential.clone(), now)
            .is_err());
        assert!(authority
            .verify_windows(
                &scope,
                &public_key,
                credential.clone(),
                credential.expires_at
            )
            .is_err());
        for altered in [
            LanCredential {
                platform: "android".into(),
                ..credential.clone()
            },
            LanCredential {
                label: "Altered".into(),
                ..credential.clone()
            },
            LanCredential {
                workspace: "pilot2".into(),
                ..credential.clone()
            },
            LanCredential {
                device_id: "pc2".into(),
                ..credential.clone()
            },
            LanCredential {
                proof: "A".repeat(86),
                ..credential.clone()
            },
        ] {
            assert!(authority
                .verify_windows(&scope, &public_key, altered, now)
                .is_err());
        }
        let mut unknown = serde_json::to_value(credential).unwrap();
        unknown["version"] = 2.into();
        assert!(serde_json::from_value::<LanCredential>(unknown).is_err());
    }
}
