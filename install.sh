#!/bin/bash
# install.sh: give a normal GNOME desktop the Ubuntu 16.04 (Unity 7) look.
#
#   ./install.sh               install everything, then log out and back in once
#   ./install.sh --dry-run     only print what would be done
#   ./install.sh --help        all options
#
# Everything goes into your home folder: no sudo, no system packages, no files outside $HOME.
# Before a setting is changed its old value is saved, and before a file of yours is replaced it
# is moved aside, so ./uninstall.sh (also copied to ~/.local/share/unity7-look/undo.sh) puts
# your desktop back exactly as it was. Dark mode is turned on and is never turned off.
set -u
shopt -s nullglob

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DATA=${XDG_DATA_HOME:-$HOME/.local/share}
CONFIG=${XDG_CONFIG_HOME:-$HOME/.config}
STATE=$DATA/unity7-look                  # same place the first install used, so undo keeps working
KEYS=$STATE/backup/keys.tsv              # dconf path <TAB> value before install (empty = was unset)
MOVED=$STATE/backup/moved.txt            # your own files that were moved into backup/files
ADDED_EXT=$STATE/backup/added-extensions.txt
ADDED_DIS=$STATE/backup/added-disabled.txt
MANIFEST=$STATE/manifest.txt             # every path this installer put in place
EXT_DIR=$DATA/gnome-shell/extensions

UUID=unity7-look@local
DTD=dash-to-dock@micxgx.gmail.com
TESTED_SHELL=48                          # the Unity 7 Look extension is written for GNOME 48

DRY=0 WITH_EXT=1 WITH_WALLPAPER=1 WITH_FONTS=0 FORCE_EXT=0 DOCK_FROM_WEB=0 ALLOW_DOWNLOAD=1

usage() {
    cat <<EOF
Usage: ./install.sh [options]

  --dry-run          only print what would be done
  --no-extension     skip the Unity panel + launcher extension (theme, icons and dock only)
  --no-wallpaper     keep your wallpaper
  --fonts            also use the Ubuntu font (it must already be installed)
  --force-extension  enable the extension even if your GNOME is not version $TESTED_SHELL
  --dock-from-web    install Dash to Dock from extensions.gnome.org even if a copy exists
  --offline          never download anything (Dash to Dock must already be installed)
  -h, --help         show this help
EOF
}

for arg in "$@"; do
    case $arg in
        --dry-run) DRY=1 ;;
        --no-extension) WITH_EXT=0 ;;
        --no-wallpaper) WITH_WALLPAPER=0 ;;
        --fonts) WITH_FONTS=1 ;;
        --force-extension) FORCE_EXT=1 ;;
        --dock-from-web) DOCK_FROM_WEB=1 ;;
        --offline) ALLOW_DOWNLOAD=0 ;;
        -h | --help) usage; exit 0 ;;
        *) echo "install.sh: unknown option $arg" >&2; usage >&2; exit 2 ;;
    esac
done

say() { echo "$*"; }
step() { echo; echo "== $*"; }
warn() { echo "   ! $*"; }
die() { echo "install.sh: $*" >&2; exit 1; }
run() { if (( DRY )); then echo "   would run: $*"; else "$@"; fi; }

# ---------------------------------------------------------------- checks

(( EUID != 0 )) || die "run this as your normal user, not with sudo (it only writes to your home folder)"
command -v dconf >/dev/null ||
    die "the 'dconf' command is missing. Install it first, e.g.: sudo apt install dconf-cli  (Fedora: sudo dnf install dconf)"
[[ -d $REPO/assets/themes/Unity7-Dark ]] || die "run this from inside the unity7-gnome folder"

SHELL_MAJOR=$(gnome-shell --version 2>/dev/null | grep -oE '[0-9]+' | head -1)
SHELL_MAJOR=${SHELL_MAJOR:-0}

# ---------------------------------------------------------------- helpers

