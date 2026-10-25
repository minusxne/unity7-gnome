// Unity 7 (Ubuntu 16.04) launcher art drawn on Dash to Dock's icons.
//
// For every Dash to Dock icon this adds Unity's own textures (shadow, back tile, edge,
// shine, glow, pips and arrows from /usr/share/unity/icons of Unity 7.4.5) composited
// the way unity-shared/IconRenderer.cpp did. The tile colour of each app is computed
// with Unity's LauncherIcon::ColorForIcon. Dash to Dock itself is not modified: its icons
// only get extra child actors and a layout manager that keeps them out of the icon's
// size; everything is removed again on disable.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';

const DTD_UUID = 'dash-to-dock@micxgx.gmail.com';

// unity-shared/BGHash.cpp run on Ubuntu 16.04's default wallpaper (warty-final-ubuntu.png)
// gives #420635; Launcher.cpp tints system tiles with FullySaturateColor() of it.
const COLORIFY = [1.0, 0.094302, 0.792983];
const WHITE = [1, 1, 1];
const LIGHT_GREY = [0xd3 / 255, 0xd3 / 255, 0xd3 / 255];   // nux::color::LightGrey (pips, arrows)
const SKY_BLUE = [0x87 / 255, 0xce / 255, 0xeb / 255];     // nux::color::SkyBlue (urgent pips)

// IconRenderer.cpp / Launcher.cpp constants (tile = icon + 6)
const TILE_SIZE = 54;
const GLOW_SIZE = 62;
const MARKER_SIZE = 19;
const BACKLIGHT_STRENGTH = 0.9;
const SHADOW_INTENSITY = 0.6;

// Launcher geometry (Launcher.cpp: width = tile + 2*6 + 1 - 2 = 65, icons centred at x = 32)
const LAUNCHER_WIDTH = TILE_SIZE + 11;
const LAUNCHER_INNER = LAUNCHER_WIDTH - 1;              // background without the 1px side line
const LAUNCHER_CENTER = Math.floor(LAUNCHER_WIDTH / 2);
const TOP_SHADOW_HEIGHT = 8;
const TOP_SHADOW_ALPHA = 0x70 / 255;
const SIDE_LINE_ALPHA = 0.15;

// ---------------------------------------------------------------------------
// Pixels

class Texture {
    // Premultiplied RGBA floats, as nux::CreateTexture2DFromFile(..., premultiply = true)
    constructor(width, height, data) {
        this.width = width;
        this.height = height;
        this.data = data;
    }

    static fromPixbuf(pixbuf) {
        const w = pixbuf.get_width();
        const h = pixbuf.get_height();
        const rs = pixbuf.get_rowstride();
        const n = pixbuf.get_n_channels();
        const src = pixbuf.get_pixels();
        const data = new Float32Array(w * h * 4);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const o = y * rs + x * n;
                const d = (y * w + x) * 4;
                const a = n === 4 ? src[o + 3] / 255 : 1;
                data[d] = src[o] / 255 * a;
                data[d + 1] = src[o + 1] / 255 * a;
                data[d + 2] = src[o + 2] / 255 * a;
                data[d + 3] = a;
            }
        }
        return new Texture(w, h, data);
    }

    static load(path, size) {
        return Texture.fromPixbuf(GdkPixbuf.Pixbuf.new_from_file_at_size(path, size, size));
    }
}

