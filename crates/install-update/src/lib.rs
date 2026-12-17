//! The root half of Pastre's updates without a password.
//!
//! `pastred` downloads a release's .deb and its signature, then runs
//! `pkexec /usr/lib/pastre/pastre-install-update <deb> <signature>`. A polkit rule
//! (packaging/polkit) lets the user at the computer run it without a password, so
//! the helper trusts nothing it is given:
//! - the .deb must carry a valid signature from the release key built into it;
//! - it must be the `pastre` package, newer than the one installed;
//! - on Debian and Ubuntu, dpkg installs it; on Arch, the helper builds the
//!   `pastre-bin` package itself from the verified files (never from anything the
//!   user built) and pacman installs it.
//!
//! This file holds the checks and the package building; main.rs runs the tools.

use anyhow::{bail, ensure, Context, Result};
use base64ct::{Base64, Encoding};
use std::io::Read;

#[cfg(all(feature = "test-key", not(debug_assertions)))]
compile_error!("the test-key feature is for debug builds only");

/// The public key releases are signed with (the one in tauri.conf.json).
#[cfg(not(feature = "test-key"))]
pub const RELEASE_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDY4QTk1MTM1OEQyNENEMjgKUldRb3pTU05OVkdwYUxOamZPZWZuTUVYbzlRcUhVT0kvejNYZ0tSZ3Y4aEp0dDlBdGFxdGtUYkUK";
#[cfg(feature = "test-key")]
pub const RELEASE_KEY: &str = include_str!("../tests/fixtures/test-key.pub");
/// The package this helper installs, and nothing else.
pub const PACKAGE: &str = "pastre";
/// A release's .deb is about 17 MB.
pub const MAX_SIZE: u64 = 256 << 20;

fn base64_text(text: &str) -> Result<String> {
    let bytes = Base64::decode_vec(text.trim()).context("not base64")?;
    String::from_utf8(bytes).context("not text")
}

/// Checks a signature as the release workflow makes them: the base64 of a minisign
/// signature file, against the base64 of a minisign public key file.
pub fn verify(data: &[u8], signature: &str, key: &str) -> Result<()> {
    let key = minisign_verify::PublicKey::decode(&base64_text(key)?).context("bad public key")?;
    let signature = minisign_verify::Signature::decode(&base64_text(signature)?).context("bad signature")?;
    key.verify(data, &signature, true).context("the signature does not match: not a Pastre release")
}

/// What the helper needs from a .deb.
pub struct Deb {
    pub package: String,
    pub version: String,
    /// The `data.tar.gz` member: the files.
    pub data: Vec<u8>,
}

/// Reads a .deb (an ar archive): its control fields and its files.
pub fn read_deb(bytes: &[u8]) -> Result<Deb> {
    ensure!(bytes.starts_with(b"!<arch>\n"), "not a .deb");
    let mut rest = &bytes[8..];
    let (mut control, mut data) = (None, None);
    while rest.len() >= 60 {
        let (header, body) = rest.split_at(60);
        ensure!(&header[58..60] == b"`\n", "damaged .deb");
        let name = std::str::from_utf8(&header[..16]).context("damaged .deb")?.trim_end().trim_end_matches('/');
        let size: usize = std::str::from_utf8(&header[48..58]).context("damaged .deb")?.trim().parse().context("damaged .deb")?;
        ensure!(size <= body.len(), "truncated .deb");
        match name {
            "control.tar.gz" => control = Some(&body[..size]),
            "data.tar.gz" => data = Some(&body[..size]),
            _ => {}
        }
        rest = &body[(size + size % 2).min(body.len())..];
    }
    let (Some(control), Some(data)) = (control, data) else { bail!("a .deb with control.tar.gz and data.tar.gz is expected") };
    let mut fields = String::new();
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(control));
    for entry in archive.entries().context("damaged .deb")? {
        let entry = entry.context("damaged .deb")?;
        if entry.path().ok().is_some_and(|p| p.as_os_str() == "./control" || p.as_os_str() == "control") {
            entry.take(64 << 10).read_to_string(&mut fields).context("damaged .deb")?;
        }
    }
    let field = |name: &str| {
        fields.lines().find_map(|l| l.strip_prefix(name).and_then(|v| v.strip_prefix(':'))).map(|v| v.trim().to_string())
    };
    let package = field("Package").context("the .deb has no package name")?;
    let version = field("Version").context("the .deb has no version")?;
    ensure!(
        !version.is_empty() && version.chars().all(|c| c.is_ascii_alphanumeric() || ".+~".contains(c)),
        "unexpected version {version:?}"
    );
    Ok(Deb { package, version, data: data.to_vec() })
}

