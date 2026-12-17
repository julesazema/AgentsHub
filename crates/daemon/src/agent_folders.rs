//! The folders claude keeps for a conversation, besides the session's own folder:
//! - its scratchpad (`<tmp>/claude-<uid>/s/<n>/scratchpad`), where it puts files
//!   it makes for itself. Its name says nothing of the conversation: the
//!   transcript's environment records name it (`"scratchpadDirectory":"…"`; the
//!   last one, as a resumed conversation may get a new one);
//! - the conversation's temporary folder (`<tmp>/claude-<uid>/<project>/<id>/`):
//!   the output of background tasks, pasted images;
//! - the project's memory (`~/.claude/projects/<project>/memory/`).
//!
//! `<project>` is the folder of the transcript under `~/.claude/projects`.

use crate::{transcript, Config};
use memchr::memmem;
use pastre_protocol::SessionFolder;
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
};

/// How far each transcript was searched, and the scratchpad found so far.
#[derive(Default)]
pub struct Scratchpads(Mutex<HashMap<PathBuf, (u64, Option<PathBuf>)>>);

pub fn claude(cfg: &Config, conversation: &str, scratchpads: &Scratchpads) -> Vec<SessionFolder> {
    let Some(transcript) = transcript::find(cfg, conversation) else { return Vec::new() };
    let Some(project) = transcript.parent().and_then(Path::file_name).map(PathBuf::from) else { return Vec::new() };
    let scratchpad = scratchpads.find(&transcript);
    let temp_root = scratchpad
        .as_deref()
        .and_then(|s| s.ancestors().nth(3))
        .map(Path::to_path_buf)
        .unwrap_or_else(|| std::env::temp_dir().join(format!("claude-{}", unsafe { libc::getuid() })));
    let mut folders = Vec::new();
    let mut add = |label: &str, hint: &str, path: PathBuf| {
        if path.is_dir() {
            folders.push(SessionFolder { label: label.into(), hint: hint.into(), path });
        }
    };
    if let Some(scratchpad) = scratchpad {
        add("Scratchpad", "Files claude made for itself", scratchpad);
    }
    add("Session files", "Background task output, pasted pictures", temp_root.join(&project).join(conversation));
    add("Memory", "What claude remembers of this project", cfg.claude_dir.join("projects").join(&project).join("memory"));
    folders
}

const CHUNK: usize = 1 << 20;
/// A path cut by a chunk's end is read again with the next chunk.
const OVERLAP: u64 = 512;

impl Scratchpads {
    fn find(&self, transcript: &Path) -> Option<PathBuf> {
        let (from, mut found) = self.0.lock().unwrap().get(transcript).cloned().unwrap_or((0, None));
        let mut file = File::open(transcript).ok()?;
        let len = file.metadata().ok()?.len();
        // Replaced (shorter): from the start.
        let mut at = if from > len { 0 } else { from.saturating_sub(OVERLAP) };
        if from > len {
            found = None;
        }
        let mut buf = vec![0; CHUNK];
        while at < len {
            file.seek(SeekFrom::Start(at)).ok()?;
            let n = file.read(&mut buf).ok()?;
            if n == 0 {
                break;
            }
            if let Some(path) = last_scratchpad(&buf[..n]) {
                found = Some(path);
            }
            at = if at + (n as u64) < len { at + n as u64 - OVERLAP.min(n as u64 - 1) } else { len };
        }
        self.0.lock().unwrap().insert(transcript.to_path_buf(), (len, found.clone()));
        found.filter(|p| p.is_dir())
    }
}

const KEY: &[u8] = b"\"scratchpadDirectory\":\"";

/// The last scratchpad an environment record in `text` names.
fn last_scratchpad(text: &[u8]) -> Option<PathBuf> {
    let mut last = None;
    for at in memmem::find_iter(text, KEY) {
        let value = &text[at + KEY.len()..];
        let Some(end) = memchr::memchr(b'"', value) else { continue };
        let path = &value[..end];
        // A plain absolute path (no JSON escapes).
        if path.starts_with(b"/") && !path.contains(&b'\\') {
            last = Some(PathBuf::from(String::from_utf8_lossy(path).into_owned()));
        }
    }
    last
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_scratchpad_named_wins() {
        let text = br#"{"snapshot":{"scratchpadDirectory":"/tmp/claude-1000/s/111/scratchpad"}}
{"command":"ls /tmp/claude-1000/s/999/scratchpad"}
{"snapshot":{"scratchpadDirectory":"/tmp/claude-1000/s/222/scratchpad"}}"#;
        assert_eq!(last_scratchpad(text), Some(PathBuf::from("/tmp/claude-1000/s/222/scratchpad")));
        assert_eq!(last_scratchpad(b"/tmp/claude-1000/s/1/scratchpad"), None);
    }

    #[test]
    fn finds_the_folders_of_a_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = Config::in_dir(dir.path(), "/nonexistent/pastre".into());
        let tmp = dir.path().join("tmp/claude-1000");
        let scratchpad = tmp.join("s/42/scratchpad");
        std::fs::create_dir_all(&scratchpad).unwrap();
        std::fs::create_dir_all(tmp.join("-w-proj/abc/tasks")).unwrap();
        let project = cfg.claude_dir.join("projects/-w-proj");
        std::fs::create_dir_all(project.join("memory")).unwrap();
        // Long enough for the path to cross a chunk's end.
        let mut transcript = "x".repeat(CHUNK - 20);
        transcript.push_str(&format!("{{\"snapshot\":{{\"scratchpadDirectory\":\"{}\"}}}}\n", scratchpad.display()));
        std::fs::write(project.join("abc.jsonl"), &transcript).unwrap();

        let scratchpads = Scratchpads::default();
        let folders = claude(&cfg, "abc", &scratchpads);
        let found: Vec<_> = folders.iter().map(|f| (f.label.as_str(), f.path.clone())).collect();
        assert_eq!(
            found,
            [
                ("Scratchpad", scratchpad.clone()),
                ("Session files", tmp.join("-w-proj/abc")),
                ("Memory", project.join("memory")),
            ]
        );
        // Read again: only what was added since.
        assert_eq!(scratchpads.0.lock().unwrap()[&project.join("abc.jsonl")].0, transcript.len() as u64);
        assert_eq!(claude(&cfg, "abc", &scratchpads).len(), 3);
        assert!(claude(&cfg, "unknown", &scratchpads).is_empty());
    }
}
