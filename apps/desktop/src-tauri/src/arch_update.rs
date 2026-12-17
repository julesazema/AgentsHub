//! Arch: updating without a terminal.
//!
//! The release's .deb (downloaded by the updater, which checks its signature) is
//! repackaged with makepkg, as the user, from the same PKGBUILD as the AUR
//! package; then `pkexec pacman -U` installs it, the password asked in a
//! graphical prompt. When that cannot work (no makepkg, no polkit agent…), the
//! app falls back to running the install script in a terminal tab.

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

/// packaging/arch/PKGBUILD: the release workflow fills in pkgver and sha256sums.
const PKGBUILD: &str = include_str!("../../../../packaging/arch/PKGBUILD");

pub enum Failure {
    /// The user dismissed the password prompt.
    Cancelled,
    Failed(String),
}

/// The PKGBUILD of `version`. Its checksum stays SKIP: the updater has already
/// checked the .deb's signature, a stronger check.
fn pkgbuild(version: &str) -> String {
    let mut text: String = PKGBUILD
        .lines()
        .map(|line| if line.starts_with("pkgver=") { format!("pkgver={version}") } else { line.to_string() })
        .collect::<Vec<_>>()
        .join("\n");
    text.push('\n');
    text
}

/// Builds the pastre-bin package of `version` from its .deb, then installs it.
pub fn install(version: &str, deb: &[u8]) -> Result<(), Failure> {
    let dir = std::env::temp_dir().join(format!("pastre-update-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let result = build(&dir, version, deb).map_err(Failure::Failed).and_then(|pkg| pacman_install(&pkg));
    let _ = fs::remove_dir_all(&dir);
    result
}

fn build(dir: &Path, version: &str, deb: &[u8]) -> Result<PathBuf, String> {
    let out = dir.join("out");
    let io = |e: std::io::Error| format!("Could not prepare the package in {}: {e}", dir.display());
    fs::create_dir_all(&out).map_err(io)?;
    // The name the PKGBUILD's source gives it: makepkg finds it there and downloads nothing.
    fs::write(dir.join(format!("Pastre_{version}_amd64.deb")), deb).map_err(io)?;
    fs::write(dir.join("PKGBUILD"), pkgbuild(version)).map_err(io)?;

    // Every output in the build folder, whatever makepkg.conf says. --nodeps:
    // pacman -U installs any new dependency from the repositories.
    let run = Command::new("makepkg")
        .args(["--force", "--nodeps", "--noconfirm", "--noprogressbar"])
        .current_dir(dir)
        .env("PKGDEST", &out)
        .env("SRCDEST", dir)
        .env("SRCPKGDEST", dir)
        .env("LOGDEST", dir)
        .env("BUILDDIR", dir.join("build"))
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "makepkg was not found (it comes with base-devel).".to_string())?;
    if !run.status.success() {
        return Err(format!("makepkg failed: {}", tail(&run)));
    }
    fs::read_dir(&out)
        .map_err(io)?
        .flatten()
        .map(|e| e.path())
        .find(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            name.starts_with("pastre-bin-") && name.contains(".pkg.tar") && !name.ends_with(".sig")
        })
        .ok_or_else(|| "makepkg made no package.".to_string())
}

fn pacman_install(pkg: &Path) -> Result<(), Failure> {
    let run = Command::new("pkexec")
        // --ask=4: yes to removing a conflicting package, here AgentsHub's
        // agentshub-bin (Pastre's name before 0.2), which --noconfirm would refuse.
        .args(["pacman", "-U", "--noconfirm", "--ask=4"])
        .arg(pkg)
        .stdin(Stdio::null())
        .output()
        .map_err(|_| Failure::Failed("pkexec was not found (it comes with polkit).".into()))?;
    match run.status.code() {
        Some(0) => Ok(()),
        // pkexec: 126 when the prompt is dismissed, 127 when it cannot ask (no polkit agent).
        Some(126) => Err(Failure::Cancelled),
        Some(127) => Err(Failure::Failed(format!("pkexec could not ask for your password: {}", tail(&run)))),
        _ => Err(Failure::Failed(format!("pacman failed: {}", tail(&run)))),
    }
}

/// The last lines of a command's errors (or output), for a message.
fn tail(run: &Output) -> String {
    let text = if run.stderr.iter().any(|b| !b.is_ascii_whitespace()) { &run.stderr } else { &run.stdout };
    let text = String::from_utf8_lossy(text);
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(3)..].join(" ").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkgbuild_takes_the_version() {
        let text = pkgbuild("1.2.3");
        assert!(text.lines().any(|l| l == "pkgver=1.2.3"));
        assert_eq!(text.lines().filter(|l| l.starts_with("pkgver=")).count(), 1);
        assert!(text.contains("pkgname=pastre-bin"));
        // The source is the .deb that build() puts next to it.
        assert!(text.contains("source=(\"Pastre_${pkgver}_amd64.deb::"));
    }
}
