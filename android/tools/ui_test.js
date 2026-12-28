#!/usr/bin/env node
/* Tests the game's menus on a phone held sideways, its opening animation and the hands that hold the card and the rangefinder, in a real browser.
   It builds the bundle, serves it from its own process and drives agent-browser.
   Run: node android/tools/ui_test.js */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-uitest-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};
/* phones held sideways: the user's (914x411), common Samsung sizes and a wide one */
const SIZES = [[914, 411], [800, 360], [740, 360], [1024, 480]];

/* test-only, first thing in <head>: page errors, the phone bridge, with ?coarse a touch screen as the phone reports it,
   and a log of the opening animation (when it started, whether it covered the screen, when it went); ?hold freezes it */
const PRELUDE = `<script>
(() => {
  const q = new URLSearchParams(location.search);
  /* the letter with the news has been read, but with ?carta */
  if (!q.has('carta')) try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }
  window.__errs = [];
  addEventListener('error', e => __errs.push(String(e.message)));
  addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  window.H19 = {vibrate() {}, saveFile() {}, version: () => '1.0'};
  if (q.has('coarse')) {
    const mm = matchMedia.bind(window);
    window.matchMedia = m => /pointer:\\s*coarse/.test(m) ? {matches: true, media: m, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}} : mm(m);
  }
  /* the game's snapshot function, and the scene it draws (for the welcome scenes) */
  let real;
  Object.defineProperty(window, 'claude', {configurable: true, get: () => real, set: v => {
    real = v;
    const h = v && v.hot;
    if (h && typeof h.snapshot === 'function') { const o = h.snapshot; h.snapshot = function (fn) { window.__snapFn = fn; return o.apply(this, arguments) } }
  }});
  const P = window.__perf = {scene: null, renders: 0};
  let T;
  Object.defineProperty(window, 'THREE', {configurable: true, enumerable: true, get() { return T }, set(v) {
    T = v;
    let W;
    Object.defineProperty(v, 'WebGLRenderer', {configurable: true, enumerable: true, get() { return W }, set(C) {
      W = function (o) { const r = new C(o), render = r.render; r.render = function (s, c) { if (!r.getRenderTarget()) { P.scene = s; P.renders++ } return render.call(this, s, c) }; return r };
      W.prototype = C.prototype;
    }});
  }});
  const L = window.__introLog = {};
  addEventListener('animationstart', e => {
    const t = e.target;
    if (t.id !== 'intro' || L.start != null) return;
    L.start = performance.now();
    const r = t.getBoundingClientRect();
    L.covers = r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight;
    if (q.has('hold')) for (const a of document.getAnimations()) { const el = a.effect && a.effect.target; if (el && el.closest && el.closest('#intro')) a.pause() }
  }, true);
  addEventListener('animationend', e => { if (e.target.id === 'intro' && L.ended == null) { L.ended = performance.now(); L.lasted = Math.round(e.elapsedTime * 1000) } }, true);
  new MutationObserver(() => { if (L.start != null && L.end == null && !document.getElementById('intro')) L.end = performance.now() }).observe(document.documentElement, {childList: true, subtree: true});
})();
</script>`;

