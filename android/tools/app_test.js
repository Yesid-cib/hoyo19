#!/usr/bin/env node
/* Tests the page side of the Android app (www-src/app.js and the back hook) in a real browser.
   It builds the bundle, serves it with a fake phone bridge (window.H19), drives agent-browser and checks.
   Run: node android/tools/app_test.js */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-apptest-' + process.pid, KEY = 'hoyo19-app-ronda';
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};
const DOOR = 'const hot=window.claude?.hot;';   // where the game's own names are at hand: from there the tests learn where the ball is on the screen

/* test-only, before app.js: the fake phone, page errors, the game's AudioContexts and its snapshot function */
const PRELUDE = `<script>
(() => {
  const q = new URLSearchParams(location.search);
  /* the letter with the news has been read, but with ?carta */
  if (!q.has('carta')) try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }
  window.__errs = [];
  addEventListener('error', e => __errs.push(String(e.message)));
  addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  window.__calls = [];
  window.__saveOk = true;
  window.H19 = {
    vibrate: s => { __calls.push(['vibrate', s]) },
    saveFile: (n, d, cb) => { __calls.push(['saveFile', n, d, cb]); setTimeout(() => window.__h19Saved(cb, __saveOk, __saveOk ? '' : 'declined'), 0) },
    version: () => q.get('v') || '1.0',
  };
  window.__ctxs = [];
  const AC = window.AudioContext;
  window.AudioContext = class extends AC { constructor(...a) { super(...a); __ctxs.push(this) } };
  let real;
  Object.defineProperty(window, 'claude', {configurable: true, get: () => real, set: v => {
    real = v;
    const h = v && v.hot;
    if (h && typeof h.snapshot === 'function') { const o = h.snapshot; h.snapshot = function (fn) { window.__snapFn = fn; return o.apply(this, arguments) } }
  }});
})();
</script>`;

