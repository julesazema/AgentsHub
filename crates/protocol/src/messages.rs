use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fmt, path::PathBuf, str::FromStr};
use uuid::Uuid;

/// Bump on any incompatible change to messages or framing.
pub const PROTOCOL_VERSION: u32 = 2;

pub type SessionId = Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentKind {
    Claude,
    Agy,
    /// Any other command (defaults to the user's shell).
    Custom,
}

impl AgentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Agy => "agy",
            Self::Custom => "custom",
        }
    }
}

impl fmt::Display for AgentKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for AgentKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "claude" => Ok(Self::Claude),
            "agy" => Ok(Self::Agy),
            "custom" | "shell" => Ok(Self::Custom),
            other => Err(format!("unknown agent '{other}' (expected claude, agy or shell)")),
        }
    }
}

/// Everything needed to start a session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LaunchSpec {
    pub agent: AgentKind,
    #[serde(default)]
    pub name: Option<String>,
    pub cwd: PathBuf,
    /// Custom agent only: full argv. Empty means the user's `$SHELL`.
    #[serde(default)]
    pub command: Vec<String>,
    /// Extra arguments appended to the agent's command line.
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Agent conversation to resume (claude `--resume`, agy `--conversation`).
    #[serde(default)]
    pub resume: Option<String>,
    /// Profile this spec was built from (informational).
    #[serde(default)]
    pub profile: Option<String>,
    #[serde(default = "default_cols")]
    pub cols: u16,
    #[serde(default = "default_rows")]
    pub rows: u16,
}

fn default_cols() -> u16 {
    120
}
fn default_rows() -> u16 {
    40
}

