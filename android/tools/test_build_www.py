"""Tests for build_www.py: the game bundled for the app must work offline and stay the same game.

Run: python3 -I android/tools/test_build_www.py
"""
import base64
import difflib
import hashlib
import re
import subprocess
import sys
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
ANDROID = TOOLS.parent
ROOT = ANDROID.parent
SRC = ROOT / 'index.html'
WWW = ANDROID / 'app' / 'src' / 'main' / 'assets' / 'www'
BUILD = TOOLS / 'build_www.py'

# cdnjs's published SRI for three.js r128 three.min.js
THREE_SRI = 'sha512-dLxUelApnYxpLt6K2iomGngnHO83iUvZytA3YjDUCjT0HDOHKXnVYdf3hU4JjM8uEhxf9nD1/ey98U3t2vZ0qQ=='
REMOTE = ('fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs')
FONTS = {'Sora': {600, 800}, 'Inter': {400, 600}, 'Barlow Condensed': {500, 600, 700, 800}, 'Caveat': {600, 700}}
LOCAL_TAGS = {'<link href="fonts/fonts.css" rel="stylesheet">',
              '<script src="js/three.min.js"></script>',
              '<script src="js/app.js"></script>'}
# «Instalar» is only for the browser: the app carries it empty
PANEL = re.compile(r'<div class="modal" id="mIns">.*?(?=\n<div class="modal" id="mEnd">)', re.S)
LICENCES = ('Copyright © 2010-2021 three.js authors', 'The above copyright notice and this permission notice shall be included in all', 'SIL OPEN FONT LICENSE Version 1.1',
            'The Sora Project Authors', 'The Inter Project Authors', 'The Barlow Project Authors', 'The Caveat Project Authors', 'Pixabay')
HOOK = re.compile(r'\n/\* h19-app \{ \*/\n.*?\n/\* \} h19-app \*/', re.S)

src_before = None
out = None


def setUpModule():
    global src_before, out
    src_before = hashlib.sha256(SRC.read_bytes()).hexdigest()
    subprocess.run([sys.executable, '-I', str(BUILD)], check=True)
    out = (WWW / 'index.html').read_text(encoding='utf8')


