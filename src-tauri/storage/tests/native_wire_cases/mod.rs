use super::{baseline, draft, fixture, OP, RAW_BODY};
use rusqlite::Connection;
use serde_json::{json, Value};
use studyflow_storage::native_note_candidate::{
    wire::{FixtureWireOrdinary, FIXTURE_SNAPSHOT_MAX_BYTES},
    Binding, CandidateError, NativeNoteCandidate,
};

fn ordinary(binding: &Binding, revision: u64, snapshot_json: String) -> FixtureWireOrdinary {
    FixtureWireOrdinary { version: 1, binding: binding.clone(), revision, snapshot_json }
}

#[test]
fn fixture_wire_reads_exact_sqlite_bytes_and_pending_identity_in_one_envelope() {
    let initial = baseline();
    let (_dir, path, mut native, scope) = fixture(&initial);
    let head = NativeNoteCandidate::read_fixture_wire_head(&path, None).unwrap();
    let sqlite = Connection::open(&path).unwrap();
    let text: String = sqlite.query_row("SELECT data FROM candidate_workspace WHERE slot=1", [], |row| row.get(0)).unwrap();
    assert_eq!(head.snapshot_json.as_bytes(), text.as_bytes());
    assert_eq!(head.binding, scope);
    assert_eq!(head.revision, 1);
    assert!(head.pending_operation_id.is_none());

    native.submit_new_note(&scope, head.revision, OP, &draft()).unwrap();
    drop(native); // Simulate missing ACK; inspect from a new connection.
    let committed = NativeNoteCandidate::read_fixture_wire_head(&path, Some(&scope)).unwrap();
    let response = serde_json::to_value(&committed).unwrap();
    assert_eq!(response["version"], 1);
    assert_eq!(response["binding"]["workspaceId"], scope.workspace_id);
    assert_eq!(response["binding"]["generation"], 1);
    assert_eq!(response["revision"], 2);
    assert_eq!(response["pendingOperationId"], OP);
    assert_eq!(response["snapshotJson"], committed.snapshot_json);
    let stored: Value = serde_json::from_str(&committed.snapshot_json).unwrap();
    assert_eq!(stored["notes"][0]["content"].as_str().unwrap().as_bytes(), RAW_BODY.as_bytes());
    assert_eq!(stored["notes"][1], initial["notes"][0]);
    assert_eq!(stored["unrelatedAmount"].as_f64().unwrap().to_bits(), 0.09274584338014791_f64.to_bits());
}

#[test]
fn fixture_wire_ordinary_pins_binding_revision_and_pending_fence() {
    let (_dir, path, mut native, scope) = fixture(&baseline());
    let first = NativeNoteCandidate::read_fixture_wire_head(&path, Some(&scope)).unwrap();
    native.submit_new_note(&scope, first.revision, OP, &draft()).unwrap();
    let mut other = NativeNoteCandidate::reopen(&path).unwrap();
    assert!(matches!(
        other.save_fixture_wire_ordinary(ordinary(&scope, 2, first.snapshot_json.clone())),
        Err(CandidateError::PendingVerification)
    ));
    let proof = NativeNoteCandidate::read_verified(&path, &scope, OP).unwrap();
    native.acknowledge_verified(&proof).unwrap();
    let after_ack = NativeNoteCandidate::read_fixture_wire_head(&path, Some(&scope)).unwrap();
    assert!(after_ack.pending_operation_id.is_none());
    let mut edited: Value = serde_json::from_str(&after_ack.snapshot_json).unwrap();
    edited["tasks"][0]["done"] = json!(true);
    let pretty = serde_json::to_string_pretty(&edited).unwrap();
    assert!(matches!(
        other.save_fixture_wire_ordinary(ordinary(&scope, 1, pretty.clone())),
        Err(CandidateError::StaleRevision)
    ));
    let ack = other.save_fixture_wire_ordinary(ordinary(&scope, 2, pretty.clone())).unwrap();
    assert_eq!(serde_json::to_value(ack).unwrap(), json!({
        "version": 1, "binding": scope, "revision": 3,
    }));
    let disk = NativeNoteCandidate::read_fixture_wire_head(&path, Some(&scope)).unwrap();
    assert_eq!(disk.revision, 3);
    assert_eq!(serde_json::from_str::<Value>(&disk.snapshot_json).unwrap(), edited);
    assert_ne!(disk.snapshot_json, pretty); // Stored raw bytes, not supplied request.
    assert!(matches!(
        other.save_fixture_wire_ordinary(ordinary(&scope, 2, pretty.clone())),
        Err(CandidateError::StaleRevision)
    ));
    let (fresh, revision) = native.replace_workspace(&scope, 3, &edited).unwrap();
    assert!(matches!(
        other.save_fixture_wire_ordinary(ordinary(&scope, revision, pretty.clone())),
        Err(CandidateError::StaleWorkspace)
    ));
    assert!(matches!(
        NativeNoteCandidate::read_fixture_wire_head(&path, Some(&scope)),
        Err(CandidateError::StaleWorkspace)
    ));
    let wrong = Binding { workspace_id: "A".repeat(32), generation: fresh.generation };
    assert!(matches!(
        other.save_fixture_wire_ordinary(ordinary(&wrong, revision, pretty)),
        Err(CandidateError::InvalidWorkspace)
    ));
    assert_eq!(NativeNoteCandidate::read_fixture_wire_head(&path, Some(&fresh)).unwrap().revision, revision);
}

