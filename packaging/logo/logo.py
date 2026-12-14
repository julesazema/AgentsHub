"""AgentsHub logo: stacked terminal windows with an amber "needs you" dot.

Writes icon.svg (the app icon) and tray.svg / tray-alert.svg (light, symbolic,
for the top bar) next to this file. ./build.sh renders them into the app's icons.
"""
import os

os.chdir(os.path.dirname(os.path.abspath(__file__)))
G = 18  # transparent gap between layers, in 512 units
def win(x, y, extra=0, w=352, h=290, rx=44):
    return f'<rect x="{x-extra}" y="{y-extra}" width="{w+2*extra}" height="{h+2*extra}" rx="{rx+extra}"/>'
F, M, B = (40, 124), (80, 82), (120, 40)
DOT = (404, 402, 60)
GRAD = '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f8cff"/><stop offset="1" stop-color="#7b4dff"/></linearGradient>'
PROMPT_P = 'M112 220 l70 56 -70 56'
PROMPT_U = '<rect x="212" y="316" width="112" height="34" rx="17"/>'

def icon(dot=True):
    dot_cut = f'<circle cx="{DOT[0]}" cy="{DOT[1]}" r="{DOT[2]+G}" fill="#000"/>' if dot else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>{GRAD}
<mask id="mb"><rect width="512" height="512" fill="#fff"/><g fill="#000">{win(*M, G)}</g></mask>
<mask id="mm"><rect width="512" height="512" fill="#fff"/><g fill="#000">{win(*F, G)}</g>{dot_cut}</mask>
<mask id="mf"><rect width="512" height="512" fill="#fff"/>{dot_cut}</mask></defs>
<g fill="#7b4dff" opacity=".38" mask="url(#mb)">{win(*B)}</g>
<g fill="#6466ff" opacity=".7" mask="url(#mm)">{win(*M)}</g>
<g fill="url(#g)" mask="url(#mf)">{win(*F)}</g>
<path d="{PROMPT_P}" fill="none" stroke="#fff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
<g fill="#fff">{PROMPT_U}</g>
{f'<circle cx="{DOT[0]}" cy="{DOT[1]}" r="{DOT[2]}" fill="#fbbf24"/>' if dot else ''}</svg>'''

def tray(alert):
    # Symbolic: one light colour, the prompt cut out; a single back layer.
    c = "#e8e8ec"
    dot_cut = f'<circle cx="{DOT[0]}" cy="{DOT[1]}" r="{DOT[2]+28}" fill="#000"/>' if alert else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>
<mask id="mm"><rect width="512" height="512" fill="#fff"/><g fill="#000">{win(40,124,28)}</g>{dot_cut}</mask>
<mask id="mf"><rect width="512" height="512" fill="#fff"/>
<path d="{PROMPT_P}" fill="none" stroke="#000" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
<g fill="#000"><rect x="208" y="312" width="120" height="44" rx="22"/></g>{dot_cut}</mask></defs>
<g fill="{c}" mask="url(#mm)">{win(100,62)}</g>
<g fill="{c}" mask="url(#mf)">{win(40,124)}</g>
{f'<circle cx="{DOT[0]}" cy="{DOT[1]}" r="{DOT[2]+12}" fill="#fbbf24"/>' if alert else ''}</svg>'''

open("icon.svg", "w").write(icon())
open("tray.svg", "w").write(tray(False))
open("tray-alert.svg", "w").write(tray(True))
