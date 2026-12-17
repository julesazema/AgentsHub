//! Optional integration with agy's global hooks file.
//!
//! agy only reads hooks from `~/.gemini/config/hooks.json` (or a workspace file), so
//! precise status for agy means adding one named hook there, under the key
//! `pastre`. It runs for every agy session but returns at once (printing the
//! `{}` agy expects) unless the session was started by Pastre. Other entries
//! in the file and their order are kept; the original is backed up once.
//!
//! `PreToolUse` is deliberately not hooked: its output must carry a permission
//! decision, and Pastre must never change those.

use crate::{fsutil::write_atomic, Config};
use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};
use std::path::Path;

pub const HOOK_KEY: &str = "pastre";
/// The key under AgentsHub, Pastre's name before 0.2.
const LEGACY_HOOK_KEY: &str = "agentshub";
pub const AGY_HOOK_EVENTS: &[&str] = &["SessionStart", "PreInvocation", "PostToolUse", "Stop"];

fn read(path: &Path) -> Result<Map<String, Value>> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.iter().all(u8::is_ascii_whitespace) => Ok(Map::new()),
        Ok(bytes) => {
            let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes); // UTF-8 BOM
            match serde_json::from_slice(bytes).with_context(|| format!("{} is not valid JSON", path.display()))? {
                Value::Object(map) => Ok(map),
                _ => bail!("{} does not contain a JSON object", path.display()),
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(e).with_context(|| format!("reading {}", path.display())),
    }
}

pub fn agy_hook_spec(pastre_bin: &Path) -> Value {
    let bin = shell_quote(&pastre_bin.to_string_lossy());
    let handler = |event: &str| {
        json!({
            "type": "command",
            "command": format!("if [ -n \"$PASTRE_SESSION_ID\" ]; then {bin} hook agy {event}; else echo '{{}}'; fi"),
            "timeout": 5
        })
    };
    let mut spec = Map::new();
    for event in AGY_HOOK_EVENTS {
        // Tool events wrap their handlers in a matcher group; the others are flat lists.
        let entry = if event.ends_with("ToolUse") {
            json!([{ "matcher": "*", "hooks": [handler(event)] }])
        } else {
            json!([handler(event)])
        };
        spec.insert(event.to_string(), entry);
    }
    Value::Object(spec)
}

pub fn agy_hooks_installed(cfg: &Config) -> Result<bool> {
    Ok(read(&cfg.agy_hooks)?.get(HOOK_KEY) == Some(&agy_hook_spec(&cfg.pastre_bin)))
}

pub fn set_agy_hooks(cfg: &Config, enable: bool) -> Result<()> {
    let path = &cfg.agy_hooks;
    let mut hooks = read(path)?;
    let had_file = path.exists();
    let legacy = hooks.remove(LEGACY_HOOK_KEY).is_some();
    if enable {
        hooks.insert(HOOK_KEY.to_string(), agy_hook_spec(&cfg.pastre_bin));
    } else if hooks.remove(HOOK_KEY).is_none() && !legacy {
        return Ok(());
    }
    let backup = path.with_extension("json.before-pastre");
    if had_file && !backup.exists() {
        std::fs::copy(path, &backup).with_context(|| format!("backing up {}", path.display()))?;
    }
    let mut text = serde_json::to_string_pretty(&Value::Object(hooks))?;
    text.push('\n');
    write_atomic(path, text.as_bytes())
}

/// AgentsHub's hook, if agy has it, becomes Pastre's.
pub fn rename_legacy_agy_hook(cfg: &Config) -> Result<()> {
    if read(&cfg.agy_hooks)?.contains_key(LEGACY_HOOK_KEY) {
        set_agy_hooks(cfg, true)?;
    }
    Ok(())
}

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(dir: &Path) -> Config {
        Config::in_dir(dir, "/opt/pastre".into())
    }

    #[test]
    fn install_keeps_other_hooks_and_removes_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = cfg(dir.path());
        std::fs::create_dir_all(cfg.agy_hooks.parent().unwrap()).unwrap();
        let original = "{\n  \"zz-mine\": {\"Stop\": [{\"command\": \"echo hi\"}]},\n  \"aa-other\": {\"enabled\": false}\n}\n";
        std::fs::write(&cfg.agy_hooks, original).unwrap();

        assert!(!agy_hooks_installed(&cfg).unwrap());
        set_agy_hooks(&cfg, true).unwrap();
        assert!(agy_hooks_installed(&cfg).unwrap());
        let text = std::fs::read_to_string(&cfg.agy_hooks).unwrap();
        let keys: Vec<_> = serde_json::from_str::<Map<String, Value>>(&text).unwrap().keys().cloned().collect();
        assert_eq!(keys, ["zz-mine", "aa-other", "pastre"], "existing order is kept");
        assert!(text.contains("'/opt/pastre' hook agy Stop"));
        assert_eq!(std::fs::read_to_string(cfg.agy_hooks.with_extension("json.before-pastre")).unwrap(), original);

        set_agy_hooks(&cfg, true).unwrap(); // idempotent
        set_agy_hooks(&cfg, false).unwrap();
        assert!(!agy_hooks_installed(&cfg).unwrap());
        let after: Map<String, Value> = serde_json::from_str(&std::fs::read_to_string(&cfg.agy_hooks).unwrap()).unwrap();
        assert_eq!(after.keys().collect::<Vec<_>>(), ["zz-mine", "aa-other"]);
    }

    #[test]
    fn agentshubs_hook_becomes_pastres() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = cfg(dir.path());
        std::fs::create_dir_all(cfg.agy_hooks.parent().unwrap()).unwrap();
        std::fs::write(&cfg.agy_hooks, r#"{"mine": {}, "agentshub": {"Stop": [{"command": "ahub hook agy Stop"}]}}"#).unwrap();
        rename_legacy_agy_hook(&cfg).unwrap();
        assert!(agy_hooks_installed(&cfg).unwrap());
        let after: Map<String, Value> = serde_json::from_str(&std::fs::read_to_string(&cfg.agy_hooks).unwrap()).unwrap();
        assert_eq!(after.keys().collect::<Vec<_>>(), ["mine", "pastre"]);

        // Without it, nothing is installed.
        let other = tempfile::tempdir().unwrap();
        let cfg = super::super::Config::in_dir(other.path(), "/opt/pastre".into());
        rename_legacy_agy_hook(&cfg).unwrap();
        assert!(!cfg.agy_hooks.exists());
    }

    #[test]
    fn missing_file_is_created_and_invalid_file_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = cfg(dir.path());
        set_agy_hooks(&cfg, true).unwrap();
        assert!(agy_hooks_installed(&cfg).unwrap());

        std::fs::write(&cfg.agy_hooks, "{ not json").unwrap();
        assert!(set_agy_hooks(&cfg, false).is_err());
        assert_eq!(std::fs::read_to_string(&cfg.agy_hooks).unwrap(), "{ not json");
    }

    #[test]
    fn hook_command_is_a_noop_outside_pastre() {
        let spec = agy_hook_spec(Path::new("/opt/pastre"));
        let cmd = spec["Stop"][0]["command"].as_str().unwrap().to_string();
        let out = std::process::Command::new("sh").arg("-c").arg(&cmd).env_remove("PASTRE_SESSION_ID").output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "{}");
        assert_eq!(spec["PostToolUse"][0]["matcher"], "*");
    }
}
