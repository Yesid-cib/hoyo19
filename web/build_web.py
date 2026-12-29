"""Builds the web version of the game into web/site/: the folder that is published, whole and as it is.

It is the same index.html, with Three.js, the fonts and the sounds beside it (as in the Android app, whose builder it uses), what a phone
needs to install it from the browser, and a service worker that keeps it for playing without internet. Every address is relative, so that
it works at the root of a site and in a folder of one.

The app is always on its side, and an iPhone cannot be told to do that. So on a phone held upright the whole game is drawn turned a quarter from
the moment it opens, as the game does by itself during a round.

Run: python3 -I web/build_web.py
"""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent
ROOT = WEB.parent
sys.path.insert(0, str(ROOT / 'android' / 'tools'))
import build_www as app  # noqa: E402

SITE = WEB / 'site'
SRC = WEB / 'src'
ADDRESS = 'https://yesid-cib.github.io/hoyo19/'  # where it is published: only the picture of a shared link needs it
TITLE = '<title>19 Banderas: golf en 3D</title>\n'
# the privacy policy inside the game speaks of the host of the first web version
HOST = ('se sirve desde Netlify, que puede registrar datos', 'se sirve desde GitHub Pages, que registra datos')
# the one change to the game's code: which phones held upright see its stage turned. During a round; here, always
UPRIGHT = ("const r=TOUCH&&innerHeight>innerWidth&&!!S&&(S.phase!=='start'||LAY.on),", 'const r=TOUCH&&innerHeight>innerWidth,')
HELD = '(orientation:portrait) and (pointer:coarse)'  # the same, for the rules
SIDES = {'left': 'top', 'top': 'right', 'right': 'bottom', 'bottom': 'left'}  # where on the screen each side of the turned stage falls
OTHER = {'width': 'height', 'height': 'width', 'landscape': 'portrait', 'portrait': 'landscape', 'min-aspect-ratio:1/1': 'max-aspect-ratio:1/1', 'max-aspect-ratio:1/1': 'min-aspect-ratio:1/1'}
# the layout of the smallest phones. Safari's bars leave a phone held upright as little to the width of the stage, though not to its height, so there it is that one too
SMALL = '(orientation:portrait) and (max-width:380px)'
SMALLER = SMALL + ' and (max-height:700px)'
SEARCH = re.compile(r'<meta name="claude:search" content="[^"]*">\n')
ABOUT = 'Golf en 3D en primera persona. Agarra el palo con el dedo o el ratón, haz tu swing y emboca, solo o con hasta tres amigos.'
HEAD = f"""<meta name="description" content="{ABOUT}">
<meta property="og:title" content="19 Banderas: golf en 3D">
<meta property="og:description" content="{ABOUT}">
<meta property="og:type" content="website">
<meta property="og:url" content="{ADDRESS}">
<meta property="og:image" content="{ADDRESS}portada.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/icon-192.png" type="image/png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="19 Banderas">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#2F7A3B">
"""
MANIFEST = {
    'name': '19 Banderas', 'short_name': '19 Banderas', 'description': ABOUT, 'lang': 'es', 'id': './', 'start_url': './', 'scope': './',
    'display': 'fullscreen', 'orientation': 'landscape', 'background_color': '#2F7A3B', 'theme_color': '#2F7A3B', 'categories': ['games', 'sports'],
    'icons': [{'src': 'icons/icon-192.png', 'sizes': '192x192', 'type': 'image/png'},
              {'src': 'icons/icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
              {'src': 'icons/maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}],
}


def turned(css):
    """The rules for the turned stage: what they ask of the screen, they ask of its other side (--tw, a hundredth of the width of the stage, is in turned.css).
    The ones with .rot were written for it already."""
    out, rule = [], ''
    for text, brace in re.findall(r'([^{}]*)([{}]?)', re.sub(r'/\*.*?\*/', '', css, flags=re.S)):
        if brace == '{':
            rule = text
            if '@media' in text:
                text = re.sub(r'\b(m(?:in|ax)-aspect-ratio:1/1|width|height|landscape|portrait)\b', lambda m: OTHER[m[1]], text)
                text = text.replace(SMALLER, '(orientation:portrait) and (max-height:700px)').replace(SMALL, SMALL + ',(orientation:portrait) and (max-height:760px)')
        elif not re.search(r'(?<!:not\()\.rot\b', rule):
            text = re.sub(r'([\d.]+)(vw|s?vh)\b', lambda m: f'calc({m[1]}*var(--tw))' if m[2] == 'vw' else m[1] + 'vw', text)
            text = re.sub(r'(?<=safe-area-inset-)(left|right|top|bottom)\b', lambda m: SIDES[m[1]], text)
        out.append(text + brace)
    return ''.join(out)


def page(s):
    """The game's page for a browser. VERSION stands for the version, which is only known when everything else is ready; its scripts carry it in
    their address, so that a new page never runs with the ones kept from the version before."""
    urls = app.FONTS_TAG.findall(s)
    if len(urls) != 1:
        app.fail(f'expected 1 Google Fonts stylesheet, found {len(urls)}')
    if len(SEARCH.findall(s)) != 1:
        app.fail('expected 1 claude:search')
    s = SEARCH.sub('', s)
    s = app.rep(s, TITLE, TITLE + HEAD)
    s = app.rep(s, *HOST)
    s = app.rep(s, app.PRECONNECT, '')
    s = app.rep(s, f'<link href="{urls[0]}" rel="stylesheet">', '<link href="fonts/fonts.css?v=VERSION" rel="stylesheet">')
    s = app.rep(s, *UPRIGHT)
    game, own = s[s.index('<style>\n') + 8:s.index('</style>\n</head>')], (SRC / 'web.css').read_text(encoding='utf8')
    held = turned(game) + turned(own) + (SRC / 'turned.css').read_text(encoding='utf8')
    s = app.rep(s, f'<style>\n{game}</style>\n', ''.join(f'<style media="{when}">\n{css}</style>\n' for when, css in (('not all and ' + HELD, game), ('not all and ' + HELD, own), (HELD, held))))
    s = app.rep(s, app.THREE_TAG, '<script src="js/three.min.js?v=VERSION"></script>\n<script src="js/app.js?v=VERSION" data-v="VERSION"></script>\n<script src="js/web.js?v=VERSION"></script>')
    return s, urls[0]


def digest(parts):
    h = hashlib.sha256()
    for name, b in parts:
        h.update(f'{name} {len(b)}\n'.encode())
        h.update(b)
    return h.hexdigest()[:10]


def main():
    html, fonts_url = page(app.SRC.read_text(encoding='utf8'))
    fonts = app.fonts(fonts_url)
    css = (fonts / 'fonts.css').read_text(encoding='utf8')
    latin = sorted(set(re.findall(r'/\* latin \*/\s*@font-face \{[^}]*?url\(([^)]+)\)', css)))
    core = {'js/three.min.js': app.three().read_bytes(), 'js/app.js': app.APPJS.read_bytes(), 'js/web.js': (SRC / 'web.js').read_bytes(),
            'fonts/fonts.css': css.encode(), **{'fonts/' + f: (fonts / f).read_bytes() for f in latin},
            **{'img/' + f.name: f.read_bytes() for f in sorted(app.IMG.iterdir())}}
    sounds = {f.name: f.read_bytes() for d in (app.AUDIO, WEB / 'audio') for f in sorted(d.iterdir())}
    worker = (SRC / 'sw.js').read_text(encoding='utf8')
    version = 'web-' + digest([('index.html', html.encode()), ('sw.js', worker.encode()), *core.items()])
    for name, value in (('VERSION', version), ('CORE', ['./', *core]), ('SOUNDS', sorted(sounds)), ('SOUNDS_VERSION', digest(sorted(sounds.items())))):
        worker = app.rep(worker, f'const {name} = null;', f'const {name} = {json.dumps(value)};')

    shutil.rmtree(SITE, ignore_errors=True)
    files = {'index.html': app.rep(html, 'data-v="VERSION"', f'data-v="{version}"').replace('?v=VERSION"', f'?v={version}"').encode(), 'sw.js': worker.encode(),
             '.nojekyll': b'',  # GitHub Pages: publish the folder as it is
             'manifest.webmanifest': json.dumps(MANIFEST, ensure_ascii=False, indent=1).encode(), 'portada.jpg': (WEB / 'portada.jpg').read_bytes(), 'licencias.txt': app.LICENCES.read_bytes(),
             **core, **{'fonts/' + f.name: f.read_bytes() for f in fonts.glob('*.woff2')},
             **{'icons/' + f.name: f.read_bytes() for f in (WEB / 'icons').glob('*.png')}, **{'audio/' + n: b for n, b in sounds.items()}}
    for name, b in files.items():
        f = SITE / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b)
    print(f'build_web: {SITE.relative_to(ROOT)} {version} ({sum(map(len, files.values())) / 1e6:.2f} MB)')


if __name__ == '__main__':
    main()
