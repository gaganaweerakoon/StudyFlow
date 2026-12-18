// Offline signature probe. No HTTP client, installation or runtime registration in StudyFlow.
use serde_json::Value;
use std::{env, fs};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::UpdaterExt;

fn main() {
    let args: Vec<_> = env::args_os().skip(1).collect();
    assert_eq!(
        args.len(),
        3,
        "expected tauri.conf.json latest.json installer"
    );
    let config: Value = serde_json::from_slice(&fs::read(&args[0]).unwrap()).unwrap();
    let release: Value = serde_json::from_slice(&fs::read(&args[1]).unwrap()).unwrap();
    let mut bytes = fs::read(&args[2]).unwrap();
    let mut context = mock_context(noop_assets());
    context
        .config_mut()
        .plugins
        .0
        .insert("updater".into(), config["plugins"]["updater"].clone());
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let updater = app
        .updater_builder()
        .target("windows-x86_64")
        .configure_client(|_| panic!("network access attempted"))
        .build()
        .unwrap();
    let mut update = updater.restore_update(release.clone()).unwrap().unwrap();
    assert_eq!(release["version"], update.version);
    assert_eq!(release["platforms"]["windows-x86_64"]["size"], bytes.len());
    update
        .verify(&bytes)
        .expect("invalid package or unsigned version");
    bytes[0] ^= 1;
    assert!(update.verify(&bytes).is_err());
    bytes[0] ^= 1;
    let version = update.version.clone();
    update.version = "999.0.0".into();
    assert!(matches!(
        update.verify(&bytes),
        Err(tauri_plugin_updater::Error::SignedVersionMismatch { .. })
    ));
    println!("Verified {version}, rejected damaged package and false version");
}