fn wrap(extra: &str) -> String { format!(r#"{{"notes":[],"subjects":[],"extra":{extra}}}"#) }

#[test]
fn fixture_wire_rejects_bad_json_numeric_boundaries_and_bounded_reads() {
    let (_dir, path, mut native, scope) = fixture(&baseline());
    let original = NativeNoteCandidate::read_fixture_wire_head(&path, None).unwrap();
    let invalid = [
        String::from("{}"), wrap(r#"{"dup":1,"d\u0075p":2}"#), wrap(r#"{"__proto__":true}"#),
        wrap(r#""\uD800""#), wrap("9007199254740991.1"), wrap("-9.00719925474099100001e15"),
        wrap("-0e2"), wrap("1e-400"), wrap("1e309"), wrap("01"),
        wrap(&format!("{}0{}", "[".repeat(65), "]".repeat(65))),
        wrap(&format!("[{}null]", "null,".repeat(100_000))),
        wrap(&format!("\"{}\"", "සි".repeat(FIXTURE_SNAPSHOT_MAX_BYTES / 6 + 1))),
    ];
    for raw in invalid {
        assert!(matches!(
            native.save_fixture_wire_ordinary(ordinary(&scope, 1, raw)),
            Err(CandidateError::InvalidWorkspace)
        ));
    }
    let bad_version = FixtureWireOrdinary { version: 2, ..ordinary(&scope, 1, original.snapshot_json.clone()) };
    assert!(matches!(native.save_fixture_wire_ordinary(bad_version), Err(CandidateError::InvalidWorkspace)));
    assert_eq!(NativeNoteCandidate::read_fixture_wire_head(&path, None).unwrap(), original);

    let valid = wrap(r#"[0e-99,9007199254740991.0,-9.007199254740991e15,1e-323,0.09274584338014791,"\uD83D\uDCDA"]"#);
    let allowed = native.save_fixture_wire_ordinary(ordinary(&scope, 1, valid)).unwrap();
    assert_eq!(allowed.revision, 2);
    let sqlite = Connection::open(&path).unwrap();
    let oversized = wrap(&format!("\"{}\"", "x".repeat(FIXTURE_SNAPSHOT_MAX_BYTES)));
    sqlite.execute("UPDATE candidate_workspace SET data=?1", [&oversized]).unwrap();
    assert!(matches!(NativeNoteCandidate::read_fixture_wire_head(&path, None), Err(CandidateError::InvalidWorkspace)));
    assert!(matches!(
        native.save_fixture_wire_ordinary(ordinary(&scope, 2, original.snapshot_json)),
        Err(CandidateError::InvalidWorkspace)
    ));
    let still: (u64, usize) = sqlite.query_row(
        "SELECT revision,length(CAST(data AS BLOB)) FROM candidate_workspace", [],
        |row| Ok((row.get(0)?, row.get::<_, i64>(1)? as usize)),
    ).unwrap();
    assert_eq!(still, (2, oversized.len()));
}

#[test]
fn fixture_wire_refuses_corrupt_pending_operation_before_ordinary_cas() {
    let (_dir, path, mut native, scope) = fixture(&baseline());
    native.submit_new_note(&scope, 1, OP, &draft()).unwrap();
    let sqlite = Connection::open(&path).unwrap();
    for (raw, baseline_revision) in [("not/valid".to_owned(), 1_u64), ("x".repeat(97), 1), (OP.to_owned(), 2)] {
        sqlite.execute("UPDATE candidate_note_receipts SET operation_id=?1, baseline_revision=?2",
            rusqlite::params![&raw, baseline_revision]).unwrap();
        assert!(matches!(NativeNoteCandidate::read_fixture_wire_head(&path, None), Err(CandidateError::InvalidWorkspace)));
        let original = serde_json::to_string(&baseline()).unwrap();
        assert!(matches!(
            native.save_fixture_wire_ordinary(ordinary(&scope, 2, original)),
            Err(CandidateError::InvalidWorkspace)
        ));
        let actual: (u64, String, u64) = sqlite.query_row(
            "SELECT revision,operation_id,baseline_revision FROM candidate_workspace CROSS JOIN candidate_note_receipts", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).unwrap();
        assert_eq!(actual, (2, raw, baseline_revision));
    }
}
