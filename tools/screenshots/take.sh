#!/bin/bash
# take.sh: remake the README screenshots without touching your own desktop.
#
#   tools/screenshots/take.sh
#
# Starts two hidden GNOME Shell sessions (gnome-shell --headless), each with a brand-new
# throwaway home folder and its own D-Bus: one stock GNOME ("before"), one after ./install.sh
# ("after"). shoot.js opens Files and Terminal, takes the pictures, and the session exits.
# Your real home, settings and session are never used. Needs GNOME Shell and ImageMagick.
set -u
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
OUT=$REPO/screenshots
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

make_home() {   # a believable fresh home: the usual folders, a coloured prompt
    local h=$1 d
    mkdir -p "$h/.config/gtk-3.0"
    for d in Desktop Documents Downloads Music Pictures Public Templates Videos; do mkdir -p "$h/$d"; done
    for d in DESKTOP:Desktop DOWNLOAD:Downloads TEMPLATES:Templates PUBLICSHARE:Public \
             DOCUMENTS:Documents MUSIC:Music PICTURES:Pictures VIDEOS:Videos; do
        echo "XDG_${d%%:*}_DIR=\"\$HOME/${d#*:}\""
    done >"$h/.config/user-dirs.dirs"
    for d in Documents Downloads Music Pictures Videos; do echo "file://$h/$d"; done >"$h/.config/gtk-3.0/bookmarks"
    echo "PS1='\[\e[01;32m\]\u@\h\[\e[00m\]:\[\e[01;34m\]\w\[\e[00m\]\\$ '" >"$h/.bashrc"
}

session() {   # session NAME install|stock
    local name=$1 mode=$2
    local h=$WORK/home-$name run=$WORK/run-$name shots=$WORK/shots-$name
    mkdir -p "$run" "$shots" && chmod 700 "$run"
    make_home "$h"
    local env=(env -i HOME="$h" USER="$USER" SHELL=/bin/bash PATH=/usr/local/bin:/usr/bin:/bin
               LANG=en_US.UTF-8 XDG_RUNTIME_DIR="$run" XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME
               GIO_USE_VOLUME_MONITOR=unix SHOT_DIR="$shots")   # unix monitor: keep your drives out
    "${env[@]}" dbus-run-session -- bash -c '
        dconf write /org/gnome/shell/favorite-apps "[\"firefox-esr.desktop\", \"org.gnome.Nautilus.desktop\", \"org.gnome.Terminal.desktop\", \"libreoffice-writer.desktop\", \"org.gnome.TextEditor.desktop\", \"org.gnome.Software.desktop\", \"org.gnome.Settings.desktop\"]"
        dconf write /org/gnome/shell/welcome-dialog-last-shown-version "\"999\""
        if [ "$1" = install ]; then "$2/install.sh" >"$3/install.log" 2>&1 || exit 1; fi
    ' _ "$mode" "$REPO" "$shots" 2>/dev/null || { echo "install failed, see $shots/install.log"; return 1; }
    timeout 120 "${env[@]}" dbus-run-session -- gnome-shell --headless --virtual-monitor 1920x1080 \
        --automation-script="$REPO/tools/screenshots/shoot.js" >"$shots/shell.log" 2>&1
    grep -o 'SHOOT: extensions:.*' "$shots/shell.log"
    if grep -q 'unity7-look:' "$shots/shell.log"; then
        echo "extension messages:"; grep 'unity7-look:' "$shots/shell.log"
    fi
    [[ -f $shots/02-windows.png ]] || { echo "no screenshots from the $name session"; return 1; }
}

echo "== stock GNOME";   session stock stock   || exit 1
echo "== Unity 7 look";  session unity install || exit 1

S=$WORK/shots-unity
mkdir -p "$OUT"
cp "$S/02-windows.png" "$OUT/desktop.png"
cp "$S/03-maximized.png" "$OUT/maximized.png"
cp "$S/04-overview.png" "$OUT/overview.png"
convert "$WORK/shots-stock/02-windows.png" -resize 960x "$OUT/before.png"
convert "$S/02-windows.png" -resize 960x "$OUT/after.png"
convert "$S/02-windows.png" -crop 72x520+0+24 +repage -scale 200% "$OUT/detail-launcher.png"
convert "$S/02-windows.png" -crop 300x24+1620+0 +repage -scale 300% "$OUT/detail-panel.png"
convert "$S/02-windows.png" -crop 140x46+1010+430 +repage -scale 300% "$OUT/detail-buttons.png"
command -v optipng >/dev/null && optipng -quiet -o2 "$OUT"/*.png
echo "Screenshots written to $OUT"
