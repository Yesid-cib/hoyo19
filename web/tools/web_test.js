#!/usr/bin/env node
/* Tests for the web version in a real browser: opened from a site, kept for playing without internet, installed, updated, and with
   Netlify's badge on it. It serves web/site from a folder of a site, with a server that can go down, be paused or get a new version.
   Run: node web/tools/web_test.js   (ONLY=<regexp> runs the tests whose name matches; NOBUILD=1 takes web/site as it is, and SITE=<folder> another one;
   GPU_ARGS=<flags> draws with the graphics card; BADGE=1 adds the tests of Netlify's badge) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');

const WEB = path.dirname(__dirname), SITE = process.env.SITE || path.join(WEB, 'site'), SESSION = 'hoyo19-webtest-' + process.pid;
/* a browser as a visitor has it: no sound before a tap */
process.env.AGENT_BROWSER_ARGS = '--mute-audio,--autoplay-policy=document-user-activation-required' + (process.env.GPU_ARGS ? ',' + process.env.GPU_ARGS : '');
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json'};

/* test-only, first thing in <head>: the page's errors, every <audio>, the round as the game hands it over, with ?coarse a touch screen,
   with ?app the page opened from its own icon, with ?carta the letter with the news unread, with ?iphone the browser of one, whose share sheet
   keeps what it is given in __shared, and with ?still a game that draws nothing in 3D until __draw is true: without a graphics card that is what takes the time */
const PRELUDE = `<script>
(() => {
  const q = new URLSearchParams(location.search), mm = matchMedia.bind(window);
  window.__errs = [];
  if (!q.has('carta')) try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }
  addEventListener('error', e => __errs.push(String(e.message)));
  addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  if (q.has('iphone')) for (const [k, value] of Object.entries({vendor: 'Apple Computer, Inc.', maxTouchPoints: 5, canShare: () => true, share: async d => { window.__shared = d.files }})) Object.defineProperty(navigator, k, {configurable: true, value});
  const say = (m, matches) => ({matches, media: m, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}});
  window.matchMedia = m => q.has('coarse') && /pointer:\\s*coarse/.test(m) || q.has('app') && /display-mode: standalone/.test(m) || q.has('full') && /display-mode: fullscreen/.test(m) ? say(m, true) : mm(m);
  window.__loads = 0; const load = HTMLMediaElement.prototype.load; HTMLMediaElement.prototype.load = function () { __loads++; return load.call(this) };
  window.__els = [];
  const Au = window.Audio; window.Audio = function (...a) { const e = new Au(...a); __els.push(e); return e }; window.Audio.prototype = Au.prototype;
  let T, R;
  if (q.has('still')) Object.defineProperty(window, 'THREE', {configurable: true, get: () => T, set: v => { T = v;
    Object.defineProperty(v, 'WebGLRenderer', {configurable: true, enumerable: true, get: () => R, set: C => { R = function (o) { const r = new C(o), draw = r.render; r.render = (...a) => { if (window.__draw) draw.apply(r, a) }; return r }; R.prototype = C.prototype }}) }});
  let real;
  Object.defineProperty(window, 'claude', {configurable: true, get: () => real, set: v => {
    real = v;
    const h = v && v.hot;
    if (h && typeof h.snapshot === 'function') { const o = h.snapshot; h.snapshot = function (fn) { window.__snapFn = fn; return o.apply(this, arguments) } }
  }});
})();
</script>`;

const LIB = `
const sleep = ms => new Promise(r => setTimeout(r, ms));
const $ = id => document.getElementById(id);
const screen = () => { const m = document.querySelector('.modal.on'); return m ? m.id : null };
async function waitFor(f, ms = 20000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out: ' + f); await sleep(80) } }
const snap = () => window.__snapFn ? __snapFn() : null;
const songs = () => __els.filter(e => !e.paused && e.currentTime > 0).length;
const version = () => document.querySelector('script[data-v^="web-"]').dataset.v;
const names = async () => { const o = {}; for (const k of (await caches.keys()).sort()) o[k] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname.split('/golf/')[1]).sort(); return o };
async function toMenu() { if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro') && screen()); if (screen() === 'mHome') ($('hGuest') || $('homeBox').querySelector('.hit')).click(); await waitFor(() => screen() === 'mMenu') }
/* what a finger can press on the screen now, and the part of it that is seen */
function controls() {
  return [...document.querySelectorAll('button,a[href],input,summary')].filter(e => !e.disabled && e.type !== 'file').map(e => { const r = e.getBoundingClientRect(); return {e, r} })
    .filter(({e, r}) => r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && getComputedStyle(e).visibility !== 'hidden' && e.checkVisibility({checkOpacity: true}))
    .filter(({e, r}) => { const x = Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2)), t = document.elementsFromPoint(x, y).filter(k => k.id !== 'nl-badge-frame')[0]; return t && (e.contains(t) || t.contains(e)) });
}
/* every element that is seen on the stage: where, and the size of its letters. The same whether the stage is turned or not */
function shape() {
  const rot = document.body.classList.contains('rot'), out = {};
  const name = e => { const p = []; for (; e && e.id !== 'stage'; e = e.parentElement) { if (e.id) { p.unshift('#' + e.id); break } p.unshift(e.tagName.toLowerCase() + [...e.parentElement.children].indexOf(e)) } return p.join('>') };
  for (const e of $('stage').querySelectorAll('*')) {
    if (e.parentElement.closest('svg') || !e.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) continue;
    const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
    out[name(e)] = [...(rot ? [r.top, innerWidth - r.right, r.height, r.width] : [r.left, r.top, r.width, r.height]).map(v => +v.toFixed(1)), parseFloat(getComputedStyle(e).fontSize)];
  }
  return out;
}
/* what Netlify's badge covers: controls, with the 5 px around it that take the taps, and words */
function covered() {
  const l = innerWidth - 213, t = innerHeight - 63, out = controls().filter(({r}) => r.right > l + .5 && r.bottom > t + .5).map(({e}) => e.id || e.textContent.trim().slice(0, 20) || e.className);
  for (const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); w.nextNode();) {
    const n = w.currentNode, e = n.parentElement; if (!n.data.trim() || !e.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) continue;
    const g = document.createRange(); g.selectNodeContents(n);
    for (const r of g.getClientRects()) {
      const x0 = Math.max(r.left, innerWidth - 208), x1 = Math.min(r.right, innerWidth - 18), y0 = Math.max(r.top, innerHeight - 58), y1 = Math.min(r.bottom, innerHeight - 18);
      if (x1 - x0 > 1 && y1 - y0 > 2 && document.elementsFromPoint((x0 + x1) / 2, (y0 + y1) / 2).includes(e)) { out.push('«' + n.data.trim().slice(0, 30) + '»'); break }
    }
  }
  return out;
}
`;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function ab(...a) {
  return execFileSync('timeout', ['100', 'agent-browser', '--session', SESSION, ...a], {encoding: 'utf8', timeout: 110000, stdio: ['ignore', 'pipe', 'pipe']}).trim();
}
function js(body) {
  const code = `(async () => { ${LIB}\nconst __r = await (async () => { ${body} })(); return JSON.stringify(__r === undefined ? null : __r) })()`;
  const out = ab('eval', '-b', Buffer.from(code).toString('base64')).split('\n').pop();
  return JSON.parse(JSON.parse(out));
}
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) };
const yes = (v, what) => { if (!v) throw new Error(what) };

