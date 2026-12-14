#!/bin/sh
# Regenerates the app icons from logo.py. Needs python3, google-chrome, ImageMagick and npm deps.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
icons="$here/../../apps/desktop/src-tauri/icons"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 "$here/logo.py"
render() { # svg png scale
    google-chrome --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
        --force-device-scale-factor="$3" --window-size=512,512 --screenshot="$2" "file://$1" >/dev/null 2>&1
}
render "$here/icon.svg" "$tmp/icon-1024.png" 2
(cd "$here/../../apps/desktop" && npx tauri icon "$tmp/icon-1024.png" -o "$tmp/set" >/dev/null 2>&1)
for f in 32x32.png 64x64.png 128x128.png 128x128@2x.png icon.png icon.icns icon.ico; do cp "$tmp/set/$f" "$icons/$f"; done
cp "$here/icon.svg" "$here/../../apps/desktop/src-tauri/icon.svg"
for n in tray tray-alert; do
    render "$here/$n.svg" "$tmp/$n.png" 1
    convert "$tmp/$n.png" -resize 64x64 "PNG32:$icons/$n.png"
done
echo "icons updated in $icons"