impl LaunchSpec {
    pub fn new(agent: AgentKind, cwd: impl Into<PathBuf>) -> Self {
        Self {
            agent,
            name: None,
            cwd: cwd.into(),
            command: Vec::new(),
            args: Vec::new(),
            env: BTreeMap::new(),
            resume: None,
            profile: None,
            cols: default_cols(),
            rows: default_rows(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    /// Process started, agent not ready yet.
    Starting,
    /// Agent is producing output / running a turn.
    Working,
    /// Agent is blocked on the user (permission prompt, question).
    Waiting,
    /// Agent is at its prompt.
    Idle,
    Exited,
}

impl SessionStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Working => "working",
            Self::Waiting => "waiting",
            Self::Idle => "idle",
            Self::Exited => "exited",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionInfo {
    pub id: SessionId,
    pub name: String,
    pub agent: AgentKind,
    pub cwd: PathBuf,
    pub argv: Vec<String>,
    pub pid: Option<u32>,
    pub status: SessionStatus,
    /// Something happened the user has not looked at yet (turn finished, prompt waiting).
    pub attention: bool,
    /// Human-readable detail for the status, e.g. the permission prompt text.
    pub detail: Option<String>,
    pub exit_code: Option<i32>,
    /// The agent's own conversation id, used to resume it later.
    pub agent_session_id: Option<String>,
    pub created_at_ms: u64,
    pub status_changed_at_ms: u64,
    pub cols: u16,
    pub rows: u16,
    /// How the session was launched, to restart or resume it identically.
    pub spec: LaunchSpec,
}

/// A saved way to start an agent. Stored by the daemon in `profiles.toml`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    pub name: String,
    pub agent: AgentKind,
    /// Passed as `--model` (claude and agy).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    /// Custom agent only: the command to run (empty: the user's shell).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub command: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
}

impl Profile {
    pub fn new(name: impl Into<String>, agent: AgentKind) -> Self {
        Self { name: name.into(), agent, model: None, args: Vec::new(), command: Vec::new(), env: BTreeMap::new() }
    }

    /// Built-in profiles, used until the user saves their own.
    pub fn defaults() -> Vec<Profile> {
        vec![
            Profile::new("Claude", AgentKind::Claude),
            Profile::new("agy", AgentKind::Agy),
            Profile::new("Shell", AgentKind::Custom),
        ]
    }

    /// The launch spec for this profile in `cwd`; `extra_args` are appended.
    pub fn launch_spec(&self, cwd: impl Into<PathBuf>, extra_args: &[String]) -> LaunchSpec {
        let mut spec = LaunchSpec::new(self.agent, cwd);
        spec.profile = Some(self.name.clone());
        spec.env = self.env.clone();
        if self.agent == AgentKind::Custom {
            spec.command = self.command.clone();
        } else if let Some(model) = self.model.as_deref().filter(|m| !m.trim().is_empty()) {
            spec.args.extend(["--model".to_string(), model.trim().to_string()]);
        }
        spec.args.extend(self.args.iter().cloned());
        spec.args.extend(extra_args.iter().cloned());
        spec
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecentDir {
    pub path: PathBuf,
    pub last_used_ms: u64,
    pub uses: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "method", content = "params", rename_all = "snake_case")]
pub enum Request {
    ListSessions,
    Create {
        spec: LaunchSpec,
    },
    /// Start streaming a session's output to this client. The daemon replies,
    /// then sends an `output_reset` event, the scrollback replay, and live output.
    Attach {
        session: SessionId,
        cols: u16,
        rows: u16,
        /// Nudge the program to repaint (resize bounce) after the replay.
        #[serde(default)]
        redraw: bool,
    },
    Detach {
        session: SessionId,
    },
    Resize {
        session: SessionId,
        cols: u16,
        rows: u16,
    },
    Kill {
        session: SessionId,
    },
    /// Forget an exited session.
    Remove {
        session: SessionId,
    },
    Rename {
        session: SessionId,
        name: String,
    },
    /// The user has seen the session: clear its attention flag.
    Ack {
        session: SessionId,
    },
    /// Agent hook relay (sent by `ahub hook`).
    Hook {
        session: SessionId,
        agent: AgentKind,
        event: String,
        #[serde(default)]
        payload: serde_json::Value,
    },
    ListProfiles,
    /// Replaces all profiles.
    SaveProfiles {
        profiles: Vec<Profile>,
    },
    /// Folders sessions were started in, most recent first.
    RecentDirs,
    /// Stop the daemon. Its sessions are hung up.
    Shutdown,
    /// Query (`enable: None`), install or remove the AgentsHub hook in agy's global
    /// hooks file, which gives agy sessions precise status.
    AgyHooks {
        #[serde(default)]
        enable: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMsg {
    Hello { protocol: u32, client: String },
    Request { id: u64, request: Request },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Reply {
    Ok,
    Sessions { sessions: Vec<SessionInfo> },
    Session { session: SessionInfo },
    Profiles { profiles: Vec<Profile> },
    Dirs { dirs: Vec<RecentDir> },
    Integration { installed: bool, path: PathBuf },
    Error { message: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Event {
    /// A session was created or changed (upsert).
    SessionUpdated { session: SessionInfo },
    SessionRemoved { id: SessionId },
    /// Full session list; replaces the client's view (sent after the client fell behind).
    Sessions { sessions: Vec<SessionInfo> },
    /// Clear the terminal for this session: a full replay follows.
    OutputReset { session: SessionId },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg {
    Welcome { protocol: u32, daemon_version: String },
    Response { id: u64, result: Reply },
    Event { event: Event },
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn request_wire_shape_is_stable() {
        let id = Uuid::nil();
        let msg = ClientMsg::Request { id: 7, request: Request::Kill { session: id } };
        assert_eq!(
            serde_json::to_value(&msg).unwrap(),
            json!({"type":"request","id":7,"request":{"method":"kill","params":{"session":id}}})
        );
        let list = ClientMsg::Request { id: 1, request: Request::ListSessions };
        assert_eq!(
            serde_json::to_value(&list).unwrap(),
            json!({"type":"request","id":1,"request":{"method":"list_sessions"}})
        );
    }

    #[test]
    fn launch_spec_defaults() {
        let spec: LaunchSpec = serde_json::from_value(json!({"agent":"agy","cwd":"/tmp"})).unwrap();
        assert_eq!(spec, LaunchSpec::new(AgentKind::Agy, "/tmp"));
    }

    #[test]
    fn profile_builds_launch_spec() {
        let mut p = Profile::new("Opus plan", AgentKind::Claude);
        p.model = Some("opus".into());
        p.args = vec!["--permission-mode".into(), "plan".into()];
        p.env.insert("FOO".into(), "1".into());
        let spec = p.launch_spec("/w", &["--verbose".into()]);
        assert_eq!(spec.args, ["--model", "opus", "--permission-mode", "plan", "--verbose"]);
        assert_eq!(spec.env["FOO"], "1");
        assert_eq!(spec.profile.as_deref(), Some("Opus plan"));

        let mut shell = Profile::new("htop", AgentKind::Custom);
        shell.command = vec!["htop".into()];
        shell.model = Some("ignored".into());
        let spec = shell.launch_spec("/w", &[]);
        assert_eq!(spec.command, ["htop"]);
        assert!(spec.args.is_empty());
    }

    #[test]
    fn agent_kind_parses_shell_alias() {
        assert_eq!("shell".parse::<AgentKind>().unwrap(), AgentKind::Custom);
        assert!("nope".parse::<AgentKind>().is_err());
    }
}
