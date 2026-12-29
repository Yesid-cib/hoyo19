#!/usr/bin/env python3
"""Tests for the web version in WebKit, the engine of Safari and of every browser on an iPhone.

It drives WebKitGTK's MiniBrowser from the GNOME runtime of Flatpak, on a virtual screen of its own and without sound. That is the same engine,
not the same device: Apple's audio and graphics are not here.
Run: python3 web/tools/safari_test.py   (ONLY=<regexp> runs the tests whose name matches; NOBUILD=1 takes web/site as it is)
"""
import base64
import http.server
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
SITE = WEB / 'site'
RUNTIME = 'org.gnome.Platform//51'
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
         '.webmanifest': 'application/manifest+json', '.m4a': 'application/octet-stream', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg'}  # .m4a: a host may not know it
# test-only, first thing in the page: its errors and every <audio> the game makes
PRELUDE = """<script>(()=>{window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));
addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&e.reason.message||e.reason)));
window.__els=[];const A=window.Audio;window.Audio=function(...a){const e=new A(...a);__els.push(e);return e};window.Audio.prototype=A.prototype})()</script>"""


class Server:
    """web/site in a folder of a site, as a web server would give it. mode: ok, down (it hangs up) or paused (503). change(page, address) gives another page."""
    def __init__(s, change=None):
        s.mode, s.asked = 'ok', []
        me = s

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                name = self.path.split('?')[0]
                me.asked.append(name)
                if me.mode == 'down':
                    self.close_connection = True
                    self.connection.close()
                    return
                f = SITE / (name.removeprefix('/golf/') or 'index.html')
                ok = me.mode == 'ok' and name.startswith('/golf/') and f.is_file()
                b = f.read_bytes() if ok else b'Site not available'
                if ok and f.name == 'index.html':
                    b = b.replace(b'<head>', b'<head>' + PRELUDE.encode(), 1)
                    b = change(b.decode('utf8'), self.path).encode() if change else b
                self.send_response(200 if ok else 503 if me.mode == 'paused' else 404)
                self.send_header('Content-Type', TYPES.get(f.suffix, 'text/plain') if ok else 'text/plain')
                self.send_header('Content-Length', str(len(b)))
                self.send_header('Cache-Control', 'no-cache')
                self.end_headers()
                try:
                    self.wfile.write(b)
                except OSError:
                    pass
        s.http = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=s.http.serve_forever, daemon=True).start()
        s.url = f'http://127.0.0.1:{s.http.server_port}/golf/'