/* page helpers, defined in each eval */
const LIB = `
const sleep = ms => new Promise(r => setTimeout(r, ms));
const $ = id => document.getElementById(id);
const screen = () => { const m = document.querySelector('.modal.on'); return m ? m.id : null };
const visible = el => !!(el && el.getClientRects().length);
const R = el => { const r = el.getBoundingClientRect(); return {l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height} };
async function waitFor(f, ms = 20000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out: ' + f); await sleep(100) } }
/* the version of each golfer drawn: it changes whenever the golfer's pose is worked out again */
function golferVersions() { const v = [], seen = new Set(); __perf.scene.traverseVisible(o => { const p = o.isMesh && o.geometry.attributes.position; if (p && p.usage === THREE.DynamicDrawUsage && !seen.has(p)) { seen.add(p); v.push(p.version) } }); return v }
async function noIntro() { if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')) }
/* what keeps the open screen from fitting: scrolling, leaving the window, text that does not fit its button */
function problems(state) {
  const P = [], m = document.querySelector('.modal.on');
  if (!m) return ['no screen open'];
  const box = m.id === 'mHome' ? m : m.querySelector('.card');
  const scroll = (el, what) => {
    if (el.scrollHeight > el.clientHeight + 1) P.push(what + ' scrolls ' + el.scrollHeight + '/' + el.clientHeight);
    if (el.scrollWidth > el.clientWidth + 1) P.push(what + ' scrolls sideways ' + el.scrollWidth + '/' + el.clientWidth);
    const r = R(el);
    if (r.t < -0.5 || r.l < -0.5 || r.b > innerHeight + 0.5 || r.r > innerWidth + 0.5) P.push(what + ' leaves the window');
  };
  scroll(box, m.id);
  if (m.id === 'mHome') scroll($('homeBox'), 'account card');
  for (const b of m.querySelectorAll('button')) if (visible(b) && (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)) P.push('text does not fit: ' + (b.id || b.textContent.trim().slice(0, 24)));
  if (state === 'start4rules') {
    const p = m.querySelector('.rules[open] .lsrb');
    if (!p || getComputedStyle(p).display === 'contents') P.push('no rules panel');
    else {
      scroll(p, 'rules panel');
      const r = R(p), go = R($('go')), sum = R(m.querySelector('.rules summary')), c = R(box);
      if (r.b > Math.min(go.t, sum.t) + 0.5) P.push('rules panel covers the bottom bar');
      if (r.r > c.r + 0.5 || r.t < c.t) P.push('rules panel leaves the card');
    }
  }
  return P;
}
/* the hands are pictures: where a point of one (in its own pixels) is on the screen */
function toScreen(el, x, y) {
  const c = getComputedStyle(el), P = el.offsetParent, r = P.getBoundingClientRect(), k = r.width / P.offsetWidth, M = new DOMMatrix(c.transform === 'none' ? '' : c.transform),
    [ox, oy] = c.transformOrigin.split(' ').map(parseFloat), u = x * el.offsetWidth / el.width - ox, v = y * el.offsetHeight / el.height - oy;
  return [r.left + (el.offsetLeft + ox + M.a * u + M.c * v + M.e) * k, r.top + (el.offsetTop + oy + M.b * u + M.d * v + M.f) * k];
}
/* the ball at the end of an arm, measured on its picture. The left one is read mirrored, so that the ball is always the top left end: its first row and its
   first column give the centre and the radius. c, r: on the screen; round: how far the free side is from a circle, as a share of the radius;
   rgb: the colour of the lit side, at: where that is on the screen; cut: points where the picture ends inside the window with the arm still going */
function hand(el) {
  const w = el.width, h = el.height, d = el.getContext('2d').getImageData(0, 0, w, h).data, X = x => el.classList.contains('hL') ? w - 1 - x : x;
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + X(x)) * 4 + 3] > 200, mean = a => a.reduce((p, q) => p + q, 0) / a.length;
  let x0 = w, y0 = h, ys = []; const xs = [];
  for (let y = 0; y < h; y++) {
    let x = 0; while (x < w && !on(x, y)) x++;
    if (x === w) continue;
    if (y0 === h) { y0 = y; for (let i = x; on(i, y); i++) xs.push(i) }
    if (x < x0) { x0 = x; ys = [] }
    if (x === x0) ys.push(y);
  }
  if (!xs.length) return null;
  const cx = mean(xs), cy = mean(ys), r = (cx - x0 + cy - y0) / 2;
  let round = 0;
  for (let a = 0; a <= 90; a += 10) { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); let t = 0; while (on(Math.round(cx - c * t), Math.round(cy - s * t))) t += .5; round = Math.max(round, Math.abs(t - r) / r) }
  const px = Math.round(cx - .35 * r), py = Math.round(cy - .35 * r), i = (py * w + X(px)) * 4, [A, B] = [toScreen(el, 0, 0), toScreen(el, w, 0)], k = Math.hypot(B[0] - A[0], B[1] - A[1]) / w;
  let cut = 0; const edge = (x, y) => { if (d[(y * w + x) * 4 + 3] > 200) { const [a, b] = toScreen(el, x, y); if (a > 1 && b > 1 && a < innerWidth - 1 && b < innerHeight - 1) cut++ } };
  for (let x = 0; x < w; x++) { edge(x, 0); edge(x, h - 1) } for (let y = 0; y < h; y++) { edge(0, y); edge(w - 1, y) }
  return {c: toScreen(el, X(cx), cy), r: r * k, round, rgb: [d[i], d[i + 1], d[i + 2]], at: toScreen(el, X(px) + .5, py + .5), cut};
}
/* what is written or drawn in the card that a hand covers */
function covered(box, hands) {
  const H = hands.map(e => { const r = R(e), d = e.getContext('2d').getImageData(0, 0, e.width, e.height).data; return (x, y) => { const i = Math.round((x - r.l) / r.w * e.width), j = Math.round((y - r.t) / r.h * e.height); return i >= 0 && j >= 0 && i < e.width && j < e.height ? d[(j * e.width + i) * 4 + 3] : 0 } });
  const hit = r => { for (let y = r.top; y <= r.bottom; y += 1.5) for (let x = r.left; x <= r.right; x += 1.5) if (H.some(f => f(x, y) > 90)) return true; return false }, out = [];
  const T = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), g = document.createRange();
  while (T.nextNode()) { const n = T.currentNode; if (!n.data.trim()) continue; g.selectNodeContents(n); if ([...g.getClientRects()].some(hit)) out.push(n.data.trim()) }
  if (hit($('nbMap').getBoundingClientRect())) out.push('the map');
  for (const b of box.querySelectorAll('.tabs button')) { const r = b.getBoundingClientRect(); if (hit(r) || document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) !== b) out.push('tab ' + b.textContent) }
  return out;
}
`;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function ab(...a) {
  return execFileSync('agent-browser', ['--session', SESSION, ...a], {encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe']}).trim();
}
function js(body) {
  const code = `(async () => { ${LIB}\nconst __r = await (async () => { ${body} })(); return JSON.stringify(__r === undefined ? null : __r) })()`;
  const out = ab('eval', '-b', Buffer.from(code).toString('base64')).split('\n').pop();
  return JSON.parse(JSON.parse(out));
}
function until(cond, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    let ok = false;
    try { ok = js(`return !!(${cond})`) } catch (e) { /* page loading */ }
    if (ok) return;
    if (Date.now() > end) throw new Error('timed out waiting for ' + cond);
    sleepSync(400);
  }
}
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) };
const yes = (v, what) => { if (!v) throw new Error(what) };
const noErrors = () => eq(js('return window.__errs'), [], 'page errors');

