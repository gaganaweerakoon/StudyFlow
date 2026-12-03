use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::{Arc, Barrier}, thread};
use studyflow_storage::{
    native_note_candidate::{Binding, CandidateError, Destination, NativeNoteCandidate, NoteDraft},
    Document, Storage, StorageError,
};
use tempfile::TempDir;

// Also run the genuine migration cases in the existing opt-in integration binary.
#[path = "v1_upgrade_cases/mod.rs"]
mod v1_upgrade_cases;
#[path = "native_wire_cases/mod.rs"]
mod native_wire_cases;

const OP: &str = "fixture-note-operation-1";
const OTHER_OP: &str = "fixture-note-operation-2";
const TITLE: &str = "එකම මාතෘකාව · Café";
const RAW_BODY: &str = "  \t# අධ්‍යයන සටහන\r\n\r\nසිංහල ක\u{200d}්‍රමය / ක්\u{200c}රමය\nNFD: Cafe\u{0301}\rFinal line  \n";

fn baseline() -> Value {
    json!({
        "subjects": [{
            "id": "chosen-subject", "name":"Scope fixture", "code":"TEST",
            "units": [{"id":"chosen-unit", "title":"Same"}, {"id":"wrong-unit", "title":"Same"}],
            "chapters": [
                {"id":"chosen-chapter", "unitId":"chosen-unit", "title":"Same"},
                {"id":"wrong-chapter", "unitId":"wrong-unit", "title":"Same"}
            ]
        }],
        "notes": [{"id":"existing-same-title", "title": TITLE, "content":"Preserve this other note."}],
        "tasks": [{"id":"existing-task", "done":false}],
        "unrelatedAmount": 0.09274584338014791_f64
    })
}

fn draft() -> NoteDraft {
    NoteDraft {
        title: format!("\u{feff} \t{TITLE}\u{00a0}"),
        content: RAW_BODY.to_owned(),
        destination: Destination {
            subject_id: "chosen-subject".into(),
            unit_id: "chosen-unit".into(),
            chapter_id: "chosen-chapter".into(),
        },
    }
}

fn fixture(data: &Value) -> (TempDir, PathBuf, NativeNoteCandidate, Binding) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("synthetic-candidate.sqlite");
    let mut storage = NativeNoteCandidate::create_new(&path, data).unwrap();
    let binding = storage.load().unwrap().binding;
    (dir, path, storage, binding)
}

#[test]
fn exact_unicode_note_and_same_title_are_read_back_from_fresh_sqlite() {
    let original = baseline();
    let (_dir, path, mut first, binding) = fixture(&original);
    let draft = draft();
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::NotCommitted)));

    let started = first.submit_new_note(&binding, 1, OP, &draft).unwrap();
    assert_eq!(started.revision, 2);
    assert_eq!(started.note_id, format!("notebook-import-{OP}"));
    // The independent proof does not receive the draft or the submitted ACK.
    drop(first);
    let mut reopened = NativeNoteCandidate::reopen(&path).unwrap();
    let boot = reopened.load().unwrap();
    let pending = boot.pending_note.as_ref().unwrap();
    assert_eq!(pending.baseline_revision, 1);
    assert_eq!(pending.operation_id, OP);
    let mut checked = NativeNoteCandidate::read_verified(&path, &boot.binding, &pending.operation_id).unwrap();
    assert_eq!(checked.revision, 2);
    assert_eq!(checked.note["id"], started.note_id.as_str());
    assert_eq!(checked.note["title"], TITLE);
    assert_eq!(checked.note["content"].as_str().unwrap().as_bytes(), RAW_BODY.as_bytes());
    assert_eq!(checked.note["syllabusLinks"]["chapterIds"], json!(["chosen-chapter"]));
    // A correct revision alone cannot overwrite the note after a lost receipt
    // or before the owner merge, even after this connection reopened.
    assert!(matches!(reopened.save_workspace(&binding, 2, &original), Err(CandidateError::PendingVerification)));
    assert!(matches!(reopened.replace_workspace(&binding, 2, &original), Err(CandidateError::PendingVerification)));
    assert!(matches!(reopened.submit_new_note(&binding, 2, OTHER_OP, &draft), Err(CandidateError::PendingVerification)));
    let exact_note = checked.note.clone();
    checked.note["content"] = json!("mutated proof");
    assert!(matches!(reopened.acknowledge_verified(&checked), Err(CandidateError::Unverified)));
    checked.note = exact_note;
    let mut read = reopened.load().unwrap().data;
    assert_eq!(read["notes"][0], checked.note);
    read["notes"].as_array_mut().unwrap().remove(0);
    assert_eq!(read["unrelatedAmount"].as_f64().unwrap().to_bits(), 0.09274584338014791_f64.to_bits());
    assert_eq!(read, original); // Identical title did not overwrite the old note or other data.
    reopened.acknowledge_verified(&checked).unwrap();
    assert!(reopened.load().unwrap().pending_note.is_none());
    // The caller's verified merge preserved the current note into its next save.
    let mut merged = reopened.load().unwrap().data;
    merged["tasks"][0]["done"] = json!(true);
    assert_eq!(reopened.save_workspace(&binding, 2, &merged).unwrap(), 3);
    assert_eq!(reopened.load().unwrap().data["notes"][0], checked.note);
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::Unverified)));

    let probe = Connection::open(&path).unwrap();
    let repr: String = probe.query_row(
        "SELECT quote(note_digest)||quote(baseline_digest)||quote(snapshot_digest) FROM candidate_note_receipts",
        [], |row| row.get(0),
    ).unwrap();
    assert!(!repr.contains(TITLE) && !repr.contains(RAW_BODY));
    let count: u32 = probe.query_row("SELECT count(*) FROM candidate_note_receipts", [], |row| row.get(0)).unwrap();
    assert_eq!(count, 1);
}

