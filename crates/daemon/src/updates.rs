//! Pastre's own updates. The daemon runs them, so that a phone can follow and
//! start them, and so that they happen while the app is closed:
//! - it reads the release manifest (`latest.json`) when the app opens, then every hour;
//! - it downloads the release for how Pastre was installed (the desktop app says
//!   how: `UpdateAction::Installation`) and checks its signature; with automatic
//!   updates on, it does so by itself and the app installs it at its next launch;
//! - it installs on request: a .deb or Arch package through
//!   `pkexec pastre-install-update`, which needs no password at the computer
//!   (crates/install-update, packaging/polkit); an AppImage by replacing its file;
//! - then the app restarts itself, and the daemon restarts into the new version
//!   (the sessions resume their conversations).

use crate::hub::Hub;
use anyhow::{bail, Context, Result};
use pastre_protocol::{Event, InstallKind, Installation, Release, UpdatePhase, UpdateState};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc, Mutex},
    time::Duration,
};
use tracing::{info, warn};

pub const MANIFEST: &str = "https://github.com/julesazema/pastre/releases/latest/download/latest.json";
pub const HELPER: &str = "/usr/lib/pastre/pastre-install-update";
const FIRST_CHECK: Duration = Duration::from_secs(60);
const EVERY: Duration = Duration::from_secs(3600);
const FILE: &str = "updates.json";

/// What is kept in `<state>/updates.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Saved {
    #[serde(default = "yes")]
    check: bool,
    #[serde(default = "yes")]
    auto: bool,
    #[serde(default)]
    installation: Option<Installation>,
    #[serde(default)]
    last_installed: Option<Release>,
    /// The release downloaded and checked, ready to install.
    #[serde(default)]
    ready: Option<Ready>,
    /// Updated some other way (from AgentsHub): the next check takes the notes of
    /// the installed version for "What's new".
    #[serde(default)]
    whats_new: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Ready {
    release: Release,
    kind: InstallKind,
    file: PathBuf,
    signature: String,
}

#[derive(Debug, Deserialize)]
struct Manifest {
    version: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    pub_date: Option<String>,
    platforms: HashMap<String, Platform>,
}

impl Manifest {
    fn release(&self) -> Release {
        Release { version: self.version.clone(), notes: self.notes.clone(), date: self.pub_date.clone() }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct Platform {
    url: String,
    signature: String,
}

pub struct Updates {
    inner: Mutex<Inner>,
    /// One check, download or install at a time.
    busy: tokio::sync::Mutex<()>,
    /// The app opened: look for a new version now.
    opened: tokio::sync::Notify,
}

struct Inner {
    saved: Saved,
    available: Option<(Release, Option<Platform>)>,
    phase: UpdatePhase,
}

impl Updates {
    pub fn load(state_dir: &Path) -> Self {
        let saved: Saved = std::fs::read(state_dir.join(FILE))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_else(|| serde_json::from_str("{}").unwrap());
        let phase = if saved.ready.as_ref().is_some_and(|r| r.file.is_file()) { UpdatePhase::Ready } else { UpdatePhase::Idle };
        let available = saved.ready.as_ref().map(|r| (r.release.clone(), None));
        Self { inner: Mutex::new(Inner { saved, available, phase }), busy: tokio::sync::Mutex::new(()), opened: tokio::sync::Notify::new() }
    }

    pub fn state(&self) -> UpdateState {
        let inner = self.inner.lock().unwrap();
        let installation = inner.saved.installation.as_ref();
        UpdateState {
            current: current_version(installation),
            kind: installation.map(|i| i.kind),
            available: inner.available.as_ref().map(|(r, _)| r.clone()),
            phase: inner.phase.clone(),
            check: inner.saved.check,
            auto: inner.saved.auto,
            last_installed: inner.saved.last_installed.clone(),
        }
    }
}

/// The version installed: the app's (a daemon not yet restarted may be older).
fn current_version(installation: Option<&Installation>) -> String {
    installation.map(|i| i.app_version.clone()).unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string())
}

fn newer(candidate: &str, current: &str) -> bool {
    match (semver::Version::parse(candidate), semver::Version::parse(current)) {
        (Ok(c), Ok(i)) => c > i,
        _ => false,
    }
}

/// The manifest's entry for an install kind.
fn platform_key(kind: InstallKind) -> Option<&'static str> {
    match kind {
        InstallKind::Appimage => Some("linux-x86_64-appimage"),
        // Arch's package is made from the .deb.
        InstallKind::Deb | InstallKind::Aur => Some("linux-x86_64-deb"),
        InstallKind::Dev => None,
    }
}

