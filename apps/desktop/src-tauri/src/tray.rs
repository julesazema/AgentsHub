//! Tray icon: how many sessions need you, and a menu to jump to them.

use agentshub_protocol::{SessionInfo, SessionStatus};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, Wry,
};

const TRAY_ID: &str = "main";
const NORMAL: &[u8] = include_bytes!("../icons/tray.png");
const ALERT: &[u8] = include_bytes!("../icons/tray-alert.png");
/// Menu entries for waiting sessions; the rest are summed up in one line.
const MAX_LISTED: usize = 10;

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(NORMAL)?)
        .tooltip("AgentsHub")
        .menu(&build_menu(app, &[])?)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| crate::bridge::on_tray_menu(app, event.id().as_ref()))
        .build(app)?;
    Ok(())
}

/// Sessions that need the user, waiting ones first, then by name.
pub fn needing_attention(sessions: &[SessionInfo]) -> Vec<&SessionInfo> {
    let mut list: Vec<_> = sessions
        .iter()
        .filter(|s| s.attention || s.status == SessionStatus::Waiting)
        .collect();
    list.sort_by(|a, b| {
        (b.status == SessionStatus::Waiting)
            .cmp(&(a.status == SessionStatus::Waiting))
            .then_with(|| a.name.cmp(&b.name))
    });
    list
}

fn label(s: &SessionInfo) -> String {
    let what = match s.status {
        SessionStatus::Waiting => "waiting for you",
        SessionStatus::Exited => "exited",
        _ => "finished",
    };
    format!("{} — {what}", s.name)
}

fn build_menu(app: &AppHandle, attention: &[&SessionInfo]) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(app, "show", "Show AgentsHub", true, None::<&str>)?)?;
    if !attention.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        for s in attention.iter().take(MAX_LISTED) {
            menu.append(&MenuItem::with_id(app, format!("session:{}", s.id), label(s), true, None::<&str>)?)?;
        }
        if attention.len() > MAX_LISTED {
            let more = format!("…and {} more", attention.len() - MAX_LISTED);
            menu.append(&MenuItem::with_id(app, "more", more, false, None::<&str>)?)?;
        }
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "quit", "Quit AgentsHub (sessions keep running)", true, None::<&str>)?)?;
    Ok(menu)
}

/// Refreshes the tray and the window title. Returns a signature of what was shown so
/// callers can skip identical refreshes (rebuilding menus makes some trays flicker).
pub fn update(app: &AppHandle, sessions: &[SessionInfo], last: &mut String) {
    let attention = needing_attention(sessions);
    let signature: String = attention.iter().map(|s| format!("{}|{}\n", s.id, label(s))).collect();
    if signature == *last {
        return;
    }
    *last = signature;
    let n = attention.len();
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_menu(app, &attention) {
            let _ = tray.set_menu(Some(menu));
        }
        let icon = if n > 0 { ALERT } else { NORMAL };
        if let Ok(image) = Image::from_bytes(icon) {
            let _ = tray.set_icon(Some(image));
        }
        let tooltip = match n {
            0 => "AgentsHub".to_string(),
            1 => "AgentsHub — 1 session needs you".to_string(),
            n => format!("AgentsHub — {n} sessions need you"),
        };
        let _ = tray.set_tooltip(Some(&tooltip));
        // Shown next to the icon by the GNOME AppIndicator extension.
        let _ = tray.set_title(if n > 0 { Some(n.to_string()) } else { None });
    }
    if let Some(window) = app.get_webview_window("main") {
        let title = if n > 0 { format!("AgentsHub ({n})") } else { "AgentsHub".into() };
        let _ = window.set_title(&title);
    }
}
