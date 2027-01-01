//! The helper is a byte-checked copy of the installed app, never downloaded
//! executable code. It derives all paths from its own location. No caller
//! provides an installation directory, command line or executable name.
use super::*;
use std::{
    io::Write,
    path::PathBuf,
    process::{Child, Command},
    thread::sleep,
    time::{Duration, Instant},
};
use uuid::Uuid;
const PREFIX: &str = ".studyflow-update-";
const BOOT: &str = "STUDYFLOW_BOOT_PROBE";
const FAILED: &str = "STUDYFLOW_UPDATE_FAILED";
const APP: &str = "studyflow.exe";
const APPLY: &str = "apply.exe";
const NEXT: &str = "next.bin";
const OLD: &str = "previous.bin";
const PLAN: &str = "plan.json";
const HEALTH: &str = "started";
const TICK: Duration = Duration::from_millis(200);
fn write(path: &Path, data: &[u8]) -> Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    file.write_all(data)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())
}
fn clean(dir: &Path) {
    if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.is_symlink()) {
        return;
    }
    for name in [NEXT, OLD, PLAN, HEALTH, APPLY] {
        let _ = fs::remove_file(dir.join(name));
    }
    let _ = fs::remove_dir(dir);
}
fn id(dir: &Path) -> Option<Uuid> {
    let name = dir.file_name()?.to_str()?.strip_prefix(PREFIX)?;
    Uuid::parse_str(name).ok().filter(|v| v.to_string() == name)
}
fn executable() -> Result<PathBuf> {
    std::env::current_exe().map_err(|e| e.to_string())
}
pub fn installed() -> Result<PathBuf> {
    let path = executable()?;
    if !path
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case(APP))
    {
        return Err("Use the installed Windows app".into());
    }
    Ok(path)
}

#[cfg(windows)]
fn free_bytes(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let path = dir.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let mut available = 0;
    // SAFETY: path is NUL-terminated, output is a valid u64, other outputs are optional.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            path.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(available)
}
#[cfg(not(windows))]
fn free_bytes(_: &Path) -> Option<u64> {
    None
}

fn require_space(available: u64, base: u64, target: u64) -> Result<()> {
    if available < 2 * base + target + 1024 * 1024 {
        return Err("Not enough free space to stage this update.".into());
    }
    Ok(())
}

// Stage and flush on the same volume. The backup is fully allocated before exit.
pub fn stage(env: &Envelope, key: &str, version: &str, target: &[u8]) -> Result<()> {
    let current = installed()?;
    let plan = env.authenticate(key)?;
    let base = read_file(&current, MAX_FILE)?;
    let patch = plan.select(version, &base)?;
    if !plan.target.matches(target) {
        return Err("Wrong staged application".into());
    }
    if let Some(available) = free_bytes(current.parent().ok_or("Missing install directory")?) {
        require_space(available, base.len() as u64, target.len() as u64)?;
    }
    let dir = current.with_file_name(format!("{PREFIX}{}", Uuid::new_v4()));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let result = (|| {
        write(
            &dir.join(PLAN),
            &serde_json::to_vec(env).map_err(|e| e.to_string())?,
        )?;
        write(&dir.join(NEXT), target)?;
        write(&dir.join(OLD), &base)?;
        let helper = dir.join(APPLY);
        write(&helper, &base)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for path in [&helper, &dir.join(NEXT), &dir.join(OLD)] {
                fs::set_permissions(path, fs::Permissions::from_mode(0o700))
                    .map_err(|e| e.to_string())?;
            }
        }
        if !patch.base.matches(&read_file(&helper, MAX_FILE)?) {
            return Err("Helper verification failed".into());
        }
        Command::new(helper)
            .arg("--studyflow-apply")
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        clean(&dir)
    }
    result
}

fn replace(from: &Path, to: &Path, expected: &Artifact, replacement: &Artifact) -> Result<()> {
    if !replacement.matches(&read_file(from, MAX_FILE)?)
        || !expected.matches(&read_file(to, MAX_FILE)?)
    {
        return Err("Update files changed".into());
    }
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if Instant::now() >= deadline => return Err(e.to_string()),
            Err(_) => sleep(TICK),
        }
    }
}

fn boot(child: &mut Child, dir: &Path, timeout: Duration) -> bool {
    let start = Instant::now();
    let pid = child.id().to_string();
    while start.elapsed() < timeout {
        if !matches!(child.try_wait(), Ok(None)) {
            return false;
        }
        if read_file(&dir.join(HEALTH), 32).is_ok_and(|v| v == pid.as_bytes()) {
            sleep(Duration::from_secs(2));
            return matches!(child.try_wait(), Ok(None));
        }
        sleep(TICK);
    }
    let _ = child.kill();
    let _ = child.wait();
    false
}

