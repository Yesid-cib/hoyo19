#!/usr/bin/env node
/* Tests for the golf cart that all the players share, in a real browser: who drives and who walks, who rides, the cart at each
   tee and none in practice, and a round saved with a cart for each player.
   It builds the bundle, serves it with a fake phone bridge, drives agent-browser and checks.
   Run: node android/tools/cart_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-carttest-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};
const DOOR = 'const hot=window.claude?.hot;';   // where the game's own names are at hand: from there the tests learn where the ball is on the screen

/* test-only, first thing in <head>: page errors, the phone bridge, with ?coarse a touch screen as the phone reports it,
   the game's snapshot function, and what the game draws: its renderer and scene, how many times it draws the screen,
   links a shader program, draws a shadow map and draws the mirrors. __raf swaps requestAnimationFrame for a clock the test drives. */
const PRELUDE = `<script>
(() => {
  const q = new URLSearchParams(location.search);
  /* the letter with the news has been read, but with ?carta */
  if (!q.has('carta')) try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }
  window.__errs = [];
  addEventListener('error', e => __errs.push(String(e.message)));
  addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  window.H19 = {vibrate() {}, saveFile() {}, version: () => q.get('v') || '1.0'};
  if (q.has('coarse')) {
    const mm = matchMedia.bind(window);
    window.matchMedia = m => /pointer:\\s*coarse/.test(m) ? {matches: true, media: m, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}} : mm(m);
  }
  let real;
  Object.defineProperty(window, 'claude', {configurable: true, get: () => real, set: v => {
    real = v;
    const h = v && v.hot;
    if (h && typeof h.snapshot === 'function') { const o = h.snapshot; h.snapshot = function (fn) { window.__snapFn = fn; return o.apply(this, arguments) } }
  }});
  const P = window.__perf = {R: null, scene: null, renders: 0, links: 0, shadows: 0, mirrors: 0};
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (C) { const l = C.prototype.linkProgram; C.prototype.linkProgram = function (p) { P.links++; return l.call(this, p) } }
  let T;
  Object.defineProperty(window, 'THREE', {configurable: true, enumerable: true, get() { return T }, set(v) {
    T = v;
    let W;
    Object.defineProperty(v, 'WebGLRenderer', {configurable: true, enumerable: true, get() { return W }, set(C) {
      W = function (o) {
        const r = new C(o), render = r.render, setTarget = r.setRenderTarget;
        P.R = r;
        r.render = function (s, c) { if (!r.getRenderTarget()) { P.scene = s; P.renders++ } return render.call(this, s, c) };
        /* a shadow map is drawn into a target three names '<light>.shadowMap'; counted here, as the renderer makes a new shadowMap object when the graphics come back */
        r.setRenderTarget = function (t) { if (t && t.texture && /\.shadowMap$/.test(t.texture.name)) P.shadows++; if (t && t.texture && t.texture.name === 'espejos') P.mirrors++; return setTarget.apply(this, arguments) };
        return r;
      };
      W.prototype = C.prototype;
    }});
  }});
  /* __raf: a clock the test drives. After fake(), requestAnimationFrame queues and run(hz, ms, jitter) calls the queue at hz (with jitter,
     the gaps alternate 1000/hz - jitter and + jitter) for ms, returning the screens drawn; step(dt) moves the clock once. The fake clock
     starts from the last real frame, so time never goes backwards for the game; it never goes back to the real clock either */
  const realRaf = window.requestAnimationFrame.bind(window);
  let queue = [], fake = false, now = 0, lastT = 0;
  window.requestAnimationFrame = cb => fake ? queue.push(cb) : realRaf(t => { if (t > lastT) lastT = t; cb(t) });
  const tick = t => { lastT = t; const q = queue; queue = []; for (const cb of q) cb(t) };
  window.__raf = {
    fake() { fake = true },
    run(hz, ms, jitter = 0) { now = Math.max(now, lastT); const r0 = P.renders, end = now + ms; for (let i = 0; now < end; i++) { now += 1000 / hz + (jitter ? (i % 2 ? jitter : -jitter) : 0); tick(now) } return P.renders - r0 },
    ticks(hz, ms) { return Math.round(ms * hz / 1000) },
    step(dt) { now = Math.max(now, lastT); const r0 = P.renders; now += dt; tick(now); return P.renders - r0 },
  };
})();
</script>`;

