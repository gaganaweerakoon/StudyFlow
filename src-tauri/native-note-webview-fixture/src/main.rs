use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Mutex},
};
use studyflow_storage::{
    native_note_candidate::{
        wire::{FixtureWireHead, FixtureWireOrdinary, FixtureWireOrdinaryAck},
        Binding, CandidateError, NativeNoteCandidate, NoteDraft, VerifiedNote,
    },
    Document, Storage, StorageError,
};
use tauri::{State, WebviewUrl, WebviewWindowBuilder};

const OPERATION: &str = "fixture-reviewed-pdf-note-0001";
const NOTE_ID: &str = "notebook-import-fixture-reviewed-pdf-note-0001";
const TITLE: &str = "එකම මාතෘකාව · Café";
const RAW_BODY: &str = " \t# අධ්‍යයන සටහන\r\n\r\nසිංහල ක\u{200d}්‍රමය / ක්\u{200c}රමය\nNFD: Cafe\u{0301}\rLast line  \n";
const HELD_EDIT: &str = "Held ordinary renderer edit";
const PRE_NOTE_REV: u64 = 2;
const NOTE_REV: u64 = 3;
const FINAL_REV: u64 = 4;
const TASK_MEMO: &str = "සාමාන්‍ය ක\u{200d}්‍රමය / ක්\u{200c}රමය · Cafe\u{0301}\r\n  ";
const PROFILE_PREFIX: &str = "studyflow-native-note-fixture-";
const CRASH_CODE: i32 = 48;

type InvokeResult<T> = Result<T, String>;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase { Interrupt, Resume, Reopen, WireReopen }
impl Phase {
    fn name(self) -> &'static str {
        match self {
            Self::Interrupt => "interrupt", Self::Resume => "resume",
            Self::Reopen => "reopen", Self::WireReopen => "wire-reopen",
        }
    }
}

struct Cached {
    binding: Binding,
    operation: String,
    verified: VerifiedNote,
}

struct Fixture {
    phase: Phase,
    profile: PathBuf,
    path: PathBuf,
    binding: Binding,
    // This is an intentionally independent v1 temp DB, not an upgrade.
    legacy: Mutex<Storage>,
    proof: Mutex<Option<Cached>>,
    acknowledged: AtomicBool,
    exact_at_reopen: AtomicBool,
    lane: Mutex<()>,
}

fn error(kind: impl std::fmt::Debug) -> String { format!("{kind:?}") }
fn expected_kind(err: CandidateError) -> String {
    match err {
        CandidateError::OperationMismatch => "operation_mismatch".into(),
        CandidateError::StaleWorkspace => "stale_workspace".into(),
        CandidateError::StaleRevision => "stale_revision".into(),
        CandidateError::InvalidDestination => "invalid_destination".into(),
        CandidateError::PendingVerification => "pending_verification".into(),
        other => error(other),
    }
}

fn is_uuid_v4(value: &str) -> bool {
    value.len() == 36 && value.bytes().enumerate().all(|(i, byte)| match i {
        8 | 13 | 18 | 23 => byte == b'-',
        14 => byte == b'4',
        19 => matches!(byte, b'8' | b'9' | b'a' | b'b'),
        _ => byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte),
    })
}
fn fixture_error(message: &str) -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, message) }

/// The PowerShell driver also reads both hives/views before each child launch.
/// These inherited markers are defense in depth, not runner attestation.
fn require_sterile_launch(session: &str) -> InvokeResult<()> {
    if !cfg!(target_os = "windows")
        || std::env::var("GITHUB_ACTIONS").ok().as_deref() != Some("true")
        || std::env::var("RUNNER_ENVIRONMENT").ok().as_deref() != Some("github-hosted")
        || std::env::var("RUNNER_OS").ok().as_deref() != Some("Windows")
        || std::env::var("STUDYFLOW_NATIVE_FIXTURE_PREFLIGHT").ok().as_deref() != Some(session)
    {
        return Err("Start this fixture only through its preflight on a fresh GitHub-hosted Windows runner".into());
    }
    if let Some((name, _)) = std::env::vars_os().find(|(name, _)| {
        let upper = name.to_string_lossy().to_ascii_uppercase();
        upper.starts_with("WEBVIEW2_") || upper.starts_with("COREWEBVIEW2_")
    }) {
        return Err(format!("Unexpected WebView2 environment override: {}", name.to_string_lossy()));
    }
    Ok(())
}