class Canvas {
    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.data = new Float32Array(width * height * 4);
    }

    // One RenderElement() of IconRenderer.cpp: the shader multiplies the premultiplied
    // texel by (bkg_color * alpha) and then the RGB by colorify; blending is premultiplied
    // SRC_OVER. rgb = colorify * bkg * alpha, a = bkg.alpha * alpha.
    draw(tex, x0, y0, rgb, a) {
        const out = this.data;
        for (let y = 0; y < tex.height; y++) {
            const cy = y0 + y;
            if (cy < 0 || cy >= this.height)
                continue;
            for (let x = 0; x < tex.width; x++) {
                const cx = x0 + x;
                if (cx < 0 || cx >= this.width)
                    continue;
                const s = (y * tex.width + x) * 4;
                const sa = tex.data[s + 3] * a;
                if (sa <= 0)
                    continue;
                const d = (cy * this.width + cx) * 4;
                const inv = 1 - sa;
                out[d] = tex.data[s] * rgb[0] + out[d] * inv;
                out[d + 1] = tex.data[s + 1] * rgb[1] + out[d + 1] * inv;
                out[d + 2] = tex.data[s + 2] * rgb[2] + out[d + 2] * inv;
                out[d + 3] = sa + out[d + 3] * inv;
            }
        }
    }

    toContent() {
        const bytes = new Uint8Array(this.width * this.height * 4);
        for (let i = 0; i < bytes.length; i++)
            bytes[i] = Math.max(0, Math.min(255, Math.round(this.data[i] * 255)));
        const content = St.ImageContent.new_with_preferred_size(this.width, this.height);
        content.set_bytes(
            global.stage.context.get_backend().get_cogl_context(),
            new GLib.Bytes(bytes),
            Cogl.PixelFormat.RGBA_8888_PRE,
            this.width, this.height, this.width * 4);
        return content;
    }
}

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const mul3 = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];

// nux::color HSV (hue in [0, 1])
function rgbToHsv(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    if (max === 0)
        return [-1, 0, 0];
    const s = delta / max;
    if (delta === 0)
        return [0, 0, max];
    let h;
    if (r === max)
        h = (g - b) / delta;
    else if (g === max)
        h = 2 + (b - r) / delta;
    else
        h = 4 + (r - g) / delta;
    h *= 60;
    if (h < 0)
        h += 360;
    return [h / 360, s, max];
}

function hsvToRgb(h, s, v) {
    if (s === 0)
        return [v, v, v];
    h = h * 360 / 60;
    const i = Math.floor(h);
    const f = h - i;
    const p = v * (1 - s);
    const q = v * (1 - s * f);
    const t = v * (1 - s * (1 - f));
    switch (i) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
    }
}

// launcher/LauncherIcon.cpp LauncherIcon::ColorForIcon()
function colorForIcon(pixbuf) {
    const w = pixbuf.get_width();
    const h = pixbuf.get_height();
    const rs = pixbuf.get_rowstride();
    const n = pixbuf.get_n_channels();
    const px = pixbuf.get_pixels();
    let rTotal = 0, gTotal = 0, bTotal = 0;
    let total = 0;
    for (let i = 0; i < w; i++) {
        for (let j = 0; j < h; j++) {
            const o = j * rs + i * n;
            const r = px[o], g = px[o + 1], b = px[o + 2];
            const a = n === 4 ? px[o + 3] : 255;
            const saturation = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
            const relevance = Math.fround(0.1 + 0.9 * (a / 255) * saturation);
            rTotal += Math.trunc(Math.fround(r * relevance));
            gTotal += Math.trunc(Math.fround(g * relevance));
            bTotal += Math.trunc(Math.fround(b * relevance));
            total = Math.fround(total + relevance * 255);
        }
    }
    const [hue, sat] = rgbToHsv(rTotal / total, gTotal / total, bTotal / total);
    const s = sat > 0.15 ? 0.65 : sat;
    return {
        background: hsvToRgb(hue, s, 0.90),
        glow: hsvToRgb(hue, s, 1.0),
    };
}

function pixbufForGicon(gicon, size) {
    if (!gicon)
        return null;
    try {
        if (gicon instanceof Gio.FileIcon && gicon.get_file().get_path())
            return GdkPixbuf.Pixbuf.new_from_file_at_size(gicon.get_file().get_path(), size, size);
        const info = new St.IconTheme().lookup_by_gicon(gicon, size, St.IconLookupFlags.FORCE_SIZE);
        return info ? info.load_icon() : null;
    } catch (e) {
        return null;
    }
}

// ---------------------------------------------------------------------------
// Layout: lets the decoration actors paint outside the icon without changing its size

