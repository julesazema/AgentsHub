//! Session status: precise from agent hooks when available, heuristic otherwise.

use crate::{hub::Hub, now_ms, session::Session};
use agentshub_protocol::{activity::one_line, AgentKind, HistoryKind, SessionStatus, TOUCHED_MAX};
use std::{
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

/// Output after this much silence ends a heuristic "working" phase.
const QUIET: Duration = Duration::from_millis(2500);
/// Output this soon after a keystroke is treated as echo, not agent activity.
const ECHO_WINDOW: Duration = Duration::from_millis(400);
/// agy has no hook for permission prompts. A hooked agy turn whose terminal stays
/// silent this long (no spinner) is taken to be waiting for the user.
const AGY_PROMPT_QUIET: Duration = Duration::from_secs(4);
pub const AGY_PROMPT_DETAIL: &str = "Probably waiting for your approval";

pub fn on_output(s: &Session) {
    let now = Instant::now();
    let (echo, start_working) = {
        let mut a = s.activity.lock().unwrap();
        a.last_output = now;
        let echo = a.last_input.is_some_and(|t| now.duration_since(t) < ECHO_WINDOW);
        let start = !s.is_hooked() && !echo && a.working_since.is_none();
        if start {
            a.working_since = Some(now);
        }
        (echo, start)
    };
    if start_working {
        s.update(|i| {
            if matches!(i.status, SessionStatus::Starting | SessionStatus::Idle | SessionStatus::Waiting) {
                i.status = SessionStatus::Working;
                i.detail = None;
            }
        });
    } else if !echo && s.is_hooked() && s.agent() == AgentKind::Agy && s.status() == SessionStatus::Waiting {
        // The silent "prompt" ended: the turn goes on.
        s.update(|i| {
            if i.status == SessionStatus::Waiting && i.detail.as_deref() == Some(AGY_PROMPT_DETAIL) {
                i.status = SessionStatus::Working;
                i.detail = None;
                i.attention = false;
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

fn tick(s: &Session, now: Instant) {
    if s.is_exited() {
        return;
    }
    if s.is_hooked() {
        tick_hooked_agy(s, now);
    } else {
        tick_heuristic(s, now);
    }
}

/// Heuristic: a working phase ends after `QUIET`. It only asks for attention when the
/// user had typed something since the last idle, so startup output doesn't notify.
fn tick_heuristic(s: &Session, now: Instant) {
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

fn tick_hooked_agy(s: &Session, now: Instant) {
    if s.agent() != AgentKind::Agy || s.status() != SessionStatus::Working {
        return;
    }
    let quiet_output = now.duration_since(s.activity.lock().unwrap().last_output) >= AGY_PROMPT_QUIET;
    let working_for = Duration::from_millis(now_ms().saturating_sub(s.status_changed_at_ms()));
    if quiet_output && working_for >= AGY_PROMPT_QUIET {
        s.update(|i| {
            if i.status == SessionStatus::Working {
                i.status = SessionStatus::Waiting;
                i.attention = true;
                i.detail = Some(AGY_PROMPT_DETAIL.into());
            }
        });
    }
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

fn set_working(s: &Session, new_turn: bool) {
    s.update(|i| {
        if i.status == SessionStatus::Exited {
            return;
        }
        if new_turn || i.status == SessionStatus::Waiting {
            i.attention = false; // a new prompt, or the user answered the prompt
        }
        if new_turn || i.turn_started_ms.is_none() {
            i.turn_started_ms = Some(now_ms());
        }
        if new_turn {
            i.activity = None;
        }
        i.status = SessionStatus::Working;
        i.detail = None;
    });
}

/// Puts `file` first in the session's written files.
fn touch(s: &Session, file: PathBuf) {
    s.update(|i| {
        i.touched_files.retain(|f| f != &file);
        i.touched_files.insert(0, file);
        i.touched_files.truncate(TOUCHED_MAX);
    });
}

fn text_of(payload: &serde_json::Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| payload.get(*k).and_then(|v| v.as_str())).map(str::to_owned)
}

fn format_duration(ms: u64) -> String {
    let s = ms / 1000;
    match s {
        0..=59 => format!("{s}s"),
        60..=3599 => format!("{}m {:02}s", s / 60, s % 60),
        _ => format!("{}h {:02}m", s / 3600, (s % 3600) / 60),
    }
}

/// Applies an agent hook event. claude and agy share event names for the events
/// used here; agy's payload keys are camelCase.
pub fn on_hook(s: &Session, _agent: AgentKind, event: &str, payload: &serde_json::Value) {
    s.set_hooked();
    let text = |key: &str| payload.get(key).and_then(|v| v.as_str()).map(str::to_owned);
    match event {
        // Also fires mid-session: claude's /clear starts a new conversation (new id,
        // source "clear"), and /compact keeps it (source "compact").
        "SessionStart" => {
            let conversation = text("session_id").or_else(|| text("conversationId"));
            let source = text("source");
            let mut replaced = false;
            s.update(|i| {
                if let Some(c) = conversation {
                    replaced = i.agent_session_id.as_deref().is_some_and(|old| old != c);
                    i.agent_session_id = Some(c);
                }
                if replaced {
                    // What we showed was about the previous conversation.
                    i.last_prompt = None;
                    i.activity = None;
                    i.detail = None;
                    i.turn_started_ms = None;
                    i.last_turn_ms = None;
                    i.attention = false;
                    if i.status != SessionStatus::Exited {
                        i.status = SessionStatus::Idle;
                    }
                }
                if i.status == SessionStatus::Starting {
                    i.status = SessionStatus::Idle;
                }
            });
            if replaced {
                let why = if source.as_deref() == Some("clear") { "Cleared (/clear): new conversation" } else { "New conversation" };
                s.record(HistoryKind::Start, why.into());
            } else if source.as_deref() == Some("compact") {
                s.record(HistoryKind::Start, "Context compacted".into());
            }
        }
        "UserPromptSubmit" => {
            let prompt = text_of(payload, &["prompt", "userPrompt"]).map(|p| one_line(&p, 200));
            if let Some(p) = &prompt {
                s.record(HistoryKind::Prompt, p.clone());
            }
            set_working(s, true);
            s.update(|i| {
                if prompt.is_some() {
                    i.last_prompt = prompt;
                }
            });
        }
        // agy: before every model call; call 0 starts a turn.
        "PreInvocation" => set_working(s, payload.get("invocationNum").and_then(|v| v.as_u64()) == Some(0)),
        "PreToolUse" | "PostToolUse" => {
            let summary = text("tool_summary");
            if let Some(t) = &summary {
                s.record(HistoryKind::Tool, t.clone()); // Pre and Post of one call: logged once
            }
            set_working(s, false);
            if let Some(file) = text("edited_file").filter(|_| event == "PostToolUse") {
                touch(s, PathBuf::from(file));
            }
            if event == "PreToolUse" || summary.is_some() {
                s.update(|i| {
                    if i.status == SessionStatus::Working {
                        i.activity = summary;
                    }
                });
            }
        }
        // claude: mid-turn notifications are permission prompts; at the prompt it's the
        // "still waiting for input" reminder, which needs no status change.
        "Notification" => {
            let message = text("message");
            let mut waiting = false;
            s.update(|i| {
                if i.status == SessionStatus::Working {
                    i.status = SessionStatus::Waiting;
                }
                if i.status == SessionStatus::Waiting {
                    i.attention = true;
                    i.detail = message.clone();
                    waiting = true;
                }
            });
            if waiting {
                s.record(HistoryKind::Waiting, message.unwrap_or_else(|| "Waiting for you".into()));
            }
        }
        "Stop" => {
            let mut took = None;
            s.update(|i| {
                if i.status != SessionStatus::Exited {
                    i.status = SessionStatus::Idle;
                    i.attention = true;
                    i.detail = None;
                    i.activity = None;
                    if let Some(start) = i.turn_started_ms.take() {
                        let ms = now_ms().saturating_sub(start);
                        i.last_turn_ms = Some(ms);
                        took = Some(ms);
                    }
                }
            });
            s.record(
                HistoryKind::Done,
                match took {
                    Some(ms) => format!("Turn finished in {}", format_duration(ms)),
                    None => "Turn finished".into(),
                },
            );
        }
        _ => {}
    }
}
