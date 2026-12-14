//! Test-only JSON lines bridge. The owner is synthetic and the caller supplies
//! a disposable test directory. Never register as a Tauri command.
use serde_json::{json, Value};
use std::io::{self, BufRead};
use studyflow_storage::account::Owner;
use studyflow_sync_store::Replica;
fn main() {
    let path = std::env::args_os().nth(1).unwrap();
    let owner = Owner {
        project: "demo-studyflow".into(),
        uid: "ownerA".into(),
        workspace: "pilot1".into(),
    };
    let replica = || Replica::open(std::path::Path::new(&path), &owner).unwrap();
    let mut db = replica();
    for line in io::stdin().lock().lines() {
        let msg: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let result = match msg["kind"].as_str().unwrap() {
            "read" => json!(db.read().unwrap()),
            "save" => json!(db
                .save(
                    msg["expected"].as_u64().unwrap(),
                    msg["nonce"].as_str().unwrap(),
                    msg["value"].clone()
                )
                .unwrap()),
            "reopen" => {
                drop(db);
                db = replica();
                json!(true)
            }
            _ => panic!("unexpected test command"),
        };
        println!("{result}");
    }
}