/* page helpers, defined in each eval */
const LIB = `
const sleep = ms => new Promise(r => setTimeout(r, ms));
const $ = id => document.getElementById(id);
const screen = () => { const m = document.querySelector('.modal.on'); return m ? m.id : null };
async function waitFor(f, ms = 20000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out: ' + f); await sleep(100) } }
const snap = () => window.__snapFn ? __snapFn() : null;
const phase = () => { const s = snap(); return s ? s.phase : null };
const cv = $('c');
const ev = (t, x, y) => cv.dispatchEvent(new PointerEvent(t, {pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: t === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true}));
/* the swing starts on the ball, as a player does it */
async function onBall() { for (let i = 0; i < 40; i++) { const b = window.__ball(); if (b) return b; await sleep(50) } throw new Error('the ball is out of the picture') }
/* the swing of a 640 px wide screen, on this one. Nothing is drawn in 3D meanwhile: on a busy computer the club would come back slowly, and that is a short shot */
async function shot() { const {x: X0, y: Y0} = await onBall(), k = innerWidth / 640, scene = __perf.scene; scene.visible = false; await sleep(200);
  ev('pointerdown', X0, Y0); for (let i = 1; i <= 10; i++) { await sleep(20); ev('pointermove', X0 + i * 16 * k, Y0) }
  for (let i = 1; i <= 10; i++) { await sleep(16); ev('pointermove', X0 + (160 - i * 24) * k, Y0) } ev('pointerup', X0 - 80 * k, Y0); scene.visible = true }
const key = (type, k) => dispatchEvent(new KeyboardEvent(type, {key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true}));
async function hold(k, ms) { key('keydown', k); await sleep(ms); key('keyup', k) }
function golferVersions() { const v = [], seen = new Set(); __perf.scene.traverseVisible(o => { const p = o.isMesh && o.geometry.attributes.position; if (p && p.usage === THREE.DynamicDrawUsage && !seen.has(p)) { seen.add(p); v.push(p.version) } }); return v }
async function settle() { const r0 = __perf.renders; await waitFor(() => __perf.renders > r0 + 6 && screen() === null, 30000); await sleep(1500) }
/* the game's objects by name: the cart, its parts and the golfers */
const obj = n => { let r = null; if (__perf.scene) __perf.scene.traverse(o => { if (!r && o.name === n) r = o }); return r };
const shown = o => { for (let p = o; p; p = p.parent) { if (!p.visible) return false; if (p === __perf.scene) return true } return false };
const countShown = re => { let n = 0; __perf.scene.traverse(o => { if (re.test(o.name) && shown(o)) n++ }); return n };
const head = i => obj('golfista' + i).getObjectByName('cabeza').getWorldPosition(new THREE.Vector3());
/* where golfer i sits in the cart at ct: front or rear, left or right, by the head; null when not in it */
function seat(i, ct) {
  const g = obj('golfista' + i); if (!g || !shown(g)) return null;
  const h = head(i), dx = h.x - ct.x, dz = h.z - ct.y, f = dx * Math.cos(ct.a) + dz * Math.sin(ct.a), l = dx * Math.sin(ct.a) - dz * Math.cos(ct.a);
  return f > -2.1 && f < 2.3 && Math.abs(l) < .8 ? (f > 0 ? 'f' : 'r') + (l > 0 ? 'l' : 'r') : null;
}
`;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function ab(...a) {
  return execFileSync('timeout', ['170', 'agent-browser', '--session', SESSION, ...a], {encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe']}).trim();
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
      if (!t.includes(DOOR)) throw new Error('no place for the door in the game');
      t = t.replace(DOOR, 'window.__ball=()=>ballScr();' + DOOR);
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
/* on a busy computer the browser itself can fail: it closes, and the page is gone, or it does not answer. Such a test runs once more in a
   new browser, and it is said so; a failure of the game is never tried again */
const BROWSER = /CDP|load state|Resource temporarily unavailable|(__raf|__perf) is not defined/;
const viewport = () => { for (let i = 0; ; i++) { try { ab('set', 'viewport', '914', '411', '1'); return } catch (e) { if (i === 3) throw e; sleepSync(3000) } } };
function test(name, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  if (process.env.PART) { const [k, n] = process.env.PART.split('/'); if (test.seen++ % n !== k - 1) return }
  for (let again = false; ; again = true) {
    try { fn(); results.push([true, name]); console.log('ok   - ' + name); return }
    catch (e) {
      const why = String(e.stderr ? `${e.stderr}`.trim() : e.message).split('\n')[0].slice(0, 300);
      if (again || !BROWSER.test(why)) { results.push([false, name]); console.log('FAIL - ' + name + ': ' + why); return }
      console.log('again - ' + name + ' (the browser failed: ' + why + ')');
      try { ab('close') } catch (_) { /* already gone */ }
      sleepSync(3000); viewport();
    }
  }
}
test.seen = 0;

/* a new page with nothing saved */
function fresh(url) {
  try { js(`if (window.claude && claude.hot && claude.hot.snapshot) claude.hot.snapshot(null); localStorage.clear(); sessionStorage.clear(); return 1`) } catch (e) { /* first page */ }
  ab('open', url);
  until(`window.__perf && __perf.renders > 0 && document.querySelector('.modal.on')`, 90000);
}
/* past the opening animation and the welcome screen (as a guest), a round of n players on the tee */
function startRound(n = 1) {
  js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro'));
    await waitFor(() => screen() === 'mHome' || screen() === 'mMenu');
    if (screen() === 'mHome') { $('hGuest').click(); await waitFor(() => screen() === 'mMenu') }
    $('mPlay').click(); await waitFor(() => screen() === 'mStart');
    while (document.querySelectorAll('#plist .pl').length < ${n}) { $('addP').click(); await sleep(150) }
    $('go').click(); return 1`);
  until(`window.__snapFn && __snapFn() && __snapFn().phase === 'aim' && !document.querySelector('.modal.on')`, 90000);
  js(`await settle(); return 1`);
}
/* after a swing: the ball has landed and play goes on (a cart ride or the next aim) */
function afterShot() {
  js(`await shot(); return 1`);
  until(`['cart', 'aim', 'hole'].includes(__snapFn().phase)`, 120000);
  sleepSync(2000);
}
const links = () => js(`return __perf.links`);

/* a point d yd ahead of the cart at c, side yd to its left */
const ahead = (c, d, side = 0) => ({x: c.x + Math.cos(c.a) * d + Math.sin(c.a) * side, y: c.y + Math.sin(c.a) * d - Math.cos(c.a) * side});
const fakeClock = '__raf.fake(); return 1';
/* ms of the fake clock at hz, in steps: one long evaluation would not answer in time */
const run = (ms, hz = 60) => { for (let t = 0; t < ms; t += 250) js(`__raf.run(${hz}, 250); return 1`) };
/* the fake clock until cond holds, for ms of the game at most: however slow this computer is, the same is drawn */
const runUntil = (cond, ms) => { for (let t = 0; !js(`return !!(${cond})`); t += 500) { yes(t < ms, `not in ${ms / 1000} s of play: ${cond}`); run(500, 25) } };

async function main() {
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  const BASE = `http://127.0.0.1:${srv.port}/www/index.html`, PHONE = BASE + '?coarse=1';
  /* a round of n players on the tee, on the phone: the game's state */
  const baseRound = n => { fresh(PHONE); startRound(n); return js(`return snap()`) };
  /* the round s, as the app finds it saved when it opens */
  const inject = (s, q) => {
    js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))});
      if (${JSON.stringify(q || '')}) localStorage.setItem('hoyo19-cuenta', JSON.stringify({v: 1, act: null, users: {}, prefs: {cam: 'ojos', sens: '1', q: ${JSON.stringify(q || 'auto')}, snd: '1', vib: '1'}, su: null})); return 1`);
    ab('open', PHONE);
    until(`window.__snapFn && __snapFn() && window.__perf && __perf.renders > 0`, 90000);
    js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); const r0 = __perf.renders; await waitFor(() => __perf.renders > r0 + 6, 30000); await sleep(1500); return 1`);
  };
  /* one player in the driver's seat, their ball d yd ahead of the cart, with the quality q ('0' Ahorro, '2' Alta) */
  const cartScene = ({q, d = 40} = {}) => {
    const s = baseRound(1); Object.assign(s.players[0], ahead(s.ct, d), {k: 1}); s.phase = 'wait'; inject(s, q);
    until(`!$('cartw').hidden`, 60000);
  };
  try {
    viewport();
    ab('get', 'url');

    /* ---- one cart for everybody */
    test('one cart for four players', () => {
      const s = baseRound(4);
      eq([js(`return countShown(/^carro$/)`), typeof (s.ct && s.ct.x), s.players.some(p => 'ct' in p)], [1, 'number', false], '[carts shown, cart saved with the round, any cart per player]');
      noErrors();
    });
    test('practice has no cart', () => {
      fresh(PHONE);
      js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await waitFor(() => screen() === 'mHome' || screen() === 'mMenu');
        if (screen() === 'mHome') { $('hGuest').click(); await waitFor(() => screen() === 'mMenu') } $('mPrac').click(); return 1`);
      until(`window.__snapFn && __snapFn() && __snapFn().practice`, 90000);
      js(`await sleep(1500); return 1`);
      eq(js(`return [!!obj('carro'), countShown(/^carro$/)]`), [true, 0], '[cart exists, carts shown]');
      noErrors();
    });
    test('a ball within 30 yd of the cart: the player walks', () => {
      const s = baseRound(4);
      [20, 60, 70, 80].forEach((d, i) => Object.assign(s.players[i], ahead(s.ct, d), {k: 1}));
      s.phase = 'wait'; inject(s);
      eq(js(`return [phase(), snap().cur]`), ['aim', 0], '[phase, who plays]');
      noErrors();
    });
    test('a ball farther than 30 yd: the player drives the cart', () => {
      const s = baseRound(4);
      [45, 60, 70, 80].forEach((d, i) => Object.assign(s.players[i], ahead(s.ct, d), {k: 1}));
      s.phase = 'wait'; inject(s);
      eq(js(`return [phase(), snap().cur]`), ['cart', 0], '[phase, who drives]');
      noErrors();
    });
    /* around the green everyone walks: the cart stays beside it, whoever has the ball on the other side of the green goes on foot */
    const pinOf = () => js(`const f = obj('bandera').position; return {x: f.x, y: f.z}`);
    test('cart beside the green, balls on the green: they walk, however far across it is', () => {
      const s = baseRound(4), c = s.ct, g = pinOf(), a = Math.atan2(g.y - c.y, g.x - c.x);
      /* the cart 33 yd past the flag: over the 30 yd of a walk from every ball, but less than that from the green's edge */
      s.ct = {x: g.x + Math.cos(a) * 33, y: g.y + Math.sin(a) * 33, a};
      s.players.forEach((p, i) => Object.assign(p, {x: g.x - Math.cos(a) * i * .8, y: g.y - Math.sin(a) * i * .8, k: 1}));
      s.phase = 'wait'; inject(s);
      const r = js(`const s = snap(), p = s.players[s.cur]; return [s.phase, Math.hypot(p.x - s.ct.x, p.y - s.ct.y) > 31, [0, 1, 2, 3].map(i => seat(i, s.ct))]`);
      eq(r, ['aim', true, [null, null, null, null]], '[phase, the ball is over 30 yd away, who sits in the cart]');
      noErrors();
    });
    test('cart beside the green, ball short of it in the fairway: the player drives', () => {
      const s = baseRound(1), c = s.ct, g = pinOf(), a = Math.atan2(g.y - c.y, g.x - c.x);
      s.ct = {x: g.x + Math.cos(a) * 33, y: g.y + Math.sin(a) * 33, a};
      Object.assign(s.players[0], {x: g.x - Math.cos(a) * 60, y: g.y - Math.sin(a) * 60, k: 1});
      s.phase = 'wait'; inject(s);
      eq(js(`return phase()`), 'cart', 'phase');
      noErrors();
    });
    test('ball on the green, cart back in the fairway: the player drives, and beside the green can get out', () => {
      const s = baseRound(1), c = s.ct, g = pinOf(), a = Math.atan2(g.y - c.y, g.x - c.x);
      s.ct = {x: g.x - Math.cos(a) * 95, y: g.y - Math.sin(a) * 95, a};
      Object.assign(s.players[0], {x: g.x, y: g.y, k: 1});
      s.phase = 'wait'; inject(s);
      eq(js(`return phase()`), 'cart', 'phase');
      until(`!$('cartw').hidden`, 60000);
      js(fakeClock); js(`$('cGo').click(); return 1`);
      runUntil(`$('cGo').classList.contains('off')`, 60000);
      const d = js(`const s = snap(), p = s.players[0]; return Math.hypot(p.x - s.ct.x, p.y - s.ct.y)`);
      yes(d > 34, `the button to get out showed only ${d.toFixed(0)} yd from the ball`);
      js(`$('cGo').click(); return 1`); run(500, 25);
      eq(js(`return phase()`), 'aim', 'phase after getting out');
      noErrors();
    });
    test('a round saved with a cart per player opens with one cart', () => {
      const s = baseRound(4), c = s.ct;
      delete s.ct; s.players.forEach((p, i) => { p.ct = {...ahead(c, 5 * i, 3), a: c.a + i} }); s.cur = 2;
      inject(s);
      const o = s.players[2].ct, f = v => +v.toFixed(2);
      const r = js(`const s = snap(); return [+s.ct.x.toFixed(2), +s.ct.y.toFixed(2), +s.ct.a.toFixed(2), s.players.some(p => 'ct' in p), countShown(/^carro$/)]`);
      eq(r, [f(o.x), f(o.y), f(o.a), false, 1], '[cart x, y, a taken from the player whose turn it was, any cart per player, carts shown]');
      noErrors();
    });
    test('next hole: the cart parks at the new tee', () => {
      const s = baseRound(4), c = s.ct;
      s.ct = {...ahead(c, 250), a: c.a};
      s.players.forEach(p => { Object.assign(p, {done: true, k: 4}); p.scores[0] = 4 });
      s.phase = 'hole'; inject(s);
      js(`await waitFor(() => screen() === 'mEnd'); $('eNext').click(); await settle(); return 1`);
      const r = js(`const s = snap(); return [s.hi, Math.hypot(s.ct.x - s.players[0].x, s.ct.y - s.players[0].y), s.players.some(p => 'ct' in p)]`);
      eq([r[0], r[2]], [1, false], '[hole, any cart per player]');
      yes(r[1] < 30, `cart ${r[1].toFixed(0)} yd from the new tee`);
      noErrors();
    });
    /* ---- the four-seat cart */
    test('a bag on the cart for each player', () => {
      baseRound(1); eq(js(`return countShown(/^bolsa\\d$/)`), 1, 'bags with one player');
      baseRound(4); eq(js(`return countShown(/^bolsa\\d$/)`), 4, 'bags with four players');
      noErrors();
    });
    test('the cart is a four-seater: two rows, longer', () => {
      baseRound(1);
      const z = js(`const g = obj('carroCuerpo').geometry; g.computeBoundingBox(); return +(g.boundingBox.max.z - g.boundingBox.min.z).toFixed(2)`);
      yes(z >= 3.4 && z <= 3.9, `body ${z} m long`);
    });

    /* ---- who rides: the player whose turn it is drives, those with their ball far from the cart sit in it, the rest stand by their ball */
    test('after the tee shots the driver sits in front on the left and the rest ride in player order', () => {
      const s = baseRound(4), c = s.ct;
      [45, 150, 160].forEach((d, i) => Object.assign(s.players[i], ahead(c, d), {k: 1}));
      s.cur = 3; s.phase = 'aim'; inject(s);
      eq(js(`const s = snap(); return [0, 1, 2].map(i => seat(i, s.ct))`), ['fr', 'rl', 'rr'], 'seats of those waiting while the last one tees off');
      for (let i = 0; i < 3 && js(`return phase()`) !== 'cart'; i++) afterShot();
      eq(js(`const s = snap(); return [phase(), s.cur, s.players.map((_, i) => seat(i, s.ct))]`), ['cart', 0, ['fl', 'fr', 'rl', 'rr']], '[phase, driver, seat of each player]');
      noErrors();
    });
    test('waiting players with their ball far from the cart sit in it; near, they stand by the ball', () => {
      const s = baseRound(4), c = s.ct;
      s.ct = {...ahead(c, 60), a: c.a};
      [15, 75, 110, 120].forEach((d, i) => Object.assign(s.players[i], ahead(c, d), {k: 1}));
      s.phase = 'wait'; inject(s);
      const r = js(`const s = snap(), b = s.players[1], h = head(1); return [s.phase, [0, 1, 2, 3].map(i => seat(i, s.ct)), Math.hypot(h.x - b.x, h.z - b.y)]`);
      eq(r.slice(0, 2), ['cart', ['fl', null, 'fr', 'rl']], '[phase, seats]');
      yes(r[2] < 3.5, `player 1 stands ${r[2].toFixed(1)} yd from the ball`);
      eq(js(`return [0, 2, 3].map(i => obj('golfista' + i).getObjectByName('cabeza').visible)`), [false, true, true], 'heads drawn from the driver\'s eyes: [driver, front passenger, back passenger]');
      noErrors();
    });
    test('on arrival, who is near their ball gets out; the rest stay seated and ride without being drawn again', () => {
      const s = baseRound(4), c = s.ct, P = s.players;
      s.ct = {...ahead(c, 35), a: c.a};
      Object.assign(P[0], ahead(c, 70, 20), {k: 1}); Object.assign(P[1], ahead(c, 85, 8), {k: 1});
      Object.assign(P[2], {k: 4, done: true}); P[2].scores[0] = 4; Object.assign(P[3], ahead(c, 150), {k: 1});
      s.phase = 'wait'; inject(s);
      eq(js(`const s = snap(); return [s.phase, s.cur, [1, 2, 3].map(i => seat(i, s.ct))]`), ['cart', 0, ['fr', null, 'rl']], '[phase, driver, seats of 1, 2 (holed out) and 3]');
      until(`!$('cartw').hidden`, 60000);
      js(fakeClock); js(`$('cGo').click(); return 1`); run(1000, 25);
      const riders = () => js(`return [[1, 3].map(i => obj('golfista' + i).getObjectByName('cuerpo').geometry.attributes.position.version), snap().ct]`), v0 = riders(); run(1500, 25); const v1 = riders();
      yes(Math.hypot(v1[1].x - v0[1].x, v1[1].y - v0[1].y) > 2, 'the cart moved'); eq(v1[0], v0[0], 'passenger mesh versions while the cart moves');
      runUntil(`$('cGo').classList.contains('off')`, 60000);
      js(`$('cGo').click(); return 1`); run(3000, 25);
      const r = js(`const s = snap(), b = s.players[1], h = head(1); return [s.phase, seat(1, s.ct), seat(3, s.ct), seat(2, s.ct), Math.hypot(h.x - b.x, h.z - b.y)]`);
      eq(r.slice(0, 4), ['aim', null, 'rl', null], '[phase, near player, far player, holed-out player]');
      yes(r[4] < 3.5, `the player who got out stands ${r[4].toFixed(1)} yd from the ball`);
      noErrors();
    });

    /* ---- the dash: a map that turns with the cart, with the route in blue, and the radio */
    test('the dash screen shows the route in blue and the ball', () => {
      cartScene();
      const r = js(`const c = obj('pantalla').material.map.image, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, near = (i, q) => Math.abs(d[i] - q[0]) + Math.abs(d[i + 1] - q[1]) + Math.abs(d[i + 2] - q[2]) < 60;
        let b = 0, p = 0; for (let i = 0; i < d.length; i += 4) { if (near(i, [26, 115, 232])) b++; if (near(i, [234, 67, 53])) p++ } return [b, p]`);
      yes(r[0] >= 150, `${r[0]} route pixels`); yes(r[1] >= 12, `${r[1]} ball pixels`);
      noErrors();
    });
    test('the screen is redrawn about 10 times a second while the cart moves, not when it is still', () => {
      cartScene(); js(fakeClock);
      const redraws = () => js(`return obj('pantalla').material.map.version`);
      let v = redraws(); run(2000); const still = redraws() - v;
      js(`key('keydown', 'ArrowUp'); return 1`); v = redraws(); run(2000); const moving = redraws() - v; js(`key('keyup', 'ArrowUp'); return 1`);
      yes(still <= 2, `${still} redraws standing still`); yes(moving >= 14 && moving <= 26, `${moving} redraws in 2 s moving`);
      noErrors();
    });
    /* the radio is in sound_test.js */

    /* ---- the side mirrors and the pedals */
    test('in Alta the mirrors show the view behind about 10 times a second', () => {
      cartScene({q: '2'}); js(fakeClock); run(500);
      const m0 = js(`return __perf.mirrors`); run(2000); const n = js(`return __perf.mirrors`) - m0;
      yes(n >= 14 && n <= 26, `${n} mirror renders in 2 s`);
      eq(js(`return ['espejoI', 'espejoD'].map(k => { const o = obj(k); return shown(o) && !!o.material.map && o.material.map.name })`), ['espejos', 'espejos'], 'both mirrors show the rear view');
      noErrors();
    });
    test('the mirrors do not draw the shadows again', () => {
      cartScene({q: '2'}); js(fakeClock); run(1000);
      const n = () => js(`return [__perf.mirrors, __perf.shadows, __perf.renders]`), a = n(); run(1000); const b = n();
      yes(b[0] - a[0] >= 7, `${b[0] - a[0]} mirror renders in 1 s`); yes(b[1] - a[1] <= b[2] - a[2], `${b[1] - a[1]} shadow maps drawn in ${b[2] - a[2]} frames`);
    });
    test('in Ahorro the mirrors are only decoration', () => {
      cartScene({q: '0'}); js(fakeClock); const m0 = js(`return __perf.mirrors`); run(2000);
      eq(js(`return [__perf.mirrors - ${m0}, ...['espejoI', 'espejoD'].map(k => { const o = obj(k); return shown(o) && !!o.material.map && o.material.map.name !== 'espejos' })]`), [0, true, true], '[mirror renders, left decorated, right decorated]');
      noErrors();
    });
    test('the 3D pedals go down while their buttons are held', () => {
      cartScene(); js(fakeClock); run(250);
      const press = (id, t) => js(`const b = $('${id}').getBoundingClientRect(); $('${id}').dispatchEvent(new PointerEvent('${t}', {pointerId: 3, pointerType: 'touch', isPrimary: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, bubbles: true})); return 1`);
      const at = () => js(`return ['pedalAcc', 'pedalFreno'].map(n => obj(n).rotation.x)`);
      for (const [id, k, n] of [['cAcc', 0, 'accelerator'], ['cBrk', 1, 'brake']]) {
        const r0 = at(); press(id, 'pointerdown'); run(500); const r1 = at(); press(id, 'pointerup'); run(500); const r2 = at();
        yes(r1[k] - r0[k] > .15, `${n} went down ${(r1[k] - r0[k]).toFixed(2)} rad`); yes(Math.abs(r1[1 - k] - r0[1 - k]) < .02, `the other pedal stayed up with the ${n}`); yes(Math.abs(r2[k] - r0[k]) < .02, `${n} back up`);
      }
      noErrors();
    });
    test('the driving controls fit on the phone and do not overlap', () => {
      cartScene(); const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360]]) {
        ab('set', 'viewport', String(w), String(h), '1'); sleepSync(800);
        const r = js(`$('bMull').hidden = false; const ids = ['cL', 'cR', 'cBrk', 'cAcc', 'cRadio', 'cNext', 'cGo', 'bVisor', 'bView', 'bCard', 'bMull'], R = ids.map(i => { const b = $(i).getBoundingClientRect(); return [i, b.left, b.top, b.right, b.bottom] }).filter(x => x[3] > x[1]);
          for (const q of ['#hudw .info', '#hudw .wind']) for (const e of document.querySelectorAll(q)) { const b = e.getBoundingClientRect(); if (b.width) R.push([q, b.left, b.top, b.right, b.bottom]) }
          const out = R.filter(a => a[1] < 0 || a[2] < 0 || a[3] > innerWidth || a[4] > innerHeight).map(a => a[0] + ' off screen');
          for (let i = 0; i < ids.length; i++) if (!R.some(x => x[0] === ids[i])) out.push(ids[i] + ' not shown');
          for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) { const a = R[i], b = R[j]; if (a[1] < b[3] && b[1] < a[3] && a[2] < b[4] && b[2] < a[4]) out.push(a[0] + '/' + b[0]) } return out`);
        if (r.length) bad.push(`${w}x${h}: ${r.join(', ')}`);
      }
      ab('set', 'viewport', '914', '411', '1'); eq(bad, [], 'controls off screen or overlapping');
      noErrors();
    });

    /* ---- the guide on the grass, and the button that takes you to the ball */
    /* what the guide draws: the first and the last point of its line, and where its arrow is */
    const guide = `const s = snap(), g = obj('guia'), m = obj('marcaBola'), p = g.geometry.attributes.position, ix = g.geometry.index.array, R = g.geometry.drawRange, b = s.players[s.cur];
      const v = k => new THREE.Vector3().fromBufferAttribute(p, ix[k]).applyMatrix4(g.matrixWorld), a = v(R.start), z = v(R.start + R.count - 1), q = m.getWorldPosition(new THREE.Vector3());`;
    test('a blue line on the grass leads from the cart to the ball, with an arrow over the ball', () => {
      cartScene({d: 60});
      const r = js(`${guide} return [shown(g), shown(m), Math.hypot(a.x - s.ct.x, a.z - s.ct.y), Math.hypot(z.x - b.x, z.z - b.y), Math.hypot(q.x - b.x, q.z - b.y), R.count / 6]`);
      eq(r.slice(0, 2), [true, true], '[line shown, arrow shown]');
      yes(r[2] < 3, `line starts ${r[2].toFixed(1)} yd from the cart`); yes(r[3] < 10, `line ends ${r[3].toFixed(1)} yd from the ball`); yes(r[4] < 1, `arrow ${r[4].toFixed(1)} yd from the ball`);
      yes(r[5] > 30, `${r[5]} pieces of line, enough to lie on the ground`);
      noErrors();
    });
    test('the guide leaves out what the cart has already driven', () => {
      cartScene({d: 90}); js(fakeClock); run(250);
      const n0 = js(`return obj('guia').geometry.drawRange.count`);
      js(`key('keydown', 'Enter'); key('keyup', 'Enter'); return 1`); run(4000);
      const r = js(`${guide} return [R.count, Math.hypot(a.x - s.ct.x, a.z - s.ct.y)]`);
      yes(r[0] < n0 * .85, `line of ${r[0]} points after driving, ${n0} before`); yes(r[1] < 3, `line starts ${r[1].toFixed(1)} yd from the cart`);
      noErrors();
    });
    test('the guide follows the cart when it leaves the route', () => {
      cartScene({d: 90}); js(fakeClock);
      /* how many times the line has been laid on the grass, and where the cart is */
      const at = () => js(`const c = snap().ct; return [obj('guia').geometry.attributes.position.version, c.x, c.y]`), n0 = at()[0];
      js(`__perf.scene.visible = false; key('keydown', 'ArrowUp'); key('keydown', 'ArrowLeft'); return 1`); run(4000); js(`key('keyup', 'ArrowLeft'); key('keyup', 'ArrowUp'); return 1`);
      /* the way is worked out again when the cart is more than 3 yd off it, once a second at most: looked at with the cart stopped for longer than that */
      for (let p = at(), i = 0; ; i++) { run(1250); const q = at(); if (Math.hypot(q[1] - p[1], q[2] - p[2]) < .01) break; yes(i < 8, 'the cart does not stop'); p = q }
      const d = js(`${guide} const w = v(R.start + 1); return [p.version, Math.hypot((a.x + w.x) / 2 - s.ct.x, (a.z + w.z) / 2 - s.ct.y), Math.hypot(z.x - b.x, z.z - b.y)]`);
      yes(d[0] > n0, 'the line has not been laid again');
      /* 3 yd to one side, up to 1 behind (a point a yard) and the corners rounded */
      yes(d[1] < 3.6, `line starts ${d[1].toFixed(1)} yd from the cart after leaving the route`); yes(d[2] < 10, `line ends ${d[2].toFixed(1)} yd from the ball`);
      noErrors();
    });
    test('«Ir a la bola» is a round button under the card button', () => {
      cartScene();
      const r = js(`const b = $('cGo'), r = b.getBoundingClientRect(), k = $('bCard').getBoundingClientRect();
        return [b.parentElement.className, b.previousElementSibling && b.previousElementSibling.id, r.width === k.width && r.height === k.height && r.width >= 40, getComputedStyle(b).borderRadius, b.textContent.trim(), b.getAttribute('aria-label'), b.hidden, Math.round(r.left - k.left), r.top > k.bottom]`);
      eq(r, ['col', 'bCard', true, '50%', '', 'Ir a la bola', false, 0, true], '[column, above it, size of the card button, round, text, label, hidden, aligned, below]');
      noErrors();
    });
    test('near the ball the button says «Bajar del carrito»; out of the cart the guide and the button go', () => {
      cartScene({d: 34}); js(fakeClock);
      js(`key('keydown', 'Enter'); key('keyup', 'Enter'); return 1`);
      runUntil(`$('cGo').classList.contains('off')`, 60000);
      eq(js(`return $('cGo').getAttribute('aria-label')`), 'Bajar del carrito', 'label near the ball');
      js(`key('keydown', 'Enter'); key('keyup', 'Enter'); return 1`); run(3000, 25);
      eq(js(`return [phase(), shown(obj('guia')), shown(obj('marcaBola')), $('cGo').hidden]`), ['aim', false, false, true], '[phase, line shown, arrow shown, button hidden]');
      noErrors();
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
else main().catch(e => { console.error(String(e.stderr || e.message || e).slice(0, 600)); process.exit(2) });
