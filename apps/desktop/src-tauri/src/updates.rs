//! Checking for and installing new versions (signed, from the GitHub releases).
//!
//! How an update is applied depends on how AgentsHub was installed:
//! - AppImage: the file is replaced in place, no password.
//! - .deb (Ubuntu, Debian): the new package is installed with `pkexec dpkg -i`,
//!   which asks for the user's password.
//! - Arch: the package repackages the .deb, but dpkg must not touch it; pacman
//!   updates it. The app rebuilds the package from the signed .deb with makepkg
//!   and installs it with `pkexec pacman -U` (see arch_update.rs). If that
//!   fails, the frontend offers to run the install script in a terminal tab
//!   instead (AUR helper or makepkg), then `restart_app`.
//! - Development build: no updates.
//!
//! After the app restarts, the daemon still runs the old version until the user
//! restarts it (status bar), so sessions are never cut by an update.

use serde::Serialize;
use std::{path::Path, sync::Mutex};
use tauri::{utils::config::BundleType, AppHandle, State};
use crate::arch_update;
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
/// Fails with "cancelled" when the user dismissed the password prompt.
#[tauri::command]
pub async fn install_update(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    let kind = install_kind();
    if kind == InstallKind::Dev {
        return Err("Development builds are not updated.".into());
    }
    let update = updates.0.lock().unwrap().clone().ok_or("No update to install; check again.")?;
    if kind == InstallKind::Aur {
        // The .deb: the updater picks the release's file for a .deb install.
        let deb = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        let version = update.version.clone();
        tauri::async_runtime::spawn_blocking(move || arch_update::install(&version, &deb))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|failure| match failure {
                arch_update::Failure::Cancelled => "cancelled".to_string(),
                arch_update::Failure::Failed(message) => message,
            })?;
    } else {
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    }
    app.restart();
}