const UnityIconLayout = GObject.registerClass(
class UnityIconLayout extends Clutter.BinLayout {
    _measure(container, forSize, horizontal) {
        let min = 0, nat = 0;
        for (const child of container.get_children()) {
            if (child._unity7Place || !child.visible)
                continue;
            const [m, n] = horizontal
                ? child.get_preferred_width(forSize) : child.get_preferred_height(forSize);
            min = Math.max(min, m);
            nat = Math.max(nat, n);
        }
        return [min, nat];
    }

    vfunc_get_preferred_width(container, forHeight) {
        return this._measure(container, forHeight, true);
    }

    vfunc_get_preferred_height(container, forWidth) {
        return this._measure(container, forWidth, false);
    }

    vfunc_allocate(container, box) {
        super.vfunc_allocate(container, box);
        const width = box.get_width();
        const height = box.get_height();
        for (const child of container.get_children()) {
            if (!child._unity7Place)
                continue;
            const [x, y, w, h] = child._unity7Place(width, height);
            const childBox = new Clutter.ActorBox();
            childBox.set_origin(x, y);
            childBox.set_size(w, h);
            child.allocate(childBox);
        }
    }
});

function decoActor(place, name) {
    const actor = new St.Widget({name, reactive: false});
    actor._unity7Place = place;
    return actor;
}

// ---------------------------------------------------------------------------
// Art: textures and the layers of one launcher icon

class LauncherArt {
    constructor(assetsDir) {
        const path = name => assetsDir.get_child(name).get_path();
        this.back = Texture.load(path('launcher_icon_back_54.svg'), TILE_SIZE);
        this.edge = Texture.load(path('launcher_icon_edge_54.svg'), TILE_SIZE);
        this.shine = Texture.load(path('launcher_icon_shine_54.svg'), TILE_SIZE);
        this.shadow = Texture.load(path('launcher_icon_shadow_62.svg'), GLOW_SIZE);
        this.glow = Texture.load(path('launcher_icon_glow_62.png'), GLOW_SIZE);
        this.bfbPixbuf = GdkPixbuf.Pixbuf.new_from_file_at_size(path('launcher_bfb.png'), 48, 48);
        const markerTexture = name => Texture.load(path(name), MARKER_SIZE);
        this.markers = {
            arrow: markerTexture('launcher_arrow_ltr_19.svg'),
            outline: markerTexture('launcher_arrow_outline_ltr_19.svg'),
            pip: markerTexture('launcher_pip_ltr_19.svg'),
            active: markerTexture('launcher_arrow_rtl_19.svg'),
        };
        this._cache = new Map();
    }

    // IconRenderer::RenderIcon() for the normal (not dragged, not keyboard-selected) state.
    layers({tileColor, glowColor, colorifyBackground, backlight, systemItem, glowIntensity}) {
        const key = [tileColor, glowColor, colorifyBackground, backlight, systemItem, glowIntensity]
            .map(v => (Array.isArray(v) ? v.map(c => c.toFixed(4)).join(',') : String(v))).join('|');
        const cached = this._cache.get(key);
        if (cached)
            return cached;

        let bg = tileColor ?? WHITE;
        if (backlight === 0)
            colorifyBackground = true;       // "Colorize tiles without backlight with the launcher colour"
        if (colorifyBackground)
            bg = WHITE;
        const tileColorify = colorifyBackground ? mul(COLORIFY, 0.7) : WHITE;
        if (systemItem) {
            backlight = BACKLIGHT_STRENGTH;
            glowIntensity = 0;
        }
        const offset = (GLOW_SIZE - TILE_SIZE) / 2;

        const under = new Canvas(GLOW_SIZE, GLOW_SIZE);
        // shadow: bkg White, colorify = tile colorify * 0.3, alpha 0.6
        under.draw(this.shadow, 0, 0, mul(mul(tileColorify, 0.3), SHADOW_INTENSITY), SHADOW_INTENSITY);
        let edgeColor = WHITE;
        if (backlight > 0) {
            under.draw(this.back, offset, offset, mul(mul3(tileColorify, bg), backlight), backlight);
            edgeColor = [0, 1, 2].map(i => 1 + (bg[i] - 1) * backlight);
        }
        under.draw(this.edge, offset, offset, edgeColor, 1);

        const over = new Canvas(GLOW_SIZE, GLOW_SIZE);
        over.draw(this.shine, offset, offset, WHITE, 1);
        if (glowIntensity > 0)
            over.draw(this.glow, 0, 0, mul(glowColor ?? WHITE, glowIntensity), glowIntensity);

        const result = {under: under.toContent(), over: over.toContent()};
        if (this._cache.size > 200)
            this._cache.clear();
        this._cache.set(key, result);
        return result;
    }