#[test]
fn stale_retry_uses_same_receipt_and_stale_ordinary_cannot_clobber() {
    let original = baseline();
    let (_dir, path, mut first, binding) = fixture(&original);
    let mut other = NativeNoteCandidate::reopen(&path).unwrap();
    let rev = other.load().unwrap().revision;
    let draft = draft();
    let result = first.submit_new_note(&binding, rev, OP, &draft).unwrap();
    // Lost ACK followed by retry using the exact same token and old revision.
    assert_eq!(other.submit_new_note(&binding, rev, OP, &draft).unwrap(), result);
    assert!(matches!(other.save_workspace(&binding, rev, &original), Err(CandidateError::StaleRevision)));
    assert!(matches!(other.submit_new_note(&binding, rev, OTHER_OP, &draft), Err(CandidateError::StaleRevision)));
    let mut changed = draft.clone();
    changed.content = "Retargeted text".into();
    assert!(matches!(other.submit_new_note(&binding, rev, OP, &changed), Err(CandidateError::OperationMismatch)));
    assert!(matches!(other.submit_new_note(&binding, 2, OP, &draft), Err(CandidateError::OperationMismatch)));
    assert_eq!(other.load().unwrap().data["notes"].as_array().unwrap().len(), 2);
}

#[test]
fn two_concurrent_connections_at_same_revision_only_one_commits() {
    let (_dir, path, _, binding) = fixture(&baseline());
    let start = Arc::new(Barrier::new(3));
    let racers: Vec<_> = [OP, OTHER_OP].into_iter().map(|op| {
        let (path, binding, start) = (path.clone(), binding.clone(), start.clone());
        thread::spawn(move || {
            let opened = NativeNoteCandidate::reopen(&path);
            start.wait();
            opened.unwrap().submit_new_note(&binding, 1, op, &draft())
        })
    }).collect();
    start.wait();
    let results = racers.into_iter().map(|racer| racer.join().unwrap()).collect::<Vec<_>>();
    assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
    assert_eq!(results.iter().filter(|result| matches!(result, Err(CandidateError::StaleRevision))).count(), 1);
    let winner = if results[0].is_ok() { OP } else { OTHER_OP };
    assert!(NativeNoteCandidate::read_verified(&path, &binding, winner).is_ok());
}

#[test]
fn two_generation_replacement_rejects_old_scope_even_with_current_revision_and_identical_data() {
    let original = baseline();
    let (_dir, path, mut first, binding) = fixture(&original);
    first.submit_new_note(&binding, 1, OP, &draft()).unwrap();
    let mut replacing = NativeNoteCandidate::reopen(&path).unwrap();
    let already_written = first.load().unwrap().data;
    let proof = NativeNoteCandidate::read_verified(&path, &binding, OP).unwrap();
    first.acknowledge_verified(&proof).unwrap();
    let (fresh, revision) = replacing.replace_workspace(&binding, 2, &already_written).unwrap();
    assert_eq!(fresh.workspace_id, binding.workspace_id);
    assert_eq!(fresh.generation, binding.generation + 1);
    assert_eq!(revision, 3);
    assert!(matches!(first.submit_new_note(&binding, revision, OTHER_OP, &draft()), Err(CandidateError::StaleWorkspace)));
    assert!(matches!(first.save_workspace(&binding, revision, &original), Err(CandidateError::StaleWorkspace)));
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::StaleWorkspace)));
    assert!(matches!(first.acknowledge_verified(&proof), Err(CandidateError::StaleWorkspace)));
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &fresh, OP), Err(CandidateError::NotCommitted)));
    // A restored note may have the same deterministic ID, but does not bring its
    // old receipt into the new generation. Do not duplicate or replace it.
    assert!(matches!(first.submit_new_note(&fresh, revision, OP, &draft()), Err(CandidateError::OperationMismatch)));
    assert_eq!(first.load().unwrap().data, already_written);
    let mut different = first.load().unwrap().binding;
    different.workspace_id = "different-local-workspace".into();
    assert!(matches!(first.submit_new_note(&different, revision, OTHER_OP, &draft()), Err(CandidateError::StaleWorkspace)));
    assert!(first.submit_new_note(&fresh, revision, OTHER_OP, &draft()).is_ok());
}

