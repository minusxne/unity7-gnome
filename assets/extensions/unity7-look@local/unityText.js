// Text drawn the way GTK 3 drew labels on Unity 7's panel with Ambiance 16.04
// (".unity-panel { text-shadow: 1px 0 #333, -1px 0 #333, 0 1px #333, 0 -1px #333; }"):
// four 1px shadow copies first, then the text. Colours come from stylesheet.css.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

const SHADOWS = [
    ['right', 1, 0],
    ['left', -1, 0],
    ['down', 0, 1],
    ['up', 0, -1],
];

export const UnityText = GObject.registerClass(
class UnityText extends St.Widget {
    _init(params = {}) {
        super._init({reactive: false, ...params});

        this._labels = [];
        for (const [name, dx, dy] of SHADOWS) {
            const label = new St.Label({style_class: `unity7-text-shadow unity7-text-shadow-${name}`});
            label._unity7Offset = [dx, dy];
            this._labels.push(label);
        }
        this._main = new St.Label({style_class: 'unity7-text'});
        this._main._unity7Offset = [0, 0];
        this._labels.push(this._main);

        for (const label of this._labels) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            label.clutter_text.line_wrap = false;
            this.add_child(label);
        }
    }

    set text(text) {
        for (const label of this._labels)
            label.text = text ?? '';
    }

    get text() {
        return this._main.text;
    }

    get naturalTextWidth() {
        return this._main.get_preferred_width(-1)[1];
    }

    vfunc_get_preferred_width(forHeight) {
        const [min, nat] = this._main.get_preferred_width(forHeight);
        return [min, nat];
    }

    vfunc_get_preferred_height(forWidth) {
        const [min, nat] = this._main.get_preferred_height(forWidth);
        return [min, nat];
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const height = box.get_height();
        const [, natWidth] = this._main.get_preferred_width(-1);
        const [, natHeight] = this._main.get_preferred_height(-1);
        // Unity: y = (panel height - text height) / 2, integer division
        const y = Math.floor((height - natHeight) / 2);
        for (const label of this._labels) {
            const [dx, dy] = label._unity7Offset;
            const child = new Clutter.ActorBox();
            child.set_origin(dx, y + dy);
            child.set_size(natWidth, natHeight);
            label.allocate(child);
        }
    }
});
