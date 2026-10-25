// Automation script for take.sh: in a headless gnome-shell, opens Files and Terminal and takes
// the README screenshots into $SHOT_DIR.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

const OUT = GLib.getenv('SHOT_DIR');

function log(msg) {
    console.log(`SHOOT: ${msg}`);
}

async function shot(name) {
    await Scripting.waitLeisure();
    const file = Gio.File.new_for_path(`${OUT}/${name}.png`);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Shell.Screenshot().screenshot(false, stream);
    stream.close(null);
    log(`saved ${name}`);
}

function windowsOf(id) {
    return global.get_window_actors().map(a => a.meta_window)
        .filter(w => Shell.WindowTracker.get_default().get_window_app(w)?.get_id() === id);
}

async function launch(id, waitMs = 4000) {
    const app = Shell.AppSystem.get_default().lookup_app(id);
    if (!app) {
        log(`no app ${id}`);
        return null;
    }
    app.activate();
    for (let i = 0; i < waitMs / 250; i++) {
        await Scripting.sleep(250);
        const wins = windowsOf(id);
        if (wins.length) {
            await Scripting.sleep(1500);
            return wins[0];
        }
    }
    log(`no window for ${id}`);
    return null;
}

async function launchCommand(id, cmd, waitMs = 6000) {
    Gio.AppInfo.create_from_commandline(cmd, null, Gio.AppInfoCreateFlags.NONE)
        .launch([], global.create_app_launch_context(0, -1));
    for (let i = 0; i < waitMs / 250; i++) {
        await Scripting.sleep(250);
        const wins = windowsOf(id);
        if (wins.length) {
            await Scripting.sleep(1500);
            return wins[0];
        }
    }
    log(`no window for ${id}`);
    return null;
}

export async function run() {
    try {
        await Scripting.sleep(4000);
        if (Main.overview.visible)
            Main.overview.hide();
        await Scripting.sleep(1500);
        log(`extensions: ${[...Main.extensionManager._extensions.values()].map(e => `${e.uuid}=${e.state}`).join(' ')}`);
        await shot('01-desktop');

        const files = await launch('org.gnome.Nautilus.desktop');
        if (files)
            files.move_resize_frame(false, 150, 90, 1040, 660);
        const term = await launchCommand('org.gnome.Terminal.desktop',
            "gnome-terminal -- bash -c 'ls --color=always; echo; exec bash'");
        if (term)
            term.move_resize_frame(false, 1010, 430, 820, 500);
        await Scripting.sleep(1500);
        await shot('02-windows');

        if (files) {
            files.activate(global.get_current_time());
            files.maximize(Meta.MaximizeFlags.BOTH);
            await Scripting.sleep(1500);
            await shot('03-maximized');
        }

        Main.overview.show();
        await Scripting.sleep(2000);
        await shot('04-overview');
        Main.overview.hide();
        await Scripting.sleep(1000);
    } catch (e) {
        log(`failed: ${e}\n${e.stack}`);
    }
}
