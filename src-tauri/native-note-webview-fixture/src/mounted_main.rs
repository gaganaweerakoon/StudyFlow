//! Opt-in Windows harness only. No production command or path opens here.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Mutex},
};
use studyflow_storage::native_note_candidate::{
    wire::{FixtureWireHead, FixtureWireOrdinary, FixtureWireOrdinaryAck},
    Binding, CandidateError, NativeNoteCandidate, NoteDraft, VerifiedNote,
};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const TITLE: &str = "Mounted exact Sinhala fixture";
const BODY: &str = "**තාපය** · ක\u{200d}්‍රමය / ක්\u{200c}රමය · Cafe\u{0301}\n\nEdited exact draft.  ";
const TASK_TITLE: &str = "Stage D unrelated fixture task";
const TASK_DESCRIPTION: &str = "Synthetic unrelated ordinary edit";
const PREFIX: &str = "studyflow-mounted-note-fixture-";
const PREFLIGHT: &str = "STUDYFLOW_MOUNTED_NOTES_PREFLIGHT";
const WINDOW: &str = "mounted-fixture";
const SUBJECT: &str = "fixture-subject";
const UNIT: &str = "fixture-unit";
const CHAPTER: &str = "fixture-chapter";

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase { Run, Interrupt, Recover, Reopen }

