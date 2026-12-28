#!/usr/bin/env node
/* Tests the levels of the clubs and how they are trained, the official course with its weather of the day and its stroke indexes, and the handicap,
   in a real browser held sideways like the user's phone.
   It builds the bundle, serves it with a door into the game's own code (test-only: __ev runs a text where the game's functions are)
   and drives agent-browser.
   Run: node android/tools/campo_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-campotest-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};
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

    /* ---- the level of the clubs */
    const lvK = n => .65 + .35 * (n - 1) / 9, FULL = [255, 225, 200, 180, 155, 130, 110, 80];
    test('the level of a club is its distance: 65 % of the full one at level 1, all of it at 10, 135 % at 19; the putter has none', () => {
      fresh(people('Ana'));
      const r = js(`hideAll(); makePractice(['Ana'], ['u1']); hole().wind.k = 0; const out = [];
        for (const n of [1, 5, 10, 12, 19]) { me().pal = LV(n); for (let i = 0; i < 8; i++) out.push([n, CLUBS[i].n, carry(i) / CLUBS[i].max, clubOf(i).max / CLUBS[i].max, clubOf(i).lv]) } return out`);
      eq(r.filter(([n, , fly, max, lv]) => Math.abs(fly - lvK(n)) > .025 || Math.abs(max - lvK(n)) > .01 || lv !== n).map(q => q.map(v => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)), [], 'clubs that do not fly what their level says');
      eq(js(`me().pal = LV(1); return [clubOf(PT).max, clubOf(PT).lv === undefined]`), [28, true], 'the putter'); noErrors();
    });
    test('a new account starts at level 1; one from before the levels, between 2 and 5 as its statistics say; and it is worked out only once', () => {
      const st = o => ({st: {rounds: 0, holes: 0, strokes: 0, toPar: 0, res: [0, 0, 0, 0, 0, 0], hio: 0, fw: [0, 0], gir: [0, 0], putts: [0, 0], drive: 0, longPutt: 0, chipIn: 0, best: {}, ...o}});
      fresh(people('Sin', st({holes: 4}), 'Una', st({rounds: 1, holes: 9, res: [0, 0, 2, 4, 2, 1], fw: [2, 7], gir: [1, 9]}), 'Pajaro', st({rounds: 2, holes: 18, res: [0, 1, 6, 7, 3, 1], fw: [4, 14], gir: [3, 18]}), 'Buena', st({rounds: 9, holes: 90, res: [1, 9, 40, 30, 8, 2], fw: [40, 64], gir: [45, 90]})));
      const lv = `Object.values(ACC.users).map(u => [...new Set(u.pal.map(q => q[0]))])`;
      eq(js(`return ${lv}`), [[1], [2], [3], [5]], 'levels to start with');
      eq(js(`newUser('Nueva'); return me().pal`), Array.from({length: 8}, () => [1, 0]), 'a new account');
      eq(js(`ACC.users.u2.st.rounds = 30; ACC.users.u2.st.res[1] = 9; accSave(); return JSON.parse(localStorage.getItem('hoyo19-cuenta')).users.u2.pal[0]`), [2, 0], 'saved');
      ab('open', PHONE); open.at = null; until(`document.querySelector('.modal.on')`, 90000); eq(js(`return ACC.users.u2.pal[0]`), [2, 0], 'more statistics do not raise them again'); noErrors();
    });
    test('the levels go in the exported file; an old file gets them from its statistics; damaged ones go back to where they can be', () => {
      fresh(people('Ana', {pal: [[4, 2], [1, 0], [7, 1], [1, 0], [2, 3], [1, 0], [1, 0], [19, 0]]}));
      const f = js(`let out; H19.saveFile = (n, d, cb) => { out = d; __h19Saved(cb, true) }; openStats(); $('stExp').click(); await waitFor(() => out); return JSON.parse(out).user.pal`);
      eq(f, [[4, 2], [1, 0], [7, 1], [1, 0], [2, 3], [1, 0], [1, 0], [19, 0]], 'levels in the exported file');
      const imp = u => js(`const dt = new DataTransfer(); dt.items.add(new File([JSON.stringify({app: 'hoyo19', v: 1, user: ${JSON.stringify(u)}})], 'x.json')); $('impF').files = dt.files; $('impF').dispatchEvent(new Event('change')); await waitFor(() => me() && me().name === ${JSON.stringify(u.name)}); return me().pal`);
      eq(imp({name: 'Nuevo', pal: f}), f, 'a file with levels');
      eq(imp({name: 'Viejo', st: {rounds: 6, res: [0, 3, 0, 0, 0, 0]}}).map(q => q[0]), Array(8).fill(4), 'a file from before');
      eq(imp({name: 'Roto', pal: [[25, 3], [0, -4], 'x', [3.7, 2], null, [5, 99], {}]}), [[19, 0], [1, 0], [1, 0], [4, 2], [1, 0], [5, js(`return needN(5) - 1`)], [1, 0], [1, 0]], 'a damaged one'); noErrors();
    });
    test('each player has the clubs of their own account; a guest, those of level 1; in the challenge of the day, everybody level 12', () => {
      fresh(people('Ana', {pal: LV(3)}, 'Luis', {pal: LV(7)}));
      const max = `S.players.map((_, j) => [clubOf(0, j).lv, clubOf(0, j).max])`, m = n => [n, Math.round(255 * lvK(n))];
      eq(js(`hideAll(); makeGame(['Ana', 'Luis', 'Eva'], 'prueba', 3, '0', 'sol', {accs: ['u1', 'u2', null]}); return ${max}`), [m(3), m(7), m(1)], 'in a round');
      eq(js(`return [0, 1, 2].map(j => { S.cur = j; return clubOf(0).lv })`), [3, 7, 1], 'the club in the hands is that of whoever plays');
      eq(js(`makePractice(['Ana', 'Eva'], ['u1', null]); return ${max}`), [m(3), m(1)], 'in the practice');
      eq(js(`startReto(false); return ${max}`), [m(12)], 'in the challenge');
      eq(js(`ACC.act = null; accSave(); startReto(false); return ${max}`), [m(12)], 'a guest in the challenge'); noErrors();
    });
    test('the game counts on the real distance: the club it picks, the aim, the flight it shows and what it says', () => {
      fresh(people('Ana'));
      const at120 = n => js(`me().pal = LV(${n}); hideAll(); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']}); const h = hole(), p = cur(), q = at(h, h.total - 120); h.wind.k = 0; p.x = q.x; p.y = q.y; p.k = 1; S.ct.x = p.x - 6; S.ct.y = p.y + 6; nextTurn(); await sleep(250); hud();
        return [S.club, Math.round(dPin(p)), prevDist() + clubOf(S.club).max * clubOf(S.club).roll * .6, $('tClub').textContent, S.aimP <= 1]`);
      for (const [n, club, says] of [[1, 2, 'Híbrido · nivel 1 · máx. 130 yd'], [10, 5, 'Hierro 9 · nivel 10 · máx. 130 yd'], [19, 6, 'Pitching · nivel 19 · máx. 149 yd']]) {
        const [c, d, falls, txt, ok] = at120(n); eq(c, club, `the club at ${d} yd with level ${n}`); eq(txt, says, 'what it says'); yes(ok, 'it asks for more than a full swing'); yes(Math.abs(falls - d) < 9, `level ${n}: at ${d} yd it shows a shot of ${falls.toFixed(1)}`);
      }
      noErrors();
    });
    test('the longest shot there is, a driver of level 19 past the full swing with the wind behind, is played with no surprises and lands in the practice field', () => {
      fresh(people('Ana', {pal: LV(19)}));
      const r = js(`hideAll(); makePractice(['Ana'], ['u1']); const h = hole(); h.wind = {...h.wind, k: 0}; const still = carry(0, 3, 1.05); h.wind = {...h.wind, k: 12, a: 0}; const far = carry(0, 3, 1.05); return [r1(still / 255), r1(far - still), h.len + 35 - far > 15]`);
      yes(r[0] >= 1.3 && r[0] <= 1.5, `without wind it flies ${r[0]} times the full distance`); yes(r[1] > 3 && r[1] < 40, `the wind adds ${r[1]} yd`); yes(r[2], 'it goes out of the practice field'); noErrors();
    });

    test('a club of any level flies like the full one, in small or in large: as high and falling as steep for its distance', () => {
      fresh(people('Ana')); const r = js(`hideAll(); makePractice(['Ana'], ['u1']); blow(0, 0); const out = []; for (let i = 0; i < 8; i++) { const [a, b, c] = [1, 10, 19].map(n => { me().pal = LV(n); const s = shot(i, 1); return [s.top / s.x, s.fall] }); out.push([CLUBS[i].n, a[0] / b[0], c[0] / b[0], a[1] - b[1], c[1] - b[1]]) } return out`);
      eq(r.filter(([, a, c, f, g]) => Math.abs(a - 1) > .08 || Math.abs(c - 1) > .08 || Math.abs(f) > 4 || Math.abs(g) > 4).map(q => q.map(v => typeof v === 'number' ? Math.round(v * 100) / 100 : v)), [], 'another flight [club, height at level 1 and 19 over that of level 10, more degrees at the fall]'); noErrors();
    });
    test('the wind behind never takes yards away and in the face never gives any: whatever the club, its level and the strength', () => {
      fresh(people('Ana')); const r = js(`hideAll(); makePractice(['Ana'], ['u1']); const out = []; for (const n of [1, 5, 10, 19]) { me().pal = LV(n); for (let i = 0; i < 8; i++) for (const P of [.3, .5, .75, 1]) { const p = cur(); p.x = p.y = p.z = 0; p.k = 0; S.club = i; S.aimA = 0; S.aimP = P; blow(20, 0); const a = windFx().al; blow(20, 180); const b = windFx().al; out.push([CLUBS[i].n, n, P, r1(a), r1(b), r1((a - b) / (P * clubOf(i).max) * 100)]) } } return out`);
      eq(r.filter(([, , , a, b]) => a < 0 || b > 0), [], 'the wrong way [club, level, strength, behind, in the face]');
      eq(r.filter(([, , , , , k]) => k > 28), [], 'too much of the shot, in % of its distance, between behind and in the face');
      yes(r.find(q => q[0] === 'Hierro 7' && q[1] === 1 && q[2] === 1)[3] >= 4, 'a 7 iron of level 1 with 20 km/h behind gains something that can be seen'); noErrors();
    });
    test('the ball goes where the panel says, with weak clubs, with strong ones and in soft shots', () => {
      fresh(people('Ana')); const r = js(`hideAll(); makePractice(['Ana'], ['u1']); const out = []; for (const [n, i, P] of [[1, 4, 1], [1, 0, 1], [1, 5, .5], [10, 4, .5], [19, 4, 1], [19, 6, .6]]) for (const deg of [0, 180, 90, 125]) { me().pal = LV(n); blow(0, 0); const a = shot(i, P); blow(20, deg); const b = shot(i, P), w = windFx(); out.push([CLUBS[i].n, n, P, deg, r1(w.al), r1(b.x - a.x), r1(w.la), r1(b.y - a.y)]) } return out`);
      eq(r.filter(([, , , , al, x, la, y]) => Math.abs(al - x) > 2 || Math.abs(la - y) > 1.5), [], 'elsewhere [club, level, strength, wind, along: panel and flight, to the right: panel and flight]'); noErrors();
    });

    /* ---- training */
    /* a strike with the club i on the range: what the account keeps of that club, what is said and the precision that is shown. e: the angle of the way back, in degrees */
    const TRAIN = `const hit = (o = {}, i = 4) => { S.phase = 'aim'; fx = null; S.club = i; const p = cur(); p.x = p.bx; p.y = p.by; p.z = 0; p.k = 0; Object.assign(sw, {club: i, pow: 1, aim: 0}); $('toast').replaceChildren();
        launch({h: 0, head: false, bs: 1, vel: 1, over: 0, ...o, e: (o.e || 0) * Math.PI / 180}); const u = accOf(S.cur), r = [u && u.pal[i] ? [...u.pal[i]] : null, [...$('toast').children].map(e => e.textContent).filter(t => /^Precisión/.test(t))[0] || '', S.shot.pr]; fx = null; S.phase = 'aim'; return r };`;
    const range = (names = ['Ana'], accs = ['u1']) => js(`hideAll(); makePractice(${JSON.stringify(names)}, ${JSON.stringify(accs)}); await sleep(300); return 1`);
    test('on the range every good swing counts towards the next level of the club, and a bad one takes nothing away', () => {
      fresh(people('Ana')); range();
      eq(js(`${TRAIN} return [hit(), hit({e: 6}), hit({e: -6})]`), [[[1, 1], 'Precisión 100 %: 1 de 4', 100], [[1, 2], 'Precisión 70 %: 2 de 4', 70], [[1, 3], 'Precisión 70 %: 3 de 4', 70]], 'good ones');
      eq(js(`${TRAIN} return [hit({e: 9}), hit({h: .2}), hit({h: -.2}), hit({bs: .5}), hit({vel: .5})]`), [[[1, 3], 'Precisión 55 %: se pide el 60 %', 55], [[1, 3], 'Precisión 100 %: solo cuentan los golpes limpios', 100], [[1, 3], 'Precisión 100 %: solo cuentan los golpes limpios', 100], [[1, 3], 'Precisión 100 %: lleva el palo más atrás', 100], [[1, 3], 'Precisión 100 %: baja más rápido', 100]], 'bad ones');
      eq(js(`${TRAIN} return hit({head: true})[1]`), '', 'with the head up nothing is said of it');
      eq(js(`${TRAIN} const r = hit(); return [r[0], me().pal.map(q => q[0]), JSON.parse(localStorage.getItem('hoyo19-cuenta')).users.u1.pal[4], clubOf(4).max]`), [[2, 0], [1, 1, 1, 1, 2, 1, 1, 1], [2, 0], Math.round(155 * lvK(2))], 'the fourth one raises that club, and only that one'); noErrors();
    });
    test('training a draw or a fade, what counts is the curve to its side, near the ideal one', () => {
      fresh(people('Ana')); range(); const said = r => r.map(q => q[1].replace(/ \d de \d$/, ''));
      eq(said(js(`${TRAIN} S.practice.tr = 'd'; return [hit({e: -8.6}), hit({e: -7.4}, 0), hit({e: 0}), hit({e: 8.6}), hit({e: -20})]`)), ['Precisión 100 %:', 'Precisión 100 %:', 'Precisión 57 %: esto no es un draw', 'Precisión 14 %: esto no es un draw', 'Precisión 43 %: se pide el 60 %'], 'draw');
      eq(said(js(`${TRAIN} S.practice.tr = 'f'; return [hit({e: 8.6}), hit({e: 7.4}, 0), hit({e: -8.6})]`)), ['Precisión 100 %:', 'Precisión 100 %:', 'Precisión 14 %: esto no es un fade'], 'fade'); noErrors();
    });
    test('each level asks for a little more precision than the one before, and for more good swings', () => {
      fresh(people('Ana'));
      const [p, n] = js(`const L = Array.from({length: 18}, (_, i) => i + 1); return [L.map(needP), L.map(needN)]`);
      eq([p[0], p[17], n[0], n[17]], [60, 90, 4, 12], 'first and last'); yes(p.every((v, i) => !i || v > p[i - 1]), 'precision: ' + p); yes(n.every((v, i) => !i || v >= n[i - 1]), 'swings: ' + n);
    });
    test('the new level is said when the ball stops, over the target it hits', () => {
      fresh(people('Ana', {pal: [[1, 3], ...LV(1).slice(1)]})); range();
      const r = js(`S.club = 0; S.phase = 'aim'; Object.assign(sw, {club: 0, pow: 1, aim: 0}); launch({h: 0, e: 0, head: false, bs: 1, vel: 1, over: 0}); const early = $('toast').textContent; await waitFor(() => /nivel/.test($('toast').textContent), 25000); return [early.includes('nivel'), $('toast').textContent, S.phase !== 'play']`);
      eq(r, [false, `¡Driver al nivel 2! Ahora llega a ${Math.round(255 * lvK(2))} yd`, true], '[too early, what it says, the ball has stopped]'); noErrors();
    });
    test('at level 19 there is no more; a guest trains without keeping it, and it is said; among friends the swing counts for whoever hits', () => {
      fresh(people('Ana', {pal: LV(19)}, 'Luis')); range(['Ana', 'Luis', 'Eva'], ['u1', 'u2', null]);
      eq(js(`${TRAIN} S.cur = 0; return [hit(), hit({e: 3})]`), [[[19, 0], 'Precisión 100 %', 100], [[19, 0], 'Precisión 85 %: se pide el 90 %', 85]], 'level 19');
      eq(js(`${TRAIN} S.cur = 1; return [hit(), ACC.users.u1.pal[4]]`), [[[1, 1], 'Precisión 100 %: 1 de 4', 100], [19, 0]], 'the second player');
      eq(js(`${TRAIN} S.cur = 2; return hit()`), [null, 'Precisión 100 %. Con una cuenta, el palo subiría de nivel', 100], 'a guest'); noErrors();
    });
    test('only the range trains: not the other zones, not the putter, not a round', () => {
      fresh(people('Ana')); range(); const said = what => js(`${TRAIN} ${what}; const r = hit(); return [r[1], r[2] === undefined, me().pal[4]]`);
      eq(said(`pracZone('chip')`), ['', true, [1, 0]], 'approach'); eq(said(`pracZone('sand')`), ['', true, [1, 0]], 'bunker');
      eq(said(`hideAll(); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']})`), ['', true, [1, 0]], 'a round');
      range(); eq(js(`${TRAIN} const r = hit({}, PT); return [r[1], r[2] === undefined]`), ['', true], 'the putter'); noErrors();
    });
    test('a whole swing with the finger along the line counts, and the green lane shows how far it may go: narrower with each level, to one side for the draw', () => {
      fresh(people('Ana')); range();
      /* how many pixels of green there are over and under the line where the game reads it, while the club is held */
      const lane = (n, tr) => js(`me().pal = LV(${n}); S.practice.tr = '${tr}'; S.phase = 'aim'; setClub(4); await sleep(200); const b = ballScr(); pt('pointerdown', b.x, b.y); await sleep(120); if (!grip) return null; const k = swc.width / W, R = grip.R, x = Math.round((b.x + .4 * R) * k), d = sx.getImageData(x, 0, 1, swc.height).data, g = [];
        for (let y = 0; y < swc.height; y++) if (d[y * 4 + 3] > 20 && d[y * 4 + 1] > d[y * 4] + 40) g.push(y / k - b.y); gripCancel(); await sleep(60); return [g.length / k / R * 100, g.reduce((a, v) => a + v, 0) / g.length / R * 100].map(r1)`);
      const [w1, m1] = lane(1, 'r'), [w10, m10] = lane(10, 'r'), [w18] = lane(18, 'r'), [, md] = lane(1, 'd'), [, mf] = lane(1, 'f');
      yes(w1 > 9 && w1 < 13 && w10 < w1 - 2 && w18 < w10 - 1, `width of the lane, in % of the backswing: ${[w1, w10, w18]}`); yes(Math.abs(m1) < 1 && Math.abs(m10) < 1, `straight: its middle is off the line: ${[m1, m10]}`); yes(md > 4 && mf < -4, `draw under the line and fade over it: ${[md, mf]}`);
      const r = js(`me().pal = LV(1); S.practice.tr = 'r'; S.phase = 'aim'; setClub(4); await sleep(250); const b = ballScr(), [x, y] = [b.x, b.y]; pt('pointerdown', x, y); const R = grip.R; for (let i = 1; i <= 10; i++) { await sleep(20); pt('pointermove', x + i * R * .095, y) } for (let i = 1; i <= 10; i++) { await sleep(12); pt('pointermove', x + R * (.95 - i * .14), y) } pt('pointerup', x - R * .45, y); return [me().pal[4], $('toast').textContent, S.shot.pr]`);
      eq(r, [[1, 1], '¡Golpe limpio! · Precisión 100 %: 1 de 4', 100], 'a straight swing with the finger'); noErrors();
    });
    test('the panel of the range: what is trained is chosen there, and it says what is left for the next level', () => {
      fresh(people('Ana', {pal: [[3, 2], ...LV(1).slice(1)]})); range();
      const panel = `[$('tre').hidden, [...$('tre').querySelectorAll('button')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' '), $('treS').textContent, $('treB').style.width]`;
      eq(js(`setClub(0); return ${panel}`), [false, 'Recto* Draw Fade', '2 de 5 para el nivel 4 · pide 64 %', '40%'], 'the driver');
      eq(js(`$('tre').querySelector('[data-v=f]').click(); return ${panel}`), [false, 'Recto Draw Fade*', '2 de 5 para el nivel 4 · pide 64 %', '40%'], 'the fade is chosen');
      eq(js(`setClub(PT); const a = $('tre').hidden; pracZone('chip'); hud(); return [a, $('tre').hidden]`), [true, true], 'hidden with the putter and out of the range');
      eq(js(`me().pal = LV(19); pracZone('range'); setClub(2); return ${panel}`), [false, 'Recto Draw Fade*', 'Nivel máximo', '100%'], 'at level 19');
      eq(js(`makePractice(['Eva'], [null]); setClub(2); return ${panel}`), [false, 'Recto* Draw Fade', 'Pide 60 % · sin cuenta no sube', '0%'], 'a guest');
      const bad = []; for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480]]) { size(w, h); bad.push(...js(`await sleep(250); hud(); const out = [], info = document.querySelector('#hudw .info').getBoundingClientRect(), hit = e => { const r = e.getBoundingClientRect(); return r.width && r.left < info.right && info.left < r.right && r.top < info.bottom && info.top < r.bottom };
          for (const e of [$('tL'), $('rackw'), document.querySelector('.wind'), ...document.querySelectorAll('.col .rb')]) if (hit(e)) out.push('${w}x${h}: over ' + (e.id || e.className)); for (const b of $('tre').querySelectorAll('button')) if (b.scrollWidth > b.clientWidth + 1) out.push('${w}x${h}: cut ' + b.textContent); return out`)) }
      viewport(); eq(bad, [], 'what the panel covers or cuts'); noErrors();
    });
    test('whoever leaves the practice field leaves its panel there: the challenge of the day, the course, a new one and the hole 19 look as if there had been no practice', () => {
      fresh(people('Ana', {logros: {h19q: '2026-12-01'}}));
      const r = js(`const seen = () => [...document.querySelectorAll('#hudw [id]')].filter(e => e.getClientRects().length).map(e => e.id), out = {},
          ways = {reto: () => startReto(false), campo: () => go('segC dia'), nuevo: () => go('segC new', 'segD 2', 'segN 18'), diecinueve: () => startH19()};
        for (const k in ways) { const play = async () => { toMenu(); await ways[k](); hud(); await sleep(200); return seen() }, a = await play(); hideAll(); makePractice(['Ana'], ['u1']); setClub(0); await sleep(200); const there = !$('tre').hidden, b = await play(); out[k] = [there, $('tre').hidden, b.filter(e => !a.includes(e)), a.filter(e => !b.includes(e))] } return out`);
      for (const k of ['reto', 'campo', 'nuevo', 'diecinueve']) eq(r[k], [true, true, [], []], `${k}: [the panel in the practice field, hidden in the round, what is left over, what is missing]`); noErrors();
    });

    /* ---- where the level is seen, and the forward tee */
    test('the main menu tells the average level of the clubs of whoever plays', () => {
      fresh(people('Ana', {pal: LV(3)})); const line = () => js(`toMenu(); return $('mPracS').textContent`);
      eq(line(), 'Palos de nivel 3 de 19', 'all alike'); eq(js(`me().pal[0] = [7, 0]; toMenu(); return $('mPracS').textContent`), 'Palos de nivel 3,5 de 19', 'one better');
      eq(js(`ACC.act = null; accSave(); toMenu(); return $('mPracS').textContent`), 'Sin cuenta, palos de nivel 1', 'a guest'); noErrors();
    });
    test('the practice menu lists the eight clubs of whoever hits: level, distance and what is left', () => {
      fresh(people('Ana', {pal: [[3, 2], [1, 0], [10, 6], [1, 0], [19, 0], [1, 0], [1, 0], [2, 1]]}, 'Luis'));
      const list = who => js(`hideAll(); makePractice(['Ana', 'Luis', 'Eva'], ['u1', 'u2', null]); S.cur = ${who}; openZones(); return [$('zPalN').textContent, [...$('zPal').children].map(e => [e.querySelector('b').textContent, e.querySelector('em').textContent, e.querySelector('small').textContent, e.querySelector('s').style.width].join(' '))]`);
      const yd = (max, n) => Math.round(max * (.65 + .35 * (n - 1) / 9));
      eq(list(0), ['Palos de Ana', [`Driver nivel 3 ${yd(255, 3)} yd 40%`, `Madera 3 nivel 1 ${yd(225, 1)} yd 0%`, 'Híbrido nivel 10 200 yd 75%', `Hierro 5 nivel 1 ${yd(180, 1)} yd 0%`, `Hierro 7 nivel 19 ${yd(155, 19)} yd 100%`, `Hierro 9 nivel 1 ${yd(130, 1)} yd 0%`, `Pitching nivel 1 ${yd(110, 1)} yd 0%`, `Sand wedge nivel 2 ${yd(80, 2)} yd 25%`]], 'Ana');
      eq(list(2)[0], 'Palos de Eva, sin cuenta: no suben', 'the guest'); eq(list(2)[1][0], `Driver nivel 1 ${yd(255, 1)} yd 0%`, 'the driver of the guest'); noErrors();
    });
    test('the practice menu fits, with its clubs, in every size of phone', () => {
      fresh(people('Ana', {pal: LV(19)})); const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480], [667, 375], [640, 360]]) { size(w, h); bad.push(...js(`await sleep(200); hideAll(); makePractice(['Ana'], ['u1']); openZones(); await sleep(250); const c = document.querySelector('#mZone .card'), r = c.getBoundingClientRect(), out = [];
          if (c.scrollHeight > c.clientHeight + 1) out.push('${w}x${h}: it scrolls ' + (c.scrollHeight - c.clientHeight)); if (r.top < 0 || r.bottom > innerHeight + 1) out.push('${w}x${h}: out of the screen');
          for (const e of c.querySelectorAll('b, em, small, button, p, h2')) if (e.offsetWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push('${w}x${h}: cut ' + e.textContent.slice(0, 30));
          for (const e of $('zPal').children) for (const q of e.children) { const a = e.getBoundingClientRect(), b = q.getBoundingClientRect(); if (b.left < a.left - 1 || b.right > a.right + 1 || b.bottom > a.bottom + 1) out.push('${w}x${h}: sticks out ' + q.textContent) } return out`)) }
      viewport(); eq(bad, [], 'what does not fit'); noErrors();
    });
    test('the menu of a round fits in every size of phone: four players, on the official course and on a new one, in net play or not, with the rules open or closed', () => {
      fresh(people('Ana', 'Maximiliano')); js(`toMenu(); $('mPlay').click(); $('addP').click(); document.querySelector('#plist [data-pick=u2]').click(); for (let i = 0; i < 2; i++) { $('addP').click(); const b = document.querySelector('#plist [data-pick=""]'); if (b) b.click() } return 1`);
      eq(js(`return document.querySelectorAll('#plist .pl').length`), 4, 'players'); const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480], [667, 375], [640, 360]]) { size(w, h); bad.push(...js(`await sleep(200); const m = $('mStart'), c = m.querySelector('.card'), p = m.querySelector('.rules .lsrb'), out = [];
          for (const k of ['dia', 'new']) for (const net of ['0', '1']) for (const open of [false, true]) { $('segC').querySelector('[data-v=' + k + ']').click(); $('segH').querySelector('[data-v="' + net + '"]').click(); m.querySelector('.rules').open = open; await sleep(40);
            const no = s => out.push('${w}x${h} ' + k + (net === '1' ? ', net' : '') + (open ? ', rules' : '') + ': ' + s), r = c.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight + 1) no('out of the screen');
            for (const e of open ? [c, p] : [c]) if (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1) no((e === p ? 'the rules scroll ' : 'it scrolls ') + (e.scrollHeight - e.clientHeight) + ' ' + (e.scrollWidth - e.clientWidth));
            for (const e of c.querySelectorAll('button, .note, .lbl, b')) if (e.offsetWidth && getComputedStyle(e).display !== 'inline' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) no('cut ' + e.textContent.trim().slice(0, 30)) }
          m.querySelector('.rules').open = false; return out`)) }
      viewport(); eq(bad, [], 'what does not fit'); noErrors();
    });
    test('with weak clubs the round comes with the forward tee; with good ones, the normal; and what is chosen by hand is kept', () => {
      const tee = () => js(`toMenu(); $('mPlay').click(); const on = [...$('segT').querySelectorAll('button')].find(b => b.getAttribute('aria-pressed') === 'true').textContent; return [on, S.tee, $('rSum').textContent]`);
      fresh(people('Ana', {pal: LV(1)})); eq(tee(), ['Adelantada', 'f', 'salida adelantada'], 'level 1');
      fresh(people('Ana', {pal: LV(5)})); eq(tee(), ['Normal', 'n', 'las de siempre'], 'level 5');
      eq(js(`$('segT').querySelector('[data-v=b]').click(); return 1`), 1); eq(tee(), ['Atrás', 'b', 'salida de atrás'], 'the back one, chosen by hand');
      eq(js(`me().pal = ${JSON.stringify([...Array(8)].map(() => [1, 0]))}; accSave(); return 1`), 1); eq(tee()[0], 'Atrás', 'and it stays with weak clubs');
      reopen(); eq(tee()[0], 'Atrás', 'and the next time the game is opened');
    });
    test('the normal tee chosen by hand with weak clubs is kept; the one that was only there by default is not', () => {
      const tee = () => js(`toMenu(); $('mPlay').click(); return [...$('segT').querySelectorAll('button')].find(b => b.getAttribute('aria-pressed') === 'true').textContent`), su = o => Object.assign(people('Ana', {pal: LV(1)}), {su: o});
      fresh(su({tee: 'n', n: '9'})); eq(tee(), 'Adelantada', 'the settings of an older version, never touched');
      fresh(su({tee: 'b'})); eq(tee(), 'Atrás', 'the back tee of an older version can only have been chosen');
      fresh(people('Ana', {pal: LV(1)})); js(`toMenu(); $('mPlay').click(); $('segT').querySelector('[data-v=n]').click(); return 1`); eq(tee(), 'Normal', 'the normal one, by hand'); reopen(); eq(tee(), 'Normal', 'and the next time'); noErrors();
    });
    test('the tee goes with the weakest of the group: a guest brings the forward one', () => {
      fresh(people('Ana', {pal: LV(12)})); const on = `[...$('segT').querySelectorAll('button')].find(b => b.getAttribute('aria-pressed') === 'true').textContent`;
      eq(js(`toMenu(); $('mPlay').click(); const a = ${on}; $('addP').click(); const b = ${on}; $('go').click(); await waitFor(() => !screen(), 60000); return [a, b, S.tee]`), ['Normal', 'Adelantada', 'f'], '[alone, with a guest, in the round]');
      fresh(people('Ana', {pal: LV(1)})); eq(js(`startReto(false); return S.tee`), 'n', 'the challenge of the day is for everybody from the normal one'); noErrors();
    });

    /* ---- the official course */
    test('the official course is always the same eighteen holes, whatever the day: only the weather and the wind change', () => {
      fresh(people('Ana'));
      const day = d => js(`__dia('${d}'); await go('segN 18'); const H = course(); return {form: form(H), sky: sky(H), par: H.reduce((t, h) => t + h.par, 0), noTee: H.filter(h => !h.tf).length, lv: H.map(h => h.lv).join('')}`);
      const a = day('2027-01-05'), b = day('2027-03-20'), c = day('2027-01-05');
      eq(b.form, a.form, 'the holes on another day'); eq(c, a, 'the first day again'); yes(a.sky !== b.sky, 'two days with the same weather and wind: ' + a.sky);
      eq([a.par, a.noTee], [72, 0], '[par, holes without a forward tee]');
      eq(a.lv.match(/.../g).map(q => [...q].sort().join('')), Array(6).fill('012'), 'levels of each three holes: one easy, one medium, one hard');
      /* changing how holes are made moves the official course: its records and stroke indexes would be those of another one */
      eq(a.form, 201333189, 'the official course is not the same any more'); noErrors();
    });
    test('everybody has the same weather on the same day, and each day its own', () => {
      const sky = () => js(`await go('segN 18'); return sky(course())`), days = [];
      fresh(people('Ana')); js(`__dia('2027-02-01')`); const ana = sky(); fresh(people('Luis', {pal: LV(19)}, 'Eva')); js(`__dia('2027-02-01')`); eq(sky(), ana, 'the weather in another phone');
      for (let i = 1; i <= 12; i++) days.push(js(`__dia('2027-02-${String(i).padStart(2, '0')}'); await go('segN 18'); return course().map(h => [h.wk, h.wind.k, Math.round(h.wind.a * 57.3)])`));
      yes(new Set(days.map(d => d.map(q => q[0]).join())).size >= 10, 'the weather is repeated from day to day'); yes(new Set(days.flat().map(q => q[0])).size >= 5, 'always the same few weathers');
      /* the wind turns from hole to hole, and from day to day on the same hole */
      yes(days.every(d => new Set(d.map(q => Math.round(q[2] / 45) % 8)).size >= 5), 'days when the wind comes from the same side on every hole');
      yes([0, 8, 17].every(i => new Set(days.map(d => Math.round(d[i][2] / 45) % 8)).size >= 4), 'holes where the wind comes from the same side every day'); noErrors();
    });
    test('a round goes on another day with the weather of the day when it was begun', () => {
      open(PHONE + '&dia=2027-01-05', people('Ana')); open.at = null;
      const a = js(`await go('segN 9'); const r = [S.wd, form(course()), sky(course())]; __h19Pause(); return r`); eq(a[0], '2027-01-05', 'the day of the round');
      ab('open', PHONE + '&dia=2027-01-09'); until(`S && S.phase === 'aim' && !document.querySelector('.modal.on')`, 60000);
      eq(js(`return [today(), S.wd, form(course()), sky(course())]`), ['2027-01-09', ...a], '[today, day of the round, holes, weather]'); noErrors();
    });
    test('a round left half way in the previous version goes on in its own course', () => {
      fresh(people('Ana')); const old = {day: '2026-12-27', form: 4192357524, sky: 'sol 3 207,nie 1 243,nie 1 46,llu 9 326,llu 9 256,vie 24 120,vie 24 84,vie 24 4,llu 9 283'}; /* as the BETA-8 makes them */
      eq(js(`makeGame(['Ana'], 'dia-${old.day}', 9, 'mix', 'var', {accs: ['u1']}); delete S.wd; __h19Pause(); return 1`), 1);
      ab('open', PHONE); open.at = null; until(`S && S.phase === 'aim' && !document.querySelector('.modal.on')`, 60000);
      eq(js(`hud(); return [form(course()), sky(course()), $('hTg').textContent]`), [old.form, old.sky, 'Medio'], '[holes, weather, what the panel says of the first one]'); noErrors();
    });
    test('the scene made yesterday is not played today: past midnight the round gets the weather of the new day', () => {
      open(PHONE + '&dia=2027-01-05', people('Ana')); open.at = null;
      eq(js(`toMenu(); $('mPlay').click(); const a = S.wd; __dia('2027-01-06'); $('go').click(); await waitFor(() => !screen(), 60000); return [a, S.wd]`), ['2027-01-05', '2027-01-06'], '[behind the menu, in the round]'); noErrors();
    });
    test('«Campo» comes without difficulty, «Campo nuevo» with it; and what is chosen for one does not get into the other', () => {
      fresh(people('Ana'));
      const menu = `[[...$('segC').children].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' / '), $('segD').offsetWidth > 0, $('ofiT').offsetWidth > 0]`;
      eq(js(`toMenu(); $('mPlay').click(); const a = ${menu}; $('segC').children[1].click(); const b = ${menu}; return [a, b]`), [['Campo* / Campo nuevo', false, true], ['Campo / Campo nuevo*', true, false]], '[courses, difficulty in sight, note of the official one]');
      eq(js(`await go('segC new', 'segD 2', 'segN 9'); return [S.wd || null, S.diff, course().every(h => h.lv === 2)]`), [null, '2', true], 'a new course, hard');
      eq(js(`await go('segC dia'); return [S.wd === today(), S.diff, new Set(course().map(h => h.lv)).size]`), [true, 'mix', 3], 'the official one afterwards');
      eq(js(`toMenu(); $('mPlay').click(); $('segC').children[1].click(); return $('segD').querySelector('[aria-pressed=true]').textContent`), 'Difícil', 'the difficulty of the new one is kept'); noErrors();
    });
    test('every hole of the official course tells its stroke index, on the panel, on its page, on the card and at the end; the other courses, their level', () => {
      fresh(people('Ana')); const v = js(`return OFI.v`);
      eq([[...v].sort((a, b) => a - b), v.slice(0, 9).every(k => k % 2), v.slice(9).every(k => k % 2 === 0)], [Array.from({length: 18}, (_, i) => i + 1), true, true], '[from 1 to 18, odd on the first nine, even on the second]');
      const told = i => js(`const row = T => [...T.querySelectorAll('tr')].map(r => [...r.children].map(c => c.textContent)).find(r => r[0] === 'Ventaja' || r[0] === 'Nivel');
        hideAll(); startHole(${i}); hud(); openNB(); await waitFor(() => NB.open, 9000); const r = [$('hTg').textContent, $('nbMh').querySelector('.hlv').textContent, row($('cardT')), row(new DOMParser().parseFromString(cardHTML(), 'text/html'))]; hide('mCard'); return r`);
      js(`await go('segN 18'); return 1`);
      for (const i of [0, 7, 8, 11, 17]) { const r = told(i), nine = i < 9 ? v.slice(0, 9) : v.slice(9); eq([r[0], r[1].includes('Ventaja ' + v[i]), r[2].slice(0, 10), r[3].slice(0, 19)], ['Ventaja ' + v[i], true, ['Ventaja', ...nine.map(String)], ['Ventaja', ...v.map(String)]], 'hole ' + (i + 1)) }
      js(`await go('segC new', 'segD 1', 'segN 9'); return 1`); const n = told(0); eq([n[0], n[1], n[2].slice(0, 3), n[3].slice(0, 3)], ['Medio', 'Medio', ['Nivel', 'M', 'M'], ['Nivel', 'M', 'M']], 'a new course');
      eq(js(`startReto(false); hud(); return $('hTg').textContent === DIFN[hole().lv]`), true, 'the challenge of the day'); noErrors();
    });
    test('in net play the strokes go to the holes with the lowest stroke indexes', () => {
      fresh(people('Ana')); const v = js(`return OFI.v`), got = (n, hc) => js(`makeGame(['Ana'], 'oficial', ${n}, 'mix', 'sol', {wd: today(), hc: [${hc}]}); return S.players[0].rcv`);
      eq(got(18, 10), v.map(k => k <= 10 ? 1 : 0), 'handicap 10 in 18 holes'); eq(got(18, 20), v.map(k => k <= 2 ? 2 : 1), 'handicap 20'); eq(got(18, 36), Array(18).fill(2), 'handicap 36');
      eq(got(9, 10), v.slice(0, 9).map(k => k <= 9 ? 1 : 0), 'handicap 10 in nine holes: half of it');
      eq(js(`makeGame(['Ana'], 'otro', 9, 'mix', 'sol', {hc: [6]}); return S.players[0].rcv.map((k, i) => k ? getHole(i).lv : null).filter(k => k != null)`), [2, 2, 2], 'a new course: the hardest holes'); noErrors();
    });

    /* ---- the handicap */
    const played = (...L) => L.map(([n, tp, d]) => ({d: d || '2026-12-01', n, t: 4 * n + tp, tp, df: 'mix', tee: 'n', adj: 0}));
    const kpi = `[...document.querySelectorAll('#statBox .kpi')].find(k => k.querySelector('small').textContent === 'Hándicap')`;
    test('the handicap goes from 0 to 36, in whole numbers: 36 until the third round of nine holes or more, then the best rounds', () => {
      fresh(people('Nueva', 'Dos', {hist: played([9, 2], [9, 3], [3, -2], [3, 0])}, 'Tres', {hist: played([9, 5], [9, 7], [18, 18])}, 'Buena', {hist: played([9, -6], [9, -5], [18, -9])}, 'Mala', {hist: played([9, 40], [9, 45], [18, 80])}, 'Veinte', {hist: played(...Array.from({length: 20}, (_, i) => [18, 10 + i]))}));
      /* of three rounds, the best one less two; of twenty, the mean of the best eight: 10 to 17 over par, 13.5 */
      eq(js(`return Object.values(ACC.users).map(u => [u.name, hcpOf(u)])`), [['Nueva', 36], ['Dos', 36], ['Tres', 8], ['Buena', 0], ['Mala', 36], ['Veinte', 14]], 'handicaps'); noErrors();
    });
    test('the menu, the welcome, the statistics and net play all say the same handicap', () => {
      fresh(people('Ana', {st: {rounds: 3, holes: 36}, hist: played([9, 5], [9, 7], [18, 18])}, 'Luis'));
      eq(js(`openStats(); const k = ${kpi}, s = k.querySelector('b').textContent; toMenu(); const m = $('mStatS').textContent; hideAll(); renderHome(); return [s, m, $('homeBox').querySelector('small').textContent]`), ['8', '3 vueltas · hándicap 8', '3 vueltas · hándicap 8'], '[statistics, menu, welcome]');
      eq(js(`toMenu(); $('mPlay').click(); $('addP').click(); $('plist').querySelector('[data-pick=u2]').click(); $('segH').querySelector('[data-v="1"]').click(); const h = [...document.querySelectorAll('#plist .hc')].map(e => e.value); $('go').click(); await waitFor(() => !screen(), 60000); return [h, S.players.map(p => p.hc)]`), [['8', '36'], [8, 36]], '[in the menu, in the round]');
      eq(js(`toMenu(); $('mPlay').click(); const e = document.querySelectorAll('#plist .hc')[1]; e.value = '54'; e.dispatchEvent(new Event('input', {bubbles: true})); $('go').click(); await waitFor(() => !screen(), 60000); return S.players[1].hc`), 36, 'more than 36, written by hand');
      eq(js(`ACC.act = 'u2'; accSave(); openStats(); const k = ${kpi}; return [k.querySelector('b').textContent, k.querySelector('em').textContent]`), ['36', 'baja desde tu 3.ª vuelta de 9 o más'], 'a new account in its statistics'); noErrors();
    });
    test('many short rounds do not take the handicap away: the history keeps the last ten rounds and the last twenty that count', () => {
      fresh(people('Ana', {hist: played([9, 5, '2026-11-01'], [9, 7, '2026-11-02'], [18, 18, '2026-11-03'])}));
      const r = js(`makeGame(['Ana'], 'x', 3, '0', 'sol', {accs: ['u1']}); S.players[0].scores = [4, 3, 5]; const out = []; for (let i = 0; i < 40; i++) { S.recd = 0; S.players[0].scores[2] = 5 + i % 3; roundDone() } const a = [hcpOf(me()), me().hist.length, me().hist.filter(r => r.n >= 9).map(r => r.d)];
        makeGame(['Ana'], 'x', 9, '0', 'sol', {accs: ['u1']}); S.players[0].scores = Array(9).fill(5); for (let i = 0; i < 25; i++) { S.recd = 0; roundDone() } return [a, me().hist.length, me().hist.filter(r => r.n >= 9).length, me().hist[0].n]`);
      eq(r, [[8, 30, ['2026-11-01', '2026-11-02', '2026-11-03']], 30, 25, 3], '[[handicap, rounds kept, the long ones], and after 25 long rounds: kept, long, the oldest one]'); noErrors();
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
