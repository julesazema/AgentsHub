//! Pastre's own updates end to end: a real daemon, a release manifest served
//! locally, a release signed with a test key, and a stand-in installer.

use pastre_protocol::{client::Client, InstallKind, Installation, Reply, Request, UpdateAction, UpdatePhase, UpdateState};
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../install-update/tests/fixtures");

struct Daemon {
    socket: PathBuf,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<anyhow::Result<()>>,
}

async fn start(cfg: pastred::Config) -> Daemon {
    let socket = cfg.socket.clone();
    let (stop, stopped) = oneshot::channel::<()>();
    let task = tokio::spawn(pastred::run(cfg, async {
        let _ = stopped.await;
    }));
    let deadline = Instant::now() + Duration::from_secs(5);
    while !socket.exists() {
        assert!(!task.is_finished() && Instant::now() < deadline, "daemon did not start");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    Daemon { socket, stop, task }
}

/// Serves `latest.json` and the release file, as GitHub would.
async fn serve_release(deb: Vec<u8>, signature: String, version: &str) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let manifest = serde_json::json!({
        "version": version,
        "notes": "- Pastre is the new name of AgentsHub",
        "pub_date": "2026-12-17T14:02:14+00:00",
        "platforms": { "linux-x86_64-deb": { "url": format!("{base}/pastre.deb"), "signature": signature } },
    });
    let app = axum::Router::new()
        .route("/latest.json", axum::routing::get(move || async move { axum::Json(manifest) }))
        .route("/pastre.deb", axum::routing::get(move || async move { deb }));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("{base}/latest.json")
}

async fn update(client: &Client, action: UpdateAction) -> UpdateState {
    match client.request(Request::Update { action }).await.unwrap() {
        Reply::Update { state } => state,
        other => panic!("unexpected reply {other:?}"),
    }
}

