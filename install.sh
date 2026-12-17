#!/bin/sh
# Installs (or updates) the latest Pastre release:
#
#   curl -fsSL https://raw.githubusercontent.com/julesazema/pastre/main/install.sh | sh
#
# Ubuntu, Debian and derivatives: the .deb, with apt.
# Arch and derivatives: the pastre-bin package (from the AUR with paru or yay
#   when it is there, else built from the release's PKGBUILD).
# Anything else: the AppImage, in ~/.local/bin, with a menu entry.
set -eu

REPO="julesazema/pastre"
RELEASES="https://github.com/$REPO/releases"

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

as_root() {
    if [ "$(id -u)" -eq 0 ]; then "$@"
    elif have sudo; then sudo "$@"
    else die "run this as root, or install sudo"
    fi
}

download() { # url file
    if have curl; then curl -fsSL -o "$2" "$1"
    elif have wget; then wget -qO "$2" "$1"
    else die "curl or wget is needed"
    fi
}

[ "$(uname -s)" = Linux ] || die "Pastre runs on Linux only"
[ "$(uname -m)" = x86_64 ] || die "only x86_64 builds exist for now (this machine is $(uname -m))"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
chmod 755 "$TMP" # apt reads the .deb as its own user

download "$RELEASES/latest/download/latest.json" "$TMP/latest.json" || die "cannot reach GitHub"
VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$TMP/latest.json" | head -n 1)
[ -n "$VERSION" ] || die "cannot read the latest version"
BASE="$RELEASES/download/v$VERSION"
say "Pastre $VERSION"

install_deb() {
    say "Installing the .deb (asks for your password)"
    download "$BASE/Pastre_${VERSION}_amd64.deb" "$TMP/pastre.deb"
    chmod 644 "$TMP/pastre.deb"
    as_root apt-get install -y "$TMP/pastre.deb"
}

in_aur() {
    download "https://aur.archlinux.org/rpc/v5/info?arg[]=pastre-bin" "$TMP/aur.json" 2>/dev/null &&
        grep -q '"resultcount":1' "$TMP/aur.json"
}

install_arch() {
    for helper in paru yay; do
        if have "$helper" && in_aur; then
            say "Installing pastre-bin from the AUR with $helper"
            "$helper" -S --needed --noconfirm pastre-bin
            return
        fi
    done
    [ "$(id -u)" -ne 0 ] || die "on Arch, run this as your user (makepkg refuses root)"
    say "Building the pastre-bin package (asks for your password)"
    as_root pacman -S --needed --noconfirm base-devel
    download "$BASE/PKGBUILD" "$TMP/PKGBUILD"
    (cd "$TMP" && PKGDEST="$TMP/out" makepkg -s --noconfirm)
    # --ask=4: yes to replacing agentshub-bin (AgentsHub, Pastre's name before 0.2).
    pkg=$(ls "$TMP"/out/pastre-bin-*.pkg.tar.* | grep -v '\.sig$' | head -n 1)
    as_root pacman -U --noconfirm --ask=4 "$pkg"
}

install_appimage() {
    bin="$HOME/.local/bin"
    apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
    icons="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/128x128/apps"
    mkdir -p "$bin" "$apps" "$icons"
    say "Installing the AppImage in $bin"
    download "$BASE/Pastre_${VERSION}_amd64.AppImage" "$TMP/Pastre.AppImage"
    chmod 755 "$TMP/Pastre.AppImage"
    mv -f "$TMP/Pastre.AppImage" "$bin/Pastre.AppImage"
    # AgentsHub, Pastre's name before 0.2.
    rm -f "$bin/AgentsHub.AppImage" "$apps/agentshub.desktop" "$icons/agentshub.png"
    download "https://raw.githubusercontent.com/$REPO/v$VERSION/apps/desktop/src-tauri/icons/128x128.png" \
        "$icons/pastre.png" || true

    # Without FUSE 2 an AppImage cannot mount itself: it unpacks to /tmp at each start instead.
    exec_line="$bin/Pastre.AppImage"
    if ! ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then
        exec_line="env APPIMAGE_EXTRACT_AND_RUN=1 $exec_line"
    fi
    cat >"$apps/pastre.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Pastre
Comment=Tabs for your local AI agent sessions
Exec=$exec_line
Icon=pastre
Categories=Development;
Terminal=false
StartupWMClass=pastre-desktop
EOF
    have update-desktop-database && update-desktop-database "$apps" >/dev/null 2>&1 || true
}

if have pacman; then
    install_arch
    updates="To update, run this command again (or your AUR helper, once installed from the AUR)."
elif have apt-get && have dpkg; then
    install_deb
    updates="It updates itself from now on."
else
    install_appimage
    updates="It updates itself from now on."
fi

say "Done. Open Pastre from your applications menu. $updates"
have git || say "Note: install git for worktrees and the files panel."
