//! Sessions outlive the daemon: each one's description is saved in
//! `<state>/sessions.json`, so after a daemon restart or a reboot it comes back,
//! exited but with the same id (its tab is kept), ready to be resumed.
//!
//! Saving follows the event bus with a short delay. When the daemon stops, the
//! file is written one last time and then frozen, so the hang-ups it sends (or
//! the ones a system shutdown sends) don't record those sessions as exited.

use crate::{conversations, fsutil::write_atomic, hub::Hub, Config};
use agentshub_protocol::{AgentKind, Event, SessionInfo, SessionStatus};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::broadcast::error::RecvError;
use tracing::warn;

const FILE: &str = "sessions.json";
const VERSION: u32 = 1;
/// Changes are gathered this long before the file is written.
const DELAY: Duration = Duration::from_millis(500);

#[derive(Serialize, Deserialize)]
struct Saved<T> {
    version: u32,
    sessions: Vec<T>,
}

fn path(cfg: &Config) -> PathBuf {
    cfg.state_dir.join(FILE)
}

pub fn save(cfg: &Config, sessions: Vec<SessionInfo>) -> Result<()> {
    let data = serde_json::to_vec_pretty(&Saved { version: VERSION, sessions })?;
    write_atomic(&path(cfg), &data)
}

/// The saved sessions, as they come back: exited, without process, and marked
/// interrupted if they were still running. Unreadable entries are skipped.
pub fn load(cfg: &Config) -> Vec<SessionInfo> {
    let Ok(data) = std::fs::read(path(cfg)) else { return Vec::new() };
    let saved: Saved<Value> = match serde_json::from_slice(&data) {
        Ok(s) => s,
        Err(e) => {
            warn!("ignoring {}: {e}", path(cfg).display());
            return Vec::new();
        }
    };
    saved
        .sessions
        .into_iter()
        .filter_map(|v| serde_json::from_value::<SessionInfo>(v).map_err(|e| warn!("skipping a saved session: {e}")).ok())
        .map(|info| revive(cfg, info))
        .collect()
}

fn revive(cfg: &Config, mut info: SessionInfo) -> SessionInfo {
    if info.status != SessionStatus::Exited {
        info.interrupted = true;
        info.exit_code = None;
        info.status_changed_at_ms = crate::now_ms();
    }
    info.status = SessionStatus::Exited;
    info.pid = None;
    info.attention = false;
    info.detail = None;
    info.activity = None;
    info.turn_started_ms = None;
    info.restarted_from = None;
    info.ports.clear();
    // A claude conversation that never got a message can't be resumed.
    if info.agent == AgentKind::Claude
        && info.agent_session_id.as_deref().is_some_and(|id| !conversations::claude_has(cfg, id))
    {
        info.agent_session_id = None;
    }
    info
}

/// Writes the file shortly after sessions change, until the daemon stops.
pub async fn run(hub: Arc<Hub>) {
    let mut rx = hub.events.subscribe();
    loop {
        let changed = match rx.recv().await {
            Ok(Event::SessionUpdated { .. } | Event::SessionRemoved { .. }) => true,
            Ok(_) => false,
            Err(RecvError::Lagged(_)) => true,
            Err(RecvError::Closed) => return,
        };
        if !changed {
            continue;
        }
        tokio::time::sleep(DELAY).await;
        // Everything received meanwhile is covered by this write.
        while let Ok(_) | Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) = rx.try_recv() {}
        let hub = hub.clone();
        let _ = tokio::task::spawn_blocking(move || hub.save_sessions()).await;
    }
}