fn save(hub: &Hub, inner: &Inner) {
    let path = hub.cfg.state_dir.join(FILE);
    let _ = std::fs::create_dir_all(&hub.cfg.state_dir);
    if let Ok(text) = serde_json::to_vec_pretty(&inner.saved) {
        if let Err(e) = crate::fsutil::write_atomic(&path, &text) {
            warn!("saving {}: {e}", path.display());
        }
    }
}

fn changed(hub: &Hub) {
    let _ = hub.events.send(Event::Update { state: hub.updates.state() });
}

fn set_phase(hub: &Hub, phase: UpdatePhase) {
    hub.updates.inner.lock().unwrap().phase = phase;
    changed(hub);
}

/// Asks the next check for the installed version's notes, to show them as "What's new".
pub fn show_whats_new(state_dir: &Path) {
    let path = state_dir.join(FILE);
    let mut saved: serde_json::Value =
        std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| serde_json::json!({}));
    saved["whats_new"] = true.into();
    let _ = std::fs::create_dir_all(state_dir);
    if let Err(e) = crate::fsutil::write_atomic(&path, saved.to_string().as_bytes()) {
        warn!("saving {}: {e}", path.display());
    }
}

/// Looks for a new version when the app opens and every hour, and downloads it when updates are automatic.
pub async fn run(hub: Arc<Hub>) {
    if hub.cfg.update_manifest.is_empty() {
        return;
    }
    // What's new is wanted now, once the app said which version it is.
    let soon = hub.updates.inner.lock().unwrap().saved.whats_new;
    let mut wait = if soon { Duration::from_secs(5) } else { FIRST_CHECK };
    loop {
        tokio::select! {
            _ = tokio::time::sleep(wait) => {}
            _ = hub.updates.opened.notified() => {}
        }
        wait = EVERY;
        if hub.updates.inner.lock().unwrap().saved.check {
            if let Err(e) = check(&hub).await {
                info!("update check failed: {e:#}");
            }
        }
    }
}

/// Reads the manifest; with automatic updates, downloads a new version.
pub async fn check(hub: &Arc<Hub>) -> Result<()> {
    let _busy = hub.updates.busy.lock().await;
    {
        let inner = hub.updates.inner.lock().unwrap();
        if matches!(inner.phase, UpdatePhase::Installing | UpdatePhase::Installed) {
            return Ok(());
        }
    }
    let was = hub.updates.inner.lock().unwrap().phase.clone();
    // A release ready to install stays so meanwhile: an app that starts installs it.
    if !matches!(was, UpdatePhase::Ready) {
        set_phase(hub, UpdatePhase::Checking);
    }
    let found = fetch_manifest(hub).await;
    let auto = {
        let mut inner = hub.updates.inner.lock().unwrap();
        match &found {
            Ok(manifest) => {
                let installation = inner.saved.installation.clone();
                let current = current_version(installation.as_ref());
                if inner.saved.whats_new && manifest.version == current {
                    inner.saved.whats_new = false;
                    inner.saved.last_installed = Some(manifest.release());
                    save(hub, &inner);
                }
                inner.available = newer(&manifest.version, &current).then(|| {
                    let platform = installation
                        .and_then(|i| platform_key(i.kind))
                        .and_then(|key| manifest.platforms.get(key).cloned());
                    (manifest.release(), platform)
                });
                let ready = inner.saved.ready.as_ref().map(|r| r.release.version.clone());
                let available = inner.available.as_ref().map(|(r, _)| r.version.clone());
                inner.phase = if available.is_some() && ready == available { UpdatePhase::Ready } else { UpdatePhase::Idle };
                if available.is_none() && inner.saved.ready.take().is_some() {
                    save(hub, &inner);
                }
                inner.saved.auto && available.is_some() && ready != available
            }
            Err(e) => {
                inner.phase = if matches!(was, UpdatePhase::Ready) { was } else { UpdatePhase::Failed { message: format!("{e:#}") } };
                false
            }
        }
    };
    changed(hub);
    found?;
    if auto {
        download(hub).await?;
    }
    Ok(())
}