    marker(name, color) {
        const key = `marker|${name}|${color.join(',')}`;
        let content = this._cache.get(key);
        if (!content) {
            const tex = this.markers[name];
            const canvas = new Canvas(tex.width, tex.height);
            canvas.draw(tex, 0, 0, color, 1);
            content = canvas.toContent();
            this._cache.set(key, content);
        }
        return content;
    }

    bfbContent() {
        if (!this._bfbContent) {
            const canvas = new Canvas(this.bfbPixbuf.get_width(), this.bfbPixbuf.get_height());
            canvas.draw(Texture.fromPixbuf(this.bfbPixbuf), 0, 0, WHITE, 1);
            this._bfbContent = canvas.toContent();
        }
        return this._bfbContent;
    }
}

// ---------------------------------------------------------------------------
// Unity's window rules for the pips

// WindowedLauncherIcon::WindowsOnViewport(): mapped, user-visible windows on the current
// workspace, counted per monitor.
function windowsOnMonitor(app, monitorIndex) {
    const workspace = global.workspace_manager.get_active_workspace();
    let count = 0;
    for (const win of app.get_windows?.() ?? []) {
        if (win.skip_taskbar || win.minimized)
            continue;
        if (!win.located_on_workspace(workspace))
            continue;
        if (win.get_monitor() !== monitorIndex)
            continue;
        count++;
    }
    return count;
}

// Positions (relative to the 48px image box) of Unity's markers, IconRenderer::RenderIndicators()
function placeLeftMarker(dy) {
    const iconX = LAUNCHER_CENTER - 24;
    return (w, h) => [(w - 48) / 2 - iconX, Math.floor(h / 2) + dy - Math.round(MARKER_SIZE / 2), 10, MARKER_SIZE];
}

function placeActiveArrow() {
    const iconX = LAUNCHER_CENTER - 24;
    return (w, h) => [(w - 48) / 2 + LAUNCHER_INNER - 10 - iconX, Math.floor(h / 2) - Math.round(MARKER_SIZE / 2), 10, MARKER_SIZE];
}

function placeGlowBox() {
    return (w, h) => [(w - GLOW_SIZE) / 2, (h - GLOW_SIZE) / 2, GLOW_SIZE, GLOW_SIZE];
}

// ---------------------------------------------------------------------------
// One decorated launcher icon (app, trash, mounted drive or the Ubuntu button)

class IconDecoration {
    constructor(launcher, container, {appIcon = null, kind = 'app'} = {}) {
        this._launcher = launcher;
        this._container = container;
        this._appIcon = appIcon;
        this._kind = kind;
        this._colors = null;

        this._under = decoActor(placeGlowBox(), 'unity7-under');
        this._over = decoActor(placeGlowBox(), 'unity7-over');
        this._pips = [-4, 0, 4].map(dy => decoActor(placeLeftMarker(dy), 'unity7-pip'));
        this._pipPlaces = [-4, -2, 0, 2, 4].reduce((m, dy) => m.set(dy, placeLeftMarker(dy)), new Map());
        this._arrow = decoActor(placeActiveArrow(), 'unity7-active');

        container.layout_manager = new UnityIconLayout();
        container.insert_child_at_index(this._under, 0);
        container.add_child(this._over);
        for (const pip of this._pips)
            container.add_child(pip);
        container.add_child(this._arrow);

        if (appIcon) {
            appIcon.connectObject(
                'notify::running', () => this.update(),
                'notify::focused', () => this.update(),
                'notify::urgent', () => this.update(),
                'notify::windows-count', () => this.update(), this);
            appIcon.icon?._iconBin?.connectObject('notify::child', () => this._watchIcon(), this);
            this._watchIcon();
        }
        container.connectObject('destroy', () => this.destroy(true), this);
        this.update();
    }

    _watchIcon() {
        this._iconActor?.disconnectObject(this);
        this._iconActor = this._appIcon?.icon?.icon ?? null;
        this._iconActor?.connectObject('notify::gicon', () => this.resetColors(), this);
        this.resetColors();
    }

    resetColors() {
        this._colors = null;
        this.update();
    }

    _tileColors() {
        if (!this._colors) {
            const gicon = this._iconActor?.gicon ?? this._appIcon?.app?.get_icon?.() ?? null;
            const pixbuf = pixbufForGicon(gicon, 48);
            this._colors = pixbuf ? colorForIcon(pixbuf) : {background: WHITE, glow: WHITE};
        }
        return this._colors;
    }

