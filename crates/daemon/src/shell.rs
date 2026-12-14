//! The shell started by shell sessions (custom sessions with no command): the one
//! chosen in `settings.toml`, else the login shell (`$SHELL`).

use crate::{fsutil::write_atomic, Config};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

const HEADER: &str = "\
# AgentsHub daemon settings. The app rewrites this file when you change them
# there, so comments are not kept.
#
# shell = \"/usr/bin/fish\"     # shell sessions; leave out for your login shell ($SHELL)

";

#[derive(Default, Serialize, Deserialize)]
struct SettingsFile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    shell: Option<String>,
}

fn path(cfg: &Config) -> PathBuf {
    cfg.config_dir.join("settings.toml")
}

fn read(cfg: &Config) -> Result<SettingsFile> {
    let path = path(cfg);
    match std::fs::read_to_string(&path) {
        Ok(text) => toml::from_str(&text).with_context(|| format!("{} is not a valid settings file", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(SettingsFile::default()),
        Err(e) => Err(e).with_context(|| format!("reading {}", path.display())),
    }
}

/// The login shell, used when none is chosen.
pub fn login() -> String {
    std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/bash".into())
}

/// The shell chosen in the settings, if any.
pub fn chosen(cfg: &Config) -> Result<Option<String>> {
    Ok(read(cfg)?.shell.filter(|s| !s.trim().is_empty()))
}

/// The shell to start: the chosen one, else the login shell.
pub fn resolve(cfg: &Config) -> Result<String> {
    Ok(chosen(cfg)?.unwrap_or_else(login))
}

/// Chooses the shell (`None` or empty: the login shell). It must be an executable
/// file, given by path or found in `PATH`.
pub fn set(cfg: &Config, shell: Option<String>) -> Result<()> {
    let shell = shell.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if let Some(shell) = &shell {
        if find(shell).is_none() {
            bail!("“{shell}” is not an executable file");
        }
    }
    let mut file = read(cfg)?;
    file.shell = shell;
    let body = toml::to_string_pretty(&file)?;
    write_atomic(&path(cfg), format!("{HEADER}{body}").as_bytes())
}

fn is_executable(path: &Path) -> bool {
    path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// `program` as a path, or looked up in `PATH` when it is a bare name.
fn find(program: &str) -> Option<PathBuf> {
    if program.contains('/') {
        let path = PathBuf::from(program);
        return is_executable(&path).then_some(path);
    }
    std::env::split_paths(&std::env::var_os("PATH")?).map(|dir| dir.join(program)).find(|p| is_executable(p))
}

/// The shells listed in `/etc/shells` that are installed, without the same file
/// listed twice through a linked folder (`/bin/bash` and `/usr/bin/bash`).
pub fn available() -> Vec<String> {
    list(&std::fs::read_to_string("/etc/shells").unwrap_or_default())
}

fn list(etc_shells: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut shells = Vec::new();
    for line in etc_shells.lines().map(str::trim) {
        if !line.starts_with('/') {
            continue;
        }
        let path = Path::new(line);
        if !is_executable(path) {
            continue;
        }
        // Resolve the folder only: `rbash` links to `bash` but is another shell.
        let key = match (path.parent().and_then(|d| d.canonicalize().ok()), path.file_name()) {
            (Some(dir), Some(name)) => dir.join(name),
            _ => path.to_path_buf(),
        };
        if seen.insert(key) {
            shells.push(line.to_string());
        }
    }
    shells
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(dir: &Path) -> Config {
        Config::in_dir(dir, PathBuf::from("/usr/bin/ahub"))
    }

    #[test]
    fn defaults_to_login_shell_and_saves_a_choice() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = cfg(dir.path());
        assert_eq!(chosen(&cfg).unwrap(), None);
        assert_eq!(resolve(&cfg).unwrap(), login());

        set(&cfg, Some(" /bin/sh ".into())).unwrap();
        assert_eq!(resolve(&cfg).unwrap(), "/bin/sh");
        set(&cfg, Some("sh".into())).unwrap();
        assert_eq!(resolve(&cfg).unwrap(), "sh");

        set(&cfg, Some(String::new())).unwrap();
        assert_eq!(chosen(&cfg).unwrap(), None);
    }

    #[test]
    fn refuses_what_cannot_run() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = cfg(dir.path());
        assert!(set(&cfg, Some("/nonexistent/fish".into())).is_err());
        assert!(set(&cfg, Some("/etc/hostname".into())).is_err());
        assert!(set(&cfg, Some("no-such-shell-here".into())).is_err());
        assert_eq!(chosen(&cfg).unwrap(), None);
    }

    #[test]
    fn lists_installed_shells_once() {
        let shells = list("# comment\n/bin/sh\n/usr/bin/sh\n/nonexistent/zsh\n\n/bin/sh\n");
        assert_eq!(shells.first().map(String::as_str), Some("/bin/sh"));
        assert!(!shells.iter().any(|s| s.contains("nonexistent")));
        if Path::new("/bin").canonicalize().ok() == Path::new("/usr/bin").canonicalize().ok() {
            assert_eq!(shells, ["/bin/sh"]);
        }
    }
}
