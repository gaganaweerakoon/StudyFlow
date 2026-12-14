use super::{valid_id, DeviceScope, KeyError, MAX_PEER_STATE_BYTES};
use sha2::{Digest, Sha256};
use std::{ptr, slice};
use windows_sys::{
    core::PCWSTR,
    Win32::{
        Foundation::{LocalFree, NTE_BAD_KEYSET, NTE_EXISTS, NTE_NOT_FOUND},
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, NCryptCreatePersistedKey, NCryptExportKey,
            NCryptFinalizeKey, NCryptFreeObject, NCryptGetProperty, NCryptOpenKey,
            NCryptOpenStorageProvider, NCryptSetProperty, NCryptSignHash, BCRYPT_ECCPUBLIC_BLOB,
            BCRYPT_ECDSA_PUBLIC_P256_MAGIC, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
            MS_KEY_STORAGE_PROVIDER, NCRYPT_ALLOW_SIGNING_FLAG, NCRYPT_ECDSA_P256_ALGORITHM,
            NCRYPT_EXPORT_POLICY_PROPERTY, NCRYPT_KEY_USAGE_PROPERTY, NCRYPT_PERSIST_FLAG,
            NCRYPT_SILENT_FLAG,
        },
    },
};
use zeroize::{Zeroize, Zeroizing};

const MAX_SIGN_BYTES: usize = 4096;
const MAX_PROTECTED_BYTES: usize = MAX_PEER_STATE_BYTES + 4096;
const PEER_HEADER: &[u8] = b"StudyFlow LAN peer state v1\0";

struct Handle(usize);

impl Drop for Handle {
    fn drop(&mut self) {
        if self.0 != 0 {
            // This handle was acquired by a successful CNG provider or key call.
            unsafe { NCryptFreeObject(self.0) };
        }
    }
}

fn status(code: i32) -> Result<(), KeyError> {
    match code {
        0 => Ok(()),
        NTE_NOT_FOUND | NTE_BAD_KEYSET => Err(KeyError::NotFound),
        NTE_EXISTS => Err(KeyError::Exists),
        _ => Err(KeyError::Provider),
    }
}

fn key_name(scope: &DeviceScope, slot: &str) -> Result<Vec<u16>, KeyError> {
    if !valid_id(slot) {
        return Err(KeyError::Scope);
    }
    let mut hash = Sha256::new();
    hash.update(b"StudyFlow LAN signing key v1");
    hash.update(scope.binding);
    hash.update(slot.as_bytes());
    Ok(format!("StudyFlow-LAN-v1-{:x}", hash.finalize())
        .encode_utf16()
        .chain([0])
        .collect())
}

fn provider() -> Result<Handle, KeyError> {
    let mut out = 0;
    // The provider name is a static, NUL-terminated Windows constant.
    status(unsafe { NCryptOpenStorageProvider(&mut out, MS_KEY_STORAGE_PROVIDER, 0) })?;
    Ok(Handle(out))
}

fn set_dword(key: &Handle, property: PCWSTR, value: u32) -> Result<(), KeyError> {
    let bytes = value.to_le_bytes();
    // CNG reads a DWORD from the supplied buffer during this call.
    status(unsafe {
        NCryptSetProperty(
            key.0,
            property,
            bytes.as_ptr(),
            bytes.len() as u32,
            NCRYPT_PERSIST_FLAG,
        )
    })
}

fn read_dword(key: &Handle, property: PCWSTR) -> Result<u32, KeyError> {
    let mut bytes = [0; 4];
    let mut len = 0;
    // The supplied writable buffer is exactly one DWORD.
    status(unsafe {
        NCryptGetProperty(
            key.0,
            property,
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            &mut len,
            0,
        )
    })?;
    if len != bytes.len() as u32 {
        return Err(KeyError::KeyPolicy);
    }
    Ok(u32::from_le_bytes(bytes))
}

fn p256_public_key(key: &Handle) -> Result<[u8; 65], KeyError> {
    let mut blob = [0; 72];
    let mut len = 0;
    // Export only the public ECC blob. Its CNG header precedes big-endian X and Y.
    status(unsafe {
        NCryptExportKey(
            key.0,
            0,
            BCRYPT_ECCPUBLIC_BLOB,
            ptr::null(),
            blob.as_mut_ptr(),
            blob.len() as u32,
            &mut len,
            NCRYPT_SILENT_FLAG,
        )
    })?;
    if len != blob.len() as u32
        || blob[..4] != BCRYPT_ECDSA_PUBLIC_P256_MAGIC.to_le_bytes()
        || blob[4..8] != 32u32.to_le_bytes()
    {
        return Err(KeyError::KeyPolicy);
    }
    let mut public_key = [0; 65];
    public_key[0] = 4;
    public_key[1..].copy_from_slice(&blob[8..]);
    Ok(public_key)
}

/// A persisted signing-only P-256 key in the Windows user’s CNG keystore.
pub struct WindowsDeviceSigner {
    key: Handle,
    _provider: Handle,
    public_key: [u8; 65],
}

