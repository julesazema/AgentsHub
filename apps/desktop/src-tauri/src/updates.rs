//! Checking for and installing new versions (signed, from the GitHub releases).
//!
//! How an update is applied depends on how AgentsHub was installed:
//! - AppImage: the file is replaced in place, no password.
//! - .deb (Ubuntu, Debian): the new package is installed with `pkexec dpkg -i`,
//!   which asks for the user's password.
//! - Arch: the package repackages the .deb, but dpkg must not touch it; pacman
//!   updates it. The app runs the install script in a terminal tab (it uses the
//!   AUR helper when the package is on the AUR, else makepkg), where the user
//!   types their password, then offers `restart_app`.
//! - Development build: no updates.
//!
//! After the app restarts, the daemon still runs the old version until the user
//! restarts it (status bar), so sessions are never cut by an update.

use serde::Serialize;
use std::{path::Path, sync::Mutex};
use tauri::{utils::config::BundleType, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Updates(Mutex<Option<Update>>);

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallKind {
    Appimage,
    Deb,
    Aur,
    Dev,
}

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
    /// How this copy of AgentsHub is updated.
    kind: InstallKind,
    /// The release page, for the notes and the files.
    url: String,
}

const RELEASES: &str = "https://github.com/julesazema/AgentsHub/releases";

pub fn install_kind() -> InstallKind {
    if std::env::var_os("APPIMAGE").is_some() {
        return InstallKind::Appimage;
    }
    match tauri::utils::platform::bundle_type() {
        Some(BundleType::AppImage) => InstallKind::Appimage,
        Some(BundleType::Deb) if owned_by_pacman() => InstallKind::Aur,
        Some(BundleType::Deb) => InstallKind::Deb,
        _ => InstallKind::Dev,
    }
}

/// The AUR package installs the .deb's files with pacman.
fn owned_by_pacman() -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    Path::new("/var/lib/pacman/local").is_dir()
        && std::process::Command::new("pacman")
            .args(["-Qqo"])
            .arg(&exe)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
}

/// A newer version, if any. Development builds never look.
#[tauri::command]
pub async fn check_update(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<UpdateInfo>, String> {
    let kind = install_kind();
    if kind == InstallKind::Dev {
        return Ok(None);
    }
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    let info = found.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
        kind,
        url: format!("{RELEASES}/tag/v{}", u.version),
    });
    *updates.0.lock().unwrap() = found;
    Ok(info)
}

/// Starts the app again (not the daemon), e.g. after pacman updated it.
#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}

/// Downloads, checks the signature, installs, then restarts the app (not the daemon).
#[tauri::command]
pub async fn install_update(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    if !matches!(install_kind(), InstallKind::Appimage | InstallKind::Deb) {
        return Err("This copy of AgentsHub is updated by its package manager.".into());
    }
    let update = updates.0.lock().unwrap().clone().ok_or("No update to install; check again.")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart();
}
