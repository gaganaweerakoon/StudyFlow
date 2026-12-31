//! CI-only harness. Never registered as a StudyFlow command or bundled.
use std::{env, fs, path::Path};
use studyflow_delta::{install, read_file, Envelope, MAX_FILE};

fn main() {
    let key = fs::read_to_string("test.key.pub").unwrap();
    let version = env::var("BASE_VERSION").unwrap();
    if install::helper(&key, &version) {
        return;
    }
    if env::var_os("STUDYFLOW_BOOT_PROBE").is_some() {
        if env::var_os("FAIL_BOOT").is_some() {
            std::process::exit(71)
        }
        install::started();
        std::thread::sleep(std::time::Duration::from_secs(3));
        fs::write("healthy", b"ok").unwrap();
        return;
    }
    if env::var_os("STUDYFLOW_UPDATE_FAILED").is_some() {
        fs::write("rolled-back", b"ok").unwrap();
        return;
    }
    let signed: Envelope = serde_json::from_slice(&fs::read("signed.json").unwrap()).unwrap();
    let mut forged = signed.clone();
    forged.manifest.push(' ');
    assert!(forged.authenticate(&key).is_err());
    let plan = signed.authenticate(&key).unwrap();
    let mut base = read_file(Path::new("base.bin"), MAX_FILE).unwrap();
    let mut patch = fs::read("patch.bin").unwrap();
    let result = plan.reconstruct(&version, &base, &patch).unwrap();
    assert_eq!(result, fs::read("target.bin").unwrap());
    assert!(plan.select(&plan.version, &base).is_err());
    assert!(plan
        .reconstruct(&version, &base, &patch[..patch.len() - 1])
        .is_err());
    patch[0] ^= 1;
    assert!(plan.reconstruct(&version, &base, &patch).is_err());
    patch[0] ^= 1;
    base[0] ^= 1;
    assert!(plan.reconstruct(&version, &base, &patch).is_err());
    if env::args().nth(1).as_deref() == Some("install") {
        install::stage(&signed, &key, &version, &result).unwrap();
    }
}
