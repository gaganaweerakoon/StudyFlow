# StudyFlow Windows LAN keys

Use the crate from the trusted native owner boundary. Keep key creation, signing and vault operations scoped to the original verified owner generation.

1. Build a `DeviceScope` from the verified Firebase project and UID, selected workspace, and enrolled device ID.
2. During authenticated enrollment, create a new `WindowsDeviceSigner` slot and enroll its public key. Credential refresh and later starts open the exact enrolled public key in the existing slot. Reinstallation or key loss requires a new slot and reenrollment. Revocation is recorded by the enrollment authority and peer store.
3. Load the authority’s 65-byte P-256 public point from pinned native configuration. Verify the signed `LanCredential` against the current scope, CNG public key, Windows platform and native time with `EnrollmentAuthority::verify_windows`. Pass the resulting `VerifiedWindowsEnrollment` into the native LAN boundary and fence later use by the live session generation and credential expiry.
4. Use `WindowsDeviceSigner::sign` for the exact enrollment and LAN handshake messages. It hashes the input with SHA-256 and returns the raw 64-byte ECDSA signature. The local private key remains in the Windows Software Key Storage Provider with a signing-only, zero-export policy. Keep raw signing access inside trusted native code.
5. Serialize the LAN peer state and call `protect_peer_state`. Use the returned bytes as the only peer-state content in the owner repository entity keyed by `DeviceScope::peer_record_key`. CAS the ciphertext and revision in the original generation-fenced repository, with no outbox envelope. For a read, obtain ciphertext under the same fence before calling `unprotect_peer_state`. A failed owner, CAS or DPAPI check makes the state unavailable. Reopen and reread after an interrupted CAS before retrying the edit.

The protected peer state is bound to the current Windows user and StudyFlow device scope. Repeated protection of the same plaintext produces different ciphertext. Use a fresh operation ID for each CAS of a newly protected value. The protection primitives do not register a route or open a database. This crate does not assume a TPM.

Run `cargo test --locked` from this directory. The portable tests check scope isolation and pinned enrollment. Windows additionally runs CNG key persistence, non-exportability, signature verification, and DPAPI scope and tampering checks. A target `cargo check` compiles those tests and cannot establish installed Windows behavior.

[CNG key storage properties](https://learn.microsoft.com/en-us/windows/win32/seccng/key-storage-property-identifiers) · [CNG signing](https://learn.microsoft.com/en-us/windows/win32/seccng/signing-data-with-cng) · [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/seccrypto/example-c-program-using-cryptprotectdata) · [LAN protocol](../../contracts/sync/lan-v1/README.md)
