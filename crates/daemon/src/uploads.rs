//! Pictures sent from a device (a phone's photos or screenshots), kept where the
//! agents can read them: `<state>/uploads/`. Old ones are cleared after a week.

use anyhow::{bail, Context, Result};
use base64ct::{Base64, Encoding};
use std::{
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// The largest picture accepted.
/// (Its base64 must fit in one protocol frame, 16 MB.)
pub const MAX_BYTES: usize = 10 * 1024 * 1024;
/// Pictures older than this are removed.
const KEEP: Duration = Duration::from_secs(7 * 24 * 3600);

pub fn dir(state_dir: &Path) -> PathBuf {
    state_dir.join("uploads")
}

/// The file extension of a picture, from its first bytes.
fn picture_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

/// A file name's stem kept readable and safe: letters, digits, `-` and `_`, short.
fn clean_stem(name: &str) -> String {
    let stem = Path::new(name).file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let clean: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .take(40)
        .collect();
    let clean = clean.trim_matches('-');
    if clean.is_empty() { "picture".into() } else { clean.into() }
}

/// Saves a picture (`data` in base64) and returns its path.
pub fn save(state_dir: &Path, name: &str, data: &str) -> Result<PathBuf> {
    if data.len() > MAX_BYTES / 3 * 4 + 4 {
        bail!("the picture is too big (10 MB at most)");
    }
    let bytes = Base64::decode_vec(data.trim()).map_err(|_| anyhow::anyhow!("the picture is not valid base64"))?;
    let Some(ext) = picture_kind(&bytes) else { bail!("only PNG, JPEG, GIF and WebP pictures can be sent") };

    let dir = dir(state_dir);
    std::fs::create_dir_all(&dir).with_context(|| format!("creating {}", dir.display()))?;
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    clear_old(&dir);

    let stamp = crate::now_ms();
    let mut n = 0u32;
    loop {
        let file = dir.join(format!("{stamp}-{}{}.{ext}", clean_stem(name), if n > 0 { format!("-{n}") } else { String::new() }));
        use std::os::unix::fs::OpenOptionsExt;
        match std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&file) {
            Ok(mut f) => {
                use std::io::Write;
                f.write_all(&bytes).with_context(|| format!("writing {}", file.display()))?;
                return Ok(file);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && n < 100 => n += 1,
            Err(e) => return Err(e).with_context(|| format!("creating {}", file.display())),
        }
    }
}

fn clear_old(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| now.duration_since(t).is_ok_and(|age| age > KEEP));
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_pictures_and_refuses_anything_else() {
        let dir = tempfile::tempdir().unwrap();
        let png = b"\x89PNG\r\n\x1a\nrest of it";
        let path = save(dir.path(), "Screenshot 2026/12.PNG", &Base64::encode_string(png)).unwrap();
        assert_eq!(path.parent().unwrap(), dir.path().join("uploads"));
        let name = path.file_name().unwrap().to_str().unwrap();
        // Only the last part of a path counts, and spaces become dashes.
        assert!(name.ends_with("-12.png"), "{name}");
        let spaced = save(dir.path(), "My shot (1).png", &Base64::encode_string(png)).unwrap();
        assert!(spaced.to_str().unwrap().ends_with("-My-shot--1.png"), "{spaced:?}");
        assert_eq!(std::fs::read(&path).unwrap(), png);

        // Same name, same millisecond or not: never overwritten.
        let again = save(dir.path(), "Screenshot 2026/12.PNG", &Base64::encode_string(png)).unwrap();
        assert_ne!(again, path);

        let jpg = save(dir.path(), "", &Base64::encode_string(b"\xff\xd8\xff\xe0jpeg")).unwrap();
        assert!(jpg.to_str().unwrap().ends_with("-picture.jpg"));

        let err = save(dir.path(), "x.sh", &Base64::encode_string(b"#!/bin/sh\nrm -rf /")).unwrap_err();
        assert!(err.to_string().contains("only PNG"), "{err}");
        assert!(save(dir.path(), "x", "not base64!").is_err());
    }
}