/// The values of the PKGBUILD's `key=value` and `key=('a' 'b')` lines.
fn pkgbuild_values(pkgbuild: &str, key: &str) -> Vec<String> {
    let Some(line) = pkgbuild.lines().find(|l| l.starts_with(&format!("{key}="))) else { return Vec::new() };
    let value = &line[key.len() + 1..];
    let value = value.strip_prefix('(').and_then(|v| v.strip_suffix(')')).unwrap_or(value);
    let mut out = Vec::new();
    let mut chars = value.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\'' | '"' => out.push(chars.by_ref().take_while(|&x| x != c).collect()),
            c if c.is_whitespace() => {}
            c => out.push(std::iter::once(c).chain(chars.by_ref().take_while(|x| !x.is_whitespace())).collect()),
        }
    }
    out
}

/// The .PKGINFO pacman reads, from the PKGBUILD the release's package is built with.
pub fn pkginfo(pkgbuild: &str, version: &str, size: u64, builddate: u64) -> String {
    let one = |key: &str| pkgbuild_values(pkgbuild, key).into_iter().next().unwrap_or_default();
    let name = one("pkgname");
    let mut text = format!(
        "# Generated by pastre-install-update\npkgname = {name}\npkgbase = {name}\nxdata = pkgtype=pkg\n\
         pkgver = {version}-{}\npkgdesc = {}\nurl = {}\nbuilddate = {builddate}\npackager = Pastre updater\n\
         size = {size}\narch = {}\n",
        one("pkgrel"),
        one("pkgdesc"),
        one("url"),
        one("arch"),
    );
    for (key, field) in [
        ("license", "license"),
        ("replaces", "replaces"),
        ("conflicts", "conflict"),
        ("provides", "provides"),
        ("depends", "depend"),
        ("optdepends", "optdepend"),
    ] {
        for value in pkgbuild_values(pkgbuild, key) {
            text.push_str(&format!("{field} = {value}\n"));
        }
    }
    text
}

