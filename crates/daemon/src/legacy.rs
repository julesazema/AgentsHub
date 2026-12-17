//! Moving over from AgentsHub, Pastre's name before 0.2.
//!
//! An update to 0.2 leaves the AgentsHub daemon running, with the sessions: the
//! apps keep talking to it (`client::daemon_sockets`) until the user restarts it.
//! Then pastred starts, and before anything else takes over what it left:
//! - its state (sessions, paired phones, uploads, recent folders) and its config
//!   (profiles), moved into Pastre's folders;
//! - agy's global hook, renamed;
//! - its runtime folder and the AppImage's copies of its binaries, removed.

use crate::{integrations, Config};
use anyhow::{bail, Result};
use pastre_protocol::paths::legacy;
use std::{
    fs,
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};
use tracing::{info, warn};

/// Whether an AgentsHub daemon holds its lock: it still runs sessions, and two
/// daemons would resume the same conversations.
pub fn daemon_running(runtime_dir: &Path) -> bool {
    let Ok(lock) = fs::OpenOptions::new().write(true).open(runtime_dir.join("agentshubd.lock")) else {
        return false;
    };
    // SAFETY: valid fd owned by `lock`; a lock we get is released when it closes.
    unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) != 0 }
}

/// Takes over what AgentsHub left, for the per-user daemon (not one started with
/// `PASTRE_SOCKET`). Fails while its daemon still runs.
pub fn take_over(cfg: &Config) -> Result<()> {
    if daemon_running(&legacy::runtime_dir()) {
        bail!("the AgentsHub daemon is still running its sessions: restart it from Pastre, or run `pastre shutdown`");
    }
    let moving = legacy::state_dir().exists();
    for (from, to) in [(legacy::state_dir(), &cfg.state_dir), (legacy::config_dir(), &cfg.config_dir)] {
        if let Err(e) = move_entries(&from, to) {
            warn!("could not move {} to {}: {e}", from.display(), to.display());
        }
    }
    if let Err(e) = integrations::rename_legacy_agy_hook(cfg) {
        warn!("could not rename the AgentsHub hook in {}: {e}", cfg.agy_hooks.display());
    }
    // Rebuilt on demand: the session files, and the AppImage's binaries.
    let _ = fs::remove_dir_all(legacy::runtime_dir());
    let _ = fs::remove_dir_all(legacy::data_dir().join("bin"));
    let _ = fs::remove_dir(legacy::data_dir());
    // Coming from AgentsHub: show what's new in Pastre (the old app installed it).
    if moving {
        crate::updates::show_whats_new(&cfg.state_dir);
    }
    Ok(())
}

/// Moves every entry of `from` into `to`, then removes `from`. An entry `to`
/// already has (the new daemon's log) comes in as `agentshub-<name>`.
fn move_entries(from: &Path, to: &Path) -> std::io::Result<()> {
    let entries = match fs::read_dir(from) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    fs::create_dir_all(to)?;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let mut dest: PathBuf = to.join(&name);
        if dest.symlink_metadata().is_ok() {
            dest = to.join(format!("{}-{}", legacy::NAME, name.to_string_lossy()));
        }
        if dest.symlink_metadata().is_ok() {
            continue;
        }
        fs::rename(entry.path(), &dest)?;
    }
    info!("moved {} to {}", from.display(), to.display());
    fs::remove_dir(from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entries_move_and_the_old_folder_goes() {
        let dir = tempfile::tempdir().unwrap();
        let (old, new) = (dir.path().join("agentshub"), dir.path().join("pastre"));
        fs::create_dir_all(old.join("uploads")).unwrap();
        fs::write(old.join("sessions.json"), "[]").unwrap();
        fs::write(old.join("uploads/a.png"), "png").unwrap();
        fs::write(old.join("daemon.log"), "old log").unwrap();
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join("daemon.log"), "new log").unwrap();

        move_entries(&old, &new).unwrap();
        assert!(!old.exists());
        assert_eq!(fs::read_to_string(new.join("sessions.json")).unwrap(), "[]");
        assert_eq!(fs::read_to_string(new.join("uploads/a.png")).unwrap(), "png");
        assert_eq!(fs::read_to_string(new.join("daemon.log")).unwrap(), "new log");
        assert_eq!(fs::read_to_string(new.join("agentshub-daemon.log")).unwrap(), "old log");
        // Nothing to move: fine.
        move_entries(&old, &new).unwrap();
    }

    #[test]
    fn a_held_lock_means_the_old_daemon_runs() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!daemon_running(dir.path()), "no lock file");
        let lock = fs::File::create(dir.path().join("agentshubd.lock")).unwrap();
        assert!(!daemon_running(dir.path()), "nobody holds it");
        // SAFETY: valid fd owned by `lock`.
        assert_eq!(unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) }, 0);
        assert!(daemon_running(dir.path()));
    }
}
