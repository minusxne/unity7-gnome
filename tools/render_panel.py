# Render Unity 7's panel pieces exactly the way Unity did: gtk_render_background/frame
# on a style context with Unity's widget path, using the full 16.04 Ambiance gtk-3.0 CSS.
import sys, gi
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk, Gdk
import cairo

amb, out = sys.argv[1], sys.argv[2]
prov = Gtk.CssProvider()
errors = []
prov.connect('parsing-error', lambda p, sec, err: errors.append(err.message))
try:
    prov.load_from_path(amb + '/gtk-3.0/gtk.css')
except Exception as e:
    pass  # GTK keeps every rule it could parse; old-syntax warnings are expected


def ctx_for(item):
    path = Gtk.WidgetPath()
    path.append_type(Gtk.Widget)
    if item == 'title':
        path.append_type(Gtk.Widget)
    else:
        path.append_type(Gtk.MenuBar)
        path.append_type(Gtk.MenuItem)
    path.iter_set_name(-1, 'UnityPanelWidget')
    c = Gtk.StyleContext()
    c.set_path(path)
    for cls in ('background', 'gnome-panel-menu-bar', 'unity-panel'):
        c.add_class(cls)
    if item != 'title':
        c.add_class('menubar'); c.add_class('menuitem')
    c.set_screen(Gdk.Screen.get_default())
    return c

def render(ctx, w, h, fname, state=Gtk.StateFlags.NORMAL):
    ctx.set_state(state)
    s = cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h)
    cr = cairo.Context(s)
    Gtk.render_background(ctx, cr, 0, 0, w, h)
    Gtk.render_frame(ctx, cr, 0, 0, w, h)
    s.write_to_png(fname)
    return s

t = ctx_for('title')
render(t, 4096, 24, out + '/panel-bg.png')
it = ctx_for('item')
render(it, 32, 24, out + '/panel-item-active-ref.png', Gtk.StateFlags.PRELIGHT)

def rgba(c): return '#%02x%02x%02x/%.3f' % (round(c.red*255), round(c.green*255), round(c.blue*255), c.alpha)
for name, ctx, st in (('title', t, Gtk.StateFlags.NORMAL), ('item', it, Gtk.StateFlags.NORMAL), ('item-hover', it, Gtk.StateFlags.PRELIGHT)):
    ctx.set_state(st)
    print(name, 'fg', rgba(ctx.get_color(st)), 'font', ctx.get_font(st).to_string())

# Colours used by the 16.04 rules (resolved by GTK's own shade())
cp = Gtk.CssProvider()
names = {'s070': 'shade(#3c3b37, 0.7)', 's104': 'shade(#3c3b37, 1.04)', 's105': 'shade(#3c3b37, 1.05)',
         's111': 'shade(#3c3b37, 1.11)', 's138': 'shade(#3c3b37, 1.38)', 's150': 'shade(#3c3b37, 1.5)',
         's160': 'shade(#3c3b37, 1.6)', 's180': 'shade(#3c3b37, 1.8)', 'fg110': 'shade(#dfdbd2, 1.1)',
         's060': 'shade(#3c3b37, 0.6)', 'bd092': 'shade(#474642, 0.92)', 'bg070': 'shade(#f2f1f0, 0.7)'}
cp.load_from_data(''.join('@define-color %s %s;\n' % kv for kv in names.items()).encode())
c = Gtk.StyleContext(); c.add_provider(cp, 800)
for k in names:
    ok, col = c.lookup_color(k)
    print(f'{k:6s} {names[k]:24s} -> {rgba(col)}')
