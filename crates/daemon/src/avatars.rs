//! GitHub users' pictures for the GitHub view: downloaded once from GitHub's
//! avatar host, kept in the state folder, handed out as `data:` URLs (which the
//! app's pages may show without loading anything from the web).

use base64ct::{Base64, Encoding};
use pastre_protocol::GhAvatar;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The only host pictures are fetched from: the daemon is reachable from the
/// phone, and must not fetch whatever address it is handed.
const HOST: &str = "https://avatars.githubusercontent.com/";
/// A picture is fetched again after this (people change theirs; the address
/// usually changes with it, but not always).
const FRESH: Duration = Duration::from_secs(30 * 24 * 3600);
/// Pictures unused this long are removed.
const UNUSED: Duration = Duration::from_secs(120 * 24 * 3600);
const MAX_BYTES: u64 = 512 * 1024;
/// At most this many downloads at once, and pictures per request.
const AT_ONCE: usize = 8;
const MAX_ASKED: usize = 120;

/// `data:` URLs by login for `wanted`, from `dir` or downloaded into it.
pub fn images(dir: &Path, wanted: Vec<GhAvatar>) -> BTreeMap<String, String> {
    let _ = std::fs::create_dir_all(dir);
    prune(dir);
    let wanted: Vec<GhAvatar> = wanted.into_iter().filter(|a| a.url.starts_with(HOST)).take(MAX_ASKED).collect();
    let mut out = BTreeMap::new();
    for batch in wanted.chunks(AT_ONCE) {
        std::thread::scope(|s| {
            let jobs: Vec<_> = batch.iter().map(|a| s.spawn(move || (a.login.clone(), image(dir, &a.url)))).collect();
            for job in jobs {
                if let Ok((login, Some(url))) = job.join() {
                    out.insert(login, url);
                }
            }
        });
    }
    out
}

fn file(dir: &Path, url: &str) -> PathBuf {
    let digest = Sha256::digest(url.as_bytes());
    dir.join(digest.iter().take(16).map(|b| format!("{b:02x}")).collect::<String>())
}

fn image(dir: &Path, url: &str) -> Option<String> {
    let path = file(dir, url);
    let age = std::fs::metadata(&path).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
    let bytes = match age {
        Some(age) if age < FRESH => std::fs::read(&path).ok()?,
        _ => match download(url) {
            Some(bytes) => {
                let tmp = path.with_extension("tmp");
                if std::fs::write(&tmp, &bytes).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
                bytes
            }
            // Offline: the one kept, however old.
            None => std::fs::read(&path).ok()?,
        },
    };
    let mime = sniff(&bytes)?;
    Some(format!("data:{mime};base64,{}", Base64::encode_string(&bytes)))
}

fn download(url: &str) -> Option<Vec<u8>> {
    let agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(10))).build().new_agent();
    let mut reply = agent.get(url).header("User-Agent", concat!("pastre/", env!("CARGO_PKG_VERSION"))).call().ok()?;
    let bytes = reply.body_mut().with_config().limit(MAX_BYTES).read_to_vec().ok()?;
    sniff(&bytes).map(|_| bytes)
}

/// The picture's type, by its first bytes: only these are handed out.
fn sniff(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// Removes pictures not used for a long while (reading one refreshes nothing,
/// so "used" means fetched again within `UNUSED`: at most a few hundred files).
fn prune(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let old = entry.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > UNUSED);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];

    #[test]
    fn hands_out_kept_pictures_and_fetches_nothing_off_host() {
        let dir = std::env::temp_dir().join(format!("pastre-avatars-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let url = "https://avatars.githubusercontent.com/u/1?s=64&v=4";
        std::fs::write(file(&dir, url), PNG).unwrap();
        // A picture that is not one is not handed out.
        let junk = "https://avatars.githubusercontent.com/u/2?s=64&v=4";
        std::fs::write(file(&dir, junk), b"<html>").unwrap();
        let images = images(
            &dir,
            vec![
                GhAvatar { login: "ana".into(), url: url.into() },
                GhAvatar { login: "bo".into(), url: "http://127.0.0.1:9/u/1".into() },
            ],
        );
        assert_eq!(images.len(), 1);
        assert!(images["ana"].starts_with("data:image/png;base64,iVBORw0KGgo"));
        assert_eq!(sniff(b"<html>"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
