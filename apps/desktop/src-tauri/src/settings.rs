//! Desktop-app preferences, stored as JSON in the app's config directory.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    /// Master switch for desktop notifications.
    pub notifications: bool,
    pub notify_waiting: bool,
    pub notify_finished: bool,
    pub notify_crashed: bool,
    /// Closing the window keeps AgentsHub in the tray.
    pub close_to_tray: bool,
    /// The "still running in the tray" hint was shown once.
    pub tray_hint_shown: bool,
    /// Command that opens files from the files panel, e.g. `code -g`; `{file}` marks
    /// where the path goes (else it is appended). Empty: the desktop's default app.
    pub editor: String,
    /// Look for a new version at startup and every few hours.
    pub check_updates: bool,
    /// Agents whose usage the sidebar does not show ("claude", "agy"); empty: all.
    pub usage_hidden: Vec<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            notifications: true,
            notify_waiting: true,
            notify_finished: true,
            notify_crashed: true,
            close_to_tray: true,
            tray_hint_shown: false,
            editor: String::new(),
            check_updates: true,
            usage_hidden: Vec::new(),
        }
    }
}

pub fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load(path: Option<&Path>) -> AppSettings {
    path.and_then(|p| std::fs::read(p).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save(path: Option<&Path>, settings: &AppSettings) -> Result<(), String> {
    let path = path.ok_or("no config directory")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}