    update() {
        if (this._destroyed)
            return;
        try {
            this._update();
        } catch (e) {
            console.error('unity7-look: launcher icon update failed', e);
        }
    }

    _update() {
        const art = this._launcher.art;
        const appIcon = this._appIcon;
        const app = appIcon?.app ?? null;

        let running = false, focused = false, urgent = false, count = 0;
        let colorifyBackground = false;
        let systemItem = false;
        if (this._kind === 'bfb') {
            systemItem = true;
            colorifyBackground = true;
            focused = this._launcher.showAppsActive(this._container);
        } else {
            focused = !!appIcon.focused;
            urgent = !!appIcon.urgent;
            if (this._kind === 'device') {
                colorifyBackground = true;
                running = true;              // a mounted volume counts as running in Unity
            } else if (this._kind === 'trash') {
                colorifyBackground = true;
                running = !!appIcon.running;
            } else {
                running = !!appIcon.running;
            }
            if (running)
                count = windowsOnMonitor(app, appIcon.monitorIndex ?? Main.layoutManager.primaryIndex);
        }

        const colors = systemItem ? {background: WHITE, glow: WHITE} : this._tileColors();
        const layers = art.layers({
            tileColor: colors.background,
            glowColor: colors.glow,
            colorifyBackground,
            backlight: running ? BACKLIGHT_STRENGTH : 0,
            systemItem,
            glowIntensity: urgent ? 1 : 0,
        });
        this._under.set_content(layers.under);
        this._over.set_content(layers.over);

        // pips: 1 window -> arrow, 2 -> two pips, 3+ -> three pips, none here -> outline arrow
        const pipColor = urgent ? SKY_BLUE : LIGHT_GREY;
        let pipSpec = [];
        if (running) {
            if (count === 0)
                pipSpec = [['outline', 0]];
            else if (count === 1)
                pipSpec = [['arrow', 0]];
            else if (count === 2)
                pipSpec = [['pip', -2], ['pip', 2]];
            else
                pipSpec = [['pip', -4], ['pip', 0], ['pip', 4]];
        }
        this._pips.forEach((pip, i) => {
            const spec = pipSpec[i];
            pip.visible = !!spec;
            if (!spec)
                return;
            pip._unity7Place = this._pipPlaces.get(spec[1]);
            pip.set_content(art.marker(spec[0], pipColor));
            pip.queue_relayout();
        });
        this._arrow.visible = focused;
        if (focused)
            this._arrow.set_content(art.marker('active', LIGHT_GREY));
    }

    destroy(containerGone = false) {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._appIcon?.disconnectObject(this);
        this._appIcon?.icon?._iconBin?.disconnectObject(this);
        this._iconActor?.disconnectObject(this);
        this._container?.disconnectObject(this);
        if (!containerGone) {
            for (const actor of [this._under, this._over, ...this._pips, this._arrow])
                actor.destroy();
            this._container.layout_manager = new Clutter.BinLayout();
        }
        this._launcher.forget(this);
    }
}

// ---------------------------------------------------------------------------

export class UnityLauncher {
    constructor(extension) {
        this._extension = extension;
        this._decorations = new Set();
        this._docks = new Map();
    }

    get art() {
        if (!this._art)
            this._art = new LauncherArt(this._extension.dir.get_child('assets'));
        return this._art;
    }

    enable() {
        this._enabled = true;
        Main.extensionManager.connectObject('extension-state-changed', (manager, ext) => {
            if (ext.uuid === DTD_UUID)
                this._attachDashToDock();
        }, this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._queueRefresh(), this);
        global.display.connectObject(
            'window-entered-monitor', () => this._queueRefresh(),
            'window-left-monitor', () => this._queueRefresh(),
            'window-created', () => this._queueRefresh(), this);
        global.window_manager.connectObject(
            'minimize', () => this._queueRefresh(),
            'unminimize', () => this._queueRefresh(), this);
        St.TextureCache.get_default().connectObject('icon-theme-changed', () => {
            for (const deco of this._decorations)
                deco.resetColors();
        }, this);
        this._attachDashToDock();
    }

