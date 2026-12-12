//! Session status: precise from agent hooks when available, heuristic otherwise.

use crate::{hub::Hub, session::Session};
use agentshub_protocol::{AgentKind, SessionStatus};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

/// Output after this much silence ends a heuristic "working" phase.
const QUIET: Duration = Duration::from_millis(2500);
/// Output this soon after a keystroke is treated as echo, not agent activity.
const ECHO_WINDOW: Duration = Duration::from_millis(400);

pub fn on_output(s: &Session) {
    let now = Instant::now();
    let start_working = {
        let mut a = s.activity.lock().unwrap();
        a.last_output = now;
        if s.is_hooked() || a.last_input.is_some_and(|t| now.duration_since(t) < ECHO_WINDOW) || a.working_since.is_some() {
            false
        } else {
            a.working_since = Some(now);
            true
        }
    };
    if start_working {
        s.update(|i| {
            if matches!(i.status, SessionStatus::Starting | SessionStatus::Idle | SessionStatus::Waiting) {
                i.status = SessionStatus::Working;
                i.detail = None;
            }
        });
    }
}

pub fn on_input(s: &Session) {
    {
        let mut a = s.activity.lock().unwrap();
        a.last_input = Some(Instant::now());
        a.input_since_idle = true;
    }
    s.update(|i| i.attention = false);
}

/// Heuristic: a working phase ends after `QUIET`. It only asks for attention when the
/// user had typed something since the last idle, so startup output doesn't notify.
fn tick(s: &Session, now: Instant) {
    if s.is_hooked() || s.is_exited() {
        return;
    }
    let attention = {
        let mut a = s.activity.lock().unwrap();
        match a.working_since {
            Some(_) if now.duration_since(a.last_output) >= QUIET => {
                a.working_since = None;
                std::mem::take(&mut a.input_since_idle)
            }
            _ => return,
        }
    };
    s.update(|i| {
        if i.status == SessionStatus::Working {
            i.status = SessionStatus::Idle;
            i.attention |= attention;
        }
    });
}

pub async fn run_ticker(hub: Arc<Hub>) {
    let mut interval = tokio::time::interval(Duration::from_millis(500));
    loop {
        interval.tick().await;
        let now = Instant::now();
        for s in hub.all() {
            tick(&s, now);
        }
    }
}

/// Applies an agent hook event. Event names follow Claude Code's hooks; agy uses the
/// same names for the events it shares.
pub fn on_hook(s: &Session, _agent: AgentKind, event: &str, payload: &serde_json::Value) {
    s.set_hooked();
    let text = |key: &str| payload.get(key).and_then(|v| v.as_str()).map(str::to_owned);
    match event {
        "SessionStart" => {
            let agent_sid = text("session_id");
            s.update(|i| {
                if agent_sid.is_some() {
                    i.agent_session_id = agent_sid;
                }
                if i.status == SessionStatus::Starting {
                    i.status = SessionStatus::Idle;
                }
            });
        }
        "UserPromptSubmit" => s.update(|i| {
            if i.status != SessionStatus::Exited {
                i.status = SessionStatus::Working;
                i.attention = false;
                i.detail = None;
            }
        }),
        "PreToolUse" | "PostToolUse" => s.update(|i| {
            if i.status == SessionStatus::Waiting {
                i.attention = false; // the user answered the prompt
            }
            if i.status != SessionStatus::Exited {
                i.status = SessionStatus::Working;
                i.detail = None;
            }
        }),
        // Mid-turn notifications are permission prompts; at the prompt it's the
        // "still waiting for input" reminder, which needs no status change.
        "Notification" => {
            let message = text("message");
            s.update(|i| {
                if i.status == SessionStatus::Working {
                    i.status = SessionStatus::Waiting;
                }
                if i.status == SessionStatus::Waiting {
                    i.attention = true;
                    i.detail = message;
                }
            });
        }
        "Stop" => s.update(|i| {
            if i.status != SessionStatus::Exited {
                i.status = SessionStatus::Idle;
                i.attention = true;
                i.detail = None;
            }
        }),
        _ => {}
    }
}
