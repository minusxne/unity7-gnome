// Unity 7 (Ubuntu 16.04) top panel on GNOME Shell 48's top bar.
//
// - Window title on the left, chosen like Unity's PanelMenuView: the title of the focused
//   window when it is maximized, otherwise the application's name, "<OS> Desktop" when
//   the desktop has focus. Drawn with Unity's text shadow and its 35px fade-out.
// - Clock moved to the right, next to a session (cog) icon, as in Unity.
// - Keyboard layout icon ("En") and Bluetooth icon shown the way Unity's indicators did,
//   using ubuntu-mono-dark's own icons.
// Colours, sizes and spacing are in stylesheet.css.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GnomeBluetooth from 'gi://GnomeBluetooth?version=3.0';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Keyboard from 'resource:///org/gnome/shell/ui/status/keyboard.js';

import {UnityText} from './unityText.js';

// panel/PanelMenuView.cpp: MAIN_LEFT_PADDING (4) + TITLE_PADDING (2)
const TITLE_X = 6;
// unity-shared/DecorationStyle.cpp: DEFAULT_TITLE_FADING_PIXELS (Ambiance: title-fade 35px)
const TITLE_FADE = 35;
const DESKTOP_APP_IDS = ['com.rastersoft.ding'];
const SESSION_ROLE = 'unity7-session';

function desktopName() {
    // PanelMenuView.cpp get_current_desktop(): "Ubuntu Desktop" or "<os-release NAME> Desktop"
    const name = GLib.get_os_info('NAME');
    if (!name || name === 'Ubuntu')
        return 'Ubuntu Desktop';
    return `${name} Desktop`;
}

function isDesktopWindow(win) {
    if (win.get_window_type() === Meta.WindowType.DESKTOP)
        return true;
    if (DESKTOP_APP_IDS.includes(win.get_gtk_application_id()))
        return true;
    // Desktop Icons NG marks its desktop windows with a title starting with "@!"
    return (win.get_title() ?? '').startsWith('@!');
}

function isUserWindow(win) {
    switch (win.get_window_type()) {
    case Meta.WindowType.NORMAL:
    case Meta.WindowType.DIALOG:
    case Meta.WindowType.MODAL_DIALOG:
    case Meta.WindowType.UTILITY:
        return true;
    default:
        return false;
    }
}

function unityClockText(text) {
    // GNOME uses a ratio sign and thin spaces; indicator-datetime used plain ASCII.
    return (text ?? '')
        .replace(/∶/g, ':')
        .replace(/[   ]/g, ' ')
        .trim();
}

const UnityTitle = GObject.registerClass(
class UnityTitle extends St.Widget {
    _init(panelBackgroundPath) {
        super._init({
            style_class: 'unity7-title',
            reactive: false,
            clip_to_allocation: true,
            y_expand: true,
        });

        this._text = new UnityText();
        this.add_child(this._text);

        this._fade = new St.DrawingArea();
        this._fade.connect('repaint', area => this._paintFade(area));
        this.add_child(this._fade);

        this._background = null;
        try {
            this._background = Cairo.ImageSurface.createFromPNG(panelBackgroundPath);
        } catch (e) {
            console.warn('unity7-look: could not load the panel background for the title fade', e);
        }
    }

    set text(text) {
        if (this._text.text === text)
            return;
        this._text.text = text;
        this.queue_relayout();
    }

    vfunc_get_preferred_width(forHeight) {
        if (!this._text.text)
            return [0, 0];
        const [, nat] = this._text.get_preferred_width(forHeight);
        return [0, TITLE_X + nat];
    }

    vfunc_get_preferred_height(forWidth) {
        return this._text.get_preferred_height(forWidth);
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const width = box.get_width();
        const height = box.get_height();
        const [, natWidth] = this._text.get_preferred_width(-1);

        const textBox = new Clutter.ActorBox();
        textBox.set_origin(TITLE_X, 0);
        textBox.set_size(natWidth, height);
        this._text.allocate(textBox);

        // DecorationStyle::DrawTitle: fade the last min(35, overflow) pixels to the background
        const available = width - TITLE_X;
        const fadeWidth = natWidth > available ? Math.min(TITLE_FADE, natWidth - available) : 0;
        const fadeBox = new Clutter.ActorBox();
        fadeBox.set_origin(width - fadeWidth, 0);
        fadeBox.set_size(fadeWidth, height);
        this._fade.allocate(fadeBox);
    }

    _paintFade(area) {
        const cr = area.get_context();
        const [width] = area.get_surface_size();
        if (this._background && width > 0) {
            cr.setSourceSurface(this._background, 0, 0);
            const mask = new Cairo.LinearGradient(0, 0, width, 0);
            mask.addColorStopRGBA(0, 0, 0, 0, 0);
            mask.addColorStopRGBA(1, 0, 0, 0, 1);
            cr.mask(mask);
        }
        cr.$dispose();
    }
});