fn apply(dir: &Path, key: &str, version: &str) -> Result<()> {
    let token = id(dir).ok_or("Missing staging ID")?;
    if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !m.is_symlink()) {
        return Err("Unsafe staging directory".into());
    }
    let env: Envelope = serde_json::from_slice(&read_file(&dir.join(PLAN), 65536)?)
        .map_err(|_| "Invalid staged release")?;
    let plan = env.authenticate(key)?;
    let app = dir.parent().ok_or("No installation")?.join(APP);
    let base = plan.select(version, &read_file(&dir.join(APPLY), MAX_FILE)?)?;
    let old = dir.join(OLD);
    if !base.base.matches(&read_file(&old, MAX_FILE)?) {
        return Err("Missing rollback copy".into());
    }
    let launch_previous = || -> Result<()> {
        if !base.base.matches(&read_file(&app, MAX_FILE)?) {
            return Err("Rollback verification failed".into());
        }
        Command::new(&app)
            .env_remove(BOOT)
            .env(FAILED, "1")
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    };
    if replace(&dir.join(NEXT), &app, &base.base, &plan.target).is_err() {
        return launch_previous();
    }
    if !plan.target.matches(&read_file(&app, MAX_FILE)?) {
        return Err("Installed image changed".into());
    }
    let ready = Command::new(&app)
        .env_remove(FAILED)
        .env(BOOT, token.to_string())
        .spawn()
        .is_ok_and(|mut child| boot(&mut child, dir, Duration::from_secs(90)));
    #[cfg(windows)]
    if ready {
        let _ = refresh_display_version(&app, &plan.version);
    }
    if !ready {
        replace(&old, &app, &plan.target, &base.base)?;
        launch_previous()?;
    }
    Ok(())
}

// NSIS keeps this entry under the current user. Never create registry keys,
// change another installation or request elevation to update display metadata.
#[cfg(windows)]
fn refresh_display_version(app: &Path, version: &str) -> std::io::Result<()> {
    use winreg::{
        enums::{KEY_QUERY_VALUE, KEY_SET_VALUE},
        HKCU,
    };
    let key = HKCU.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Uninstall\StudyFlow Offline",
        KEY_QUERY_VALUE | KEY_SET_VALUE,
    )?;
    let location: String = key.get_value("InstallLocation")?;
    if Path::new(location.trim_matches('"')).canonicalize()?
        == app.parent().unwrap().canonicalize()?
    {
        key.set_value("DisplayVersion", &version)?;
    }
    Ok(())
}

pub fn helper(key: &str, version: &str) -> bool {
    if std::env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new("--studyflow-apply")) {
        return false;
    }
    let Ok(path) = executable() else { return false };
    if path.file_name() != Some(std::ffi::OsStr::new(APPLY)) {
        return false;
    }
    if let Some(dir) = path.parent() {
        if apply(dir, key, version).is_ok() {
            clean(dir);
        }
    }
    true
}

// Called by the main window only after the workspace and React tree mounted.
pub fn started() -> bool {
    let failed = std::env::var_os(FAILED).is_some();
    let Ok(path) = installed() else { return failed };
    let Some(root) = path.parent() else {
        return failed;
    };
    if let Ok(token) = std::env::var(BOOT).unwrap_or_default().parse::<Uuid>() {
        let dir = root.join(format!("{PREFIX}{token}"));
        if id(&dir) == Some(token) && dir.join(PLAN).is_file() {
            let _ = write(&dir.join(HEALTH), std::process::id().to_string().as_bytes());
        }
    }
    // The helper cannot remove itself while Windows has the image mapped.
    let root = root.to_owned();
    std::thread::spawn(move || {
        sleep(Duration::from_secs(8));
        if let Ok(entries) = fs::read_dir(root) {
            for e in entries.flatten() {
                let path = e.path();
                if id(&path).is_some()
                    && (!path.join(PLAN).exists()
                        || (!path.join(OLD).exists()
                            && e.metadata()
                                .and_then(|m| m.modified())
                                .ok()
                                .and_then(|t| t.elapsed().ok())
                                .is_some_and(|t| t.as_secs() > 86400)))
                {
                    clean(&path);
                }
            }
        }
    });
    failed
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn space_budget_includes_helper_and_rollback() {
        let limit = 1024 * 1024 + 3 * 4096;
        assert!(require_space(limit - 1, 4096, 4096).is_err());
        assert!(require_space(limit, 4096, 4096).is_ok());
    }
    #[test]
    fn failed_install_leaves_original_in_place() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join(APP);
        let next = root.path().join(NEXT);
        let original = b"verified";
        let expected = Artifact {
            size: original.len() as u64,
            sha256: format!("{:x}", Sha256::digest(original)),
        };
        write(&current, original).unwrap();
        write(&next, b"changed during staging").unwrap();
        assert!(replace(&next, &current, &expected, &expected).is_err());
        assert_eq!(fs::read(current).unwrap(), original);
    }
}
