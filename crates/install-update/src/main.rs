//! `pastre-install-update <package.deb> <signature>`: installs a signed Pastre
//! release as root, run through pkexec by pastred. See lib.rs.

use anyhow::{bail, ensure, Context, Result};
use pastre_install_update::{arch_package, read_deb, verify, PACKAGE, RELEASE_KEY};
use std::{
    fs,
    io::Read,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::{Command, ExitCode},
};

const PKGBUILD: &str = include_str!("../../../packaging/arch/PKGBUILD");
/// The Arch packages a newer pastre-bin may replace.
const ARCH_PACKAGES: [&str; 2] = ["pastre-bin", "agentshub-bin"];

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("pastre-install-update: {e:#}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [deb_path, sig_path] = args.as_slice() else { bail!("usage: pastre-install-update <package.deb> <signature>") };
    // SAFETY: plain syscalls.
    ensure!(unsafe { libc::geteuid() } == 0, "must run as root (pastred runs it through pkexec)");
    unsafe { libc::umask(0o022) };

    let deb_bytes = read_limited(Path::new(deb_path))?;
    let signature = String::from_utf8(read_limited(Path::new(sig_path))?).context("bad signature file")?;
    verify(&deb_bytes, &signature, RELEASE_KEY)?;
    let deb = read_deb(&deb_bytes)?;
    ensure!(deb.package == PACKAGE, "this installs the {PACKAGE} package only, not {}", deb.package);

    let dir = private_dir()?;
    let result = if Path::new("/var/lib/pacman/local").is_dir() && installed_arch().is_some() {
        install_arch(&deb, &dir)
    } else {
        install_debian(&deb, &deb_bytes, &dir)
    };
    let _ = fs::remove_dir_all(&dir);
    result
}

fn read_limited(path: &Path) -> Result<Vec<u8>> {
    let file = fs::File::open(path).with_context(|| format!("opening {}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(pastre_install_update::MAX_SIZE + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= pastre_install_update::MAX_SIZE, "{} is too large", path.display());
    Ok(bytes)
}

/// A new folder only root can enter.
fn private_dir() -> Result<PathBuf> {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let dir = PathBuf::from(format!("/var/tmp/pastre-install-update-{}-{nanos}", std::process::id()));
    fs::DirBuilder::new().mode(0o700).create(&dir).with_context(|| format!("creating {}", dir.display()))?;
    Ok(dir)
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

/// A system tool, by its full path, with a fixed PATH.
fn tool(path: &str) -> Command {
    let mut cmd = Command::new(path);
    cmd.env_clear().env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin").env("LC_ALL", "C");
    cmd
}

fn output(mut cmd: Command) -> Option<String> {
    let out = cmd.output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn status(mut cmd: Command, what: &str) -> Result<()> {
    let out = cmd.output().with_context(|| format!("running {what}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let lines: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty()).collect();
        bail!("{what} failed: {}", lines[lines.len().saturating_sub(4)..].join(" / "));
    }
    Ok(())
}

fn install_debian(deb: &pastre_install_update::Deb, bytes: &[u8], dir: &Path) -> Result<()> {
    let mut query = tool("/usr/bin/dpkg-query");
    query.args(["-W", "-f=${db:Status-Status} ${Version}", PACKAGE]);
    let installed = output(query).and_then(|s| s.strip_prefix("installed ").map(str::to_owned));
    let Some(installed) = installed else { bail!("{PACKAGE} is not installed with dpkg: install it first") };
    let mut newer = tool("/usr/bin/dpkg");
    newer.args(["--compare-versions", &deb.version, "gt", &installed]);
    ensure!(newer.status().is_ok_and(|s| s.success()), "{} is not newer than the installed {installed}", deb.version);

    let file = dir.join(format!("{PACKAGE}_{}_amd64.deb", deb.version));
    write_private(&file, bytes)?;
    let mut install = tool("/usr/bin/dpkg");
    install.arg("-i").arg(&file);
    status(install, "dpkg")
}

/// The installed Arch package and its version: `("pastre-bin", "0.2.0-1")`.
fn installed_arch() -> Option<(String, String)> {
    ARCH_PACKAGES.iter().find_map(|name| {
        let mut query = tool("/usr/bin/pacman");
        query.args(["-Q", name]);
        let line = output(query)?;
        let (n, v) = line.split_once(' ')?;
        Some((n.to_string(), v.to_string()))
    })
}

fn install_arch(deb: &pastre_install_update::Deb, dir: &Path) -> Result<()> {
    let (name, installed) = installed_arch().context("pastre-bin is not installed")?;
    let new = format!("{}-1", deb.version);
    let mut cmp = tool("/usr/bin/vercmp");
    cmp.args([&new, &installed]);
    let order: i32 = output(cmp).and_then(|s| s.parse().ok()).context("vercmp failed")?;
    ensure!(order > 0, "{new} is not newer than the installed {name} {installed}");

    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    let file = dir.join(format!("pastre-bin-{new}-x86_64.pkg.tar.gz"));
    write_private(&file, &arch_package(deb, PKGBUILD, now)?)?;
    let mut install = tool("/usr/bin/pacman");
    // --ask=4: yes to removing a conflicting package (agentshub-bin).
    install.args(["-U", "--noconfirm", "--ask=4"]).arg(&file);
    status(install, "pacman")
}