fn safe_file(profile: &Path, name: &str) -> io::Result<PathBuf> {
    let path = profile.join(name);
    if !fs::symlink_metadata(&path)?.file_type().is_file() || path.canonicalize()? != path {
        return Err(fixture_error("not a fixture file"));
    }
    Ok(path)
}

fn initial_snapshot() -> Value {
    json!({
        "subjects": [{
            "id": "synthetic-subject", "name": "Synthetic syllabus", "code": "TEST",
            "units": [{"id":"unit-a", "title":"First unit"}, {"id":"unit-b", "title":"Second unit"}],
            "chapters": [
                {"id":"chapter-a", "unitId":"unit-a", "title":"First chapter"},
                {"id":"chapter-b", "unitId":"unit-b", "title":"Second chapter"}
            ]
        }],
        "notes": [{"id":"existing-same-title", "title": TITLE, "content":"Unrelated same-title note"}],
        "tasks": [{"id":"unrelated-task", "done":false}],
        "unrelatedAmount": 0.09274584338014791_f64
    })
}
fn presaved_snapshot() -> Value {
    let mut snapshot = initial_snapshot();
    snapshot["tasks"][0]["memo"] = json!(TASK_MEMO);
    snapshot
}

fn expected_reviewed_note() -> Value {
    json!({
        "id": NOTE_ID, "folderId":"notes", "subjectId":"synthetic-subject",
        "syllabusLinks": {"chapterIds":["chapter-a"], "unitIds":[]},
        "title": TITLE, "updatedAt":"Just now", "pinned":false, "content":RAW_BODY,
        "tags":[], "linkedResources":[], "attachments":[], "pdfHighlights":[],
    })
}

fn postsaved_snapshot() -> Value {
    let mut snapshot = presaved_snapshot();
    snapshot["notes"].as_array_mut().expect("fixture notes shape").insert(0, expected_reviewed_note());
    snapshot["tasks"][0]["done"] = json!(true);
    snapshot
}

fn old_snapshot() -> Value { json!({ "legacy": true, "notes": [], "tasks": [] }) }

impl Fixture {
    fn initialize(session: &str, phase: Phase) -> InvokeResult<Self> {
        if !is_uuid_v4(session) { return Err("invalid fixture token".into()); }
        let base = std::env::temp_dir().canonicalize().map_err(error)?;
        let profile = base.join(format!("{PROFILE_PREFIX}{session}"));
        if phase == Phase::Interrupt {
            fs::create_dir(&profile).map_err(error)?; // Never adopt existing directories.
            fs::write(profile.join("fixture-session.txt"), session).map_err(error)?;
        }
        if !fs::symlink_metadata(&profile).map_err(error)?.file_type().is_dir()
            || profile.canonicalize().map_err(error)? != profile
            || profile.parent() != Some(base.as_path())
            || fs::read_to_string(safe_file(&profile, "fixture-session.txt").map_err(error)?).map_err(error)? != session
        {
            return Err("invalid fixture directory".into());
        }
        // Each process has a different browser cache to avoid reusing a profile
        // held briefly by a WebView2 helper after the intentional hard exit.
        let webview = profile.join(format!("webview-{}", phase.name()));
        fs::create_dir(&webview).map_err(error)?;
        if !fs::symlink_metadata(&webview).map_err(error)?.file_type().is_dir()
            || webview.canonicalize().map_err(error)? != webview
        {
            return Err("invalid fixture webview profile".into());
        }
        if phase == Phase::Interrupt {
            let binding = NativeNoteCandidate::create_new(&profile.join("notes-fixture.sqlite"), &initial_snapshot())
                .map_err(error)?.load().map_err(error)?.binding;
            fs::write(profile.join("fixture-lineage.txt"), binding.workspace_id).map_err(error)?;
            let mut old = Storage::open(&profile.join("legacy-fixture.sqlite")).map_err(error)?;
            old.save(Document::Workspace, 0, &old_snapshot()).map_err(error)?;
        }
        let path = safe_file(&profile, "notes-fixture.sqlite").map_err(error)?;
        let workspace_id = fs::read_to_string(safe_file(&profile, "fixture-lineage.txt").map_err(error)?).map_err(error)?;
        let binding = Binding { workspace_id, generation: 1 };
        NativeNoteCandidate::read_fixture_wire_head(&path, Some(&binding)).map_err(wire_error)?;
        let legacy = Mutex::new(Storage::open(&safe_file(&profile, "legacy-fixture.sqlite").map_err(error)?).map_err(error)?);
        let fixture = Self {
            phase, profile, path, binding, legacy, proof: Mutex::new(None), acknowledged: AtomicBool::new(false),
            exact_at_reopen: AtomicBool::new(false), lane: Mutex::new(()),
        };
        fixture.check_isolation()?;
        Ok(fixture)
    }