impl Phase {
    fn from_arg(value: &str) -> Result<Self> {
        match value {
            "run" => Ok(Self::Run), "interrupt" => Ok(Self::Interrupt),
            "recover" => Ok(Self::Recover), "reopen" => Ok(Self::Reopen),
            _ => Err("invalid_fixture_phase"),
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Run => "run", Self::Interrupt => "interrupt", Self::Recover => "recover", Self::Reopen => "reopen",
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reference {
    binding: Binding,
    revision: u64,
    operation_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SubmitIntent {
    binding: Binding,
    revision: u64,
    operation_id: String,
    draft: NoteDraft,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CloseProof {
    binding: Binding,
    revision: u64,
    snapshot_hash: String,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReopenReceipt {
    binding: Binding,
    revision: u64,
    operation_id: String,
    task_id: String,
}

struct Operation {
    reference: Reference,
    proof: Option<VerifiedNote>,
    acknowledged: bool,
}

#[derive(Default)]
struct Lane {
    operation: Option<Operation>,
    task_saved_during_close: bool,
    finalized: bool,
}

struct Fixture {
    phase: Phase,
    cold: bool,
    profile: PathBuf,
    path: PathBuf,
    binding: Binding,
    prior: Option<ReopenReceipt>,
    lane: Mutex<Lane>,
    close_requested: AtomicBool,
}

fn uuid(value: &str) -> bool {
    value.len() == 36 && value.bytes().enumerate().all(|(i, b)| match i {
        8 | 13 | 18 | 23 => b == b'-',
        14 => b == b'4',
        19 => matches!(b, b'8' | b'9' | b'a' | b'b'),
        _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
    })
}

fn hex(value: &str, length: usize) -> bool {
    value.len() == length && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn require_hosted(session: &str) -> Result<()> {
    if !cfg!(target_os = "windows") || !uuid(session)
        || std::env::var("GITHUB_ACTIONS").ok().as_deref() != Some("true")
        || std::env::var("RUNNER_ENVIRONMENT").ok().as_deref() != Some("github-hosted")
        || std::env::var("RUNNER_OS").ok().as_deref() != Some("Windows")
        || std::env::var(PREFLIGHT).ok().as_deref() != Some(session)
    {
        return Err("sterile_hosted_windows_preflight_required");
    }
    if std::env::vars_os().any(|(key, _)| {
        let name = key.to_string_lossy().to_ascii_uppercase();
        name.starts_with("WEBVIEW2_") || name.starts_with("COREWEBVIEW2_")
    }) { return Err("webview_override_detected"); }
    Ok(())
}

fn fs_error(_: std::io::Error) -> &'static str { "fixture_fs_error" }

fn safe_file(profile: &Path, name: &str) -> Result<PathBuf> {
    let path = profile.join(name);
    if !fs::symlink_metadata(&path).map_err(fs_error)?.file_type().is_file()
        || path.canonicalize().map_err(fs_error)? != path
    { return Err("unsafe_fixture_file"); }
    Ok(path)
}

fn read_small(profile: &Path, name: &str, max: u64) -> Result<String> {
    let path = safe_file(profile, name)?;
    let mut text = String::new();
    fs::File::open(path).map_err(fs_error)?.take(max + 1).read_to_string(&mut text).map_err(fs_error)?;
    if text.len() as u64 > max { return Err("oversized_fixture_marker"); }
    Ok(text)
}

fn create_marker(profile: &Path, name: &str, text: &str) -> Result<()> {
    let mut out = OpenOptions::new().create_new(true).write(true).open(profile.join(name)).map_err(fs_error)?;
    out.write_all(text.as_bytes()).map_err(fs_error)?;
    out.sync_all().map_err(fs_error)
}

fn storage_error(error: CandidateError) -> &'static str {
    match error {
        CandidateError::StaleRevision => "stale_fixture_revision",
        CandidateError::StaleWorkspace => "stale_fixture_scope",
        CandidateError::PendingVerification => "fixture_pending",
        _ => "fixture_storage_rejected",
    }
}

fn snapshot(raw: &str) -> Result<Value> {
    serde_json::from_str(raw).map_err(|_| "fixture_json_rejected")
}

fn seed(cold: bool) -> Value {
    json!({
        "subjects": [{
            "id": SUBJECT, "name": "Synthetic science", "code": "FIX", "color": "#4652aa", "icon": "flask",
            "instructor": "Fixture", "totalHours": 0, "weeklyTargetHours": 0, "lastStudied": "",
            "nextExamDate": "", "nextExamTitle": "", "currentGrade": "", "targetGrade": "",
            "units": [{"id": UNIT, "title": "Fixture unit"}],
            "chapters": [{"id": CHAPTER, "unitId": UNIT, "title": "Fixture chapter", "topics": []}]
        }],
        "notes": if cold { vec![same_title_note()] } else { Vec::new() },
        "tasks": [], "folders": [{"id":"notes","name":"Notes"}]
    })
}

fn expected_note(operation_id: &str) -> Value {
    json!({
        "id": format!("notebook-import-{operation_id}"), "folderId": "notes", "subjectId": SUBJECT,
        "syllabusLinks": {"chapterIds": [CHAPTER], "unitIds": []},
        "title": TITLE, "content": BODY, "updatedAt": "Just now", "pinned": false,
        "tags": [], "linkedResources": [], "attachments": [], "pdfHighlights": []
    })
}

fn same_title_note() -> Value {
    let mut known = expected_note("unused");
    known["id"] = json!("unrelated-same-title");
    known["content"] = json!("Unrelated same-title synthetic note; never replace it.");
    known
}

fn exact_notes(data: &Value, operation_id: &str, cold: bool) -> bool {
    data["notes"].as_array().is_some_and(|notes| {
        notes.len() == (if cold { 2 } else { 1 })
            && notes[0] == expected_note(operation_id)
            && (!cold || notes[1] == same_title_note())
    })
}

fn task_id(data: &Value) -> Option<&str> {
    let tasks = data["tasks"].as_array()?;
    if tasks.len() != 1 { return None; }
    let task = &tasks[0];
    let id = task["id"].as_str()?;
    if id.strip_prefix("tsk-").is_some_and(uuid)
        && *task == json!({
            "id":id, "title":TASK_TITLE, "description":TASK_DESCRIPTION, "subjectId":SUBJECT,
            "estimatedMinutes":2, "status":"todo", "priority":"low", "dueDate":"", "dueLabel":"", "subtasks":[]
        })
    { Some(id) } else { None }
}

fn matching_task_only(before: &Value, after: &Value, operation_id: &str, cold: bool) -> bool {
    if !exact_notes(before, operation_id, cold) || !exact_notes(after, operation_id, cold)
        || before["tasks"].as_array().is_none_or(|tasks| !tasks.is_empty()) || task_id(after).is_none()
    { return false; }
    let mut old = before.clone();
    let mut new = after.clone();
    old.as_object_mut().expect("checked fixture object").remove("tasks");
    new.as_object_mut().expect("checked fixture object").remove("tasks");
    old == new
}

impl Fixture {
    fn initialize(session: &str, phase: Phase) -> Result<Self> {
        let root = std::env::temp_dir().canonicalize().map_err(fs_error)?;
        let profile = root.join(format!("{PREFIX}{session}"));
        if matches!(phase, Phase::Run | Phase::Interrupt) {
            fs::create_dir(&profile).map_err(fs_error)?;
            create_marker(&profile, "fixture-session.txt", session)?;
            create_marker(&profile, "fixture-entry-phase.txt", phase.name())?;
            let db = profile.join("workspace.sqlite");
            let binding = NativeNoteCandidate::create_new(&db, &seed(phase == Phase::Interrupt)).map_err(storage_error)?
                .load().map_err(storage_error)?.binding;
            create_marker(&profile, "fixture-lineage.txt", &binding.workspace_id)?;
        }
        if !fs::symlink_metadata(&profile).map_err(fs_error)?.file_type().is_dir()
            || profile.canonicalize().map_err(fs_error)? != profile || profile.parent() != Some(root.as_path())
            || read_small(&profile, "fixture-session.txt", 36)? != session
        { return Err("unsafe_fixture_profile"); }
        let browser_profile = profile.join(format!("webview-{}", phase.name()));
        fs::create_dir(&browser_profile).map_err(fs_error)?;
        if !fs::symlink_metadata(&browser_profile).map_err(fs_error)?.file_type().is_dir()
            || browser_profile.canonicalize().map_err(fs_error)? != browser_profile
        { return Err("unsafe_webview_profile"); }
        let path = safe_file(&profile, "workspace.sqlite")?;
        let workspace_id = read_small(&profile, "fixture-lineage.txt", 32)?;
        if !hex(&workspace_id, 32) { return Err("invalid_fixture_lineage"); }
        let binding = Binding {workspace_id, generation:1};
        let cold = match read_small(&profile, "fixture-entry-phase.txt", 9)?.as_str() {
            "run" if matches!(phase, Phase::Run | Phase::Reopen) => false,
            "interrupt" if matches!(phase, Phase::Interrupt | Phase::Recover | Phase::Reopen) => true,
            _ => return Err("fixture_entry_phase_mismatch"),
        };
        let prior = if phase == Phase::Reopen {
            let required = if cold { "recover.passed" } else { "run.passed" };
            if read_small(&profile, required, 16)? != "verified\n" { return Err("previous_fixture_run_not_verified"); }
            let receipt: ReopenReceipt = serde_json::from_str(&read_small(&profile, "close-receipt.json", 1024)?)
                .map_err(|_| "invalid_reopen_receipt")?;
            if receipt.binding != binding || !uuid(&receipt.operation_id) { return Err("invalid_reopen_receipt"); }
            Some(receipt)
        } else { None };
        let fixture = Self {phase,cold,profile,path,binding,prior,lane:Mutex::new(Lane::default()),
            close_requested:AtomicBool::new(false)};
        let start = fixture.head(&fixture.binding)?;
        if let Some(receipt) = &fixture.prior {
            if fixture.close_receipt(&start, &receipt.operation_id)? != *receipt {
                return Err("fresh_reopen_proof_mismatch");
            }
        } else if phase == Phase::Recover {
            if fixture.profile.join("recover.passed").exists() || fixture.profile.join("close-receipt.json").exists() {
                return Err("fixture_recover_already_closed");
            }
            // Use only committed SQLite evidence. No draft or operation sidecar
            // is consumed; the native receipt already pins this scope/revision.
            let operation_id = start.pending_operation_id.as_deref().ok_or("fixture_pending_recovery_missing")?;
            let data = snapshot(&start.snapshot_json)?;
            if !uuid(operation_id) || start.revision != 3 || !exact_notes(&data, operation_id, true) ||
                data["tasks"].as_array().is_none_or(|tasks| !tasks.is_empty())
            { return Err("fixture_cold_head_mismatch"); }
            let verified = NativeNoteCandidate::read_verified(&fixture.path, &start.binding, operation_id)
                .map_err(storage_error)?;
            if verified.revision != start.revision || verified.note != expected_note(operation_id) {
                return Err("fixture_cold_native_proof_mismatch");
            }
            let reference = Reference {
                binding:start.binding.clone(), revision:start.revision - 1, operation_id:operation_id.to_owned(),
            };
            // The startup proof admits only this mode; explicit renderer
            // inspection must still obtain a verified receipt before ACK.
            fixture.lane.lock().map_err(|_| "fixture_lane_unavailable")?.operation =
                Some(Operation {reference,proof:None,acknowledged:false});
            println!("Mounted cold fixture: pending native receipt proven without draft replay");
        } else if start.revision != 1 || start.pending_operation_id.is_some() || snapshot(&start.snapshot_json)? != seed(cold) {
            return Err("unexpected_synthetic_seed");
        }
        Ok(fixture)
    }

    fn head(&self, expected: &Binding) -> Result<FixtureWireHead> {
        if expected != &self.binding { return Err("stale_fixture_scope"); }
        NativeNoteCandidate::read_fixture_wire_head(&self.path, Some(expected)).map_err(storage_error)
    }

    fn close_receipt(&self, head: &FixtureWireHead, operation_id: &str) -> Result<ReopenReceipt> {
        let data = snapshot(&head.snapshot_json)?;
        if head.binding != self.binding || head.pending_operation_id.is_some() || !exact_notes(&data, operation_id, self.cold) {
            return Err("native_close_note_proof_failed");
        }
        Ok(ReopenReceipt {binding:self.binding.clone(),revision:head.revision,operation_id:operation_id.to_owned(),
            task_id:task_id(&data).ok_or("native_close_task_proof_failed")?.to_owned()})
    }
}

#[tauri::command]
fn mounted_notes_boot(state: State<'_, Fixture>) -> Result<Value> {
    Ok(json!({"version":1, "phase":state.phase.name(), "head":state.head(&state.binding)?}))
}

#[tauri::command]
fn mounted_notes_read_head(state: State<'_, Fixture>, binding: Binding) -> Result<FixtureWireHead> {
    state.head(&binding)
}

#[tauri::command]
fn mounted_notes_save_ordinary(state: State<'_, Fixture>, request: FixtureWireOrdinary) -> Result<FixtureWireOrdinaryAck> {
    let mut lane = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    if state.phase == Phase::Reopen || lane.finalized || lane.task_saved_during_close
        || request.binding != state.binding || request.snapshot_json.len() > 2 * 1024 * 1024
    { return Err("fixture_ordinary_denied"); }
    let mut db = NativeNoteCandidate::reopen(&state.path).map_err(storage_error)?;
    if let Some(operation) = &lane.operation {
        if !operation.acknowledged || !state.close_requested.load(Ordering::SeqCst) {
            return Err("fixture_ordinary_held_until_native_close");
        }
        let before = state.head(&request.binding)?;
        if before.revision != request.revision || before.revision != operation.reference.revision + 1
            || before.pending_operation_id.is_some()
            || !matching_task_only(&snapshot(&before.snapshot_json)?, &snapshot(&request.snapshot_json)?, &operation.reference.operation_id, state.cold)
        { return Err("fixture_ordinary_close_payload_mismatch"); }
        let ack = db.save_fixture_wire_ordinary(request).map_err(storage_error)?;
        lane.task_saved_during_close = true;
        println!("Native close fixture: ordinary task persisted");
        return Ok(ack);
    }
    // Only ordinary AppProvider hydration may precede the exact fixture note.
    if request.revision != 1 || state.phase == Phase::Recover {
        return Err("fixture_bootstrap_ordinary_denied");
    }
    let data = snapshot(&request.snapshot_json)?;
    let original = seed(state.cold);
    if data["notes"] != original["notes"]
        || data["tasks"].as_array().is_none_or(|tasks| !tasks.is_empty()) || data["subjects"] != original["subjects"]
    { return Err("fixture_bootstrap_shape_mismatch"); }
    let ack = db.save_fixture_wire_ordinary(request).map_err(storage_error)?;
    println!("Mounted fixture: ordinary bootstrap verified natively");
    Ok(ack)
}

#[tauri::command]
fn mounted_notes_submit_reviewed(state: State<'_, Fixture>, intent: SubmitIntent) -> Result<Value> {
    let mut lane = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    if !matches!(state.phase, Phase::Run | Phase::Interrupt)
        || state.close_requested.load(Ordering::SeqCst) || lane.operation.is_some()
        || intent.binding != state.binding || intent.revision != 2 || !uuid(&intent.operation_id)
        || intent.draft.title != TITLE || intent.draft.content != BODY
        || intent.draft.destination.subject_id != SUBJECT || intent.draft.destination.unit_id != UNIT
        || intent.draft.destination.chapter_id != CHAPTER
    { return Err("fixture_reviewed_submission_denied"); }
    let reference = Reference {binding:intent.binding, revision:intent.revision, operation_id:intent.operation_id};
    let mut db = NativeNoteCandidate::reopen(&state.path).map_err(storage_error)?;
    let saved = db.submit_new_note(&reference.binding, reference.revision, &reference.operation_id, &intent.draft)
        .map_err(storage_error)?;
    if saved.revision != reference.revision + 1 || saved.note_id != format!("notebook-import-{}", reference.operation_id) {
        return Err("fixture_reviewed_receipt_mismatch");
    }
    if state.phase == Phase::Interrupt {
        println!("Mounted cold fixture: native exact commit, exiting before any IPC reply");
        std::process::exit(48);
    }
    let response = json!({"version":1,"binding":&reference.binding,"revision":saved.revision,"operationId":&reference.operation_id});
    lane.operation = Some(Operation {reference,proof:None,acknowledged:false});
    println!("Mounted fixture: reviewed note committed; native receipt pending");
    Ok(response)
}

#[tauri::command]
fn mounted_notes_inspect_reviewed(state: State<'_, Fixture>, intent: Reference) -> Result<Value> {
    let mut lane = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    let operation = lane.operation.as_mut().ok_or("fixture_operation_missing")?;
    if !matches!(state.phase, Phase::Run | Phase::Recover) || operation.reference != intent { return Err("fixture_operation_mismatch"); }
    let checked = NativeNoteCandidate::read_verified(&state.path, &intent.binding, &intent.operation_id).map_err(storage_error)?;
    if checked.revision != intent.revision + 1 || checked.note != expected_note(&intent.operation_id) {
        return Err("fixture_exact_proof_mismatch");
    }
    let response = json!({"version":1,"binding":intent.binding,"revision":checked.revision,
        "operationId":intent.operation_id,"note":&checked.note});
    operation.proof = Some(checked);
    Ok(response)
}

#[tauri::command]
fn mounted_notes_acknowledge_reviewed(state: State<'_, Fixture>, receipt: Reference) -> Result<Value> {
    let mut lane = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    let operation = lane.operation.as_mut().ok_or("fixture_operation_missing")?;
    let proof = operation.proof.as_ref().ok_or("fixture_readback_required")?;
    if !matches!(state.phase, Phase::Run | Phase::Recover) || operation.acknowledged || receipt.binding != operation.reference.binding
        || receipt.operation_id != operation.reference.operation_id || receipt.revision != proof.revision
        || receipt.revision != operation.reference.revision + 1
    { return Err("fixture_ack_mismatch"); }
    NativeNoteCandidate::reopen(&state.path).map_err(storage_error)?.acknowledge_verified(proof).map_err(storage_error)?;
    operation.acknowledged = true;
    println!("Mounted fixture: exact SQLite proof and renderer ACK verified");
    Ok(json!({"version":1,"binding":receipt.binding,"revision":receipt.revision,"operationId":receipt.operation_id}))
}

#[tauri::command]
async fn mounted_notes_request_close(app: tauri::AppHandle, state: State<'_, Fixture>) -> Result<()> {
    {
        let lane = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
        if state.phase == Phase::Interrupt || lane.finalized || state.close_requested.load(Ordering::SeqCst) {
            return Err("fixture_close_already_requested_or_denied");
        }
        let head = state.head(&state.binding)?;
        let data = snapshot(&head.snapshot_json)?;
        if matches!(state.phase, Phase::Run | Phase::Recover) {
            let operation = lane.operation.as_ref().ok_or("fixture_close_note_missing")?;
            // Prove the task is still dirty before requesting the actual OS close.
            if !operation.acknowledged || head.revision != operation.reference.revision + 1 ||
                head.pending_operation_id.is_some() || !exact_notes(&data, &operation.reference.operation_id, state.cold)
                || data["tasks"].as_array().is_none_or(|tasks| !tasks.is_empty())
            { return Err("fixture_close_not_yet_ready"); }
        }
    }
    // This emits the real Tauri WindowEvent::CloseRequested in the native host.
    app.get_webview_window(WINDOW).ok_or("fixture_window_missing")?.close().map_err(|_| "fixture_close_request_failed")
}

#[tauri::command]
fn mounted_notes_finalize_close(app: tauri::AppHandle, state: State<'_, Fixture>, proof: CloseProof) -> Result<()> {
    let mut lane = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    if state.phase == Phase::Interrupt || !state.close_requested.load(Ordering::SeqCst)
        || lane.finalized || !hex(&proof.snapshot_hash, 64) {
        return Err("fixture_native_close_not_requested");
    }
    let head = state.head(&proof.binding)?;
    if head.revision != proof.revision { return Err("fixture_close_revision_mismatch"); }
    if let Some(prior) = &state.prior {
        if state.close_receipt(&head, &prior.operation_id)? != *prior { return Err("fixture_final_reopen_mismatch"); }
    } else {
        let operation = lane.operation.as_ref().ok_or("fixture_close_note_missing")?;
        if !operation.acknowledged || !lane.task_saved_during_close || head.revision != operation.reference.revision + 2 {
            return Err("fixture_close_flush_incomplete");
        }
        let final_receipt = state.close_receipt(&head, &operation.reference.operation_id)?;
        // Renderer digest is from the authoritative JS read, not a native
        // checksum. Compare independent stored fixture fields, never digests.
        let serialized = serde_json::to_string(&final_receipt).map_err(|_| "fixture_receipt_encoding_failed")?;
        create_marker(&state.profile,"close-receipt.json",&serialized)?;
    }
    create_marker(&state.profile,&format!("{}.passed",state.phase.name()),"verified\n")?;
    lane.finalized = true;
    println!("Mounted fixture: independent native {} proof verified", state.phase.name());
    drop(lane);
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn mounted_notes_fail(app: tauri::AppHandle) {
    eprintln!("Synthetic mounted Notes scenario failed");
    app.exit(1);
}

fn main() {
    let cli: Vec<String> = std::env::args().collect();
    let run = || -> Result<()> {
        if cli.len() != 3 { return Err("usage_mounted_fixture_uuid_run_interrupt_recover_or_reopen"); }
        require_hosted(&cli[1])?;
        let phase = Phase::from_arg(&cli[2])?;
        let context = tauri::generate_context!("mounted/tauri.conf.json");
        if context.config().identifier != "io.studyflow.mounted-notes-fixture"
            || context.config().build.dev_url.is_some()
        {
            return Err("unexpected_mounted_tauri_context");
        }
        let fixture = Fixture::initialize(&cli[1], phase)?;
        // Preserve the ordinary Windows path spelling passed to WebView2.
        let browser_profile = std::env::temp_dir().join(format!("{PREFIX}{}", cli[1])).join(format!("webview-{}", phase.name()));
        if browser_profile.canonicalize().map_err(fs_error)? != fixture.profile.join(format!("webview-{}", phase.name())) {
            return Err("webview_profile_changed");
        }
        tauri::Builder::default()
            .manage(fixture)
            .setup(move |app| {
                let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
                    .title("StudyFlow mounted synthetic Notes")
                    .data_directory(browser_profile)
                    .build()?;
                let controller = window.clone();
                let handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close(); // Synchronous; no renderer or async wait precedes it.
                        let state = handle.state::<Fixture>();
                        if state.close_requested.swap(true, Ordering::SeqCst) { return; }
                        println!("Mounted fixture: OS close request prevented before renderer flush");
                        if controller.eval("window.__STUDYFLOW_MOUNTED_ON_CLOSE__?.()").is_err() {
                            eprintln!("Could not signal the mounted synthetic renderer");
                            handle.exit(1);
                        }
                    }
                });
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                mounted_notes_boot, mounted_notes_read_head, mounted_notes_save_ordinary, mounted_notes_submit_reviewed,
                mounted_notes_inspect_reviewed, mounted_notes_acknowledge_reviewed, mounted_notes_request_close,
                mounted_notes_finalize_close, mounted_notes_fail,
            ])
            .run(context)
            .map_err(|_| "mounted_tauri_fixture_failed")
    };
    if let Err(error) = run() { eprintln!("{error}"); std::process::exit(1); }
}
