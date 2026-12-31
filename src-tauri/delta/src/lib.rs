//! Signed StudyFlow Windows updates. All executable and patch digests are
//! covered by the same version-bound Minisign signature as the release plan.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::Path};

pub mod install;
mod patch;
pub const PRODUCT: &str = "io.github.gaganaweerakoon.studyflowoffline";
pub const FORMAT: &str = "studyflow/windows-x86_64/bsdiff40/v1";
pub const MAX_FILE: u64 = 96 * 1024 * 1024;
pub const MAX_PATCH: u64 = 24 * 1024 * 1024;
const RELEASES: &str = "https://github.com/gaganaweerakoon/StudyFlow/releases/download";
pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Artifact {
    pub size: u64,
    pub sha256: String,
}
impl Artifact {
    pub fn matches(&self, bytes: &[u8]) -> bool {
        self.size == bytes.len() as u64 && format!("{:x}", Sha256::digest(bytes)) == self.sha256
    }
    fn valid(&self, limit: u64) -> bool {
        self.size > 0
            && self.size <= limit
            && self.sha256.len() == 64
            && self.sha256.bytes().all(|b| b.is_ascii_hexdigit())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub from: String,
    pub base: Artifact,
    pub patch: Artifact,
    pub url: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub format: String,
    pub product: String,
    pub layout: String,
    pub version: String,
    pub installer: Artifact,
    pub url: String,
    pub signature: String,
    pub target: Artifact,
    pub patches: Vec<Patch>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub manifest: String,
    pub signature: String,
}

fn decode(value: &str) -> Result<String> {
    String::from_utf8(
        STANDARD
            .decode(value.trim())
            .map_err(|_| "Invalid signature encoding")?,
    )
    .map_err(|_| "Invalid signature text".into())
}
pub fn stable(s: &str) -> Result<semver::Version> {
    let v = semver::Version::parse(s).map_err(|_| "Invalid release version")?;
    if s.len() > 32 || !v.pre.is_empty() || !v.build.is_empty() {
        return Err("Expected a stable release".into());
    }
    Ok(v)
}
pub fn installer_url(version: &str) -> String {
    format!("{RELEASES}/v{version}/StudyFlow-Offline_{version}_x64-setup.exe")
}
impl Envelope {
    pub fn authenticate(&self, key: &str) -> Result<Plan> {
        if self.manifest.len() > 32768 || self.signature.len() > 2048 {
            return Err("Oversized manifest".into());
        }
        let pk = PublicKey::decode(&decode(key)?).map_err(|_| "Invalid updater key")?;
        let sig = Signature::decode(&decode(&self.signature)?)
            .map_err(|_| "Invalid manifest signature")?;
        pk.verify(self.manifest.as_bytes(), &sig, false)
            .map_err(|_| "Untrusted manifest")?;
        let plan: Plan =
            serde_json::from_str(&self.manifest).map_err(|_| "Unknown patch format")?;
        if sig
            .trusted_comment()
            .split('\t')
            .filter_map(|s| s.strip_prefix("version:"))
            .collect::<Vec<_>>()
            != [plan.version.as_str()]
        {
            return Err("Manifest signature version mismatch".into());
        }
        plan.validate()?;
        Ok(plan)
    }
}
impl Plan {
    fn validate(&self) -> Result<()> {
        let target = stable(&self.version)?;
        if self.product != PRODUCT
            || self.format != FORMAT
            || self.layout.len() != 64
            || !self.layout.bytes().all(|b| b.is_ascii_hexdigit())
            || (self.layout == "0".repeat(64) && !self.patches.is_empty())
            || !self.target.valid(MAX_FILE)
            || !self.installer.valid(MAX_FILE)
            || self.url != installer_url(&self.version)
            || self.signature.is_empty()
            || self.patches.len() > 5
        {
            return Err("Incompatible update".into());
        }
        for (i, p) in self.patches.iter().enumerate() {
            let source = stable(&p.from)?;
            if source >= target
                || source.major != target.major
                || self.patches[..i].iter().any(|q| q.from == p.from)
                || !p.base.valid(MAX_FILE)
                || !p.patch.valid(MAX_PATCH)
                || p.patch.size * 10 > self.installer.size * 7
                || p.url
                    != format!(
                        "{RELEASES}/v{}/StudyFlow-{}-to-{}-x64.bsdiff",
                        self.version, p.from, self.version
                    )
            {
                return Err("Incompatible patch".into());
            }
        }
        Ok(())
    }
    pub fn select(&self, version: &str, base: &[u8]) -> Result<&Patch> {
        self.patches
            .iter()
            .find(|p| p.from == version && p.base.matches(base))
            .ok_or("No matching local build".into())
    }
    pub fn reconstruct(&self, version: &str, base: &[u8], bytes: &[u8]) -> Result<Vec<u8>> {
        let p = self.select(version, base)?;
        if !p.patch.matches(bytes) {
            return Err("Patch verification failed".into());
        }
        let result =
            patch::apply(base, bytes, self.target.size as usize).map_err(|_| "Damaged patch")?;
        if !self.target.matches(&result) {
            return Err("Reconstructed application failed verification".into());
        }
        Ok(result)
    }
}
pub fn read_file(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let info = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !info.is_file() || info.len() > limit {
        return Err("Unexpected update file".into());
    }
    let mut out = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut out))
        .map_err(|e| e.to_string())?;
    if out.len() as u64 != info.len() {
        return Err("Update file changed".into());
    }
    Ok(out)
}

#[cfg(test)]
mod policy {
    use super::*;

    fn candidate(from: &str) -> Plan {
        let target = Artifact {
            size: 1200,
            sha256: "a".repeat(64),
        };
        Plan {
            version: "2.6.0".into(),
            product: PRODUCT.into(),
            format: FORMAT.into(),
            layout: "a".repeat(64),
            url: installer_url("2.6.0"),
            installer: target.clone(),
            signature: "test".into(),
            target: target.clone(),
            patches: vec![Patch {
                from: from.into(),
                base: target.clone(),
                patch: Artifact {
                    size: 840,
                    ..target
                },
                url: format!("{RELEASES}/v2.6.0/StudyFlow-{from}-to-2.6.0-x64.bsdiff"),
            }],
        }
    }

    #[test]
    fn only_forward_same_major_and_compatible_builds() {
        for version in ["1.9.9", "2.6.0", "2.6.1", "2.5.1-beta", "2.5.1+other"] {
            assert!(candidate(version).validate().is_err(), "{version}");
        }
        let plan = candidate("2.5.0");
        assert!(plan.validate().is_ok());
        let mut bad = plan.clone();
        bad.format = FORMAT.replace("x86_64", "arm64");
        assert!(bad.validate().is_err());
        bad = plan.clone();
        bad.patches[0].patch.size += 1;
        assert!(bad.validate().is_err());
        bad = plan.clone();
        bad.patches[0].url.push_str("?alternate");
        assert!(bad.validate().is_err());
        bad = plan;
        bad.target.size = MAX_FILE + 1;
        assert!(bad.validate().is_err());
    }
}
