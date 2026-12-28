#!/usr/bin/env node
/* Tests the hole 19: the two big achievements and the golden window, the three par 3s and how they are played, the gift that is opened by tapping,
   and what each of the four golden things does, in a real browser held sideways like the user's phone.
   It builds the bundle, serves it with a door into the game's own code (test-only: __ev runs a text where the game's functions are)
   and drives agent-browser.
   Run: node android/tools/hoyo19_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-h19test-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp'};
const DOOR = 'const hot=window.claude?.hot;';

/* test-only, first thing in <head>: page errors, the phone bridge, with ?coarse a touch screen as the phone reports it, with ?calm someone
   who asks for less motion, and a clock the test can drive (see cart_test.js) */
const PRELUDE = `<script>
(() => {
  const q = new URLSearchParams(location.search);
  /* the letter with the news has been read, but with ?carta */
  if (!q.has('carta')) try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }
  /* the luck of the shots: after __luck(n), always the same from there on; after __luck(0), chance again */
  const luck = Math.random; let seed = 0; window.__luck = n => { seed = n }; Math.random = () => seed ? (seed = seed * 16807 % 2147483647) / 2147483647 : luck();
  /* the day: with ?dia=2027-03-01, that one; __dia('2027-03-02') changes it. The clock goes on running */
  const D = Date; let off = 0; window.__dia = d => { off = D.parse(d + 'T10:00') - D.now() }; if (q.has('dia')) __dia(q.get('dia'));
  window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + off) } static now() { return D.now() + off } };
  window.__errs = [];
  addEventListener('error', e => __errs.push(String(e.message)));
  addEventListener('unhandledrejection', e => __errs.push('rejection: ' + String(e.reason && e.reason.message || e.reason)));
  window.H19 = {vibrate() {}, saveFile() {}, version: () => q.get('v') || '1.0'};
  const mm = matchMedia.bind(window), yes = m => ({matches: true, media: m, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}});
  window.matchMedia = m => q.has('coarse') && /pointer:\\s*coarse/.test(m) || q.has('calm') && /reduced-motion:\\s*reduce/.test(m) ? yes(m) : mm(m);
  const realRaf = window.requestAnimationFrame.bind(window);
  let queue = [], fake = false, now = 0, lastT = 0;
  window.requestAnimationFrame = cb => fake ? queue.push(cb) : realRaf(t => { if (t > lastT) lastT = t; cb(t) });
  const tick = t => { lastT = t; const q = queue; queue = []; for (const cb of q) cb(t) };
  window.__raf = {
    fake() { fake = true },
    run(hz, ms) { now = Math.max(now, lastT); const end = now + ms; while (now < end) { now += 1000 / hz; tick(now) } },
  };
})();
</script>`;

/* helpers inside the game, defined in each eval: S, CLUBS, camera and the rest of the game's own names are at hand */
const LIB = `
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(f, ms = 20000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out: ' + f); await sleep(60) } }
const screen = () => { const m = document.querySelector('.modal.on'); return m ? m.id : null };
const r1 = v => Math.round(v * 10) / 10;
/* the wind k km/h blowing at an angle (degrees) from the line of the shot: 0 behind, 180 in the face, 90 to the right */
const blow = (k, deg) => { hole().wind = {...hole().wind, k, a: S.aimA + deg * Math.PI / 180} };
/* a finger or the mouse on the game, in the stage's own coordinates */
const pt = (t, x, y, o = {}) => { const [cx, cy] = ROT ? [innerWidth - y, x] : [x, y];
  (o.on || cv).dispatchEvent(new PointerEvent(t, {pointerId: 9, pointerType: 'touch', isPrimary: true, button: 0, buttons: t === 'pointerup' ? 0 : 1, clientX: cx, clientY: cy, bubbles: true, cancelable: true})) };
/* eight clubs of the level n, as an account keeps them */
const LV = n => Array.from({length: 8}, () => [n, 0]);
/* all that a hole is, but its weather, as a number */
const form = H => { const t = JSON.stringify(H.map(h => [h.par, h.lv, h.shape, h.total, h.pts, h.pin, h.g, h.slope, h.fw, h.half, h.water, h.bunkers, h.trees, h.tf, h.ph]), (k, v) => typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v); let x = 5381; for (const c of t) x = (x * 33 ^ c.charCodeAt(0)) >>> 0; return x };
/* the holes of the round, made again: before one is built nothing has been added to it */
const course = () => { holes = []; return Array.from({length: S.n}, (_, i) => getHole(i)) };
const sky = H => H.map(h => h.wk + ' ' + h.wind.k + ' ' + Math.round(h.wind.a * 57.3)).join();
/* from the main menu to the tee, with these buttons pressed on the way: go('segC new', 'segN 18') */
const go = async (...b) => { toMenu(); $('mPlay').click(); for (const x of b) { const [s, v] = x.split(' '); $(s).querySelector('[data-v="' + v + '"]').click() } $('go').click(); await waitFor(() => !screen(), 60000) };
/* a perfect shot, always with the same luck, with the club i and the strength P, from the tee of the practice field: where it comes down (x along the line, y to its right), how high it goes and how steep it falls */
const shot = (i, P) => { const p = cur(); p.x = p.y = p.z = 0; p.k = 0; S.phase = 'aim'; S.club = i; S.aimA = 0; S.aimP = P; Object.assign(sw, {club: i, pow: P, aim: 0}); __luck(4242); launch({h: 0, e: 0, head: false, bs: P, vel: 1, over: 0}); __luck(0);
  const e = fx.ev.find(e => e.type === 'land'), Q = fx.pts, n = Q.findIndex(q => q[0] >= e.t), a = Q[n - 3], b = Q[n - 1], r = {x: e.x, y: e.y, top: Math.max(...Q.slice(0, n).map(q => q[3])), fall: Math.atan2(a[3] - b[3], Math.hypot(b[1] - a[1], b[2] - a[2])) * 180 / Math.PI}; fx = null; S.phase = 'aim'; return r };
/* a perfect shot with the club i from the tee of the practice field, without wind: where it lands, in yards; the mean of n of them. They are not training: that would raise the club */
const carry = (i, n = 5, bs = 1) => { let d = 0; const p = cur(), z = S.practice.zone; S.practice.zone = 'chip'; for (let k = 0; k < n; k++) { p.x = p.y = p.z = 0; p.k = 0; S.phase = 'aim'; S.club = i; S.aimA = 0; Object.assign(sw, {club: i, pow: bs, aim: 0}); launch({h: 0, e: 0, head: false, bs, vel: 1, over: 0}); const e = fx.ev.find(e => e.type === 'land'); d += Math.hypot(e.x, e.y) / n; fx = null } S.phase = 'aim'; S.practice.zone = z; return d };
/* the hole hi is over, with these strokes over (or under) par for each player, without playing it: what the end of a hole reads is what is written */
const over = (hi, ...d) => { fx = null; hide('mEnd'); S.hi = hi; const h = hole(); S.players.forEach((p, i) => { p.scores[hi] = h.par + d[i]; p.k = h.par + d[i]; p.done = true; p.hs[hi] = {putts: 2, pen: 0, fw: null, gir: false, dr: 0, hd: 0, out: false, cup: true} }); endHole() };
/* the ball of whoever plays ends there, after a stroke from where it is, without waiting for its flight; cup, in the hole. lay: before that, it lies at d yards from the hole on a ground sf (null, wherever), with k strokes; the first hole that has such a place */
const to = (x, y, type = 'stop') => { const p = cur(), h = hole(); if (S.phase === 'cart') cartExit(); S.phase = 'aim'; syncModels(); p.lx = p.x; p.ly = p.y; p.k++; S.shot = {club: 'Hierro 7', lie: surf(h, p.x, p.y), k: p.k, pow: 1, bs: 1, vel: 1, sx: p.x, sy: p.y, a: S.aimA, carry: null, total: null, off: null, apex: null, putt: false, head: false, tee: p.k === 1, ct: 'Limpio', ctC: 'ok', cu: 'Recto', cuC: 'ok'};
  S.phase = 'play'; fx = {pts: [[0, p.x, p.y, 0], [.01, x, y, 0]], ev: [], end: {type, x, y}, dry: {x, y}, t: 0, i: 0, e: 0, k: 1, flying: false}; update(1); S.tk++; if (S.phase === 'wait') nextTurn() };
const cup = () => to(hole().pin.x, hole().pin.y, 'cup');
const lay = (d, sf, k) => { for (let i = 0; i < S.n; i++) { const h = getHole(i); for (let j = 0; j < 72; j++) { const a = j * Math.PI / 36, x = h.pin.x + Math.cos(a) * d, y = h.pin.y + Math.sin(a) * d, s = surf(h, x, y); if (sf ? s === sf : /fairway|rough/.test(s)) { startHole(i); Object.assign(cur(), {x, y, z: 0, lx: x, ly: y, k}); return } } } throw new Error('no place at ' + d) };
/* which achievements whoever plays keeps in the phone, and which ones the box of the result says */
const mine = () => LOGROS.map(l => l[0]).filter(k => (kept().logros || {})[k] != null), told = () => LOGROS.filter(l => $('endBox').textContent.includes('Logro: ' + l[1])).map(l => l[0]);
/* a round of eighteen in Difícil for these accounts */
const hard = (o = {}) => { hideAll(); makeGame(o.names || ['Ana'], 'h19-prueba', o.n || 18, o.diff || '2', 'sol', Object.assign({accs: ['u1']}, o.o)) };
/* the hole 19 number k for clubs of the level n, ready to be played on, and what is seen of it: the first branch to each side of the line of play at s yards of the tee (99, none) */
const h19 = (k, n) => { const h = genH19(k, 4242, hlOf(n)); layLand(h); h.trees.forEach(t => t.gz = hAt(t.x, t.y)); return h };
const side = (h, s, sd) => { const q = at(h, s); let m = 99; for (const t of h.trees) { const dx = t.x - q.x, dy = t.y - q.y, al = (dx * q.nx + dy * q.ny) * sd, la = Math.abs(dx * q.ny - dy * q.nx), R = t.r * .75; if (al > 0 && la < R) m = Math.min(m, al - Math.sqrt(R * R - la * la)) } return m };
/* how deep into the branches the straight line from a to b goes, in yards; 0 if it is clear */
const through = (h, a, b) => { const L = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L; let m = 0; for (const t of h.trees) { const dx = t.x - a.x, dy = t.y - a.y, al = dx * ux + dy * uy; if (al > 0 && al < L) m = Math.max(m, t.r * .75 - Math.abs(dx * uy - dy * ux)) } return m };
const head = (h, s) => { const q = at(h, s); return Math.atan2(-q.nx, q.ny) * 180 / Math.PI };
/* the achievements of u1 as whoever has opened the hole 19 (or has made par on it) sees them, and a tap on the card of HOYO 19, away from its button */
const D19 = '2026-12-01', open19 = (o = {}) => { Object.assign(me(), {logros: {h19q: D19}, oro: null, caja: false}, o); openStats() };
const tap19 = () => document.querySelectorAll('#statBox .lgx')[1].querySelector('b').click();
/* the share, in %, of golden pixels in a part of what the game has just drawn: x and y go from 0, the upper left corner, to 1 */
const golds = (x0, x1, y0, y1) => { const gl = renderer.getContext(), W0 = gl.drawingBufferWidth, H0 = gl.drawingBufferHeight, w = Math.round((x1 - x0) * W0), h = Math.round((y1 - y0) * H0), p = new Uint8Array(w * h * 4); renderer.setRenderTarget(null); gl.readPixels(Math.round(x0 * W0), Math.round((1 - y1) * H0), w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); return goldIn(p) };
const goldIn = p => { let n = 0; for (let i = 0; i < p.length; i += 4) if (p[i] > 110 && p[i] > p[i + 1] * 1.08 && p[i + 2] < p[i + 1] * .62) n++; return n / p.length * 400 };
/* how light that part is, from 0 to 255 */
const light = (x0, x1, y0, y1) => { const gl = renderer.getContext(), W0 = gl.drawingBufferWidth, H0 = gl.drawingBufferHeight, w = Math.max(2, Math.round((x1 - x0) * W0)), h = Math.max(2, Math.round((y1 - y0) * H0)), p = new Uint8Array(w * h * 4); renderer.setRenderTarget(null); gl.readPixels(Math.round(x0 * W0), Math.round((1 - y1) * H0), w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); let s = 0; for (let i = 0; i < p.length; i += 4) s += p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11; return s / p.length * 4 };
/* the last stroke of a birdie, played for real by whoever is on turn, with the clock in our hands: 'in' rolls the putt in from the green, 'out' from outside it, and 'near' leaves it at the hole, to be given.
   The course is a new one each time: a putt that does not drop is played again from another place */
const lastPutt = async how => { const h = hole(), p = cur(), L = []; for (let d = how === 'out' ? 3 : 2; d < 40 && L.length < 12; d += .5) for (let i = 0; i < 360 && L.length < 12; i += 31) { const a = (i + d * 40) * Math.PI / 180, x = h.pin.x + Math.cos(a) * d, y = h.pin.y + Math.sin(a) * d; if (surf(h, x, y) === (how === 'out' ? 'fringe' : 'green')) L.push([x, y]) }
  for (const [x, y] of L) { if (S.phase === 'cart') cartExit(); Object.assign(p, {x, y, z: 0, lx: x, ly: y, k: h.par - (how === 'near' ? 3 : 2)}); CT.on = false; S.phase = 'aim'; setClub(PT); const G = trueLine(); let v; do v = G.next(); while (!v.done); const {a, P: f} = v.value, P = how === 'near' ? f * (1 - .75 / dPin(p)) : f;
    __luck(4); Object.assign(sw, {club: PT, pow: P, aim: a}); launch({h: 0, e: 0, head: false, bs: P, vel: 1, over: 0}); __luck(0); for (let i = 0; i < 60 && fx; i++) run(500); await waitFor(() => /hole|aim|cart/.test(S.phase), 9000); if (S.phase === 'hole') break }
  return [p.scores[S.hi] - h.par, S.phase] };
/* whoever plays has won the prize k, still in its box or already out of it. Past the welcome screen, where nobody wears their own, and with no menu left open */
const won = (k, caja) => { if (HS) { toMenu(); hideAll() } Object.assign(me(), {logros: {h19q: D19, h19: D19}, oro: k, caja}); accSave() };
/* a round with the golden thing k (null, none) in the hands of the first player */
const gold = (k, names = ['Ana'], o = {}) => { hideAll(); fx = null; won(k, false); makeGame(names, o.seed || 'oro', o.n || 3, o.diff || '1', 'sol', Object.assign({accs: ['u1', 'u2'].slice(0, names.length)}, o)); hud() };
/* a clean stroke with the club i and the strength P, always with the same luck and without wind: how far it lands, in yards. swing leaves it in the air; land takes it back */
const swing = (i, P = 1, a = S.aimA) => { hole().wind = {...hole().wind, k: 0}; S.phase = 'aim'; S.club = i; Object.assign(sw, {club: i, pow: P, aim: a}); __luck(4); launch({h: 0, e: 0, head: false, bs: P, vel: 1, over: 0}); __luck(0); return fx };
const land = (i, P) => { const p = cur(), was = JSON.stringify(p), f = swing(i, P), e = f.ev.find(e => e.type === 'land'), d = Math.hypot(e.x - p.lx, e.y - p.ly); fx = null; S.phase = 'aim'; Object.assign(p, JSON.parse(was)); return d };
/* a ball of the first player on this place of the hole, about to be played */
const drop = (x, y, k = 1) => { const p = S.players[0]; fx = null; Object.assign(p, {x, y, z: 0, lx: x, ly: y, k, done: false}); S.cur = 0; S.phase = 'aim'; CT.on = false; S.aimA = Math.atan2(hole().pin.y - y, hole().pin.x - x); return p };
/* the golden line, thought to the end */
const think = () => { let i = 0; do syncAim(); while (GLN.a == null && i++ < 4000); return GLN };
/* the gift, with the clock in our hands (it starts once the frame under way is over): some milliseconds of it, a tap, and what the phone has kept */
const clock = async () => { __raf.fake(); await sleep(120) };
const run = ms => { for (let q = 0; q < ms; q += 100) __raf.run(50, 100) }, tapG = () => $('mGift').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerId: 3, button: 0, clientX: innerWidth / 2, clientY: innerHeight / 2}));
const kept = () => JSON.parse(localStorage.getItem('hoyo19-cuenta')).users.u1;
const text = id => $(id).textContent.replace(/\\s+/g, ' ').trim();
/* what of the element e is out of the box b, and whether a finger can touch it at its middle */
const cut = (e, b) => { const r = e.getBoundingClientRect(), q = b.getBoundingClientRect(); return Math.round(Math.max(0, q.left - r.left, r.right - q.right, q.top - r.top, r.bottom - q.bottom)) };
const hit = e => { const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === e || e.contains(t)) };
`;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function ab(...a) {
  return execFileSync('timeout', ['170', 'agent-browser', '--session', SESSION, ...a], {encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe']}).trim();
}
function raw(code) { return JSON.parse(JSON.parse(ab('eval', '-b', Buffer.from(code).toString('base64')).split('\n').pop())) }
/* runs inside the game */
const js = body => raw(`window.__ev(${JSON.stringify(`(async () => { ${LIB}\nconst __r = await (async () => { ${body} })(); return JSON.stringify(__r === undefined ? null : __r) })()`)})`);
function until(cond, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    let ok = false, why = '';
    try { ok = js(`return !!(${cond})`) } catch (e) { why = `; the last answer: ${String(e.message).split('\n')[0].slice(0, 160)}` /* page loading, or an error in the helpers above */ }
    if (ok) return;
    if (Date.now() > end) throw new Error('timed out waiting for ' + cond + why);
    sleepSync(300);
  }
}
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) };
const yes = (v, what) => { if (!v) throw new Error(what) };
const r1 = v => Math.round(v * 10) / 10;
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
      let t = body.toString('utf8');
      if (!t.includes(DOOR)) throw new Error('no place for the door in the game');
      t = t.replace('<head>', '<head>\n' + PRELUDE).replace(DOOR, 'window.__ev=s=>eval(s);' + DOOR);
      if (u.searchParams.has('coarse')) t = t.replace(/@media\s*\(pointer:\s*coarse\)/g, '@media all');
      if (u.searchParams.has('calm')) t = t.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g, '@media all');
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
/* a browser that fails (it closes, or does not answer) is opened again once, and it is said so; a failure of the game is never tried again */
const BROWSER = /CDP|load state|Resource temporarily unavailable|(__raf|__ev) is not (defined|a function)/;
const size = (w, h) => ab('set', 'viewport', String(w), String(h), '1');
const viewport = () => { for (let i = 0; ; i++) { try { size(914, 411); return } catch (e) { if (i === 3) throw e; sleepSync(3000) } } };
function test(name, fn) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  if (process.env.PART) { const [k, n] = process.env.PART.split('/'); if (test.seen++ % n !== k - 1) return }
  for (let again = false; ; again = true) {
    try { fn(); results.push([true, name]); console.log('ok   - ' + name); return }
    catch (e) {
      const why = String(e.stderr ? `${e.stderr}`.trim() : e.message).split('\n')[0].slice(0, 400);
      if (again || !BROWSER.test(why)) { results.push([false, name]); console.log('FAIL - ' + name + ': ' + why); open.at = null; return }
      console.log('again - ' + name + ' (the browser failed: ' + why + ')');
      open.at = null; try { ab('close') } catch (_) { /* already gone */ }
      sleepSync(3000); viewport();
    }
  }
}
test.seen = 0;

