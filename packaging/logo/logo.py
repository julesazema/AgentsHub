"""Pastre logo: the shepherd's crook, dark on the app's blue.

The amber dot ("a session waits for you") is never on the app icon: only on the
tray icon, while a session waits.

Writes next to this file:
- icon.svg: the app icon (a rounded tile, transparent corners);
- tray.svg, tray-alert.svg: the top bar's icon, one light colour, idle and waiting;
- touch.svg: the phone's Home Screen icon (square, the system rounds it);
- maskable.svg: Android's adaptive icon (the crook inside the safe circle);
- badge.svg: Android's notification badge (white silhouette).
./build.sh renders them into the app's and the phone's icons.
"""
import os

os.chdir(os.path.dirname(os.path.abspath(__file__)))
BLUE, INK, AMBER, LIGHT = "#7aa2f7", "#0f1117", "#e0af68", "#e8e8ec"

# The crook, centred on (256, 256) of a 512 box: staff, hook, the hook's end.
CROOK = "M196 395 V181 A64 64 0 0 1 324 181 V241"
# Bolder and larger for the tray, where it is drawn 22 px tall.
TRAY_CROOK = "M156 470 V200 A100 100 0 0 1 356 200 V276"
DOT = (404, 404, 74)


def crook(d, colour, width, scale=1.0):
    path = f'<path d="{d}" fill="none" stroke="{colour}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>'
    if scale == 1.0:
        return path
    return f'<g transform="translate(256 256) scale({scale}) translate(-256 -256)">{path}</g>'


def svg(body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">{body}</svg>\n'


def icon():
    # A margin round the tile, like the other apps' icons in a menu or a dock.
    return svg(f'<rect x="24" y="24" width="464" height="464" rx="104" fill="{BLUE}"/>' + crook(CROOK, INK, 42, 0.92))


def tray(alert):
    if not alert:
        return svg(crook(TRAY_CROOK, LIGHT, 64))
    x, y, r = DOT
    # The dot cuts a gap in the crook, so it reads on any bar colour.
    return svg(
        f'<defs><mask id="m"><rect width="512" height="512" fill="#fff"/>'
        f'<circle cx="{x}" cy="{y}" r="{r + 26}" fill="#000"/></mask></defs>'
        f'<g mask="url(#m)">{crook(TRAY_CROOK, LIGHT, 64)}</g>'
        f'<circle cx="{x}" cy="{y}" r="{r}" fill="{AMBER}"/>'
    )


def touch():
    return svg(f'<rect width="512" height="512" fill="{BLUE}"/>' + crook(CROOK, INK, 42, 0.92))


def maskable():
    # Safe zone: the circle of 80 % of the width.
    return svg(f'<rect width="512" height="512" fill="{BLUE}"/>' + crook(CROOK, INK, 42, 0.78))


def badge():
    return svg(crook(TRAY_CROOK, "#fff", 64))


for name, text in [("icon", icon()), ("tray", tray(False)), ("tray-alert", tray(True)),
                   ("touch", touch()), ("maskable", maskable()), ("badge", badge())]:
    open(f"{name}.svg", "w").write(text)
