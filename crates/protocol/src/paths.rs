use std::path::PathBuf;

fn env_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Per-user runtime directory (socket, per-session files). Created with 0700 by the daemon.
pub fn runtime_dir() -> PathBuf {
    match env_path("XDG_RUNTIME_DIR") {
        Some(dir) => dir.join("agentshub"),
        // SAFETY: getuid has no preconditions.
        None => std::env::temp_dir().join(format!("agentshub-{}", unsafe { libc::getuid() })),
    }
}

/// Daemon socket. `AGENTSHUB_SOCKET` overrides it (tests, multiple instances).
pub fn socket_path() -> PathBuf {
    env_path("AGENTSHUB_SOCKET").unwrap_or_else(|| runtime_dir().join("agentshubd.sock"))
}

/// User configuration (profiles).
pub fn config_dir() -> PathBuf {
    env_path("XDG_CONFIG_HOME")
        .or_else(|| env_path("HOME").map(|h| h.join(".config")))
        .unwrap_or_else(std::env::temp_dir)
        .join("agentshub")
}

/// Persistent state (logs, recent folders).
pub fn state_dir() -> PathBuf {
    env_path("XDG_STATE_HOME")
        .or_else(|| env_path("HOME").map(|h| h.join(".local/state")))
        .unwrap_or_else(std::env::temp_dir)
        .join("agentshub")
}

/// Persistent data (the AppImage's copy of the daemon and CLI).
pub fn data_dir() -> PathBuf {
    env_path("XDG_DATA_HOME")
        .or_else(|| env_path("HOME").map(|h| h.join(".local/share")))
        .unwrap_or_else(std::env::temp_dir)
        .join("agentshub")
}
