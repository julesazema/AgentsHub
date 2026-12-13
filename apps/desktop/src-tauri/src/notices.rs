//! When a session change deserves a desktop notification.

use crate::settings::AppSettings;
use agentshub_protocol::{SessionInfo, SessionStatus};

#[derive(Debug, Clone, PartialEq)]
pub enum Notice {
    /// Blocked on the user (permission prompt, question).
    Waiting,
    /// Turn finished: ready for the next prompt.
    Finished,
    /// The process ended with an error (not a hang-up or kill from us).
    Crashed(i32),
}

/// Exit codes of the signals AgentsHub itself sends when stopping a session
/// (SIGHUP, SIGINT, SIGKILL, SIGTERM): not worth a notification.
const STOP_CODES: &[i32] = &[129, 130, 137, 143];

/// Compares two consecutive states of a session. `prev` is `None` for a session
/// seen for the first time, which never notifies.
pub fn notice_for(prev: Option<&SessionInfo>, next: &SessionInfo) -> Option<Notice> {
    let prev = prev?;
    if next.status == SessionStatus::Waiting
        && (prev.status != SessionStatus::Waiting || (next.attention && !prev.attention))
    {
        return Some(Notice::Waiting);
    }
    if next.status == SessionStatus::Idle && next.attention && !prev.attention {
        return Some(Notice::Finished);
    }
    if next.status == SessionStatus::Exited && prev.status != SessionStatus::Exited {
        if let Some(code) = next.exit_code {
            if code != 0 && !STOP_CODES.contains(&code) {
                return Some(Notice::Crashed(code));
            }
        }
    }
    None
}

pub fn allowed(notice: &Notice, settings: &AppSettings) -> bool {
    settings.notifications
        && match notice {
            Notice::Waiting => settings.notify_waiting,
            Notice::Finished => settings.notify_finished,
            Notice::Crashed(_) => settings.notify_crashed,
        }
}

/// Title and body of the notification.
pub fn text(notice: &Notice, info: &SessionInfo) -> (String, String) {
    let body = match notice {
        Notice::Waiting => info.detail.clone().unwrap_or_else(|| "Waiting for you".into()),
        Notice::Finished => "Finished — ready for your next prompt".into(),
        Notice::Crashed(code) => format!("Exited with code {code}"),
    };
    (info.name.clone(), body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use agentshub_protocol::{AgentKind, LaunchSpec};
    use uuid::Uuid;

    fn info(status: SessionStatus, attention: bool) -> SessionInfo {
        SessionInfo {
            id: Uuid::nil(),
            name: "claude · x".into(),
            agent: AgentKind::Claude,
            cwd: "/x".into(),
            argv: vec!["claude".into()],
            pid: Some(1),
            status,
            attention,
            detail: None,
            exit_code: None,
            agent_session_id: None,
            created_at_ms: 0,
            status_changed_at_ms: 0,
            cols: 80,
            rows: 24,
            spec: LaunchSpec::new(AgentKind::Claude, "/x"),
            worktree: None,
            project: None,
            activity: None,
            last_prompt: None,
            turn_started_ms: None,
            last_turn_ms: None,
            interrupted: false,
            touched_files: Vec::new(),
        }
    }

    use SessionStatus::*;

    #[test]
    fn first_sight_never_notifies() {
        assert_eq!(notice_for(None, &info(Waiting, true)), None);
    }

    #[test]
    fn turn_end_and_prompts_notify_once() {
        assert_eq!(notice_for(Some(&info(Working, false)), &info(Idle, true)), Some(Notice::Finished));
        assert_eq!(notice_for(Some(&info(Idle, true)), &info(Idle, true)), None, "no repeat");
        assert_eq!(notice_for(Some(&info(Working, false)), &info(Waiting, true)), Some(Notice::Waiting));
        assert_eq!(notice_for(Some(&info(Waiting, true)), &info(Waiting, true)), None);
        assert_eq!(notice_for(Some(&info(Working, false)), &info(Working, false)), None);
        // Heuristic idle without a user turn (startup output) stays quiet.
        assert_eq!(notice_for(Some(&info(Working, false)), &info(Idle, false)), None);
    }

    #[test]
    fn only_real_failures_notify_on_exit() {
        let exited = |code| SessionInfo { exit_code: Some(code), ..info(Exited, false) };
        assert_eq!(notice_for(Some(&info(Idle, false)), &exited(1)), Some(Notice::Crashed(1)));
        assert_eq!(notice_for(Some(&info(Idle, false)), &exited(0)), None);
        assert_eq!(notice_for(Some(&info(Idle, false)), &exited(129)), None, "our own hang-up");
    }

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