async fn fetch_manifest(hub: &Hub) -> Result<Manifest> {
    let response = http().get(&hub.cfg.update_manifest).send().await.context("cannot reach GitHub")?;
    let bytes = response.error_for_status().context("no release found")?.bytes().await?;
    serde_json::from_slice(&bytes).context("unreadable release manifest")
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .connect_timeout(Duration::from_secs(20))
        .build()
        .unwrap_or_default()
}

/// Downloads the available release and checks its signature (called with `busy` held).
async fn download(hub: &Arc<Hub>) -> Result<()> {
    let (release, platform, kind) = {
        let inner = hub.updates.inner.lock().unwrap();
        let Some((release, platform)) = inner.available.clone() else { bail!("no new version") };
        let Some(kind) = inner.saved.installation.as_ref().map(|i| i.kind) else {
            bail!("open the Pastre app once, so it knows how it is installed")
        };
        let Some(platform) = platform else { bail!("no release file for this installation") };
        (release, platform, kind)
    };
    let result = fetch_release(hub, &release, &platform).await;
    match result {
        Ok(file) => {
            let mut inner = hub.updates.inner.lock().unwrap();
            if let Some(old) = inner.saved.ready.replace(Ready { release: release.clone(), kind, file, signature: platform.signature }) {
                let _ = std::fs::remove_file(old.file);
            }
            inner.phase = UpdatePhase::Ready;
            save(hub, &inner);
            drop(inner);
            changed(hub);
            info!(version = %release.version, "update ready");
            crate::remote::push_all(hub, crate::push::Message {
                title: format!("Pastre {} is ready", release.version),
                body: "Tap to see what's new and install it.".into(),
                session: String::new(),
                kind: "update",
            });
            Ok(())
        }
        Err(e) => {
            set_phase(hub, UpdatePhase::Failed { message: format!("{e:#}") });
            Err(e)
        }
    }
}

async fn fetch_release(hub: &Arc<Hub>, release: &Release, platform: &Platform) -> Result<PathBuf> {
    let dir = hub.cfg.state_dir.join("updates");
    std::fs::create_dir_all(&dir)?;
    let name = platform.url.rsplit('/').next().filter(|n| !n.is_empty() && !n.contains("..")).unwrap_or("update");
    let file = dir.join(name);
    let mut response = http().get(&platform.url).send().await?.error_for_status().context("download failed")?;
    let total = response.content_length().unwrap_or(0);
    let mut bytes = Vec::with_capacity(total as usize);
    let mut shown = 0;
    set_phase(hub, UpdatePhase::Downloading { percent: 0 });
    while let Some(chunk) = response.chunk().await.context("download interrupted")? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() as u64 > pastre_install_update::MAX_SIZE {
            bail!("the download is too large");
        }
        let percent = if total > 0 { (bytes.len() as u64 * 100 / total).min(100) as u8 } else { 0 };
        if percent >= shown + 5 {
            shown = percent;
            set_phase(hub, UpdatePhase::Downloading { percent });
        }
    }
    pastre_install_update::verify(&bytes, &platform.signature, &hub.cfg.update_key)
        .with_context(|| format!("Pastre {}: bad signature", release.version))?;
    crate::fsutil::write_atomic(&file, &bytes)?;
    Ok(file)
}

/// Installs the available version (downloading it first if needed), then
/// restarts: the app on the `Installed` event, the daemon by itself.
pub async fn install(hub: &Arc<Hub>) -> Result<()> {
    let _busy = hub.updates.busy.lock().await;
    let needs_download = {
        let inner = hub.updates.inner.lock().unwrap();
        let available = inner.available.as_ref().map(|(r, _)| r.version.clone());
        if available.is_none() {
            bail!("no new version to install");
        }
        inner.saved.ready.as_ref().map(|r| r.release.version.clone()) != available
            || !inner.saved.ready.as_ref().is_some_and(|r| r.file.is_file())
    };
    if needs_download {
        download(hub).await?;
    }
    let (ready, installation) = {
        let inner = hub.updates.inner.lock().unwrap();
        (inner.saved.ready.clone().context("nothing downloaded")?, inner.saved.installation.clone().context("unknown installation")?)
    };
    set_phase(hub, UpdatePhase::Installing);
    info!(version = %ready.release.version, kind = ?ready.kind, "installing update");
    let result = match ready.kind {
        InstallKind::Deb | InstallKind::Aur => run_helper(hub, &ready).await,
        InstallKind::Appimage => replace_appimage(&ready, installation.appimage.as_deref()),
        InstallKind::Dev => Err(anyhow::anyhow!("development builds are not updated")),
    };
    if let Err(e) = result {
        let mut inner = hub.updates.inner.lock().unwrap();
        inner.phase = UpdatePhase::Failed { message: format!("{e:#}") };
        drop(inner);
        changed(hub);
        return Err(e);
    }
    {
        let mut inner = hub.updates.inner.lock().unwrap();
        let _ = std::fs::remove_file(&ready.file);
        inner.saved.ready = None;
        inner.saved.last_installed = Some(ready.release.clone());
        if let Some(i) = inner.saved.installation.as_mut() {
            i.app_version = ready.release.version.clone();
        }
        inner.available = None;
        inner.phase = UpdatePhase::Installed;
        save(hub, &inner);
    }
    changed(hub);
    info!(version = %ready.release.version, "update installed");
    // The packages replaced this daemon's binary: restart into it once clients
    // have seen `Installed`. An AppImage's daemon is restarted by the new app.
    if matches!(ready.kind, InstallKind::Deb | InstallKind::Aur) {
        let hub = hub.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(800)).await;
            crate::RESTART.store(true, Ordering::SeqCst);
            hub.shutdown.notify_one();
        });
    }
    Ok(())
}