export class UnityPanel {
    constructor(extension) {
        this._extension = extension;
        this._desktopName = desktopName();
    }

    enable() {
        Main.panel.add_style_class_name('unity7-panel');

        this._title = new UnityTitle(
            this._extension.dir.get_child('assets').get_child('panel-bg.png').get_path());
        Main.panel._leftBox.insert_child_at_index(this._title, 0);

        this._tracker = Shell.WindowTracker.get_default();
        global.display.connectObject('notify::focus-window', () => this._onFocusWindowChanged(),
            'window-entered-monitor', () => this._updateTitle(),
            'window-left-monitor', () => this._updateTitle(), this);
        this._tracker.connectObject('notify::focus-app', () => this._updateTitle(), this);
        this._onFocusWindowChanged();

        this._setupClock();
        this._setupSessionButton();
        this._setupIndicators();
        this._applyPanelLayout();

        // GNOME re-adds its panel items when the session mode changes; put ours back after it.
        Main.sessionMode.connectObject('updated', () => this._queueLayout(), this);
    }

    disable() {
        if (this._layoutId) {
            GLib.source_remove(this._layoutId);
            this._layoutId = 0;
        }
        Main.sessionMode.disconnectObject(this);
        global.display.disconnectObject(this);
        this._tracker?.disconnectObject(this);
        this._focusWindow?.disconnectObject(this);
        this._focusWindow = null;

        this._teardownIndicators();
        this._teardownSessionButton();
        this._teardownClock();

        const activities = Main.panel.statusArea.activities;
        if (activities) {
            activities.container.disconnectObject(this);
            activities.container.visible = true;
        }

        this._title?.destroy();
        this._title = null;
        Main.panel.remove_style_class_name('unity7-panel');
    }

    // ---- window title ----

    _onFocusWindowChanged() {
        const win = global.display.focus_window;
        if (this._focusWindow !== win) {
            this._focusWindow?.disconnectObject(this);
            this._focusWindow = win;
            win?.connectObject(
                'notify::title', () => this._updateTitle(),
                'notify::maximized-horizontally', () => this._updateTitle(),
                'notify::maximized-vertically', () => this._updateTitle(),
                'unmanaged', () => this._onFocusWindowChanged(), this);
        }
        this._updateTitle();
    }

    _updateTitle() {
        if (!this._title)
            return;
        const win = global.display.focus_window;
        let text = '';
        if (!win || isDesktopWindow(win)) {
            text = this._desktopName;
        } else if (!isUserWindow(win)) {
            text = '';
        } else if (win.get_monitor() !== Main.layoutManager.primaryIndex) {
            // Unity's panel only names the active window on its own monitor.
            text = '';
        } else {
            if (win.get_maximized() === Meta.MaximizeFlags.BOTH)
                text = win.get_title() ?? '';
            if (!text)
                text = this._tracker.get_window_app(win)?.get_name() ?? '';
            if (!text)
                text = win.get_title() ?? '';
        }
        this._title.text = text;
    }

    // ---- clock ----

    _setupClock() {
        const dateMenu = Main.panel.statusArea.dateMenu;
        if (!dateMenu)
            return;
        this._dateMenu = dateMenu;

        const label = dateMenu._clockDisplay;
        this._clockText = new UnityText({style_class: 'unity7-clock', y_expand: true});
        label.get_parent().insert_child_above(this._clockText, label);
        label.visible = false;
        label.connectObject('notify::text', () => {
            this._clockText.text = unityClockText(label.text);
        }, this);
        this._clockText.text = unityClockText(label.text);
    }

    _teardownClock() {
        const dateMenu = this._dateMenu;
        if (!dateMenu)
            return;
        dateMenu._clockDisplay.disconnectObject(this);
        dateMenu._clockDisplay.visible = true;
        this._clockText?.destroy();
        this._clockText = null;

        // back to GNOME's spot: the middle of the top bar
        const container = dateMenu.container;
        if (container.get_parent() !== Main.panel._centerBox) {
            container.get_parent()?.remove_child(container);
            Main.panel._centerBox.insert_child_at_index(container, 0);
        }
        this._dateMenu = null;
    }

    // ---- session (cog) button ----

    _setupSessionButton() {
        const button = new PanelMenu.Button(0.0, 'Unity 7 Session', true);
        button.add_style_class_name('unity7-session');
        button.add_child(new St.Icon({
            icon_name: 'system-devices-panel',
            style_class: 'system-status-icon unity7-panel-icon',
        }));
        button.connectObject('button-press-event', () => {
            Main.panel.statusArea.quickSettings?.menu?.toggle();
            return Clutter.EVENT_STOP;
        }, 'touch-event', (actor, event) => {
            if (event.type() !== Clutter.EventType.TOUCH_BEGIN)
                return Clutter.EVENT_PROPAGATE;
            Main.panel.statusArea.quickSettings?.menu?.toggle();
            return Clutter.EVENT_STOP;
        }, this);
        Main.panel.addToStatusArea(SESSION_ROLE, button,
            Main.panel._rightBox.get_n_children(), 'right');
        this._sessionButton = button;
    }