/* the site, served from its own process because agent-browser calls block this one. GET /__mode/<ok|down|paused|new|sounds> changes how it behaves:
   new is the site with another version, and sounds one that also has other sounds */
function serveForever() {
  let mode = 'ok';
  const srv = http.createServer((req, rsp) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/__mode/')) { mode = u.pathname.split('/')[2]; rsp.end(mode); return }
    if (mode === 'down') { req.socket.destroy(); return }
    if (mode === 'paused') { rsp.writeHead(503); rsp.end('Site not available'); return }
    const rel = u.pathname.startsWith('/golf/') ? u.pathname.slice(6) || 'index.html' : '\0', f = path.join(SITE, rel);
    if (rel === '\0' || !f.startsWith(SITE + path.sep) || !fs.existsSync(f)) { rsp.writeHead(404); rsp.end(); return }
    let body = fs.readFileSync(f);
    if (rel === 'index.html' || rel === 'sw.js') {
      let t = body.toString('utf8');
      if (mode === 'new' || mode === 'sounds') t = t.replace(/web-[0-9a-f]{10}/g, 'web-0000000000');
      if (mode === 'sounds') t = t.replace(/SOUNDS_VERSION = "\w+"/, 'SOUNDS_VERSION = "otros"');
      if (rel === 'index.html') t = t.replace('<head>', () => '<head>\n' + PRELUDE);
      if (u.searchParams.has('coarse')) t = t.replace(/@media\s*\(pointer:\s*coarse\)/g, '@media all').replace(/<style media="[^"]*">/g, m => m.replace('(pointer:coarse)', '(min-width:0)'));
      body = Buffer.from(t);
    }
    if (mode === 'new' && rel === 'js/app.js') body = Buffer.concat([body, Buffer.from('\nwindow.__new = 1;')]);
    rsp.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache'});
    rsp.end(body);
  });
  srv.listen(0, '127.0.0.1', () => console.log(srv.address().port));
}
function serve() {
  const child = spawn(process.execPath, [__filename, '--serve'], {stdio: ['ignore', 'pipe', 'inherit']});
  return new Promise((res, rej) => {
    child.stdout.once('data', d => res({child, port: +String(d).trim()}));
    child.once('exit', c => rej(new Error('server exited ' + c)));
  });
}

const results = [];
function test(name, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  const t = Date.now();
  try { fn(); results.push(true); console.log(`ok   - ${name} (${Math.round((Date.now() - t) / 1000)} s)`) }
  catch (e) { results.push(false); console.log('FAIL - ' + name + ': ' + String(e.stderr ? `${e.stderr}`.trim() : e.message).split('\n')[0].slice(0, 400)) }
}

