"""Tests for build_web.py: the web version is the same game, complete, installable and with nothing left to load from other places.

Run: python3 -I web/tools/test_build_web.py
"""
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

WEB = Path(__file__).resolve().parents[1]
ROOT = WEB.parent
SRC = ROOT / 'index.html'
SITE = WEB / 'site'
BUILD = WEB / 'build_web.py'
REMOTE = ('fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs')
GAME = re.compile(r'<script>\n\{\n.*?\n</script>', re.S)

src_before = out = sw = None


def build(root=ROOT):
    subprocess.run([sys.executable, '-I', str(root / 'web' / 'build_web.py')], check=True, stdout=subprocess.DEVNULL)


def const(name):
    return json.loads(re.search(rf'const {name} = (.*?);\n', sw).group(1))


def setUpModule():
    global src_before, out, sw
    src_before = hashlib.sha256(SRC.read_bytes()).hexdigest()
    build()
    out = (SITE / 'index.html').read_text(encoding='utf8')
    sw = (SITE / 'sw.js').read_text(encoding='utf8')


class Page(unittest.TestCase):
    def test_source_untouched(self):
        self.assertEqual(hashlib.sha256(SRC.read_bytes()).hexdigest(), src_before)

    def test_the_game_is_the_same(self):
        self.assertEqual(GAME.findall(out), GAME.findall(SRC.read_text(encoding='utf8')))
        self.assertEqual(len(GAME.findall(out)), 1)

    def test_nothing_from_other_hosts(self):
        for f in SITE.rglob('*'):
            if f.suffix in ('.html', '.css', '.js', '.webmanifest'):
                t = f.read_text(encoding='utf8')
                for h in REMOTE:
                    self.assertNotIn(h, t, f'{h} in {f.relative_to(SITE)}')

    def test_it_works_from_a_subfolder_and_every_file_is_there(self):
        refs = re.findall(r'<(?:link|script|img)[^>]*?(?:href|src)="([^"]+)"', out)
        self.assertGreaterEqual(len(refs), 6)
        for r in refs:
            self.assertFalse(r.startswith(('/', 'http:', 'https:', '//')), r)
            self.assertTrue((SITE / r.split('?')[0]).is_file(), r)

    def test_scripts_in_order(self):
        at = [out.index(s) for s in ('src="js/three.min.js?', 'src="js/app.js?', 'src="js/web.js?', '<script>\n{\n')]
        self.assertEqual(at, sorted(at))

    def test_licences_travel_with_the_fonts_and_three(self):
        self.assertEqual((SITE / 'licencias.txt').read_bytes(), (ROOT / 'android' / 'www-src' / 'licencias.txt').read_bytes())

    def test_it_says_who_serves_it(self):
        """The privacy policy inside the game names the host that sees the visits: the one it is published in."""
        host = re.search(r'<meta property="og:url" content="https://([^/"]+)', out).group(1)
        self.assertEqual(host, 'yesid-cib.github.io')
        self.assertIn('La versión web se sirve desde GitHub Pages, que registra datos técnicos de la visita, como la dirección IP.', out)
        self.assertNotIn('Netlify', GAME.sub('', out.split('</head>')[1]))

    def test_github_publishes_it_as_it_is(self):
        self.assertTrue((SITE / '.nojekyll').is_file())

    def test_no_private_paths(self):
        for f in SITE.rglob('*'):
            if f.is_file() and f.suffix in ('.html', '.css', '.js', '.webmanifest'):
                self.assertIsNone(re.search(r'/home/|@gmail', f.read_text(encoding='utf8')), f.name)


class Install(unittest.TestCase):
    def test_manifest(self):
        m = json.loads((SITE / 'manifest.webmanifest').read_text(encoding='utf8'))
        self.assertEqual({k: m[k] for k in ('name', 'short_name', 'lang', 'start_url', 'scope', 'display', 'orientation')},
                         {'name': '19 Banderas', 'short_name': '19 Banderas', 'lang': 'es', 'start_url': './', 'scope': './', 'display': 'fullscreen', 'orientation': 'landscape'})
        got = set()
        for i in m['icons']:
            im = Image.open(SITE / i['src'])
            self.assertEqual(f'{im.width}x{im.height}', i['sizes'], i['src'])
            got.add((i['sizes'], i.get('purpose', 'any')))
        self.assertEqual(got, {('192x192', 'any'), ('512x512', 'any'), ('512x512', 'maskable')})
        self.assertIn('<link rel="manifest" href="manifest.webmanifest">', out)

    def test_iphone_tags(self):
        for t in ('<meta name="apple-mobile-web-app-capable" content="yes">', '<meta name="mobile-web-app-capable" content="yes">',
                  '<meta name="apple-mobile-web-app-title" content="19 Banderas">',
                  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
                  '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">'):
            self.assertEqual(out.count(t), 1, t)
            self.assertLess(out.index(t), out.index('</head>'), t)
        im = Image.open(SITE / 'icons' / 'apple-touch-icon.png')
        self.assertEqual((im.mode, im.size), ('RGB', (180, 180)), 'iOS paints transparent corners black')

    def test_shared_link_shows_the_game(self):
        og = dict(re.findall(r'<meta property="og:(\w+)" content="([^"]+)">', out))
        self.assertEqual(og['title'], '19 Banderas: golf en 3D')
        self.assertTrue(og['image'].startswith('https://'))
        self.assertTrue((SITE / og['image'].rsplit('/', 1)[1]).is_file())
        self.assertEqual(out.count('<meta name="description"'), 1)
        self.assertNotIn('claude:search', out)