/* a new page with nothing saved, or with what keep puts in the storage, on its first screen and past the opening animation */
function open(url, keep) {
  const store = () => raw(`(async () => { if (window.claude && claude.hot && claude.hot.snapshot) claude.hot.snapshot(null); localStorage.clear(); sessionStorage.clear(); ${keep ? `localStorage.setItem('hoyo19-cuenta', ${JSON.stringify(JSON.stringify(keep))});` : ''} return JSON.stringify(1) })()`);
  /* the empty page of a new browser has no storage */
  try { store() } catch (e) { if (keep) { ab('open', url); store() } }
  ab('open', url); open.at = null;
  until(`document.querySelector('.modal.on')`, 90000);
  js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); return 1`);
}

async function main() {
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  const BASE = `http://127.0.0.1:${srv.port}/www/index.html`, PHONE = BASE + '?coarse=1';
  /* a round of n players on the tee of the first hole, always the same course. The page is kept from one test to the next: each one starts its own round */
  const round = (n = 1, o = {}) => {
    const url = o.url || PHONE;
    if (open.at !== url) { open(url, o.keep); open.at = url }
    js(`if (grip) gripCancel(); ovG = null; if (VIS.on) { visLower(); await waitFor(() => !VIS.on) } hideAll(); Object.assign(PREF, ${JSON.stringify(o.pref || {})}); view = 'ojos';
      makeGame(${JSON.stringify(['Ana', 'Luis', 'Eva', 'Leo'].slice(0, n))}, ${JSON.stringify(o.seed || 'prueba')}, 3, '0', 'sol', {tee: '${o.tee || 'n'}'}); ${o.after || ''}
      await sleep(${o.wait || 900}); return 1`);
  };
  /* accounts as they are kept in the phone: people('Ana', {pal: LV(3)}, 'Luis') is Ana, who plays, with clubs of level 3, and Luis as in a new account */
  const LV = n => Array.from({length: 8}, () => [n, 0]);
  const people = (...a) => { const users = {}; let n = 0; for (const x of a) if (typeof x === 'string') users['u' + ++n] = {name: x}; else Object.assign(users['u' + n], x); return {v: 1, act: 'u1', users, prefs: {}, su: null} };
  const fresh = keep => { open(PHONE, keep); open.at = PHONE };
  /* the same phone, opened again another day: what it had saved is still there */
  const reopen = () => { ab('open', PHONE); open.at = null; until(`document.querySelector('.modal.on')`, 90000); js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); return 1`); open.at = PHONE };
  try {
    viewport();
    ab('get', 'url');
    const SIZES = [[640, 360], [667, 375], [740, 360], [800, 360], [914, 411], [1024, 480]];

    /* ---- the account, the two big achievements and the golden window */
    test('an account from before has no prize; a meddled one gets none that was not won, and one won is never lost', () => {
      const D = '2026-12-01', users = {u1: {name: 'Ana', logros: {birdie: D}}, u2: {name: 'Luis', oro: 'dri', caja: false}, u3: {name: 'Eva', logros: {h19q: D, h19: D}, oro: 'corona'}, u4: {name: 'Leo', logros: {h19q: D, h19: D}, oro: 'gaf', caja: false}, u5: {name: 'Zoe', logros: {h19q: D, h19: D}, oro: 'tal', caja: true}};
      fresh({v: 1, act: 'u1', users, prefs: {}, su: null});
      const r = js(`const u = ACC.users, q = k => [u[k].oro, u[k].caja, oroOf(u[k])]; return {ana: q('u1'), luis: q('u2'), eva: [Object.keys(ORO).includes(u.u3.oro), u.u3.caja, oroOf(u.u3)], leo: q('u4'), zoe: q('u5'), nada: oroOf(null), cuatro: Object.keys(ORO).sort().join()}`);
      eq(r, {ana: [null, false, null], luis: [null, false, null], eva: [true, true, null], leo: ['gaf', false, 'gaf'], zoe: ['tal', true, null], nada: null, cuatro: 'dri,gaf,gua,tal'}, 'prizes');
      noErrors();
    });
    test('the third birdie of a round of eighteen in Difícil unlocks «19 hoyos?», at once; an eagle is one of them', () => {
      fresh(people('Ana'));
      const r = js(`hard(); const out = []; [-1, 0, -2, 1, -1, -1].forEach((d, i) => { over(i, d); out.push([!!me().logros.h19q, $('mOro').classList.contains('on')]); if (i === 4) { out.t = text('oroBox'); $('oroGo').click() } }); return {out: [...out], t: out.t, end: $('mEnd').classList.contains('on')}`);
      eq(r.out, [[false, false], [false, false], [false, false], [false, false], [true, true], [true, false]], 'when');
      yes(/19 hoyos\?/.test(r.t) && /hoyo 19/i.test(r.t) && /logros/i.test(r.t), 'what the window says: ' + r.t); yes(r.end, 'the result of the hole is behind it'); noErrors();
    });
    test('played from the menu, on a new course of eighteen holes in Difícil: a putt rolled in, one given and one holed from off the green are three birdies, and at the third the golden window comes; from there, the hole 19', () => {
      fresh(people('Ana'));
      const r = js(`await go('segC new', 'segN 18', 'segD 2', 'segW var', 'segG .6'); const out = {how: [S.n, S.diff, S.wd, S.scr], H: []}; await clock();
        for (const how of ['in', 'near', 'out']) { const d = await lastPutt(how); out.H.push([how, ...d, S.hi, !!kept().logros.h19q, $('mOro').classList.contains('on')]); if (how !== 'out') { $('eNext').click(); run(300); await waitFor(() => S.phase === 'aim' && !screen()) } }
        const b = $('oroGo'); out.hit = [hit(b), b.textContent]; b.click(); out.then = [$('mOro').classList.contains('on'), screen(), $('eNext').textContent.trim()]; $('eNext').click(); run(300); out.next = [S.hi, S.phase, screen()];
        toMenu(); out.menu = $('mStatS').textContent; $('mStat').click(); document.querySelector('[data-h19="play"]').click(); run(300); out.h19 = [S.h19 > 0 && S.h19 < 4, hole().par, $('hNum').textContent, screen()]; return out`);
      eq(r.how, [18, '2', null, false], 'the round of the menu'); eq(r.H, [['in', -1, 'hole', 0, false, false], ['near', -1, 'hole', 1, false, false], ['out', -1, 'hole', 2, true, true]], '[stroke, over par, phase, hole, kept in the account, window]');
      eq([r.hit, r.then, r.next], [[true, 'Seguir la vuelta'], [false, 'mEnd', 'Hoyo 4 →'], [3, 'aim', null]], 'the window, and the round goes on'); eq([r.menu, r.h19], ['El hoyo 19 te espera', [true, 3, 'Hoyo 19', null]], 'the hole 19'); noErrors();
    });
    test('a stroke given before the first picture of the round is seen like any other', () => {
      open(PHONE + '&escena=2', people('Ana')); open.at = null;
      const r = js(`__raf.fake(); await go('segC new', 'segN 18', 'segD 2'); const ad = !!G[0].ad; S.phase = 'aim'; setClub(4); Object.assign(sw, {club: 4, pow: .8, aim: S.aimA}); launch({h: 0, e: 0, head: false, bs: .8, vel: 1, over: 0}); let bad = null; try { run(400) } catch (e) { bad = String(e.message) } await sleep(100); try { run(400) } catch (e) { bad = String(e.message) } return {ad, bad, k: cur().k}`);
      eq(r, {ad: false, bad: null, k: 1}, 'the stroke'); noErrors();
    });
    test('birdies made before the update count: a round in Difícil left half way in the version before, with three of them, opens the golden window at the end of its next hole, whatever its result', () => {
      fresh(people('Ana'));
      /* as that version leaves it with four holes played, on the way to the fifth; or on the result of the fourth, or with the whole round over */
      const old = (n, end) => js(`hideAll(); hard(); for (let i = 0; i < ${n}; i++) { const p = cur(); p.scores[i] = getHole(i).par + ([-1, 0, -1, -1][i] ?? 1); p.hs[i] = {putts: 1, pen: 0, fw: null, gir: true, dr: 0, hd: 2, out: false, cup: true, rec: 1} } ${end}; const s = JSON.parse(JSON.stringify(S)); delete s.h19; delete s.hl; for (const p of s.players) { delete p.bag; delete p.cp } return s`);
      const back = (s, ready) => { js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))}); return 1`); ab('open', PHONE); open.at = null; until(`window.S !== null && S && !S.bg && ${ready}`, 60000) };
      const WIN = `[!!(kept().logros || {}).h19q, $('mOro').classList.contains('on'), S.n, S.diff, S.hi]`, done = i => `Object.assign(cur(), {done: true, k: 4}); S.hi = ${i}`;
      back(old(4, 'startHole(4)'), `S.phase === 'aim'`); eq(js(`const a = ${WIN}; over(4, 1); return [a, ${WIN}]`), [[false, false, 18, '2', 4], [true, true, 18, '2', 4]], 'on the fifth hole, and once it is over'); noErrors();
      fresh(people('Ana')); back(old(4, done(3) + `; S.phase = 'hole'`), `S.phase === 'hole'`); eq(js(`const a = ${WIN}; $('oroGo').click(); a.push(screen(), $('eNext').textContent.trim()); return a`), [true, true, 18, '2', 3, 'mEnd', 'Hoyo 5 →'], 'left on the result of a hole: as soon as it is opened'); noErrors();
      fresh(people('Ana')); back(old(18, done(17) + `; S.recd = 1; S.phase = 'final'`), `S.phase === 'final'`); eq(js(`const a = ${WIN}; $('oroGo').click(); a.push(screen(), !!$('eNew')); return a`), [true, true, 18, '2', 17, 'mEnd', true], 'left on the final result'); noErrors(); open.at = PHONE;
    });
    test('who makes a birdie sees how many they have for «19 hoyos?» while the round counts for it; the third one of a round that does not count says what it takes', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const see = (o, ...L) => { me().logros = {}; ACC.users.u2.logros = {}; hard(o); return L.map((d, i) => { over(i, ...[].concat(d)); const e = $('endBox').querySelector('.b19'); hide('mOro'); return e ? e.textContent.trim() : null }) }, two = {names: ['Ana', 'Luis'], o: {accs: ['u1', 'u2']}};
        return {sola: see({}, -1, 0, -2, -1, -1), dos: see(two, [-1, 0], [-1, -2], [0, 0], [-1, -1], [-1, -1]), invitada: see({names: ['Eva'], o: {accs: [null]}}, -1, 0, -1, -1, -1), nueve: see({n: 9}, -1, -1, 0, -1, -1), campo: see({diff: 'mix', o: {accs: ['u1'], wd: '2027-03-01'}}, -1, -1, -1), amigos: see({diff: '1', ...two}, [-1, -1], [-1, 0], [-1, 0]), parejas: see({names: ['Ana', 'Luis'], o: {accs: ['u1', 'u2'], scr: true}}, [-1, -1], [-1, -1], [-1, -1])}`);
      const B = 'Birdies para «¿19 hoyos?»: ', no = 'pero esta vuelta no cuenta para «¿19 hoyos?»: se pide campo nuevo, 18 hoyos, Difícil y modalidad Normal.', G = ' (sin cuenta no se guarda)';
      eq(r, {sola: [B + '1 de 3.', null, B + '2 de 3.', null, null], dos: [B + 'Ana, 1 de 3.', B + 'Ana, 2 de 3; Luis, 1 de 3.', null, B + 'Luis, 2 de 3.', null], invitada: [B + '1 de 3' + G + '.', null, B + '2 de 3' + G + '.', B + '3 de 3' + G + '.', B + '3 de 3' + G + '.'],
        nueve: [null, null, null, 'Ya llevas 3 birdies, ' + no, null], campo: [null, null, 'Ya llevas 3 birdies, ' + no], amigos: [null, null, 'Ana ya lleva 3 birdies, ' + no], parejas: [null, null, 'Ana y Luis ya llevan 3 birdies, ' + no]}, 'what the result of each hole says'); noErrors();
    });
    test('it takes a whole round of eighteen, in Difícil, each one with their own ball, and three of them', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const go3 = o => { hard(o); const n = S.players.length; for (let i = 0; i < 3; i++) over(i, ...Array(n).fill(-1)); const q = !!me().logros.h19q || $('mOro').classList.contains('on'); hide('mOro'); return q };
        const two = () => { hard(); over(0, -1); over(1, -1); for (let i = 2; i < 18; i++) over(i, 0); return !!me().logros.h19q };
        return {nueve: go3({n: 9}), variada: go3({diff: 'mix'}), medio: go3({diff: '1'}), campo: go3({diff: 'mix', o: {accs: ['u1'], wd: '2027-03-01'}}), scramble: go3({names: ['Ana', 'Luis'], o: {accs: ['u1', 'u2'], scr: true}}), dos: two(), si: go3({})}`);
      eq(r, {nueve: false, variada: false, medio: false, campo: false, scramble: false, dos: false, si: true}, 'rounds'); noErrors();
    });
    test('with friends it goes to the account of whoever made them, and the window says who; a guest has nowhere to keep it', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`hard({names: ['Ana', 'Luis', 'Eva'], o: {accs: ['u1', 'u2', null]}}); over(0, 0, -1, -1); over(1, 1, -1, -1); const antes = $('mOro').classList.contains('on'); over(2, 0, -1, -1);
        return {antes, on: $('mOro').classList.contains('on'), t: text('oroBox'), ana: !!ACC.users.u1.logros.h19q, luis: !!ACC.users.u2.logros.h19q}`);
      eq([r.antes, r.on, r.ana, r.luis], [false, true, false, true], 'whose'); yes(/Luis/.test(r.t) && !/Eva|Ana/.test(r.t), 'the window: ' + r.t); noErrors();
    });
    test('the window comes once, and the back button of the phone closes it without leaving the round', () => {
      fresh(people('Ana'));
      const r = js(`hard(); for (let i = 0; i < 3; i++) over(i, -1); const a = $('mOro').classList.contains('on'), b = h19Back(), out = {a, b, oro: $('mOro').classList.contains('on'), end: $('mEnd').classList.contains('on'), ph: S.phase, n: S.n}; hide('mEnd'); endHole(); out.otra = $('mOro').classList.contains('on'); return out`);
      eq(r, {a: true, b: true, oro: false, end: true, ph: 'hole', n: 18, otra: false}, 'the window'); noErrors();
    });
    test('the achievements of a hole: each is given for what it says, at once and only once, and not for nearly doing it', () => {
      fresh(people('Ana'));
      const r = js(`const out = {}, start = () => { hideAll(); makeGame(['Ana'], 'logros', 18, 'mix', 'sol', {accs: ['u1']}) }, by = f => { for (let i = 0; i < 18; i++) if (f(getHole(i).par)) return startHole(i); throw new Error('no such hole') };
        const one = (k, nearly, doing) => { me().logros = {}; accSave(); start(); nearly(); const a = [S.phase, mine().includes(k), told().includes(k)]; start(); doing(); const b = [S.phase, mine().includes(k), told().includes(k)]; start(); doing(); out[k] = [a, b, told().includes(k)] };
        const drive = d => { by(n => n > 3); to(cur().x + d, cur().y); cup() }, wet = (w, d) => { hole().wx = WX[w]; over(0, d) };
        one('birdie', () => over(0, 0), () => over(0, -1)); one('eagle', () => over(0, -1), () => over(0, -2)); one('hio', () => { by(n => n === 3); to(hole().pin.x + 1, hole().pin.y); cup() }, () => { by(n => n === 3); cup() });
        one('chip', () => { lay(2, 'green', 2); cup() }, () => { lay(30, null, 2); cup() }); one('putt10', () => { lay(9.9, 'green', 2); cup() }, () => { lay(10.1, 'green', 2); cup() }); one('drive250', () => drive(249), () => drive(250));
        one('lluvia', () => wet('llu', 1), () => wet('tor', 0)); me().logros = {}; accSave(); start(); wet('sol', 0); out.sol = mine(); return out`);
      const G = [['hole', false, false], ['hole', true, true], false]; for (const k of ['birdie', 'eagle', 'hio', 'chip', 'putt10', 'drive250', 'lluvia']) eq(r[k], G, `${k}: [nearly, doing it: phase, kept, said], said again`); eq(r.sol, [], 'par in the sun'); noErrors();
    });
    test('the achievements of a round: each is given for what it says, when the last hole ends, and not for nearly doing it', () => {
      fresh(people('Ana'));
      const r = js(`const play = (n, D, o = {}) => { me().logros = {}; accSave(); hideAll(); makeGame(['Ana'], 'logros', n, o.diff || '1', 'sol', {accs: ['u1'], tee: o.tee || 'n'}); for (let i = 0; i < (o.upto || n); i++) over(i, D[i] ?? D[D.length - 1]); const L = ['vuelta', 'par9', 'limpia', 'dieciocho', 'dificil', 'atras'], of = A => A.filter(k => L.includes(k)).sort().join(); if (!o.upto) $('eNext').click(); const a = of(mine()), b = of(told()); return [S.phase, a, a === b] };
        return {amedias: play(3, [-1], {upto: 2}), tres: play(3, [-1]), dificil: play(3, [1], {diff: '2'}), atras: play(3, [1], {tee: 'b'}), masuno: play(9, [1, 0]), par: play(9, [1, -1, 0]), limpia: play(9, [0]), dieciocho: play(18, [1])}`);
      eq(r, {amedias: ['hole', '', true], tres: ['final', 'vuelta', true], dificil: ['final', 'dificil,vuelta', true], atras: ['final', 'atras,vuelta', true], masuno: ['final', 'vuelta', true], par: ['final', 'par9,vuelta', true], limpia: ['final', 'limpia,par9,vuelta', true], dieciocho: ['final', 'dieciocho,vuelta', true]}, '[phase, achievements, and the box says the same]'); noErrors();
    });
    test('the achievements of the challenge of the day: for making its goal, and for three and seven days in a row; a day missed starts again', () => {
      fresh(people('Ana'));
      const r = js(`const L = ['reto', 'racha3', 'racha7'], out = [], day = (d, miss) => { __dia('2027-03-' + String(d).padStart(2, '0')); hideAll(); startReto(false); over(0, S.reto.goal + (miss || 0)); out.push([d, mine().filter(k => L.includes(k)).length, told().filter(k => L.includes(k)).join()]) };
        me().logros = {}; accSave(); day(1, 1); day(1); day(2); day(3); day(5); day(6); day(7); day(8); day(9); day(10); day(11, 1); day(11); return out`);
      eq(r, [[1, 0, ''], [1, 1, 'reto'], [2, 1, ''], [3, 2, 'racha3'], [5, 2, ''], [6, 2, ''], [7, 2, ''], [8, 2, ''], [9, 2, ''], [10, 2, ''], [11, 2, ''], [11, 3, 'racha7']], '[day of March, how many, said]'); noErrors();
    });
    test('the two big achievements go before the others, larger, and say at each moment what comes next', () => {
      const D = '2026-12-01', L = {h19q: D, h19: D};
      fresh(people('Ana'));
      const r = js(`const see = (l, o, c) => { Object.assign(me(), {logros: l, oro: o, caja: c}); openStats(); const X = [...document.querySelectorAll('#statBox .lgx')], g = document.querySelector('#statBox .lg'), A = X.map(e => ({on: e.classList.contains('on'), t: e.textContent.replace(/\\s+/g, ' ').trim(), b: [...e.querySelectorAll('button')].map(b => b.textContent.trim()), w: e.offsetWidth, h: e.offsetHeight, y: e.offsetTop, c: getComputedStyle(e.querySelector('svg')).fill + (e.querySelector('.f') ? getComputedStyle(e.querySelector('.f')).fill : '')}));
          return {A, w: g.offsetWidth, h: g.offsetHeight, y: g.offsetTop, n: document.querySelectorAll('#statBox .lg').length, cnt: document.querySelector('#statBox h3 .cnt').textContent} };
        return [see({}, null, false), see({h19q: '${D}'}, null, false), see(${JSON.stringify(L)}, 'gua', true), see(${JSON.stringify(L)}, 'gua', false)]`);
      for (const q of r) { eq([q.A.length, q.n, q.cnt.replace(/^\d+ /, '')], [2, 16, 'de 18'], 'how many'); for (const a of q.A) yes(a.w > q.w * 1.3 && a.h > q.h * 1.15 && a.y < q.y, 'larger and before: ' + JSON.stringify([a.w, a.h, a.y, q.w, q.h, q.y])) }
      const [a, b, c, d] = r.map(q => q.A);
      eq(r.map(q => q.A.map(x => x.on)), [[false, false], [true, false], [true, true], [true, true]], 'unlocked');
      yes(a[0].c !== b[0].c && a[1].c !== b[1].c && a[1].c !== c[1].c, 'grey while they are closed: ' + JSON.stringify([a, b, c].map(q => q.map(x => x.c))));
      yes(/19 hoyos\?/.test(a[0].t) && /3 birdies/.test(a[0].t) && /18 hoyos/.test(a[0].t) && /Difícil/.test(a[0].t), a[0].t);
      yes(/HOYO 19/.test(a[1].t) && /par o mejor/i.test(a[1].t), a[1].t);
      eq([a, b, c, d].map(x => x[1].b), [[], ['Jugar el hoyo 19'], ['Reclamar el premio'], ['Volver a jugarlo']], 'the button of HOYO 19'); eq([a, b, c, d].map(x => x[0].b.length), [0, 0, 0, 0], 'no button in the first one');
      yes(!/guante/i.test(c[1].t), 'the prize is not given away: ' + c[1].t); yes(/Guante dorado/.test(d[1].t), d[1].t); noErrors();
    });
    test('until they are won the two new achievements are grey with a golden border; once won they are golden', () => {
      fresh(people('Ana'));
      const r = js(`const C = s => s.match(/[\\d.]+/g).slice(0, 3).map(Number), look = () => [...document.querySelectorAll('#statBox .lgx')].map(e => { const s = getComputedStyle(e), b = C(s.borderTopColor), g = C(s.backgroundColor); return (parseFloat(s.borderTopWidth) >= 2 && b[0] > 190 && b[0] > b[2] * 2.5 && b[1] > b[2] * 1.8 ? 'golden border, ' : 'no border, ') + (s.backgroundImage !== 'none' ? 'golden' : Math.max(...g) - Math.min(...g) < 14 && g[0] > 180 && g[0] < 238 ? 'grey' : 'other') });
        const out = []; openStats(); out.push(look()); open19(); out.push(look()); open19({logros: {h19q: D19, h19: D19}, oro: 'gua', caja: true}); out.push(look()); open19({logros: {h19q: D19, h19: D19}, oro: 'gua', caja: false}); out.push(look()); return out`);
      const G = 'golden border, grey', O = 'golden border, golden'; eq(r, [[G, G], [O, G], [O, O], [O, O]], '[19 hoyos?, HOYO 19] with none, with the first, with both, with the prize claimed'); noErrors();
    });
    test('the golden window and the big achievements fit on every phone, with buttons for a finger', () => {
      const D = '2026-12-01'; fresh(people('Ana')); const bad = [];
      for (const [w, h] of SIZES) { size(w, h);
        const r = js(`await sleep(250); const out = [], st = $('stage') || document.body; hard({names: ['Maximiliano 12'], o: {accs: ['u1']}}); me().logros = {}; me().name = 'Maximiliano 12'; for (let i = 0; i < 3; i++) over(i, -1); await sleep(350);
          const b = $('oroBox'), full = {getBoundingClientRect: () => ({left: 0, top: 0, right: innerWidth, bottom: innerHeight})}; if (cut(b, full)) out.push('window out ' + cut(b, full)); if (b.scrollHeight > b.clientHeight + 1) out.push('window scrolls ' + b.scrollHeight + ' of ' + b.clientHeight);
          for (const e of b.querySelectorAll('button')) { if (e.offsetHeight < 44) out.push('button ' + e.offsetHeight); if (!hit(e)) out.push('button covered: ' + e.textContent) } $('oroGo').click();
          for (const [o, c] of [[null, false], ['tal', true], ['tal', false]]) { Object.assign(me(), {logros: o ? {h19q: '${D}', h19: '${D}'} : {h19q: '${D}'}, oro: o, caja: c}); openStats(); await sleep(60);
            for (const x of document.querySelectorAll('#statBox .lgx')) { x.scrollIntoView({block: 'center'}); if (x.scrollWidth > x.clientWidth + 1) out.push('card wider ' + x.textContent.slice(0, 20)); if (cut(x, $('statBox')) > 1 ) out.push('card cut ' + cut(x, $('statBox'))); for (const e of x.querySelectorAll('button')) { if (e.offsetHeight < 44) out.push('card button ' + e.offsetHeight); if (!hit(e)) out.push('card button covered'); const g = document.createRange(); g.selectNodeContents(e); if (g.getClientRects().length > 1) out.push('in two lines: ' + e.textContent) } } }
          return out`);
        if (r.length) bad.push([w + 'x' + h, r]) }
      viewport(); eq(bad, [], 'by size'); noErrors();
    });
    test('the menu says when the hole 19 or a gift is waiting', () => {
      const D = '2026-12-01'; fresh(people('Ana'));
      const r = js(`const see = (l, o, c) => { Object.assign(me(), {logros: l, oro: o, caja: c}); toMenu(); return $('mStatS').textContent }; return [see({}, null, false), see({h19q: '${D}'}, null, false), see({h19q: '${D}', h19: '${D}'}, 'dri', true), see({h19q: '${D}', h19: '${D}'}, 'dri', false)]`);
      yes(!/19|regalo/.test(r[0]) && /hoyo 19/i.test(r[1]) && /regalo/i.test(r[2]) && !/hoyo 19|regalo/i.test(r[3]), JSON.stringify(r)); noErrors();
    });

    /* ---- the three holes, and how they are played */
    test('the three holes are par 3s that a 7 iron reaches, at sunset and with little wind, whatever the level of the clubs', () => {
      fresh(people('Ana'));
      const r = js(`const bad = []; for (const k of [1, 2, 3]) for (const n of [1, 10, 19]) { const h = h19(k, n), full = 155 * lvK(n), w = k + ' nivel ' + n + ': ';
        if (h.par !== 3 || h.wk !== 'ata' || h.i !== 18) bad.push(w + [h.par, h.wk, h.i]); if (h.wind.k > 7) bad.push(w + 'wind ' + h.wind.k); if (h.total / full < .85 || h.total / full > 1.04) bad.push(w + 'length ' + h.total + ' of ' + full);
        if (surf(h, h.pin.x, h.pin.y) !== 'green') bad.push(w + 'the flag is on the ' + surf(h, h.pin.x, h.pin.y)); const g = greenS(h, h.pin.x, h.pin.y); if (Math.hypot(...g) > .04) bad.push(w + 'the flag on a slope of ' + Math.hypot(...g).toFixed(3));
        if (surf(h, 0, 0) !== 'tee' || h.trees.some(t => Math.hypot(t.x, t.y) < t.r + 5)) bad.push(w + 'the tee is not free');
        if (form([genH19(k, 1, hlOf(n))]) !== form([genH19(k, 777, hlOf(n))])) bad.push(w + 'it is not always the same') }
        const winds = new Set([1, 2, 3, 4, 5, 6, 7, 8].map(q => genH19(1, q * 7717, 145).wind.k)); return {bad, winds: winds.size}`);
      eq(r.bad, [], 'holes'); yes(r.winds > 2, 'the wind changes: ' + r.winds); noErrors();
    });
    test('the first and the second are narrow aisles closed by enormous trees, higher than any ball', () => {
      fresh(people('Ana'));
      const r = js(`const bad = [], w19 = [], k0 = Object.assign({}, me()); for (const k of [1, 2]) for (const n of [1, 10, 19]) { const h = h19(k, n), u = lvK(n), w = k + ' nivel ' + n + ': ';
        const gap = s => side(h, s, 1) + side(h, s, -1); for (let s = 24; s < h.total - h.g.r - 22; s += 5) { let m = 99; for (let e = 0; e < 10; e++) m = Math.min(m, gap(s + e)); if (m > 17 * u + 2.5 || m < 9.5) bad.push(w + 'from ' + s + ', ' + m.toFixed(1) + ' between branches') }
        const top = Math.min(...h.trees.map(t => t.h)); if (top < 40) bad.push(w + 'a tree of ' + top); w19.push(Math.round(side(h, h.total * .5, 1) + side(h, h.total * .5, -1)));
        me().pal = LV(n); hideAll(); makeGame(['Ana'], 'x', 3, '0', 'sol', {accs: ['u1']}); holes = [h]; layLand(h); let up = 0; for (let i = 0; i < 8; i++) { const c = clubOf(i), r = simShot(h, Object.assign(strike({x: 0, y: 0, k: 0}, c, 'tee', 0, 1), {trees: [], nocup: 1})); up = Math.max(up, r.apex) }
        if (up > top * .95 - 2) bad.push(w + 'a ball goes up to ' + up.toFixed(1) + ' and a tree to ' + top.toFixed(1)) } return {bad, w19}`);
      eq(r.bad, [], 'aisles'); noErrors();
    });
    test('the first is straight, with the flag in sight between the trees, and closed all around', () => {
      fresh(people('Ana'));
      const r = js(`const bad = []; for (const n of [1, 10, 19]) { const h = h19(1, n), w = 'nivel ' + n + ': ', G = h.g; let t = 0; for (let s = 5; s < h.total; s += 5) t = Math.max(t, Math.abs(head(h, s) - head(h, 1))); if (t > 1.5) bad.push(w + 'it turns ' + t.toFixed(1));
        if (through(h, {x: 0, y: 0}, h.pin)) bad.push(w + 'branches in front of the flag'); if (h.water.length || h.bunkers.length) bad.push(w + 'it only has trees');
        for (let a = 0; a < 360; a += 6) { const c = Math.cos(a / 57.3), s = Math.sin(a / 57.3); if (c < -.9) continue; let m = 99; for (const q of h.trees) { const dx = q.x - G.x, dy = q.y - G.y, al = dx * c + dy * s, la = Math.abs(dx * s - dy * c); if (al > 0 && la < q.r * .75) m = Math.min(m, al) } if (m > G.r + 24) bad.push(w + 'open behind the green at ' + a) } } return bad`);
      eq(r, [], 'straight'); noErrors();
    });
    test('the second bends to the right, its trees hide the flag, and its green is an island', () => {
      fresh(people('Ana'));
      const r = js(`const bad = []; for (const n of [1, 10, 19]) { const h = h19(2, n), w = 'nivel ' + n + ': ', G = h.g, t = head(h, h.total - 1) - head(h, 1), d = through(h, {x: 0, y: 0}, h.pin); if (t < 22) bad.push(w + 'it turns ' + t.toFixed(1)); if (d < 2) bad.push(w + 'the flag is in sight ' + d.toFixed(1));
        const dry = []; for (let a = 0; a < 360; a += 5) { const c = Math.cos(a / 57.3), s = Math.sin(a / 57.3); let wet = 0; for (let e = 0; e < 24; e += .5) if (surf(h, G.x + c * (G.r + e), G.y + s * (G.r + e)) === 'water') wet++; if (wet < 8) dry.push(a) }
        if (dry.length > 5) bad.push(w + 'dry at ' + dry); const inn = (head(h, h.total - 1) + 180) % 360; if (dry.some(a => Math.abs((a - inn + 540) % 360 - 180) < 80)) bad.push(w + 'the way in faces the tee: ' + dry) } return bad`);
      eq(r, [], 'the bend'); noErrors();
    });
    test('the third is straight, with the yellow flag, at the back of the green, and water behind it', () => {
      fresh(people('Ana'));
      const r = js(`const bad = []; for (const n of [1, 10, 19]) { const h = h19(3, n), w = 'nivel ' + n + ': ', G = h.g, a = head(h, h.total - 1) / 57.3, c = Math.cos(a), s = Math.sin(a); let t = 0; for (let q = 5; q < h.total; q += 5) t = Math.max(t, Math.abs(head(h, q) - head(h, 1))); if (t > 6) bad.push(w + 'it turns ' + t.toFixed(1));
        if (pinCol(h) !== '#ffd23f') bad.push(w + 'the flag is ' + pinCol(h)); if (through(h, {x: 0, y: 0}, h.pin)) bad.push(w + 'branches in front of the flag');
        for (const o of [-.7, 0, .7]) { let m = 99; for (let e = 0; e < 40; e += .5) if (surf(h, G.x + c * (G.r + e) - s * o * G.r, G.y + s * (G.r + e) + c * o * G.r) === 'water') { m = e; break } if (m > 9 || m < 2.5) bad.push(w + 'behind the green, water at ' + m) }
        for (let e = 0; e < h.total - G.r; e += 2) { const q = at(h, e); if (surf(h, q.x, q.y) === 'water') bad.push(w + 'water on the way at ' + e) } } return bad`);
      eq(r, [], 'the third'); noErrors();
    });
    test('it is played by pressing HOYO 19 among the achievements, and only by whoever has opened it', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`openStats(); tap19(); const no = [screen(), !!(S && S.h19)]; open19(); tap19(); await waitFor(() => !screen()); const p = S.players, a = [S.h19 >= 1 && S.h19 <= 3, S.n, p.length, p[0].name, S.accs, !!p[0].cad, S.phase, S.bg || false, hole().i, S.rules];
        open19(); document.querySelector('#statBox [data-h19]').click(); await waitFor(() => !screen()); return {no, a, b: !!S.h19}`);
      eq(r, {no: ['mStats', false], a: [true, 1, 1, 'Ana', ['u1'], false, 'aim', false, 18, {mull: 0, dado: 0, net: false}], b: true}, 'the way in'); noErrors();
    });
    test('each time it is one of the three, by chance, and no round of the menu ever has it', () => {
      fresh(people('Ana'));
      const r = js(`const seen = new Set(); let n = 0; __luck(99); while (seen.size < 3 && n++ < 25) { open19(); tap19(); await waitFor(() => !screen()); seen.add(S.h19) } __luck(0); const c = [...seen].sort(); await go('segC new', 'segN 18', 'segD 2'); return {c, menu: [S.h19 || null, S.n, course().filter(h => h.i > 17).length]}`);
      eq(r, {c: [1, 2, 3], menu: [null, 18, 0]}, 'which'); noErrors();
    });
    test('on the screen, on the card and on the flag it is the hole 19, and the card does not say where the flag is', () => {
      fresh(people('Ana'));
      const r = js(`const out = []; for (const k of [1, 2, 3]) { hideAll(); makeGame(['Ana'], 'h19-x' + k, 1, '2', 'sol', {accs: ['u1'], h19: k, hl: hlOf(10)}); hud(); await sleep(500); openNB(); await waitFor(() => NB.open && !NB.busy); const m = $('nbMap'), pic = () => { NB.mk = ''; nbMap(); return m.toDataURL() }, a = pic(), q = hole().pin; hole().pin = {x: hole().g.x - 3, y: hole().g.y + 4}; const b = pic(); hole().pin = q;
          out.push([text('hNum'), text('hGoal'), $('hGoal').hidden, /1 de 1/.test(document.body.innerText), text('mCard').includes('Hoyo 19'), /Bandera/.test(text('nbMh')), $('nbMh').querySelector('b').textContent, a === b, flag.material.uniforms.uMap.value === flagTex(pinCol(hole()), '19')]); await closeNB() } return out`);
      for (const q of r) eq(q, ['Hoyo 19', 'Objetivo: par o mejor', false, false, true, false, '19', true, true], 'what is said'); noErrors();
    });
    test('par or better unlocks HOYO 19: the prize is drawn and kept in its box, and the window leads to the achievements', () => {
      fresh(people('Ana'));
      const r = js(`open19(); tap19(); await waitFor(() => !screen()); const st = JSON.stringify([me().st, me().hist, me().retos, me().pal]); over(0, 0); const u = me(), a = [u.logros.h19 != null, Object.keys(ORO).includes(u.oro), u.caja, oroOf(u), $('mOro').classList.contains('on')], t = text('oroBox'), kept = JSON.parse(localStorage.getItem('hoyo19-cuenta')).users.u1; $('oroGo').click(); await sleep(200);
        const c = document.querySelectorAll('#statBox .lgx')[1], q = c.getBoundingClientRect(); return {a, t, kept: [kept.oro === u.oro, kept.caja], scr: screen(), oro: $('mOro').classList.contains('on'), see: q.top >= 0 && q.bottom <= innerHeight, b: c.querySelector('button').textContent, same: st === JSON.stringify([me().st, me().hist, me().retos, me().pal])}`);
      eq(r.a, [true, true, true, null, true], 'the prize'); yes(/HOYO 19/.test(r.t) && /premio/.test(r.t) && /logros/i.test(r.t) && !/guante|driver|talega|gafas/i.test(r.t), 'the window: ' + r.t);
      eq([r.kept, r.scr, r.oro, r.see, r.b, r.same], [[true, true], 'mStats', false, true, 'Reclamar el premio', true], '[kept, screen, window, card in sight, its button, the statistics as they were]'); noErrors();
    });
    test('over par nothing is won, and another hole 19 can be played at once; making par again gives no second prize', () => {
      fresh(people('Ana'));
      const r = js(`open19(); tap19(); await waitFor(() => !screen()); over(0, 1); const a = [me().logros.h19 == null, me().oro, $('mOro').classList.contains('on'), screen()], t = text('endBox'); const s0 = S; $('eRetry').click(); await waitFor(() => !screen()); const b = [S !== s0, S.h19 > 0, S.phase];
        open19({logros: {h19q: D19, h19: D19}, oro: 'tal', caja: false}); tap19(); await waitFor(() => !screen()); over(0, -1); const c = [me().oro, me().caja, $('mOro').classList.contains('on'), screen()], t2 = text('endBox'); $('eMenu').click(); return {a, t, b, c, t2, m: screen()}`);
      eq([r.a, r.b, r.c, r.m], [[true, null, false, 'mEnd'], [true, true, 'aim'], ['tal', false, false, 'mEnd'], 'mMenu'], 'the ends'); yes(/Bogey/.test(r.t) && /Birdie/.test(r.t2) && !/1 de 1|siguiente tee/.test(r.t + r.t2), r.t + ' | ' + r.t2); noErrors();
    });
    test('the cart finds its way to the ball in the three holes, wherever it lies, and drives to the green by itself', () => {
      fresh(people('Ana'));
      for (const k of [1, 2, 3]) {
        const r = js(`const bad = []; for (const n of [1, 10, 19]) { hideAll(); makeGame(['Ana'], 'h19-c' + n, 1, '2', 'sol', {accs: ['u1'], h19: ${k}, hl: hlOf(n)}); const h = hole(), p = cur(), hits = cartHits(h, S.ct.x, S.ct.y, S.ct.a, true); if (hits) bad.push(n + ': parked on something');
            for (const s of [.3, .55, .8, 1]) for (const sd of [-1, 0, 1]) { const q = at(h, h.total * s), d = sd * (h.half - 8), x = q.x + q.nx * d, y = q.y + q.ny * d, sf = surf(h, x, y); if (sf === 'water' || sf === 'ob') continue;
              const w = cartPath(h, S.ct, {x, y}), e = w && w[w.length - 1]; if (!e || Math.hypot(e[0] - x, e[1] - y) > (sf === 'green' ? 40 : 32)) bad.push(n + ' at ' + s + ' ' + sd + ' ' + sf + ': ' + (e ? Math.round(Math.hypot(e[0] - x, e[1] - y)) : 'no way')) } }
          hideAll(); makeGame(['Ana'], 'h19-c', 1, '2', 'sol', {accs: ['u1'], h19: ${k}, hl: hlOf(${[, 1, 10, 19][k]})}); hud(); await sleep(400); const p = cur(), h = hole(); p.x = h.g.x; p.y = h.g.y; p.k = 1; nextTurn(); hud(); return [bad, S.phase]`);
        eq(r, [[], 'cart'], `hole ${k}: [places without a way, phase]`);
        until(`CT.seated`, 60000); js(`__raf.fake(); $('cGo').click(); return 1`);
        for (let q = 0; !js(`return CT.near`); q++) { yes(q < 80, `hole ${k}: the cart does not get to the green: ` + JSON.stringify(js(`return [S.ct, CT.auto && CT.auto.i, CT.hit, text('toast')]`))); js(`__raf.run(25, 500); return 1`) }
        js(`$('cGo').click(); return 1`); eq(js(`return S.phase`), 'aim', `hole ${k}: phase out of the cart`); noErrors(); fresh(people('Ana'));
      }
    });
    test('closed half way, the phone goes on with the same hole 19', () => {
      fresh(people('Ana'));
      const a = js(`open19(); accSave(); tap19(); await waitFor(() => !screen()); const p = cur(), q = at(hole(), hole().total * .4); p.x = q.x; p.y = q.y; p.k = 1; const s = JSON.parse(JSON.stringify(S)); return {s, f: form([genH19(S.h19, S.seed, S.hl)]), w: sky([hole()]), k: S.h19}`);
      js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s: a.s}))}); return 1`); ab('open', PHONE); open.at = null; until(`window.S !== null && S && S.h19 && S.phase !== 'start'`, 60000);
      eq(js(`holes = []; const h = getHole(0); return [S.h19, form([h]), sky([h]), S.players[0].k]`), [a.k, a.f, a.w, 1], 'the hole after opening the game again'); open.at = PHONE; noErrors();
    });

    test('a round left half way in the version before, which knew nothing of all this, goes on: with its caddie, and with the golden things counting from there', () => {
      const keep = people('Ana'); Object.assign(keep.users.u1, {logros: {h19q: '2026-12-01', h19: '2026-12-01'}, oro: 'tal', caja: false}); fresh(keep);
      const s = js(`hideAll(); makeGame(['Ana'], 'oficial', 18, 'mix', 'sol', {wd: '2027-03-01', accs: ['u1'], cad: [true]}); const h = hole(), q = at(h, h.total * .4), p = cur(); Object.assign(p, {x: q.x, y: q.y, lx: q.x, ly: q.y, k: 1}); S.phase = 'aim'; const s = JSON.parse(JSON.stringify(S)); delete s.h19; delete s.hl; for (const p of s.players) { delete p.bag; delete p.cp } return s`);
      js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))}); return 1`); ab('open', PHONE); open.at = null; until(`window.S !== null && S && !S.bg && S.phase === 'aim' && S.players[0].k === 1`, 60000);
      const r = js(`await waitFor(() => CAD.on && $('cad').querySelector('svg')); const i = S.club < PT ? S.club : 4, before = auMul(i, 0); setClub(i); Object.assign(sw, {club: i, pow: .6, aim: 0}); launch({h: 0, e: 0, head: false, bs: .6, vel: 1, over: 0}); await sleep(300); const p = cur(); return {num: $('hNum').textContent, mono: !!$('cad').querySelector('[data-p="mono"]'), before, after: auMul(i, 0), k: p.k, bag: p.bag === 1 << i, d: fx ? fx.pts.every(q => q.every(Number.isFinite)) : 'no stroke'}`);
      eq(r, {num: 'Hoyo 1 de 18', mono: true, before: 1.1, after: 1, k: 2, bag: true, d: true}, 'the round, gone on with'); noErrors(); open.at = PHONE;
    });

    /* ---- the golden things, on whoever has them */
    test('the golden thing is worn as soon as it is out of its box; the wardrobe can change it for another and back, and nobody else is offered it', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const out = {}, T = k => [...document.querySelectorAll('#ropaBox [data-opt^="' + k + '-"]')], tab = k => { document.querySelector('#ropaBox [data-part="' + k + '"]').click(); return T(k) }, name = b => (b.getAttribute('aria-label') || b.textContent).trim(), on = k => T(k).filter(b => b.getAttribute('aria-pressed') === 'true').map(name);
        for (const k of ['gua', 'gaf', 'tal']) { won(k, true); const shut = outfit(0).oro || null; won(k, false); openRopa(); const worn = outfit(0).oro || null, L = tab(k), more = [L.length - ROPA[k].length, name(L[L.length - 1]), on(k)]; T(k)[1].click(); const other = [outfit(0).oro || null, me().look[k], on(k), kept().look.oro]; T(k).pop().click(); const back = outfit(0).oro || null;
          out[k] = {shut, worn, more, other, back, rest: ['gua', 'gaf', 'tal'].filter(q => q !== k).map(q => tab(q).length - ROPA[q].length)} }
        won('dri', false); openRopa(); out.dri = [outfit(0).oro, ['gua', 'gaf', 'tal'].map(q => tab(q).length - ROPA[q].length)]; toMenu(); ACC.act = 'u2'; accSave(); openRopa(); out.luis = [outfit(0).oro || null, ['gua', 'gaf', 'tal'].map(q => tab(q).length - ROPA[q].length)]; out.names = {gua: ROPA.gua[1][0], gaf: ROPA.gaf[1][0], tal: ROPA.tal[1][0]}; return out`);
      for (const [k, n] of [['gua', 'Dorado'], ['gaf', 'Doradas'], ['tal', 'Dorada']]) eq(r[k], {shut: null, worn: k, more: [1, n, [n]], other: [null, 1, [r.names[k]], false], back: k, rest: [0, 0]}, k);
      eq([r.dri, r.luis], [['dri', [0, 0, 0]], [null, [0, 0, 0]]], 'the driver, and who has nothing');
      js(`ACC.act = 'u1'; me().look.oro = false; accSave(); return 1`); reopen(); eq(js(`return [me().oro, me().look.oro, outfit(0).oro || null]`), ['dri', false, null], 'left at home, and the game opened again'); noErrors();
    });
    test('each golden thing is seen on whoever has it, and on nobody else', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const au = m => { const a = m.geometry.attributes; let n = 0; for (let i = 0; i < a.aQ.count; i++) { const k = Math.round(a.aQ.getX(i)); if (k === 14 || k === 15 || a.aP.getX(i) === 254) n++ } return n > 40 }, out = {};
        for (const k of [null, 'gua', 'dri', 'tal', 'gaf']) { hideAll(); if (k) won(k, false); makeGame(['Ana', 'Luis'], 'oro', 3, '0', 'sol', {accs: ['u1', 'u2']}); await sleep(60); out[k || 'nada'] = [0, 1].map(i => [['gua', au(G[i].body)], ['gaf', au(G[i].head)], ['tal', au(CART.bags[i])], ['dri', !!G[i].clubs[0].userData.oro]].filter(q => q[1]).map(q => q[0]).join()) }
        return out`);
      eq(r, {nada: ['', ''], gua: ['gua', ''], dri: ['dri', ''], tal: ['tal', ''], gaf: ['gaf', '']}, 'who has what'); noErrors();
    });
    test('the golden things look golden: the glove, the driver, the glasses and the bag, in the sun and in a storm', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const PX = 220, rt = new THREE.WebGLRenderTarget(PX, PX, {encoding: THREE.sRGBEncoding}), shoot = (p, t, fov) => { const c = new THREE.PerspectiveCamera(fov, 1, .03, 60); c.position.copy(p); c.lookAt(t); c.updateMatrixWorld(); scene.updateMatrixWorld(); const px = new Uint8Array(PX * PX * 4); aside(() => { renderer.setRenderTarget(rt); renderer.render(scene, c); renderer.readRenderTargetPixels(rt, 0, 0, PX, PX, px) }); return goldIn(px) };
        const V3 = (x, y, z) => new THREE.Vector3(x, y, z), out = {};
        for (const wk of ['sol', 'tor']) for (const k of ['gua', 'dri', 'gaf', 'tal']) { const q = []; for (const has of [false, true]) { hideAll(); won(k, !has); makeGame(['Ana'], 'oro', 3, '0', wk, {accs: ['u1']}); await sleep(80); const g = G[0], f = Math.atan2(U.uSun.value.z, U.uSun.value.x), ad = idleAd(g, -9, 0, f), free = {lh: V3(), rh: V3()}; hsAt(free.lh, ad, .21, .84, .05); hsAt(free.rh, ad, -.21, .84, .05); g.see(false); g.free = free; pose(g, ad, 0, hsAt(V3(), ad, 0, 1.6, 6), 0); g.free = null; g.root.visible = true;
            const at = (x, y, z) => hsAt(V3(), ad, x, y, z); let v; if (k === 'gua') v = shoot(at(.5, .95, .7), at(.21, .84, .05), 22); else if (k === 'gaf') v = shoot(at(0, 1.76, .75), at(0, 1.73, 0), 14); else if (k === 'tal') { const M = CART.g.matrixWorld; v = shoot(V3(.9, 1.5, -2.6).applyMatrix4(M), V3(.4, 1, -1.3).applyMatrix4(M), 40) }
              else { g.clubs.forEach((c, i) => c.visible = i === 0); scene.updateMatrixWorld(); const h = V3(); g.clubs[0].children[g.clubs[0].children.length - 1].getWorldPosition(h); v = shoot(h.clone().add(V3(Math.cos(f) * .35, .3, Math.sin(f) * .35)), h, 34) } q.push(v) } out[wk + ' ' + k] = q.map(r1) }
        rt.dispose(); return out`);
      for (const k in r) yes(r[k][1] > r[k][0] + 5, `${k}: golden pixels without and with it: ${r[k]} %`); noErrors();
    });
    test('the golden things compile nothing and load nothing in the middle of play', () => {
      fresh(people('Ana', 'Luis')); const bad = [];
      for (const k of ['gua', 'dri', 'gaf', 'tal']) {
        const r = js(`hideAll(); won('${k}', false); makeGame(['Ana', 'Luis'], 'oro', 3, '0', 'sol', {accs: ['u1', 'u2']}); hud(); await sleep(700); const I = renderer.info, n = () => [I.programs.length, I.memory.textures], a = n(); held.look = true; await sleep(350); held.look = false; view = 'aerea'; await sleep(300); view = 'ojos'; setClub(0); await sleep(250);
          Object.assign(sw, {club: 0, pow: 1, aim: S.aimA}); launch({h: 0, e: 0, head: false, bs: 1, vel: 1, over: 0}); await sleep(700); fx = null; const h = hole(), q = at(h, h.total * .5); S.players.forEach((p, i) => Object.assign(p, {x: q.x + i * 3, y: q.y, z: 0, k: 1})); nextTurn(); await sleep(500); const c = S.phase; S.players.forEach((p, i) => Object.assign(p, {x: h.pin.x + 5 + i, y: h.pin.y, k: 2})); S.ct.x = h.pin.x + 25; S.ct.y = h.pin.y; toBall(); await sleep(400); return {a, b: n(), c}`);
        if (r.a[0] !== r.b[0] || r.b[1] > r.a[1] + 1 || r.c !== 'cart') bad.push([k, r]);
      }
      eq(bad, [], '[programs, textures] before and after'); noErrors();
    });

    /* ---- the gift */
    test('the gift: the screen goes dark, a box falls from above and waits; five taps do not open it and the sixth does', () => {
      fresh(people('Ana'));
      const r = js(`won('dri', true); openStats(true); await clock(); tap19(); const out = {a: [screen(), GIFT.st, GIFT.n]}; run(700); out.b = [GIFT.st, light(.02, .98, .02, .98) < 60]; const y0 = GIFT.y; run(200); out.down = y0 > 1 && GIFT.y < y0; run(3000); out.c = [GIFT.st, Math.abs(GIFT.y) < .02, $('gHint').hidden, $('gBox').hidden]; out.see = [light(.42, .58, .4, .7), light(.02, .1, .05, .2)];
        for (let i = 1; i < 6; i++) { tapG(); run(500) } out.d = [GIFT.st, GIFT.n, $('gBox').hidden, kept().caja]; tapG(); out.e = [GIFT.st, kept().caja, kept().oro]; run(3500); out.f = [GIFT.st, $('gHint').hidden, $('gBox').hidden]; out.t = text('gBox'); $('gOk').click(); run(300); out.g = [screen(), GIFT.st, outfit(0).oro, document.querySelectorAll('#statBox .lgx')[1].textContent.includes('Driver dorado')]; return out`);
      eq([r.a, r.b, r.down, r.c], [['mGift', 'dark', 0], ['fall', true], true, ['wait', true, false, true]], '[at the start, dark, going down, waiting]'); yes(r.see[0] > r.see[1] + 25, 'the box is seen in the middle, on a dark background: ' + r.see);
      eq([r.d, r.e, r.f, r.g], [['wait', 5, true, true], ['open', false, 'dri'], ['show', true, false], ['mStats', null, 'dri', true]], '[after five taps, at the sixth, open, afterwards]');
      yes(/Driver dorado/.test(r.t) && /12 %/.test(r.t), r.t); noErrors();
    });
    test('left half way, or with the game closed, the gift goes on waiting and is the same; once opened there is no other', () => {
      fresh(people('Ana'));
      const a = js(`won('tal', true); openStats(true); await clock(); tap19(); run(3600); tapG(); run(300); tapG(); run(300); const n = GIFT.n, b = h19Back(); run(200); return [n, b, screen(), GIFT.st, me().oro, me().caja, document.querySelectorAll('#statBox .lgx')[1].querySelector('button').textContent]`);
      eq(a, [2, true, 'mStats', null, 'tal', true, 'Reclamar el premio'], 'back'); reopen();
      const b = js(`const q = [me().oro, me().caja]; openStats(true); await clock(); tap19(); run(3600); const n = GIFT.n; for (let i = 0; i < 6; i++) { tapG(); run(200) } run(3500); const k = [me().oro, me().caja, GIFT.st]; h19Back(); run(200); openGift(); run(200); return {q, n, k, end: [screen(), GIFT.st]}`);
      eq(b, {q: ['tal', true], n: 0, k: ['tal', false, 'show'], end: ['mStats', null]}, 'opened again'); noErrors();
    });
    test('there is no gift without a prize to claim', () => {
      fresh(people('Ana'));
      eq(js(`openGift(); const a = [screen(), GIFT.st]; me().logros = {h19q: D19}; openGift(); const b = GIFT.st; ACC.act = null; openGift(); return [a, b, GIFT.st]`), [['mHome', null], null, null], 'nothing opens'); noErrors();
    });
    test('the four prizes come out golden and with what they do, and the course is drawn as before afterwards', () => {
      fresh(people('Ana')); const bad = [];
      const r = js(`const was = () => JSON.stringify([U.uSun.value, U.uSunC.value, U.uHemiS.value, U.uHemiG.value, U.uWet.value, renderer.getClearColor(new THREE.Color()), camera.layers.mask, scene.children.length, scene.background, scene.fog && scene.fog.color]), out = {}; toMenu(); await sleep(300); await clock(); run(100); const a = was();
        for (const k in ORO) { won(k, true); openStats(true); tap19(); run(3600); for (let i = 0; i < 6; i++) { tapG(); run(160) } run(3600); out[k] = [GIFT.st, r1(golds(.05, .5, .05, .95)), text('gBox').includes(ORO[k][0]) && text('gBox').includes(ORO[k][1])]; $('gOk').click(); run(200) } toMenu(); run(200); out.same = was() === a; return out`);
      eq(r.same, true, 'light, colours and scene, after the gift'); for (const k of ['gua', 'dri', 'tal', 'gaf']) { eq([r[k][0], r[k][2]], ['show', true], k); if (r[k][1] < 4) bad.push(k + ': ' + r[k][1] + ' % of golden pixels') } eq(bad, [], 'the things'); noErrors();
    });
    test('the gift fits on every phone, with its button for a finger and nothing over it', () => {
      const bad = [];
      for (const [w, h] of SIZES) { fresh(people('Ana')); size(w, h);
        const r = js(`await sleep(300); const out = [], full = {getBoundingClientRect: () => ({left: 0, top: 0, right: innerWidth, bottom: innerHeight})}; won('gua', true); openStats(true); await clock(); tap19(); run(3600); await sleep(30); const e = $('gHint'); if (cut(e, full)) out.push('hint out ' + cut(e, full)); if (e.offsetHeight < 14) out.push('hint not seen'); const c = $('gBack'); if (cut(c, full) || c.offsetHeight < 44 || c.offsetWidth < 44 || !hit(c)) out.push('the way out'); for (let i = 0; i < 6; i++) { tapG(); run(160) } run(3600); await sleep(30);
          const b = $('gBox'), o = $('gOk'); if (cut(b, full)) out.push('text out ' + cut(b, full)); if (b.scrollHeight > b.clientHeight + 1) out.push('text scrolls'); if (o.offsetHeight < 44 || !hit(o) || cut(o, full)) out.push('button ' + o.offsetHeight + ' ' + hit(o)); return out`);
        if (r.length) bad.push([w + 'x' + h, r]) }
      viewport(); eq(bad, [], 'by size'); noErrors();
    });
    test('for who asks for less motion nothing falls, shakes or turns, and the gift opens all the same', () => {
      open(PHONE + '&calm=1', people('Ana'));
      const r = js(`won('gaf', true); openStats(true); await clock(); tap19(); run(700); const y = [GIFT.st, GIFT.y], pose = () => JSON.stringify([GIFT.g.position, GIFT.g.rotation, GIFT.box.rotation, GIFT.box.scale].map(v => v.toArray().slice(0, 3).map(r1))), a = pose(); tapG(); run(60); const b = pose(); for (let i = 0; i < 5; i++) tapG(); run(900); const s = GIFT.st, q = r1(GIFT.prize.rotation.y); run(500); return {y, still: a === b, s, turn: r1(GIFT.prize.rotation.y) !== q, t: !$('gBox').hidden}`);
      eq(r, {y: ['wait', 0], still: true, s: 'show', turn: false, t: true}, 'calm'); noErrors();
    });

    /* ---- what the golden things do */
    test('the golden driver goes 12 % further off the tee: in the stroke, in the line and in the words. Not from the grass, nor with another club, nor in other hands', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const all = () => { hole().wind = {...hole().wind, k: 0}; S.club = 0; S.aimP = 1; hud(); const e = flyPrev().end, p = cur(); return [land(0), Math.hypot(e.x - p.x, e.y - p.y), clubOf(0).max] }, tag = () => $('tClub').textContent; gold(null, ['Ana', 'Luis']); const a = all(), t0 = tag(); gold('dri', ['Ana', 'Luis']); const b = all(), t1 = tag(), iron = clubOf(4).max, wood = clubOf(1).max; S.cur = 1; const luis = clubOf(0).max; S.cur = 0; const q = at(hole(), hole().total * .4); drop(q.x, q.y); hud(); const grass = clubOf(0).max, t2 = tag(); drop(0, 0, 2); const again = clubOf(0).max; gold(null, ['Ana', 'Luis']); return {k: b.map((v, i) => Math.round(v / a[i] * 1000) / 1000), same: [luis === a[2], grass === a[2], iron === clubOf(4).max, wood === clubOf(1).max, again === b[2]], t: [t0, t1, t2], max: b[2]}`);
      for (const k of r.k) yes(Math.abs(k - 1.12) < .012, 'as many times as far: ' + r.k); eq(r.same, [true, true, true, true, true], '[another player, from the grass, an iron, the 3 wood, the tee again after out of bounds]');
      yes(r.t[1].includes('+12 %') && r.t[1].includes('máx. ' + r.max + ' yd') && !/%/.test(r.t[0] + r.t[2]), r.t); noErrors();
    });
    test('the golden bag: the first stroke of each club goes 10 % further, once a round, and a mulligan gives it back', () => {
      fresh(people('Ana'));
      const r = js(`const M = () => CLUBS.map((c, i) => clubOf(i).max), out = {}; gold(null, ['Ana'], {mull: 2}); const a = M(), d = land(4, .8); gold('tal', ['Ana'], {mull: 2}); const b = M(), e = land(4, .8); out.k = b.map((v, i) => Math.round(v / a[i] * 100)); out.fly = Math.round(e / d * 100); hud(); out.tag = $('tClub').textContent.includes('+10 %');
        const diff = () => M().map((v, i) => v > a[i] ? 1 : 0).join(''); swing(4, .8); S.phase = 'wait'; hud(); out.kept = $('tClub').textContent.includes('+10 %'); fx = null; S.phase = 'aim'; hud(); out.used = diff(); out.tag2 = $('tClub').textContent.includes('%'); out.saved = JSON.parse(JSON.stringify(S)).players[0].bag; useMull(); out.back = diff(); swing(4, .8); fx = null; S.phase = 'aim'; swing(0); fx = null; S.phase = 'aim'; out.two = diff(); startHole(1); out.next = diff(); gold('tal'); out.again = diff(); return out`);
      eq(r.k.map(v => Math.abs(v - 110) < 2 ? 110 : v), [110, 110, 110, 110, 110, 110, 110, 110, 100], 'each club, in % (the yards are whole)'); yes(Math.abs(r.fly - 110) < 2, 'the stroke, in %: ' + r.fly);
      eq([r.used, r.back, r.two, r.next, r.again], ['111101110', '111111110', '011101110', '011101110', '111111110'], '[after the 7 iron, with the mulligan, after the 7 iron and the driver, on the next hole, in another round]');
      eq([r.tag, r.kept, r.tag2, r.saved], [true, true, false, 16], 'what the words say, and what is kept with the round'); noErrors();
    });
    test('the clubs that go further are golden in the rack', () => {
      fresh(people('Ana', 'Luis'));
      eq(js(`const au = () => [...$('clubs').children].map(b => b.classList.contains('au') ? 1 : 0).join(''), out = []; gold(null, ['Ana', 'Luis']); out.push(au()); gold('dri', ['Ana', 'Luis']); out.push(au()); const q = at(hole(), hole().total * .4); drop(q.x, q.y); hud(); out.push(au()); S.cur = 1; hud(); out.push(au()); gold('tal'); out.push(au()); swing(4, .8); fx = null; S.phase = 'aim'; hud(); out.push(au()); return out`), ['000000000', '100000000', '100000000', '000000000', '111111110', '111101110'], 'nothing, driver, off the tee, the other player, bag, after the 7 iron');
      noErrors();
    });
    test('the golden glove: a ball that hits a tree ends on the fairway or on the green, further on than the tree', () => {
      fresh(people('Ana')); const bad = [], n = [0, 0];
      for (const [seed, diff] of [['arbol-1', '2'], ['arbol-2', '1'], ['arbol-3', '0'], ['arbol-4', '2']]) {
        const r = js(`gold('gua', ['Ana'], {seed: '${seed}', n: 18, diff: '${diff}'}); let hits = 0, fair = 0; const bad = []; __luck(77); for (let i = 0; i < 18; i++) { const h = getHole(i); S.hi = i; layLand(h); h.trees.forEach(t => t.gz = hAt(t.x, t.y)); const S0 = s => near(h.pts, h.cs, s.x, s.y).s;
            for (let j = 0; j < 40; j++) { const q = at(h, Math.random() * h.total * .8), p = {x: q.x, y: q.y, k: 1}, T = h.trees.filter(t => { const d = Math.hypot(t.x - q.x, t.y - q.y); return d > 25 && d < 130 }); if (!T.length || surf(h, q.x, q.y) === 'water') continue; const t = T[Math.floor(Math.random() * T.length)], a = Math.atan2(t.y - q.y, t.x - q.x), o = Object.assign(strike(p, clubOf(4), 'fairway', a, .95), {luck: 1, skip: nearTrees(h, p), wind: {x: 1, y: 1}}), s = simShot(h, o), e = s.ev.find(e => e.type === 'tree'); if (!e) continue; hits++;
              if (['fairway', 'green', 'fringe'].includes(s.end.sf) || s.end.type === 'cup') fair++; if (s.end.type !== 'stop' && s.end.type !== 'cup' || S0(s.end) < Math.min(S0(e) + 1, h.total - 14)) bad.push([i, j, s.end.type, s.end.sf, Math.round(S0(e)), Math.round(S0(s.end)), Math.round(h.total)]) } } __luck(0); return {hits, fair, bad: bad.slice(0, 4), n: bad.length}`);
        n[0] += r.hits; n[1] += r.fair; if (r.n) bad.push([seed, r.n, r.bad]) }
      eq(bad, [], '[hole, stroke, how it ended, where, yards at the tree, yards at the end, length]'); yes(n[0] > 600 && n[1] >= n[0] * .985, `on the fairway or the green, of those that hit a tree: ${n[1]} of ${n[0]}`); noErrors();
    });
    test('the golden glove: a ball that falls in the water skips over it and ends on dry land on the other side', () => {
      fresh(people('Ana')); const bad = []; let n = 0, far = 0;
      for (const [seed, diff] of [['agua-1', '2'], ['agua-2', '1'], ['agua-3', '2'], ['agua-4', '2']]) {
        const r = js(`gold('gua', ['Ana'], {seed: '${seed}', n: 18, diff: '${diff}'}); let wet = 0, far = 0; const bad = []; __luck(78); for (let i = 0; i < 18; i++) { const h = getHole(i); S.hi = i; layLand(h); h.trees.forEach(t => t.gz = hAt(t.x, t.y));
            for (const w of h.water) for (let j = 0; j < 50; j++) { const a0 = Math.random() * 6.283, d = 70 + Math.random() * 40, u = Math.random() * .8, v = Math.random() * 6.283, tx = w.x + Math.cos(v) * w.rx * u, ty = w.y + Math.sin(v) * w.ry * u; let x = tx + Math.cos(a0) * d, y = ty + Math.sin(a0) * d; const sf = surf(h, x, y); if (sf === 'water' || sf === 'ob') continue; const p = {x, y, k: 1}, c = clubOf(6), P = Math.min(1, d / c.max), o = Object.assign(strike(p, c, 'fairway', Math.atan2(ty - y, tx - x), P), {luck: 1, skip: h.trees}), s = simShot(h, o), e = s.ev.find(e => e.type === 'skip'); if (!e) { if (s.end.type === 'water') bad.push([i, 'in the water']); continue } wet++;
              if (s.end.type !== 'stop' && s.end.type !== 'cup') bad.push([i, s.end.type, s.end.sf]); let m = 0; const D = Math.hypot(s.end.x - e.x, s.end.y - e.y); for (let q = 0; q < D; q++) if (surf(h, e.x + (s.end.x - e.x) * q / D, e.y + (s.end.y - e.y) * q / D) === 'water') m++; if (m > 1) far++ } } __luck(0); return {wet, far, bad: bad.slice(0, 5), n: bad.length}`);
        n += r.wet; far += r.far; if (r.n) bad.push([seed, r.n, r.bad]) }
      eq(bad, [], 'not on dry land'); yes(n > 600 && far > n * .95, `crossed the water: ${far} of ${n}`); noErrors();
    });
    test('with the golden glove there is no penalty: the game goes on from the other side, and says why; without it, everything is as always', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const out = {}, play = async k => { gold(k, ['Ana', 'Luis'], {h19: 3, hl: hlOf(10), n: 1, diff: '2'}); const h = hole(), w = h.water[0], p = S.players[0], a = Math.atan2(h.g.y - 0, h.g.x), y = h.g.y; drop(h.g.x - 40, h.g.y); let P = .2; for (; P < 1; P += .02) { const e = simShot(h, Object.assign(strike(p, clubOf(6), 'fairway', S.aimA, P), {skip: h.trees})).end; if (e.type === 'water') break } let said = ''; const o = new MutationObserver(() => said += $('toast').textContent + '|'); o.observe($('toast'), {childList: true}); swing(6, P); const kind = [...new Set(fx.ev.map(e => e.type))].includes('skip'); for (let i = 0; i < 400 && fx; i++) update(.05); await sleep(20); o.disconnect(); return {kind, k: p.k, sf: surf(h, p.x, p.y), said: /guante/i.test(said), wet: /agua/.test(said), back: Math.hypot(p.x - h.pin.x, p.y - h.pin.y) < 40} };
        out.a = await play('gua'); out.b = await play(null); out.c = await play('gaf'); return out`);
      eq([r.a.kind, r.a.k, r.a.said, r.a.back], [true, 2, true, true], 'with it'); yes(!['water', 'ob'].includes(r.a.sf), r.a.sf);
      eq([[r.b.kind, r.b.k, r.b.said, r.b.wet], [r.c.kind, r.c.k, r.c.said, r.c.wet]], [[false, 3, false, true], [false, 3, false, true]], 'without it, and with another golden thing'); noErrors();
    });
    test('the golden glasses: following the line, with its strength, the putt drops', () => {
      fresh(people('Ana')); let n = 0, cup = 0; const miss = [];
      for (const part of [0, 1, 2]) {
        const r = js(`gold('gaf', ['Ana'], {seed: 'putts', n: 18, diff: 'mix'}); let n = 0, cup = 0; const miss = []; __luck(79); for (let i = ${part * 6}; i < ${part * 6 + 6}; i++) { S.hi = i; const h = getHole(i); layLand(h);
            for (let j = 0; j < 16; j++) { let x, y, d, m = 0; do { const a = Math.random() * 6.283; d = 1 + Math.random() * 13; x = h.pin.x + Math.cos(a) * d; y = h.pin.y + Math.sin(a) * d } while (surf(h, x, y) !== 'green' && m++ < 60); const p = drop(x, y, 2); S.club = PT; think(); n++; const G = GLN, v = Math.sqrt(2 * FR.green * (h.gsp || 1) * CLUBS[PT].max * G.P), s = simShot(h, {x, y, vx: Math.cos(G.a) * v, vy: Math.sin(G.a) * v}); if (s.end.type === 'cup') cup++; else miss.push([i, Math.round(d * 10) / 10]) } } __luck(0); return {n, cup, miss}`);
        n += r.n; cup += r.cup; miss.push(...r.miss) }
      yes(cup >= n * .98, `putts that drop: ${cup} of ${n}; not [hole, yards]: ${JSON.stringify(miss)}`); noErrors();
    });
    test('the golden line is seen on the green, with the putter in hand, by whoever has the glasses; it goes from the ball to the hole, with a dot and a mark for the strength', () => {
      fresh(people('Ana', 'Luis'));
      const r = js(`const out = {}, h0 = () => { const h = hole(); drop(h.pin.x - 6, h.pin.y + 3, 2); S.club = PT; hud() }, vis = () => { think(); syncAim(); return GLN.mesh.visible }; await sleep(50); __raf.fake(); await sleep(100); gold('gaf', ['Ana', 'Luis']); h0(); out.on = vis(); const p = cur(), h = hole(), Q = GLN.pts; out.ends = [Math.hypot(Q[0][1] - p.x, Q[0][2] - p.y) < .5, Math.hypot(Q[Q.length - 1][1] - h.pin.x, Q[Q.length - 1][2] - h.pin.y) < .3];
        const C = '#' + GLN.mesh.material.color.clone().convertLinearToSRGB().getHexString(), g = parseInt(C.slice(1, 3), 16) > 220 && parseInt(C.slice(3, 5), 16) > 150 && parseInt(C.slice(5), 16) < 90; out.gold = g; out.dot = CLINE.dot.visible;
        const D = dPin(p), dx = CLINE.dot.position.x - p.x, dy = CLINE.dot.position.z - p.y; out.dotAt = Math.abs(Math.atan2(dy, dx) - GLN.a) < .02; const col = () => aimLine.material.color.getHexString(); S.aimA = GLN.a + .3; syncAim(); const c0 = col(); S.aimA = GLN.a; syncAim(); out.turns = c0 === 'ffffff' && col() !== c0; out.pow = Math.abs(S.aimP - GLN.P) < 1e-6;
        S.club = 7; syncAim(); out.wedge = GLN.mesh.visible; S.club = PT; S.phase = 'play'; syncAim(); out.play = GLN.mesh.visible; S.phase = 'aim'; S.cur = 1; Object.assign(cur(), {x: h.pin.x + 5, y: h.pin.y, k: 2}); syncAim(); out.luis = GLN.mesh.visible; const far = at(h, h.total * .5); drop(far.x, far.y, 1); S.club = PT; for (let i = 0; i < 40; i++) syncAim(); out.far = GLN.mesh.visible; gold('gua'); h0(); for (let i = 0; i < 40; i++) syncAim(); out.glove = GLN.mesh.visible; return out`);
      eq(r, {on: true, ends: [true, true], gold: true, dot: true, dotAt: true, turns: true, pow: true, wedge: false, play: false, luis: false, far: false, glove: false}, 'the line'); noErrors();
    });
    test('the strength of the golden line is marked on the backswing of the putter, and the caddie leaves the putt to the glasses', () => {
      fresh(people('Ana'));
      const r = js(`const out = {}; for (const k of ['gaf', null]) { gold(k, ['Ana'], {cad: [true]}); const h = hole(); drop(h.pin.x - 6, h.pin.y + 3, 2); S.club = PT; hud(); await sleep(1300); if (k) think(); const P = k ? GLN.P : S.aimP, b = ballScr(); pt('pointerdown', b.x, b.y); pt('pointermove', b.x + 30, b.y); await sleep(120); const s = grip, x = s ? s.x0 + Math.sqrt(P) * s.R : 0, dpr = swc.width / W, y = s ? s.y0 - (s.pt === 'touch' ? 46 : 32) : 0, d = s ? sx.getImageData(Math.round((x - 4) * dpr), Math.round((y - 14) * dpr), Math.round(8 * dpr), Math.round(6 * dpr)).data : []; out[k || 'nada'] = [!!s, goldIn(d) > 20, CAD.txt.includes('punto amarillo') || !!((S.players[0].cs || 0) & 2)]; gripCancel(); await sleep(50) } return out`);
      eq([r.gaf.slice(0, 2), r.nada.slice(0, 2)], [[true, true], [true, false]], '[the swing has begun, there is a golden mark]'); eq(r.gaf[2], false, 'the caddie explains his dot, which is not there'); noErrors();
    });
    test('neither the challenge of the day nor the practice field knows of golden things', () => {
      fresh(people('Ana'));
      const r = js(`const out = {}; for (const k of [null, 'dri', 'tal', 'gua', 'gaf']) { hideAll(); won(k, false); startReto(false); hud(); const M = CLUBS.map((c, i) => clubOf(i).max).join(); swing(4, .5); const L = fx && S.phase; fx = null; const h = hole(); drop(h.pin.x - 4, h.pin.y, 2); S.club = PT; for (let i = 0; i < 60; i++) syncAim(); const g = GLN.mesh.visible; makePractice(['Ana'], ['u1']); hud(); out[k || 'nada'] = [M, CLUBS.map((c, i) => clubOf(i).max).join(), g, [...$('clubs').children].some(b => b.classList.contains('au')), auLuck()] } return out`);
      for (const k of ['dri', 'tal', 'gua', 'gaf']) eq(r[k], r.nada, k); eq(r.nada.slice(2), [false, false, false], 'without any'); noErrors();
    });

    /* ---- the letter with the news */
    const NEWS = PHONE + '&carta=1', letter = keep => { open.at = null; ab('open', NEWS); js(`if (window.claude && claude.hot && claude.hot.snapshot) claude.hot.snapshot(null); localStorage.clear(); ${keep ? `localStorage.setItem('hoyo19-cuenta', ${JSON.stringify(JSON.stringify(keep))});` : ''} return 1`); ab('open', NEWS); until(`document.querySelector('.modal.on')`, 90000) };
    const noIntro = () => js(`if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await sleep(250); return 1`), on = () => js(`return $('mNews').classList.contains('on')`);
    test('the first time the game is opened a letter tells all that is new, once the opening animation has gone; when it has been read it does not come back', () => {
      letter(); const early = js(`return [!!$('intro'), $('mNews').classList.contains('on')]`); if (early[0]) eq(early[1], false, 'the letter over the opening animation'); noIntro();
      const r = js(`return {on: $('mNews').classList.contains('on'), home: $('mHome').classList.contains('on'), t: text('newsBox'), top: hit($('newsOk'))}`);
      eq([r.on, r.home, r.top], [true, true, true], '[the letter, the welcome screen behind it, its button on top]');
      for (const w of [/Update Ropero/i, /Personalización/, /carrito/, /talega/, /radio/, /amigos/i, /campo/i, /ventaja/i, /hándicap/i, /nivel/i, /caddie/i, /scramble/i, /¿19 hoyos\?/, /HOYO 19/i, /dorad|de oro/i]) yes(w.test(r.t), `it says nothing of ${w}: ${r.t}`);
      eq(js(`$('newsOk').click(); await sleep(100); return [$('mNews').classList.contains('on'), screen(), localStorage.getItem('hoyo19-novedades')]`), [false, 'mHome', 'ropero'], '[the letter, the screen, what is kept]');
      js(`$('hGuest') ? $('hGuest').click() : toMenu(); await waitFor(() => screen() === 'mMenu', 9000); $('mHomeB').click(); await sleep(500); return 1`); eq(on(), false, 'again on the welcome screen');
      ab('open', NEWS); until(`document.querySelector('.modal.on')`, 90000); noIntro(); eq(on(), false, 'the next day'); noErrors();
    });
    test('closed without having read it, the letter comes again', () => { letter(people('Ana')); noIntro(); eq(on(), true, 'the first time'); ab('open', NEWS); until(`document.querySelector('.modal.on')`, 90000); noIntro(); eq(on(), true, 'the second one'); noErrors() });
    test('at the left of the letter there is a poster of the game, whole; without it, the letter takes all the room', () => {
      letter(); noIntro(); js(`await waitFor(() => $('newsImg').complete, 9000); return 1`);
      const r = js(`const i = $('newsImg'), a = i.getBoundingClientRect(), b = $('newsTxt').getBoundingClientRect(), c = $('newsBox').getBoundingClientRect(); return {n: [i.naturalWidth, i.naturalHeight], left: a.right <= b.left + 1, whole: Math.abs(a.width / a.height - i.naturalWidth / i.naturalHeight) < .02, tall: a.height / c.height, w: a.width, alt: i.alt.length > 10}`);
      yes(r.n[0] >= 600 && r.n[1] > r.n[0] * 1.3, 'the picture: ' + r.n); eq([r.left, r.whole, r.alt], [true, true, true], '[at the left, not cropped, told to who does not see it]'); yes(r.tall > .85 && r.w > 180, `as tall as the letter: ${r.tall}, ${r.w} px wide`);
      const s = js(`const e = new Promise(r => $('newsImg').addEventListener('error', () => setTimeout(r, 50))); $('newsImg').src = 'img/nada.webp'; await e; const b = $('newsTxt').getBoundingClientRect(), c = $('newsBox').getBoundingClientRect(); return [b.width / c.width > .85, getComputedStyle($('newsPic')).display]`); eq(s, [true, 'none'], '[the letter alone, the place of the picture]'); noErrors();
    });
    test('the back button of the phone and Escape close the letter, and nothing else', () => {
      letter(); noIntro(); eq(js(`const r = h19Back(); await sleep(60); return [r, $('mNews').classList.contains('on'), screen(), localStorage.getItem('hoyo19-novedades')]`), [true, false, 'mHome', 'ropero'], 'back'); eq(js(`return h19Back()`), false, 'back again: out of the game');
      letter(); noIntro(); eq(js(`dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', bubbles: true})); await sleep(60); return [$('mNews').classList.contains('on'), screen()]`), [false, 'mHome'], 'Escape'); noErrors();
    });
    test('the letter fits on every phone: the button always in sight, large enough for a finger, and what does not fit can be scrolled', () => {
      letter(); noIntro(); js(`await waitFor(() => $('newsImg').complete, 9000); return 1`); const bad = [];
      for (const [w, h] of SIZES) { size(w, h); const r = js(`await sleep(250); const st = {getBoundingClientRect: () => ({left: 0, top: 0, right: innerWidth, bottom: innerHeight})}, l = $('newsList'), b = $('newsOk'), k = b.getBoundingClientRect(), T = [...document.querySelectorAll('#newsBox h2, #newsBox p, #newsBox b, #newsBox li')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').length; l.scrollTop = 1e4; await sleep(60); const e = l.lastElementChild.getBoundingClientRect(), q = l.getBoundingClientRect(); return {box: cut($('newsBox'), st), btn: cut(b, $('newsBox')), hit: hit(b), h: Math.round(k.height), pic: cut($('newsImg'), $('newsBox')), wide: T, last: Math.round(e.bottom - q.bottom), tw: Math.round($('newsTxt').getBoundingClientRect().width)}`);
        if (r.box || r.btn || !r.hit || r.h < 40 || r.pic || r.wide || r.last > 1 || r.tw < 300) bad.push([w, h, r]) }
      viewport(); eq(bad, [], 'what does not fit'); noErrors();
    });
    test('whoever left a round half way goes on with it: the letter waits for the welcome screen', () => {
      letter(people('Ana')); noIntro(); const s = js(`hide('mNews'); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']}); hud(); return JSON.parse(JSON.stringify(S))`);
      js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))}); localStorage.removeItem('hoyo19-novedades'); return 1`); ab('open', NEWS); until(`window.S !== null && S && S.phase === 'aim'`, 60000); noIntro();
      eq(js(`await sleep(400); const a = $('mNews').classList.contains('on'); toMenu(); await sleep(300); const b = $('mNews').classList.contains('on'); $('mHomeB').click(); await sleep(400); return [a, b, $('mNews').classList.contains('on')]`), [false, false, true], '[over the round, in the menu, on the welcome screen]'); noErrors();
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