    _teardownSessionButton() {
        this._sessionButton?.destroy();
        this._sessionButton = null;
    }

    // ---- keyboard ("En") and Bluetooth icons ----

    _setupIndicators() {
        this._quickSettings = Main.panel.statusArea.quickSettings ?? null;

        this._keyboardIcon = new St.Icon({style_class: 'system-status-icon unity7-panel-icon unity7-keyboard'});
        this._bluetoothIcon = new St.Icon({style_class: 'system-status-icon unity7-panel-icon unity7-bluetooth'});
        this._iconTheme = new St.IconTheme();

        this._inputSources = Keyboard.getInputSourceManager();
        this._inputSources.connectObject(
            'current-source-changed', () => this._syncKeyboard(),
            'sources-changed', () => this._syncKeyboard(), this);
        this._syncKeyboard();

        try {
            this._bluetooth = new GnomeBluetooth.Client();
            this._bluetooth.connectObject(
                'notify::default-adapter', () => this._syncBluetooth(),
                'notify::default-adapter-powered', () => this._syncBluetooth(), this);
        } catch (e) {
            console.warn('unity7-look: Bluetooth state unavailable', e);
            this._bluetooth = null;
        }
        this._syncBluetooth();

        // GNOME fills the quick settings box asynchronously at startup
        this._quickSettings?._indicators.connectObject('child-added', () => this._queueLayout(), this);
    }

    _teardownIndicators() {
        this._inputSources?.disconnectObject(this);
        this._inputSources = null;
        this._bluetooth?.disconnectObject(this);
        this._bluetooth = null;
        this._quickSettings?._indicators.disconnectObject(this);

        const gnomeBluetooth = this._quickSettings?._bluetooth;
        if (gnomeBluetooth) {
            gnomeBluetooth.disconnectObject(this);
            gnomeBluetooth.visible = gnomeBluetooth.get_children().some(c => c.visible);
        }
        const keyboard = Main.panel.statusArea.keyboard;
        if (keyboard) {
            keyboard.container.disconnectObject(this);
            keyboard.container.visible = true;
        }

        for (const icon of this._powerIcons ?? []) {
            icon.disconnectObject(this);
            delete icon._unity7PowerHooked;
            if (icon.icon_name === 'system-shutdown-symbolic')
                icon.visible = true;
        }
        this._powerIcons = null;
        const system = this._quickSettings?._system;
        system?._syncIndicatorsVisible?.();

        for (const icon of this._watchedIcons ?? []) {
            icon.disconnectObject(this);
            icon.remove_style_class_name('unity7-panel-icon');
            delete icon._unity7Watched;
        }
        this._watchedIcons = null;

        this._keyboardIcon?.destroy();
        this._keyboardIcon = null;
        this._bluetoothIcon?.destroy();
        this._bluetoothIcon = null;
        this._quickSettings = null;
    }

    _syncKeyboard() {
        const icon = this._keyboardIcon;
        const manager = this._inputSources;
        const current = manager?.currentSource;
        if (!icon || !current) {
            if (icon)
                icon.visible = false;
            return;
        }
        // indicator-keyboard: first letter upper-cased plus the second; layouts that share
        // an abbreviation get "-1", "-2", ... in source order.
        const abbreviate = source => {
            const chars = [...(source.shortName ?? '')];
            return chars.length ? chars[0].toUpperCase() + (chars[1] ?? '') : '';
        };
        const abbreviation = abbreviate(current);
        const sameName = Object.values(manager.inputSources)
            .sort((a, b) => a.index - b.index)
            .filter(s => abbreviate(s) === abbreviation);
        let name = `indicator-keyboard-${abbreviation}`;
        if (sameName.length > 1)
            name += `-${sameName.indexOf(current) + 1}`;
        if (!this._iconTheme.has_icon(name))
            name = 'input-keyboard';
        icon.icon_name = name;
        icon.visible = true;
    }

    // Unity drew ubuntu-mono-dark's (non-symbolic) panel icons. Use that style only for
    // icons the theme really has, so GNOME-only indicators keep their symbolic icon.
    _watchStatusIcon(icon) {
        if (icon.has_style_class_name('unity7-panel-icon') && !icon._unity7Watched)
            return;
        if (!icon._unity7Watched) {
            icon._unity7Watched = true;
            (this._watchedIcons ??= new Set()).add(icon);
            icon.connectObject('notify::gicon', () => this._classifyIcon(icon),
                'notify::icon-name', () => this._classifyIcon(icon),
                'destroy', () => this._watchedIcons?.delete(icon), this);
        }
        this._classifyIcon(icon);
    }