#[test]
fn another_native_database_cannot_reuse_a_scope_with_equal_revision_and_generation() {
    let original = baseline();
    let (_first_dir, first_path, mut first, old) = fixture(&original);
    let (_other_dir, other_path, mut second, other) = fixture(&original);
    assert_ne!(old.workspace_id, other.workspace_id);
    assert_eq!(old.generation, other.generation);
    assert!(matches!(first.submit_new_note(&other, 1, OP, &draft()), Err(CandidateError::StaleWorkspace)));
    assert!(matches!(second.submit_new_note(&old, 1, OP, &draft()), Err(CandidateError::StaleWorkspace)));
    first.submit_new_note(&old, 1, OP, &draft()).unwrap();
    assert!(matches!(NativeNoteCandidate::read_verified(&other_path, &old, OP), Err(CandidateError::StaleWorkspace)));
    let valid = NativeNoteCandidate::read_verified(&first_path, &old, OP).unwrap();
    assert!(matches!(second.acknowledge_verified(&valid), Err(CandidateError::StaleWorkspace)));
    assert_eq!(second.load().unwrap().revision, 1);
}

#[test]
fn invalid_hierarchy_never_writes_by_matching_a_label() {
    let (_dir, path, mut storage, binding) = fixture(&baseline());
    let mut wrong = draft();
    wrong.destination.chapter_id = "wrong-chapter".into();
    assert!(matches!(storage.submit_new_note(&binding, 1, OP, &wrong), Err(CandidateError::InvalidDestination)));
    let mut current = baseline();
    current["subjects"][0]["units"][0]["archived"] = json!(true);
    assert_eq!(storage.save_workspace(&binding, 1, &current).unwrap(), 2);
    assert!(matches!(storage.submit_new_note(&binding, 2, OP, &draft()), Err(CandidateError::InvalidDestination)));
    current["subjects"][0]["units"][0]["archived"] = json!(false);
    let duplicate = current["subjects"][0]["chapters"][0].clone();
    current["subjects"][0]["chapters"].as_array_mut().unwrap().push(duplicate);
    assert_eq!(storage.save_workspace(&binding, 2, &current).unwrap(), 3);
    assert!(matches!(storage.submit_new_note(&binding, 3, OP, &draft()), Err(CandidateError::InvalidDestination)));
    assert_eq!(storage.load().unwrap().data["notes"], baseline()["notes"]);
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::NotCommitted)));
}

#[test]
fn synthesized_units_missing_titles_and_invalid_sibling_ids_are_rejected() {
    let mut fabricated = baseline();
    fabricated["subjects"][0]["units"][0]["id"] = json!("unit-default-chosen-subject");
    fabricated["subjects"][0]["chapters"][0]["unitId"] = json!("unit-default-chosen-subject");
    let mut missing_title = baseline();
    missing_title["subjects"][0]["chapters"][1].as_object_mut().unwrap().remove("title");
    let mut bad_id = baseline();
    bad_id["subjects"][0]["units"][1]["id"] = json!(" invalid-sibling ");
    for (state, requested_unit) in [
        (fabricated, "unit-default-chosen-subject"),
        (missing_title, "chosen-unit"),
        (bad_id, "chosen-unit"),
    ] {
        let (_dir, path, mut storage, binding) = fixture(&state);
        let mut proposed = draft();
        proposed.destination.unit_id = requested_unit.into();
        assert!(matches!(storage.submit_new_note(&binding, 1, OP, &proposed), Err(CandidateError::InvalidDestination)));
        assert_eq!(storage.load().unwrap().revision, 1);
        assert_eq!(storage.load().unwrap().data, state);
        assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::NotCommitted)));
    }
}

