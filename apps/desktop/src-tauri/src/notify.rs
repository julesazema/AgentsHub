//! Desktop notifications (freedesktop D-Bus) that open the session when clicked.

use agentshub_protocol::SessionId;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
};

/// Called with the session whose notification was clicked.
pub type OnClick = Arc<dyn Fn(SessionId) + Send + Sync>;

#[derive(Clone)]
pub struct Notifier(Arc<Inner>);

struct Inner {
    next_id: AtomicU32,
    /// Notification id per session (a new notice replaces the previous one) and the
    /// generation of the latest notice, so stale click handlers do nothing.
    per_session: Mutex<HashMap<SessionId, (u32, u64)>>,
    icon: Option<PathBuf>,
    on_click: OnClick,
}

impl Notifier {
    pub fn new(icon: Option<PathBuf>, on_click: OnClick) -> Self {
        Notifier(Arc::new(Inner {
            next_id: AtomicU32::new(0x4148_0000), // arbitrary base, away from other apps' ids
            per_session: Mutex::default(),
            icon,
            on_click,
        }))
    }

    pub fn show(&self, session: SessionId, title: String, body: String) {
        let (id, generation) = {
            let mut map = self.0.per_session.lock().unwrap();
            let entry = map
                .entry(session)
                .or_insert_with(|| (self.0.next_id.fetch_add(1, Ordering::Relaxed), 0));
            entry.1 += 1;
            *entry
        };
        let inner = self.0.clone();
        // Showing and waiting for a click block: keep them off the async runtime.
        std::thread::spawn(move || {
            let mut n = notify_rust::Notification::new();
            n.appname("AgentsHub").summary(&title).body(&body).id(id).action("default", "Open");
            if let Some(icon) = &inner.icon {
                n.icon(&icon.to_string_lossy());
            }
            match n.show() {
                Ok(handle) => handle.wait_for_action(|action| {
                    let latest = inner.per_session.lock().unwrap().get(&session).map(|e| e.1) == Some(generation);
                    if action == "default" && latest {
                        (inner.on_click)(session);
                    }
                }),
                Err(e) => eprintln!("AgentsHub: notification failed: {e}"),
            }
        });
    }

    /// A plain notification without a session (e.g. the tray hint).
    pub fn info(&self, title: &str, body: &str) {
        let (title, body, icon) = (title.to_string(), body.to_string(), self.0.icon.clone());
        std::thread::spawn(move || {
            let mut n = notify_rust::Notification::new();
            n.appname("AgentsHub").summary(&title).body(&body);
            if let Some(icon) = &icon {
                n.icon(&icon.to_string_lossy());
            }
            let _ = n.show();
        });
    }
}