    _classifyIcon(icon) {
        const gicon = icon.gicon;
        const name = icon.icon_name ?? (gicon?.get_names ? gicon.get_names()[0] : null);
        let unity = false;
        if (name) {
            const regular = name.replace(/-symbolic$/, '');
            const info = this._iconTheme.lookup_icon(regular, 22, 0);
            const file = info?.get_filename() ?? '';
            unity = file.includes('/ubuntu-mono-dark/') || file.includes('/Unity7/');
        }
        if (unity)
            icon.add_style_class_name('unity7-panel-icon');
        else
            icon.remove_style_class_name('unity7-panel-icon');
    }

    _syncBluetooth() {
        const icon = this._bluetoothIcon;
        if (!icon)
            return;
        const client = this._bluetooth;
        if (!client || !client.default_adapter) {
            icon.visible = false;
            return;
        }
        // indicator-bluetooth: shown whenever there is an adapter
        icon.icon_name = client.default_adapter_powered ? 'bluetooth-active' : 'bluetooth-disabled';
        icon.visible = true;
    }

    // ---- placement ----

    _queueLayout() {
        if (this._layoutId)
            return;
        this._layoutId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._layoutId = 0;
            try {
                this._applyPanelLayout();
            } catch (e) {
                console.error('unity7-look: panel layout failed', e);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyPanelLayout() {
        const panel = Main.panel;

        const activities = panel.statusArea.activities;
        if (activities && !this._activitiesHooked) {
            activities.container.connectObject('notify::visible', () => {
                if (activities.container.visible)
                    activities.container.visible = false;
            }, this);
            this._activitiesHooked = true;
        }
        if (activities)
            activities.container.visible = false;

        const keyboard = panel.statusArea.keyboard;
        if (keyboard && !this._keyboardHooked) {
            keyboard.container.connectObject('notify::visible', () => {
                if (keyboard.container.visible)
                    keyboard.container.visible = false;
            }, this);
            this._keyboardHooked = true;
        }
        if (keyboard)
            keyboard.container.visible = false;

        // Right side, Unity order: ... indicators, clock, session cog
        const right = panel._rightBox;
        const clock = this._dateMenu?.container;
        if (clock) {
            if (clock.get_parent() !== right) {
                clock.get_parent()?.remove_child(clock);
                right.add_child(clock);
            }
            right.set_child_above_sibling(clock, null);
        }
        const cog = this._sessionButton?.container;
        if (cog && cog.get_parent() === right)
            right.set_child_above_sibling(cog, null);

        // Keyboard and Bluetooth icons right after the network icon, like Unity's indicators
        const qs = this._quickSettings;
        const box = qs?._indicators;
        if (box) {
            for (const icon of [this._keyboardIcon, this._bluetoothIcon]) {
                if (icon && icon.get_parent() !== box) {
                    icon.get_parent()?.remove_child(icon);
                    box.add_child(icon);
                }
            }
            const network = qs._network;
            if (network && network.get_parent() === box)
                box.set_child_above_sibling(this._keyboardIcon, network);
            else
                box.set_child_at_index(this._keyboardIcon, 0);
            box.set_child_above_sibling(this._bluetoothIcon, this._keyboardIcon);

            for (const child of box.get_children()) {
                const icons = child instanceof St.Icon
                    ? [child] : child.get_children().filter(c => c instanceof St.Icon);
                for (const icon of icons)
                    this._watchStatusIcon(icon);
            }

            // GNOME shows a power icon at the end on machines without a battery; Unity only
            // had the session cog there.
            for (const icon of qs._system?.get_children().filter(c => c instanceof St.Icon) ?? []) {
                if (icon._unity7PowerHooked)
                    continue;
                icon._unity7PowerHooked = true;
                (this._powerIcons ??= new Set()).add(icon);
                const hide = () => {
                    if (icon.visible && icon.icon_name === 'system-shutdown-symbolic')
                        icon.visible = false;
                };
                icon.connectObject('notify::visible', hide, 'notify::icon-name', hide, this);
                hide();
            }

            const gnomeBluetooth = qs._bluetooth;
            if (gnomeBluetooth && !this._gnomeBluetoothHooked) {
                gnomeBluetooth.connectObject('notify::visible', () => {
                    if (gnomeBluetooth.visible)
                        gnomeBluetooth.visible = false;
                }, this);
                this._gnomeBluetoothHooked = true;
            }
            if (gnomeBluetooth)
                gnomeBluetooth.visible = false;
        }
    }
}
