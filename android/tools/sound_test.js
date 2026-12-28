#!/usr/bin/env node
/* Tests for the sound, in a real browser and by what comes out of the speaker: the soundtrack of each screen, the weather, the thunder,
   the cart's radio (clean in the cart, muffled out of it), the sound switch and the app in the background.
   It builds the bundle, serves it with a fake phone bridge, drives agent-browser and checks. The browser is muted: nothing is heard here.
   Run: node android/tools/sound_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-soundtest-' + process.pid;
/* the app lets the page play sound without a tap (setMediaPlaybackRequiresUserGesture) */
process.env.AGENT_BROWSER_ARGS = '--mute-audio,--autoplay-policy=no-user-gesture-required' + (process.env.GPU_ARGS ? ',' + process.env.GPU_ARGS : '');
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg'};
const DOOR = 'const hot=window.claude?.hot;';   // where the game's own names are at hand: from there the tests learn where the ball is on the screen

/* test-only, first thing in <head>: page errors, the phone bridge, with ?coarse a touch screen as the phone reports it,
   the game's snapshot function, and what the game draws: its renderer and scene, how many times it draws the screen,
   links a shader program, draws a shadow map and draws the mirrors. __raf swaps requestAnimationFrame for a clock the test drives.
   __snd: every <audio> the game makes and every decoded sound it starts, by their file, and taps on what leaves for the speaker (an)
   and on the radio after its filter (rad). ?hold freezes the opening animation */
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
  const S = window.__snd = {els: [], src: [], asked: [], ctx: null, an: null, rad: null}, tag = new WeakMap(), urls = {};
  const file = u => new URL(u, location).pathname.split('/').pop(), P0 = Response.prototype, AN = AudioNode.prototype;
  for (const k of ['blob', 'arrayBuffer']) { const f = P0[k]; P0[k] = function () { const n = file(this.url); S.asked.push(n); return f.call(this).then(b => { tag.set(b, n); return b }) } }
  const mk = URL.createObjectURL; URL.createObjectURL = o => { const u = mk.call(URL, o); if (tag.has(o)) urls[u] = tag.get(o); return u };
  S.name = e => urls[e.src] || null;
  const Au = window.Audio; window.Audio = function (...a) { const e = new Au(...a); S.els.push(e); return e }; window.Audio.prototype = Au.prototype;
  const dec = BaseAudioContext.prototype.decodeAudioData; BaseAudioContext.prototype.decodeAudioData = function (b, ...r) { const n = tag.get(b); return dec.call(this, b, ...r).then(x => { tag.set(x, n); return x }) };
  const go = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (when = 0, ...r) {
    const o = {n: tag.get(this.buffer) || '?', loop: this.loop, a: this.loopStart, b: this.loopEnd, from: r[0] || 0, len: r[1], rate: this.playbackRate.value, wait: Math.max(0, when - this.context.currentTime), at: performance.now(), on: true};
    S.src.push(o); this.addEventListener('ended', () => { o.on = false }); return go.call(this, when, ...r) };
  const osc = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { S.src.push({n: 'tone:' + this.type, on: false}); return osc.apply(this, a) };
  const con = AN.connect, tap = n => { const a = n.context.createAnalyser(); a.fftSize = 8192; a.smoothingTimeConstant = 0; con.call(n, a); return a };
  AN.connect = function (to, ...r) { if (to === this.context.destination) { S.ctx = this.context; S.an = tap(this) } if (this instanceof BiquadFilterNode && this.type === 'lowpass') S.rad = tap(this); return con.call(this, to, ...r) };
  if (q.has('hold')) addEventListener('animationstart', e => { if (e.target.id === 'intro') for (const a of document.getAnimations()) { const el = a.effect && a.effect.target; if (el && el.closest && el.closest('#intro')) a.pause() } }, true);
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
/* the swing of a 640 px wide screen, on this one */
async function shot() { const {x: X0, y: Y0} = await onBall(), k = innerWidth / 640;
  ev('pointerdown', X0, Y0); for (let i = 1; i <= 10; i++) { await sleep(20); ev('pointermove', X0 + i * 16 * k, Y0) }
  for (let i = 1; i <= 10; i++) { await sleep(16); ev('pointermove', X0 + (160 - i * 24) * k, Y0) } ev('pointerup', X0 - 80 * k, Y0) }