    fn exercise_live_v1_handle(&self) -> InvokeResult<()> {
        // An already-open old handle can still perform its own write, but it
        // neither adopts the candidate's lineage nor writes to its temp DB.
        let mut lock = self.legacy.lock().map_err(error)?;
        let usage = json!({ "fixtureLegacyHandleStillAlive": true });
        if lock.save(Document::AssistantUsage, 0, &usage).map_err(error)? != 1
            || lock.load(Document::AssistantUsage).map_err(error)?.ok_or("v1 usage missing")?.data != usage
        {
            return Err("v1 handle could not write its independent fixture".into());
        }
        Ok(())
    }

    fn check_isolation(&self) -> InvokeResult<()> {
        let lock = self.legacy.lock().map_err(error)?;
        let original = lock.load(Document::Workspace).map_err(error)?.ok_or("v1 fixture missing")?;
        if original.revision != 1 || original.data != old_snapshot()
            || !matches!(Storage::open(&self.path), Err(StorageError::NewerSchema(2)))
            || !matches!(NativeNoteCandidate::reopen(&self.profile.join("legacy-fixture.sqlite")), Err(CandidateError::WrongDatabase))
        {
            return Err("v1 isolation failed".into());
        }
        Ok(())
    }

    fn verify_exact_phase(&self) -> InvokeResult<()> {
        self.check_isolation()?;
        let head = NativeNoteCandidate::read_fixture_wire_head(&self.path, Some(&self.binding)).map_err(wire_error)?;
        let read = NativeNoteCandidate::read_verified(&self.path, &head.binding, OPERATION).map_err(expected_kind)?;
        let mut inverse: Value = serde_json::from_str(&head.snapshot_json).map_err(|_| "invalid_wire_snapshot")?;
        let list = inverse["notes"].as_array_mut().ok_or("fixture notes missing")?;
        if head.binding.generation != 1 || head.pending_operation_id.is_some()
            || head.revision != NOTE_REV || list.len() != 2 || read.revision != NOTE_REV
            || read.note != expected_reviewed_note() || list.remove(0) != read.note
            || inverse != presaved_snapshot()
        {
            return Err("durable fixture proof failed".into());
        }
        Ok(())
    }

    fn verify_post_ordinary(&self) -> InvokeResult<()> {
        self.check_isolation()?;
        let head = NativeNoteCandidate::read_fixture_wire_head(&self.path, Some(&self.binding)).map_err(wire_error)?;
        let stored: Value = serde_json::from_str(&head.snapshot_json).map_err(|_| "invalid_wire_snapshot")?;
        if head.binding.generation != 1 || head.pending_operation_id.is_some()
            || head.revision != FINAL_REV || stored != postsaved_snapshot()
        {
            return Err("durable ordinary fixture proof failed".into());
        }
        Ok(())
    }
}

#[tauri::command]
fn fixture_boot(state: State<'_, Fixture>) -> InvokeResult<Value> {
    state.check_isolation()?;
    let snapshot = NativeNoteCandidate::reopen(&state.path).map_err(error)?.load().map_err(error)?;
    if snapshot.binding != state.binding { return Err("stale_workspace".into()); }
    let pending = snapshot.pending_note.map(|p| json!({
        "operationId": p.operation_id, "baselineRevision": p.baseline_revision,
    }));
    Ok(json!({
        "phase": state.phase.name(), "binding": snapshot.binding, "revision": snapshot.revision,
        "pending": pending,
    }))
}