/* what is on the screen: the pixels of a screenshot (PNG of 8 bits, RGB or RGBA, as the browser writes it). at(x, y), in px of the page: [r, g, b] */
function photo() {
  const f = path.join(os.tmpdir(), `${SESSION}.png`);
  ab('screenshot', f);
  const b = fs.readFileSync(f), z = [];
  fs.unlinkSync(f);
  let w, h, n;
  for (let p = 8; p < b.length;) {
    const l = b.readUInt32BE(p), t = b.toString('latin1', p + 4, p + 8);
    if (t === 'IHDR') { w = b.readUInt32BE(p + 8); h = b.readUInt32BE(p + 12); n = b[p + 17] === 6 ? 4 : 3 }
    if (t === 'IDAT') z.push(b.subarray(p + 8, p + 8 + l));
    p += l + 12;
  }
  const d = zlib.inflateSync(Buffer.concat(z)), s = w * n, o = Buffer.alloc(s * h);
  for (let y = 0; y < h; y++) {
    const k = d[y * (s + 1)];
    for (let x = 0; x < s; x++) {
      const i = y * s + x, l = x < n ? 0 : o[i - n], u = y ? o[i - s] : 0, c = x < n || !y ? 0 : o[i - s - n], e = l + u - c, A = Math.abs(e - l), B = Math.abs(e - u), C = Math.abs(e - c);
      o[i] = d[y * (s + 1) + 1 + x] + (k === 1 ? l : k === 2 ? u : k === 3 ? (l + u) >> 1 : k === 4 ? (A <= B && A <= C ? l : B <= C ? u : c) : 0);
    }
  }
  const W = +ab('eval', 'innerWidth').split('\n').pop(), q = w / W;
  return {w: W, h: Math.round(h / q), at: (x, y) => { const i = (Math.round(y * q) * w + Math.round(x * q)) * n; return [o[i], o[i + 1], o[i + 2]] }};
}
const near = (a, b, d) => a.every((v, i) => Math.abs(v - b[i]) <= d);
const isWhite = c => Math.min(...c) > 185 && Math.max(...c) - Math.min(...c) < 32;
const isSkin = ([r, g, b]) => r > 140 && r - b > 45 && r - g > 18 && r - g < 90 && g > b;
const hue = ([r, g, b]) => { const M = Math.max(r, g, b), d = M - Math.min(r, g, b); return d < .35 * M || M < 40 ? null : 60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4) };

