//! Where the daemon and the CLI run from.
//!
//! Installed from a .deb or the AUR, `agentshubd` and `ahub` sit next to the app in
//! /usr/bin and are found there. An AppImage, though, is mounted under /tmp only
//! while the app runs, and the daemon outlives the app (claude's hooks also call
//! `ahub` by its path). So the AppImage copies both binaries to
//! `~/.local/share/agentshub/bin/<version>/` and starts the daemon from there.

use agentshub_protocol::paths;
use std::{
    fs,
    io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

const BINARIES: [&str; 2] = ["agentshubd", "ahub"];
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

fn bin_root() -> PathBuf {
    paths::data_dir().join("bin")
}

/// Called first thing in `main`, before any thread starts (it sets the
/// environment). Does nothing outside an AppImage.
pub fn prepare_daemon_binaries() {
    if std::env::var_os("APPIMAGE").is_none() {
        return;
    }
    let Some(src) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf)) else {
        return;
    };
    let dest = bin_root().join(VERSION);
    match copy_binaries(&src, &dest) {
        // Read by `daemon_binary`. Safe here: no other thread runs yet.
        Ok(()) => std::env::set_var("AGENTSHUBD_BIN", dest.join("agentshubd")),
        Err(e) => eprintln!("AgentsHub: cannot copy the daemon out of the AppImage: {e}"),
    }
}

fn copy_binaries(src: &Path, dest: &Path) -> io::Result<()> {
    fs::create_dir_all(dest)?;
    for name in BINARIES {
        let from = src.join(name);
        let to = dest.join(name);
        let same = match (fs::read(&from), fs::read(&to)) {
            (Ok(a), Ok(b)) => a == b,
            (Err(e), _) => return Err(io::Error::new(e.kind(), format!("{}: {e}", from.display()))),
            _ => false,
        };
        if same {
            continue;
        }
        // Copy then rename: a running daemon keeps its old file.
        let tmp = dest.join(format!(".{name}.tmp"));
        fs::copy(&from, &tmp)?;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755))?;
        fs::rename(&tmp, &to)?;
    }
    Ok(())
}

/// Once the daemon runs this version, the copies of older versions are unused.
pub fn remove_old_copies(daemon_version: &str) {
    if daemon_version != VERSION || std::env::var_os("APPIMAGE").is_none() {
        return;
    }
    let Ok(entries) = fs::read_dir(bin_root()) else { return };
    for entry in entries.flatten() {
        if entry.file_name() != VERSION && entry.path().is_dir() {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::copy_binaries;
    use std::{fs, os::unix::fs::PermissionsExt};

    #[test]
    fn copies_and_refreshes() {
        let root = std::env::temp_dir().join(format!("agentshub-install-{}", uuid::Uuid::new_v4()));
        let (src, dest) = (root.join("mount"), root.join("bin/0.1.0"));
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("agentshubd"), b"daemon v1").unwrap();
        fs::write(src.join("ahub"), b"cli v1").unwrap();

        copy_binaries(&src, &dest).unwrap();
        assert_eq!(fs::read(dest.join("agentshubd")).unwrap(), b"daemon v1");
        assert_eq!(fs::metadata(dest.join("ahub")).unwrap().permissions().mode() & 0o777, 0o755);

        fs::write(src.join("ahub"), b"cli v2").unwrap();
        copy_binaries(&src, &dest).unwrap();
        assert_eq!(fs::read(dest.join("ahub")).unwrap(), b"cli v2");

        fs::remove_file(src.join("agentshubd")).unwrap();
        assert!(copy_binaries(&src, &dest).is_err());
        fs::remove_dir_all(&root).unwrap();
    }
}