async function main() {
  if (!process.env.NOBUILD) execFileSync('python3', ['-I', path.join(WEB, 'build_web.py')], {stdio: 'inherit'});
  const srv = await serve(), ORIGIN = `http://127.0.0.1:${srv.port}`, HOME = ORIGIN + '/golf/';
  const mode = m => execFileSync('curl', ['-s', `${ORIGIN}/__mode/${m}`]);
  const size = (w, h) => ab('set', 'viewport', String(w), String(h), '1');
  const open = (q = '') => { ab('open', HOME + q); const end = Date.now() + 60000; for (;;) { try { if (js(`return !!screen() && !$('load')`)) return } catch (e) { /* loading */ } if (Date.now() > end) throw new Error('the game does not open'); sleepSync(300) } };
  /* nothing of the page is left: its accounts, its round, its worker and its copies */
  const wipe = () => { try { js(`if (window.claude && claude.hot) claude.hot.snapshot(null); localStorage.clear(); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); return 1`) } catch (e) { /* first page */ } };
  const kept = () => js(`await navigator.serviceWorker.ready; await waitFor(() => navigator.serviceWorker.controller); return 1`);
  const tap = (x, y) => { ab('mouse', 'move', String(x), String(y)); ab('mouse', 'down'); ab('mouse', 'up') };
  try {
    for (let i = 0; ; i++) { try { size(740, 360); break } catch (e) { if (i === 3) throw e; sleepSync(2000) } }

    test('the web version opens without errors, and knows that it is not installed', () => {
      open();
      eq(js(`return [__errs, window.H19WEB, typeof claude.use]`), [[], {installed: false}, 'undefined'], '[errors, H19WEB, claude.use]');
    });
    test('a computer in full screen (F11) is not the installed game; a phone is', () => {
      open('?still&full'); eq(js(`return H19WEB.installed`), false, 'computer');
      open('?still&full&coarse'); eq(js(`return H19WEB.installed`), true, 'phone');
    });
    test('a key held down does not start the players again and again', () => {
      open('?still');
      eq(js(`const key = repeat => dispatchEvent(new KeyboardEvent('keydown', {key: 'w', code: 'KeyW', repeat})); key(false); const n = __loads; for (let i = 0; i < 9; i++) key(true); return [n > 0, __loads - n]`), [true, 0], '[the press opens them, times more while held]');
    });
    test('a tap anywhere starts the music, and nothing before it', () => {
      eq(js(`await sleep(1500); return songs()`), 0, 'songs before');
      tap(300, 40);
      js(`await waitFor(() => songs() === 1, 15000); return 1`);
    });
    test('the account is exported as a file', () => {
      wipe(); open('?still');
      eq(js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); $('hName').value = 'Ana'; $('homeBox').querySelector('.hit').click(); await waitFor(() => screen() === 'mMenu');
        const got = [], c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { got.push(this.download) };
        $('mStat').click(); await sleep(200); const label = $('stExp').textContent; $('stExp').click(); HTMLAnchorElement.prototype.click = c; return [label, got]`), ['Exportar', ['19banderas-ana.json']], '[button, file]');
    });
    test('an account taken out goes in again on a clean browser, with its name, its clothes and its statistics', () => {
      const was = {name: 'Ana María', made: '2026-12-20', look: {cam: 5, bus: 3, pan: 3, cin: 2, zap: 2, cab: 6, gaf: 1, piel: 3, gua: 1, car: 6, tal: 6, tap: 2, sin: ['vieja-escuela.ogg']},
        st: {rounds: 4, holes: 36, strokes: 160, toPar: 16, res: [1, 5, 14, 12, 3, 1], hio: 0, fw: [14, 28], gir: [12, 36], putts: [66, 36], drive: 231, longPutt: 7.4, chipIn: 1, best: {9: {tp: 2, t: 38, d: '2026-12-23'}}},
        hist: [{d: '2026-12-23', n: 9, t: 38, tp: 2, df: 'mix', tee: 'n', adj: .3}], logros: {vuelta: '2026-12-20', birdie: '2026-12-21'}, retos: {'2026-12-22': {n: 2, best: 3, ok: true, par: 4, goal: -1}}, pal: [[7, 2], [3, 0]]};
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webtest-')), users = `Object.values((JSON.parse(localStorage.getItem('hoyo19-cuenta')) || {users: {}}).users)`;
      try {
        /* a download, and the share sheet of an iPhone */
        for (const q of ['', '&iphone']) {
          open('?still'); wipe(); js(`localStorage.setItem('hoyo19-cuenta', ${JSON.stringify(JSON.stringify({v: 1, act: 'u1', users: {u1: was}, prefs: {}, su: null}))}); return 1`); open('?still' + q);
          const [name, text] = js(`await toMenu(); $('mStat').click(); await waitFor(() => screen() === 'mStats'); let blob, name; const U = URL.createObjectURL, c = HTMLAnchorElement.prototype.click;
            URL.createObjectURL = b => { if (/json/.test(b.type)) blob = b; return U.call(URL, b) }; HTMLAnchorElement.prototype.click = function () { name = this.download }; $('stExp').click(); await sleep(200); URL.createObjectURL = U; HTMLAnchorElement.prototype.click = c;
            if (${!!q}) { blob = (window.__shared || [])[0]; name = blob && blob.name } return [name || '', blob ? await blob.text() : '']`);
          yes(/^19banderas-ana[a-z-]*\.json$/.test(name), `no file comes out${q}: «${name}»`);
          const {user} = JSON.parse(text); eq([user.name, user.look, user.st], [was.name, was.look, was.st], 'what comes out' + q); fs.writeFileSync(path.join(dir, name), text);
          wipe(); open('?still' + q);
          eq(js(`await toMenu(); $('mStat').click(); await waitFor(() => screen() === 'mStats'); let n = 0; $('impF').addEventListener('click', e => { n++; e.preventDefault() }, {once: true}); $('stImp').click(); return [${users}.length, $('stImp').textContent, n]`), [0, 'Importar cuenta', 1], '[accounts before, button, it asks for the file]');
          ab('upload', '#impF', path.join(dir, name));
          const r = js(`await waitFor(() => ${users}.length); return [${users}, screen(), $('statBox').textContent, __errs]`);
          eq(r[0], [user], 'what goes in' + q); eq([r[1], r[2].includes('Ana María'), r[3]], ['mStats', true, []], '[screen, its name there, errors]' + q);
        }
      } finally { fs.rmSync(dir, {recursive: true, force: true}) }
    });
    test('the first time the letter with the news opens with its poster, and without internet too once the game is kept', () => {
      const letter = () => js(`if (window.__introSkip) __introSkip(); await waitFor(() => $('mNews').classList.contains('on')); const i = $('newsImg'); await waitFor(() => i.complete); await i.decode().catch(() => {}); const r = i.getBoundingClientRect();
        return [i.naturalWidth > 0, r.width > 100 && r.height > 150, $('newsBox').classList.contains('solo'), __errs]`), whole = [true, true, false, []];
      wipe(); open('?still&carta'); eq(letter(), whole, 'with internet [the poster is drawn, its size, the letter alone, errors]');
      kept(); mode('down');
      try { open('?still&carta'); eq(letter(), whole, 'without it') } finally { mode('ok'); wipe() }
    });
    test('without internet the game opens, with its fonts and the music already heard', () => {
      open('?still'); kept(); open('?still'); tap(300, 40);
      js(`await waitFor(() => songs() === 1, 15000); await sleep(500); return 1`);
      mode('down'); open('?still'); tap(300, 40);
      try { eq(js(`await waitFor(() => songs() === 1, 15000); await document.fonts.load('800 20px Sora'); return [__errs, document.fonts.check('800 20px Sora'), !!window.THREE]`), [[], true, true], '[errors, font, three]') }
      finally { mode('ok') }
    });
    test('if the site is paused, the kept game opens', () => {
      open('?still'); kept();
      mode('paused');
      try { open('?still'); eq(js(`return [__errs.length, !!window.THREE]`), [0, true], '[errors, three]') } finally { mode('ok') }
    });
    test('music that did not come for want of internet comes when it is back', () => {
      wipe(); open('?still'); kept(); js(`for (const k of await caches.keys()) if (k.includes('audio')) await caches.delete(k); return 1`);
      mode('down');
      try { open('?still'); tap(300, 40); eq(js(`await sleep(2500); return songs()`), 0, 'songs without internet') } finally { mode('ok') }
      js(`await waitFor(() => songs() === 1, 20000); return 1`);
    });
    test('the radio without internet: it says so and goes off; later it plays, and then it makes do with the songs it has', () => {
      wipe(); open('?still'); kept();
      js(`await toMenu(); $('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('go').click(); await waitFor(() => snap() && snap().phase === 'aim' && !screen(), 40000);
        const s = snap(), c = s.ct; Object.assign(s.players[0], {x: c.x + Math.cos(c.a) * 40, y: c.y + Math.sin(c.a) * 40, k: 1}); s.phase = 'wait'; claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', JSON.stringify({v: version(), s})); return 1`);
      ab('open', HOME + '?still'); js(`await waitFor(() => window.__errs && document.body && !$('load') && !$('cartw').hidden, 60000); if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); return 1`);
      const press = id => { const [x, y] = js(`const r = $('${id}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`); tap(x, y) }, on = `$('cRadio').getAttribute('aria-pressed') === 'true'`;
      mode('down');
      try { press('cRadio'); eq(js(`await waitFor(() => !(${on}), 15000); return [songs(), /internet/.test($('toast').textContent), $('cNext').disabled]`), [0, true, true], '[songs, it says why, «next» is off]') } finally { mode('ok') }
      press('cRadio'); js(`await waitFor(() => songs() === 1, 20000); return 1`);
      mode('down');
      try { press('cNext'); eq(js(`await sleep(500); await waitFor(() => songs() === 1, 20000); return ${on}`), true, 'the radio is on') } finally { mode('ok') }
      eq(js(`return __errs`), [], 'errors'); wipe();
    });
    test('the unfinished round comes back', () => {
      open('?still');
      js(`await toMenu(); $('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('go').click(); await waitFor(() => snap() && snap().phase === 'aim' && !screen(), 40000); return 1`);
      const was = js(`return [snap().seed, snap().phase]`);
      ab('open', HOME + '?still');
      eq(js(`await waitFor(() => !$('load') && snap(), 40000); return [snap().seed, snap().phase]`), was, '[course, phase]'); wipe();
    });
    test('a new version arrives by itself: it takes the place of the old one, keeps the sounds and drops the round of the other', () => {
      open('?still'); kept();
      js(`localStorage.setItem('hoyo19-app-ronda', JSON.stringify({v: version(), s: {v: 2, phase: 'aim'}})); claude.hot.snapshot(null); await (await caches.open('hoyo19-audio-prueba')).put('audio/x', new Response('x')); return 1`);
      const old = js(`return version()`);
      mode('new');
      try {
        open('?still');
        eq(js(`return [version(), window.__new || 0]`), ['web-0000000000', 1], '[version of the page, its own scripts]');
        const r = js(`for (let i = 0; i < 100 && (await caches.keys()).some(k => k === 'hoyo19-${old}'); i++) await sleep(100); return [version(), snap(), Object.keys(await names()), localStorage.getItem('hoyo19-app-ronda')]`);
        eq(r[0], 'web-0000000000', 'version'); eq([r[1], r[3]], [null, null], 'round');
        yes(r[2].includes('hoyo19-web-0000000000') && !r[2].includes('hoyo19-' + old) && !r[2].includes('hoyo19-audio-prueba'), 'copies: ' + r[2]);
      } finally { mode('ok') }
    });
    test('installed, it brings every sound in its format', () => {
      wipe(); open('?app&still');
      const want = fs.readdirSync(path.join(SITE, 'audio')).filter(f => !f.endsWith('.m4a')).map(f => 'audio/' + f).sort();
      const r = js(`const all = async () => { const o = await names(), k = Object.keys(o).find(k => k.startsWith('hoyo19-audio-')); return k ? o[k] : [] };
        for (let i = 0; i < 200 && (await all()).length < ${want.length}; i++) await sleep(100); await sleep(500); return [await all(), H19WEB.installed]`);
      eq(r, [want, true], '[sounds, installed]');
    });
    test('installed, a new version with other sounds brings them as it arrives', () => {
      open('?app&still'); kept();
      mode('sounds');
      try {
        open('?app&still');
        const r = js(`const all = async () => (await names())['hoyo19-audio-otros'] || []; for (let i = 0; i < 200 && (await all()).length < 12; i++) await sleep(100); return [version(), (await all()).length]`);
        eq(r, ['web-0000000000', fs.readdirSync(path.join(SITE, 'audio')).filter(f => !f.endsWith('.m4a')).length], '[version, sounds]');
      } finally { mode('ok') }
    });
    test('«Instalar» is in the menu of the web, and not in the installed game', () => {
      open('?app&still'); js(`await toMenu(); return 1`);
      eq(js(`return [...document.querySelectorAll('#mMenu .links button')].filter(b => b.checkVisibility()).map(b => b.textContent)`), ['Cómo se juega', 'Ajustes', 'Inicio'], 'installed');
      open('?still'); js(`await toMenu(); return 1`);
      eq(js(`return [...document.querySelectorAll('#mMenu .links button')].filter(b => b.checkVisibility()).map(b => b.textContent)`), ['Cómo se juega', 'Ajustes', 'Instalar', 'Inicio'], 'web');
    });
    test('the panel says how to install on Android and on iPhone, and fits', () => {
      open('?still');
      const want = ['https://github.com/Yesid-cib/hoyo19#instalar', 'https://github.com/Yesid-cib/hoyo19/releases/latest/download/19Banderas.apk'];
      for (const [w, h] of [[667, 331], [740, 360], [914, 411], [390, 664], [1366, 768]]) {
        size(w, h);
        const r = js(`if (screen() !== 'mMenu') await toMenu(); await sleep(150); $('mInsB').click(); await sleep(150); const c = document.querySelector('#mIns .card'); const o = [screen(), [...c.querySelectorAll('a[href]')].map(a => a.href), /Android/.test(c.textContent) && /iPhone/.test(c.textContent) && /Safari/.test(c.textContent), c.scrollHeight <= c.clientHeight + 1 && c.scrollWidth <= c.clientWidth + 1]; $('mIns').querySelector('.back').click(); return o`);
        eq(r, ['mIns', want, true, true], `${w}x${h} [screen, links, text, fits]`);
      }
      size(740, 360);
    });
    test('on a phone the title is not under the card and no word is cut in two', () => {
      const bad = [];
      open('?still&coarse');
      for (const [w, h] of [[568, 320], [667, 331], [667, 375], [740, 360], [844, 390], [914, 411]]) {
        size(w, h);
        const r = js(`await sleep(200); const o = [], g = document.createRange(), box = e => { g.selectNodeContents(e); return g.getBoundingClientRect() };
          if (screen() !== 'mHome') { if (screen() !== 'mMenu') document.querySelector('.modal.on .back').click(); $('mHomeB').click(); await waitFor(() => screen() === 'mHome') } if (window.__introSkip) __introSkip();
          const t = box(document.querySelector('.logo')), c = $('homeBox').getBoundingClientRect(), p = document.querySelector('.hsub .beta');
          if (t.right > c.left - 6) o.push('title to ' + Math.round(t.right) + ', card from ' + Math.round(c.left));
          if (p.scrollWidth > p.clientWidth || box(p).width > p.clientWidth - 12) o.push('BETA is squeezed');
          await toMenu(); $('tReto').click(); await waitFor(() => screen() === 'mReto');
          for (const b of document.querySelectorAll('#retoBox .kpi b')) for (const n of ['Atardecer', 'Despejado', 'Tormenta', '1000 yd']) { b.textContent = n; if (box(b).height > parseFloat(getComputedStyle(b).fontSize) * 1.6) { o.push(n + ' in two lines'); break } }
          return o`);
        if (r.length) bad.push(`${w}x${h}: ${[...new Set(r)]}`);
      }
      size(740, 360);
      eq(bad, [], 'covered or cut');
    });
    test('upright and on a computer the title fits, above the card', () => {
      const bad = [];
      open('?still');
      for (const [w, h] of [[360, 640], [390, 844], [820, 1180], [1024, 768], [1366, 768], [1920, 1080]]) {
        size(w, h);
        const r = js(`await sleep(200); if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro') && screen() === 'mHome');
          const e = document.querySelector('.logo'), g = document.createRange(); g.selectNodeContents(e); const t = g.getBoundingClientRect(), c = $('homeBox').getBoundingClientRect(), o = [];
          if (t.left < 8 || t.right > innerWidth - 8 || t.top < 0) o.push('leaves the window: ' + [t.left, t.right, t.top].map(Math.round));
          if (t.bottom > c.top - 6) o.push('title to ' + Math.round(t.bottom) + ', card from ' + Math.round(c.top)); return o`);
        if (r.length) bad.push(`${w}x${h}: ${r}`);
      }
      size(740, 360);
      eq(bad, [], 'covered or cut');
    });
    test('the button that starts a round is in sight without scrolling', () => {
      const bad = [];
      open('?still');
      for (const [w, h] of [[1366, 768], [1366, 650], [1280, 720], [820, 1180], [390, 844], [914, 411], [740, 360]]) {
        size(w, h);
        const r = js(`await sleep(200); if (screen() === 'mHome') await toMenu(); if (screen() === 'mMenu') $('mPlay').click(); await waitFor(() => screen() === 'mStart');
          const o = [], see = n => { document.querySelector('#mStart .card').scrollTop = 0; const g = $('go').getBoundingClientRect(), t = document.elementFromPoint(g.x + g.width / 2, g.y + g.height - 3); if (t !== $('go')) o.push(n + (n > 1 ? ' players' : ' player')) };
          see(1); while (document.querySelectorAll('#plist .pl').length < 4) { $('addP').click(); await sleep(60) } see(4);
          while (document.querySelector('#plist .x')) { document.querySelector('#plist .x').click(); await sleep(60) } return o`);
        if (r.length) bad.push(`${w}x${h}: ${r}`);
      }
      size(740, 360);
      eq(bad, [], 'hidden for');
    });
    test('a phone held upright opens the game on its side: the opening, the letter, the title and the menu, each with its buttons at hand', () => {
      const press = sel => { const p = js(`const e = document.querySelector('${sel}'), r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y); return [x, y, !!t && (t === e || e.contains(t)), r.height > r.width]`); eq(p.slice(2), [true, true], sel + ' [it is on top, it is drawn on its side]'); tap(p[0], p[1]) };
      for (const [w, h] of [[390, 844], [375, 553], [440, 956]]) {
        wipe(); size(w, h); ab('open', HOME + '?still&coarse&carta');
        eq(js(`const at = (e, p) => getComputedStyle(e, p).transform; await waitFor(() => window.claude && document.body.classList.contains('rot'), 30000); const i = document.querySelector('#intro .iwrap'), l = $('load') || document.body.appendChild(Object.assign(document.createElement('div'), {id: 'load', textContent: 'x'})), s = $('stage'), was = s.getAttribute('style'), box = e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) }, turned = e => at(e).startsWith('matrix(0, 1, -1, 0');
          s.removeAttribute('style'); const o = [i ? turned(i) : 'no intro', turned(l), box(l), turned(s), box(s)]; s.setAttribute('style', was); l.remove(); return o`), [true, true, [0, 0, w, h], true, [0, 0, w, h]], `${w}x${h} [the opening is turned; the word of the loading, and it fills the screen; the stage before the game takes it, and it fills the screen]`);
        js(`if (window.__introSkip) __introSkip(); await waitFor(() => $('mNews').classList.contains('on') && $('newsImg').complete); await sleep(700); return 1`);
        press('#newsOk'); js(`await waitFor(() => !$('mNews').classList.contains('on')); return 1`);
        press('#hName'); press('#hGuest'); js(`await waitFor(() => screen() === 'mMenu'); return 1`);
        press('#mPlay'); js(`await waitFor(() => screen() === 'mStart'); return 1`); eq(js(`return __errs`), [], 'errors');
      }
      wipe(); size(740, 360);
    });
    /* each screen in the two ways of holding the phone: it stays open, and only the size of the window changes */
    const ana = {name: 'Ana', made: '2026-12-20', look: {}, st: {rounds: 4, holes: 36, strokes: 160, toPar: 16, res: [1, 5, 14, 12, 3, 1], hio: 0, fw: [14, 28], gir: [12, 36], putts: [66, 36], drive: 231, longPutt: 7.4, chipIn: 1, best: {9: {tp: 2, t: 38, d: '2026-12-23'}}},
      hist: [{d: '2026-12-23', n: 9, t: 38, tp: 2, df: 'mix', tee: 'n', adj: .3}], logros: {vuelta: '2026-12-20', h19q: '2026-12-26', h19: '2026-12-27'}, oro: 'gua', caja: true, retos: {}, pal: []};
    const ALL = [[844, 390], [667, 375], [553, 375], [932, 430], [1180, 820]];
    const both = f => {
      const bad = [], look = (what, go, sizes = [[844, 390]]) => {
        js(`${go}; await sleep(350); return 1`);
        for (const [w, h] of sizes) {
          size(w, h); const a = js(`await sleep(300); return [document.body.classList.contains('rot'), shape()]`); size(h, w); const b = js(`await sleep(300); return [document.body.classList.contains('rot'), shape()]`);
          if (a[0] || !b[0]) bad.push(`${what} ${w}x${h}: turned on its side ${a[0]}, upright ${b[0]}`);
          const keys = [...new Set([...Object.keys(a[1]), ...Object.keys(b[1])])], off = keys.filter(k => !a[1][k] || !b[1][k] || a[1][k].some((v, i) => Math.abs(v - b[1][k][i]) > 1.01));
          if (keys.length < 5) bad.push(`${what} ${w}x${h}: only ${keys.length} things are seen`);
          if (off.length) bad.push(`${what} ${w}x${h}: ${off.length} of ${keys.length}, as ${off[0]} ${JSON.stringify(a[1][off[0]])} -> ${JSON.stringify(b[1][off[0]])}`);
        }
        size(844, 390);
      };
      open('?still&coarse'); wipe(); js(`localStorage.setItem('hoyo19-cuenta', ${JSON.stringify(JSON.stringify({v: 1, act: 'u1', users: {u1: ana}, prefs: {}, su: null}))}); return 1`); size(844, 390); open('?still&coarse&carta');
      f(look); eq(js(`return __errs`), [], 'errors'); wipe(); size(740, 360); eq(bad, [], 'not the same');
    };
    const back = `document.querySelector('.modal.on .back').click(); await waitFor(() => screen() === 'mMenu')`, pastNews = `if (window.__introSkip) __introSkip(); await waitFor(() => $('mNews').classList.contains('on')); $('newsOk').click(); await toMenu()`;
    test('held upright, every menu is the one it is on its side, turned a quarter', () => both(look => {
      look('the letter', `if (window.__introSkip) __introSkip(); await waitFor(() => $('mNews').classList.contains('on') && $('newsImg').complete); await sleep(600)`, ALL);
      look('the title', `$('newsOk').click(); await waitFor(() => screen() === 'mHome')`, ALL);
      look('the menu', `await toMenu()`, ALL);
      look('a new round', `$('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('addP').click(); await sleep(60); $('addP').click()`, ALL.filter(v => v[0] > 600));
      look('its rules', `document.querySelector('#mStart .rules').open = true`);
      /* the smallest iPhone in Safari, between its bars, has its own (turned.css): there every choice is read whole and in one line */
      size(375, 553); eq(js(`await sleep(300); return [...document.querySelectorAll('#mStart .seg button')].filter(e => { if (!e.getClientRects().length) return false; const g = document.createRange(); g.selectNodeContents(e); const a = g.getBoundingClientRect(), b = e.getBoundingClientRect(); return g.getClientRects().length > 1 || a.left < b.left - 1 || a.top < b.top - 1 || a.right > b.right + 1 || a.bottom > b.bottom + 1 }).map(e => e.textContent)`), [], 'choices of a new round that are not read whole'); size(844, 390);
      look('the challenge', `${back}; $('tReto').click(); await waitFor(() => screen() === 'mReto')`);
      look('the wardrobe', `${back}; $('mRopaB').click(); await waitFor(() => screen() === 'mRopa')`, ALL);
      look('the settings', `${back}; $('mSetB').click(); await waitFor(() => screen() === 'mSet')`, ALL);
      look('moving the buttons', `$('layB').click(); await waitFor(() => document.body.classList.contains('lay'))`);
      look('how to play', `$('layOk').click(); await waitFor(() => screen() === 'mSet'); $('setX').click(); await waitFor(() => screen() === 'mMenu'); $('mHowB').click(); await waitFor(() => screen() === 'mHow')`);
      look('how to install it', `${back}; $('mInsB').click(); await waitFor(() => screen() === 'mIns')`);
    }));
    test('held upright, the statistics and the prize are the ones on its side, turned a quarter', () => both(look => {
      look('the statistics', `${pastNews}; $('mStat').click(); await waitFor(() => screen() === 'mStats')`, ALL);
      look('the end of the statistics', `$('statBox').scrollTop = 1e6`);
      look('the prize, closed', `document.querySelector('[data-h19=gift]').click(); await waitFor(() => screen() === 'mGift' && !$('gHint').hidden); await sleep(400)`);
      look('the prize, open', `for (let i = 0; i < 6; i++) { $('mGift').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})); await sleep(60) } await waitFor(() => !$('gBox').hidden); await sleep(700)`, ALL);
      eq(js(`const r = $('gBox').getBoundingClientRect(); return [document.body.classList.contains('rot'), r.left > innerWidth * .5]`), [false, true], '[on its side, the words are beside the prize]');
    }));
    test('held upright, the round and the practice are the ones on its side, turned a quarter', () => both(look => {
      look('the practice', `${pastNews}; $('mPrac').click(); await waitFor(() => snap() && snap().practice && snap().phase === 'aim' && !screen(), 40000); await sleep(1500)`);
      look('the places to practise', `$('bCard').click(); await waitFor(() => screen() === 'mZone')`, ALL);
      look('a round', `$('zMenu').click(); await waitFor(() => screen() === 'mMenu'); $('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('go').click(); await waitFor(() => snap() && snap().phase === 'aim' && !screen(), 40000); await sleep(1500)`, ALL);
      look('the card', `$('bCard').click(); await waitFor(() => screen() === 'mCard'); await sleep(1300)`, ALL);
      look('the rangefinder', `$('cClose').click(); await waitFor(() => !screen()); await sleep(500); $('bVisor').click(); await sleep(900)`);
      look('the green', `$('bVisor').click(); await sleep(900); $('bGreen').click(); await sleep(1500)`);
    }));
    test('held upright, the cart and the end of a hole are the ones on its side, turned a quarter', () => both(look => {
      /* the round as it was saved after some change, found by the game when it opens */
      const saved = (change, ready) => { js(`const s = snap(); ${change}; claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', JSON.stringify({v: version(), s})); return 1`); ab('open', HOME + '?still&coarse'); js(`await waitFor(() => window.__errs && document.body && !$('load') && ${ready}, 60000); if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); return 1`) };
      js(`${pastNews}; $('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('go').click(); await waitFor(() => snap() && snap().phase === 'aim' && !screen(), 40000); return 1`);
      saved(`const c = s.ct; Object.assign(s.players[0], {x: c.x + Math.cos(c.a) * 40, y: c.y + Math.sin(c.a) * 40, k: 1}); s.phase = 'wait'`, `!$('cartw').hidden`); look('the cart', `await sleep(900)`, ALL);
      const END = `s.honor = s.players.map((p, i) => i); s.hi = n - 1; s.players.forEach(p => { p.scores = Array(n).fill(4); p.done = true })`;
      saved(`const n = 1; s.phase = 'hole'; ${END}`, `screen() === 'mEnd'`); look('the end of the hole', `await sleep(300)`);
      saved(`const n = s.n; s.phase = 'final'; ${END}`, `screen() === 'mEnd'`); look('the end of the round', `await sleep(300)`, ALL);
    }));
    /* a stand-in of the same size and place: the badge is 190x40 with 18 px to the edges, and takes the taps 5 px around it.
       Only with BADGE=1: the version with these screens is not served from Netlify, and other hosts have no badge */
    if (process.env.BADGE) for (const [w, h, q] of [[914, 411, '&coarse'], [844, 331, '&coarse'], [740, 360, '&coarse'], [667, 331, '&coarse'], [390, 844, '&coarse'], [1366, 768, '']]) {
      test(`with Netlify's badge at ${w}x${h}, nothing is under it on any screen`, () => {
        const bad = [];
        const look = (what, go) => { const r = js(`${go}; await sleep(250); return covered()`); if (r.length) bad.push(`${what}: ${r}`) };
        const badge = () => js(`const f = document.createElement('iframe'); f.id = 'nl-badge-frame'; f.style.cssText = 'position:fixed;bottom:0;right:0;border:0;width:216px;height:92px;z-index:2147483645'; document.body.appendChild(f); return 1`);
        /* the round as it was saved after some change, found by the game when it opens */
        const saved = (change, ready) => {
          js(`const s = snap(); ${change}; claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', JSON.stringify({v: version(), s})); return 1`);
          ab('open', HOME + '?still' + q);
          js(`await waitFor(() => window.__errs && document.body && !$('load') && ${ready}, 60000); return 1`); badge();
        };
        const END = `s.honor = s.players.map((p, i) => i); s.hi = n - 1; s.players.forEach(p => { p.scores = Array(n).fill(4); p.done = true })`;
        const noHoles = `if (/undefined|NaN/.test($('endBox').textContent)) throw new Error('no scores: ' + $('endBox').textContent.slice(0, 80)); $('endBox').scrollTop = 1e6`;
        wipe(); size(w, h); open('?still' + q);
        badge();
        look('bienvenida', `if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro') && screen())`);
        look('menú', `await toMenu()`);
        look('nueva vuelta', `$('mPlay').click(); await waitFor(() => screen() === 'mStart')`);
        look('reto', `document.querySelector('#mStart .back').click(); $('tReto').click(); await waitFor(() => screen() === 'mReto')`);
        look('estadísticas', `document.querySelector('#mReto .back').click(); $('mStat').click(); await waitFor(() => screen() === 'mStats'); $('statBox').scrollTop = 1e6`);
        look('ajustes', `document.querySelector('#mStats .back').click(); $('mSetB').click(); await waitFor(() => screen() === 'mSet')`);
        look('cómo se juega', `$('setX').click(); $('mHowB').click(); await waitFor(() => screen() === 'mHow'); document.querySelector('#mHow .card').scrollTop = 1e6`);
        look('instalar', `document.querySelector('#mHow .back').click(); $('mInsB').click(); await waitFor(() => screen() === 'mIns')`);
        look('práctica', `document.querySelector('#mIns .back').click(); $('mPrac').click(); await waitFor(() => snap() && snap().practice && snap().phase === 'aim' && !screen()); await sleep(300); $('bCard').click(); await waitFor(() => screen() === 'mZone' && $('zList').children.length === 4)`);
        look('práctica, sin el menú', `$('zClose').click(); await waitFor(() => !screen())`);
        look('vuelta', `$('bCard').click(); await waitFor(() => screen() === 'mZone'); $('zMenu').click(); await waitFor(() => screen() === 'mMenu'); $('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('go').click(); await waitFor(() => snap() && snap().phase === 'aim' && !screen(), 40000); await sleep(500)`);
        look('tarjeta', `$('bCard').click(); await waitFor(() => screen() === 'mCard'); await sleep(1200)`);
        look('visor', `$('cClose').click(); await waitFor(() => !screen()); $('bVisor').click(); await sleep(500)`);
        look('green', `$('bVisor').click(); await sleep(400); $('bGreen').click(); await sleep(400)`);
        const gone = js(`const was = document.body.classList.contains('nfb'); $('nl-badge-frame').remove(); await sleep(100); return [was, document.body.classList.contains('nfb')]`);
        /* the ball 40 yd ahead of the cart: whoever plays drives to it */
        saved(`const c = s.ct; Object.assign(s.players[0], {x: c.x + Math.cos(c.a) * 40, y: c.y + Math.sin(c.a) * 40, k: 1}); s.phase = 'wait'`, `!$('cartw').hidden`);
        look('carrito', `const yes = [...document.querySelectorAll('#cartw .ped .db')].filter(e => e.checkVisibility()).length; if (${!!q} !== !!yes) throw new Error('pedals: ' + yes)`);
        saved(`const n = 1; s.phase = 'hole'; ${END}`, `screen() === 'mEnd'`); look('fin del hoyo', noHoles);
        saved(`const n = s.n; s.phase = 'final'; ${END}`, `screen() === 'mEnd'`); look('fin de la vuelta', noHoles);
        eq(bad, [], 'under the badge');
        eq(gone, [true, false], '[with it, hidden by the player]');
      });
    }
  } finally {
    try { ab('close') } catch (e) { /* already closed */ }
    srv.child.kill();
  }
  console.log(`${results.filter(r => r).length} of ${results.length} passed`);
  process.exit(results.length && results.every(r => r) ? 0 : 1);
}

if (process.argv.includes('--serve')) serveForever();
else main().catch(e => { console.error(e); process.exit(1) });