impl WindowsDeviceSigner {
    /// Create a fresh key slot during authenticated enrollment. Existing keys are preserved.
    pub fn create(scope: &DeviceScope, slot: &str) -> Result<Self, KeyError> {
        let name = key_name(scope, slot)?;
        let provider = provider()?;
        let mut key = 0;
        // The key name stays live and NUL-terminated. Flags select user storage without overwrite.
        status(unsafe {
            NCryptCreatePersistedKey(
                provider.0,
                &mut key,
                NCRYPT_ECDSA_P256_ALGORITHM,
                name.as_ptr(),
                0,
                0,
            )
        })?;
        let key = Handle(key);
        set_dword(&key, NCRYPT_EXPORT_POLICY_PROPERTY, 0)?;
        set_dword(&key, NCRYPT_KEY_USAGE_PROPERTY, NCRYPT_ALLOW_SIGNING_FLAG)?;
        // Finalization persists the configured key and forbids provider UI.
        status(unsafe { NCryptFinalizeKey(key.0, NCRYPT_SILENT_FLAG) })?;
        Self::validate(provider, key)
    }

    /// Open the exact previously enrolled key under the active native owner.
    pub fn open(
        scope: &DeviceScope,
        slot: &str,
        expected_public_key: &[u8; 65],
    ) -> Result<Self, KeyError> {
        let name = key_name(scope, slot)?;
        let provider = provider()?;
        let mut key = 0;
        // The key name stays live and NUL-terminated.
        status(unsafe {
            NCryptOpenKey(provider.0, &mut key, name.as_ptr(), 0, NCRYPT_SILENT_FLAG)
        })?;
        let signer = Self::validate(provider, Handle(key))?;
        if &signer.public_key != expected_public_key {
            return Err(KeyError::KeyPolicy);
        }
        Ok(signer)
    }

    fn validate(provider: Handle, key: Handle) -> Result<Self, KeyError> {
        if read_dword(&key, NCRYPT_EXPORT_POLICY_PROPERTY)? != 0
            || read_dword(&key, NCRYPT_KEY_USAGE_PROPERTY)? != NCRYPT_ALLOW_SIGNING_FLAG
        {
            return Err(KeyError::KeyPolicy);
        }
        let public_key = p256_public_key(&key)?;
        Ok(Self {
            key,
            _provider: provider,
            public_key,
        })
    }

    pub fn public_key(&self) -> [u8; 65] {
        self.public_key
    }

    /// Sign LAN enrollment or handshake bytes and return a raw P1363 signature.
    /// Keep this capability inside the verified, generation-fenced native adapter.
    pub fn sign(&self, message: &[u8]) -> Result<[u8; 64], KeyError> {
        if message.is_empty() || message.len() > MAX_SIGN_BYTES {
            return Err(KeyError::InvalidInput);
        }
        let digest = Sha256::digest(message);
        let mut signature = [0; 64];
        let mut len = 0;
        // CNG receives the already-computed SHA-256 and an ECDSA signature buffer.
        status(unsafe {
            NCryptSignHash(
                self.key.0,
                ptr::null(),
                digest.as_ptr(),
                digest.len() as u32,
                signature.as_mut_ptr(),
                signature.len() as u32,
                &mut len,
                NCRYPT_SILENT_FLAG,
            )
        })?;
        if len != signature.len() as u32 {
            return Err(KeyError::KeyPolicy);
        }
        Ok(signature)
    }
}

struct LocalBlob(CRYPT_INTEGER_BLOB);

impl LocalBlob {
    fn bytes(&self) -> Result<&[u8], KeyError> {
        if self.0.pbData.is_null()
            || self.0.cbData == 0
            || self.0.cbData as usize > MAX_PROTECTED_BYTES
        {
            return Err(KeyError::Protection);
        }
        // Successful DPAPI returns an allocation with cbData initialized bytes.
        Ok(unsafe { slice::from_raw_parts(self.0.pbData, self.0.cbData as usize) })
    }
}

impl Drop for LocalBlob {
    fn drop(&mut self) {
        if !self.0.pbData.is_null() {
            // DPAPI allocates this buffer. Wipe it before returning it to LocalFree.
            unsafe {
                slice::from_raw_parts_mut(self.0.pbData, self.0.cbData as usize).zeroize();
                LocalFree(self.0.pbData.cast());
            }
        }
    }
}

fn as_blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    // The DPAPI input buffers use mutable pointer types but are read-only.
    CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    }
}

/// Wrap peer state before storing it in the owner’s atomic repository.
pub fn protect_peer_state(scope: &DeviceScope, plaintext: &[u8]) -> Result<Vec<u8>, KeyError> {
    if plaintext.is_empty() || plaintext.len() > MAX_PEER_STATE_BYTES {
        return Err(KeyError::InvalidInput);
    }
    let mut wrapped = Zeroizing::new(Vec::with_capacity(PEER_HEADER.len() + 32 + plaintext.len()));
    wrapped.extend_from_slice(PEER_HEADER);
    wrapped.extend_from_slice(&Sha256::digest(plaintext));
    wrapped.extend_from_slice(plaintext);
    let mut out = LocalBlob(CRYPT_INTEGER_BLOB::default());
    // Bind ciphertext to the current Windows user and StudyFlow device scope.
    let ok = unsafe {
        CryptProtectData(
            &as_blob(&wrapped),
            ptr::null(),
            &as_blob(&scope.binding),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out.0,
        )
    };
    if ok == 0 {
        return Err(KeyError::Protection);
    }
    Ok(out.bytes()?.to_vec())
}