/// An old renderer calling the usual command cannot mutate fixture storage.
#[tauri::command]
fn save_snapshot() -> InvokeResult<()> { Err("ordinary_workspace_save_disabled_for_fixture".into()) }

#[tauri::command]
fn submit_reviewed_note(
    state: State<'_, Fixture>, binding: Binding, revision: u64, operation: String, draft: NoteDraft,
) -> InvokeResult<Value> {
    let _lease = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    if !matches!(state.phase, Phase::Interrupt | Phase::Resume) || operation != OPERATION {
        return Err("fixture_operation_not_allowed".into());
    }
    if revision != PRE_NOTE_REV { return Err("fixture_revision_mismatch".into()); }
    let mut db = NativeNoteCandidate::reopen(&state.path).map_err(error)?;
    let submitted = db.submit_new_note(&binding, revision, &operation, &draft).map_err(expected_kind)?;
    if state.phase == Phase::Interrupt {
        if submitted.revision != NOTE_REV { return Err("fixture_revision_mismatch".into()); }
        // Exit after SQLite committed, before any successful IPC response,
        // readback, renderer merge, or ACK can run.
        state.exercise_live_v1_handle()?;
        state.check_isolation()?;
        std::process::exit(CRASH_CODE);
    }
    Ok(json!({ "noteId": submitted.note_id, "revision": submitted.revision }))
}