class Safari:
    made = 0

    def __init__(s, w, h):
        s.procs, s.log = [], tempfile.NamedTemporaryFile('w+', prefix='safari_test-', suffix='.log')
        r, wr = os.pipe()
        s.run(['Xvfb', '-displayfd', str(wr), '-screen', '0', '1600x1400x24', '-nolisten', 'tcp'], pass_fds=(wr,))
        disp = os.read(r, 20).decode().strip()
        env = {k: v for k, v in os.environ.items() if k != 'WAYLAND_DISPLAY'} | {'DISPLAY': ':' + disp}
        Safari.made += 1
        s.port = 4500 + (os.getpid() * 7 + Safari.made) % 400
        s.run(['nice', '-n', '5', 'flatpak', 'run', '--command=WebKitWebDriver', '--share=network', '--share=ipc', '--nosocket=wayland', '--socket=x11',
               '--nosocket=pulseaudio', '--env=LIBGL_ALWAYS_SOFTWARE=1', '--env=GDK_BACKEND=x11', '--env=GSK_RENDERER=cairo',
               '--env=GST_PLUGIN_FEATURE_RANK=fakeaudiosink:MAX', RUNTIME, f'--port={s.port}'], env=env)
        for _ in range(80):
            try:
                s.call('GET', '/status')
                break
            except OSError:
                time.sleep(.25)
        opts = {'binary': '/usr/libexec/webkitgtk-6.0/MiniBrowser', 'args': ['--automation']}
        s.sid = s.call('POST', '/session', {'capabilities': {'alwaysMatch': {'webkitgtk:browserOptions': opts}}})['sessionId']
        s('POST', '/window/rect', {'width': w, 'height': h + 38})

    def run(s, cmd, **kw):
        s.procs.append(subprocess.Popen(cmd, stdout=s.log, stderr=s.log, stdin=subprocess.DEVNULL, start_new_session=True, **kw))

    def call(s, method, path, body=None):
        q = urllib.request.Request(f'http://127.0.0.1:{s.port}{path}', method=method, data=None if body is None else json.dumps(body).encode(),
                                   headers={'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(q, timeout=90) as r:
                return json.load(r).get('value')
        except urllib.error.HTTPError as e:
            raise RuntimeError(e.read().decode()[:400]) from None

    def __call__(s, method, path, body=None):
        return s.call(method, f'/session/{s.sid}{path}', body)

    def open(s, url):
        s('POST', '/url', {'url': url})

    def js(s, code, *args):
        """The value of an async function body: await works inside."""
        r = s('POST', '/execute/async', {'script': 'const done=arguments[arguments.length-1],a=[...arguments].slice(0,-1);(async(...args)=>{' + code + '})(...a).then(v=>done([v]),e=>done(["error: "+e]))', 'args': list(args)})[0]
        if isinstance(r, str) and r.startswith('error: '):
            raise RuntimeError(r)
        return r

    def until(s, cond, secs=40):
        end = time.time() + secs
        while True:
            try:
                if s.js(f'return !!({cond})'):
                    return
            except RuntimeError:
                pass  # the page is loading
            if time.time() > end:
                raise AssertionError('timed out waiting for ' + cond)
            time.sleep(.3)

    def click(s, x, y):
        """A real click: the browser takes it as the player's."""
        s('POST', '/actions', {'actions': [{'type': 'pointer', 'id': 'm', 'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'duration': 0, 'x': int(x), 'y': int(y)}, {'type': 'pointerDown', 'button': 0}, {'type': 'pause', 'duration': 60}, {'type': 'pointerUp', 'button': 0}]}]})

    def press(s, sel):
        x, y = s.js('const r=document.querySelector(args[0]).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]', sel)
        s.click(x, y)

    def shot(s, f):
        Path(f).write_bytes(base64.b64decode(s('GET', '/screenshot')))

    def close(s):
        try:
            s('DELETE', '')
        except Exception:
            pass
        for p in reversed(s.procs):
            try:
                os.killpg(p.pid, signal.SIGTERM)
                p.wait(10)
            except (ProcessLookupError, subprocess.TimeoutExpired):
                pass


HOME = "document.querySelector('#mHome.on')&&!document.getElementById('load')"
PLAYING = "__els.filter(e=>!e.paused&&e.currentTime>0).length"
results = []


def test(name, fn):
    if os.environ.get('ONLY') and not re.search(os.environ['ONLY'], name):
        return
    t = time.time()
    try:
        fn()
        results.append(True)
        print(f'ok   - {name} ({time.time() - t:.0f} s)', flush=True)
    except Exception as e:
        results.append(False)
        print(f'FAIL - {name}: {str(e).splitlines()[0][:1500]}', flush=True)


def main():
    if subprocess.run(['flatpak', 'info', RUNTIME], capture_output=True).returncode or not shutil.which('Xvfb'):
        sys.exit(f'safari_test: it needs Xvfb and the Flatpak runtime {RUNTIME}')
    if not os.environ.get('NOBUILD'):
        subprocess.run([sys.executable, '-I', str(WEB / 'build_web.py')], check=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit('safari_test: stopped'))  # it closes its browser too
    srv, b = Server(), Safari(844, 390)

    def eq(a, want, what):
        if a != want:
            raise AssertionError(f'{what}: expected {want!r}, got {a!r}')

    def starts():
        b.open(srv.url)
        b.until(HOME)
        eq(b.js('return [__errs,/^Apple/.test(navigator.vendor),!!window.THREE]'), [[], True, True], '[errors, Apple, three]')

    def silent_before():
        time.sleep(2)
        eq(b.js(f'return {PLAYING}'), 0, 'songs playing before any tap')

    def first_tap():
        b.click(200, 60)  # the sky: no button there
        b.until(PLAYING, 12)
        songs = [n for n in srv.asked if '/audio/' in n]
        eq([n for n in songs if n.endswith('.ogg')], [], 'Ogg files asked for')
        eq(b.js('return __errs'), [], 'errors')

    def every_player():
        """The other two players start later, when no finger is on the screen: the menu's song by the program, the radio's straight away."""
        b.js("document.getElementById('hGuest').click()")
        b.until('__els[1].currentTime>0&&!__els[1].paused&&__els[0].paused', 15)
        eq(b.js('return (await (await fetch(__els[1].src)).blob()).type'), 'audio/mp4', 'what the player is told the song is')
        r = b.js("const e=__els[2];e.src='audio/fairway-breeze.mp3';return e.play().then(()=>'plays',x=>x.name)")
        eq(r in ('plays', 'AbortError'), True, f'the radio may play (the game itself stops it, as it is off): {r}')

    def loops():
        r = b.js("""const c=new OfflineAudioContext(2,48000,48000),o={};await Promise.all(['lluvia','tormenta','pajaros','trueno','trueno-lejano'].map(n=>fetch('audio/'+n+'.m4a').then(r=>r.arrayBuffer()).then(x=>c.decodeAudioData(x)).then(x=>{o[n]=Math.round(x.duration)})));return o""")
        eq(r, {'lluvia': 21, 'tormenta': 17, 'pajaros': 14, 'trueno': 7, 'trueno-lejano': 12}, 'seconds')

    def letter():
        """Its button is the only way out of it with a finger, so at every size it is measured, pressed for real, and the letter put back."""
        b.open(srv.url)
        b.until(HOME + "&&document.querySelector('#mNews.on')&&document.getElementById('newsImg').naturalWidth", 60)
        bad = []
        for w, h in [(844, 390), (844, 331), (667, 375), (932, 430)]:
            b('POST', '/window/rect', {'width': w, 'height': h + 38})
            b.until(f'innerWidth==={w}&&innerHeight==={h}', 10)
            r = b.js("""const g=i=>document.getElementById(i),R=e=>e.getBoundingClientRect(),px=Math.round;g('mNews').classList.add('on');R(g('newsBox'));await Promise.all(g('newsBox').getAnimations().map(a=>a.finished));
                const o=[],k=R(g('newsOk')),l=g('newsList'),p=R(g('newsImg')),q=R(g('newsBox')),x=k.left+k.width/2,y=k.top+k.height/2;
                if(k.width<200)o.push('its button is '+px(k.width)+' px wide');if(k.left<0||k.top<0||k.right>innerWidth||k.bottom>innerHeight)o.push('its button is out of the window, at '+px(k.left)+','+px(k.top));
                if(document.elementFromPoint(x,y)!==g('newsOk'))o.push('its button is not on top');if(l.clientWidth<240||l.clientHeight<120)o.push('the text has '+l.clientWidth+'x'+l.clientHeight+' px');
                if(l.scrollWidth>l.clientWidth+1)o.push('the text goes out '+(l.scrollWidth-l.clientWidth)+' px to a side');
                if(p.width<140||Math.abs(p.width/p.height*1.5-1)>.02||p.left<q.left-1||p.right>q.right+1||p.top<q.top-1||p.bottom>q.bottom+1)o.push('the poster is cut: '+px(p.width)+'x'+px(p.height));return o""")
            try:
                b.press('#newsOk')
            except RuntimeError:
                pass  # out of the window: there is nothing to press
            time.sleep(.3)
            if b.js("return !!document.querySelector('#mNews.on')||localStorage.getItem('hoyo19-novedades')!=='ropero'"):
                r.append('pressing its button does not close it')
            b.js("localStorage.removeItem('hoyo19-novedades')")
            bad += [f'{w}x{h}: {x}' for x in r]
        eq(bad, [], 'the letter')

    def stuck():
        """Held upright the page is turned a quarter, and then this engine takes the width of a card for its height. A card longer than the screen shows it: its buttons have to be at its
        bottom wherever it is scrolled to. On its side too, where nothing is to be put right."""
        bad = []
        b.open(srv.url + '?touch')
        b.until(HOME, 60)
        b.js("""const tall='<div style="height:1500px"></div>';document.getElementById('endBox').innerHTML=tall+'<div class="acts"><button class="sec">Otra vuelta</button><button class="hit">Menú</button></div>';
            document.getElementById('go').insertAdjacentHTML('beforebegin',tall)""")
        for w, h, cards in [(390, 844, 1), (820, 1180, 2), (1180, 820, 2)]:
            b('POST', '/window/rect', {'width': w, 'height': h + 38})
            b.until(f'innerWidth==={w}&&innerHeight==={h}', 10)
            r = b.js("""const frames=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))),up=innerHeight>innerWidth,o=[];
                for(const[m,c,e]of[['mEnd','#endBox','#endBox .acts'],['mStart','#mStart .card','#go']].slice(0,CARDS)){
                 document.getElementById(m).classList.add('on');const k=document.querySelector(c),q=document.querySelector(e);await frames();await Promise.all(k.getAnimations().map(a=>a.finished));
                 if(k.scrollHeight<k.clientHeight+500)o.push(m+' does not scroll');
                 for(const y of[0,.5,1]){k.scrollTop=y*(k.scrollHeight-k.clientHeight);await frames();
                  const a=k.getBoundingClientRect(),z=q.getBoundingClientRect(),d=Math.round((up?z.left-a.left:a.bottom-z.bottom)-(y<1?0:parseFloat(getComputedStyle(q).marginBottom)));if(Math.abs(d)>1)o.push(m+' scrolled '+y*100+' %: its buttons are '+Math.abs(d)+' px too '+(d<0?'low':'high'))}
                 document.getElementById(m).classList.remove('on')}return o""".replace('CARDS', str(cards)))
            bad += [f'{w}x{h}: {x}' for x in r]
        eq(bad, [], 'what is stuck to the bottom')

    try:
        test('the game opens in Safari\'s engine without errors', starts)
        test('nothing sounds before a tap', silent_before)
        test('a tap anywhere starts the music, in a format Safari knows', first_tap)
        test('that tap opens the three players for good', every_player)
        test('the weather and the thunder are decoded', loops)
    finally:
        b.close()
    # another window, opened for the first time and with the sound off: to leave a page that has sounded may get this engine stuck (GStreamer, which an iPhone does not have)
    quiet = """<head><script>localStorage.setItem('hoyo19-cuenta','{"v":1,"act":null,"users":{},"prefs":{"snd":"0"},"su":null}')</script>"""
    touch = "<script>{const mm=matchMedia.bind(window);window.matchMedia=m=>/pointer:\\s*coarse/.test(m)?{matches:true,media:m,addEventListener(){},addListener(){}}:mm(m)}</script>"

    def phone(page, address):
        page = page.replace('<head>', quiet, 1)
        return page.replace('(pointer:coarse)', '(min-width:0px)').replace('<head>', '<head>' + touch, 1) if 'touch' in address else page
    srv, b = Server(phone), Safari(844, 390)
    try:
        test('the letter with the news can be read and closed on every phone', letter)
        test('what is stuck to the bottom of a card is there, held upright too', stuck)
    finally:
        b.close()
    print(f'{sum(results)} of {len(results)} passed')
    sys.exit(0 if results and all(results) else 1)


if __name__ == '__main__':
    main()