/* page helpers, defined in each eval */
const LIB = `
const sleep = ms => new Promise(r => setTimeout(r, ms));
const on = id => document.getElementById(id).classList.contains('on');
const snap = () => window.__snapFn ? __snapFn() : undefined;
const cv = document.getElementById('c');
const ev = (t, x, y) => cv.dispatchEvent(new PointerEvent(t, {pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: t === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true}));
/* the swing starts on the ball, as a player does it */
async function onBall() { for (let i = 0; i < 40; i++) { const b = window.__ball(); if (b) return b; await sleep(50) } throw new Error('the ball is out of the picture') }
let X0, Y0;
async function backswing() { ({x: X0, y: Y0} = await onBall()); ev('pointerdown', X0, Y0); for (let i = 1; i <= 10; i++) { await sleep(20); ev('pointermove', X0 + i * 16, Y0) } }
async function downswing() { for (let i = 1; i <= 10; i++) { await sleep(16); ev('pointermove', X0 + 160 - i * 24, Y0) } ev('pointerup', X0 - 80, Y0) }
`;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function ab(...a) {
  const t = Date.now();
  try {
    const out = execFileSync('agent-browser', ['--session', SESSION, ...a], {encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe']}).trim();
    if (process.env.AB_DEBUG) console.log(`  [ab ${Date.now() - t}ms] ${a[0]} ${a[0] === 'eval' ? '' : a.slice(1).join(' ')}`);
    return out;
  } catch (e) {
    if (process.env.AB_DEBUG) console.log(`  [ab ${Date.now() - t}ms] ${a.join(' ').slice(0, 60)} FAILED: ${String(e.stderr).trim().slice(0, 90)}`);
    throw e;
  }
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
/* a page that is up, past its opening animation */
function ready(cond, ms) { until(cond, ms); js(`if (window.__introSkip) __introSkip(); for (let i = 0; i < 100 && document.getElementById('intro'); i++) await sleep(50); return 1`) }
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) };
const yes = (v, what) => { if (!v) throw new Error(what) };
const noErrors = () => eq(js('return window.__errs'), [], 'page errors');

/* the bundle, served from its own process: agent-browser calls block this one */
function serveForever() {
  const srv = http.createServer((req, rsp) => {
    const rel = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[/\\]+/, '');
    const f = path.join(ASSETS, rel);
    if (!f.startsWith(ASSETS + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { rsp.writeHead(404); rsp.end(); return }
    let body = fs.readFileSync(f);
    if (rel === path.join('www', 'index.html')) {
      const t = body.toString('utf8');
      if (!t.includes(DOOR)) throw new Error('no place for the door in the game');
      body = Buffer.from(t.replace('<script src="js/three.min.js">', PRELUDE + '\n<script src="js/three.min.js">').replace(DOOR, 'window.__ball=()=>ballScr();' + DOOR));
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
  try { fn(); results.push([true, name]); console.log('ok   - ' + name) }
  catch (e) { results.push([false, name]); console.log('FAIL - ' + name + ': ' + String(e.stderr ? `${e.stderr}`.trim() : e.message).split('\n')[0].slice(0, 300)) }
}

async function main() {
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  const URL0 = `http://127.0.0.1:${srv.port}/www/index.html?v=1.0`;
  try {
    /* the first command launches the session's browser and its answer can time out; setting the viewport twice is harmless */
    for (let i = 0; ; i++) { try { ab('set', 'viewport', '844', '390'); break } catch (e) { if (i === 3) throw e; sleepSync(3000) } }
    ab('get', 'url');
    ab('open', URL0);
    ready(`document.querySelector('.modal.on')`);

    test('vibration goes to the phone', () => {
      eq(js(`__calls.length = 0; navigator.vibrate(18); navigator.vibrate([30, 40, 30]); return __calls.filter(c => c[0] === 'vibrate').map(c => c[1])`), ['18', '[30,40,30]'], 'bridge calls');
    });
    test('saving a file goes to the phone; cancelling rejects with declined', () => {
      const r = js(`__calls.length = 0; const d = await claude.use('downloads'); await d.save({filename: 'a.json', data: '{"x":1}'});
        __saveOk = false; let code = null; try { await d.save({filename: 'b.json', data: '{}'}) } catch (e) { code = e && e.code } __saveOk = true;
        return {calls: __calls.filter(c => c[0] === 'saveFile').map(c => [c[1], c[2]]), code}`);
      eq(r, {calls: [['a.json', '{"x":1}'], ['b.json', '{}']], code: 'declined'}, 'save');
    });
    test('insets become the HUD safe-area variables', () => {
      eq(js(`__h19Insets(30, 0, 0, 0); const s = getComputedStyle(document.getElementById('hudw')); return [s.getPropertyValue('--sl').trim(), s.getPropertyValue('--sr').trim()]`), ['30px', '0px'], 'variables');
    });
    test('back on the first screen returns false', () => {
      eq(js(`return [typeof h19Back === 'function' && h19Back(), on('mHome')]`), [false, true], '[back, home shown]');
    });
    test('back on the main menu returns false', () => {
      ab('click', '#hGuest');
      until(`document.getElementById('mMenu').classList.contains('on')`);
      eq(js(`return [h19Back(), on('mMenu')]`), [false, true], '[back, menu shown]');
    });
    test('back closes Ajustes', () => {
      ab('click', '#mSetB');
      until(`document.getElementById('mSet').classList.contains('on')`);
      eq(js(`const r = h19Back(); await sleep(100); return [r, on('mSet'), on('mMenu')]`), [true, false, true], '[back, ajustes, menu]');
    });
    test('pause suspends the game sound; resume restarts it', () => {
      const r = js(`const c = __ctxs[__ctxs.length - 1]; if (!c) return 'no AudioContext';
        if (c.state !== 'running') await c.resume(); const before = c.state;
        __h19Pause(); await sleep(300); const after = c.state; __h19Resume(); await sleep(300); return [before, after, c.state]`);
      eq(r, ['running', 'suspended', 'running'], '[before, paused, resumed]');
    });
    test('a round starts', () => {
      ab('click', '#mPlay');
      until(`document.getElementById('mStart').classList.contains('on')`);
      ab('click', '#go');
      until(`window.__snapFn && __snapFn() && __snapFn().phase === 'aim'`, 60000);
      noErrors();
    });
    test('back cancels a swing in progress', () => {
      const r = js(`const k0 = snap().players[0].k; await backswing(); const r = h19Back(); await downswing(); await sleep(300);
        const s = snap(); return [r, s.players[0].k - k0, s.phase]`);
      eq(r, [true, 0, 'aim'], '[back, strokes added, phase]');
    });
    test('back while the visor rises does nothing harmful; back lowers it', () => {
      const r = js(`document.getElementById('bVisor').click(); await sleep(30); const b = document.body.classList;
        return [b.contains('vis'), b.contains('vup'), h19Back()]`);
      eq(r, [true, false, true], '[rising, up, back]');
      until(`document.body.classList.contains('vup')`);
      eq(js(`return h19Back()`), true, 'back with the visor up');
      until(`!document.body.classList.contains('vis')`);
      noErrors();
    });
    test('back closes the notebook', () => {
      js(`document.getElementById('bCard').click()`);
      until(`document.getElementById('nb').className === 'nb open'`);
      sleepSync(900);
      eq(js(`return h19Back()`), true, 'back');
      until(`!document.getElementById('mCard').classList.contains('on')`);
    });
    let saved = null;
    test('a round left mid-way resumes after a reload, same hole and strokes', () => {
      eq(js(`await backswing(); await downswing(); await sleep(300); return snap().players[0].k`), 1, 'strokes after a real swing');
      const o = js(`__h19Pause(); __h19Resume(); return JSON.parse(localStorage.getItem('${KEY}'))`);
      eq([o.v, o.s.hi, o.s.players[0].k], ['1.0', 0, 1], 'saved [version, hole, strokes]');
      saved = o.s;
      noErrors();
      ab('reload');
      ready(`window.__snapFn && __snapFn()`, 60000);
      /* saved with the ball in the air, and saved again as the page unloads, with the ball further on: play goes on from where the
         restored ball lies, on foot, or in the cart when that is more than 30 yd (the game's WALK) from the cart of the group */
      const r = js(`const s = snap(), p = s.players[0]; return [s.hi, p.k, s.phase, !!document.querySelector('.modal.on'), Math.hypot(p.x - s.ct.x, p.y - s.ct.y) > 30]`);
      eq(r.slice(0, 4), [0, 1, r[4] ? 'cart' : 'aim', false], '[hole, strokes, phase, menu shown]');
      noErrors();
    });
    test('the round is saved every 20 s', () => {
      js(`localStorage.removeItem('${KEY}')`);
      until(`localStorage.getItem('${KEY}')`, 26000);
      eq(js(`const o = JSON.parse(localStorage.getItem('${KEY}')); return [o.v, o.s.hi]`), ['1.0', 0], '[version, hole]');
    });
    test('a round saved by another app version opens the menu', () => {
      yes(saved, 'no saved round from the earlier test');
      /* as at a real start after an update: the closing page must not save over it */
      js(`claude.hot.snapshot(null); localStorage.setItem('${KEY}', JSON.stringify({v: '0.9', s: ${JSON.stringify(saved)}}))`);
      ab('reload');
      ready(`window.__snapFn && document.querySelector('.modal.on')`, 60000);
      eq(js(`return [snap(), document.querySelector('.modal.on').id, localStorage.getItem('${KEY}')]`), [null, 'mHome', null], '[round, screen, saved]');
      noErrors();
    });
    test('a corrupt saved round opens the menu', () => {
      js(`claude.hot.snapshot(null); localStorage.setItem('${KEY}', '{oops')`);
      ab('reload');
      ready(`window.__snapFn && document.querySelector('.modal.on')`, 60000);
      eq(js(`return [snap(), document.querySelector('.modal.on').id, localStorage.getItem('${KEY}')]`), [null, 'mHome', null], '[round, screen, saved]');
      noErrors();
    });
    test('a saved round that cannot be played opens the menu, and is dropped', () => {
      js(`claude.hot.snapshot(null); localStorage.setItem('${KEY}', JSON.stringify({v: '1.0', s: {...${JSON.stringify(saved)}, players: [null]}}))`);
      ab('reload');
      ready(`window.__snapFn && document.querySelector('.modal.on')`, 60000);
      eq(js(`dispatchEvent(new Event('pagehide')); return [snap(), document.querySelector('.modal.on').id, localStorage.getItem('${KEY}')]`), [null, 'mHome', null], '[round, screen, saved]');
      noErrors();
    });
    /* the frame counter: only in a beta, over the game, never in the way of a touch */
    test('a beta shows the frame counter', () => {
      ab('open', URL0.replace('v=1.0', 'v=1.0-beta'));
      ready(`document.querySelector('.modal.on')`, 60000);
      sleepSync(2500);
      const r = js(`const e = document.getElementById('h19fps'); return e && [e.textContent, getComputedStyle(e).pointerEvents]`);
      yes(r, 'no #h19fps');
      yes(/^\d+ fps · peor \d+ ms · res \d(,\d{1,2})?$/.test(r[0]), `text: ${JSON.stringify(r[0])}`);
      eq(r[1], 'none', 'pointer-events');
      noErrors();
    });
    test('a release does not show it', () => {
      ab('open', URL0);
      ready(`document.querySelector('.modal.on')`, 60000);
      sleepSync(2500);
      eq(js(`return !!document.getElementById('h19fps')`), false, '#h19fps shown');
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
else main().catch(e => { console.error(e); process.exit(2) });
