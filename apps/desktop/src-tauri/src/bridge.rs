//! Bridge between the webview and agentshubd.
//!
//! One connection to the daemon, kept alive for the app's lifetime: if the daemon
//! dies it is restarted and the UI is told to resync. Daemon traffic reaches the
//! webview over a single IPC channel: JSON for events, raw bytes for output
//! (16-byte session id followed by the data).

use agentshub_protocol::{
    client::{connect_or_spawn, terminate_daemon, Client, ClientError, Incoming},
    paths, Reply, Request, SessionId,
};
use serde_json::json;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    State,
};
use tokio::sync::RwLock;

#[derive(Default)]
pub struct Bridge(Arc<Inner>);

#[derive(Default)]
struct Inner {
    client: RwLock<Option<Client>>,
    channel: Mutex<Option<Channel<InvokeResponseBody>>>,
    started: AtomicBool,
}

impl Inner {
    fn emit(&self, body: InvokeResponseBody) {
        if let Some(channel) = self.channel.lock().unwrap().as_ref() {
            let _ = channel.send(body); // fails only while the webview reloads
        }
    }

    fn emit_json(&self, value: serde_json::Value) {
        self.emit(InvokeResponseBody::Json(value.to_string()));
    }

    async fn client(&self) -> Result<Client, String> {
        self.client.read().await.clone().ok_or_else(|| "not connected to agentshubd".to_string())
    }
}

async fn run_connection(inner: Arc<Inner>) {
    let mut backoff = Duration::from_millis(250);
    loop {
        match connect_or_spawn("desktop").await {
            Ok((client, mut incoming)) => {
                backoff = Duration::from_millis(250);
                let version = client.daemon_version.clone();
                *inner.client.write().await = Some(client);
                inner.emit_json(json!({ "kind": "daemon_connected", "version": version }));
                while let Some(msg) = incoming.recv().await {
                    match msg {
                        Incoming::Event(event) => match serde_json::to_value(&event) {
                            Ok(value) => inner.emit_json(value),
                            Err(_) => continue,
                        },
                        Incoming::Output { session, data } => {
                            let mut body = Vec::with_capacity(16 + data.len());
                            body.extend_from_slice(session.as_bytes());
                            body.extend_from_slice(&data);
                            inner.emit(InvokeResponseBody::Raw(body));
                        }
                    }
                }
                *inner.client.write().await = None;
                inner.emit_json(json!({ "kind": "daemon_disconnected" }));
            }
            // A daemon from another version is running: the user decides when to restart it.
            Err(ClientError::Protocol(message)) => {
                inner.emit_json(json!({ "kind": "daemon_outdated", "message": message }))
            }
            Err(e) => inner.emit_json(json!({ "kind": "daemon_error", "message": e.to_string() })),
        }
        tokio::time::sleep(backoff).await;
        backoff = (backoff * 2).min(Duration::from_secs(5));
    }
}

/// Registers the webview's channel (again after a reload) and starts the connection once.
#[tauri::command]
pub async fn subscribe(bridge: State<'_, Bridge>, channel: Channel<InvokeResponseBody>) -> Result<(), String> {
    let inner = bridge.0.clone();
    *inner.channel.lock().unwrap() = Some(channel);
    if !inner.started.swap(true, Ordering::SeqCst) {
        tauri::async_runtime::spawn(run_connection(inner.clone()));
    } else if let Ok(client) = inner.client().await {
        inner.emit_json(json!({ "kind": "daemon_connected", "version": client.daemon_version }));
    }
    Ok(())
}

#[tauri::command]
pub async fn daemon_request(bridge: State<'_, Bridge>, request: Request) -> Result<Reply, String> {
    let client = bridge.0.client().await?;
    client.request(request).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn send_input(bridge: State<'_, Bridge>, session: SessionId, data: String) -> Result<(), String> {
    let client = bridge.0.client().await?;
    client.send_input(session, data.into_bytes().into()).await.map_err(|e| e.to_string())
}

/// Stops the running daemon (hanging up its sessions); the connection loop then
/// starts the current version.
#[tauri::command]
pub async fn restart_daemon() -> Result<(), String> {
    terminate_daemon(&paths::socket_path()).await.map(|_| ()).map_err(|e| e.to_string())
}
