"""Draws Farlap's own mark: an open running lap with a marker further out.

Run from the mobile folder: python scripts/make_icons.py
"""
import math
from PIL import Image, ImageDraw

PLUM, MINT, WHITE = (74, 34, 96, 255), (79, 214, 176, 255), (255, 255, 255, 255)
S = 4  # drawn large, then reduced, for smooth edges


def mark(size: int, scale: float, lap, dot) -> Image.Image:
    """The mark on a transparent square. `scale` is its width as a share of the square."""
    n = size * S
    im = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    w = n * scale
    cx, cy = n * 0.5 - w * 0.087, n * 0.5
    pen = w * 0.135
    half, r = w * 0.17, w * 0.27  # a stadium-shaped track, tilted
    tilt = math.radians(-32)

    def place(x: float, y: float):
        return (cx + x * math.cos(tilt) - y * math.sin(tilt), cy + x * math.sin(tilt) + y * math.cos(tilt))

    pts = []
    # The lap starts part-way along the lower straight and stops short of closing.
    pts += [(x, r) for x in (half * 0.35, 0, -half)]
    pts += [(-half + r * math.cos(a), r * math.sin(a)) for a in (math.radians(90 + i * 3) for i in range(61))]
    pts += [(x, -r) for x in (-half, 0, half)]
    pts += [(half + r * math.cos(a), r * math.sin(a)) for a in (math.radians(-90 + i * 3) for i in range(36))]
    line = [place(*p) for p in pts]
    d.line(line, fill=lap, width=round(pen), joint="curve")
    for x, y in line:
        d.ellipse((x - pen / 2, y - pen / 2, x + pen / 2, y + pen / 2), fill=lap)
    x, y = place(half + r * 1.02, r * 1.12)
    k = pen * 0.86
    d.ellipse((x - k, y - k, x + k, y + k), fill=dot)
    return im.resize((size, size), Image.LANCZOS)


def on(bg, im: Image.Image) -> Image.Image:
    base = Image.new("RGBA", im.size, bg)
    base.alpha_composite(im)
    return base


on(PLUM, mark(1024, 0.74, WHITE, MINT)).convert("RGB").save("assets/icon.png")
# Android crops adaptive icons, so the mark stays inside the safe middle.
mark(1024, 0.50, WHITE, MINT).save("assets/android-icon-foreground.png")
mark(1024, 0.50, WHITE, WHITE).save("assets/android-icon-monochrome.png")
mark(1024, 0.86, WHITE, MINT).save("assets/splash-icon.png")
mark(96, 0.96, WHITE, WHITE).save("assets/notification-icon.png")
on(PLUM, mark(48, 0.84, WHITE, MINT)).save("assets/favicon.png")