# set_key PATH VALUE: write one dconf key, remembering its value from before the first install.
set_key() {
    local path=$1 value=$2
    if [[ $path == */color-scheme ]]; then
        warn "refusing to change color-scheme from look.tsv"; return
    fi
    if (( DRY )); then echo "   would set $path = $value"; return; fi
    mkdir -p "$(dirname "$KEYS")"; touch "$KEYS"
    if ! cut -f1 "$KEYS" | grep -qxF -- "$path"; then
        printf '%s\t%s\n' "$path" "$(dconf read "$path")" >>"$KEYS"
    fi
    dconf write "$path" "$value" || warn "could not set $path"
}

in_manifest() { [[ -f $MANIFEST ]] && grep -qxF -- "$1" "$MANIFEST"; }

# make_room DEST: clear DEST. Something there that this installer did not put there is yours,
# so it is moved into the backup instead of being deleted.
make_room() {
    local dest=$1
    if [[ -e $dest || -L $dest ]]; then
        if in_manifest "$dest"; then
            run rm -rf -- "$dest"
        else
            local keep=$STATE/backup/files${dest#"$HOME"}
            [[ -e $keep ]] && keep=$keep.$(date +%Y%m%d-%H%M%S)
            say "   moving your existing ${dest/#$HOME/\~} to the backup"
            run mkdir -p "$(dirname "$keep")"
            run mv -- "$dest" "$keep"
            (( DRY )) || printf '%s\t%s\n' "$dest" "$keep" >>"$MOVED"
        fi
    fi
}

# place SRC DEST: copy a file or folder into place and note it in the manifest.
place() {
    local src=$1 dest=$2
    make_room "$dest"
    run mkdir -p "$(dirname "$dest")"
    run cp -a -- "$src" "$dest"
    if (( !DRY )) && ! in_manifest "$dest"; then echo "$dest" >>"$MANIFEST"; fi
    say "   ${dest/#$HOME/\~}"
}

# GVariant string list <-> one item per line
list_items() {
    local text=${1#@as } item
    text=${text#[}; text=${text%]}
    local IFS=,
    for item in $text; do
        item=${item//[\' ]/}
        [[ -n $item ]] && echo "$item"
    done
}
list_text() {
    local out='' item
    while read -r item; do [[ -n $item ]] && out+="${out:+, }'$item'"; done
    echo "[$out]"
}

# list_add KEY UUID RECORDFILE: add UUID to a string-list key, noting it if it was not there.
list_add() {
    local key=$1 uuid=$2 record=$3 current
    current=$(dconf read "$key")
    list_items "$current" | grep -qxF -- "$uuid" && return
    run dconf write "$key" "$( { list_items "$current"; echo "$uuid"; } | list_text)"
    if (( !DRY )); then
        mkdir -p "$(dirname "$record")"
        grep -qxF -- "$uuid" "$record" 2>/dev/null || echo "$uuid" >>"$record"
    fi
}
list_remove() {
    local key=$1 uuid=$2 current
    current=$(dconf read "$key")
    list_items "$current" | grep -qxF -- "$uuid" || return
    run dconf write "$key" "$(list_items "$current" | grep -vxF -- "$uuid" | list_text)"
}

file_uri() {   # absolute path -> file:// URI (spaces and the few odd characters escaped)
    python3 -c 'import pathlib,sys; print(pathlib.Path(sys.argv[1]).as_uri())' "$1" 2>/dev/null ||
        echo "file://${1// /%20}"
}

extension_installed() {   # is UUID installed for this user or system-wide?
    local dir
    for dir in "$EXT_DIR" $(tr ':' ' ' <<<"${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"); do
        [[ $dir == "$EXT_DIR" ]] || dir=$dir/gnome-shell/extensions
        [[ -f $dir/$1/metadata.json ]] && return 0
    done
    return 1
}

fetch() {   # fetch URL FILE
    if command -v curl >/dev/null; then curl -fsSL "$1" -o "$2"
    elif command -v wget >/dev/null; then wget -qO "$2" "$1"
    else return 1; fi
}

# Install Dash to Dock for this user from extensions.gnome.org (the build made for this GNOME).
install_dock_from_web() {
    (( ALLOW_DOWNLOAD )) || { warn "--offline: not downloading Dash to Dock"; return 1; }
    (( SHELL_MAJOR > 0 )) || { warn "GNOME Shell not found, cannot pick a Dash to Dock build"; return 1; }
    local tmp info url
    tmp=$(mktemp -d) || return 1
    say "   asking extensions.gnome.org for Dash to Dock for GNOME $SHELL_MAJOR"
    if ! fetch "https://extensions.gnome.org/extension-info/?uuid=$DTD&shell_version=$SHELL_MAJOR" "$tmp/info.json"; then
        warn "could not reach extensions.gnome.org"; rm -rf "$tmp"; return 1
    fi
    info=$(<"$tmp/info.json")
    url=$(sed -n 's/.*"download_url": *"\([^"]*\)".*/\1/p' <<<"$info")
    [[ -n $url ]] || { warn "no Dash to Dock build for GNOME $SHELL_MAJOR"; rm -rf "$tmp"; return 1; }
    say "   Dash to Dock version $(sed -n 's/.*"version": *\([0-9]*\).*/\1/p' <<<"$info")"
    if (( DRY )); then echo "   would download and install https://extensions.gnome.org$url"; rm -rf "$tmp"; return 0; fi
    fetch "https://extensions.gnome.org$url" "$tmp/dtd.zip" || { warn "download failed"; rm -rf "$tmp"; return 1; }
    local dest=$EXT_DIR/$DTD
    make_room "$dest"
    mkdir -p "$dest"
    if command -v unzip >/dev/null; then unzip -qo "$tmp/dtd.zip" -d "$dest"
    else python3 -c 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$tmp/dtd.zip" "$dest"; fi ||
        { warn "could not unpack Dash to Dock"; rm -rf "$tmp" "$dest"; return 1; }
    if [[ -d $dest/schemas ]] && command -v glib-compile-schemas >/dev/null; then
        glib-compile-schemas "$dest/schemas" 2>/dev/null
    fi
    in_manifest "$dest" || echo "$dest" >>"$MANIFEST"
    rm -rf "$tmp"
    say "   ${dest/#$HOME/\~}"
}

# ---------------------------------------------------------------- install

say "Unity 7 look for GNOME"
if (( SHELL_MAJOR > 0 )); then say "GNOME Shell $SHELL_MAJOR found"
else warn "GNOME Shell not found: installing the theme files and settings only"; fi
(( DRY )) && say "(dry run: nothing will be changed)"

if (( WITH_EXT )) && (( SHELL_MAJOR != TESTED_SHELL )) && (( !FORCE_EXT )); then
    WITH_EXT=0
    warn "the Unity panel + launcher extension is made for GNOME $TESTED_SHELL, this is GNOME $SHELL_MAJOR."
    warn "Skipping it (everything else still applies). Try it anyway with --force-extension;"
    warn "if it does not work there, GNOME just switches it off."
fi

if (( !DRY )); then
    mkdir -p "$STATE/backup"
    touch "$MANIFEST" "$KEYS"
    # A fresh copy of the undo script that works without this folder.
    cp "$REPO/uninstall.sh" "$STATE/undo.sh" && chmod +x "$STATE/undo.sh"
fi

step "Themes and icons (Ubuntu 16.04 originals: ubuntu-mono-dark, Humanity, DMZ-White cursor)"
for dir in "$REPO"/assets/themes/*/; do place "${dir%/}" "$DATA/themes/$(basename "$dir")"; done
for dir in "$REPO"/assets/icons/*/; do place "${dir%/}" "$DATA/icons/$(basename "$dir")"; done

step "Title bars and window buttons for GTK 4 / libadwaita apps"
if (( DRY )); then
    say "   would write ${CONFIG/#$HOME/\~}/gtk-4.0/gtk.css"
else
    tmpcss=$(mktemp)
    sed "s#file://@THEME_DIR@/#$(file_uri "$DATA/themes/Unity7-Dark")/#g" "$REPO/assets/gtk-4.0/gtk.css" >"$tmpcss"
    place "$tmpcss" "$CONFIG/gtk-4.0/gtk.css"
    chmod 644 "$CONFIG/gtk-4.0/gtk.css"; rm -f "$tmpcss"
fi

step "Dash to Dock (the launcher)"
if (( DOCK_FROM_WEB )) || ! extension_installed "$DTD"; then
    (( DOCK_FROM_WEB )) || say "   Dash to Dock is not installed"
    if ! install_dock_from_web; then
        warn "No Dash to Dock: install it from your software centre or https://extensions.gnome.org/extension/307/"
        warn "and run ./install.sh again. The rest of the look still applies."
    fi
else
    say "   already installed"
fi
if extension_installed "$DTD" || (( DRY )); then
    # Ubuntu ships its own copy (Ubuntu Dock); two docks would fight, so Ubuntu Dock is paused.
    if extension_installed ubuntu-dock@ubuntu.com; then
        say "   pausing Ubuntu Dock in favour of Dash to Dock"
        list_add /org/gnome/shell/disabled-extensions ubuntu-dock@ubuntu.com "$ADDED_DIS"
    fi
    list_remove /org/gnome/shell/disabled-extensions "$DTD"
    list_add /org/gnome/shell/enabled-extensions "$DTD" "$ADDED_EXT"
fi

if (( WITH_EXT )); then
    step "Unity panel + launcher extension"
    place "$REPO/assets/extensions/$UUID" "$EXT_DIR/$UUID"
    if (( SHELL_MAJOR != TESTED_SHELL )) && (( !DRY )); then
        sed -i "s/\"shell-version\": \[[^]]*\]/\"shell-version\": [\"$TESTED_SHELL\", \"$SHELL_MAJOR\"]/" \
            "$EXT_DIR/$UUID/metadata.json"
        warn "marked as working on GNOME $SHELL_MAJOR because of --force-extension"
    fi
    list_remove /org/gnome/shell/disabled-extensions "$UUID"
    list_add /org/gnome/shell/enabled-extensions "$UUID" "$ADDED_EXT"
fi

step "Settings"
while IFS=$'\t' read -r path value; do
    [[ -z $path || $path == \#* ]] && continue
    set_key "$path" "$value"
done <"$REPO/settings/look.tsv"
say "   theme, icons, cursor, clock, window buttons and dock set (see settings/look.tsv)"

if [[ $(dconf read /org/gnome/desktop/interface/color-scheme) != "'prefer-dark'" ]]; then
    run dconf write /org/gnome/desktop/interface/color-scheme "'prefer-dark'"
    say "   dark mode turned on"
fi

if (( WITH_WALLPAPER )); then
    step "Wallpaper"
    wp=$DATA/backgrounds/unity7-look/unity7-wallpaper.jpg
    place "$REPO/assets/wallpaper/unity7-wallpaper.jpg" "$wp"
    set_key /org/gnome/desktop/background/picture-uri "'$(file_uri "$wp")'"
    set_key /org/gnome/desktop/background/picture-uri-dark "'$(file_uri "$wp")'"
    set_key /org/gnome/desktop/background/picture-options "'zoom'"
fi

if (( WITH_FONTS )); then
    step "Ubuntu font"
    if fc-list : family 2>/dev/null | grep -qiE '(^|,)Ubuntu(,|$)'; then
        say "   close every terminal window first: swapping fonts under an open terminal shows boxes"
        set_key /org/gnome/desktop/interface/font-name "'Ubuntu 11'"
        set_key /org/gnome/desktop/interface/document-font-name "'Sans 11'"
        set_key /org/gnome/desktop/wm/preferences/titlebar-font "'Ubuntu Bold 11'"
        set_key /org/gnome/desktop/wm/preferences/titlebar-uses-system-font false
    else
        warn "the Ubuntu font is not installed (Debian/Ubuntu: sudo apt install fonts-ubuntu); fonts left as they are"
    fi
fi

echo
if (( DRY )); then
    say "Dry run finished. Run ./install.sh without --dry-run to apply."
else
    say "Done. Log out and back in once so GNOME Shell loads the panel and launcher."
    say "Undo everything any time with:  ~/.local/share/unity7-look/undo.sh"
fi