const key = (type, k) => dispatchEvent(new KeyboardEvent(type, {key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, bubbles: true, cancelable: true}));
async function hold(k, ms) { key('keydown', k); await sleep(ms); key('keyup', k) }
function golferVersions() { const v = [], seen = new Set(); __perf.scene.traverseVisible(o => { const p = o.isMesh && o.geometry.attributes.position; if (p && p.usage === THREE.DynamicDrawUsage && !seen.has(p)) { seen.add(p); v.push(p.version) } }); return v }
async function settle() { const r0 = __perf.renders; await waitFor(() => __perf.renders > r0 + 6 && screen() === null, 30000); await sleep(1500) }
/* what sounds now: the songs playing, the loops, and how loud (dB) and how bright (dB of what is over 2.5 kHz against the whole) it comes out */
const songs = () => __snd.els.filter(e => !e.paused && !e.ended && e.currentTime > 0).map(e => __snd.name(e));
const song = n => __snd.els.find(e => __snd.name(e) === n);
const loops = () => [...new Set(__snd.src.filter(o => o.loop && o.on).map(o => o.n))];
const birds = () => __snd.src.filter(o => o.n === 'pajaros.ogg');
async function heard(an = __snd.an, ms = 1200) { if (!an) return {db: -120, hi: 0}; const b = new Float32Array(an.fftSize), f = new Float32Array(an.frequencyBinCount), k = an.context.sampleRate / an.fftSize; let s = 0, n = 0, all = 0, hi = 0;
  for (let t = 0; t < ms; t += 150) { await sleep(150); an.getFloatTimeDomainData(b); for (const v of b) s += v * v; n += b.length; an.getFloatFrequencyData(f); f.forEach((d, i) => { const e = 10 ** (d / 10); all += e; if (i * k > 2500) hi += e }) }
  return {db: Math.round(10 * Math.log10(s / n + 1e-12)), hi: Math.round(10 * Math.log10(hi / all + 1e-12))} }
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
    /* a page opened with ?noaudio finds no sounds */
    if (/\/audio\//.test(u.pathname) && /noaudio/.test(req.headers.referer || '')) { rsp.writeHead(404); rsp.end(); return }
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
const viewport = () => { for (let i = 0; ; i++) { try { ab('set', 'viewport', '640', '360', '1'); return } catch (e) { if (i === 3) throw e; sleepSync(3000) } } };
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
/* the test's clock, with nothing drawn in 3D: its frames come faster than a computer without a graphics card draws them, and the next question would wait for all of them */
const fakeClock = '__perf.scene.visible = false; __raf.fake(); return 1';
/* ms of the fake clock at hz, in steps: one long evaluation would not answer in time */
const run = (ms, hz = 60) => { for (let t = 0; t < ms; t += 250) js(`__raf.run(${hz}, 250); return 1`) };
/* the fake clock until cond holds, for ms of the game at most: however slow this computer is, the same is drawn */
const runUntil = (cond, ms) => { for (let t = 0; !js(`return !!(${cond})`); t += 500) { yes(t < ms, `not in ${ms / 1000} s of play: ${cond}`); run(500, 25) } };

async function main() {
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  const BASE = `http://127.0.0.1:${srv.port}/www/index.html`, PHONE = BASE + '?coarse=1';
  let PAGE = PHONE;
  /* a round of n players on the tee, on the phone: the game's state */
  const baseRound = n => { fresh(PAGE); startRound(n); return js(`return snap()`) };
  /* the round s, as the app finds it saved when it opens */
  const inject = (s, q) => {
    js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))});
      if (${JSON.stringify(q || '')}) localStorage.setItem('hoyo19-cuenta', JSON.stringify({v: 1, act: null, users: {}, prefs: {cam: 'ojos', sens: '1', q: ${JSON.stringify(q || 'auto')}, snd: '1', vib: '1'}, su: null})); return 1`);
    ab('open', PAGE);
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
    const HOME = 'fairway-breeze.mp3', MENU = 'green-horizon.ogg', noIntro = `if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro'));`;
    const playing = (list, what, ms = 30000) => { try { until(`JSON.stringify(songs()) === '${JSON.stringify(list)}'`, ms) } catch (e) { eq(js(`return songs()`), list, what) } };
    const toMenu = () => { fresh(PHONE); js(`${noIntro} await waitFor(() => screen() === 'mHome'); $('hGuest').click(); if (screen() !== 'mMenu') { await sleep(300); $('mHome').click() } await waitFor(() => screen() === 'mMenu'); return 1`) };
    const practice = () => { toMenu(); js(`$('mPrac').click(); return 1`); until(`snap() && snap().practice`, 90000) };
    const weather = n => js(`for (let i = 0; i < 9 && !$('zWx').textContent.includes('${n}'); i++) { $('zWx').click(); await sleep(150) } return $('zWx').textContent`);

    /* ---- the soundtrack */
    test('silent during the opening animation; then the welcome song', () => {
      fresh(PHONE + '&hold=1');
      until(`__snd.asked.includes('${HOME}')`, 30000);
      eq(js(`await sleep(1500); return [!!$('intro'), songs()]`), [true, []], '[animation there, songs]');
      js(`__introSkip(); return 1`);
      playing([HOME], 'the welcome song');
      const h = js(`await sleep(2500); return heard()`);
      yes(h.db > -36 && h.db < -14, `the welcome comes out at ${h.db} dB`);
      noErrors();
    });
    test('the menu: its own song, which goes on through its screens', () => {
      toMenu();
      playing([MENU], 'the song of the menu, alone');
      const t = js(`const t = [song('${MENU}').currentTime]; for (const [b, m] of [['mPlay', 'mStart'], ['mSetB', 'mSet'], ['mHowB', 'mHow']]) { $(b).click(); await waitFor(() => screen() === m); await sleep(500); t.push(song('${MENU}').currentTime); h19Back(); await waitFor(() => screen() === 'mMenu') } return [t, songs()]`);
      yes(t[0].every((v, i) => !i || v > t[0][i - 1]), 'it started over: ' + t[0].map(v => v.toFixed(1)));
      eq(t[1], [MENU], 'songs at the end');
      yes(js(`return heard()`).db > -36, 'the menu cannot be heard');
      noErrors();
    });
    test('to and fro between the welcome and the menu: only one song in the end, from its beginning', () => {
      toMenu();
      playing([MENU], 'the song of the menu');
      js(`for (let i = 0; i < 3; i++) { $('mHomeB').click(); await waitFor(() => screen() === 'mHome'); await sleep(200); $('hGuest').click(); if (screen() !== 'mMenu') { await sleep(200); $('mHome').click() } await waitFor(() => screen() === 'mMenu'); await sleep(200) } return 1`);
      playing([MENU], 'back on the menu');
      js(`await sleep(6000); $('mHomeB').click(); return 1`);
      playing([HOME], 'back on the welcome');
      yes(js(`return song('${HOME}').currentTime`) < 12, 'the welcome song did not start from its beginning');
      noErrors();
    });
    test('practice: the menu\'s song goes on, with the birds', () => {
      toMenu();
      playing([MENU], 'the song of the menu');
      const t0 = js(`return song('${MENU}').currentTime`);
      js(`$('mPrac').click(); return 1`); until(`snap() && snap().practice`, 90000);
      weather('Despejado');
      until(`birds().length > 0 && !loops().length`, 30000);
      const r = js(`return [songs(), loops(), song('${MENU}').currentTime]`);
      eq(r.slice(0, 2), [[MENU], []], '[songs, loops]');
      yes(r[2] > t0, 'the song started over');
      noErrors();
    });

    /* ---- the weather */
    test('rain and storm each with their sound, one at a time', () => {
      practice();
      const w = {};
      for (const n of ['Lluvia', 'Tormenta', 'Niebla']) { weather(n); w[n] = js(`await sleep(1000); const b = birds().length; await sleep(6000); return [loops(), birds().length > b || birds().some(o => o.on)]`) }
      eq(w, {Lluvia: [['lluvia.ogg'], false], Tormenta: [['tormenta.ogg'], false], Niebla: [[], true]}, 'what sounds with each weather [loops, birds]');
      const L = js(`return __snd.src.filter(o => o.loop).map(o => [o.n, o.a, o.b])`);
      yes(L.every(o => o[1] === .5 && o[2] === .5 + {'lluvia.ogg': 20, 'tormenta.ogg': 16}[o[0]]), 'where the loops turn: ' + JSON.stringify(L));
      noErrors();
    });
    test('storm: thunder after each flash, recorded and not made of tones', () => {
      practice(); weather('Tormenta');
      until(`loops().includes('tormenta.ogg') && ['trueno.ogg', 'trueno-lejano.ogg'].every(n => __snd.asked.includes(n))`, 30000);
      js(`await sleep(1500); __snd.src.length = 0; $('zClose').click(); return 1`);
      js(fakeClock); for (let i = 0; i < 70 && !js(`return __snd.src.some(o => /^trueno/.test(o.n))`); i++) run(500, 20);
      const T = js(`return __snd.src.filter(o => !o.loop)`);
      yes(T.length && T.every(o => /^trueno(-lejano)?\.ogg$/.test(o.n)), 'what sounded: ' + JSON.stringify(T));
      yes(T.every(o => o.wait >= .3 && o.wait <= 1.8), 'seconds after the flash: ' + T.map(o => o.wait.toFixed(2)));
      yes(T.every(o => (o.wait > 1) === (o.n === 'trueno-lejano.ogg')), 'the far flash rumbles, the near one claps: ' + JSON.stringify(T.map(o => [o.n, o.wait])));
      noErrors();
    });
    test('a round: no soundtrack, only its weather', () => {
      toMenu();
      /* a clear day, whatever today's course has: with rain there are no birds */
      js(`$('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('segW').querySelector('[data-v="sol"]').click(); await sleep(300); $('go').click(); return 1`);
      until(`snap() && snap().phase === 'aim'`, 90000);
      until(`songs().length === 0 && birds().length > 0`, 30000);
      eq(js(`return loops()`), [], 'loops');
      noErrors();
    });
    test('the birds sing now and then: one song or another, with silence between them', () => {
      toMenu();
      js(`$('mPlay').click(); await waitFor(() => screen() === 'mStart'); $('segW').querySelector('[data-v="sol"]').click(); await sleep(300); $('go').click(); return 1`);
      until(`snap() && snap().phase === 'aim'`, 90000);
      until(`songs().length === 0 && birds().length > 0`, 30000);
      /* the level of what is heard, ten times a second for 32 s */
      js(`const an = __snd.an, b = new Float32Array(an.fftSize), L = window.__lv = []; window.__n0 = birds().length; setInterval(() => { an.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; L.push(Math.round(10 * Math.log10(s / b.length + 1e-12))) }, 100); return 1`);
      sleepSync(32000);
      const r = js(`return {L: __lv, calls: birds().slice(__n0 - 1).map(o => [o.loop, o.from, o.len, Math.round(o.rate * 100) / 100])}`);
      const quiet = r.L.filter(d => d < -65).length / r.L.length; let run = 0, longest = 0; for (const d of r.L) { run = d < -65 ? run + 1 : 0; longest = Math.max(longest, run) }
      const say = `${r.calls.length} songs, ${Math.round(quiet * 100)}% silence, the longest ${longest / 10} s, the loudest ${Math.max(...r.L)} dB`;
      yes(r.calls.every(c => !c[0]), 'the recording goes round and round'); yes(r.calls.length >= 3 && r.calls.length <= 12, say); yes(quiet > .4 && quiet < .95 && longest >= 20, say); yes(Math.max(...r.L) > -45, say);
      yes(new Set(r.calls.map(c => c[1])).size > 1 && new Set(r.calls.map(c => c[3])).size > 1, 'always the same song: ' + JSON.stringify(r.calls));
      noErrors();
    });

    /* ---- the switch, the background, no files */
    test('sound off in the settings: silence and nothing running; on, it comes back', () => {
      toMenu();
      playing([MENU], 'the song of the menu');
      js(`$('mSetB').click(); await waitFor(() => screen() === 'mSet'); document.querySelector('#sSnd [data-v="0"]').click(); return 1`);
      until(`songs().length === 0 && __snd.ctx.state === 'suspended'`, 15000);
      js(`h19Back(); await waitFor(() => screen() === 'mMenu'); $('mPlay').click(); await sleep(800); return 1`);
      eq(js(`return [songs(), __snd.ctx.state]`), [[], 'suspended'], 'after more taps: [songs, sound engine]');
      js(`h19Back(); await waitFor(() => screen() === 'mMenu'); $('mSetB').click(); await waitFor(() => screen() === 'mSet'); document.querySelector('#sSnd [data-v="1"]').click(); return 1`);
      playing([MENU], 'the sound is back');
      noErrors();
    });
    test('opened with the sound off: nothing ever plays', () => {
      fresh(PHONE);
      js(`localStorage.setItem('hoyo19-cuenta', JSON.stringify({v: 1, act: null, users: {}, prefs: {cam: 'ojos', sens: '1', q: 'auto', snd: '0', vib: '1'}, su: null})); claude.hot.snapshot(null); return 1`);
      ab('open', PHONE); until(`window.__perf && __perf.renders > 0 && document.querySelector('.modal.on')`, 90000);
      eq(js(`${noIntro} await sleep(2500); $('hGuest').click(); await sleep(1500); return [songs(), __snd.els.some(e => e.played.length), !__snd.ctx || __snd.ctx.state === 'suspended']`), [[], false, true], '[songs, anything was played, sound engine stopped]');
      noErrors();
    });
    test('the app in the background: silent; back, the song goes on where it was', () => {
      toMenu();
      playing([MENU], 'the song of the menu');
      js(`await sleep(3000); return 1`);
      const hide = v => `Object.defineProperty(document, 'hidden', {configurable: true, value: ${v}}); Object.defineProperty(document, 'visibilityState', {configurable: true, value: '${v ? 'hidden' : 'visible'}'}); document.dispatchEvent(new Event('visibilitychange'));`;
      const a = js(`const t = song('${MENU}').currentTime; __h19Pause(); ${hide(true)} await sleep(700); return [t, songs(), __snd.ctx.state]`);
      eq(a.slice(1), [[], 'suspended'], '[songs, sound engine]');
      js(`${hide(false)} __h19Resume(); return 1`);
      playing([MENU], 'back in the game');
      yes(js(`return song('${MENU}').currentTime`) >= a[0] - .5, 'the song started over');
      noErrors();
    });
    test('something else takes the speaker: the game waits before it plays again', () => {
      toMenu();
      playing([MENU], 'the song of the menu');
      eq(js(`song('${MENU}').pause(); await sleep(1200); return songs()`), [], 'songs a second later');
      playing([MENU], 'a few seconds later');
    });
    /* ---- the cart's radio */
    const SONGS = ['que-suba-la-marea.ogg', 'vieja-escuela.ogg', 'playa-y-rumba.ogg', 'fuego-en-la-disco.ogg', 'golfito-alegre.ogg'];
    const radioOn = () => { js(`$('cRadio').click(); return 1`); playing([SONGS[0]], 'the first song') };
    /* the radio as it leaves its filter, always over the same piece of the song. The ride takes minutes of real time here, more than the song: it is kept from ending */
    const radioHeard = () => js(`const e = song('${SONGS[0]}'); e.loop = true; e.currentTime = 60; await sleep(1200); return heard(__snd.rad, 3000)`);
    /* rides until the player may get out (or to the end of the way) and gets out */
    const ride = end => { js(fakeClock); js(`$('cGo').click(); return 1`); runUntil(`$('cGo').classList.contains('off')`, 60000); if (end) run(6000, 25); js(`$('cGo').click(); return 1`); run(1000, 25); eq(js(`return phase()`), 'aim', 'phase out of the cart') };
    test('the radio: the first song, clean, with its title on the dash', () => {
      cartScene();
      const v = js(`return [songs(), $('cNext').disabled, obj('radio').material.map.version]`);
      eq(v.slice(0, 2), [[], true], '[songs before, next disabled]');
      radioOn();
      eq(js(`return [$('cRadio').getAttribute('aria-pressed'), $('cNext').disabled, obj('radio').material.map.version > ${v[2]}, /Sin música/.test($('toast').textContent)]`), ['true', false, true, false], '[pressed, next disabled, its screen redrawn, says there is no music]');
      const h = radioHeard();
      yes(h.db > -34 && h.db < -14, `the radio comes out at ${h.db} dB`);
      noErrors();
    });
    test('next: the songs in their order and round again; at the end of one, the next', () => {
      cartScene(); radioOn();
      for (const n of [1, 2]) { js(`$('cNext').click(); return 1`); playing([SONGS[n]], 'after next') }
      js(`const e = song('${SONGS[2]}'); e.currentTime = e.duration - 1; return 1`); playing([SONGS[3]], 'after the end of the third');
      for (const n of [4, 0]) { js(`$('cNext').click(); return 1`); playing([SONGS[n]], 'after next') }
      noErrors();
    });
    test('radio off: it stops; on again, the same song goes on', () => {
      cartScene(); radioOn();
      js(`song('${SONGS[0]}').currentTime = 50; await sleep(800); $('cRadio').click(); return 1`);
      playing([], 'with the radio off');
      eq(js(`return [$('cRadio').getAttribute('aria-pressed'), $('cNext').disabled]`), ['false', true], '[pressed, next disabled]');
      js(`$('cRadio').click(); return 1`); playing([SONGS[0]], 'on again');
      const t = js(`return song('${SONGS[0]}').currentTime`); yes(t > 49 && t < 80, `it goes on at ${t.toFixed(0)} s`);
      noErrors();
    });
    test('beside the cart with the radio left on: the same song, lower and muffled', () => {
      cartScene({d: 36}); radioOn(); const clean = radioHeard();
      ride(true);
      eq(js(`return songs()`), [SONGS[0]], 'songs'); const near = radioHeard(), what = `in the cart ${JSON.stringify(clean)}, beside it ${JSON.stringify(near)}`;
      if (process.env.SHOW) console.log('       ' + what);
      yes(near.db <= clean.db - 3 && near.db >= clean.db - 13, 'how loud: ' + what);
      yes(near.hi <= clean.hi - 10, 'over 2.5 kHz: ' + what);
      noErrors();
    });
    test('across the green from the cart: much fainter, still there', () => {
      const s = baseRound(1), c = s.ct, g = js(`const f = obj('bandera').position; return {x: f.x, y: f.z}`), a = Math.atan2(g.y - c.y, g.x - c.x);
      s.ct = {x: g.x - Math.cos(a) * 80, y: g.y - Math.sin(a) * 80, a}; Object.assign(s.players[0], {x: g.x, y: g.y, k: 1}); s.phase = 'wait'; inject(s);
      until(`!$('cartw').hidden`, 60000); radioOn(); const clean = radioHeard(); ride(false);
      const d = js(`const s = snap(), p = s.players[0]; return Math.hypot(p.x - s.ct.x, p.y - s.ct.y)`), far = radioHeard(), what = `${d.toFixed(0)} yd away ${JSON.stringify(far)}, in the cart ${JSON.stringify(clean)}`;
      if (process.env.SHOW) console.log('       ' + what);
      /* the cart stops 38 or 45 yd away, as the frames fall: the farther, the fainter */
      yes(d > 34 && far.db <= clean.db - (d - 12) * .4 && far.db > -66, what);
      noErrors();
    });
    test('to the menu with the radio on: it stops and the soundtrack comes in', () => {
      cartScene(); radioOn();
      js(`$('bCard').click(); await waitFor(() => screen() === 'mCard'); await sleep(900); $('cMenu').click(); await sleep(200); $('cMenu').click(); await waitFor(() => screen() === 'mMenu'); return 1`);
      playing([MENU], 'on the menu');
      noErrors();
    });
    test('the radio without the audio files says there is no music', () => {
      PAGE = PHONE + '&noaudio=1';
      try {
        cartScene(); js(`$('cRadio').click(); return 1`);
        until(`/Sin música/.test($('toast').textContent)`, 10000);
        eq(js(`return [songs(), $('cNext').disabled]`), [[], true], '[songs, next disabled]');
        noErrors();
      } finally { PAGE = PHONE }
    });

    test('without the audio files: silent and without errors', () => {
      fresh(PHONE + '&noaudio=1');
      js(`${noIntro} await waitFor(() => screen() === 'mHome'); $('hGuest').click(); await sleep(1500); return 1`);
      eq(js(`return [songs(), loops()]`), [[], []], '[songs, weather]');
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
