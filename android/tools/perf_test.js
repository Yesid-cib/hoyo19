#!/usr/bin/env node
/* Tests that the game keeps its work per frame down, in a real browser: no shader compiles while playing, golfers and the
   sun's shadow redrawn only when they change, at most 60 fps on a phone, and the automatic quality lowering detail first.
   It builds the bundle, serves it with a fake phone bridge, drives agent-browser and checks.
   Run: node android/tools/perf_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-perftest-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};
const DOOR = 'const hot=window.claude?.hot;';   // where the game's own names are at hand: from there the tests learn where the ball is on the screen

/* test-only, first thing in <head>: page errors, the phone bridge, with ?coarse a touch screen as the phone reports it,
   the game's snapshot function, and what the game draws: its renderer and scene, how many times it draws the screen,
   links a shader program and draws a shadow map. __raf swaps requestAnimationFrame for a clock the test drives. */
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
  const P = window.__perf = {R: null, scene: null, renders: 0, links: 0, shadows: 0};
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
        r.setRenderTarget = function (t) { if (t && t.texture && /\.shadowMap$/.test(t.texture.name)) P.shadows++; return setTarget.apply(this, arguments) };
        return r;
      };
      W.prototype = C.prototype;
    }});
  }});
  /* __raf: a clock the test drives. After fake(), requestAnimationFrame queues and run(hz, ms, jitter) calls the queue at hz (with jitter,
     the gaps alternate 1000/hz - jitter and + jitter) for ms, returning the screens drawn; step(dt) moves the clock once. The fake clock
     starts from the last real frame, so time never goes backwards for the game; it never goes back to the real clock either.
     __slow: so many ms more in every real frame, for a slow phone */
  const realRaf = window.requestAnimationFrame.bind(window);
  let queue = [], fake = false, now = 0, lastT = 0;
  window.requestAnimationFrame = cb => fake ? queue.push(cb) : realRaf(t => { if (t > lastT) lastT = t; cb(t); if (window.__slow) { const end = performance.now() + __slow; while (performance.now() < end); } });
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
async function shot() { const {x: X0, y: Y0} = await onBall();
  ev('pointerdown', X0, Y0); for (let i = 1; i <= 10; i++) { await sleep(20); ev('pointermove', X0 + i * 16, Y0) }
  for (let i = 1; i <= 10; i++) { await sleep(16); ev('pointermove', X0 + 160 - i * 24, Y0) } ev('pointerup', X0 - 80, Y0) }