    disable() {
        this._enabled = false;
        Main.extensionManager.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        global.display.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        St.TextureCache.get_default().disconnectObject(this);
        if (this._refreshId) {
            GLib.source_remove(this._refreshId);
            this._refreshId = 0;
        }
        this._detachDashToDock();
        this._art = null;
    }

    forget(deco) {
        this._decorations.delete(deco);
    }

    showAppsActive(container) {
        for (const state of this._docks.values()) {
            if (state.bfbBox === container)
                return !!state.dash?._showAppsIcon?.toggleButton?.checked;
        }
        return false;
    }

    async _attachDashToDock() {
        const ext = Main.extensionManager.lookup(DTD_UUID);
        if (!ext || ext.state !== ExtensionState.ACTIVE) {
            this._detachDashToDock();
            return;
        }
        if (this._dockManager)
            return;
        try {
            const docking = await import(ext.dir.get_child('docking.js').get_uri());
            if (!this._enabled || this._dockManager)
                return;
            const manager = docking.DockManager.getDefault();
            if (!manager)
                return;
            this._dockManager = manager;
            this._dockSignals = [
                manager.connect('docks-ready', () => this._decorateDocks()),
                manager.connect('docks-destroyed', () => this._forgetDocks()),
            ];
            this._decorateDocks();
        } catch (e) {
            console.error('unity7-look: could not attach to Dash to Dock; launcher art stays off', e);
        }
    }

    _detachDashToDock() {
        if (this._dockManager && this._dockSignals) {
            for (const id of this._dockSignals) {
                try {
                    this._dockManager.disconnect(id);
                } catch (e) {}
            }
        }
        this._dockSignals = null;
        this._dockManager = null;
        this._forgetDocks(true);
    }

    _forgetDocks(undo = false) {
        for (const deco of [...this._decorations])
            deco.destroy(!undo);
        this._decorations.clear();
        for (const [dock, state] of this._docks) {
            for (const [obj] of state.signals)
                obj.disconnectObject?.(this);
            if (undo)
                this._undecorateDock(dock, state);
        }
        this._docks.clear();
    }

    _decorateDocks() {
        if (!this._enabled || !this._dockManager)
            return;
        this._forgetDocks(true);
        for (const dock of this._dockManager._allDocks ?? []) {
            try {
                this._decorateDock(dock);
            } catch (e) {
                console.error('unity7-look: could not decorate a dock', e);
            }
        }
    }

    _decorateDock(dock) {
        const dash = dock.dash;
        if (!dash?._box)
            return;
        const state = {dash, signals: [], bfbBox: null};
        this._docks.set(dock, state);

        dock.add_style_class_name('unity7-launcher');
        dash.add_style_class_name('unity7-dash');
        // Unity keeps the Trash at the bottom: let the icon list fill the launcher height
        // (Dash to Dock top-aligns it) so the Trash item can take the remaining space.
        state.boxYAlign = dash._box.y_align;
        state.scrollYAlign = dash._scrollView?.y_align;
        for (const actor of [dash._box, dash._scrollView]) {
            if (!actor)
                continue;
            actor.y_align = Clutter.ActorAlign.FILL;
            actor.connectObject('notify::y-align', () => {
                if (actor.y_align !== Clutter.ActorAlign.FILL)
                    actor.y_align = Clutter.ActorAlign.FILL;
            }, this);
            state.signals.push([actor]);
        }

        // Launcher.cpp: 1px white line at 15% on the right edge and an 8px shadow under
        // the panel, drawn over the icons.
        const overlay = new St.DrawingArea({reactive: false, x_expand: true, y_expand: true});
        overlay.connect('repaint', area => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            const inner = Math.max(0, w - 1);
            cr.setSourceRGBA(1, 1, 1, SIDE_LINE_ALPHA);
            cr.rectangle(inner, 0, 1, h);
            cr.fill();
            const pattern = new Cairo.LinearGradient(0, 0, 0, TOP_SHADOW_HEIGHT);
            pattern.addColorStopRGBA(0, 0, 0, 0, TOP_SHADOW_ALPHA);
            pattern.addColorStopRGBA(1, 0, 0, 0, 0);
            cr.setSource(pattern);
            cr.rectangle(0, 0, inner, TOP_SHADOW_HEIGHT);
            cr.fill();
            cr.$dispose();
        });
        dash.add_child(overlay);
        state.overlay = overlay;

