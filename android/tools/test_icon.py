"""Tests for the launcher icon and the splash made by make_icon.py.

Run: python3 -I android/tools/test_icon.py
"""
import unittest
from pathlib import Path

from PIL import Image

ANDROID = Path(__file__).resolve().parent.parent
RES = ANDROID / 'app' / 'src' / 'main' / 'res'
DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}


class Icon(unittest.TestCase):
    def test_legacy_icons_rounded_at_every_density(self):
        for d, k in DENS.items():
            im = Image.open(RES / f'mipmap-{d}' / 'ic_launcher.png')
            self.assertEqual((im.mode, im.size), ('RGBA', (round(48 * k), round(48 * k))), d)
            self.assertEqual(im.getpixel((0, 0))[3], 0, d + ': corner should be transparent')
            c = round(24 * k)
            self.assertEqual(im.getpixel((c, c))[3], 255, d + ': centre should be opaque')

    def test_adaptive_foregrounds_at_every_density(self):
        for d, k in DENS.items():
            im = Image.open(RES / f'mipmap-{d}' / 'ic_launcher_foreground.png')
            self.assertEqual((im.mode, im.size), ('RGBA', (round(108 * k), round(108 * k))), d)
            self.assertEqual(im.getpixel((0, 0))[3], 0, d)

    def test_adaptive_icon_and_manifest(self):
        xml = (RES / 'mipmap-anydpi-v26' / 'ic_launcher.xml').read_text(encoding='utf8')
        self.assertIn('<background android:drawable="@color/fairway"', xml)
        self.assertIn('<foreground android:drawable="@mipmap/ic_launcher_foreground"', xml)
        man = (ANDROID / 'app' / 'src' / 'main' / 'AndroidManifest.xml').read_text(encoding='utf8')
        self.assertIn('android:icon="@mipmap/ic_launcher"', man)

    def test_splash_is_plain_fairway(self):
        """The game's opening animation is the logo now: before it, only the same fairway green."""
        xml = (RES / 'drawable' / 'splash.xml').read_text(encoding='utf8')
        self.assertIn('<item android:drawable="@color/fairway" />', xml)
        self.assertNotIn('splash_logo', xml)
        for d in DENS:
            self.assertFalse((RES / f'drawable-{d}' / 'splash_logo.png').exists(), d)
        v31 = (RES / 'values-v31' / 'themes.xml').read_text(encoding='utf8')
        self.assertIn('<item name="android:windowSplashScreenAnimatedIcon">@android:color/transparent</item>', v31)

    def test_fairway_is_the_animation_green(self):
        self.assertIn('<color name="fairway">#2F7A3B</color>', (RES / 'values' / 'colors.xml').read_text(encoding='utf8'))


if __name__ == '__main__':
    unittest.main(verbosity=2)
