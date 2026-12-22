use serde_json::Value;

#[derive(Default)]
pub struct LocalCompanion(pub std::sync::Mutex<Option<studyflow_local_companion::Companion>>);

#[tauri::command]
pub async fn local_companion(
    app: tauri::AppHandle,
    action: String,
    events: Option<Value>,
    focus: Option<Value>,
    switch_lease_id: Option<String>,
    switch_outcome: Option<String>,
) -> Result<Value, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let path = app
            .path()
            .app_local_data_dir()
            .map_err(|error| error.to_string())?
            .join("companion-local.json");
        let state = app.state::<LocalCompanion>();
        let mut slot = state.0.lock().map_err(|error| error.to_string())?;
        if slot.is_none() {
            if action == "publish" && !path.exists() {
                return Ok(Value::Null);
            }
            *slot = Some(studyflow_local_companion::Companion::open(path)?);
        }
        let companion = slot.as_mut().ok_or("Local pairing unavailable.")?;
        match action.as_str() {
            "publish" => {
                companion.publish(events.ok_or("Missing calendar.")?)?;
                if let Some(focus) = focus { companion.publish_focus(focus)?; }
                Ok(Value::Null)
            }
            "lan_state" | "lan_update" => {
                let update = events.ok_or("Missing session")?;
                let peer = companion.workspace("binding", update.clone())?;
                let peer = peer.as_str().ok_or("Pairing changed")?;
                let database = app.state::<crate::WorkspaceDatabase>();
                let mut store = studyflow_storage::Storage::open(&database.0).map_err(|e|e.to_string())?;
                if action=="lan_state" {
                    return store.lan_state(peer).map_err(|e|e.to_string())
                }
                store.lan_update(&update).map_err(|e|e.to_string())?;
                Ok(Value::Null)
            }
            "safety_copy" => {
                let current = companion.workspace("receive",Value::Null)?;
                let expected = events.ok_or("Missing pairing")?;
                if current.is_null() || current["peer"] != expected["peer"] || current["generation"] != expected["generation"] {
                    return Err("Pairing changed".into());
                }
                let database = app.state::<crate::WorkspaceDatabase>();
                let dest=database.0.with_file_name(format!("before-lan-{}.sqlite",uuid::Uuid::new_v4()));
                studyflow_storage::Storage::open(&database.0).and_then(|store|store.backup_verified(&dest)).map_err(|e|e.to_string())?;
                Ok(Value::Null)
            }
            "approve" | "receive" | "respond" => companion.workspace(&action, events.unwrap_or(Value::Null)),
            "focus_commands" => companion.drain_focus_commands(),
            "claim_focus_switch" => companion.claim_focus_switch(
                switch_lease_id.as_deref().filter(|id| id.len() == 36).ok_or("Invalid focus switch lease.")?
            ),
            "authorize_focus_switch" => companion.authorize_focus_switch(
                switch_lease_id.as_deref().filter(|id| id.len() == 36).ok_or("Invalid focus switch lease.")?
            ),
            "finish_focus_switch" => companion.finish_focus_switch(
                switch_lease_id.as_deref().filter(|id| id.len() == 36).ok_or("Invalid focus switch lease.")?,
                switch_outcome.as_deref(),
            ),
            "invite" => {
                companion.publish(events.ok_or("Missing calendar.")?)?;
                if let Some(focus) = focus { companion.publish_focus(focus)?; }
                companion.invite_workspace()
            }
            "status" => companion.status(),
            "test" => companion.check_listener(),
            "disconnect" => {
                companion.disconnect()?;
                companion.status()
            }
            _ => Err("Unknown local pairing operation.".into()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}