/// Decrypt peer state only after the live owner repository authorizes its read.
pub fn unprotect_peer_state(
    scope: &DeviceScope,
    ciphertext: &[u8],
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    if ciphertext.is_empty() || ciphertext.len() > MAX_PROTECTED_BYTES {
        return Err(KeyError::InvalidInput);
    }
    let mut out = LocalBlob(CRYPT_INTEGER_BLOB::default());
    // Pass precisely the same scope entropy, with UI and descriptions disabled.
    let ok = unsafe {
        CryptUnprotectData(
            &as_blob(ciphertext),
            ptr::null_mut(),
            &as_blob(&scope.binding),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out.0,
        )
    };
    if ok == 0 {
        return Err(KeyError::Protection);
    }
    let payload = out
        .bytes()?
        .strip_prefix(PEER_HEADER)
        .ok_or(KeyError::Protection)?;
    let (checksum, plaintext) = payload.split_at_checked(32).ok_or(KeyError::Protection)?;
    if plaintext.is_empty()
        || plaintext.len() > MAX_PEER_STATE_BYTES
        || checksum != Sha256::digest(plaintext).as_slice()
    {
        return Err(KeyError::Protection);
    }
    Ok(Zeroizing::new(plaintext.to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::{signature::Verifier, Signature, VerifyingKey};
    use std::time::{SystemTime, UNIX_EPOCH};
    use windows_sys::Win32::Security::Cryptography::{NCryptDeleteKey, BCRYPT_ECCPRIVATE_BLOB};

    struct TestKey(WindowsDeviceSigner);

    impl Drop for TestKey {
        fn drop(&mut self) {
            // This deletes only the unique synthetic key created by this test.
            if unsafe { NCryptDeleteKey(self.0.key.0, NCRYPT_SILENT_FLAG) } == 0 {
                self.0.key.0 = 0;
            }
        }
    }

    #[test]
    fn persisted_cng_signing_key_reopens_and_denies_private_export() {
        let scope =
            DeviceScope::new("demo-studyflow", "testOwner", "testWorkspace", "pc1").unwrap();
        let slot = format!(
            "test_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let created = TestKey(WindowsDeviceSigner::create(&scope, &slot).unwrap());
        let public_key = created.0.public_key();
        let reopened = WindowsDeviceSigner::open(&scope, &slot, &public_key).unwrap();
        let raw = reopened.sign(b"studyflow-lan synthetic signature").unwrap();
        VerifyingKey::from_sec1_bytes(&public_key)
            .unwrap()
            .verify(
                b"studyflow-lan synthetic signature",
                &Signature::from_slice(&raw).unwrap(),
            )
            .unwrap();
        assert!(matches!(
            WindowsDeviceSigner::create(&scope, &slot),
            Err(KeyError::Exists)
        ));
        assert!(matches!(
            WindowsDeviceSigner::open(&scope, &slot, &[0; 65]),
            Err(KeyError::KeyPolicy)
        ));

        let mut bytes = Zeroizing::new([0; 104]);
        let mut len = 0;
        // The attempted private export must fail even with a sufficiently large output buffer.
        let result = unsafe {
            NCryptExportKey(
                reopened.key.0,
                0,
                BCRYPT_ECCPRIVATE_BLOB,
                ptr::null(),
                bytes.as_mut_ptr(),
                bytes.len() as u32,
                &mut len,
                NCRYPT_SILENT_FLAG,
            )
        };
        assert_ne!(result, 0);
    }

    #[test]
    fn dpapi_reopen_rejects_another_owner_device_and_tampering() {
        let scope =
            DeviceScope::new("demo-studyflow", "testOwner", "testWorkspace", "pc1").unwrap();
        let other_owner =
            DeviceScope::new("demo-studyflow", "otherOwner", "testWorkspace", "pc1").unwrap();
        let other_device =
            DeviceScope::new("demo-studyflow", "testOwner", "testWorkspace", "pc2").unwrap();
        let plaintext = b"synthetic peer secret";
        let mut sealed = protect_peer_state(&scope, plaintext).unwrap();
        assert!(!sealed
            .windows(plaintext.len())
            .any(|candidate| candidate == plaintext));
        assert_eq!(
            unprotect_peer_state(&scope, &sealed).unwrap().as_slice(),
            plaintext
        );
        assert!(unprotect_peer_state(&other_owner, &sealed).is_err());
        assert!(unprotect_peer_state(&other_device, &sealed).is_err());
        let middle = sealed.len() / 2;
        sealed[middle] ^= 0x01;
        assert!(unprotect_peer_state(&scope, &sealed).is_err());
    }
}
