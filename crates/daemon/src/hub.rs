use crate::{
    agents, recent,
    session::{Session, SpawnArgs},
    Config,
};
use agentshub_protocol::{AgentKind, Event, LaunchSpec, SessionId, SessionInfo};
use anyhow::{anyhow, bail, ensure, Context, Result};
use std::{
    collections::HashMap,
    os::unix::fs::DirBuilderExt,
    sync::{Arc, Mutex, RwLock},
};
use tokio::sync::broadcast;
use uuid::Uuid;

/// Registry of all sessions plus the event bus clients subscribe to.
pub struct Hub {
    pub cfg: Config,
    pub events: broadcast::Sender<Event>,
    sessions: RwLock<HashMap<SessionId, Arc<Session>>>,
    /// Serializes read-modify-write of the recent folders file.
    recent: Mutex<()>,
    /// Signalled by a `Shutdown` request.
    pub shutdown: tokio::sync::Notify,
}

impl Hub {
    pub fn new(cfg: Config) -> Arc<Self> {
        let (events, _) = broadcast::channel(4096);
        Arc::new(Self { cfg, events, sessions: RwLock::default(), recent: Mutex::new(()), shutdown: tokio::sync::Notify::new() })
    }

    pub fn all(&self) -> Vec<Arc<Session>> {
        self.sessions.read().unwrap().values().cloned().collect()
    }

    pub fn list(&self) -> Vec<SessionInfo> {
        let mut infos: Vec<_> = self.all().iter().map(|s| s.info()).collect();
        infos.sort_by_key(|i| i.created_at_ms);
        infos
    }

    pub fn get(&self, id: SessionId) -> Result<Arc<Session>> {
        self.sessions.read().unwrap().get(&id).cloned().ok_or_else(|| anyhow!("no session {id}"))
    }

    pub fn create(&self, spec: LaunchSpec) -> Result<SessionInfo> {
        ensure!(spec.cols > 0 && spec.rows > 0, "terminal size must be positive");
        let cwd = spec
            .cwd
            .canonicalize()
            .with_context(|| format!("working directory {} not found", spec.cwd.display()))?;
        ensure!(cwd.is_dir(), "{} is not a directory", cwd.display());

        let id = Uuid::new_v4();
        let dir = self.cfg.runtime_dir.join("sessions").join(id.to_string());
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir)?;

        let spawned = agents::prepare(id, &spec, &self.cfg, &dir).and_then(|p| {
            let name = spec
                .name
                .clone()
                .filter(|n| !n.trim().is_empty())
                .unwrap_or_else(|| default_name(spec.agent, &p.argv, &cwd));
            Session::spawn(
                SpawnArgs {
                    id,
                    name,
                    agent: spec.agent,
                    cwd: cwd.clone(),
                    argv: p.argv,
                    env: p.env,
                    env_remove: p.env_remove,
                    cols: spec.cols,
                    rows: spec.rows,
                    hooked: p.hooked,
                    ring_capacity: self.cfg.ring_capacity,
                    dir: dir.clone(),
                    spec: LaunchSpec { cwd: cwd.clone(), ..spec.clone() },
                },
                self.events.clone(),
            )
        });
        let session = match spawned {
            Ok(s) => s,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        };
        let info = session.info();
        self.sessions.write().unwrap().insert(id, session);
        let _guard = self.recent.lock().unwrap();
        if let Err(e) = recent::touch(&self.cfg, &cwd) {
            tracing::warn!("could not record recent folder: {e:#}");
        }
        Ok(info)
    }

    pub fn remove(&self, id: SessionId) -> Result<()> {
        let session = self.get(id)?;
        if !session.is_exited() {
            bail!("session is still running; kill it first");
        }
        self.sessions.write().unwrap().remove(&id);
        let _ = std::fs::remove_dir_all(&session.dir);
        let _ = self.events.send(Event::SessionRemoved { id });
        Ok(())
    }

    /// Hang up every session, as closing their terminals would.
    pub fn shutdown(&self) {
        for s in self.all() {
            s.signal_group(libc::SIGHUP);
        }
    }
}

fn default_name(agent: AgentKind, argv: &[String], cwd: &std::path::Path) -> String {
    let dir = cwd.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "/".into());
    let label = match agent {
        AgentKind::Custom => argv
            .first()
            .and_then(|p| std::path::Path::new(p).file_name())
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "shell".into()),
        other => other.to_string(),
    };
    format!("{label} · {dir}")
}