/* the bundle, served from its own process: agent-browser calls block this one */
function serveForever() {
  const srv = http.createServer((req, rsp) => {
    const u = new URL(req.url, 'http://x');
    const rel = path.normalize(decodeURIComponent(u.pathname)).replace(/^[/\\]+/, '');
    const f = path.join(ASSETS, rel);
    if (!f.startsWith(ASSETS + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { rsp.writeHead(404); rsp.end(); return }
    let body = fs.readFileSync(f);
    if (rel === path.join('www', 'index.html')) {
      let t = body.toString('utf8').replace('<head>', '<head>\n' + PRELUDE);
      if (u.searchParams.has('coarse')) t = t.replace(/@media\s*\(pointer:\s*coarse\)/g, '@media all');
      body = Buffer.from(t);
    }
    rsp.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store'});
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
/* ONLY=<regexp> runs just the tests whose names match it (the welcome-scene tests stand on their own) */
function test(name, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  try { fn(); results.push([true, name]); console.log('ok   - ' + name) }
  catch (e) { results.push([false, name]); console.log('FAIL - ' + name + ': ' + String(e.stderr ? `${e.stderr}`.trim() : e.message).split('\n')[0].slice(0, 400)) }
}

/* the open screen at every sideways size */
function fitsEverywhere(state) {
  const bad = [];
  for (const [w, h] of SIZES) {
    ab('set', 'viewport', String(w), String(h), '2');
    const p = js(`return problems('${state}')`);
    if (p.length) bad.push(`${w}x${h}: ${p.join('; ')}`);
  }
  ab('set', 'viewport', '914', '411', '2');
  if (bad.length) throw new Error(bad.join(' | '));
}
/* a fresh page with no accounts and no saved round */
function fresh(url, su) {
  const kept = su ? `localStorage.setItem('hoyo19-cuenta', '${JSON.stringify({v: 1, act: null, users: {}, prefs: {}, su})}');` : '';
  js(`if (window.claude && claude.hot && claude.hot.snapshot) claude.hot.snapshot(null); localStorage.clear(); sessionStorage.clear(); ${kept} return 1`);
  ab('open', url);
  until(`document.querySelector('.modal.on') && window.__errs`, 60000);
}

async function main() {
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  const BASE = `http://127.0.0.1:${srv.port}/www/index.html`, URL0 = BASE + '?coarse=1';
  try {
    for (let i = 0; ; i++) { try { ab('set', 'viewport', '914', '411', '2'); break } catch (e) { if (i === 3) throw e; sleepSync(3000) } }
    ab('get', 'url');
    ab('open', URL0);
    until(`document.querySelector('.modal.on')`, 60000);
    fresh(URL0);
    js(`await noIntro(); return 1`);

    test('welcome, new account, fits sideways', () => { eq(js(`return screen()`), 'mHome', 'screen'); fitsEverywhere('home-new') });
    test('main menu fits sideways', () => {
      eq(js(`$('hName').value = 'Yesid'; $('hGo').click(); await waitFor(() => screen() === 'mMenu'); return screen()`), 'mMenu', 'screen');
      fitsEverywhere('menu');
    });
    test('menu B: Jugar on the left as tall as two of the three rows on its right, and Personalización under it, in the third', () => {
      const g = js(`const p = R($('mPlay')), q = R($('mRopaB')), t = ['tReto', 'mPrac', 'mStat'].map(id => R($(id))), ic = ['tReto', 'mPrac', 'mStat'].map(id => [R($(id).querySelector('svg')), R($(id).querySelector('b'))]);
        return {p, q, t, ic}`);
      const [a, b, c] = g.t;
      yes(g.p.r <= a.l && Math.abs(a.l - b.l) < 1 && Math.abs(b.l - c.l) < 1, 'Jugar should be left of the other three, which share a column');
      yes(a.b <= b.t && b.b <= c.t, 'Reto, Práctica and Estadísticas should be stacked in that order');
      yes(Math.abs(g.p.t - a.t) < 2 && Math.abs(g.p.b - b.b) < 2, `Jugar should span the first two rows (${Math.round(g.p.t)}-${Math.round(g.p.b)} vs ${Math.round(a.t)}-${Math.round(b.b)})`);
      yes(Math.abs(g.q.t - c.t) < 2 && Math.abs(g.q.b - c.b) < 2 && Math.abs(g.q.l - g.p.l) < 1 && Math.abs(g.q.r - g.p.r) < 1, 'Personalización should be under Jugar, as wide, in the third row');
      yes(g.ic.every(([s, t]) => s.r <= t.l && t.t < s.b && s.t < t.b), 'each row should have its icon beside its title');
    });
    test('new round, one player, fits sideways', () => {
      eq(js(`$('mPlay').click(); await waitFor(() => screen() === 'mStart'); return screen()`), 'mStart', 'screen');
      fitsEverywhere('start1');
    });
    test('new round, four players, fits sideways', () => {
      eq(js(`for (let i = 0; i < 3; i++) { $('addP').click(); await sleep(150) } return document.querySelectorAll('#plist .pl').length`), 4, 'players');
      fitsEverywhere('start4');
    });
    test('new round, rules open, fits sideways beside the players', () => {
      js(`document.querySelector('#mStart .rules').open = true; return 1`);
      fitsEverywhere('start4rules');
      js(`document.querySelector('#mStart .rules').open = false; return 1`);
    });
    test('daily challenge fits sideways', () => {
      eq(js(`document.querySelector('#mStart .back').click(); await waitFor(() => screen() === 'mMenu'); $('tReto').click(); await waitFor(() => screen() === 'mReto'); return screen()`), 'mReto', 'screen');
      fitsEverywhere('reto');
    });
    test('settings fit sideways', () => {
      eq(js(`document.querySelector('#retoBox .back').click(); await waitFor(() => screen() === 'mMenu'); $('mSetB').click(); await waitFor(() => screen() === 'mSet'); return screen()`), 'mSet', 'screen');
      fitsEverywhere('set');
    });
    test('welcome with an account fits sideways', () => {
      eq(js(`$('setX').click(); await waitFor(() => screen() === 'mMenu'); $('mHomeB').click(); await waitFor(() => screen() === 'mHome'); return !!$('hGo') && !$('hName')`), true, 'the account welcome');
      fitsEverywhere('home-user');
    });
    test('choosing among accounts fits sideways', () => {
      js(`$('hList').click(); await sleep(200); $('hNew').click(); await sleep(200); $('hName').value = 'Ana'; $('hGo').click(); await waitFor(() => screen() === 'mMenu');
        $('mHomeB').click(); await waitFor(() => screen() === 'mHome'); $('hList').click(); await sleep(300); return 1`);
      eq(js(`return document.querySelectorAll('#homeBox .acl button').length`), 2, 'accounts listed');
      fitsEverywhere('home-list');
    });
    test('no page errors', noErrors);

    test('the opening animation covers the screen and ends by itself on the welcome screen', () => {
      fresh(URL0);
      until(`__introLog.end != null`, 20000);
      const g = js(`return {log: __introLog, screen: screen(), gone: !$('intro'), errs: __errs}`);
      yes(g.log.start != null, 'the animation never started');
      yes(g.log.covers, 'the animation should cover the whole screen');
      /* its end may find the page busy with the course, and then the layer waits for it: what counts is how long it runs, and that it goes with its end */
      eq(g.log.lasted, 4000, 'ms that the animation runs');
      const late = Math.round(g.log.end - g.log.ended);
      yes(late < 100, `it stayed ${late} ms after its end`);
      eq([g.screen, g.gone, g.errs], ['mHome', true, []], '[screen under it, removed, page errors]');
    });
    /* while the course loads the page is busy for seconds, so every part has to move without it: no distance given as a part of the
       element's own box (old engines need the page for that) and nothing that starts behind a clip (it may not be painted until the page is free) */
    test('the opening animation: pole, cloth, ball, and none of them waits for the page', () => {
      fresh(BASE + '?coarse=1&hold=1');
      until(`__introLog.start != null`, 20000);
      const v = js(`const all = document.getAnimations().filter(a => a.effect.target.closest('#intro'));
        const tied = all.filter(a => a.effect.getKeyframes().some(k => /translate[XY]?\\([^)]*%/.test(k.transform || ''))).map(a => a.animationName);
        const part = {pole: document.querySelector('#intro .istick rect'), cloth: document.querySelector('#intro .iflag'), ball: document.querySelector('#intro .ibr circle')};
        const clipped = Object.keys(part).filter(k => { for (let p = part[k].parentElement; p.id !== 'intro'; p = p.parentElement) if (p.localName !== 'svg' && getComputedStyle(p).overflow !== 'visible') return true; return false });
        const at = ms => { for (const a of all) a.currentTime = ms }, first = (f, n = 0) => { for (let ms = n; ms <= 4000; ms += 40) { at(ms); if (f()) return ms } return null };
        at(3000); const H = R(part.pole).h, W = R(part.cloth).w, base = R(part.pole).b, land = R(part.ball).t, top = R(document.querySelector('#intro .ilogo')).t;
        const t = {pole: first(() => R(part.pole).h > .9 * H), clothFrom: first(() => R(part.cloth).w > .1 * W), cloth: first(() => R(part.cloth).w > .9 * W), ball: first(() => R(part.ball).b > top), lands: first(() => Math.abs(R(part.ball).t - land) < 1)};
        at(480); const g = R(part.pole);
        return {tied, clipped, t, grows: g.h < H && Math.abs(g.b - base) < 1}`);
      eq([v.tied, v.clipped], [[], []], '[moved by a part of their own box, start behind a clip]');
      yes(v.grows, 'the pole should grow out of the hole');
      const t = v.t;
      yes(t.pole > 300 && t.pole <= t.clothFrom + 40 && t.clothFrom < t.cloth && t.cloth < t.ball && t.ball < t.lands, 'order of the parts: ' + JSON.stringify(t));
    });
    test('a click skips the animation without pressing what is under it', () => {
      fresh(BASE + '?coarse=1&hold=1');
      until(`__introLog.start != null`, 20000);
      const p = js(`const r = R($('hGo')), x = r.l + r.w / 2, y = r.t + r.h / 2; return [x, y, !!document.elementFromPoint(x, y).closest('#intro')]`);
      yes(p[2], 'the animation should be on top of the welcome card');
      ab('mouse', 'move', String(p[0]), String(p[1]));
      ab('mouse', 'down');
      ab('mouse', 'up');
      until(`!$('intro')`, 3000);
      eq(js(`await sleep(300); return [screen(), document.activeElement === $('hName'), __errs]`), ['mHome', false, []], '[screen, Empezar pressed, page errors]');
    });
    test('back skips the animation and stays on the welcome screen', () => {
      fresh(BASE + '?coarse=1&hold=1');
      until(`__introLog.start != null`, 20000);
      eq(js(`return h19Back()`), true, 'back during the animation');
      until(`!$('intro')`, 3000);
      eq(js(`return [screen(), h19Back()]`), ['mHome', false], '[screen, back once it has gone]');
    });
    test('no animation for someone who asks for less motion', () => {
      ab('set', 'media', 'light', 'reduced-motion');
      try {
        fresh(URL0);
        eq(js(`await sleep(500); return [matchMedia('(prefers-reduced-motion: reduce)').matches, !!$('intro'), __introLog.start == null]`), [true, false, true], '[reduced motion, animation there, never started]');
      } finally { ab('set', 'media', 'light') }
      eq(js(`return matchMedia('(prefers-reduced-motion: reduce)').matches`), false, 'reduced motion back off');
    });

    /* the welcome screen shows one of three scenes, picked at random; ?escena=N picks it */
    const welcome = n => { fresh(BASE + '?coarse=1' + (n ? '&escena=' + n : '')); js(`await noIntro(); await waitFor(() => screen() === 'mHome'); return 1`) };
    test('welcome scene: ?escena=N shows scene N', () => {
      for (const n of [1, 2, 3]) { welcome(n); eq(js(`return $('mHome').dataset.escena`), String(n), 'scene with ?escena=' + n) }
    });
    test('welcome scene: without ?escena it is 1, 2 or 3', () => {
      welcome(0);
      yes(['1', '2', '3'].includes(js(`return $('mHome').dataset.escena`)), 'no scene picked');
    });
    test('scene 2: two golfers, only the talker moves', () => {
      welcome(2);
      const v = js(`await sleep(1500); const a = golferVersions(); await sleep(2000); return [a, golferVersions(), __errs]`);
      eq([v[0].length, v[1].length, v[2]], [2, 2, []], '[golfers drawn, golfers drawn later, page errors]');
      eq(v[1].filter((x, i) => x !== v[0][i]).length, 1, 'golfers whose pose changed');
    });
    test('scene 2 after a round of three: only its two golfers', () => {
      welcome(2);
      js(`$('hGuest').click(); await waitFor(() => screen() === 'mMenu'); $('mPlay').click(); await waitFor(() => screen() === 'mStart');
        for (let i = 0; i < 2; i++) { $('addP').click(); await sleep(150) } $('go').click(); await waitFor(() => screen() === null, 60000); await sleep(1500);
        $('bCard').click(); await waitFor(() => screen() === 'mCard'); await sleep(900); $('cMenu').click(); await sleep(200); $('cMenu').click(); await waitFor(() => screen() === 'mMenu'); return 1`);
      const v = js(`$('mHomeB').click(); await waitFor(() => screen() === 'mHome'); await sleep(2000); return [$('mHome').dataset.escena, golferVersions().length, __errs]`);
      eq(v, ['2', 2, []], '[scene, golfers drawn, page errors]');
    });
    test('scene 3: one golfer, who looks from the flag to the ball', () => {
      welcome(3);
      const v = js(`await sleep(1000); const a = golferVersions(); await sleep(3000); return [a, golferVersions(), __errs]`);
      eq([v[0].length, v[1].length, v[2]], [1, 1, []], '[golfers drawn, golfers drawn later, page errors]');
      yes(v[1][0] !== v[0][0], 'the golfer should move his head');
    });
    test('scene 3: Empezar putts, holes out and opens the menu', () => {
      welcome(3);
      const v = js(`$('hGuest').click(); await sleep(400); const during = [screen(), $('mHome').classList.contains('putt')];
        const t0 = Date.now(); await waitFor(() => screen() === 'mMenu', 8000); return [during, Date.now() - t0 > 1500, __errs]`);
      eq(v, [['mHome', true], true, []], '[screen and putt class during the putt, the putt took its time, page errors]');
    });
    test('scene 3: a second tap goes straight to the menu', () => {
      welcome(3);
      eq(js(`$('hGuest').click(); await sleep(300); $('mHome').click(); await sleep(300); return [screen(), $('mHome').classList.contains('putt'), __errs]`), ['mMenu', false, []], '[screen, putt class, page errors]');
    });
    test('scene 3: back during the putt opens the menu', () => {
      welcome(3);
      eq(js(`$('hGuest').click(); await sleep(300); const b = h19Back(); await sleep(200); return [b, screen(), __errs]`), [true, 'mMenu', []], '[back handled, screen, page errors]');
    });
    test('scene 3 again from Inicio: a new putt', () => {
      welcome(3);
      eq(js(`$('hGuest').click(); await waitFor(() => screen() === 'mMenu', 8000); $('mHomeB').click(); await waitFor(() => screen() === 'mHome');
        const again = [$('mHome').dataset.escena, $('mHome').classList.contains('putt')]; await sleep(800); $('hGuest').click(); await sleep(300);
        return [again, $('mHome').classList.contains('putt'), screen(), __errs]`), [['3', false], true, 'mHome', []], '[scene and putt class back on the welcome, putt class after Empezar, screen, page errors]');
    });
    test('after scene 3 the round starts with the ball on the tee', () => {
      const start = n => { welcome(n); return js(`$('hGuest').click(); await waitFor(() => screen() === 'mMenu', 8000); $('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('go').click();
        await waitFor(() => screen() === null && __snapFn && __snapFn(), 60000); const p = __snapFn().players[0]; return [p.x, p.y, p.k, __snapFn().phase]`) };
      eq(start(3), start(1), 'the first player after scene 3 against after scene 1');
    });
    test('practice: the zone picker fits sideways, four clubs in a row', () => {
      welcome(1);
      js(`$('hGuest').click(); await waitFor(() => screen() === 'mMenu', 8000); $('mPrac').click(); await waitFor(() => window.__snapFn && __snapFn() && __snapFn().practice, 90000);
        await sleep(1500); if (screen() !== 'mZone') $('bCard').click(); await waitFor(() => screen() === 'mZone'); return 1`);
      const g = js(`const b = [...document.querySelectorAll('#zList button')].map(R); return [b.length, b.every(r => Math.abs(r.t - b[0].t) < 1), document.querySelectorAll('#zList button svg').length]`);
      eq(g, [4, true, 4], '[zones, all in one row, club drawings]');
      fitsEverywhere('zone');
    });
    test('aiming: the panel hugs its text and the eye button is square', () => {
      const g = js(`document.querySelector('#zList [data-z=chip]').click(); await waitFor(() => screen() === null); await sleep(3000);
        const p = R(document.querySelector('.info')), right = Math.max(...[...document.querySelectorAll('.info .hn > *, .info .turn > *, #tClub, #pl > *')].filter(visible).map(e => R(e).r)), e = R($('tLook'));
        return [Math.round(p.r - right), Math.round(e.w), Math.round(e.h), !!$('tLook').querySelector('svg')]`);
      yes(g[0] < 20, `the panel reaches ${g[0]} px past its text`);
      eq(g.slice(1), [44, 44, true], '[eye button width, height, icon]');
    });
    test('the green seen from above: its notice leaves the panels, the clubs and the reading of the putt free', () => {
      const covers = `const covers = () => { const n = R($('hintG')); return ['.info', '.wind', '.col', '#rackw', '#lbl'].filter(q => { const e = document.querySelector(q), r = R(e); return visible(e) && r.l < n.r && n.l < r.r && r.t < n.b && n.t < r.b }) };`;
      js(`$('bCard').click(); await waitFor(() => screen() === 'mZone'); document.querySelector('#zList [data-z=putt]').click(); await waitFor(() => screen() === null && __snapFn().phase === 'aim'); await sleep(1500); return 1`);
      /* from the tap until the camera has arrived: the reading is at the flag and does not move any more. The page keeps the watch: here that may take a minute */
      js(`${covers} const w = window.__watch = {seen: [], still: 0, was: ''}; $('bGreen').click(); await waitFor(() => !$('hintG').hidden);
        w.t = setInterval(() => { for (const q of covers()) if (!w.seen.includes(q)) w.seen.push(q); const at = visible($('lbl')) ? $('lbl').style.transform : ''; w.still = at && at === w.was ? w.still + 1 : 0; w.was = at }, 120); return 1`);
      until(`__watch.still > 8`, 90000);
      eq(js(`clearInterval(__watch.t); return __watch.seen`), [], 'what the notice covers while the camera flies there');
      for (const [w, h] of [[914, 411], [740, 360], [1024, 768]]) {
        ab('set', 'viewport', String(w), String(h), '2'); sleepSync(1200);
        eq(js(`${covers} await waitFor(() => visible($('lbl'))); const n = R($('hintG')); return [n.l >= 0 && n.r <= innerWidth && n.b <= innerHeight, covers()]`), [true, []], `[the notice is inside, what it covers] at ${w}x${h}`);
      }
      js(`$('bGreen').click(); await waitFor(() => $('hintG').hidden); return 1`); ab('set', 'viewport', '914', '411', '2'); sleepSync(900);
    });
    /* ---- the hands that hold the card and the rangefinder: the golfer's own */
    /* a round of n players on the tee, as a guest, in clear weather, as these tests look for colours; and a saved one, as the app finds it when it opens */
    const settled = () => { until(`window.__snapFn && __snapFn() && __snapFn().phase === 'aim' && !document.querySelector('.modal.on')`, 90000); js(`await sleep(2500); return 1`) };
    const round = n => {
      fresh(URL0, {wx: 'sol'});
      js(`await noIntro(); $('hGuest').click(); await waitFor(() => screen() === 'mMenu', 8000); $('mPlay').click(); await waitFor(() => screen() === 'mStart');
        while (document.querySelectorAll('#plist .pl').length < ${n}) { $('addP').click(); await sleep(150) } $('go').click(); return 1`);
      settled();
      return js(`return __snapFn()`);
    };
    const resume = s => { js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))}); return 1`); ab('open', URL0); until(`window.__errs && document.body`); js(`await noIntro(); return 1`); settled() };
    const openCard = () => js(`$('bCard').click(); await waitFor(() => $('nb').classList.contains('open')); await sleep(1500); return 1`);
    const atSize = (w, h) => { ab('set', 'viewport', String(w), String(h), '2'); sleepSync(900) };
    const HL = `const H = ['hL', 'hR'].map(k => document.querySelector(BOX + ' .hand.' + k)); if (!H.every(e => e && e.getContext)) return null;`;
    test('the card is in the golfer\'s ball hands: round, the glove on the left, no thumbs, and nothing under them', () => {
      round(4); openCard();
      eq(js(`return document.querySelectorAll('.nail, .thumb, .crs').length`), 0, 'thumbs and nails left');
      try {
        for (const [w, h] of SIZES) {
          atSize(w, h);
          const g = js(`const BOX = '#nb'; ${HL} return {hands: H.map(hand), page: [R(document.querySelector('#nb .pg.lt')), R(document.querySelector('#nb .pg.rt'))], covered: covered($('nb'), H)}`), at = `at ${w}x${h}`;
          yes(g && g.hands.every(Boolean), 'no hands painted on the card');
          g.hands.forEach((q, i) => {
            const side = i ? 'right' : 'left', p = g.page[i], edge = i ? p.r : p.l;
            yes(q.round < .04, `the ${side} hand is not round: ${(q.round * 100).toFixed(1)} % off a circle ${at}`);
            yes(q.r > 22 && q.r < 60, `the ${side} ball has a radius of ${q.r.toFixed(1)} px ${at}`);
            yes(Math.abs(q.c[0] - edge) < .5 * q.r && q.c[1] < p.b && q.c[1] > p.t + .7 * p.h, `the ${side} ball is not on the edge of the page: ${q.c.map(Math.round)} ${at}`);
            eq(q.cut, 0, `points where the ${side} arm ends inside the window ${at}`);
          });
          eq(g.covered, [], 'under the hands ' + at);
          const p = photo();
          yes(isWhite(g.hands[0].rgb) && isSkin(g.hands[1].rgb), `[left, right] should be a white glove and skin: ${JSON.stringify(g.hands.map(q => q.rgb))}`);
          g.hands.forEach((q, i) => yes(near(p.at(...q.at), q.rgb, 14), `the ${i ? 'right' : 'left'} ball is not what is seen there: ${p.at(...q.at)} for ${q.rgb} ${at}`));
        }
      } finally { atSize(914, 411) }
      noErrors();
    });
    test('the rangefinder is in the same hands, with the sleeve of whoever plays', () => {
      const s = round(2), shirts = [[0x1f, 0x6f, 0xe5], [0xf0, 0xa5, 0]];
      for (const who of [0, 1]) {
        if (who) { Object.assign(s.players[0], {k: 4, done: true, scores: [4]}); s.cur = 1; s.phase = 'aim'; resume(s) }
        js(`const up = c => waitFor(() => document.body.classList.contains('vup') === c); $('bVisor').click(); await up(true); await sleep(300); $('bVisor').click(); await waitFor(() => !document.body.classList.contains('vis')); return 1`);
        eq(js(`return document.querySelectorAll('.nail, .crs, #vDvi .skin, #vDvi .glv').length`), 0, 'drawn hands left');
        /* the device as it comes up, before its eyepiece fills the view: that lasts an instant, so it is held here */
        js(`document.body.classList.add('vis'); $('vDvi').style.display = 'block'; $('vDvi').style.transform = 'none'; await sleep(500); return 1`);
        try {
          for (const [w, h] of SIZES) {
            atSize(w, h);
            const g = js(`const BOX = '#vDvi'; ${HL} return {hands: H.map(hand), body: R(document.querySelector('#vDvi .vb'))}`), at = `at ${w}x${h}`;
            yes(g && g.hands.every(Boolean), 'no hands painted on the rangefinder');
            const p = photo();
            g.hands.forEach((q, i) => {
              const side = i ? 'right' : 'left', edge = i ? g.body.r : g.body.l;
              yes(q.round < .04, `the ${side} hand is not round: ${(q.round * 100).toFixed(1)} % off a circle ${at}`);
              yes(Math.abs(q.c[0] - edge) < .6 * q.r && q.c[1] < g.body.b && q.c[1] > g.body.t + .4 * g.body.h, `the ${side} ball does not hold the device: ${q.c.map(Math.round)} ${at}`);
              eq(q.cut, 0, `points where the ${side} arm ends inside the window ${at}`);
              yes((i ? isSkin : isWhite)(q.rgb) && near(p.at(...q.at), q.rgb, 14), `the ${side} ball: ${q.rgb} painted, ${p.at(...q.at)} seen ${at}`);
              let shirt = 0; for (let x = i ? g.body.r : 0; x < (i ? w : g.body.l); x++) { const c = hue(p.at(x, h - 4)); if (c != null && Math.abs(c - hue(shirts[who])) < 12) shirt++ }
              yes(shirt >= 20, `${shirt} px of the ${side} sleeve of player ${who + 1} on the bottom row ${at}`);
            });
          }
        } finally { atSize(914, 411); js(`document.body.classList.remove('vis'); $('vDvi').style.display = 'none'; return 1`) }
      }
      noErrors();
    });
    test('with the card or the rangefinder in the hands, the arms on the club are not drawn', () => {
      round(1);
      /* points of skin in the lower half of the 3D view, seen without the interface; and whether the clubs are drawn */
      const arms = () => {
        js(`document.head.insertAdjacentHTML('beforeend', '<style id="solo">*{visibility:hidden!important}#c{visibility:visible!important;filter:none!important}</style>'); await sleep(900); return 1`);
        const p = photo(); let n = 0;
        js(`$('solo').remove(); return 1`);
        for (let y = p.h / 2; y < p.h - 1; y += 2) for (let x = p.w * .25; x < p.w * .75; x += 2) if (isSkin(p.at(x, y))) n++;
        return n;
      };
      const clubs = () => js(`let c = null; __perf.scene.traverse(o => { if (o.name === 'golfista0') c = o.getObjectByName('palos') }); return !!c && c.visible`);
      const n0 = arms(), c0 = clubs();
      yes(n0 > 300, `only ${n0} points of skin before opening the card`);
      openCard();
      const n1 = arms(), c1 = clubs();
      js(`$('cClose').click(); await waitFor(() => screen() === null); await sleep(900); return 1`);
      const n2 = arms(), c2 = clubs();
      eq([c0, c1, c2], [true, false, true], 'the club is drawn [before, with the card, after]');
      yes(n1 < n0 * .03 && n2 > n0 * .8, `points of skin: ${n0} before, ${n1} with the card, ${n2} after`);
      js(`$('bVisor').click(); await waitFor(() => document.body.classList.contains('vup')); await sleep(400); return 1`);
      const c3 = clubs();
      js(`$('bVisor').click(); await waitFor(() => !document.body.classList.contains('vis')); await sleep(600); return 1`);
      eq([c3, clubs()], [false, true], 'the club is drawn [with the rangefinder, after]');
      noErrors();
    });
    test('welcome scene: leaving to the menu clears it', () => {
      welcome(2);
      eq(js(`const before = $('mHome').dataset.escena ?? null; $('hGuest').click(); await waitFor(() => screen() === 'mMenu'); return [before, screen(), $('mHome').dataset.escena ?? null, __errs]`), ['2', 'mMenu', null, []], '[scene before, screen, scene after, page errors]');
    });
  } finally {
    try { ab('close') } catch (e) { /* already closed */ }
    srv.child.kill();
  }
  const bad = results.filter(r => !r[0]).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
if (process.argv[2] === '--serve') serveForever();
else main().catch(e => { console.error(e); process.exit(2) });