/// The `pastre-bin` package (a gzipped tar with .PKGINFO first) of a verified .deb's files.
pub fn arch_package(deb: &Deb, pkgbuild: &str, builddate: u64) -> Result<Vec<u8>> {
    // Two passes over the files: the size goes in .PKGINFO, which comes first.
    let mut size = 0;
    let mut files = tar::Archive::new(flate2::read::GzDecoder::new(deb.data.as_slice()));
    for entry in files.entries().context("damaged .deb")? {
        size += entry.context("damaged .deb")?.header().size().unwrap_or(0);
    }
    let info = pkginfo(pkgbuild, &deb.version, size, builddate);

    let out = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let mut builder = tar::Builder::new(out);
    let mut header = tar::Header::new_gnu();
    header.set_size(info.len() as u64);
    header.set_mode(0o644);
    header.set_uid(0);
    header.set_gid(0);
    header.set_mtime(builddate);
    header.set_entry_type(tar::EntryType::Regular);
    header.set_cksum();
    builder.append_data(&mut header, ".PKGINFO", info.as_bytes())?;

    let mut files = tar::Archive::new(flate2::read::GzDecoder::new(deb.data.as_slice()));
    for entry in files.entries().context("damaged .deb")? {
        let entry = entry.context("damaged .deb")?;
        let path = entry.path().context("damaged .deb")?.into_owned();
        // Inside the package only: "./usr/bin/x" becomes "usr/bin/x".
        let path: std::path::PathBuf = path.components().filter(|c| !matches!(c, std::path::Component::CurDir)).collect();
        ensure!(
            path.components().all(|c| matches!(c, std::path::Component::Normal(_))),
            "unexpected path in the .deb: {}",
            path.display()
        );
        if path.as_os_str().is_empty() {
            continue;
        }
        let mut header = entry.header().clone();
        header.set_uid(0);
        header.set_gid(0);
        header.set_mtime(builddate);
        let kind = header.entry_type();
        if kind.is_symlink() {
            let target = entry.link_name().context("damaged .deb")?.context("damaged .deb")?.into_owned();
            builder.append_link(&mut header, &path, target)?;
        } else if kind.is_dir() || kind.is_file() {
            builder.append_data(&mut header, &path, entry)?;
        } else {
            bail!("unexpected entry in the .deb: {}", path.display());
        }
    }
    Ok(builder.into_inner()?.finish()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEB: &[u8] = include_bytes!("../tests/fixtures/pastre_0.9.1_amd64.deb");
    const SIG: &str = include_str!("../tests/fixtures/pastre_0.9.1_amd64.deb.sig");
    const KEY: &str = include_str!("../tests/fixtures/test-key.pub");
    const PKGBUILD: &str = include_str!("../../../packaging/arch/PKGBUILD");

    #[test]
    fn only_a_signed_file_passes() {
        verify(DEB, SIG, KEY).unwrap();
        let mut tampered = DEB.to_vec();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(verify(&tampered, SIG, KEY).is_err());
        // Signed, but not with the release key.
        #[cfg(not(feature = "test-key"))]
        assert!(verify(DEB, SIG, RELEASE_KEY).is_err());
    }

    #[test]
    fn reads_the_debs_name_and_version() {
        let deb = read_deb(DEB).unwrap();
        assert_eq!((deb.package.as_str(), deb.version.as_str()), ("pastre", "0.9.1"));
        assert!(read_deb(b"!<arch>\n").is_err());
        assert!(read_deb(b"hello").is_err());
    }

    #[test]
    fn the_pkginfo_follows_the_pkgbuild() {
        let info = pkginfo(PKGBUILD, "0.9.1", 1234, 99);
        assert!(info.contains("pkgname = pastre-bin\n"), "{info}");
        assert!(info.contains("pkgver = 0.9.1-1\n"), "{info}");
        assert!(info.contains("size = 1234\narch = x86_64\n"), "{info}");
        assert!(info.contains("replaces = agentshub-bin\n"), "{info}");
        assert!(info.contains("conflict = agentshub-bin\n") && info.contains("provides = pastre\n"), "{info}");
        assert!(info.contains("depend = webkit2gtk-4.1\n"), "{info}");
        assert!(info.contains("optdepend = claude-code: the Claude Code agent\n"), "{info}");
    }

    #[test]
    fn the_arch_package_holds_pkginfo_then_the_files() {
        let deb = read_deb(DEB).unwrap();
        let package = arch_package(&deb, PKGBUILD, 99).unwrap();
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(package.as_slice()));
        let entries: Vec<(String, u32, u64)> = archive
            .entries()
            .unwrap()
            .map(|e| {
                let e = e.unwrap();
                let h = e.header();
                (e.path().unwrap().display().to_string(), h.mode().unwrap(), h.uid().unwrap())
            })
            .collect();
        assert_eq!(entries[0].0, ".PKGINFO");
        let names: Vec<&str> = entries.iter().map(|e| e.0.trim_end_matches('/')).collect();
        assert!(names.contains(&"usr/bin/pastre") && names.contains(&"usr/bin/ahub"), "{names:?}");
        assert!(names.iter().all(|n| !n.starts_with('/') && !n.starts_with("./")), "{names:?}");
        let bin = entries.iter().find(|e| e.0 == "usr/bin/pastre").unwrap();
        assert_eq!((bin.1 & 0o777, bin.2), (0o755, 0));
    }
}