class BuildWww(unittest.TestCase):
    def test_web_index_untouched(self):
        self.assertEqual(hashlib.sha256(SRC.read_bytes()).hexdigest(), src_before)

    def test_no_remote_hosts_in_bundle(self):
        for f in WWW.rglob('*'):
            if f.suffix in ('.html', '.css', '.js'):
                t = f.read_text(encoding='utf8')
                for h in REMOTE:
                    self.assertNotIn(h, t, f'{h} in {f.relative_to(WWW)}')
        self.assertIsNone(re.search(r'\ssrc="https?:', out))
        self.assertIsNone(re.search(r'<link[^>]*href="https?:', out))

    def test_three_is_cdnjs_r128(self):
        b = (WWW / 'js' / 'three.min.js').read_bytes()
        sri = 'sha512-' + base64.b64encode(hashlib.sha512(b).digest()).decode()
        self.assertEqual(sri, THREE_SRI)

    def test_fonts_are_local_woff2(self):
        css = (WWW / 'fonts' / 'fonts.css').read_text(encoding='utf8')
        urls = re.findall(r'url\(([^)]+)\)', css)
        self.assertTrue(urls)
        for u in urls:
            p = WWW / 'fonts' / u.strip('\'"')
            self.assertTrue(p.is_file(), u)
            self.assertEqual(p.read_bytes()[:4], b'wOF2', u)
        got = {}
        for fam, w in re.findall(r"font-family: '([^']+)';\s*font-style: normal;\s*font-weight: (\d+)", css):
            got.setdefault(fam, set()).add(int(w))
        self.assertEqual(got, FONTS)

    def test_scripts_in_order_before_game(self):
        self.assertEqual(out.count('<script src="js/app.js"></script>'), 1)
        game = out.index('<script>\n{')
        three = out.index('<script src="js/three.min.js"></script>')
        app = out.index('<script src="js/app.js"></script>')
        self.assertLess(three, app)
        self.assertLess(app, game)
        self.assertEqual((WWW / 'js' / 'app.js').read_bytes(), (ANDROID / 'www-src' / 'app.js').read_bytes())

    def test_back_hook_once(self):
        self.assertEqual(out.count('window.h19Back='), 1)
        self.assertEqual(len(HOOK.findall(out)), 1)

    def test_back_skips_the_opening_animation_first(self):
        self.assertIn('window.h19Back=()=>{\n if(window.__introSkip&&__introSkip())return true;\n', HOOK.findall(out)[0])

    def test_native_side_matches_page_side(self):
        java = (ANDROID / 'app' / 'src' / 'main' / 'java' / 'io' / 'github' / 'yesidcib' / 'hoyo19' / 'MainActivity.java').read_text(encoding='utf8')
        appjs = (ANDROID / 'www-src' / 'app.js').read_text(encoding='utf8')
        self.assertIn('ORIGIN = "https://appassets.androidplatform.net"', java)
        self.assertIn('addJavascriptInterface(new Bridge(), "H19")', java)
        for name in ('h19Back', '__h19Pause', '__h19Resume', '__h19Insets', '__h19Saved'):
            self.assertIn('window.' + name, java, name)
        for name in ('__h19Pause', '__h19Resume', '__h19Insets', '__h19Saved'):
            self.assertIn(f'window.{name} =', appjs, name)
        for sig in ('public void vibrate(String ', 'public void saveFile(String ', 'public String version()'):
            self.assertIn('@JavascriptInterface ' + sig, java, sig)

    def test_keyboard_shrinks_the_game(self):
        """Edge-to-edge and full screen: the window no longer shrinks for the keyboard, the app does it."""
        java = (ANDROID / 'app' / 'src' / 'main' / 'java' / 'io' / 'github' / 'yesidcib' / 'hoyo19' / 'MainActivity.java').read_text(encoding='utf8')
        self.assertIn('fitKeyboard(in.getInsets(WindowInsets.Type.ime()).bottom)', java)
        self.assertIn('setInsets(WindowInsets.Type.ime(), android.graphics.Insets.NONE)', java)
        self.assertIn('getWindowVisibleDisplayFrame(', java)
        self.assertIn('lp.bottomMargin = px;', java)

    def test_cover_goes_at_the_first_frame(self):
        java = (ANDROID / 'app' / 'src' / 'main' / 'java' / 'io' / 'github' / 'yesidcib' / 'hoyo19' / 'MainActivity.java').read_text(encoding='utf8')
        self.assertIn('public void onPageCommitVisible(WebView v, String url) {\n            reveal();\n', java)
        r = java[java.index('private void reveal()'):]
        self.assertNotIn('animate()', r[:r.index('\n    }\n')])

    def test_test_build_is_called_beta(self):
        gradle = (ANDROID / 'app' / 'build.gradle').read_text(encoding='utf8')
        self.assertIn("versionNameSuffix = '-beta'", gradle)
        names = (ANDROID / 'app' / 'src' / 'debug' / 'res' / 'values' / 'strings.xml').read_text(encoding='utf8')
        self.assertIn('<string name="app_name">BETA 19 Banderas</string>', names)  # the icon is the same: only «BETA» first is seen under it

    def test_name(self):
        """The old one was too close to the registered name of another golf app: nothing the player sees may keep it."""
        res = ANDROID / 'app' / 'src' / 'main' / 'res' / 'values' / 'strings.xml'
        self.assertIn('<string name="app_name">19 Banderas</string>', res.read_text(encoding='utf8'))
        old = re.compile(r'''H(?:oyo|OYO)[\s\u00a0\u202f]?19|hoyo[\s\u00a0\u202f]19|(?<=[>'"])H19(?=[<'"])''')
        seen = [f for f in WWW.rglob('*') if f.suffix in ('.html', '.css', '.js', '.txt')] + list((ANDROID / 'app' / 'src').rglob('*.xml'))
        self.assertGreater(len(seen), 5)
        for f in seen:
            # the extra hole and its achievement are called so because the user asked for it; as the name of the game it is still caught
            text = re.sub(r"\bel hoyo 19\b|«HOYO 19»|'HOYO 19'|'Hoyo 19: '", '', f.read_text(encoding='utf8'), flags=re.I)
            self.assertEqual(old.findall(text), [], f.name)

    def test_the_identifier_does_not_carry_the_name(self):
        """The identifier is for ever and the name is not. The BETA keeps the one it had, to go on updating the one already installed."""
        gradle = (ANDROID / 'app' / 'build.gradle').read_text(encoding='utf8')
        self.assertIn("applicationId = 'io.github.yesidcib.golf'", gradle)
        self.assertIn(".withBuildType('debug')) { it.applicationId.set('io.github.yesidcib.hoyo19.prueba') }", gradle)

    def test_audio_is_bundled(self):
        """The songs and effects travel inside the app, and the phone serves them as sound."""
        src = {f.name: f.read_bytes() for f in (ROOT / 'audio').iterdir()}
        self.assertTrue(src)
        self.assertEqual({f.name for f in (WWW / 'audio').iterdir()} if (WWW / 'audio').is_dir() else set(), set(src))
        for name, b in src.items():
            self.assertEqual((WWW / 'audio' / name).read_bytes(), b, name)
        self.assertLess(sum(map(len, src.values())), 13e6)
        java = (ANDROID / 'app' / 'src' / 'main' / 'java' / 'io' / 'github' / 'yesidcib' / 'hoyo19' / 'MainActivity.java').read_text(encoding='utf8')
        self.assertIn('if (p.endsWith(".ogg")) return "audio/ogg";', java)
        self.assertIn('if (p.endsWith(".mp3")) return "audio/mpeg";', java)
        self.assertIn("inputs.dir(rootProject.file('../audio'))", (ANDROID / 'app' / 'build.gradle').read_text(encoding='utf8'))

    def test_the_poster_of_the_news_is_bundled(self):
        """The picture of the letter with the news travels inside the app, not too heavy, and the phone serves it as a picture. The letter is what back closes first after the opening."""
        src = {f.name: f.read_bytes() for f in (ROOT / 'img').iterdir()}
        self.assertEqual({f.name: f.read_bytes() for f in (WWW / 'img').iterdir()}, src)
        self.assertEqual(set(re.findall(r"img/([a-z0-9-]+\.webp)", SRC.read_text(encoding='utf8'))), set(src))
        for name, b in src.items():
            self.assertEqual((b[:4], b[8:12]), (b'RIFF', b'WEBP'), name)
            self.assertLess(len(b), 260e3, name)
        java = (ANDROID / 'app' / 'src' / 'main' / 'java' / 'io' / 'github' / 'yesidcib' / 'hoyo19' / 'MainActivity.java').read_text(encoding='utf8')
        self.assertIn('if (p.endsWith(".webp")) return "image/webp";', java)
        self.assertIn("inputs.dir(rootProject.file('../img'))", (ANDROID / 'app' / 'build.gradle').read_text(encoding='utf8'))
        self.assertIn("__introSkip())return true;\n if($('mNews').classList.contains('on')){newsEnd();return true}\n", HOOK.findall(out)[0])

    def test_audio_files_match_the_game(self):
        """Every file the game names is there, none is there for nothing, the loops last what the game thinks, and every song of the birds is inside its recording."""
        html = SRC.read_text(encoding='utf8')
        self.assertEqual(set(re.findall(r"'([a-z0-9-]+\.(?:ogg|mp3))'", html)), {f.name for f in (ROOT / 'audio').iterdir()})
        pad = float(re.search(r'\bPAD=([\d.]+)', html)[1])
        loops = dict(re.findall(r"'([a-z-]+\.ogg)':(\d+)", re.search(r'\bLOOPS=\{([^}]*)\}', html)[1]))
        self.assertEqual(set(loops), {'lluvia.ogg', 'tormenta.ogg'})
        last = lambda name: float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(ROOT / 'audio' / name)], capture_output=True, text=True, check=True).stdout)
        for name, sec in loops.items():
            self.assertAlmostEqual(last(name), int(sec) + 2 * pad, delta=.02, msg=name)
        songs = re.findall(r'\[([\d.]+),([\d.]+),[\d.]+\]', re.search(r'\bBIRDS=\[(.*?)\]\]', html)[1] + ']')
        self.assertGreater(len(songs), 5)
        for at, sec in songs:
            self.assertLessEqual(float(at) + float(sec), last('pajaros.ogg'), (at, sec))

    def test_the_app_does_not_offer_itself(self):
        self.assertIn('<div class="modal" id="mIns"></div>', out)
        self.assertNotIn('.apk', out)

    def test_licences_travel_with_the_fonts_and_three(self):
        t = (WWW / 'licencias.txt').read_text(encoding='utf8')
        for s in LICENCES:
            self.assertIn(s, t)

    def test_privacy_and_credits_can_be_read_in_the_game(self):
        for s in ('Política de privacidad', 'Yesid-cib/hoyo19', 'Three.js', 'Producer.ai', 'u_q2hb2391vb, PWLPL, donrain y freesound_community'):
            self.assertIn(s, out)

    def test_android_knows_that_it_is_a_game(self):
        """On a tablet or a foldable, Android 16 keeps the screen sideways only for games."""
        self.assertIn('android:appCategory="game"', (ANDROID / 'app' / 'src' / 'main' / 'AndroidManifest.xml').read_text(encoding='utf8'))

    def test_rest_of_game_identical(self):
        src = SRC.read_text(encoding='utf8')
        self.assertEqual(len(PANEL.findall(src)), 1)
        a = PANEL.sub('<div class="modal" id="mIns"></div>', src).split('\n')
        b = HOOK.sub('', out).split('\n')
        removed, added = [], []
        for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
            if op != 'equal':
                removed += a[i1:i2]
                added += b[j1:j2]
        self.assertEqual(len(removed), 3, removed)
        for line in removed:
            self.assertTrue(any(h in line for h in REMOTE), line)
        self.assertEqual(set(added), LOCAL_TAGS)
        self.assertEqual(len(added), 3)


if __name__ == '__main__':
    unittest.main(verbosity=2)
