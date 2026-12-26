# Unity 7 look for GNOME

Ubuntu 16.04's Unity desktop on a normal GNOME: the purple launcher on the left with its
original tiles and pips, Unity's top panel, the round orange window buttons on the left, the
Humanity / ubuntu-mono icons and the DMZ cursor. All of it in dark mode, from the genuine Ubuntu
artwork rather than look-alikes.

![Unity 7 look on GNOME 48](screenshots/desktop.png)

| Stock GNOME | After `./install.sh` |
|---|---|
| ![before](screenshots/before.png) | ![after](screenshots/after.png) |

## Install

```bash
git clone https://github.com/minusxne/unity7-gnome.git
cd unity7-gnome
./install.sh
```

Then **log out and back in once**. That's it.

- No `sudo`. Everything goes into your home folder (`~/.local/share`, `~/.config`), so a system
  upgrade can never break because of it.
- If Dash to Dock isn't installed, the script installs the right build for your GNOME from
  extensions.gnome.org (only into your home folder).
- Before anything is changed it saves your current settings, and any file of yours that would be
  overwritten (for example your own `~/.config/gtk-4.0/gtk.css`) is moved into the backup.
- Running it again is safe. It never switches you to light mode.

Preview first with `./install.sh --dry-run`.

| Option | What it does |
|---|---|
| `--dry-run` | only print what would be done |
| `--no-extension` | theme, icons and dock only, no Unity panel/launcher art |
| `--no-wallpaper` | keep your wallpaper |
| `--fonts` | also switch to the Ubuntu font (install `fonts-ubuntu` first; close your terminals) |
| `--force-extension` | try the panel/launcher extension on a GNOME other than 48 |
| `--dock-from-web` | use Dash to Dock from extensions.gnome.org even if your distro has one |
| `--offline` | never download anything |

## Undo

```bash
~/.local/share/unity7-look/undo.sh        # or ./uninstall.sh from this folder
```

Every setting goes back to the value it had before, the files the installer added are deleted
(only those, listed in `~/.local/share/unity7-look/manifest.txt`), and your own files that were
set aside come back. Dark mode stays on. Add `--dry-run` to see the list first.

## Details

<table>
<tr>
<td><img src="screenshots/detail-launcher.png" width="144" alt="launcher"></td>
<td>

**Launcher**: Dash to Dock set up as Unity's launcher (full height, left, Unity's aubergine
`#420635`), and the extension draws Unity's real launcher art from `libunity-core` on top: the
tile backgrounds, edge, shine and glow, the Ubuntu button, the pips for open windows and the
arrow for the focused app.

<img src="screenshots/detail-panel.png" width="600" alt="panel"><br>
**Panel**: the focused window's title on the left with Unity's text shadow and fade-out, and the
clock, keyboard (`En`), Bluetooth and session cog on the right, using ubuntu-mono-dark icons.

<img src="screenshots/detail-buttons.png" width="280" alt="window buttons"><br>
**Windows**: the 16.04 title bar gradient and round buttons (close, minimise, maximise on the
left). The `Unity7-Dark` theme handles GTK 3 apps; `~/.config/gtk-4.0/gtk.css` does the same for
GTK 4 / libadwaita apps such as Files. The window contents are GTK's own dark theme with
Ambiance's orange `#f07746` accent.

</td>
</tr>
</table>

| Maximised window | Activities overview |
|---|---|
| ![maximised](screenshots/maximized.png) | ![overview](screenshots/overview.png) |

## What gets installed

| Where | What |
|---|---|
| `~/.local/share/themes/Unity7-Dark` | GTK 3/4 theme: Adwaita-dark plus the 16.04 title bars, buttons, menus and accent |
| `~/.local/share/icons/ubuntu-mono-dark`, `Humanity`, `Humanity-Dark` | the Ubuntu 16.04 icon themes, untouched |
| `~/.local/share/icons/Unity7` | symlinks only: newer GNOME icon names pointing at the 16.04 icons |
| `~/.local/share/icons/DMZ-White` | the 16.04 cursor |
| `~/.config/gtk-4.0/gtk.css` | 16.04 title bars and buttons for GTK 4 / libadwaita apps |
| `~/.local/share/gnome-shell/extensions/unity7-look@local` | the Unity panel + launcher art extension |
| `~/.local/share/backgrounds/unity7-look` | the wallpaper (Ubuntu 16.10's default) |

Settings changed are listed in [`settings/look.tsv`](settings/look.tsv): GTK/icon/cursor theme,
accent, 12-hour clock, button layout and Dash to Dock's look.

## Compatibility

| | |
|---|---|
| Tested on | Debian 13, GNOME Shell 48 (Wayland), Dash to Dock 100 (Debian) and 110 (extensions.gnome.org) |
| Other GNOME versions | theme, icons, cursor, dock and settings work; the panel/launcher extension is only marked for GNOME 48 and is skipped elsewhere unless you pass `--force-extension` |
| Ubuntu | Ubuntu Dock is paused in favour of Dash to Dock (undo turns it back on) |
| Needs | `dconf` (`sudo apt install dconf-cli` if missing), `curl` or `wget` only if Dash to Dock must be downloaded |

The extension is built to fail safe. The panel and launcher parts start separately, and if either
one fails (for example after a Dash to Dock update) it switches itself off and the rest keeps
working. A GNOME upgrade simply disables it.

## Repository layout

```
install.sh, uninstall.sh       the scripts
settings/look.tsv              every dconf key the installer sets
assets/                        themes, icons, extension, gtk.css template, wallpaper
tools/                         how the derived art was made (make_accent.py, render_panel.py),
                               the original package URLS + SHA256SUMS, and screenshots/take.sh
LICENSE                        GPL-3, for this project's own code
LICENSES/                      copyright files of the Ubuntu packages the artwork comes from,
                               and the licence texts they refer to
```

`tools/screenshots/take.sh` remakes every picture in this README. It runs two hidden
`gnome-shell --headless` sessions with throwaway home folders (stock and installed), so it never
touches your own desktop.

## Credits and licence

This project's own code (the scripts, the extension and the theme CSS) is licensed under the
[GPL-3](LICENSE), except `accent.css`, which is generated from GTK 3's Adwaita-dark theme and stays
under GTK's LGPL-2.1-or-later. The extension's launcher drawing follows Unity 7's own source code
(GPL-3, Canonical Ltd.).

The artwork is not covered by that: it keeps its original licences. The icons, cursor, launcher art
and window buttons are unmodified files from the Ubuntu packages listed in `tools/URLS` (checksums
in `tools/SHA256SUMS`). The panel background is rendered from Ambiance's CSS, and the wallpaper is
re-saved as a JPEG.

- `ubuntu-mono`, `light-themes` (Ambiance title bar buttons and panel): CC-BY-SA 3.0, Canonical Ltd.
- `humanity-icon-theme`: GPL-2 (some icons CC-BY-SA / LGPL-3, see its copyright file)
- `dmz-cursor-theme`: CC-BY-SA 3.0, Novell, Inc.
- `libunity-core` launcher art: GPL-3, Canonical Ltd.
- `ubuntu-wallpapers` (the Ubuntu 16.10 default wallpaper): CC-BY-SA 3.0, Ubuntu community contributors

Ubuntu and the Circle of Friends logo are trademarks of Canonical Ltd. This is a personal theme
project and is not affiliated with or endorsed by Canonical. Full copyright texts are in
[`LICENSES/`](LICENSES).
