"""Draws the app icon (two overlapping portfolios) and writes every Android size."""
import pathlib
from PIL import Image, ImageDraw
ROOT = pathlib.Path(__file__).parent.parent
RES = ROOT / "android/app/src/main/res"
BG = (11, 110, 117, 255)

def mark(size, scale):
    S = size * 4
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    r, cy, dx = S * scale * 0.30, S / 2, S * scale * 0.17
    layers = []
    for cx, color in ((S / 2 - dx, (255, 255, 255, 150)), (S / 2 + dx, (255, 201, 92, 190))):
        layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(layer).ellipse([cx - r, cy - r, cx + r, cy + r], fill=color)
        out = Image.alpha_composite(out, layer)
    return out.resize((size, size), Image.LANCZOS)

def solid(size, scale=0.95, shape=None):
    im = Image.new("RGBA", (size, size), BG)
    im.alpha_composite(mark(size, scale))
    if shape:
        m = Image.new("L", (size * 4, size * 4), 0)
        d = ImageDraw.Draw(m)
        box = [0, 0, size * 4 - 1, size * 4 - 1]
        d.ellipse(box, fill=255) if shape == "round" else d.rounded_rectangle(box, radius=size * 0.8, fill=255)
        im.putalpha(m.resize((size, size), Image.LANCZOS))
    return im

for name, k in dict(mdpi=1, hdpi=1.5, xhdpi=2, xxhdpi=3, xxxhdpi=4).items():
    d = RES / f"mipmap-{name}"
    solid(int(48 * k), shape="square").save(d / "ic_launcher.png")
    solid(int(48 * k), shape="round").save(d / "ic_launcher_round.png")
    mark(int(108 * k), 0.68).save(d / "ic_launcher_foreground.png")
for f in RES.glob("drawable*/splash.png"):
    w, h = Image.open(f).size
    im = Image.new("RGBA", (w, h), BG)
    m = min(w, h) // 3
    im.alpha_composite(mark(m, 1.0), ((w - m) // 2, (h - m) // 2))
    im.convert("RGB").save(f)
(RES / "values/ic_launcher_background.xml").write_text('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B6E75</color>\n</resources>\n')
solid(512).convert("RGB").save(ROOT / "store/play-icon-512.png")
fg = Image.new("RGBA", (1024, 500), BG)
fg.alpha_composite(mark(420, 1.0), (40, 40))
d = ImageDraw.Draw(fg)
from PIL import ImageFont
font = lambda s, b: ImageFont.truetype(f"/usr/share/fonts/truetype/dejavu/DejaVuSans{'-Bold' if b else ''}.ttf", s)
try:
    d.text((490, 175), "Fund Holdings\nCompare", font=font(52, True), fill="white", spacing=10)
    d.text((490, 320), "See which stocks your funds share", font=font(25, False), fill="white")
    fg.convert("RGB").save(ROOT / "store/feature-graphic-1024x500.png")
except OSError:
    print("Fonts not found; feature graphic skipped")
