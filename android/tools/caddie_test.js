#!/usr/bin/env node
/* Tests the caddie (who carries one, what he advises, what he shows and says) and the scramble (pairs, the choice of the ball on the card, the cart, the card by pairs),
   in a real browser held sideways like the user's phone.
   It builds the bundle, serves it with a door into the game's own code (test-only: __ev runs a text where the game's functions are)
   and drives agent-browser.
   Run: node android/tools/caddie_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-caddietest-' + process.pid;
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

    /* ---- the menu: the caddie, the hats and the pairs */
    const menu = keep => { fresh(keep || people('Ana', 'Luis', 'Eva', 'Leo')); js(`toMenu(); $('mPlay').click(); return 1`) };
    const press = (id, v) => js(`$('${id}').querySelector('[data-v="${v}"]').click(); return 1`);
    const add = who => js(`$('addP').click(); const b = document.querySelector('#plist [data-pick="${who}"]'); if (b) b.click(); return 1`);
    const rows = () => js(`return [...document.querySelectorAll('#plist .pl')].map(e => { const n = e.querySelector('.nm') || e.querySelector('input:not(.hc)'), h = e.querySelector('.hat'); return [n.value != null ? n.value || n.placeholder : n.textContent, h && h.offsetWidth ? h.getAttribute('aria-pressed') : null] })`);
    test('the caddie is chosen with the round: whoever plays alone needs nothing else; with friends each one has a hat beside the name, red until it is pressed and then green', () => {
      menu(); eq(rows(), [['Ana', null]], 'no hats at first');
      press('segK', '1'); eq(rows(), [['Ana', null]], 'alone, the option is enough');
      add('u2'); add(''); eq(rows(), [['Ana', 'true'], ['Luis', 'false'], ['Jugador 3', 'false']], 'who had chosen it keeps it; the others have not');
      const col = i => js(`const c = getComputedStyle(document.querySelectorAll('#plist .hat')[${i}]).backgroundColor.match(/\\d+/g).map(Number); return c[0] > c[1] + 60 ? 'red' : c[1] > c[0] + 60 ? 'green' : c.join()`);
      eq([col(0), col(1)], ['green', 'red'], 'colours');
      js(`document.querySelectorAll('#plist .hat')[1].click(); document.querySelectorAll('#plist .hat')[0].click(); return 1`);
      eq(rows(), [['Ana', 'false'], ['Luis', 'true'], ['Jugador 3', 'false']], 'pressed'); eq([col(0), col(1)], ['red', 'green'], 'colours after pressing');
      press('segK', '0'); eq(rows().map(r => r[1]), [null, null, null], 'without caddies there are no hats');
      press('segK', '1'); eq(rows().map(r => r[1]), ['false', 'false', 'false'], 'with friends at the table nobody has one until they press'); noErrors();
    });
    test('the hats go with their names, and each player goes out with what they chose', () => {
      menu(); add('u2'); add('u3'); press('segK', '1'); js(`document.querySelectorAll('#plist .hat')[2].click(); return 1`);
      js(`document.querySelector('#plist [data-rm="1"]').click(); return 1`); eq(rows(), [['Ana', 'false'], ['Eva', 'true']], 'Luis leaves');
      add('u4'); eq(rows(), [['Ana', 'false'], ['Eva', 'true'], ['Leo', 'false']], 'Leo comes');
      eq(js(`$('go').click(); await waitFor(() => !screen(), 60000); return S.players.map(p => [p.name, !!p.cad])`), [['Ana', false], ['Eva', true], ['Leo', false]], 'on the course');
      js(`toMenu(); $('mPlay').click(); document.querySelector('#plist [data-rm="2"]').click(); document.querySelector('#plist [data-rm="1"]').click(); return 1`); eq(rows(), [['Ana', null]], 'alone again');
      eq(js(`$('go').click(); await waitFor(() => !screen(), 60000); return S.players.map(p => [p.name, !!p.cad])`), [['Ana', true]], 'alone, with the option on');
      eq(js(`openReto(); $('rGo').click(); await waitFor(() => !screen(), 60000); return !!S.players[0].cad`), false, 'none in the challenge of the day'); noErrors();
    });
    const pairs = () => js(`return [...document.querySelectorAll('#plist .pr')].map(e => e.querySelector('b').textContent)`);
    const ask = () => js(`return [$('plLbl').offsetWidth ? $('plLbl').textContent : '', [...document.querySelectorAll('#plist [data-pick]')].map(b => (b.querySelector('.nm') || b).textContent), $('addP').offsetWidth ? $('addP').textContent : '']`);
    const pick = who => js(`document.querySelector('#plist [data-pick="${who}"]').click(); return 1`);
    test('in a scramble pairs are added, not players: it asks who plays with the first, a second pair comes in whole, and there is no room for a third', () => {
      menu(); eq(ask(), ['Jugadores', [], '+ Añadir jugador'], 'the normal game');
      press('segO', 's'); eq(ask(), ['¿Quién juega con Ana?', ['Luis', 'Eva', 'Leo', 'Un invitado'], ''], 'who plays with Ana');
      pick('u3'); eq([pairs(), rows().map(r => r[0]), ask()], [['Pareja 1'], ['Ana', 'Eva'], ['', [], '+ Añadir pareja']], 'the first pair');
      js(`$('addP').click(); return 1`); eq(ask()[0], 'Pareja 2: ¿quién juega?', 'the first of the second pair'); pick('u2'); eq(ask().slice(0, 2), ['¿Quién juega con Luis?', ['Leo', 'Un invitado']], 'the second of the second pair'); pick('');
      eq([pairs(), rows().map(r => r[0]), ask()], [['Pareja 1', 'Pareja 2'], ['Ana', 'Eva', 'Luis', 'Jugador 4'], ['', [], '']], 'two pairs, and no more');
      eq(js(`$('go').click(); await waitFor(() => !screen(), 60000); return [S.scr, S.players.map(p => p.name)]`), [true, ['Ana', 'Eva', 'Luis', 'Jugador 4']], 'on the course');
      js(`toMenu(); $('mPlay').click(); document.querySelector('#plist [data-rmp]').click(); return 1`); eq([pairs(), rows().map(r => r[0])], [['Pareja 1'], ['Ana', 'Eva']], 'the second pair goes whole'); noErrors();
    });
    test('half a pair never goes out: whoever is not chosen is a guest, and a pair that is given up half way leaves nobody behind', () => {
      menu(); press('segO', 's'); js(`document.querySelector('#plist [data-nopick]').click(); return 1`); eq(rows().map(r => r[0]), ['Ana', 'Jugador 2'], 'nobody chosen: a guest');
      js(`$('addP').click(); return 1`); pick('u2'); js(`document.querySelector('#plist [data-nopick]').click(); return 1`); eq(rows().map(r => r[0]), ['Ana', 'Jugador 2'], 'a pair given up half way');
      js(`document.querySelector('#plist [data-ch="1"]').click(); return 1`); pick('u4'); eq(rows().map(r => r[0]), ['Ana', 'Leo'], 'the partner is changed');
      js(`$('addP').click(); $('go').click(); await waitFor(() => !screen(), 60000); return 1`); eq(js(`return S.players.map(p => p.name)`), ['Ana', 'Leo'], 'leaving while it asks'); noErrors();
    });
    test('from the normal game to the scramble and back nobody is lost, and the guests that only filled a pair leave', () => {
      menu(); add('u2'); add(''); eq(rows().map(r => r[0]), ['Ana', 'Luis', 'Jugador 3'], 'three in the normal game');
      press('segO', 's'); pick(''); eq(rows().map(r => r[0]), ['Ana', 'Luis', 'Jugador 3', 'Jugador 4'], 'four in the scramble');
      press('segO', 'n'); eq(rows().map(r => r[0]), ['Ana', 'Luis', 'Jugador 3'], 'three again'); eq(js(`$('go').click(); await waitFor(() => !screen(), 60000); return [S.scr, S.players.length]`), [false, 3], 'on the course'); noErrors();
    });
    test('a scramble has neither mulligans nor net play: the rules do not offer them, and what was chosen for the normal game does not get in', () => {
      menu(); js(`document.querySelector('#mStart .rules').open = true; return 1`); press('segM', '2'); press('segH', '1'); press('segO', 's'); pick('u2');
      eq(js(`return [$('segM').offsetWidth > 0, $('segH').offsetWidth > 0, $('segG').offsetWidth > 0, $('rSum').textContent, document.querySelectorAll('#plist .hc').length]`), [false, false, true, 'salida adelantada', 0], '[mulligans, net play, putts given, summary, handicaps]');
      eq(js(`$('go').click(); await waitFor(() => !screen(), 60000); return [S.rules.mull, S.rules.net, S.players.map(p => p.mull)]`), [0, false, [0, 0]], 'the round');
      eq(js(`toMenu(); $('mPlay').click(); $('segO').querySelector('[data-v=n]').click(); return $('rSum').textContent`), 'salida adelantada · 2 mulligans · juego neto', 'the normal game keeps its own'); noErrors();
    });
    test('the menu fits in every size of phone, with caddies and friends or in pairs, with the rules open or closed, and nobody\'s name is squeezed out', () => {
      fresh(people('Ana', 'Maximiliano')); js(`toMenu(); $('mPlay').click(); $('addP').click(); document.querySelector('#plist [data-pick=u2]').click(); for (let i = 0; i < 2; i++) $('addP').click(); return 1`);
      eq(js(`return document.querySelectorAll('#plist .pl').length`), 4, 'players'); const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480], [667, 375], [640, 360]]) { size(w, h); bad.push(...js(`await sleep(200); const m = $('mStart'), c = m.querySelector('.card'), p = m.querySelector('.rules .lsrb'), out = [];
          for (const mod of ['n', 's']) for (const cad of ['0', '1']) for (const k of ['dia', 'new']) for (const net of ['0', '1']) for (const open of [false, true]) { $('segO').querySelector('[data-v=' + mod + ']').click(); for (const [s, v] of [['segK', cad], ['segC', k], ['segH', net]]) $(s).querySelector('[data-v="' + v + '"]').click(); m.querySelector('.rules').open = open; await sleep(30);
            const no = s => out.push('${w}x${h} ' + mod + ' ' + k + (cad === '1' ? ', caddie' : '') + (net === '1' ? ', net' : '') + (open ? ', rules' : '') + ': ' + s), r = c.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight + 1) no('out of the screen');
            for (const e of open ? [c, p] : [c]) if (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1) no((e === p ? 'the rules scroll ' : 'it scrolls ') + (e.scrollHeight - e.clientHeight) + ' ' + (e.scrollWidth - e.clientWidth));
            for (const e of c.querySelectorAll('button, .note, .lbl, b')) if (e.offsetWidth && getComputedStyle(e).display !== 'inline' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)) no('cut ' + e.textContent.trim().slice(0, 30));
            for (const e of c.querySelectorAll('#plist .nm')) if (e.scrollWidth > e.clientWidth + 1) no('name cut: ' + e.textContent + ' ' + e.clientWidth + ' of ' + e.scrollWidth);
            for (const e of c.querySelectorAll('#plist input:not(.hc)')) if (e.offsetWidth < 78) no('no room to write a name: ' + e.offsetWidth);
            for (const e of c.querySelectorAll('#plist .hat, #plist .x')) if (e.offsetHeight < 36 || e.offsetWidth < 36) no('small button ' + e.ariaLabel + ' ' + e.offsetWidth + 'x' + e.offsetHeight) }
          m.querySelector('.rules').open = false; return out`)) }
      viewport(); eq(bad, [], 'what does not fit'); noErrors();
    });

    /* ---- what the caddie advises */
    /* on the official course, with clubs of level 10 unless said otherwise. put(hi, f, dy) leaves the first ball at the share f of the hole hi (0 is the first), dy yards to the right of its line, for the second stroke;
       think() lets the caddie finish and gives the advice; hit(i, a, P) plays the club i with the strength P towards a, clean, with the luck of the game, and says where the ball ends: nothing else changes */
    const TALK = `
      const course18 = (o = {}) => { if (grip) gripCancel(); hideAll(); makeGame(o.names || ['Ana'], 'oficial', 18, 'mix', 'sol', {wd: '2027-03-01', accs: ['u1', 'u2'], cad: [true, true], ...o}) };
      const put = (hi, f, dy = 0, k = 1) => { if (S.hi !== hi || !S.put) { startHole(hi); S.put = 1 } const h = hole(), p = S.players[0], q = at(h, h.total * f); p.x = q.x + q.nx * dy; p.y = q.y + q.ny * dy; p.z = 0; p.k = k; p.done = false; p.lx = p.x; p.ly = p.y; S.cur = 0; S.phase = 'aim'; CT.on = false; fx = null; setClub(autoClub(surf(h, p.x, p.y), dPin(p))); return surf(h, p.x, p.y) };
      const think = () => { for (let i = 0; i < 4000; i++) { cadTick(); if (CAD.adv) return CAD.adv } throw new Error('the caddie says nothing') };
      const hit = (i, a, P, n = 7) => { const p = cur(), keep = {...p}, h = hole(); S.phase = 'aim'; Object.assign(sw, {club: i, pow: P, aim: a}); __luck(n); launch({h: 0, e: 0, head: false, bs: P, vel: 1, over: 1}); __luck(0); const e = fx.end, tree = fx.ev.some(v => v.type === 'tree'); fx = null; Object.assign(p, keep); S.phase = 'aim'; S.shot = null; return {type: e.type, sf: e.type === 'stop' ? surf(h, e.x, e.y) : e.type, d: Math.hypot(e.x - h.pin.x, e.y - h.pin.y), tree} };
      const mean = L => L.reduce((t, v) => t + v, 0) / L.length;
    `;
    const talk = body => js(TALK + body), GOOD = people('Ana', {pal: LV(10)}, 'Luis', {pal: LV(10)});
    test('in the wind his shot, struck clean, ends much closer than the one the game aims on its own', () => {
      fresh(GOOD);
      const r = talk(`course18(); const out = []; for (const [hi, f] of [[0, .66], [3, .7], [8, .72], [14, .8], [16, .7]]) for (const deg of [90, 200, 330]) { put(hi, f); const h = hole(), ln = Math.atan2(h.pin.y - cur().y, h.pin.x - cur().x); h.wind = {...h.wind, k: 24, a: ln + deg * Math.PI / 180}; setClub(autoClub(surf(h, cur().x, cur().y), dPin(cur()))); const g = [S.club, S.aimA, S.aimP], a = think(), n = [3, 11, 27, 40, 58];
        out.push([hi + 1, deg, Math.round(dPin(cur())), CLUBS[a.i].id, r1(mean(n.map(k => hit(a.i, a.a, a.P, k).d))), r1(mean(n.map(k => hit(...g, k).d)))]) } return out`);
      const his = r.reduce((t, v) => t + v[4], 0) / r.length, own = r.reduce((t, v) => t + v[5], 0) / r.length;
      yes(his < own * .6, `his ${r1(his)} yd from the hole on average, the game's ${r1(own)}: ${JSON.stringify(r)}`); yes(his < 13, `his ${r1(his)} yd from the hole: ${JSON.stringify(r)}`); noErrors();
    });
    test('with water in the way he never sends the ball there, nor would it go in for being a little short or crooked', () => {
      fresh(GOOD);
      const r = talk(`course18(); const wet = [], all = []; for (const [hi, L] of [[5, [.12, .22, .3]], [6, [.3, .42, .5, .75]], [11, [.15, .24, .4]], [17, [.3, .42, .52, .75]], [0, [.45, .7]]]) for (const f of L) { if (['water', 'tee'].includes(put(hi, f))) continue; const h = hole(), a = think(), S2 = [[0, 1], [0, 1], [2, 1], [-2, 1], [0, .94]].map(([d, k], j) => hit(a.i, a.a + d * Math.PI / 180, a.P * k, 5 + j).type);
        all.push(...S2); if (S2[0] === 'water' || S2[1] === 'water' || S2.filter(t => t === 'water').length > 1) wet.push([hi + 1, f, Math.round(dPin(cur())), CLUBS[a.i].id, r1(a.P), S2.join()]) } return [wet, all.length, all.filter(t => t === 'water').length]`);
      eq(r[0], [], 'in the water'); yes(r[1] >= 60 && r[2] <= 3, `${r[2]} of ${r[1]} in the water`); noErrors();
    });
    test('from the rough, the sand and between trees he picks what gets the ball out: never the driver, no wood from the sand, and not into a tree', () => {
      fresh(GOOD);
      const r = talk(`course18(); const out = [], bad = []; let n = 0; for (const hi of [0, 3, 8, 13]) for (const [f, dy] of [[.35, 24], [.35, -24], [.55, 27], [.55, -27], [.7, 25], [.7, -25]]) { const sf = put(hi, f, dy); if (sf !== 'rough') continue; const a = think(), e = hit(a.i, a.a, a.P); n++; if (a.i === 0 || e.tree || e.type === 'ob') bad.push([hi + 1, f, dy, CLUBS[a.i].id, r1(a.P), e.type, e.tree]) }
        for (const hi of [0, 3, 6, 9]) { startHole(hi); const h = hole(); for (const b of h.bunkers.slice(0, 3)) { put(hi, .5); const p = cur(); p.x = b.x; p.y = b.y; if (surf(h, p.x, p.y) !== 'sand') continue; const a = think(), e = hit(a.i, a.a, a.P); out.push([hi + 1, Math.round(dPin(p)), CLUBS[a.i].id, e.sf]); } }
        return [n, bad, out.length, out.filter(v => ['Dr', 'M3', 'Hb'].includes(v[2]) || v[3] === 'sand')]`);
      yes(r[0] >= 16, `only ${r[0]} spots in the rough`); yes(r[1].length <= 1, `from the rough: ${JSON.stringify(r[1])}`); yes(r[2] >= 8, `only ${r[2]} bunkers`); eq(r[3], [], 'from the sand'); noErrors();
    });
    test('the advice is for the stroke in hand: none on the tee, none in the air, a new one for each ball and each player, and none for who has no caddie', () => {
      fresh(GOOD);
      const r = talk(`course18({names: ['Ana', 'Luis', 'Eva'], cad: [true, true, false]}); const out = {}, P = S.players, say = () => { cadTick(); return CAD.adv && [CAD.adv.i, Math.round(CAD.adv.x), Math.round(CAD.adv.y)] };
        for (let i = 0; i < 300; i++) cadTick(); out.tee = CAD.adv; put(0, .4); const a = think(); out.first = !!a; P[0].x += 30; out.moved = say(); const b = think(); out.other = b !== a && (b.i !== a.i || Math.abs(b.P - a.P) > .05);
        S.phase = 'play'; out.air = say(); S.phase = 'aim'; think(); const h = hole(), q = at(h, h.total * .5); Object.assign(P[1], {x: q.x, y: q.y, k: 1}); S.cur = 1; out.turn = say(); out.second = !!think();
        Object.assign(P[2], {x: q.x, y: q.y, k: 1}); S.cur = 2; for (let i = 0; i < 300; i++) cadTick(); out.without = CAD.adv; S.cur = 0; think(); h.wind = {...h.wind, a: h.wind.a + 2, k: 20}; out.wind = say(); return out`);
      eq(r, {tee: null, first: true, moved: null, other: true, air: null, turn: null, second: true, without: null, wind: null}, 'advice'); noErrors();
    });
    test('while he thinks no frame waits more than three milliseconds for him, and he has it in well under a second', () => {
      fresh(GOOD);
      const r = talk(`course18(); const T = [], N = []; for (const [hi, f] of [[0, .4], [2, .35], [6, .3], [8, .5], [13, .5], [17, .42], [0, .7], [2, .6]]) { put(hi, f); let n = 0; do { const t = performance.now(); cadTick(); T.push(performance.now() - t); n++ } while (!CAD.adv && n < 4000); N.push(n) } T.sort((a, b) => a - b); return [T.length, r1(T[Math.floor(T.length * .95)]), Math.max(...N)]`);
      yes(r[1] <= 3, `95 % of the frames within ${r[1]} ms`); yes(r[2] <= 45, `up to ${r[2]} frames to think`); noErrors();
    });

    /* ---- the caddie on the screen */
    const SEE = `
      const seen = () => { const e = $('cad'); return !!e && !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().width > 20 };
      const said = () => { const e = $('cadB'); return e && !e.hidden && e.getClientRects().length ? e.textContent : '' };
      const frames = n => new Promise(r => { const f = () => n-- > 0 ? requestAnimationFrame(f) : r(); f() });
    `;
    const look = body => js(TALK + SEE + body);
    test('the caddie is seen from the second stroke on: not on the tee, nor in the cart, nor over the card or the rangefinder, and only by who has one', () => {
      fresh(GOOD);
      const r = look(`course18({names: ['Ana', 'Luis', 'Eva'], cad: [true, false, true]}); await sleep(400); const out = {tee: seen()}; put(0, .45); hud(); await sleep(300); out.fairway = seen(); const h = hole(), p = S.players;
        put(0, .97); hud(); await sleep(200); out.near = seen(); $('bCard').click(); await sleep(1200); out.card = seen(); if (typeof closeNB === 'function') closeNB(); await sleep(1200); hideAll(); put(0, .45); hud(); await sleep(200); visRaise(); await sleep(1000); out.finder = seen(); visLower(); await waitFor(() => !VIS.on); await sleep(200); out.back = seen();
        Object.assign(p[1], {x: cur().x, y: cur().y, k: 1}); S.cur = 1; hud(); await sleep(200); out.luis = seen(); Object.assign(p[2], {x: cur().x, y: cur().y, k: 1}); S.cur = 2; hud(); await sleep(200); out.eva = seen();
        S.cur = 0; p[0].x = h.pts[0].x + 200; p[0].y = h.pts[0].y; p[1].done = p[2].done = true; S.ct && (S.ct.x = 0, S.ct.y = 0); nextTurn(); await sleep(600); out.cart = [S.phase, seen()]; toMenu(); await sleep(300); out.menu = seen(); return out`);
      eq(r, {tee: false, fairway: true, near: true, card: false, finder: false, back: true, luis: false, eva: true, cart: ['cart', false], menu: false}, 'seen'); noErrors();
    });
    test('he wears always a white overall and a green hat, whoever he works for, with the bag of that player; his skin is by chance, and the same for the whole round', () => {
      fresh(people('Ana', {pal: LV(10), look: {cam: 3, bus: 0, cab: 5, gaf: 1, piel: 4, tal: 3}}, 'Luis', {pal: LV(10), look: {cam: 0, bus: 4, cab: 1, gaf: 0, piel: 0, tal: 6}}));
      const r = look(`const cx = document.createElement('canvas').getContext('2d', {willReadFrequently: true}), rgb = s => { cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3) }, part = k => [...document.querySelectorAll('#cad [data-p=' + k + ']')].map(e => rgb(e.getAttribute('fill')));
        course18({names: ['Ana', 'Luis']}); const out = []; for (const i of [0, 1]) { put(0, .45); if (i) { Object.assign(S.players[1], {x: S.players[0].x, y: S.players[0].y, k: 1}); S.cur = 1 } S.players[i].cp = i ? 5 : 2; hud(); await sleep(250); const t = $('cad').innerHTML.toLowerCase(), o = outfit(i), M = part('mono'), H = part('hat'), K = part('skin'), k = rgb(ROPA.piel[i ? 5 : 2][1]);
          out.push([seen(), M.length > 2 && M.every(c => Math.min(...c) > 225), H.length > 1 && H.every(c => c[1] > c[0] + 25 && c[1] > c[2]), K.length > 1 && K.every(c => String(c) === String(k)), t.includes(o.t1.toLowerCase()), [o.s, o.s2, o.cap, o.k].some(c => t.includes(c.toLowerCase()) && c !== o.t1 && c !== o.t3), t.includes('data-gl')]) } return out`);
      eq(r, [[true, true, true, true, true, false, false], [true, true, true, true, true, false, false]], '[seen, white overall, green hat, his skin, the bag of the player, any clothes of the player, glasses]');
      const c = look(`const n = new Set(), two = []; for (let i = 0; i < 20; i++) { course18({names: ['Ana', 'Luis', 'x', 'y'], accs: ['u1', 'u2', null, null], cad: [true, true, true, true]}); const q = S.players.map(p => p.cp); q.forEach(v => n.add(v)); two.push(new Set(q).size > 1) } const a = S.players.map(p => p.cp).join(), b = JSON.parse(JSON.stringify(S)).players.map(p => p.cp).join(); startHole(1); return {n: [...n].sort().join(), two: two.filter(Boolean).length, keep: [b === a, S.players.map(p => p.cp).join() === a]}`);
      eq([c.n, c.keep], ['0,1,2,3,4,5', [true, true]], 'the six tones come out, and each one stays [when the round is kept, on the next hole]'); yes(c.two > 12, 'different ones in the same round'); noErrors();
    });
    test('his line is blue, from the ball to a blue ring: with his club, his direction and his strength the yellow ring falls on it; and he names the club when it is another one', () => {
      fresh(GOOD);
      const r = look(`course18(); const out = []; for (const [hi, f] of [[0, .45], [2, .4], [8, .6]]) { put(hi, f); const h = hole(); h.wind = {...h.wind, k: 20, a: 1}; const a = think(), other = a.i === 4 ? 5 : 4; setClub(other); hud(); await frames(4); const tag = $('cadC').hidden ? '' : $('cadC').textContent;
          setClub(a.i); S.aimA = a.a; S.aimP = a.P; hud(); await frames(4); const P = CLINE.mesh.geometry.attributes.position, c = CLINE.mesh.material.color, n = CLINE.mesh.geometry.drawRange.count, q = CLINE.mesh.geometry.index.getX(n - 1), b = cur();
          out.push([CLINE.mesh.visible, CLINE.ring.visible, ring.visible, Math.hypot(CLINE.ring.position.x - ring.position.x, CLINE.ring.position.z - ring.position.z) < 1.5, Math.hypot(P.getX(0) - b.x, P.getZ(0) - b.y) < 1.5, Math.hypot(P.getX(q) - CLINE.ring.position.x, P.getZ(q) - CLINE.ring.position.z) < 6, c.b > c.r * 2 && c.b > c.g, CLINE.ring.material.color.b > CLINE.ring.material.color.r * 2, tag === CLUBS[a.i].n, $('cadC').hidden, CLINE.dot.visible]) }
        S.phase = 'play'; await frames(3); out.push([CLINE.mesh.visible, CLINE.ring.visible]); return out`);
      eq(r.slice(0, 3), Array(3).fill([true, true, true, true, true, true, true, true, true, true, false]), '[line, ring, yellow ring, one on the other, from the ball, to the ring, blue, blue ring, names the club, not his own, no dot]'); eq(r[3], [false, false], 'once hit'); noErrors();
    });
    test('on the dotted line of the swing a blue mark says how far back he would take the club; with another club there is none, nor with the putter', () => {
      fresh(GOOD);
      const r = look(`course18(); const out = []; const pull = async to => { const b = ballScr(); pt('pointerdown', b.x, b.y); for (let i = 1; i <= 6; i++) { pt('pointermove', b.x + to * i / 6, b.y); await sleep(16) } await frames(3);
          const g = grip, k = swc.width / W, at = x => { const w = Math.round(9 * k), D = sx.getImageData(Math.round(x * k) - (w >> 1), Math.round((g.y0 - 16) * k), w, 1).data; for (let i = 0; i < D.length; i += 4) if (D[i + 2] > 200 && D[i] < 110 && D[i + 3] > 200) return true; return false }, L = []; for (let x = g.x0 + 20; x <= g.x0 + g.R * 1.1; x += 4) if (at(x)) L.push((x - g.x0) / g.R);
          const res = {n: L.length, m: L.length ? mean(L) : 0, cad: g.cad}; gripCancel(); await sleep(60); return res };
        put(0, .5); const a = think(); setClub(a.i); S.aimA = a.a; hud(); await sleep(900); const own = await pull(30); out.push(own.n > 0, Math.abs(own.m - a.P) < .04, Math.abs(own.cad - a.P) < 1e-6);
        setClub(a.i === 4 ? 5 : 4); await sleep(500); out.push((await pull(30)).n); const h = hole(), p = cur(); p.x = h.pin.x + 5; p.y = h.pin.y; p.k = 2; setClub(PT); await sleep(900); think(); out.push((await pull(30)).n); return out`);
      eq(r, [true, true, true, 0, 0], '[there is a mark, at his strength, kept with the swing, with another club, with the putter]'); noErrors();
    });
    test('on the green he puts a yellow dot level with the hole, on the high side: putts over it end closer, and drop more, than those straight at the hole', () => {
      fresh(GOOD);
      const r = look(`course18(); const out = [], bad = []; for (let hi = 0; hi < 18; hi++) { startHole(hi); S.put = 1; const h = hole(), p = cur(); for (let k = 0; k < 6; k++) { const a = k * 1.047 + hi, d = 4 + k * 1.2; p.x = h.pin.x + Math.cos(a) * d; p.y = h.pin.y + Math.sin(a) * d; p.z = 0; p.k = 2; p.done = false; if (surf(h, p.x, p.y) !== 'green') continue;
            S.phase = 'aim'; S.cur = 0; CT.on = false; fx = null; setClub(PT); await waitFor(() => pReadNow() && CAD.adv); await frames(3); const D = CLINE.dot, x = D.position.x, y = D.position.z, rd = pReadNow(), to = Math.atan2(y - p.y, x - p.x);
            if (!D.visible || CLINE.mesh.visible || Math.abs(Math.hypot(x - p.x, y - p.y) - Math.hypot(h.pin.x - p.x, h.pin.y - p.y)) > .7) bad.push([hi, k, D.visible, CLINE.mesh.visible, r1(Math.hypot(x - p.x, y - p.y)), r1(d)]);
            const his = hit(PT, to, rd.Pf, 5 + k), own = hit(PT, rd.a, rd.Pf, 5 + k); out.push([rd.br, his.type === 'cup' ? 0 : his.d, own.type === 'cup' ? 0 : own.d]) } }
        const c = CLINE.dot.material.color, B = out.filter(v => v[0] > .2); return {bad, n: out.length, big: B.length, his: mean(B.map(v => v[1])), own: mean(B.map(v => v[2])), in: B.filter(v => !v[1]).length, ownIn: B.filter(v => !v[2]).length, yellow: c.r > .6 && c.g > .4 && c.b < c.g * .5}`);
      eq(r.bad, [], 'where the dot is'); yes(r.yellow, 'it is yellow'); yes(r.n >= 60 && r.big >= 20, `only ${r.n} putts, ${r.big} with a slope`); yes(r.his < r.own * .7 && r.in > r.ownIn, `over the dot ${r1(r.his)} yd left and ${r.in} in; at the hole ${r1(r.own)} and ${r.ownIn}, of ${r.big}`); noErrors();
    });
    test('on the first hole he says what the line and the dot are for, once each; after it, no more', () => {
      fresh(GOOD);
      const r = look(`course18(); const out = []; const hear = async () => { $('toast').classList.remove('on'); let t = ''; for (let i = 0; i < 30 && !t; i++) { await sleep(60); t = said() } CAD.hush && CAD.hush(); return t }; const green = () => { const h = hole(), p = cur(); p.x = h.pin.x + 5; p.y = h.pin.y; p.k = 2; S.phase = 'aim'; setClub(PT); hud() };
        put(0, .45); hud(); await waitFor(() => CAD.adv); out.push(await hear()); put(0, .6); hud(); await waitFor(() => CAD.adv); out.push(await hear()); green(); out.push(await hear()); green(); cur().x += 1; out.push(await hear());
        course18(); put(1, .5); hud(); await waitFor(() => CAD.adv); out.push(await hear()); green(); out.push(await hear()); return out`);
      yes(/línea azul/.test(r[0]) && /recomend/.test(r[0]), 'the line: ' + r[0]); eq(r[1], '', 'the line again'); yes(/punto amarillo/.test(r[2]) && /guía|recomend/.test(r[2]), 'the dot: ' + r[2]); eq(r.slice(3), ['', '', ''], 'the dot again, and the second hole'); noErrors();
    });
    test('he praises a good stroke now and then, not every one, and never the one from the tee; a bad one gets a word of comfort at times', () => {
      fresh(GOOD);
      const r = look(`course18(); await frames(4); const T = {good: [], bad: [], tee: []}; const go = (kind, k) => { put(8, kind === 'tee' ? 0 : .68, 0, k - 1); const h = hole(), p = cur(), a = Math.atan2(h.pin.y - p.y, h.pin.x - p.x), adv = kind === 'tee' ? {i: 0, a: 0, P: .9} : think(); let bad = kind === 'bad'; S.club = adv.i; Object.assign(sw, {club: adv.i, pow: bad ? adv.P * .35 : adv.P, aim: adv.a + (bad ? .5 : 0)}); CAD.hush(); __luck(17); launch({h: 0, e: 0, head: false, bs: adv.P, vel: 1, over: 1}); __luck(0); let t = ''; for (let i = 0; i < 1200 && fx && !t; i++) { update(1 / 30); cadTick(); if (CAD.txt) t = CAD.txt } for (let i = 0; i < 30 && !t; i++) { cadTick(); t = CAD.txt || '' } fx = null; S.tk = (S.tk || 0) + 1; T[kind].push(t) };
        for (let i = 0; i < 40; i++) go('good', 2); for (let i = 0; i < 40; i++) go('bad', 2); for (let i = 0; i < 12; i++) go('tee', 1); return T`);
      const n = L => L.filter(Boolean).length; yes(n(r.good) >= 9 && n(r.good) <= 32, `good strokes with a word: ${n(r.good)} of 40`); yes(n(r.bad) >= 1 && n(r.bad) <= 20, `bad strokes with a word: ${n(r.bad)} of 40`); eq(n(r.tee), 0, 'from the tee');
      yes(new Set(r.good.filter(Boolean)).size >= 4, 'always the same: ' + [...new Set(r.good)].join()); yes(r.good.some(t => /bien pegado/i.test(t)) && r.good.some(t => /buena bola/i.test(t)), 'the words that were asked for: ' + [...new Set(r.good)].join()); eq(r.good.filter(t => r.bad.includes(t) && t), [], 'the same words for good and bad'); noErrors();
    });
    test('he is in nobody\'s way: in every size he covers no button nor the panels, with the mulligan there or not, and the touches go through him', () => {
      fresh(GOOD); const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480], [667, 375], [640, 360]]) { size(w, h); bad.push(...look(`await sleep(250); const out = [], no = s => out.push('${w}x${h}: ' + s); for (const mull of [0, 2]) for (const club of [2, PT]) { course18({mull}); put(0, .45); cur().k = 2; if (mull) S.mull = {pi: 0, hi: 0, club: 1, aimA: 0, aimP: .9, snap: JSON.stringify(cur())}; setClub(club); hud(); CAD.say('Una frase larga de las que dice el caddie para ver si cabe en la pantalla sin tapar nada', 9000); await sleep(350);
          if (!seen()) no('not there'); const R = $('cad').getBoundingClientRect(), B = $('cadB').getBoundingClientRect(), hits = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
          for (const [n, r] of [['he', R], ['what he says', B]]) { if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) no(n + ' out of the screen'); for (const e of document.querySelectorAll('#hudw .rb, #hudw .tcb, #hudw .info, #hudw .wind, #hudw .cl')) { let q = e.getBoundingClientRect(); if (e.className === 'cl') q = {left: q.left, right: q.right, top: q.top + 30, bottom: q.bottom, width: q.width}; if (q.width && getComputedStyle(e).visibility === 'visible' && hits(r, q)) no(n + ' over ' + (e.id || e.className) + (mull ? ', mulligan' : '')) } }
          if (R.height < 80) no('too small: ' + Math.round(R.height)); const e = document.elementFromPoint(R.left + R.width / 2, R.top + R.height / 2); if (e !== cv) no('takes the touches: ' + (e && (e.id || e.className))) } return out`)) }
      viewport(); eq(bad, [], 'in the way'); noErrors();
    });

    /* ---- the scramble: its rules */
    /* pairs(o) starts one with two pairs, or with one (names of two); land(f, dy, type) makes the ball of whoever plays end there, f of the way along the hole and dy yards to its right,
       and goes on to what comes next without waiting; near(d) ends it at d yards from the hole. A whole hole can go by between two frames: the golfer takes the stance here, as in the frame there always is before a stroke */
    const PAIR = `
      const pairs = (o = {}) => { if (grip) gripCancel(); hideAll(); makeGame(o.names || ['Ana', 'Luis', 'Eva', 'Leo'], 'oficial', o.n || 18, 'mix', 'sol', {wd: '2027-03-01', scr: true, accs: ['u1', 'u2'], ...o}) };
      const spot = (f, dy = 0) => { const h = hole(), q = at(h, h.total * f); return [q.x + q.nx * dy, q.y + q.ny * dy] }, by = (d, a = 0) => { const h = hole(); return [h.pin.x + Math.cos(a) * d, h.pin.y + Math.sin(a) * d] };
      const to = ([x, y], type = 'stop') => { const p = cur(), h = hole(); if (S.phase === 'cart') cartExit(); if (S.phase !== 'aim') throw new Error('nobody plays: ' + S.phase); syncModels(); p.lx = p.x; p.ly = p.y; p.k++;
        S.shot = {club: 'Hierro 7', lie: surf(h, p.x, p.y), k: p.k, pow: 1, bs: 1, vel: 1, sx: p.x, sy: p.y, a: S.aimA, carry: null, total: null, off: null, apex: null, putt: false, head: false, tee: p.k === 1, ct: 'Limpio', ctC: 'ok', cu: 'Recto', cuC: 'ok'};
        S.phase = 'play'; fx = {pts: [[0, p.x, p.y, 0], [.01, x, y, 0]], ev: [], end: {type, x, y}, dry: {x, y}, t: 0, i: 0, e: 0, k: 1, flying: false}; update(1); S.tk++; if (S.phase === 'wait') nextTurn() };
      const cup = () => to([hole().pin.x, hole().pin.y], 'cup'), at2 = i => [S.players[i].x, S.players[i].y].map(r1), ks = () => S.players.map(p => p.k), now = () => [S.phase === 'cart' ? 'aim' : S.phase, S.cur];
      const quit = () => { nbReset(); $('mCard').classList.remove('on') }, take = n => { quit(); scPick(n) };
    `;
    const team = body => js(PAIR + body), FOUR = people('Ana', {pal: LV(10)}, 'Luis', {pal: LV(10)});
    test('in a scramble both of a pair hit from the same place, they choose, and both go on from that ball with the same strokes; then the other pair, and then the one farther from the hole', () => {
      fresh(FOUR);
      const r = team(`pairs(); const out = [now()]; to(spot(.5)); out.push(now()); to(spot(.62, 6)); out.push(now()); take(0); out.push(now(), ks()); const a = spot(.5).map(r1); out.push([at2(0).join() === a.join(), at2(1).join() === a.join()]);
        to(spot(.4)); out.push(now()); to(spot(.45, -5)); out.push(now()); take(1); out.push(now(), ks()); const b = spot(.45, -5).map(r1); out.push([at2(2).join() === b.join(), at2(3).join() === b.join()]);
        to(spot(.8)); out.push(now(), at2(3).join() === b.join()); to(spot(.85)); take(1); out.push(now(), ks()); return out`);
      eq(r, [['aim', 0], ['aim', 1], ['pick', 0], ['aim', 2], [1, 1, 0, 0], [true, true], ['aim', 3], ['pick', 2], ['aim', 2], [1, 1, 1, 1], [true, true], ['aim', 3], true, ['aim', 0], [1, 1, 2, 2]], 'the turns, the strokes and the places'); noErrors();
    });
    test('one pair can play alone; and with the ball of the first one in the hole the other does not hit, nor is there anything to choose when it is the second one who holes it: the hole is over for both, with the same score', () => {
      fresh(FOUR);
      const r = team(`pairs({names: ['Ana', 'Luis'], n: 3}); const out = []; to(spot(.5)); to(spot(.6)); take(1); out.push(now()); to(by(8)); to(by(3)); take(1); out.push(now()); cup(); out.push(now()[0], S.players.map(p => [p.done, p.scores[0]]), screen()); $('eNext').click(); out.push(S.hi, now());
        to(by(4)); cup(); out.push(now()[0], S.players.map(p => p.scores[1])); return out`);
      eq(r, [['aim', 0], ['aim', 0], 'hole', [[true, 3], [true, 3]], 'mEnd', 1, ['aim', 0], 'hole', [1, 1]], 'the pair'); noErrors();
    });
    test('the ball in the water or out of bounds can be chosen with its stroke more; when the other one is chosen, that stroke does not count', () => {
      fresh(FOUR);
      const r = team(`const out = []; for (const n of [0, 1]) { pairs({names: ['Ana', 'Luis']}); to(spot(.55), 'water'); to(spot(.4)); out.push(S.sc.b.map(b => [b.k, b.out])); take(n); out.push(ks()) }
        pairs({names: ['Ana', 'Luis']}); const a = at2(0), b = at2(1); to(spot(.6, 90), 'ob'); to(spot(.6, -90), 'ob'); out.push(S.sc.b.map(b => [b.k, b.out])); take(1); out.push(ks(), at2(0).join() === b.join(), now()); return out`);
      eq(r, [[[2, 'water'], [1, '']], [2, 2], [[2, 'water'], [1, '']], [1, 1], [[2, 'ob'], [2, 'ob']], [2, 2], true, ['aim', 0]], 'the strokes'); noErrors();
    });
    test('a putt is given on the ball that is chosen, not before; and a pair picks up at five over', () => {
      fresh(FOUR);
      const r = team(`const out = []; pairs({names: ['Ana', 'Luis'], dado: 1, n: 3}); to(by(.8)); out.push(now(), S.players[0].done); to(by(6)); take(1); out.push(now(), ks()); to(by(.7)); to(by(3)); take(0); await waitFor(() => S.phase === 'hole'); out.push(S.players.map(p => p.scores[0]));
        pairs({names: ['Ana', 'Luis'], n: 3}); const m = hole().par; for (let i = 0; i < m + 4; i++) { if (S.phase === 'hole') break; to(spot(.3 + i * .02)); to(spot(.3 + i * .02, 4)); take(0) } await waitFor(() => S.phase === 'hole'); out.push(m, S.players.map(p => p.scores[0])); return out`);
      eq(r, [['aim', 1], false, ['aim', 0], [1, 1], [3, 3], 4, [9, 9]], 'given, and picked up'); noErrors();
    });
    test('the pair that won the hole goes first from the next tee; and the end of the hole, the card and the result go by pairs', () => {
      fresh(FOUR);
      const r = team(`pairs({n: 3}); const mid2 = e => e.offsetParent.offsetTop + e.offsetTop + e.offsetHeight / 2, out = [], txt = q => q.textContent.replace(/\\s+/g, ' ').trim(); const hole1 = (a, b) => { const T = {0: a, 1: b}; for (let i = 0; i < 60 && S.phase !== 'hole'; i++) { const q = S.cur >> 1; if (cur().k + 1 >= T[q]) cup(); else { to(by(6 + q)); if (S.phase !== 'pick') to(by(5 + q)); take(0) } } };
        hole1(5, 4); { const q = [...$('endBox').querySelectorAll('.rrow')]; out.rows = q.map(e => [...e.children].every(c => Math.abs(c.offsetTop + c.offsetHeight / 2 - e.children[0].offsetTop - e.children[0].offsetHeight / 2) < 8)).join() } out.push(S.players.map(p => p.scores[0]), [...$('endBox').querySelectorAll('.rrow b')].map(txt), txt($('endBox').querySelector('h2')), /pareja/.test($('endBox').textContent)); $('eNext').click(); out.push(now()); openNB(); out.push([...$('cardT').querySelectorAll('tr.ply th')].map(txt)); { const X = r => [...r.cells].map(c => c.offsetLeft + '-' + c.offsetWidth).join(), R = $('cardT').querySelectorAll('tr'); out.line = [...R].every(q => X(q) === X(R[0])) && [...$('cardT').querySelectorAll('tr.ply th')].every(t => { const y = [...t.querySelectorAll('i')].map(e => mid2(e)), z = [...t.querySelectorAll('span')].map(e => mid2(e)); return y.length === 2 && y.every((v, i) => Math.abs(v - z[i]) < 5) && Math.abs(y[0] - y[1]) > 8 }) } quit();
        hole1(4, 4); $('eNext').click(); out.push(now()); hole1(6, 3); $('eNext').click(); out.push(txt($('endBox').querySelector('h2')), [...$('endBox').querySelectorAll('.scroll')].map(t => [...t.querySelectorAll('tbody tr')].map(q => txt(q.cells[0]))), out.rows, out.line); return out`);
      eq(r.slice(9), ['true,true', true], 'the rows of the end of the hole and of the card, in line'); eq(r.slice(0, 7), [[5, 5, 4, 4], ['Eva y Leo', 'Ana y Luis'], 'Hoyo 1 completado', true, ['aim', 2], ['Ana Luis', 'Eva Leo'], ['aim', 2]], 'the pairs');
      eq(r[7], 'Ganan Eva y Leo', 'who wins'); eq(r[8], [['Par', 'Ventaja', 'Ana y Luis', 'Eva y Leo'], ['Ana', 'Luis', 'Eva', 'Leo']], 'the tables of the result'); noErrors();
    });
    test('a scramble leaves nothing in the accounts: no statistics, no handicap, no achievements and no record', () => {
      fresh(people('Ana', {pal: LV(10), st: {rounds: 3, holes: 27}}, 'Luis'));
      const r = team(`pairs({names: ['Ana', 'Luis'], n: 3}); localStorage.removeItem('hoyo19-best-3'); const a = JSON.stringify(ACC.users); for (let q = 0; q < 3; q++) { to(by(12)); cup(); $('eNext').click() } return [S.phase, S.players[0].scores, JSON.stringify(ACC.users) === a, localStorage.getItem('hoyo19-best-3'), /[Rr]écord|[Ll]ogro|Tu mejor/.test($('endBox').textContent)]`);
      eq(r, ['final', [1, 1, 1], true, null, false], 'nothing changes'); noErrors();
    });
    test('a round that is left half way comes back to the same point: between the first ball and the second, with one in the air, with the choice to be made, and after it', () => {
      const back = (what, body) => { fresh(FOUR); const s = team(`pairs(); ${body}; return JSON.parse(JSON.stringify(S))`); js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))}); return 1`); ab('open', PHONE); open.at = null; until(`window.S !== null && S && S.scr && S.phase !== 'start'`, 60000);
        return team(`if (window.__introSkip) __introSkip(); await sleep(500); return [now(), ks(), S.sc.b.length, S.players[0].x === S.players[1].x]`) };
      eq(back('between', `to(spot(.5))`), [['aim', 1], [0, 0, 0, 0], 1, true], 'between one and the other'); noErrors();
      eq(back('in the air', `to(spot(.5)); { const p = cur(); p.lx = p.x; p.ly = p.y; p.k++; S.shot = {k: 1, sx: p.x, sy: p.y, lie: 'tee'}; S.phase = 'play'; p.x += 90; p.z = 20 }`), [['aim', 1], [0, 0, 0, 0], 1, true], 'with one in the air'); noErrors();
      eq(back('to choose', `to(spot(.5)); to(spot(.6))`), [['pick', 0], [0, 0, 0, 0], 2, true], 'with the choice to be made'); noErrors();
      eq(back('chosen', `to(spot(.5)); to(spot(.6)); take(1); to(spot(.4)); to(spot(.3)); take(0)`), [['aim', 2], [1, 1, 1, 1], 0, true], 'after choosing'); noErrors();
    });

    /* ---- the scramble: which ball they go on from */
    /* dot(n): the place of the ball n (1, 2) on the map; tip(): the tip of the finger, null while no hand points; ask(): what each button says; press(n): a finger on one of them */
    const CHOOSE = `
      const mid = e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }, vis = e => !!e && !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible';
      const dot = n => mid($('nbB' + n)), tip = () => { const e = document.querySelector('#nb .hP'); if (!vis(e) || +getComputedStyle(e).opacity < .6) return null; const r = e.getBoundingClientRect(); return [r.left + r.width * HPT.tip[0], r.top + r.height * HPT.tip[1]] };
      const btns = () => [...$('cardT').querySelectorAll('button[data-n]')], ask = () => btns().map(b => b.textContent.replace(/\\s+/g, ' ').trim()), press = n => btns()[n].click();
      const card = () => $('mCard').classList.contains('on') && NB.open, key = (code, k) => { const o = {key: k || code, code, bubbles: true, cancelable: true}; document.body.dispatchEvent(new KeyboardEvent('keydown', o)); document.body.dispatchEvent(new KeyboardEvent('keyup', o)) }, frame1 = () => new Promise(r => requestAnimationFrame(r));
      const both = async (a, b) => { to(a); to(b); await waitFor(card, 8000) };
    `;
    const choose = body => js(PAIR + CHOOSE + body);
    test('when both have hit, the card comes out by itself: the hand of the first one goes to one ball on the map and then to the other, and there is a button for each, with whose it is and where it lies', () => {
      fresh(FOUR);
      const r = choose(`pairs(); const h = hole(); await both(spot(.5), spot(.7, 32)); const seen = [], t0 = performance.now(); let gone = 0; while (performance.now() - t0 < 9000 && !gone) { const p = tip(); if (p) { for (const n of [1, 2]) { const d = dot(n); if (Math.hypot(p[0] - d[0], p[1] - d[1]) < 7 && seen[seen.length - 1] !== n) seen.push(n) } } else if (seen.length > 1) gone = 1; await frame1() }
        const a = dot(1), b = dot(2), m = $('nbMap').getBoundingClientRect(), inside = [a, b].every(p => p[0] > m.left && p[0] < m.right && p[1] > m.top && p[1] < m.bottom), tags = [1, 2].map(n => $('nbB' + n).textContent.trim());
        return {seen, gone, up: b[1] < a[1] - 20, right: b[0] > a[0] + 8, inside, tags, ask: ask(), back: vis($('cClose')), one: vis($('nbBall')), who: S.cur, ph: S.phase}`);
      eq(r, {seen: [1, 2], gone: 1, up: true, right: true, inside: true, tags: ['1', '2'], ask: ['1ra Ana Fairway', '2da Luis Rough'], back: false, one: false, who: 0, ph: 'pick'}, 'the card'); noErrors();
    });
    test('it says so when a ball went into the water or out of bounds, with its stroke more', () => {
      fresh(FOUR);
      const r = choose(`pairs(); to(spot(.55), 'water'); to(spot(.5, 90), 'ob'); await waitFor(card, 8000); return ask()`);
      yes(/^1ra Ana .*[Aa]gua.*\+1/.test(r[0]) && /^2da Luis .*[Ff]uera.*\+1/.test(r[1]), JSON.stringify(r)); noErrors();
    });
    test('they cannot get out without choosing: neither Escape, C nor the back button of the phone close it; from the settings it comes back; and pressing a button puts the card away and both go on from that ball', () => {
      fresh(FOUR);
      const r = choose(`pairs(); await both(spot(.5), spot(.6, 4)); const out = []; key('Escape'); await sleep(700); out.push(card()); key('KeyC', 'c'); await sleep(700); out.push(card(), h19Back()); await sleep(700); out.push(card(), S.phase);
        $('cSet').click(); await sleep(300); out.push(screen()); $('setOk').click(); await waitFor(card, 8000); out.push(screen(), ask().length); press(1); await sleep(150); out.push(S.phase); await waitFor(() => S.phase !== 'pick', 5000); out.push(screen(), now(), ks(), at2(0).join() === spot(.6, 4).map(r1).join(), at2(1).join() === at2(0).join()); return out`);
      eq(r, [true, true, true, true, 'pick', 'mSet', 'mCard', 2, 'pick', null, ['aim', 2], [1, 1, 0, 0], true, true], 'the choice'); noErrors();
    });
    test('the choice comes back with a round that was left there, and pressing twice, or one and then the other, chooses only once', () => {
      fresh(FOUR); const s = team(`pairs(); to(spot(.5)); to(spot(.6)); return JSON.parse(JSON.stringify(S))`);
      js(`claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', ${JSON.stringify(JSON.stringify({v: '1.0', s}))}); return 1`); ab('open', PHONE); open.at = null; until(`window.S !== null && S && S.scr && S.phase === 'pick'`, 60000);
      const r = choose(`if (window.__introSkip) __introSkip(); await waitFor(card, 15000); const out = [ask()]; press(0); press(1); press(0); await waitFor(() => S.phase !== 'pick', 5000); await sleep(300); out.push(now(), ks(), at2(0).join() === spot(.5).map(r1).join(), S.players.map(p => p.ch.join('/'))); return out`);
      eq(r, [['1ra Ana Fairway', '2da Luis Fairway'], ['aim', 2], [1, 1, 0, 0], true, ['1/1', '0/1', '0/0', '0/0']], 'after coming back'); noErrors();
    });
    test('beside the green the map is that of the green: two balls four yards apart are seen well apart, and the flag between them where it is', () => {
      fresh(FOUR);
      const r = choose(`pairs({names: ['Ana', 'Luis']}); const h = hole(), a = Math.atan2(h.pin.y, h.pin.x); await both(by(5, a + 1.57), by(5, a - 1.57)); const p = dot(1), q = dot(2), out = [ask(), Math.hypot(p[0] - q[0], p[1] - q[1]) / NB.nk]; press(0); await waitFor(() => S.phase === 'aim' || S.phase === 'cart', 5000); if (S.phase === 'cart') cartExit();
        openNB(); await waitFor(card, 5000); const T = NB.mt; out.push(T.s / T.dpr, vis($('nbB1')), vis($('nbBall')), vis($('cClose')), !!$('cardT').querySelector('table')); closeNB(); await waitFor(() => !screen(), 5000); return out`);
      eq(r[0], ['1ra Ana Green', '2da Luis Green'], 'the buttons'); yes(r[1] > 36, `ten yards apart are ${r1(r[1])} px on the map`); yes(r[2] < 1.5, 'the card of always has the whole hole'); eq(r.slice(3), [false, true, true, true], 'the card of always, afterwards'); noErrors();
    });
    test('for whoever wants less motion no hand travels: the balls are marked and the choice is there at once', () => {
      open(PHONE + '&calm=1', FOUR); open.at = null;
      const r = choose(`pairs(); to(spot(.5)); to(spot(.6)); await waitFor(card, 8000); await sleep(200); const out = [tip(), vis($('nbB1')) && +getComputedStyle($('nbB1')).opacity, vis($('nbB2')) && +getComputedStyle($('nbB2')).opacity]; const t0 = performance.now(); press(0); await waitFor(() => S.phase !== 'pick', 5000); out.push(performance.now() - t0 < 900, now()); return out`);
      eq(r, [null, 1, 1, true, ['aim', 2]], 'without motion'); noErrors();
    });
    test('with two pairs, one after the other: each one looks at its own balls, and then the cart takes everybody to the ball of the pair farther from the hole, the driver being the first of them', () => {
      fresh(FOUR);
      const r = choose(`pairs(); const out = []; await both(spot(.55), spot(.5)); out.push(ask()); press(0); await waitFor(() => S.phase !== 'pick', 5000); out.push(now(), S.phase); await both(spot(.45), spot(.38, 5)); out.push(S.cur, ask()); press(1); await waitFor(() => S.phase !== 'pick', 5000); out.push(S.phase, S.cur, CT.pax.slice().sort().join(), at2(2).join() === spot(.38, 5).map(r1).join());
        await waitFor(() => CT.seated, 8000); cartGo(); await waitFor(() => CT.near, 60000); cartGo(); await sleep(300); out.push(now(), Math.hypot(S.ct.x - cur().x, S.ct.y - cur().y) < 30); to(spot(.7)); out.push(now(), S.phase); return out`);
      eq(r, [['1ra Ana Fairway', '2da Luis Fairway'], ['aim', 2], 'aim', 2, ['1ra Eva Fairway', '2da Leo Fairway'], 'cart', 2, '0,1,3', true, ['aim', 2], true, ['aim', 3], 'aim'], 'both pairs'); noErrors();
    });
    test('on the course there is one ball for each pair, and the two that were hit until they choose; and nobody of the pair stands on top of the other', () => {
      fresh(FOUR);
      const r = choose(`const seen = () => S.players.map((_, i) => balls[i].b.visible ? 1 : 0).join(''), gap = () => { let m = 99; const P = G.filter(g => g.root.visible && g.seat <= 0 && g.ad).map((g, i) => G.indexOf(g) === S.cur ? g.ad.P : g.ia.P); for (let i = 0; i < P.length; i++) for (let j = 0; j < i; j++) m = Math.min(m, Math.hypot(P[i].x - P[j].x, P[i].z - P[j].z)); return m };
        pairs(); await sleep(400); const out = [seen()], G2 = [gap()]; to(spot(.5)); await sleep(300); out.push(seen()); G2.push(gap()); to(spot(.6)); await sleep(300); out.push(seen()); const lie2 = [0, 1].map(i => [balls[i].b.position.x, balls[i].b.position.z].map(r1).join()); out.push(lie2.join() === [spot(.5), spot(.6)].map(p => p.map(r1).join()).join()); take(1); await sleep(300); out.push(seen()); G2.push(gap()); return [out, G2.map(v => Math.round(v * 100) / 100)]`);
      eq(r[0], ['1010', '1110', '1110', true, '1010'], 'the balls'); yes(r[1].every(v => v > .85), `golfers at ${r[1].join(', ')} yd from one another`); noErrors();
    });
    test('the choice fits in every phone: the two buttons whole, large enough for a finger, and clear of the tabs and of the hands; and the notice of having to choose is seen, clear of them', () => {
      fresh(FOUR); const bad = [];
      for (const [w, H] of [[914, 411], [800, 360], [740, 360], [1024, 480], [667, 375], [640, 360]]) { size(w, H);
        const r = choose(`pairs({names: ['Maximiliano', 'Bartolomé de las Casas', 'Eva', 'Leo'], accs: [null, null]}); to(spot(.55), 'water'); to(spot(.5, 90), 'ob'); await waitFor(card, 8000); await waitFor(() => NB.pt === 0, 9000); await sleep(500); const R = e => e.getBoundingClientRect(), hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1, B = btns().map(R), out = [];
          for (const b of B) { if (b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight) out.push('outside'); if (b.width < 70 || b.height < 56) out.push('small ' + Math.round(b.width) + 'x' + Math.round(b.height)) } if (hit(B[0], B[1])) out.push('one over the other'); for (const t of [$('cSet'), $('cMenu')]) if (B.some(b => hit(b, R(t)))) out.push('over ' + t.id);
          for (const b of btns()) { const r = R(b); for (const e of b.querySelectorAll('*')) { const q = R(e); if (q.width && (q.left < r.left - 1 || q.right > r.right + 1 || q.bottom > r.bottom + 1 || q.top < r.top - 1)) out.push('the text comes out: ' + e.textContent) } }
          const T = $('cardT').querySelector('.ct'), t = R(T); if (B.some(b => hit(b, t))) out.push('over the title'); if (T.scrollWidth > T.clientWidth + 1) out.push('the title is cut');
          closeNB(); await sleep(450); const n = $('toast'), q = R(n); n.style.pointerEvents = 'auto'; const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); n.style.pointerEvents = ''; if (!/elijan/.test(n.textContent) || !n.classList.contains('on') || !n.contains(top)) out.push('the notice is not seen');
          if (B.some(b => hit(b, q)) || q.bottom > innerHeight) out.push('the notice is over a button: ' + [q.top, q.bottom, ...B.map(b => b.bottom)].map(Math.round)); return out`);
        if (r.length) bad.push([w + 'x' + H, r]) }
      viewport(); eq(bad, [], 'by size'); noErrors();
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
