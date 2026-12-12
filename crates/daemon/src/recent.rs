//! Folders sessions were started in, most recent first.

use crate::{fsutil::write_atomic, now_ms, Config};
use agentshub_protocol::RecentDir;
use anyhow::Result;
use std::path::{Path, PathBuf};

const KEEP: usize = 30;

fn path(cfg: &Config) -> PathBuf {
    cfg.state_dir.join("recent.json")
}

fn read(cfg: &Config) -> Vec<RecentDir> {
    std::fs::read(path(cfg)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Recent folders that still exist.
pub fn load(cfg: &Config) -> Vec<RecentDir> {
    read(cfg).into_iter().filter(|d| d.path.is_dir()).collect()
}

/// Records a use of `dir`. Callers serialize access (see `Hub`).
pub fn touch(cfg: &Config, dir: &Path) -> Result<()> {
    let mut dirs = read(cfg);
    let uses = match dirs.iter().position(|d| d.path == dir) {
        Some(i) => dirs.remove(i).uses.saturating_add(1),
        None => 1,
    };
    dirs.insert(0, RecentDir { path: dir.to_path_buf(), last_used_ms: now_ms(), uses });
    dirs.truncate(KEEP);
    write_atomic(&path(cfg), &serde_json::to_vec_pretty(&dirs)?)
}
