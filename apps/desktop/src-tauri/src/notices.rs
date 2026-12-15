//! Which desktop notifications the settings allow (when to notify: `agentshub_protocol::notice`).

use crate::settings::AppSettings;
pub use agentshub_protocol::notice::{notice_for, text, Notice};

pub fn allowed(notice: &Notice, settings: &AppSettings) -> bool {
    settings.notifications
        && match notice {
            Notice::Waiting => settings.notify_waiting,
            Notice::Finished => settings.notify_finished,
            Notice::Crashed(_) => settings.notify_crashed,
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_filter_notices() {
        let mut s = AppSettings::default();
        assert!(allowed(&Notice::Finished, &s));
        s.notify_finished = false;
        assert!(!allowed(&Notice::Finished, &s));
        assert!(allowed(&Notice::Waiting, &s));
        s.notifications = false;
        assert!(!allowed(&Notice::Waiting, &s));
    }
}
