#!/usr/bin/env python3
"""Génère les SVG de la charte (logos, favicon, image de partage) avec le texte converti en tracés,
pour qu'ils s'affichent identiquement sans police installée.
Outil de développement uniquement (pip install fonttools brotli) : le dépôt livre les SVG produits.
Usage : python3 brand/tools/generate.py   (depuis la racine du dépôt)"""
import os, sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
FONT = os.path.join(ROOT, "public", "fonts", "inter-latin-wght-normal.woff2")
OUT = os.path.join(ROOT, "brand")
SITE_IMG = os.path.join(ROOT, "site", "img")

# Couleurs : voir brand/palette.json
SAGE = "#2f6b4f"; SAGE_LIGHT = "#8fc4a4"; SAGE_TINT = "#e4ece6"
INK = "#1f1f1d"; INK_DARK = "#161615"; PAPER = "#ffffff"; PAPER_DARK_TEXT = "#ecebe8"

_cache = {}
def font(w):
    if w not in _cache:
        _cache[w] = instancer.instantiateVariableFont(TTFont(FONT), {"wght": w})
    return _cache[w]

def fmt(v):
    return ("%.2f" % v).rstrip("0").rstrip(".")

def text_path(s, wght, size, x, y, track_em=-0.02):
    """Retourne (d, largeur) : tracé SVG du texte, ligne de base en y, taille en px."""
    f = font(wght); gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f["head"].unitsPerEm
    k = size / upm; cur = 0; parts = []
    for ch in s:
        g = cmap[ord(ch)]
        pen = SVGPathPen(gs, fmt)
        gs[g].draw(TransformPen(pen, (k, 0, 0, -k, x + cur * k, y)))
        parts.append(pen.getCommands())
        cur += gs[g].width + track_em * upm
    return " ".join(p for p in parts if p), (cur - track_em * upm) * k

def write(path, s):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w", encoding="utf-8").write(s)

# Monogramme : un « R » tracé au trait dans un carré arrondi 48 x 48.
R_STROKE = "M16 36V12h10.5a6.6 6.6 0 0 1 0 13.2H16M26.5 25.2L33.5 36"
def monogram(bg, fg, mono=None):
    if mono:  # une seule couleur : le R est évidé (masque)
        return (f'<mask id="m"><rect width="48" height="48" fill="#fff"/><path d="{R_STROKE}" fill="none" stroke="#000" '
                f'stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/></mask>'
                f'<rect width="48" height="48" rx="11" fill="{mono}" mask="url(#m)"/>')
    return (f'<rect width="48" height="48" rx="11" fill="{bg}"/><path d="{R_STROKE}" fill="none" stroke="{fg}" '
            f'stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>')

def svg(w, h, body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="t">'
            f'<title id="t">{title}</title>{body}</svg>\n')

variants = {  # nom : (fond monogramme, trait R, couleur logotype, mono)
    "": (SAGE, PAPER, INK, None),
    "-dark": (SAGE_LIGHT, INK_DARK, PAPER_DARK_TEXT, None),
    "-mono": (None, None, INK, INK),
    "-mono-white": (None, None, "#ffffff", "#ffffff"),
}
d, w = text_path("Rdvisio", 600, 31, 62, 35.7)
width = round(62 + w + 2)
for suf, (bg, fg, tc, mono) in variants.items():
    write(f"{OUT}/logo{suf}.svg", svg(width, 48, monogram(bg, fg, mono) + f'<path d="{d}" fill="{tc}"/>', "Rdvisio"))
    write(f"{OUT}/monogram{suf}.svg", svg(48, 48, monogram(bg, fg, mono), "Rdvisio"))

# Favicon : trait plus épais pour rester lisible à 16 px.
fav = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="11" fill="%s"/>'
       '<path d="%s" fill="none" stroke="#fff" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round"/></svg>\n' % (SAGE, R_STROKE))
write(f"{OUT}/favicon.svg", fav)

# Image de partage 1200 x 630.
def og(lines, foot, fname, alt):
    body = f'<rect width="1200" height="630" fill="{INK_DARK}"/>'
    body += f'<g transform="translate(80 76) scale(1.25)">{monogram(SAGE_LIGHT, INK_DARK)}</g>'
    d1, _ = text_path("Rdvisio", 600, 44, 160, 128)
    body += f'<path d="{d1}" fill="{PAPER_DARK_TEXT}"/>'
    y = 330
    for ln in lines:
        dd, _ = text_path(ln, 600, 84, 80, y, -0.025)
        body += f'<path d="{dd}" fill="{PAPER_DARK_TEXT}"/>'; y += 104
    df, _ = text_path(foot, 500, 30, 80, 560)
    body += f'<path d="{df}" fill="{SAGE_LIGHT}"/>'
    write(fname, svg(1200, 630, body, alt))
og(["Vos rendez-vous,", "sur votre serveur."], "Open source, AGPL-3.0 · sylvaiinn.github.io/rdvisio", f"{OUT}/share.svg", "Rdvisio : vos rendez-vous, sur votre serveur")
og(["Your appointments,", "on your own server."], "Open source, AGPL-3.0 · sylvaiinn.github.io/rdvisio", f"{OUT}/share-en.svg", "Rdvisio: your appointments, on your own server")
print("ok")
