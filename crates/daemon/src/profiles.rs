//! Launch profiles, stored as TOML so they can also be edited by hand.

use crate::{fsutil::write_atomic, Config};
use agentshub_protocol::{AgentKind, Profile};
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::PathBuf};

const HEADER: &str = "\
# AgentsHub launch profiles. The app rewrites this file when you edit profiles
# there, so comments are not kept.
#
# [[profile]]
# name = \"Claude Opus\"
# agent = \"claude\"            # claude | agy | custom
# model = \"opus\"              # optional, passed as --model
# args = [\"--permission-mode\", \"plan\"]
# command = [\"htop\"]          # custom only (empty: your shell)
# [profile.env]
# MY_VAR = \"value\"

";

#[derive(Default, Serialize, Deserialize)]
struct ProfilesFile {
    #[serde(default, rename = "profile")]
    profiles: Vec<Profile>,
}

pub fn path(cfg: &Config) -> PathBuf {
    cfg.config_dir.join("profiles.toml")
}

/// The saved profiles, or the built-in ones while none are saved.
pub fn load(cfg: &Config) -> Result<Vec<Profile>> {
    let path = path(cfg);
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Profile::defaults()),
        Err(e) => return Err(e).with_context(|| format!("reading {}", path.display())),
    };
    let file: ProfilesFile =
        toml::from_str(&text).with_context(|| format!("{} is not a valid profiles file", path.display()))?;
    validate(&file.profiles).with_context(|| format!("in {}", path.display()))?;
    Ok(file.profiles)
}

pub fn save(cfg: &Config, profiles: Vec<Profile>) -> Result<Vec<Profile>> {
    let profiles: Vec<Profile> = profiles.into_iter().map(normalize).collect();
    validate(&profiles)?;
    let body = toml::to_string_pretty(&ProfilesFile { profiles: profiles.clone() })?;
    write_atomic(&path(cfg), format!("{HEADER}{body}").as_bytes())?;
    Ok(profiles)
}

fn normalize(mut p: Profile) -> Profile {
    p.name = p.name.trim().to_string();
    p.model = p.model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
    if p.agent == AgentKind::Custom {
        p.model = None;
    } else {
        p.command.clear();
    }
    p
}

fn validate(profiles: &[Profile]) -> Result<()> {
    ensure!(!profiles.is_empty(), "keep at least one profile");
    let mut names = HashSet::new();
    for p in profiles {
        ensure!(!p.name.trim().is_empty(), "a profile has no name");
        if !names.insert(p.name.trim().to_lowercase()) {
            bail!("two profiles are named “{}”", p.name.trim());
        }
        for key in p.env.keys() {
            if key.is_empty() || key.contains('=') || key.contains('\0') {
                bail!("profile “{}”: invalid environment variable name “{key}”", p.name);
            }
        }
    }
    Ok(())
}