#[test]
fn noncanonical_baseline_is_rejected_before_snapshot_or_receipt_can_change() {
    let original = baseline();
    let (_dir, path, mut storage, binding) = fixture(&original);
    let db = Connection::open(&path).unwrap();
    let untrusted_encoding = serde_json::to_string_pretty(&original).unwrap();
    db.execute("UPDATE candidate_workspace SET data=?1 WHERE slot=1", [&untrusted_encoding]).unwrap();
    assert!(matches!(storage.submit_new_note(&binding, 1, OP, &draft()), Err(CandidateError::Unverified)));
    let (revision, raw): (u64, String) = db.query_row(
        "SELECT revision,data FROM candidate_workspace WHERE slot=1", [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).unwrap();
    assert_eq!((revision, raw), (1, untrusted_encoding));
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::NotCommitted)));
}

#[test]
fn failure_between_workspace_update_and_receipt_rolls_back_both_then_allows_clean_retry() {
    let original = baseline();
    let (_dir, path, mut storage, binding) = fixture(&original);
    let db = Connection::open(&path).unwrap();
    db.execute_batch(
        "CREATE TRIGGER abort_receipt BEFORE INSERT ON candidate_note_receipts
         BEGIN SELECT RAISE(ABORT, 'synthetic write interruption'); END;",
    ).unwrap();
    assert!(matches!(storage.submit_new_note(&binding, 1, OP, &draft()), Err(CandidateError::Sql(_))));
    let old = storage.load().unwrap();
    assert_eq!(old.revision, 1);
    assert_eq!(old.data, original);
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::NotCommitted)));
    db.execute_batch("DROP TRIGGER abort_receipt").unwrap();
    storage.submit_new_note(&binding, 1, OP, &draft()).unwrap();
    assert!(NativeNoteCandidate::read_verified(&path, &binding, OP).is_ok());
}

#[test]
fn divergent_or_corrupt_storage_never_produces_a_verified_receipt_or_repeats_existing_operation() {
    let (_dir, path, mut storage, binding) = fixture(&baseline());
    let operation_draft = draft();
    storage.submit_new_note(&binding, 1, OP, &operation_draft).unwrap();

    // Deliberate out-of-band corruption is not an application API.
    let db = Connection::open(&path).unwrap();
    let mut corrupt = storage.load().unwrap().data;
    corrupt["notes"][0]["content"] = json!(RAW_BODY.replace("\r\n", "\n"));
    db.execute("UPDATE candidate_workspace SET data=?1 WHERE slot=1",
        params![serde_json::to_string(&corrupt).unwrap()]).unwrap();
    assert!(matches!(NativeNoteCandidate::read_verified(&path, &binding, OP), Err(CandidateError::Unverified)));
    assert!(matches!(storage.submit_new_note(&binding, 1, OP, &operation_draft), Err(CandidateError::Unverified)));
    assert_eq!(storage.load().unwrap().revision, 2);
    assert_eq!(storage.load().unwrap().data, corrupt);
}

#[test]
fn raw_utf8_byte_cap_and_null_are_validated_without_trimming_body() {
    let (_dir, path, mut storage, binding) = fixture(&baseline());
    let mut proposed = draft();
    proposed.content = "ක".repeat(174_762) + "é";
    assert_eq!(proposed.content.len(), 512 * 1024);
    let mut excess = proposed.clone();
    excess.content.push('!');
    assert!(matches!(storage.submit_new_note(&binding, 1, OP, &excess), Err(CandidateError::InvalidDraft)));
    excess.content = "test\0note".into();
    assert!(matches!(storage.submit_new_note(&binding, 1, OP, &excess), Err(CandidateError::InvalidDraft)));
    assert_eq!(storage.load().unwrap().revision, 1);
    storage.submit_new_note(&binding, 1, OP, &proposed).unwrap();
    assert_eq!(NativeNoteCandidate::read_verified(&path, &binding, OP).unwrap().note["content"], proposed.content.as_str());
}

#[test]
fn candidate_never_opens_or_migrates_existing_legacy_store_and_legacy_rejects_candidate() {
    let (_dir, path, _storage, _scope) = fixture(&baseline());
    assert!(matches!(Storage::open(&path), Err(StorageError::NewerSchema(2))));
    let v1_path = path.with_file_name("production-shape-fixture.sqlite");
    let mut legacy = Storage::open(&v1_path).unwrap();
    legacy.save(Document::Workspace, 0, &baseline()).unwrap();
    assert!(matches!(NativeNoteCandidate::reopen(&v1_path), Err(CandidateError::WrongDatabase)));
    assert!(matches!(NativeNoteCandidate::create_new(&v1_path, &baseline()), Err(CandidateError::Io(_))));
    let persisted = legacy.load(Document::Workspace).unwrap().unwrap();
    assert_eq!(persisted.revision, 1);
    assert_eq!(persisted.data, baseline());
    let missing = path.with_file_name("missing.sqlite");
    assert!(NativeNoteCandidate::reopen(&missing).is_err());
    assert!(!missing.exists());
}