const key = (type, k) => dispatchEvent(new KeyboardEvent(type, {key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true}));
async function hold(k, ms) { key('keydown', k); await sleep(ms); key('keyup', k) }
function golferVersions() { const v = [], seen = new Set(); __perf.scene.traverseVisible(o => { const p = o.isMesh && o.geometry.attributes.position; if (p && p.usage === THREE.DynamicDrawUsage && !seen.has(p)) { seen.add(p); v.push(p.version) } }); return v }
async function settle() { const r0 = __perf.renders; await waitFor(() => __perf.renders > r0 + 6 && screen() === null, 30000); await sleep(1500) }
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
function test(name, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  if (process.env.PART) { const [k, n] = process.env.PART.split('/'); if (test.seen++ % n !== k - 1) return }
  try { fn(); results.push([true, name]); console.log('ok   - ' + name) }
  catch (e) { results.push([false, name]); console.log('FAIL - ' + name + ': ' + String(e.stderr ? `${e.stderr}`.trim() : e.message).split('\n')[0].slice(0, 300)) }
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

async function main() {
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  const BASE = `http://127.0.0.1:${srv.port}/www/index.html`, PHONE = BASE + '?coarse=1';
  try {
    for (let i = 0; ; i++) { try { ab('set', 'viewport', '640', '288', '2'); break } catch (e) { if (i === 3) throw e; sleepSync(3000) } }
    ab('get', 'url');

    /* ---- no shader compiles while playing: everything is compiled when a hole is built */
    test('no compiles: swing, flight, landing and the cart', () => {
      fresh(PHONE); startRound(1);
      const l0 = links();
      afterShot();
      if (js(`return phase()`) === 'cart') { sleepSync(4000); js(`key('keydown', 'Enter'); key('keyup', 'Enter'); return 1`); sleepSync(3000) }
      eq(links() - l0, 0, 'shader programs linked while playing');
      noErrors();
    });
    test('no compiles: putter and the green view', () => {
      fresh(PHONE); startRound(1);
      const l0 = links();
      js(`$('clubs').lastElementChild.click(); await sleep(800); key('keydown', 'KeyG'); key('keyup', 'KeyG'); await sleep(1500); return 1`);
      eq(links() - l0, 0, 'shader programs linked while playing');
      noErrors();
    });
    test('no compiles: the visor and the card, whose hands are drawn when they are first used', () => {
      fresh(PHONE); startRound(1);
      const l0 = links();
      js(`key('keydown', 'KeyR'); key('keyup', 'KeyR'); await waitFor(() => document.body.classList.contains('vup')); await sleep(500); key('keydown', 'KeyR'); key('keyup', 'KeyR'); await waitFor(() => !document.body.classList.contains('vis')); await sleep(500); return 1`);
      js(`$('bCard').click(); await waitFor(() => document.getElementById('nb').classList.contains('open')); await sleep(900); $('cClose').click(); await waitFor(() => screen() === null); await sleep(500); return 1`);
      eq(js(`return document.querySelectorAll('.hand').length`), 2, 'hands drawn');
      eq(links() - l0, 0, 'shader programs linked while playing');
      noErrors();
    });
    test('no compiles: four players and the next turn', () => {
      fresh(PHONE); startRound(4);
      const l0 = links();
      js(`await shot(); return 1`);
      until(`__snapFn().cur === 1 && __snapFn().phase === 'aim'`, 120000);
      sleepSync(2000);
      eq(links() - l0, 0, 'shader programs linked while playing');
      noErrors();
    });
    test('no compiles: practice in the rain', () => {
      fresh(PHONE);
      js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await waitFor(() => screen() === 'mHome' || screen() === 'mMenu');
        if (screen() === 'mHome') { $('hGuest').click(); await waitFor(() => screen() === 'mMenu') } $('mPrac').click(); return 1`);
      until(`window.__snapFn && __snapFn() && __snapFn().practice`, 90000);
      js(`if (screen() !== 'mZone') { key('keydown', 'KeyZ'); key('keyup', 'KeyZ') } await waitFor(() => screen() === 'mZone'); await sleep(1500); return 1`);
      const l0 = links();
      eq(js(`for (let i = 0; i < 8 && !/Lluvia/.test($('zWx').textContent); i++) { $('zWx').click(); await sleep(400) } return /Lluvia/.test($('zWx').textContent)`), true, 'rain chosen');
      js(`$('zClose').click(); await settle(); return 1`);
      afterShot();
      eq(links() - l0, 0, 'shader programs linked while playing');
      noErrors();
    });
    test('no compiles: a round resumed after a reload', () => {
      fresh(PHONE); startRound(1);
      js(`__h19Pause(); return 1`);
      ab('reload');
      until(`window.__snapFn && __snapFn() && __snapFn().phase === 'aim' && __perf.renders > 0`, 90000);
      js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await settle(); return 1`);
      const l0 = links();
      afterShot();
      eq(links() - l0, 0, 'shader programs linked while playing');
      noErrors();
    });

    /* ---- golfers: a pose is worked out and uploaded again only when it changes */
    test('idle golfers: their mesh is not uploaded', () => {
      fresh(PHONE); startRound(4);
      const v = js(`const a = golferVersions(); await sleep(2000); return [a, golferVersions()]`);
      eq(v[0].length, 4, 'golfers seen');
      eq(v[1], v[0], 'mesh versions after 2 s standing still');
    });
    test('aiming uploads the active golfer', () => {
      const d = js(`const a = golferVersions(); await hold('ArrowLeft', 1000); return golferVersions()[0] - a[0]`);
      yes(d >= 3, `active golfer uploaded ${d} times while aiming`);
    });
    test('the swing uploads the active golfer every frame', () => {
      const r = js(`const a = golferVersions(), r0 = __perf.renders; await shot(); await sleep(1000); return [golferVersions()[0] - a[0], __perf.renders - r0]`);
      yes(r[0] >= r[1] - 2, `uploads ${r[0]} for ${r[1]} frames`);
      noErrors();
    });

    /* ---- the sun's shadow map: drawn again only when something that casts a shadow, or the sun, changes */
    test('still: the shadow map is not drawn again', () => {
      fresh(PHONE); startRound(1);
      const n = js(`await sleep(1000); const s0 = __perf.shadows; await sleep(2000); return __perf.shadows - s0`);
      eq(n, 0, 'shadow map draws in 2 s standing still');
    });
    test('aiming and the swing draw the shadow map every frame', () => {
      const a = js(`const s0 = __perf.shadows, r0 = __perf.renders; await hold('ArrowLeft', 1000); return [__perf.shadows - s0, __perf.renders - r0]`);
      yes(a[0] >= a[1] - 1, `aiming: ${a[0]} shadow draws for ${a[1]} frames`);
      const b = js(`const s0 = __perf.shadows, r0 = __perf.renders; await shot(); await sleep(1000); return [__perf.shadows - s0, __perf.renders - r0]`);
      yes(b[0] >= b[1] - 2, `swing: ${b[0]} shadow draws for ${b[1]} frames`);
      noErrors();
    });
    test('a change of picture quality draws the shadow map again', () => {
      fresh(PHONE);
      js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await waitFor(() => screen() === 'mHome' || screen() === 'mMenu');
        if (screen() === 'mHome') { $('hGuest').click(); await waitFor(() => screen() === 'mMenu') } await sleep(1500); return 1`);
      for (const v of ['0', 'auto']) {
        const n = js(`$('mSetB').click(); await waitFor(() => screen() === 'mSet'); await sleep(300); const s0 = __perf.shadows;
          document.querySelector('#sQ button[data-v="${v}"]').click(); $('setOk').click(); await sleep(1500); return __perf.shadows - s0`);
        yes(n >= 1, `quality ${v}: ${n} shadow draws`);
      }
      noErrors();
    });
    test('graphics taken away and given back: the shadow map is drawn again', () => {
      fresh(PHONE); startRound(1);
      const n = js(`const x = __perf.R.getContext().getExtension('WEBGL_lose_context'); if (!x) return 'no WEBGL_lose_context';
        x.loseContext(); await sleep(600); const s0 = __perf.shadows; x.restoreContext(); await sleep(2500); return __perf.shadows - s0`);
      yes(n >= 1, `shadow draws after the graphics came back: ${n}`);
    });

    /* ---- frames: on a phone at most 60 a second while something moves and 30 when still; on a computer, every one the screen offers.
       The scene is hidden so that SwiftShader draws fast, and the clock is the test's (__raf); ArrowLeft held keeps the game moving */
    const fakeClock = `__perf.scene.visible = false; __raf.fake(); await sleep(200); return 1`;
    /* the four that follow share a round; whichever comes first opens it, so that each one also works in a share of its own (PART) */
    let onTee = false;
    const phoneRound = () => { if (!onTee) { fresh(PHONE); startRound(1); js(fakeClock); onTee = true } };
    test('phone, still at 120 Hz: 30 a second', () => {
      phoneRound();
      /* the camera takes a second of play to come to rest on the tee: counted after that, however slow this computer is */
      const n = js(`__raf.run(120, 2000); return __raf.run(120, 1000)`);
      yes(n >= 29 && n <= 31, `${n} frames`);
    });
    test('phone, moving at 120 Hz: 60 a second', () => {
      phoneRound();
      const n = js(`key('keydown', 'ArrowLeft'); return __raf.run(120, 1000)`);
      yes(n >= 59 && n <= 61, `${n} frames`);
    });
    test('phone, moving at 90 Hz: 60 a second on average', () => {
      phoneRound();
      const n = js(`key('keydown', 'ArrowLeft'); return __raf.run(90, 1000)`);
      yes(n >= 59 && n <= 61, `${n} frames`);
    });
    test('phone, moving at an uneven 60 Hz: no frame lost', () => {
      phoneRound();
      const n = js(`key('keydown', 'ArrowLeft'); return [__raf.run(60, 1000, 0.75), __raf.ticks(60, 1000)]`);
      yes(n[0] >= n[1] - 1, `${n[0]} frames for ${n[1]} ticks`);
    });
    test('phone: after 5 s without frames the first one is drawn', () => {
      phoneRound();
      const n = js(`key('keyup', 'ArrowLeft'); __raf.run(120, 2000); return __raf.step(5000)`);
      eq(n, 1, 'frames drawn');
      noErrors();
    });
    test('computer: no cap', () => {
      fresh(BASE); startRound(1);
      js(fakeClock);
      const n = js(`key('keydown', 'ArrowLeft'); const n = __raf.run(120, 1000); key('keyup', 'ArrowLeft'); return n`);
      yes(n >= 119, `${n} frames`);
      noErrors();
    });

    /* ---- automatic picture quality: with slow frames it gives up detail (shadow map, grass) before sharpness (pixel ratio).
       Every frame is given 45 ms, more than the tuner's 23, so it acts by itself while the aim keeps moving */
    test('slow frames: the first step lowers the detail', () => {
      fresh(PHONE);
      /* watched from the first screen on: on a slow computer the tuner may act before the round is on the tee */
      const q0 = js(`let L = null; __perf.scene.traverse(o => { if (o.isDirectionalLight && o.castShadow) L = o });
        const rd = () => [+__perf.R.getPixelRatio().toFixed(2), L.shadow.mapSize.x];
        window.__q0 = rd(); window.__q = [];
        window.__qi = setInterval(() => { const v = rd(), w = __q.length ? __q[__q.length - 1] : __q0; if (v[0] !== w[0] || v[1] !== w[1]) __q.push(v) }, 300);
        window.__slow = 45; return __q0`);
      eq(q0, [1.35, 1024], '[pixel ratio, shadow map] at the start');
      startRound(1); js(`key('keydown', 'ArrowLeft'); return 1`);
      try { until(`window.__q.length > 0`, 20000) } catch (e) { /* no change: reported below */ }
      const q = js(`key('keyup', 'ArrowLeft'); clearInterval(__qi); return __q`);
      eq(q[0], [1.35, 512], 'first change of [pixel ratio, shadow map]');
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
