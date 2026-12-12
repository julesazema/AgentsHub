//! Short, human-readable descriptions of what an agent is doing.

use serde_json::Value;

const MAX: usize = 120;

/// One line, at most `max` characters (an ellipsis marks the cut).
pub fn one_line(text: &str, max: usize) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let more = text.trim().lines().filter(|l| !l.trim().is_empty()).count() > 1;
    let mut out: String = line.chars().take(max).collect();
    if line.chars().count() > max || more {
        out.push('…');
    }
    out
}

/// `Bash: npm test`, `Edit: src/app.ts`… from a hook's tool name and input
/// (claude's `tool_name`/`tool_input`; other agents use similar keys).
pub fn summarize_tool(name: &str, input: &Value, cwd: Option<&str>) -> String {
    let get = |key: &str| input.get(key).and_then(Value::as_str);
    let path = |p: &str| -> String {
        match cwd.and_then(|c| p.strip_prefix(c)).and_then(|r| r.strip_prefix('/')) {
            Some(rel) if !rel.is_empty() => rel.to_string(),
            _ => p.to_string(),
        }
    };
    let detail = match name {
        "Bash" | "run_command" | "shell" => get("command").map(str::to_owned),
        "Read" | "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => {
            get("file_path").or_else(|| get("notebook_path")).map(path)
        }
        "Grep" | "Glob" => get("pattern").map(str::to_owned),
        "WebFetch" => get("url").map(str::to_owned),
        "WebSearch" => get("query").map(str::to_owned),
        "Task" | "Agent" => get("description").map(str::to_owned),
        _ => ["command", "file_path", "path", "pattern", "url", "query", "description", "CommandLine", "AbsolutePath"]
            .iter()
            .find_map(|k| get(k))
            .map(|v| if v.starts_with('/') { path(v) } else { v.to_owned() }),
    };
    match detail.filter(|d| !d.trim().is_empty()) {
        Some(d) => one_line(&format!("{name}: {d}"), MAX),
        None => name.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn summaries() {
        assert_eq!(summarize_tool("Bash", &json!({"command": "npm test\nnpm run lint"}), None), "Bash: npm test…");
        assert_eq!(summarize_tool("Edit", &json!({"file_path": "/p/src/a.ts"}), Some("/p")), "Edit: src/a.ts");
        assert_eq!(summarize_tool("Grep", &json!({"pattern": "TODO"}), None), "Grep: TODO");
        assert_eq!(summarize_tool("mcp__x__y", &json!({}), None), "mcp__x__y");
        assert_eq!(summarize_tool("view_file", &json!({"AbsolutePath": "/p/b.rs"}), Some("/p")), "view_file: b.rs");
        let long = "x".repeat(300);
        assert_eq!(summarize_tool("Bash", &json!({ "command": long }), None).chars().count(), MAX + 1);
    }

    #[test]
    fn one_line_skips_blank_lines() {
        assert_eq!(one_line("\n\n  hello  \n", 10), "hello");
        assert_eq!(one_line("abcdef", 3), "abc…");
    }
}
