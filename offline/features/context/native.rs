// Installed temporarily by browser.py --native in a disposable integration test.
// Include the prepared provider verbatim to exercise its private JSON builder.
include!("../src/lib.rs");

#[test]
fn approved_browser_turns_reach_the_gemini_body() {
    let path = std::env::var("STUDYFLOW_MOCK_TURNS").unwrap();
    let serialized: Vec<String> =
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let client = Client::builder().https_only(true).redirect(Policy::none()).build().unwrap();
    let mut bodies = Vec::new();
    for item in serialized {
        let turn: ChatRequest = serde_json::from_str(&item).unwrap();
        // No socket or key lookup. Build the actual POST, never execute it.
        let post = make_request(&client, &turn, "synthetic-header").build().unwrap();
        let body = std::str::from_utf8(post.body().unwrap().as_bytes().unwrap()).unwrap().to_owned();
        for excluded in ["ACCOUNT_J58", "DRIVE_Z42", "UNRELATED_Q73", "UNSENT_D13", "synthetic-header", "INJECTED_TOOL_P91"] {
            assert!(!body.contains(excluded));
        }
        bodies.push(body);
    }
    assert_eq!(bodies.len(), 13);
    assert!(bodies[0].contains("HISTORY_A24") && !bodies[0].contains("MEMORY_H31"));
    assert!(bodies[1].contains("MEMORY_H31"));
    assert!(bodies[2] == bodies[3]);
    for (i, body) in bodies.iter().enumerate().take(8).skip(2) {
        for excluded in ["MEMORY_H31", "NOTE_C81", "STUDY_B62", "HISTORY_A24",
                         "ANSWER_P47", "FILE_K82", "DOCUMENT_U31"] {
            assert!(!body.contains(excluded));
        }
        assert!(body.contains(match i {
            2..=4 => "QUESTION_T36",
            5..=6 => "SUMMARY_V95",
            _ => "totalTasks",
        }));
        let json: Value = serde_json::from_str(body).unwrap();
        assert!(json.get("tools").is_none());
        assert_eq!(json["contents"].as_array().unwrap().len(), 1);
    }
    for marker in ["STUDY_B62", "NOTE_C81", "FILE_K82", "DOCUMENT_U31", "MEMORY_H31", "HISTORY_A24"] {
        assert!(!bodies[8].contains(marker));
        assert!(bodies[9].contains(marker));
        assert!(!bodies[12].contains(marker));
    }
    assert!(!bodies[10].contains("TARGET_X67") && !bodies[11].contains("TARGET_X67"));
    assert!(bodies[12].contains("TARGET_X67"));
    let authorized: Value = serde_json::from_str(&bodies[12]).unwrap();
    let tools = authorized["tools"][0]["functionDeclarations"].as_array().unwrap();
    assert_eq!(tools.len(), 1);
    assert_eq!(tools[0]["name"], "create_note");
}
