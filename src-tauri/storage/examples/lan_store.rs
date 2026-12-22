// JSON lines bridge for tests/lan/linked.cjs. Every command reopens a private
// database, like the Tauri handlers. Paths never come from the test browser.
use serde_json::{json, Value};
use std::io::{self, BufRead};
use studyflow_storage::{Document, Storage, StorageError};

fn main() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("workspace.sqlite");
    for (index, line) in io::stdin().lock().lines().enumerate() {
        let request: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let events = &request["events"];
        let run = || -> Result<Value, StorageError> {
            let mut store = Storage::open(&path)?;
            match request["action"].as_str().unwrap() {
                "load_snapshot" => Ok(json!(store.load(Document::Workspace)?)),
                "save_snapshot" => Ok(json!(store.save_with_lan(
                    Document::Workspace,
                    request["revision"].as_u64().unwrap(),
                    &request["data"],
                    request.get("lan").filter(|v| !v.is_null())
                )?)),
                "lan_state" => store.lan_state("pair"),
                "lan_update" => {
                    store.lan_update(events)?;
                    Ok(Value::Null)
                }
                "safety_copy" => {
                    let file = directory.path().join(format!("before-{index}.sqlite"));
                    store.lan_backup(&file, events["revision"].as_u64().unwrap())?;
                    Ok(Value::Null)
                }
                _ => panic!("Unexpected fixture operation"),
            }
        };
        println!(
            "{}",
            match run() {
                Ok(result) => json!({"result":result}),
                Err(error) => json!({"error":error.to_string()}),
            }
        );
    }
}