async fn run_helper(hub: &Hub, ready: &Ready) -> Result<()> {
    let sig = ready.file.with_extension("sig");
    std::fs::write(&sig, &ready.signature)?;
    let Some((program, args)) = hub.cfg.install_helper.split_first() else { bail!("no installer") };
    let out = tokio::process::Command::new(program)
        .args(args)
        .arg(&ready.file)
        .arg(&sig)
        .stdin(std::process::Stdio::null())
        .output()
        .await
        .with_context(|| format!("running {program}"))?;
    let _ = std::fs::remove_file(&sig);
    match out.status.code() {
        Some(0) => Ok(()),
        // pkexec: not allowed without a password here (not the active session), or no polkit.
        Some(126 | 127) => bail!("not allowed to install without a password here: install it from the computer"),
        _ => {
            let err = String::from_utf8_lossy(&out.stderr);
            bail!("{}", err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("the installer failed").trim())
        }
    }
}

/// Puts the new AppImage in place of the old one (same folder, so the rename is atomic).
fn replace_appimage(ready: &Ready, appimage: Option<&Path>) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let Some(appimage) = appimage else { bail!("the AppImage's location is unknown: open the app") };
    let tmp = appimage.with_extension("AppImage.new");
    std::fs::copy(&ready.file, &tmp).with_context(|| format!("writing {}", tmp.display()))?;
    std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))?;
    std::fs::rename(&tmp, appimage).with_context(|| format!("replacing {}", appimage.display()))?;
    Ok(())
}

/// Changes the settings, or records how the app was installed.
pub fn configure(hub: &Hub, check: Option<bool>, auto: Option<bool>, installation: Option<Installation>) {
    let mut inner = hub.updates.inner.lock().unwrap();
    if let Some(check) = check {
        inner.saved.check = check;
    }
    if let Some(auto) = auto {
        inner.saved.auto = auto;
    }
    if let Some(installation) = installation {
        // The app was updated some other way (apt, the install script): forget an older download.
        if inner.saved.ready.as_ref().is_some_and(|r| !newer(&r.release.version, &installation.app_version)) {
            if let Some(old) = inner.saved.ready.take() {
                let _ = std::fs::remove_file(old.file);
            }
            inner.phase = UpdatePhase::Idle;
        }
        if inner.available.as_ref().is_some_and(|(r, _)| !newer(&r.version, &installation.app_version)) {
            inner.available = None;
        }
        // After an update the phase stays "installed" until the new app connects.
        if matches!(inner.phase, UpdatePhase::Installed) {
            inner.phase = UpdatePhase::Idle;
        }
        // Told each time the app opens. Development builds are not updated.
        if installation.kind != InstallKind::Dev {
            hub.updates.opened.notify_one();
        }
        inner.saved.installation = Some(installation);
    }
    save(hub, &inner);
    drop(inner);
    changed(hub);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_newer_version_counts() {
        assert!(newer("0.2.1", "0.2.0"));
        assert!(newer("0.10.0", "0.9.9"));
        assert!(!newer("0.2.0", "0.2.0"));
        assert!(!newer("0.1.9", "0.2.0"));
        assert!(!newer("garbage", "0.2.0"));
    }
}
