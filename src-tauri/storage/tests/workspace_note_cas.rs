// Black-box coverage of the existing public SQLite API, not the PDF draft
// coordinator or a new snapshot writer. Only synthetic data lives in TempDir.
use serde_json::json;
use studyflow_storage::{Document, Storage, StorageError};

#[test]
fn exact_note_readback_and_stale_retry_across_sqlite_connections() {
    let temporary = tempfile::tempdir().unwrap();
    let file = temporary.path().join("workspace.sqlite");
    let title = "එකම මාතෘකාව · Café";
    let body = "\t# අධ්‍යයන සටහන\r\n\r\nසිංහල ක\u{200d}්‍රමය / ක්\u{200c}රමය\nNFD: Cafe\u{0301}\rFinal line  \n";
    let existing = json!({
        "id": "old-same-title", "title": title, "content": "Keep this same-title note.",
        "subjectId": "fixture-subject", "syllabusLinks": { "chapterIds": ["other-chapter"] }
    });
    let note = json!({
        "id": "fixture-reviewed-note", "title": title, "content": body,
        "subjectId": "fixture-subject", "syllabusLinks": { "chapterIds": ["chosen-chapter"] }
    });
    let baseline = json!({
        "notes": [existing.clone()],
        "tasks": [{ "id": "keep-existing-task", "done": false }],
        "subjects": [{
            "id": "fixture-subject",
            "units": [{ "id": "unit-a" }, { "id": "unit-b" }],
            "chapters": [
                { "id": "chosen-chapter", "unitId": "unit-a", "title": "Same chapter title" },
                { "id": "other-chapter", "unitId": "unit-b", "title": "Same chapter title" }
            ]
        }]
    });
    let history = json!({ "conversations": [{ "id": "synthetic-history" }] });
    let usage = json!({ "records": [{ "id": "synthetic-usage" }] });

    let mut owner = Storage::open(&file).unwrap();
    assert_eq!(owner.save(Document::Workspace, 0, &baseline).unwrap(), 1);
    assert_eq!(owner.save(Document::AssistantHistory, 0, &history).unwrap(), 1);
    assert_eq!(owner.save(Document::AssistantUsage, 0, &usage).unwrap(), 1);

    let mut competing = Storage::open(&file).unwrap();
    let seen = competing.load(Document::Workspace).unwrap().unwrap();
    assert_eq!(seen.revision, 1);
    assert_eq!(seen.data, baseline);

    let mut next = baseline.clone();
    next["notes"] = json!([note.clone(), existing.clone()]);
    assert_eq!(owner.save(Document::Workspace, seen.revision, &next).unwrap(), 2);
    // Model a lost acknowledgement by retrying the same payload at the original
    // revision. A rejected stale edit must not clobber the committed note either.
    assert!(matches!(
        competing.save(Document::Workspace, seen.revision, &next),
        Err(StorageError::Conflict)
    ));
    let mut stale_ordinary = baseline.clone();
    stale_ordinary["tasks"][0]["done"] = json!(true);
    assert!(matches!(
        competing.save(Document::Workspace, seen.revision, &stale_ordinary),
        Err(StorageError::Conflict)
    ));
    drop(owner);
    drop(competing);

    let reopened = Storage::open(&file).unwrap();
    let restored = reopened.load(Document::Workspace).unwrap().unwrap();
    assert_eq!(restored.revision, 2);
    assert_eq!(restored.data, next);
    let notes = restored.data["notes"].as_array().unwrap();
    assert_eq!(notes.iter().filter(|item| item["id"] == "fixture-reviewed-note").count(), 1);
    assert_eq!(notes[0]["content"].as_str().unwrap().as_bytes(), body.as_bytes());
    assert_eq!(notes[0]["syllabusLinks"]["chapterIds"], json!(["chosen-chapter"]));
    assert_eq!(restored.data["subjects"][0]["chapters"][0]["unitId"], "unit-a");
    assert_eq!(notes[1], existing);

    let stored_history = reopened.load(Document::AssistantHistory).unwrap().unwrap();
    assert_eq!(stored_history.revision, 1);
    assert_eq!(stored_history.data, history);
    let stored_usage = reopened.load(Document::AssistantUsage).unwrap().unwrap();
    assert_eq!(stored_usage.revision, 1);
    assert_eq!(stored_usage.data, usage);
}
