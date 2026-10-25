// Unity 7 Look: Ubuntu 16.04's Unity 7 panel and launcher look for GNOME Shell 48.
//
// The panel part gives the top bar Unity's window title, clock position, keyboard,
// Bluetooth and session icons. The launcher part draws Unity's original launcher art
// (tiles, edge, shine, glow, pips and arrows) on Dash to Dock's icons. Each part
// starts on its own: if one fails, it is switched off and the other keeps working,
// and nothing here ever changes GNOME's or Dash to Dock's own code.

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {UnityPanel} from './panel.js';
import {UnityLauncher} from './launcher.js';

export default class Unity7LookExtension extends Extension {
    enable() {
        this._parts = [];
        for (const Part of [UnityPanel, UnityLauncher]) {
            const part = new Part(this);
            try {
                part.enable();
                this._parts.push(part);
            } catch (e) {
                console.error(`unity7-look: ${Part.name} failed to start and stays off`, e);
                try {
                    part.disable();
                } catch (e2) {
                    console.error(`unity7-look: ${Part.name} cleanup failed`, e2);
                }
            }
        }
    }

    disable() {
        for (const part of (this._parts ?? []).reverse()) {
            try {
                part.disable();
            } catch (e) {
                console.error(`unity7-look: ${part.constructor.name} failed to stop cleanly`, e);
            }
        }
        this._parts = null;
    }
}