        const decorateItem = item => {
            try {
                // Items inherit "expand" from GNOME's icon inside them; only the Trash may
                // take the free height (to sit at the bottom), every other item stays compact.
                item.y_expand = !!item.child?.app?.isTrash;
                this._decorateItem(item);
            } catch (e) {
                console.error('unity7-look: could not decorate a launcher icon', e);
            }
        };
        for (const item of dash._box.get_children())
            decorateItem(item);
        dash._box.connectObject('child-added', (box, item) => decorateItem(item), this);
        state.signals.push([dash._box]);

        // Ubuntu button (Show Applications)
        const showApps = dash._showAppsIcon;
        if (showApps?.icon?.createIcon) {
            const baseIcon = showApps.icon;
            showApps.add_style_class_name('unity7-item');
            state.showApps = showApps;
            state.baseIcon = baseIcon;
            state.originalCreateIcon = baseIcon.createIcon;
            baseIcon.createIcon = size => this._createBfb(state, size);
            baseIcon._createIconTexture(baseIcon.iconSize);
            showApps.toggleButton?.connectObject('notify::checked', () => state.bfbDeco?.update(), this);
            state.signals.push([showApps.toggleButton]);
        }
    }

    _createBfb(state, size) {
        // keep Dash to Dock's own icon alive (it refers to it) but invisible
        const original = state.originalCreateIcon(size);
        original.opacity = 0;
        const box = new St.Widget({width: size, height: size, reactive: false});
        box.add_child(original);
        const image = new St.Widget({width: 48, height: 48, reactive: false});
        image.set_content(this.art.bfbContent());
        box.add_child(image);
        state.bfbBox = box;
        state.bfbDeco?.destroy(true);
        state.bfbDeco = new IconDecoration(this, box, {kind: 'bfb'});
        this._decorations.add(state.bfbDeco);
        return box;
    }

    _decorateItem(item) {
        const appIcon = item.child;
        if (!appIcon?.app || !appIcon._iconContainer || appIcon._unity7Decorated)
            return;
        let kind = 'app';
        if (appIcon.app.isTrash)
            kind = 'trash';
        else if (appIcon.app.location)
            kind = 'device';
        appIcon._unity7Decorated = true;
        item.add_style_class_name('unity7-item');
        if (kind === 'trash') {
            // Unity keeps the Trash at the bottom of the launcher
            item.add_style_class_name('unity7-trash');
            item.y_expand = true;
            appIcon.y_align = Clutter.ActorAlign.END;
        }
        const deco = new IconDecoration(this, appIcon._iconContainer, {appIcon, kind});
        deco._item = item;
        this._decorations.add(deco);
    }

    _undecorateDock(dock, state) {
        try {
            for (const deco of [...this._decorations])
                deco.destroy();
            if (state.baseIcon && state.originalCreateIcon) {
                state.baseIcon.createIcon = state.originalCreateIcon;
                state.baseIcon._createIconTexture(state.baseIcon.iconSize);
            }
            state.showApps?.remove_style_class_name('unity7-item');
            state.overlay?.destroy();
            for (const item of state.dash?._box?.get_children() ?? []) {
                item.remove_style_class_name('unity7-item');
                if (item.has_style_class_name('unity7-trash')) {
                    item.remove_style_class_name('unity7-trash');
                    item.y_expand = false;
                    if (item.child)
                        item.child.y_align = Clutter.ActorAlign.FILL;
                }
                if (item.child)
                    delete item.child._unity7Decorated;
            }
            if (state.dash?._box && state.boxYAlign !== undefined)
                state.dash._box.y_align = state.boxYAlign;
            if (state.dash?._scrollView && state.scrollYAlign !== undefined)
                state.dash._scrollView.y_align = state.scrollYAlign;
            state.dash?.remove_style_class_name('unity7-dash');
            dock.remove_style_class_name('unity7-launcher');
        } catch (e) {
            console.error('unity7-look: could not fully restore a dock', e);
        }
    }

    _queueRefresh() {
        if (this._refreshId)
            return;
        this._refreshId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._refreshId = 0;
            for (const deco of this._decorations)
                deco.update();
            return GLib.SOURCE_REMOVE;
        });
    }
}
