"""Draws the 19 Banderas launcher icon with PIL, in the game's colours and its Sora 800.

The art: a yellow flag carrying «19» on a white stick, a white ball by the hole, on a lighter
green, over the fairway. Writes the mipmaps, the adaptive icon XML, the splash (plain fairway:
the game opens with its own animation of this logo), the icons of the web version at web/icons/ and a preview at android/build/icon-preview.png.
Run: python3 -I android/tools/make_icon.py   (after build_www.py has fetched the fonts)
"""
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ANDROID = Path(__file__).resolve().parent.parent
RES = ANDROID / 'app' / 'src' / 'main' / 'res'
FONTS = ANDROID / 'vendor' / 'fonts'
WEB = ANDROID.parent / 'web' / 'icons'
DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}

FAIRWAY = (0x2F, 0x7A, 0x3B, 255)   # @color/fairway
GREEN = (0x62, 0xB0, 0x52, 255)
FRINGE = (0x4C, 0x98, 0x43, 255)
INK = (0x12, 0x20, 0x19, 255)       # the game's --ink
FLAG = (0xFF, 0xD2, 0x3F, 255)      # the game's --acc
WHITE = (255, 255, 255, 255)
SS = 4  # supersampling


def sora(px):
    """Sora at weight 800, from the latin block of the bundled fonts.css."""
    css = (FONTS / 'fonts.css').read_text(encoding='utf8')
    m = re.search(r"/\* latin \*/\s*@font-face \{\s*font-family: 'Sora';[^}]*?url\(([^)]+)\)", css)
    f = ImageFont.truetype(str(FONTS / m.group(1)), px)
    f.set_variation_by_axes([800])
    return f


def text_fit(text, w, h):
    """The largest Sora 800 whose ink box fits w x h pixels."""
    lo, hi = 4, int(h * 3)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        b = sora(mid).getbbox(text)
        if b[2] - b[0] <= w and b[3] - b[1] <= h:
            lo = mid
        else:
            hi = mid - 1
    return sora(lo)


def draw_text(d, font, text, cx, cy, fill):
    b = font.getbbox(text)
    d.text((cx - (b[0] + b[2]) / 2, cy - (b[1] + b[3]) / 2), text, font=font, fill=fill)


def art(px):
    """The icon art on a transparent 108 dp canvas, px pixels square (the adaptive foreground)."""
    S = px * SS
    u = S / 108
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    P = lambda x, y: (x * u, y * u)
    box = lambda x0, y0, x1, y1: [x0 * u, y0 * u, x1 * u, y1 * u]
    # the green, with its fringe
    d.ellipse(box(18, 66.5, 90, 91.5), fill=FRINGE)
    d.ellipse(box(20, 68, 88, 90), fill=GREEN)
    # the hole and the ball with its shadow
    d.ellipse(box(37.2, 77.2, 46.8, 80.8), fill=INK)
    d.ellipse(box(57.5, 79.5, 69.5, 83.5), fill=(0, 0, 0, 60))
    d.ellipse(box(57.8, 70.6, 68.2, 81), fill=WHITE)
    d.ellipse(box(62.3, 73, 66.8, 77.5), fill=(232, 236, 233, 255))
    # the stick
    d.rounded_rectangle(box(40.6, 25.5, 43.4, 79), radius=1.4 * u, fill=WHITE)
    # the flag, waving, with «19»
    top = [P(43 + 31 * t, 27.5 + 2.2 * math.sin(math.pi * t)) for t in [i / 24 for i in range(25)]]
    bot = [P(43 + 31 * t, 51 + 2.2 * math.sin(math.pi * t)) for t in [i / 24 for i in range(25)]]
    d.polygon(top + bot[::-1], fill=FLAG)
    f = text_fit('19', 23 * u, 15.5 * u)
    draw_text(d, f, '19', 58.6 * u, 40.6 * u, INK)
    return im.resize((px, px), Image.LANCZOS)


def legacy(px):
    """The icon before Android 8: the art over the fairway, its centre 72 dp, in a rounded square."""
    full = round(px * 108 / 72)
    bg = Image.new('RGBA', (full, full), FAIRWAY)
    bg.alpha_composite(art(full))
    o = (full - px) // 2
    im = bg.crop((o, o, o + px, o + px))
    mask = Image.new('L', (px * SS, px * SS), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, px * SS - 1, px * SS - 1], radius=px * SS * .22, fill=255)
    im.putalpha(mask.resize((px, px), Image.LANCZOS))
    return im


def full(px, dp):
    """The art over the fairway with nothing cut: the centre dp of the 108, px pixels square. Phones cut it to their own shape."""
    k = round(px * 108 / dp)
    bg = Image.new('RGBA', (k, k), FAIRWAY)
    bg.alpha_composite(art(k))
    o = (k - px) // 2
    return bg.crop((o, o, o + px, o + px)).convert('RGB')


def web():
    WEB.mkdir(parents=True, exist_ok=True)
    for px in (192, 512):
        legacy(px).save(WEB / f'icon-{px}.png', optimize=True)
    full(512, 90).save(WEB / 'maskable-512.png', optimize=True)
    full(180, 80).save(WEB / 'apple-touch-icon.png', optimize=True)


def preview(path):
    """The adaptive icon in a circle at 512 px, then at 192 and 48 px."""
    W, H = 1400, 560
    im = Image.new('RGBA', (W, H), (236, 240, 237, 255))
    big = Image.new('RGBA', (512, 512), FAIRWAY)
    big.alpha_composite(art(512))
    m = Image.new('L', (512 * SS, 512 * SS), 0)
    ImageDraw.Draw(m).ellipse([0, 0, 512 * SS - 1, 512 * SS - 1], fill=255)
    big.putalpha(m.resize((512, 512), Image.LANCZOS))
    im.alpha_composite(big.crop((0, 0, 512, 512)), (24, 24))
    im.alpha_composite(legacy(192), (560, 24))
    im.alpha_composite(legacy(48), (560, 240))
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path)


def main():
    for name, k in DENS.items():
        mm = RES / f'mipmap-{name}'
        mm.mkdir(parents=True, exist_ok=True)
        legacy(round(48 * k)).save(mm / 'ic_launcher.png', optimize=True)
        art(round(108 * k)).save(mm / 'ic_launcher_foreground.png', optimize=True)
    (RES / 'mipmap-anydpi-v26').mkdir(parents=True, exist_ok=True)
    (RES / 'mipmap-anydpi-v26' / 'ic_launcher.xml').write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/fairway" />\n'
        '    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n'
        '</adaptive-icon>\n', encoding='utf8')
    (RES / 'drawable' / 'splash.xml').write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<layer-list xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <item android:drawable="@color/fairway" />\n'
        '</layer-list>\n', encoding='utf8')
    web()
    preview(ANDROID / 'build' / 'icon-preview.png')
    print('make_icon: mipmaps, splash, web/icons and build/icon-preview.png')


if __name__ == '__main__':
    main()
