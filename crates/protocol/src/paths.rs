//! Where Pastre keeps things, and (`legacy`) where it did as AgentsHub, before 0.2.

use std::path::PathBuf;

fn env_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn runtime_dir_named(name: &str) -> PathBuf {
    match env_path("XDG_RUNTIME_DIR") {
        Some(dir) => dir.join(name),
        // SAFETY: getuid has no preconditions.
        None => std::env::temp_dir().join(format!("{name}-{}", unsafe { libc::getuid() })),
    }
}

/// `$<xdg>`, else `~/<home>`, then `name` in it.
fn user_dir(xdg: &str, home: &str, name: &str) -> PathBuf {
    env_path(xdg)
        .or_else(|| env_path("HOME").map(|h| h.join(home)))
        .unwrap_or_else(std::env::temp_dir)
        .join(name)
}

/// Per-user runtime directory (socket, per-session files). Created with 0700 by the daemon.
pub fn runtime_dir() -> PathBuf {
    runtime_dir_named("pastre")
}

/// Daemon socket. `PASTRE_SOCKET` overrides it (tests, multiple instances).
pub fn socket_path() -> PathBuf {
    env_path("PASTRE_SOCKET").unwrap_or_else(|| runtime_dir().join("pastred.sock"))
}

/// User configuration (profiles).
pub fn config_dir() -> PathBuf {
    user_dir("XDG_CONFIG_HOME", ".config", "pastre")
}

/// Persistent state (logs, recent folders).
pub fn state_dir() -> PathBuf {
    user_dir("XDG_STATE_HOME", ".local/state", "pastre")
}

/// Persistent data (the AppImage's copy of the daemon and CLI).
pub fn data_dir() -> PathBuf {
    user_dir("XDG_DATA_HOME", ".local/share", "pastre")
}

/// AgentsHub, Pastre's name before 0.2. An update leaves its daemon running (with
/// the sessions) until the user restarts it: clients still find it here, and the
/// new daemon moves its files over (`pastred`'s `legacy`).
pub mod legacy {
    use super::{runtime_dir_named, user_dir};
    use std::path::PathBuf;

    pub const NAME: &str = "agentshub";
    /// What its daemon set in the sessions it started; their hooks still send it.
    pub const SESSION_ID_VAR: &str = "AGENTSHUB_SESSION_ID";
    pub const SOCKET_VAR: &str = "AGENTSHUB_SOCKET";

    pub fn socket_path() -> PathBuf {
        runtime_dir_named(NAME).join("agentshubd.sock")
    }

    pub fn runtime_dir() -> PathBuf {
        runtime_dir_named(NAME)
    }

    pub fn config_dir() -> PathBuf {
        user_dir("XDG_CONFIG_HOME", ".config", NAME)
    }

    pub fn state_dir() -> PathBuf {
        user_dir("XDG_STATE_HOME", ".local/state", NAME)
    }

    pub fn data_dir() -> PathBuf {
        user_dir("XDG_DATA_HOME", ".local/share", NAME)
    }
}
