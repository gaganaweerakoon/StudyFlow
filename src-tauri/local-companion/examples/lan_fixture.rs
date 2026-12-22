// Disposable integration peer. Never opens an installed desktop workspace.
use std::io::{self, BufRead};
use serde_json::{json,Value};
use studyflow_local_companion::Companion;
fn main() {
    let path=std::env::temp_dir().join(format!("disposable-{}.json",uuid::Uuid::new_v4()));
    let mut server=Companion::open(path.clone()).unwrap();
    server.publish(json!([])).unwrap();
    for line in io::stdin().lock().lines(){
        let command:Value=serde_json::from_str(&line.unwrap()).unwrap();
        let reply=match command["action"].as_str().unwrap() {
            "invite"=>server.invite_workspace(),
            "status"=>server.status(),
            "disconnect"=>server.disconnect().map(|_|Value::Null),
            "receive"|"respond"|"approve"=>server.workspace(command["action"].as_str().unwrap(),command["events"].clone()),
            "quit"=>break,
            _=>Err("Unknown fixture action".into())
        };
        println!("{}",reply.unwrap_or_else(|e|json!({"error":e})));
    }
    let _=std::fs::remove_file(path);
}
