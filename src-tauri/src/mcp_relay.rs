// Built only with the explicit MCP feature. Never execute a caller-supplied
// command or path. Verify both packaged files against the build-time hashes.
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

#[derive(Default)]
pub struct Relay(Mutex<Option<Child>>);

fn terminate(slot: &mut Option<Child>) {
    if let Some(mut child) = slot.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        if let Ok(child) = self.0.get_mut() {
            terminate(child);
        }
    }
}

fn verify(path: &Path, expected: &str) -> Result<(), String> {
    let mut file = std::fs::File::open(path).map_err(|_| "Relay missing")?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher).map_err(|_| "Cannot verify relay")?;
    if format!("{:x}", hasher.finalize()) != expected {
        return Err("Relay integrity check failed".into());
    }
    Ok(())
}

#[tauri::command]
pub fn stop_mcp_relay(window: tauri::Window, state: tauri::State<'_, Relay>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Unavailable".into());
    }
    let mut slot = state.0.lock().map_err(|_| "Relay busy")?;
    terminate(&mut slot);
    Ok(())
}

#[tauri::command]
pub async fn start_mcp_relay(
    window: tauri::Window,
    state: tauri::State<'_, Relay>,
    origin: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Unavailable".into());
    }
    let url = url::Url::parse(&origin).map_err(|_| "Invalid origin")?;
    if url.scheme() != "https" || url.domain().is_none() || url.origin().ascii_serialization() != origin {
        return Err("Enter only a trusted HTTPS origin".into());
    }
    let mut slot = state.0.lock().map_err(|_| "Relay busy")?;
    terminate(&mut slot);
    let exe = std::env::current_exe().map_err(|_| "Application not found")?;
    let dir = exe.parent().ok_or("Missing application directory")?.join("studyflow-relay");
    let node = dir.join("node.exe");
    let script = dir.join("relay.cjs");
    verify(&node, include_str!("../target/release/studyflow-relay/node.exe.sha256"))?;
    verify(&script, include_str!("../target/release/studyflow-relay/relay.cjs.sha256"))?;
    let mut cmd = Command::new(node);
    cmd.current_dir(&dir)
        .env_clear()
        .arg(script)
        .arg(origin)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for name in ["SystemRoot", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(name) {
            cmd.env(name, value);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn().map_err(|_| "Could not start relay")?;
    let stdout = child.stdout.take().ok_or("Missing relay pipe")?;
    *slot = Some(child);
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut key = String::new();
        if BufReader::new(stdout.take(96)).read_line(&mut key).is_ok() {
            let _ = tx.send(key);
        }
    });
    if let Ok(line) = rx.recv_timeout(Duration::from_secs(8)) {
        let key = line.trim();
        if key.len() == 43 && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
            return Ok(key.to_owned());
        }
    }
    terminate(&mut slot);
    Err("Check whether a relay is already running".into())
}
