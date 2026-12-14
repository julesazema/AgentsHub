//! How each agent is launched: command line, environment, status integration.

use crate::Config;
use agentshub_protocol::{AgentKind, LaunchSpec, SessionId};
use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::path::Path;

pub struct Prepared {
    pub argv: Vec<String>,
    pub env: Vec<(String, String)>,
    pub env_remove: Vec<String>,
    /// Status comes from hooks rather than output heuristics.
    pub hooked: bool,
}

/// Claude Code hook events relayed to the daemon.
pub const CLAUDE_HOOK_EVENTS: &[&str] =
    &["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop"];

/// Variables that would make a nested agent think it runs inside another agent's tool call.
const ENV_REMOVE: &[&str] = &["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];

pub fn prepare(id: SessionId, spec: &LaunchSpec, cfg: &Config, dir: &Path) -> Result<Prepared> {
    let mut env: Vec<(String, String)> = vec![
        ("TERM".into(), "xterm-256color".into()),
        ("COLORTERM".into(), "truecolor".into()),
        ("AGENTSHUB_SESSION_ID".into(), id.to_string()),
        ("AGENTSHUB_SOCKET".into(), cfg.socket.to_string_lossy().into_owned()),
    ];
    env.extend(spec.env.iter().map(|(k, v)| (k.clone(), v.clone())));

    let (argv, hooked) = match spec.agent {
        AgentKind::Claude => {
            let settings_path = dir.join("claude-settings.json");
            let settings = serde_json::to_vec_pretty(&claude_settings(&cfg.ahub_bin))?;
            std::fs::write(&settings_path, settings)
                .with_context(|| format!("writing {}", settings_path.display()))?;
            let mut argv = vec!["claude".to_string()];
            match &spec.resume {
                Some(conversation) => argv.extend(["--resume".into(), conversation.clone()]),
                // Same id for AgentsHub and claude: resuming later needs no lookup.
                None => argv.extend(["--session-id".into(), id.to_string()]),
            }
            argv.extend(["--settings".into(), settings_path.to_string_lossy().into_owned()]);
            argv.extend(spec.args.iter().cloned());
            (argv, true)
        }
        AgentKind::Agy => {
            let mut argv = vec!["agy".to_string()];
            if let Some(conversation) = &spec.resume {
                argv.extend(["--conversation".into(), conversation.clone()]);
            }
            argv.extend(spec.args.iter().cloned());
            (argv, false)
        }
        AgentKind::Custom => {
            let mut argv = if spec.command.is_empty() {
                let shell = crate::shell::resolve(cfg)?;
                // Programs started from it (editors, `:sh`) find the same shell.
                if !spec.env.contains_key("SHELL") {
                    env.push(("SHELL".into(), shell.clone()));
                }
                vec![shell]
            } else {
                spec.command.clone()
            };
            argv.extend(spec.args.iter().cloned());
            (argv, false)
        }
    };

    Ok(Prepared { argv, env, env_remove: ENV_REMOVE.iter().map(|s| s.to_string()).collect(), hooked })
}

/// Settings passed with `claude --settings`: adds our hooks for this session only,
/// leaving the user's own settings files untouched.
pub fn claude_settings(ahub_bin: &Path) -> Value {
    let bin = shell_quote(&ahub_bin.to_string_lossy());
    let hooks: serde_json::Map<String, Value> = CLAUDE_HOOK_EVENTS
        .iter()
        .map(|event| {
            let mut entry = json!({
                "hooks": [{ "type": "command", "command": format!("{bin} hook claude {event}"), "timeout": 5 }]
            });
            if event.ends_with("ToolUse") {
                entry["matcher"] = json!("*");
            }
            (event.to_string(), json!([entry]))
        })
        .collect();
    json!({ "hooks": hooks })
}

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_settings_quote_the_binary() {
        let v = claude_settings(Path::new("/opt/it's here/ahub"));
        let cmd = v["hooks"]["Stop"][0]["hooks"][0]["command"].as_str().unwrap();
        assert_eq!(cmd, r"'/opt/it'\''s here/ahub' hook claude Stop");
        assert_eq!(v["hooks"]["PreToolUse"][0]["matcher"], "*");
        assert!(v["hooks"]["Stop"][0].get("matcher").is_none());
    }
}
