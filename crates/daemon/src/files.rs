//! What the files panel shows: a folder's entries and the repository's uncommitted
//! changes. Read-only.

use crate::worktrees::git;
use agentshub_protocol::{DirEntry, FileChange};
use anyhow::{Context, Result};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
};

/// Entries sent for one folder; a huge folder is cut (and says so).
const MAX_ENTRIES: usize = 2000;
/// Changes sent for one repository (a big untracked folder can list thousands).
const MAX_CHANGES: usize = 3000;

/// `path`'s entries without `.git`, folders first, then by name (case-insensitive).
/// Returns whether the list was cut.
pub fn list_dir(path: &Path) -> Result<(Vec<DirEntry>, bool)> {
    let mut entries: Vec<DirEntry> = std::fs::read_dir(path)
        .with_context(|| format!("reading {}", path.display()))?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name == ".git" {
                return None;
            }
            // Follows links, so a link to a folder opens like one.
            let dir = std::fs::metadata(e.path()).map(|m| m.is_dir()).unwrap_or(false);
            Some(DirEntry { name, dir, ignored: false })
        })
        .collect();
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let truncated = entries.len() > MAX_ENTRIES;
    entries.truncate(MAX_ENTRIES);
    mark_ignored(path, &mut entries);
    Ok((entries, truncated))
}

/// Sets `ignored` from git's ignore rules (nothing happens outside a repository).
fn mark_ignored(dir: &Path, entries: &mut [DirEntry]) {
    if entries.is_empty() {
        return;
    }
    // Folders with a trailing slash, so `name/` patterns match them.
    let names: Vec<String> =
        entries.iter().map(|e| if e.dir { format!("{}/", e.name) } else { e.name.clone() }).collect();
    let Ok(mut child) = git(dir)
        .args(["check-ignore", "-z", "--stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return;
    };
    if let Some(mut stdin) = child.stdin.take() {
        let input = names.join("\0");
        // Written from a thread: git answers while reading, and a full pipe would block us.
        std::thread::spawn(move || {
            let _ = stdin.write_all(input.as_bytes());
        });
    }
    let Ok(out) = child.wait_with_output() else { return };
    // Exit 1: nothing ignored; 128: not a repository.
    if !out.status.success() {
        return;
    }
    let ignored: std::collections::HashSet<&[u8]> = out.stdout.split(|b| *b == 0).filter(|s| !s.is_empty()).collect();
    for (entry, name) in entries.iter_mut().zip(&names) {
        entry.ignored = ignored.contains(name.as_bytes());
    }
}

/// The repository containing `path` (its working tree) and its uncommitted changes,
/// untracked files included, as absolute paths. `None` outside a repository.
pub fn git_changes(path: &Path) -> Result<(Option<PathBuf>, Vec<FileChange>)> {
    let top = git(path).args(["rev-parse", "--show-toplevel"]).stderr(Stdio::null()).output().context("running git")?;
    if !top.status.success() {
        return Ok((None, Vec::new()));
    }
    let root = PathBuf::from(String::from_utf8_lossy(&top.stdout).trim_end());
    let out = git(&root)
        .args(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"])
        .stderr(Stdio::piped())
        .output()
        .context("running git status")?;
    anyhow::ensure!(out.status.success(), "git status: {}", String::from_utf8_lossy(&out.stderr).trim());
    let changes = out
        .stdout
        .split(|b| *b == 0)
        .filter(|rec| rec.len() > 3)
        .take(MAX_CHANGES)
        .map(|rec| FileChange {
            status: String::from_utf8_lossy(&rec[..2]).into_owned(),
            path: root.join(String::from_utf8_lossy(&rec[3..]).as_ref()),
        })
        .collect();
    Ok((Some(root), changes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn sh(dir: &Path, script: &str) {
        let out = Command::new("sh").arg("-c").arg(script).current_dir(dir).env("LC_ALL", "C").output().unwrap();
        assert!(out.status.success(), "{script}: {}", String::from_utf8_lossy(&out.stderr));
    }

    #[test]
    fn lists_folders_first_and_marks_ignored_entries() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        sh(
            root,
            "git init -q -b main && mkdir -p src node_modules/x Build && touch b.txt A.md src/m.rs debug.log \
             && printf 'node_modules/\\n*.log\\n' > .gitignore",
        );
        let (entries, truncated) = list_dir(root).unwrap();
        assert!(!truncated);
        let names: Vec<_> = entries.iter().map(|e| (e.name.as_str(), e.dir, e.ignored)).collect();
        assert_eq!(
            names,
            [
                ("Build", true, false),
                ("node_modules", true, true),
                ("src", true, false),
                (".gitignore", false, false),
                ("A.md", false, false),
                ("b.txt", false, false),
                ("debug.log", false, true),
            ],
            ".git is hidden"
        );
    }

    #[test]
    fn outside_a_repository_nothing_is_ignored_and_there_are_no_changes() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("x.log"), "").unwrap();
        let (entries, _) = list_dir(dir.path()).unwrap();
        assert!(!entries[0].ignored);
        assert_eq!(git_changes(dir.path()).unwrap(), (None, vec![]));
    }

    #[test]
    fn changes_are_absolute_and_include_untracked_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        sh(
            &root,
            "git init -q -b main && git config user.name T && git config user.email t@example.com \
             && git config commit.gpgsign false && mkdir sub && echo 1 > a.txt && echo 1 > gone.txt \
             && git add -A && git commit -qm init \
             && echo 2 > a.txt && rm gone.txt && mkdir -p sub/new && echo n > 'sub/new/with space.txt'",
        );
        // Asked from a subfolder: the whole repository's changes.
        let (top, mut changes) = git_changes(&root.join("sub")).unwrap();
        assert_eq!(top.as_deref(), Some(root.as_path()));
        changes.sort_by(|a, b| a.path.cmp(&b.path));
        let got: Vec<_> = changes.iter().map(|c| (c.status.as_str(), c.path.clone())).collect();
        assert_eq!(
            got,
            [
                (" M", root.join("a.txt")),
                (" D", root.join("gone.txt")),
                ("??", root.join("sub/new/with space.txt")),
            ]
        );
    }
}