async fn wait_for(client: &Client, what: &str, done: impl Fn(&UpdateState) -> bool) -> UpdateState {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let state = update(client, UpdateAction::Status).await;
        if done(&state) {
            return state;
        }
        assert!(Instant::now() < deadline, "{what}: still {state:?}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

fn installer(dir: &Path) -> (Vec<String>, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let log = dir.join("installed");
    let script = dir.join("install-update");
    std::fs::write(&script, format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > {}\n", log.display())).unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    (vec![script.display().to_string()], log)
}

#[tokio::test]
async fn a_signed_release_downloads_installs_and_restarts_the_daemon() {
    let dir = tempfile::tempdir().unwrap();
    let deb = std::fs::read(format!("{FIXTURES}/pastre_0.9.1_amd64.deb")).unwrap();
    let signature = std::fs::read_to_string(format!("{FIXTURES}/pastre_0.9.1_amd64.deb.sig")).unwrap();
    let (helper, log) = installer(dir.path());
    let mut cfg = pastred::Config::in_dir(dir.path(), "/nonexistent/pastre".into());
    cfg.update_manifest = serve_release(deb.clone(), signature, "0.9.1").await;
    cfg.update_key = std::fs::read_to_string(format!("{FIXTURES}/test-key.pub")).unwrap();
    cfg.install_helper = helper;
    let daemon = start(cfg).await;
    let (client, _events) = Client::connect(&daemon.socket, "test").await.unwrap();

    let installation = Installation { kind: InstallKind::Deb, appimage: None, app_version: "0.9.0".into() };
    let state = update(&client, UpdateAction::Installation { installation }).await;
    assert_eq!((state.current.as_str(), state.kind, state.auto), ("0.9.0", Some(InstallKind::Deb), true));

    // Automatic updates: the check downloads it and checks its signature.
    update(&client, UpdateAction::Check).await;
    let state = wait_for(&client, "download", |s| s.phase == UpdatePhase::Ready).await;
    let release = state.available.unwrap();
    assert_eq!(release.version, "0.9.1");
    assert!(release.notes.contains("new name"));
    assert_eq!(release.date.as_deref(), Some("2026-12-17T14:02:14+00:00"));
    let file = dir.path().join("state/updates/pastre.deb");
    assert_eq!(std::fs::read(&file).unwrap(), deb);

    // Installing hands the file and its signature to the installer, then restarts.
    update(&client, UpdateAction::Install).await;
    let state = wait_for(&client, "install", |s| s.phase == UpdatePhase::Installed).await;
    assert_eq!(state.last_installed.unwrap().version, "0.9.1");
    assert_eq!(state.current, "0.9.1");
    let args = std::fs::read_to_string(&log).unwrap();
    assert_eq!(args.lines().collect::<Vec<_>>(), [file.display().to_string(), file.with_extension("sig").display().to_string()]);
    assert!(!file.exists(), "the download is removed once installed");
    // The daemon stops by itself, to run its new binary (pastred's main does that).
    tokio::time::timeout(Duration::from_secs(5), daemon.task).await.unwrap().unwrap().unwrap();
    assert!(pastred::RESTART.load(std::sync::atomic::Ordering::SeqCst));
    drop(daemon.stop);
}

#[tokio::test]
async fn a_release_with_a_bad_signature_is_not_kept() {
    let dir = tempfile::tempdir().unwrap();
    let mut deb = std::fs::read(format!("{FIXTURES}/pastre_0.9.1_amd64.deb")).unwrap();
    let signature = std::fs::read_to_string(format!("{FIXTURES}/pastre_0.9.1_amd64.deb.sig")).unwrap();
    deb[100] ^= 1;
    let (helper, log) = installer(dir.path());
    let mut cfg = pastred::Config::in_dir(dir.path(), "/nonexistent/pastre".into());
    cfg.update_manifest = serve_release(deb, signature, "0.9.1").await;
    cfg.update_key = std::fs::read_to_string(format!("{FIXTURES}/test-key.pub")).unwrap();
    cfg.install_helper = helper;
    let daemon = start(cfg).await;
    let (client, _events) = Client::connect(&daemon.socket, "test").await.unwrap();
    let installation = Installation { kind: InstallKind::Deb, appimage: None, app_version: "0.9.0".into() };
    update(&client, UpdateAction::Installation { installation }).await;

    update(&client, UpdateAction::Check).await;
    let state = wait_for(&client, "download", |s| matches!(s.phase, UpdatePhase::Failed { .. })).await;
    let UpdatePhase::Failed { message } = state.phase else { unreachable!() };
    assert!(message.contains("signature"), "{message}");
    update(&client, UpdateAction::Install).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!log.exists(), "nothing reaches the installer");
    assert!(!dir.path().join("state/updates/pastre.deb").exists());

    // An up-to-date app: nothing to install.
    let installation = Installation { kind: InstallKind::Deb, appimage: None, app_version: "0.9.1".into() };
    let state = update(&client, UpdateAction::Installation { installation }).await;
    assert_eq!(state.available, None);
    daemon.stop.send(()).unwrap();
    daemon.task.await.unwrap().unwrap();
}

#[tokio::test]
async fn coming_from_agentshub_shows_whats_new() {
    let dir = tempfile::tempdir().unwrap();
    let signature = std::fs::read_to_string(format!("{FIXTURES}/pastre_0.9.1_amd64.deb.sig")).unwrap();
    let mut cfg = pastred::Config::in_dir(dir.path(), "/nonexistent/pastre".into());
    cfg.update_manifest = serve_release(Vec::new(), signature, "0.9.1").await;
    // What legacy::take_over does once it moved AgentsHub's state.
    pastred::updates::show_whats_new(&cfg.state_dir);
    let daemon = start(cfg).await;
    let (client, _events) = Client::connect(&daemon.socket, "test").await.unwrap();
    let installation = Installation { kind: InstallKind::Deb, appimage: None, app_version: "0.9.1".into() };
    assert_eq!(update(&client, UpdateAction::Installation { installation }).await.last_installed, None);

    update(&client, UpdateAction::Check).await;
    let state = wait_for(&client, "check", |s| s.last_installed.is_some()).await;
    assert!(state.last_installed.unwrap().notes.contains("new name"));
    assert_eq!(state.available, None);
    daemon.stop.send(()).unwrap();
    daemon.task.await.unwrap().unwrap();
}
