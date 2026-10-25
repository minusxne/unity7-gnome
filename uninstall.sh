#!/bin/bash
# uninstall.sh: take the Unity 7 look off again (install.sh also keeps a copy as
# ~/.local/share/unity7-look/undo.sh, so you don't need this folder to undo).
#
#   ./uninstall.sh            undo everything
#   ./uninstall.sh --dry-run  only print what would be done
#
# Puts every setting back to the value it had before the first install, turns off the
# extensions the installer turned on, deletes only the files it installed (listed in
# manifest.txt) and moves your own files that it had set aside back into place.
# Dark mode is left on. The backup folder is kept.
set -u

DRY=0
case ${1:-} in
    --dry-run) DRY=1 ;;
    "") ;;
    -h | --help) sed -n '2,12s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) echo "uninstall.sh: unknown option $1" >&2; exit 2 ;;
esac

DATA=${XDG_DATA_HOME:-$HOME/.local/share}
CONFIG=${XDG_CONFIG_HOME:-$HOME/.config}
STATE=$DATA/unity7-look
KEYS=$STATE/backup/keys.tsv
MOVED=$STATE/backup/moved.txt
ADDED_EXT=$STATE/backup/added-extensions.txt
ADDED_DIS=$STATE/backup/added-disabled.txt
MANIFEST=$STATE/manifest.txt

run() { if (( DRY )); then echo "   would run: $*"; else "$@"; fi; }

[[ -d $STATE ]] || { echo "Nothing to undo: $STATE does not exist."; exit 0; }
command -v dconf >/dev/null || { echo "uninstall.sh: the 'dconf' command is missing" >&2; exit 1; }

if [[ -e ${XDG_STATE_HOME:-$HOME/.local/state}/session-look/gnome-gtk.css ]]; then
    echo "Note: session-look has GNOME's gtk.css parked. Run 'session-look gnome' first, or it comes back."
fi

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
list_remove() {   # list_remove KEY UUID...
    local key=$1; shift
    local current new
    current=$(dconf read "$key")
    new=$(list_items "$current" | grep -vxF -f <(printf '%s\n' "$@") | list_text)
    [[ $new == "$(list_items "$current" | list_text)" ]] && return
    run dconf write "$key" "$new" && echo "   $key: removed $*"
}

echo "== Turning off the extensions the installer turned on"
remove=(unity7-look@local)
[[ -f $ADDED_EXT ]] && mapfile -t -O 1 remove <"$ADDED_EXT"
list_remove /org/gnome/shell/enabled-extensions "${remove[@]}"
if [[ -s $ADDED_DIS ]]; then
    mapfile -t undisable <"$ADDED_DIS"
    list_remove /org/gnome/shell/disabled-extensions "${undisable[@]}"
fi

echo "== Restoring settings"
if [[ -f $KEYS ]]; then
    while IFS=$'\t' read -r path old; do
        [[ -n $path ]] || continue
        [[ $path == */color-scheme ]] && continue   # dark mode stays on
        if [[ -z $old ]]; then
            run dconf reset "$path" && echo "   reset   $path"
        else
            run dconf write "$path" "$old" && echo "   restore $path = $old"
        fi
    done <"$KEYS"
fi

echo "== Removing installed files"
if [[ -f $MANIFEST ]]; then
    while IFS= read -r p; do
        [[ -n $p ]] || continue
        case $p in
            "$DATA/themes/"* | "$DATA/icons/"* | "$DATA/gnome-shell/extensions/"* | \
            "$DATA/backgrounds/unity7-look"* | "$CONFIG/gtk-4.0/"*)
                if [[ -e $p || -L $p ]]; then
                    run rm -rf -- "$p" && echo "   removed $p"
                fi ;;
            *) echo "   skipped (outside the folders the installer uses): $p" ;;
        esac
    done <"$MANIFEST"
    (( DRY )) || : >"$MANIFEST"
fi
run rm -f "$CONFIG/dconf/unity7test"
[[ -d $DATA/backgrounds/unity7-look ]] && run rmdir --ignore-fail-on-non-empty "$DATA/backgrounds/unity7-look"

if [[ -s $MOVED ]]; then
    echo "== Putting your own files back"
    while IFS=$'\t' read -r orig kept; do
        [[ -n $orig && -e $kept ]] || continue
        if (( DRY )); then
            echo "   would put back $orig"
        elif [[ -e $orig ]]; then
            echo "   left in the backup (something is at $orig now): $kept"
        else
            run mkdir -p "$(dirname "$orig")"
            run mv -- "$kept" "$orig" && echo "   restored $orig"
        fi
    done <"$MOVED"
    (( DRY )) || : >"$MOVED"
fi

if (( !DRY )); then
    # Settings are back, so a later install must record fresh "before" values.
    for f in "$KEYS" "$ADDED_EXT" "$ADDED_DIS"; do [[ -f $f ]] && mv "$f" "$f.undone-$(date +%Y%m%d-%H%M%S)"; done
fi

echo
echo "Done. Log out and back in once so GNOME Shell drops the panel and launcher changes."
echo "Your backups are kept in $STATE/backup."