#[tauri::command]
fn read_verified_note(state: State<'_, Fixture>, binding: Binding, operation: String) -> InvokeResult<Value> {
    if state.phase != Phase::Resume || operation != OPERATION {
        return Err("fixture_operation_not_allowed".into());
    }
    let result = NativeNoteCandidate::read_verified(&state.path, &binding, &operation).map_err(expected_kind)?;
    let response = json!({ "note": &result.note, "revision": result.revision });
    *state.proof.lock().map_err(error)? = Some(Cached { binding, operation, verified: result });
    Ok(response)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MergeEcho {
    note_id: String,
    revision: u64,
    title: String,
    content: String,
    subject_id: String,
    chapter_id: String,
    held_edit: String,
    note_count: usize,
}

#[tauri::command]
fn acknowledge_merged_note(
    state: State<'_, Fixture>, binding: Binding, operation: String, echo: MergeEcho,
) -> InvokeResult<()> {
    let _lease = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    let mut cache = state.proof.lock().map_err(error)?;
    let saved = cache.as_ref().ok_or("no_fresh_readback")?;
    let note = &saved.verified.note;
    if state.phase != Phase::Resume || saved.binding != binding || saved.operation != operation
        || echo.revision != saved.verified.revision
        || note["id"].as_str() != Some(echo.note_id.as_str())
        || note["title"].as_str() != Some(echo.title.as_str())
        || note["content"].as_str() != Some(echo.content.as_str())
        || note["subjectId"].as_str() != Some(echo.subject_id.as_str())
        || note.pointer("/syllabusLinks/chapterIds/0").and_then(Value::as_str) != Some(echo.chapter_id.as_str())
        || echo.held_edit != HELD_EDIT || echo.note_count != 2
    {
        return Err("fixture_merge_evidence_mismatch".into());
    }
    NativeNoteCandidate::reopen(&state.path).map_err(error)?
        .acknowledge_verified(&saved.verified).map_err(expected_kind)?;
    *cache = None;
    state.acknowledged.store(true, Ordering::SeqCst);
    Ok(())
}

fn wire_error(error: CandidateError) -> String {
    // The fixture bridge returns fixed codes, never raw snapshot data.
    match error {
        CandidateError::InvalidWorkspace => "invalid_wire_snapshot",
        CandidateError::StaleWorkspace => "stale_workspace",
        CandidateError::StaleRevision => "stale_revision",
        CandidateError::PendingVerification => "pending_verification",
        _ => "native_wire_failed",
    }.into()
}

#[tauri::command]
fn fixture_read_sqlite_head(state: State<'_, Fixture>, binding: Binding) -> InvokeResult<FixtureWireHead> {
    NativeNoteCandidate::read_fixture_wire_head(&state.path, Some(&binding)).map_err(wire_error)
}

#[tauri::command]
fn fixture_save_wire_ordinary(state: State<'_, Fixture>, request: FixtureWireOrdinary) -> InvokeResult<FixtureWireOrdinaryAck> {
    // Serialize with note submit/ack and reopen proof; do not permit a delayed
    // Resume request to pass its phase gate after another task releases the fence.
    let _lease = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    let permitted = match state.phase {
        Phase::Interrupt => true,
        Phase::Resume => !state.acknowledged.load(Ordering::SeqCst),
        Phase::Reopen => state.exact_at_reopen.load(Ordering::SeqCst),
        Phase::WireReopen => false,
    };
    if !permitted { return Err("fixture_ordinary_phase_not_allowed".into()); }
    let mut candidate = NativeNoteCandidate::reopen(&state.path).map_err(wire_error)?;
    candidate.save_fixture_wire_ordinary(request).map_err(wire_error)
}

#[tauri::command]
fn verify_exact_reopen(state: State<'_, Fixture>) -> InvokeResult<()> {
    let _lease = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    if state.phase != Phase::Reopen { return Err("fixture_operation_not_allowed".into()); }
    state.verify_exact_phase()?;
    state.exact_at_reopen.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
fn finish_fixture(app: tauri::AppHandle, state: State<'_, Fixture>) -> InvokeResult<()> {
    let _lease = state.lane.lock().map_err(|_| "fixture_lane_unavailable")?;
    match state.phase {
        Phase::Resume if state.acknowledged.load(Ordering::SeqCst) => state.verify_exact_phase()?,
        Phase::Reopen if state.exact_at_reopen.load(Ordering::SeqCst) => state.verify_post_ordinary()?,
        Phase::WireReopen => state.verify_post_ordinary()?,
        _ => return Err("fixture_merge_not_acknowledged".into()),
    }
    fs::write(state.profile.join(format!("{}.passed", state.phase.name())), "verified\n").map_err(error)?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn fail_fixture(app: tauri::AppHandle, reason: String) {
    eprintln!("Synthetic native note fixture failed: {}", reason.chars().take(300).collect::<String>());
    app.exit(1);
}

fn main() {
    let arguments: Vec<String> = std::env::args().collect();
    let run = || -> InvokeResult<()> {
        if arguments.len() != 3 { return Err("Usage: fixture <uuid-v4> <interrupt|resume|reopen|wire-reopen>".into()); }
        require_sterile_launch(&arguments[1])?;
        let phase = match arguments[2].as_str() {
            "interrupt" => Phase::Interrupt,
            "resume" => Phase::Resume,
            "reopen" => Phase::Reopen,
            "wire-reopen" => Phase::WireReopen,
            _ => return Err("invalid fixture phase".into()),
        };
        let fixture = Fixture::initialize(&arguments[1], phase)?;
        let verified_directory = fixture.profile.join(format!("webview-{}", phase.name()));
        // Use the OS's ordinary temp path spelling for WebView2 (canonicalize
        // on Windows can introduce the verbatim-path prefix), after validating
        // it resolves to the exact per-process directory created above.
        let profile = std::env::temp_dir()
            .join(format!("{PROFILE_PREFIX}{}", arguments[1]))
            .join(format!("webview-{}", phase.name()));
        if profile.canonicalize().map_err(error)? != verified_directory {
            return Err("WebView fixture profile changed".into());
        }
        tauri::Builder::default()
            .manage(fixture)
            .setup(move |app| {
                WebviewWindowBuilder::new(app, "fixture", WebviewUrl::App("index.html".into()))
                    .title("StudyFlow synthetic note fixture")
                    .data_directory(profile)
                    .build()?;
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                fixture_boot, save_snapshot, submit_reviewed_note, read_verified_note,
                acknowledge_merged_note, fixture_read_sqlite_head, fixture_save_wire_ordinary,
                verify_exact_reopen, finish_fixture, fail_fixture
            ])
            .run(tauri::generate_context!())
            .map_err(error)
    };
    if let Err(message) = run() {
        eprintln!("{message}");
        std::process::exit(1);
    }
}
