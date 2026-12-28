"""Builds the game for the Android app into android/app/src/main/assets/www/.

It only reads the web index.html, the sounds in audio/ (make_audio.py makes them) and the pictures in img/ (make_poster.js makes them). Three.js r128 and the Google fonts are downloaded
once into android/vendor/ and bundled, so the app needs no internet. It injects
www-src/app.js, the page side of the app, and the back-button hook into the game.

Run: python3 -I android/tools/build_www.py
"""
import base64
import hashlib
import re
import shutil
import sys
import urllib.request
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
ANDROID = TOOLS.parent
ROOT = ANDROID.parent
SRC = ROOT / 'index.html'
AUDIO = ROOT / 'audio'
IMG = ROOT / 'img'
VENDOR = ANDROID / 'vendor'
APPJS = ANDROID / 'www-src' / 'app.js'
LICENCES = ANDROID / 'www-src' / 'licencias.txt'
WWW = ANDROID / 'app' / 'src' / 'main' / 'assets' / 'www'

THREE_TAG = '<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>'
THREE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'
THREE_SRI = 'sha512-dLxUelApnYxpLt6K2iomGngnHO83iUvZytA3YjDUCjT0HDOHKXnVYdf3hU4JjM8uEhxf9nD1/ey98U3t2vZ0qQ=='
PRECONNECT = '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
FONTS_TAG = re.compile(r'<link href="(https://fonts\.googleapis\.com/css2\?[^"]+)" rel="stylesheet">')
GSTATIC = 'https://fonts.gstatic.com/s/'
# Google serves woff2 only to browsers it recognises
UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

# «Instalar» offers this same app: only the browser version has it, and here its dialog stays empty
PANEL = re.compile(r'(<div class="modal" id="mIns">).*?(</div>\n<div class="modal" id="mEnd">)', re.S)

# The back button: the app asks the game to close what is open; false means nothing was,
# and the app then asks for a second press to exit. The welcome screen and the main menu are the roots.
# The opening animation, while it plays, is the first thing back closes; the welcome putt (scene 3) goes on to the menu.
HOOK_AFTER = '\n hudClubs();hudWind();hudStats()}\n'
BACK_HOOK = r"""window.h19Back=()=>{
 if(window.__introSkip&&__introSkip())return true;
 if($('mNews').classList.contains('on')){newsEnd();return true}
 if(VIS.on){if(VIS.up)visLower();return true}
 if(grip){gripCancel('Swing cancelado');return true}
 if($('mOro').classList.contains('on')){hide('mOro');return true}
 if($('mCard').classList.contains('on')){closeNB();return true}
 if($('mZone').classList.contains('on')){hide('mZone');return true}
 const m=document.querySelector('.modal.on');if(!m||m.id==='mMenu')return false;
 if(m.id==='mLay'){layClose();return true}
 if(m.id==='mHome'){if(HS&&HS.putt){toMenu();return true}if(homeMode==='list'||homeMode==='new'&&me()){homeMode=null;renderHome();return true}return false}
 const b=m.querySelector('.mhead .back');if(b){b.click();return true}
 toMenu();return true};"""


def fail(msg):
    sys.exit('build_www: ' + msg)


def get(url, ua=False):
    req = urllib.request.Request(url, headers={'User-Agent': UA} if ua else {})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def rep(s, old, new):
    n = s.count(old)
    if n != 1:
        fail(f'expected 1 of {old[:70]!r}, found {n}')
    return s.replace(old, new)


def sri(b):
    return 'sha512-' + base64.b64encode(hashlib.sha512(b).digest()).decode()


def three():
    f = VENDOR / 'three.min.js'
    if not f.is_file():
        b = get(THREE_URL)
        if sri(b) != THREE_SRI:
            fail('three.min.js does not match the r128 SRI')
        VENDOR.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b)
    if sri(f.read_bytes()) != THREE_SRI:
        fail(f'{f} does not match the r128 SRI: delete it and build again')
    return f


def fonts(url):
    """The fonts CSS with every woff2 next to it, under vendor/fonts/. Downloaded again if the game asks for other fonts."""
    d = VENDOR / 'fonts'
    key = d / 'source-url.txt'
    if key.is_file() and key.read_text(encoding='utf8') == url and (d / 'fonts.css').is_file():
        return d
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True)

    def local(m):
        u = m.group(1)
        if not u.startswith(GSTATIC):
            fail('unexpected font host: ' + u)
        name = u[len(GSTATIC):].replace('/', '-')
        if not re.fullmatch(r'[A-Za-z0-9._-]+\.woff2', name):
            fail('unexpected font file: ' + u)
        f = d / name
        if not f.is_file():
            b = get(u)
            if b[:4] != b'wOF2':
                fail('not a woff2 font: ' + u)
            f.write_bytes(b)
        return f'url({name})'

    css = re.sub(r'url\((https://[^)]+)\)', local, get(url, ua=True).decode('utf8'))
    (d / 'fonts.css').write_text(css, encoding='utf8')
    key.write_text(url, encoding='utf8')
    return d


def page(s):
    """The game's index.html for the app: local fonts and Three.js, app.js before the game, the back hook inside it."""
    m = FONTS_TAG.findall(s)
    if len(m) != 1:
        fail(f'expected 1 Google Fonts stylesheet, found {len(m)}')
    url = m[0]
    s = rep(s, PRECONNECT, '')
    s = rep(s, f'<link href="{url}" rel="stylesheet">', '<link href="fonts/fonts.css" rel="stylesheet">')
    s = rep(s, THREE_TAG, '<script src="js/three.min.js"></script>\n<script src="js/app.js"></script>')
    s, n = PANEL.subn(r'\1\2', s)
    if n != 1:
        fail(f'expected 1 «Instalar» dialog, found {n}')
    s = rep(s, HOOK_AFTER, HOOK_AFTER + '/* h19-app { */\n' + BACK_HOOK + '\n/* } h19-app */\n')
    return s, url


def main():
    s, fonts_url = page(SRC.read_text(encoding='utf8'))
    t = three()
    fd = fonts(fonts_url)
    if WWW.exists():
        shutil.rmtree(WWW)
    (WWW / 'js').mkdir(parents=True)
    (WWW / 'fonts').mkdir()
    (WWW / 'index.html').write_text(s, encoding='utf8')
    shutil.copyfile(t, WWW / 'js' / 'three.min.js')
    shutil.copyfile(APPJS, WWW / 'js' / 'app.js')
    shutil.copyfile(LICENCES, WWW / 'licencias.txt')
    for f in fd.iterdir():
        if f.suffix in ('.css', '.woff2'):
            shutil.copyfile(f, WWW / 'fonts' / f.name)
    (WWW / 'audio').mkdir()
    for f in AUDIO.iterdir():
        if f.suffix not in ('.ogg', '.mp3'):
            fail(f'unexpected file in audio/: {f.name}')
        shutil.copyfile(f, WWW / 'audio' / f.name)
    (WWW / 'img').mkdir()
    for f in IMG.iterdir():
        if f.suffix != '.webp':
            fail(f'unexpected file in img/: {f.name}')
        shutil.copyfile(f, WWW / 'img' / f.name)
    n = sum(f.stat().st_size for f in WWW.rglob('*') if f.is_file())
    print(f'build_www: {WWW.relative_to(ROOT)} ({n / 1e6:.2f} MB)')


if __name__ == '__main__':
    main()
