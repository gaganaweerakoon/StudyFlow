// Synthetic test bridge. One process and SQLite connection per IPC, including readback.

use serde_json::Value;
use std::{env, io, path::PathBuf};
use studyflow_storage::{Document, Storage};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = PathBuf::from(env::args_os().nth(1).expect("disposable database path"));
    let mut db = Storage::open(&path)?;
    let input: Value = serde_json::from_reader(io::stdin())?;
    let doc: Document = serde_json::from_value(input["document"].clone())?;
    if let Some(revision) = input["revision"].as_u64() {
        let saved = db.save_with_lan(doc, revision, &input["data"], None)?;
        if matches!(doc, Document::Workspace) {
            db.backup_verified(&path.with_extension(format!("{saved}.backup")))?;
        }
        println!("{saved}");
    } else {
        println!("{}", serde_json::to_string(&db.load(doc)?)?);
    }
    Ok(())
}