class Name(unittest.TestCase):
    def test_the_old_name_is_nowhere_to_be_seen(self):
        """It was too close to the registered name of another golf app. The keys of what the players keep, and the addresses, stay as they were: they are in small letters."""
        old = re.compile(r'''H(?:oyo|OYO)[\s\u00a0\u202f]?19|hoyo[\s\u00a0\u202f]19|(?<=[>'"])H19(?=[<'"])''')
        for f in SITE.rglob('*'):
            if f.is_file() and f.suffix in ('.html', '.css', '.js', '.webmanifest', '.txt'):
                # the extra hole and its achievement are called so because the user asked for it; as the name of the game it is still caught
                text = re.sub(r"\bel hoyo 19\b|«HOYO 19»|'HOYO 19'|'Hoyo 19: '", '', f.read_text(encoding='utf8'), flags=re.I)
                self.assertEqual(old.findall(text), [], f.name)

    def test_page_title(self):
        self.assertEqual(re.findall(r'<title>([^<]*)</title>', out), ['19 Banderas: golf en 3D'])


class Offline(unittest.TestCase):
    def test_the_worker_keeps_the_whole_game(self):
        core = const('CORE')
        self.assertIn('./', core)
        for f in core:
            self.assertTrue(f == './' or (SITE / f).is_file(), f)
        for f in ('js/three.min.js', 'js/app.js', 'js/web.js', 'fonts/fonts.css'):
            self.assertIn(f, core)
        css = (SITE / 'fonts' / 'fonts.css').read_text(encoding='utf8')
        latin = set(re.findall(r'/\* latin \*/\s*@font-face \{[^}]*?url\(([^)]+)\)', css))
        self.assertTrue(latin)
        self.assertEqual({f for f in core if f.endswith('.woff2')}, {'fonts/' + f for f in latin})

    def test_the_pictures_of_the_game_come_too(self):
        """The poster of the letter with the news, also without internet."""
        named = set(re.findall(r"'(img/[^'?]+)'", GAME.findall(out)[0]))
        self.assertEqual(named, {'img/' + f.name for f in (ROOT / 'img').iterdir()})
        for n in named:
            self.assertEqual((SITE / n).read_bytes(), (ROOT / n).read_bytes(), n)
            self.assertIn(n, const('CORE'))

    def test_the_round_and_the_worker_share_the_version(self):
        v = re.search(r'<script src="js/app\.js\?v=[^"]+" data-v="(web-[0-9a-f]{10})"></script>', out).group(1)
        self.assertEqual(const('VERSION'), v)

    def test_what_the_page_loads_carries_its_version(self):
        """If not, a new page would run once with the scripts that the worker keeps from the version before."""
        urls = re.findall(r'"((?:js|fonts)/[^"?]+\.(?:js|css))(\?[^"]*)?"', out.split('</head>')[0] + ''.join(re.findall(r'<script src=[^>]+>', out)))
        self.assertEqual({u for u, _ in urls}, {'js/three.min.js', 'js/app.js', 'js/web.js', 'fonts/fonts.css'})
        self.assertEqual({v for _, v in urls}, {'?v=' + const('VERSION')})

    def test_sounds_for_every_browser(self):
        files = {f.name for f in (SITE / 'audio').iterdir()}
        self.assertEqual(set(const('SOUNDS')), files)
        for f in (ROOT / 'audio').iterdir():
            self.assertIn(f.name, files)
            if f.suffix == '.ogg':
                self.assertIn(f.stem + '.m4a', files, 'Safari has no copy')

    def test_safari_copies_last_the_same(self):
        def secs(f):
            return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)],
                                        capture_output=True, text=True, stdin=subprocess.DEVNULL).stdout)
        for f in (ROOT / 'audio').glob('*.ogg'):
            self.assertAlmostEqual(secs(f), secs(SITE / 'audio' / (f.stem + '.m4a')), delta=.12, msg=f.name)


class Version(unittest.TestCase):
    def test_same_game_same_version_other_game_other_version(self):
        """In a copy: nothing here writes in the project."""
        with tempfile.TemporaryDirectory() as d:
            r = Path(d)
            for p in ('index.html', 'audio', 'img', 'web', 'android/tools', 'android/www-src', 'android/vendor'):
                a, b = ROOT / p, r / p
                b.parent.mkdir(parents=True, exist_ok=True)
                shutil.copytree(a, b, ignore=shutil.ignore_patterns('site', '__pycache__')) if a.is_dir() else shutil.copyfile(a, b)
            v = []
            for change in (None, None, ('index.html', 'Golf en primera persona', 'Golf en primera persona!'), ('web/src/web.js', "'use strict'", "'use strict';")):
                if change:
                    f = r / change[0]
                    f.write_text(f.read_text(encoding='utf8').replace(change[1], change[2], 1), encoding='utf8')
                build(r)
                v.append(re.search(r'app\.js\?v=[^"]+" data-v="([^"]+)"', (r / 'web' / 'site' / 'index.html').read_text(encoding='utf8')).group(1))
        self.assertEqual(v[0], v[1])
        self.assertEqual(v[0], const('VERSION'))
        self.assertEqual(len(set(v)), 3)


if __name__ == '__main__':
    unittest.main(verbosity=2)
