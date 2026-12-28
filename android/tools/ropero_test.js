#!/usr/bin/env node
/* Tests the wardrobe: what each account wears, how it is drawn, the screen where it is chosen, and the friends who play with their own account,
   in a real browser held sideways like the user's phone.
   It builds the bundle, serves it with a door into the game's own code (test-only: __ev runs a text where the game's functions are)
   and drives agent-browser.
   Run: node android/tools/ropero_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-ropatest-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'};
const DOOR = 'const hot=window.claude?.hot;';

/* test-only, first thing in <head>: page errors, the phone bridge, with ?coarse a touch screen as the phone reports it, with ?calm someone
   who asks for less motion, and a clock the test can drive (see cart_test.js) */
const PRELUDE = `<script>
(() => {
  const q = new URLSearchParams(location.search);
  /* the letter with the news has been read, but with ?carta */
  if (!q.has('carta')) try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }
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
/* the colours, as they are written in ROPA, that the part k of a mesh is painted with (all of it without k), in alphabetical order */
const hex = (a, i) => '#' + new THREE.Color(a.getX(i), a.getY(i), a.getZ(i)).convertLinearToSRGB().getHexString();
const paint = (m, k) => { const g = m.geometry.attributes, s = new Set(); for (let i = 0; i < g.aC.count; i++) if (k == null || Math.round(g.aQ.getX(i)) === k) s.add(hex(g.aC, i)); return [...s].sort() };
/* puts clothes on whoever plays, as the wardrobe does: in the account, which is saved */
const put = o => { Object.assign(me().look, o); accSave() };
/* a picture of the first golfer standing with the arms down, from d yards at the height y, turned a radians from the front: its pixels. Always in the same light */
const PX = 200;
const photo = (y, d, a = 0) => { const g = G[0], rt = window.__rt || (window.__rt = new THREE.WebGLRenderTarget(PX, PX, {encoding: THREE.sRGBEncoding})), c = new THREE.PerspectiveCamera(40, 1, .05, 60), f = Math.atan2(U.uSun.value.z, U.uSun.value.x), ad = idleAd(g, -9, 0, f), free = {lh: new THREE.Vector3(), rh: new THREE.Vector3()};
  hsAt(free.lh, ad, .21, .84, .05); hsAt(free.rh, ad, -.21, .84, .05); g.see(false); g.free = free; pose(g, ad, 0, hsAt(new THREE.Vector3(), ad, 0, 1.6, 6), 0); g.free = null; for (const k of g.clubs) k.visible = false;
  hsAt(c.position, ad, Math.sin(a) * d, y, Math.cos(a) * d); c.lookAt(hsAt(new THREE.Vector3(), ad, 0, y, 0)); c.updateMatrixWorld(); scene.updateMatrixWorld();
  const px = new Uint8Array(PX * PX * 4); aside(() => { renderer.setRenderTarget(rt); renderer.render(scene, c); renderer.readRenderTargetPixels(rt, 0, 0, PX, PX, px) }); return px };
/* the same of the cart, from the place p, looking at the place t, both in the cart's own metres (+x the driver's left, +y up, +z ahead) */
const cartPhoto = (p, t) => { const rt = window.__rt || (window.__rt = new THREE.WebGLRenderTarget(PX, PX, {encoding: THREE.sRGBEncoding})), c = new THREE.PerspectiveCamera(40, 1, .05, 60), M = CART.g.matrixWorld; scene.updateMatrixWorld(); c.position.set(...p).applyMatrix4(M); c.lookAt(new THREE.Vector3(...t).applyMatrix4(M)); c.updateMatrixWorld();
  const px = new Uint8Array(PX * PX * 4); aside(() => { renderer.setRenderTarget(rt); renderer.render(scene, c); renderer.readRenderTargetPixels(rt, 0, 0, PX, PX, px) }); return px };
/* the patterns, and the colours they are drawn in, of the part k of a mesh */
const cloth = (m, k) => { const g = m.geometry.attributes, s = new Set(); for (let i = 0; i < g.aP.count; i++) if (Math.round(g.aQ.getX(i)) === k) s.add(g.aP.getX(i) + ' #' + [g.aP.getY(i), g.aP.getZ(i), g.aP.getW(i)].map(v => v.toString(16).padStart(2, '0')).join('')); return [...s].sort() };
const body = () => CART.g.getObjectByName('carroCuerpo');
/* how much two pictures differ: the share of the pixels, in %, that are clearly of another colour */
const apart = (p, q) => { let n = 0; for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 40) n++; return n / p.length * 400 };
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
    let ok = false;
    try { ok = js(`return !!(${cond})`) } catch (e) { /* page loading */ }
    if (ok) return;
    if (Date.now() > end) throw new Error('timed out waiting for ' + cond);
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
  /* accounts as they are kept in the phone: people('Ana', {cam: 3}, 'Luis') is Ana with that look, who plays, and Luis */
  const people = (...a) => { const users = {}; let n = 0; for (const x of a) if (typeof x === 'string') users['u' + ++n] = {name: x}; else users['u' + n].look = x; return {v: 1, act: 'u1', users, prefs: {}, su: null} };
  const fresh = keep => { open(PHONE, keep); open.at = PHONE };
  try {
    viewport();
    ab('get', 'url');

    /* ---- what an account wears */
    const PARTS = {cam: 8, bus: 6, pan: 6, cin: 5, zap: 4, cab: 7, gaf: 2, piel: 6, gua: 2, car: 8, tal: 8, tap: 5};
    test('every part of the wardrobe has its options, each with a name of its own', () => {
      fresh();
      eq(js(`return Object.fromEntries(Object.entries(ROPA).map(([k, L]) => [k, L.length]))`), PARTS, 'options');
      eq(js(`return Object.entries(ROPA).filter(([k, L]) => new Set(L.map(o => o[0])).size !== L.length || L.some(o => typeof o[0] !== 'string' || !o[0])).map(e => e[0])`), [], 'parts with a name missing or twice');
    });
    const LOOK = {cam: 3, bus: 2, pan: 5, cin: 4, zap: 3, cab: 6, gaf: 1, piel: 4, gua: 1, car: 7, tal: 6, tap: 4, sin: ['vieja-escuela.ogg']};
    test('an account keeps its look when the game is closed, and in the file it is exported to', () => {
      fresh(people('Ana', LOOK));
      eq(js(`return me().look`), LOOK, 'look after opening the game');
      eq(js(`me().look.pan = 2; accSave(); return JSON.parse(localStorage.getItem('hoyo19-cuenta')).users.u1.look.pan`), 2, 'trousers saved');
      const f = js(`let out; H19.saveFile = (n, d, cb) => { out = d; __h19Saved(cb, true) }; openStats(); $('stExp').click(); await waitFor(() => out); return JSON.parse(out).user.look`);
      eq(f, {...LOOK, pan: 2}, 'look in the exported file');
      const r = js(`const dt = new DataTransfer(); dt.items.add(new File([JSON.stringify({app: 'hoyo19', v: 1, user: {name: 'Eva', look: ${JSON.stringify(LOOK)}}})], 'eva.json')); $('impF').files = dt.files; $('impF').dispatchEvent(new Event('change')); await waitFor(() => me() && me().name === 'Eva'); return me().look`);
      eq(r, LOOK, 'look of the imported account');
      noErrors();
    });
    test('an account from before the wardrobe, and one with a damaged look, wear the first clothes in what is missing', () => {
      fresh(people('Ana', 'Luis', {cam: 99, bus: -1, pan: '2', cin: 1.5, zap: null, cab: 2, gaf: true, sin: ['../x', 'vieja-escuela.ogg', 7, 'vieja-escuela.ogg']}, 'Eva', 'rota'));
      const [ana, luis, eva] = js(`return ['u1', 'u2', 'u3'].map(k => ACC.users[k].look)`);
      const first = js(`return lookFix(null)`);
      eq(ana, first, 'an account without a look'); eq(eva, first, 'a look that is only a word');
      eq(luis, {...first, cab: 2, sin: ['vieja-escuela.ogg']}, 'a damaged look');
      noErrors();
    });
    test('a round knows the account of each player; one saved before the wardrobe belongs to the first', () => {
      fresh(people('Ana', 'Luis'));
      eq(js(`hideAll(); makeGame(['Ana', 'Eva', 'Luis'], 'prueba', 3, '0', 'sol', {accs: ['u1', null, 'u2']}); return [S.acc, ...[0, 1, 2, 3].map(i => accOf(i) && accOf(i).name)]`), ['u1', 'Ana', null, 'Luis', null], 'accounts of a new round');
      js(`const s = JSON.parse(JSON.stringify(S)); delete s.accs; claude.hot.snapshot(null); localStorage.setItem('hoyo19-app-ronda', JSON.stringify({v: '1.0', s})); return 1`);
      ab('reload'); open.at = null; until(`S && !S.bg && !$('load')`, 90000);
      eq(js(`return [S.players.length, S.phase, ...[0, 1, 2].map(i => accOf(i) && accOf(i).name)]`), [3, 'aim', 'Ana', null, null], 'accounts of an old round');
      noErrors();
    });

    /* ---- the clothes on the golfer */
    test('without an account the four players wear what they always wore', () => {
      open.at = null; round(4);
      const r = js(`return G.map((g, i) => [PCOL[i], paint(g.body, 0), paint(g.body, 1), paint(g.body, 2)])`), pan = ['#2d3542', '#d9cfb6', '#474d57', '#26324c'];
      r.forEach(([col, torso, arms, legs], i) => {
        eq(torso, ['#2a2320', '#f6f6f2', col, pan[i]].sort(), `belt, collar, shirt and trousers of player ${i + 1}`);
        eq(arms, ['#efc09a', '#f6f6f2', '#fafafa', col].sort(), `skin, cuff, glove and sleeve of player ${i + 1}`);
        eq(legs, [pan[i]], `legs of player ${i + 1}`);
      });
      noErrors();
    });
    test('in a round each player wears the clothes of their account, and a guest those of a guest', () => {
      fresh(people('Ana', {cam: 4, pan: 5, gua: 1, piel: 5}, 'Luis', {cam: 5, pan: 1}));
      js(`hideAll(); makeGame(['Ana', 'Eva', 'Luis'], 'prueba', 3, '0', 'sol', {accs: ['u1', null, 'u2']}); hud(); await sleep(600); return 1`);
      const C = js(`return {cam: ROPA.cam.map(o => o[1]), pan: ROPA.pan.map(o => o[1]), piel: ROPA.piel.map(o => o[1]), gua: ROPA.gua.map(o => o[1]), pcol: PCOL}`);
      const r = js(`return [0, 1, 2].map(i => [paint(G[i].body, 1), paint(G[i].body, 2)])`), has = (L, c, what) => yes(L.includes(c), `${what}: ${c} is not among ${L}`);
      has(r[0][0], C.cam[4], 'Ana, sleeve'); has(r[0][0], C.piel[5], 'Ana, skin'); has(r[0][0], C.gua[1], 'Ana, glove'); eq(r[0][1], [C.pan[5]], 'Ana, trousers');
      has(r[1][0], C.pcol[1], 'the guest, sleeve'); eq(r[1][1], ['#d9cfb6'], 'the guest, trousers');
      has(r[2][0], C.cam[5], 'Luis, sleeve'); eq(r[2][1], [C.pan[1]], 'Luis, trousers');
      noErrors();
    });
    /* from where each part is looked at: height, distance and turn; and the least that two of its options must differ, in % of the picture */
    const SHOTS = {cam: [1.2, 1.5, 0, 2.5], bus: [1.2, 1.7, .5, 2.5], pan: [.5, 1.8, 0, 2.5], cin: [1, .7, .45, 1], zap: [.08, 1, .5, 2.5], cab: [1.68, .9, .3, 2.5], gaf: [1.6, .7, 0, 2], piel: [1.6, .7, 0, 2.5], gua: [.85, .9, .7, 1]};
    test('every piece of clothing is seen on the golfer, and no two look alike', () => {
      fresh(people('Ana'));
      js(`hideAll(); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']}); hud(); await sleep(900); return 1`);
      const bad = [];
      for (const [k, [y, d, a, min]] of Object.entries(SHOTS)) {
        const r = js(`const P = ROPA.${k}.map((_, i) => { put({${k}: i}); return photo(${y}, ${d}, ${a}) }), L = []; put({${k}: LOOK0.${k} || 0});
          P.forEach((p, i) => { for (let j = 0; j < i; j++) L.push([apart(p, P[j]), ROPA.${k}[j][0], ROPA.${k}[i][0]]) }); return L.sort((a, b) => a[0] - b[0])[0]`);
        console.log(`       ${k}: the two most alike differ in ${r1(r[0])} % (${r[1]} and ${r[2]})`);
        if (r[0] < min) bad.push(`${k}: ${r[1]} and ${r[2]} differ only in ${r1(r[0])} %`);
      }
      eq(bad, [], 'too much alike'); noErrors();
    });
    test('the patterns go round the body without a cut at the back', () => {
      const r = js(`const L = []; for (const [k, n] of [['cam', 8], ['bus', 6]]) for (let i = k === 'bus' ? 1 : 0; i < n; i++) { put({[k]: i}); const p = photo(1.2, .9, Math.PI + .013);
          /* a cut would be a thin line down the middle of the back (the picture is turned a little so that it does not fall between two blocks of pixels), unlike what there is at both sides of it, that is nowhere else in the pattern */
          const at = (x, y) => { const o = (y * PX + x) * 4; return p[o] + p[o + 1] + p[o + 2] }, line = (x, y) => { let v = 0; for (let q = x - 1; q <= x + 1; q++) v = Math.max(v, Math.min(Math.abs(at(q, y) - at(q - 4, y)), Math.abs(at(q, y) - at(q + 4, y)))); return v };
          let cut = 0, rows = 0; for (let y = 50; y < 130; y++) { rows++; let side = 0; for (let d = 6; d < 34; d++) side = Math.max(side, line(100 - d, y), line(100 + d, y)); if (line(100, y) > side * 1.2 + 12) cut++ }
          L.push([k + ' ' + ROPA[k][i][0], cut / rows]); put({[k]: 0}) } return L`), bad = r.filter(q => q[1] > .3);
      eq(bad, [], 'cut at the back'); noErrors();
    });
    test('the sweater has long sleeves, to the wrist, and leaves the belt in sight', () => {
      const f = `const q = G[0].body.geometry.attributes, sw = ROPA.bus[1][1], sh = ROPA.cam[0][1]; const rows = (k, c) => { let a = 9, b = -9; for (let i = 0; i < q.aC.count; i++) if (Math.round(q.aQ.getX(i)) === k && hex(q.aC, i) === c) { a = Math.min(a, q.aQ.getY(i)); b = Math.max(b, q.aQ.getY(i)) } return [Math.round(a * 100) / 100, Math.round(b * 100) / 100] };`;
      const only = js(`put({bus: 0}); ${f} return {sleeve: rows(1, sh), torso: rows(0, sh)}`), over = js(`put({bus: 1}); ${f} return {sleeve: rows(1, sw), torso: rows(0, sw), belt: rows(0, ROPA.cin[0][1]), shirt: paint(G[0].body, 1).includes(sh)}`);
      yes(only.sleeve[1] < .75, `the sleeve of the shirt goes to ${only.sleeve[1]} (the elbow is 1, the wrist 2)`);
      yes(over.sleeve[1] > 1.65 && over.sleeve[1] < 1.76, `the sleeve of the sweater goes to ${over.sleeve[1]}`);
      yes(over.belt[1] <= .05 && over.torso[0] >= .04, `the belt goes up to ${over.belt[1]} and the sweater down to ${over.torso[0]}`); eq(over.shirt, false, 'shirt sleeves over the sweater');
      js(`put({bus: 0}); return 1`); noErrors();
    });
    test('the hats have a brim all round, and whoever plays never sees their own hat or glasses', () => {
      const r = js(`const box = () => { const g = G[0].head.geometry; g.computeBoundingBox(); return g.boundingBox }, out = ROPA.cab.map((o, i) => { put({cab: i, gaf: 1}); const b = box(), a = G[0].head.geometry.attributes, far = new Set(); for (let v = 0; v < a.position.count; v++) if (Math.hypot(a.position.getX(v), a.position.getY(v), a.position.getZ(v) - .085) > .19) far.add(Math.round(a.aQ.getX(v))); return [o[0], b.max.x, -b.min.z, [...far].sort()] }); put({cab: 0, gaf: 0}); return out`);
      for (const [n, side, back, far] of r) {
        if (/^Sombrero/.test(n)) yes(side > .18 && back > .18, `${n}: the brim reaches ${side.toFixed(2)} at the side and ${back.toFixed(2)} at the back`); else yes(side < .15 && back < .15, `${n} has a brim`);
        yes(far.every(k => [3, 4, 7].includes(k)), `${n}: its owner would see the parts ${far}`);
      }
    });
    test('the hands that hold the card and the rangefinder wear the glove and the sleeve of now', () => {
      const f = `if (!$('mCard').classList.contains('on')) openNB(); await waitFor(() => NB.open && !NB.busy); const h = document.querySelector('#nb .hL'), r = h.height / HP.h, d = h.getContext('2d').getImageData(Math.round((HP.w - HP.c + .5) * r), Math.round((HP.c - .4) * r), 1, 1).data, s = h.getContext('2d').getImageData(Math.round(h.width * .2), 0, 1, h.height).data; let sl = null; for (let i = 0; i < s.length; i += 4) if (s[i + 3] > 250) { sl = [s[i], s[i + 1], s[i + 2]]; break } closeNB(); await waitFor(() => !$('mCard').classList.contains('on')); return {glove: [...d].slice(0, 3), sleeve: sl}`;
      const a = js(f), b = js(`put({gua: 1, bus: 5}); ${f}`); js(`put({gua: 0, bus: 0}); return 1`);
      yes(Math.min(...a.glove) > 150, `white glove: ${a.glove}`); yes(Math.max(...b.glove) < 90, `black glove: ${b.glove}`);
      yes(a.sleeve && a.sleeve[2] > a.sleeve[0] + 60, `blue sleeve: ${a.sleeve}`); yes(b.sleeve && b.sleeve[0] > b.sleeve[2], `sleeve of the cream sweater: ${b.sleeve}`);
      noErrors();
    });
    /* ---- the cart, the bags and the radio */
    test('without an account the cart, the bags and the radio are those of always', () => {
      fresh(); round(4);
      const r = js(`return {white: paint(body()).includes('#f3f2ee'), bags: CART.bags.map(b => [paint(b, 11), cloth(b, 11)]), pcol: PCOL, songs: RADIO.songs.map(s => s.name)}`);
      eq(r.white, true, 'white cart'); r.bags.forEach(([c, p], i) => { eq(c, [r.pcol[i]], `bag of player ${i + 1}`); eq(p.map(q => q.split(' ')[0]), ['0'], `pattern of the bag of player ${i + 1}`) });
      eq(r.songs, ['Que Suba La Marea', 'Vieja Escuela', 'Playa y Rumba', 'Fuego en la Disco', 'Golfito Alegre'], 'songs'); noErrors();
    });
    test('the cart and the radio are as the first player likes them, and each bag as its owner does', () => {
      fresh(people('Ana', {car: 3, tal: 6, tap: 2, sin: ['vieja-escuela.ogg', 'golfito-alegre.ogg']}, 'Luis', {car: 5, tal: 5, tap: 4, sin: ['que-suba-la-marea.ogg']}));
      const R = js(`return ROPA`), look = () => js(`return {cart: paint(body()), bags: CART.bags.slice(0, 3).map(b => [paint(b, 11), cloth(b, 11)]), songs: RADIO.songs.map(s => s.name), pcol: PCOL}`);
      js(`hideAll(); makeGame(['Ana', 'Eva', 'Luis'], 'prueba', 3, '0', 'sol', {accs: ['u1', null, 'u2']}); hud(); await sleep(400); return 1`);
      let r = look();
      yes(r.cart.includes(R.car[3][1]) && !r.cart.includes('#f3f2ee'), `the cart of Ana is ${r.cart}`);
      eq(r.bags[0], [[R.tal[6][1]], ['4 ' + R.tal[6][2]]], 'bag of Ana'); eq(r.bags[1][0], [r.pcol[1]], 'bag of the guest'); eq(r.bags[2], [[R.tal[5][1]], ['8 ' + R.tal[5][2]]], 'bag of Luis');
      eq(r.songs, ['Que Suba La Marea', 'Playa y Rumba', 'Fuego en la Disco'], 'songs of Ana');
      js(`makeGame(['Luis', 'Ana'], 'prueba', 3, '0', 'sol', {accs: ['u2', 'u1']}); hud(); await sleep(400); return 1`); r = look();
      yes(r.cart.includes(R.car[5][1]), `the cart of Luis is ${r.cart}`); eq(r.songs.length, 4, 'songs of Luis'); eq(r.bags[1][0], [R.tal[6][1]], 'bag of Ana, second player');
      js(`makeGame(['Eva', 'Ana'], 'prueba', 3, '0', 'sol', {accs: [null, 'u1']}); hud(); await sleep(400); return 1`); r = look();
      yes(r.cart.includes('#f3f2ee'), `the cart of a guest is ${r.cart}`); eq(r.songs.length, 5, 'songs of a guest'); noErrors();
    });
    test('every colour of the cart and of the bag, and every pattern of the bag, is told from the others', () => {
      fresh(people('Ana'));
      js(`hideAll(); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']}); hud(); await sleep(900); return 1`);
      const bad = [], V = {car: ['[2.4,1.5,2.4]', '[0,.6,.3]', 8], tal: ['[.9,1.5,-2.9]', '[.4,1,-1.3]', 4], tap: ['[.9,1.5,-2.6]', '[.4,1,-1.3]', 1]};
      for (const [k, [p, t, min]] of Object.entries(V)) {
        const r = js(`const P = ROPA.${k}.map((_, i) => { put({${k}: i}); return cartPhoto(${p}, ${t}) }), L = []; put({${k}: 0});
          P.forEach((p, i) => { for (let j = 0; j < i; j++) L.push([apart(p, P[j]), ROPA.${k}[j][0], ROPA.${k}[i][0]]) }); return L.sort((a, b) => a[0] - b[0])[0]`);
        console.log(`       ${k}: the two most alike differ in ${r1(r[0])} % (${r[1]} and ${r[2]})`);
        if (r[0] < min) bad.push(`${k}: ${r[1]} and ${r[2]} differ only in ${r1(r[0])} %`);
      }
      eq(bad, [], 'too much alike'); noErrors();
    });
    test('the 19B of the bag can be read whatever its colour', () => {
      const r = js(`const lum = h => { const c = LC(h); return .2126 * c.r + .7152 * c.g + .0722 * c.b }, out = ROPA.tal.map((o, i) => { put({tal: i}); const b = CART.bags[0], t = b.children[0].material.map.image, d = t.getContext('2d').getImageData(0, 0, t.width, t.height).data; let ink = null; for (let q = 0; q < d.length; q += 4) if (d[q + 3] === 255) { ink = '#' + [d[q], d[q + 1], d[q + 2]].map(v => v.toString(16).padStart(2, '0')).join(''); break }
          const x = [lum(ink), lum(outfit(0).t3)].sort((a, b) => b - a); return [o[0], (x[0] + .05) / (x[1] + .05)] }); put({tal: 0}); return out`);
      for (const [n, c] of r) yes(c > 3, `${n}: the letters have a contrast of ${c.toFixed(2)}`);
    });
    test('a song taken off the radio is not heard, the one that plays goes on, and without any it says where to put them', () => {
      fresh(people('Ana'));
      const r = js(`hideAll(); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']}); hud(); radioSet(true); radioNext(); radioNext(); const now = () => (RADIO.songs[RADIO.i] || {}).name, a = now(); put({sin: ['que-suba-la-marea.ogg', 'golfito-alegre.ogg']}); const b = now(), list = []; for (let i = 0; i < 4; i++) { radioNext(); list.push(now()) }
        put({sin: ['playa-y-rumba.ogg']}); const c = [RADIO.songs.some(s => s.name === 'Playa y Rumba'), !!now()]; put({sin: SONGS.map(s => s.f)}); const d = [RADIO.songs.length, $('cNext').disabled, $('toast').textContent]; put({sin: []}); radioSet(false); return {a, b, list, c, d, all: RADIO.songs.length}`);
      eq([r.a, r.b], ['Playa y Rumba', 'Playa y Rumba'], 'song before and after taking off others'); eq(r.list, ['Fuego en la Disco', 'Vieja Escuela', 'Playa y Rumba', 'Fuego en la Disco'], 'the next ones');
      eq(r.c, [false, true], '[the song taken off is still there, another one plays]'); eq(r.d.slice(0, 2), [0, true], '[songs, next button off]'); yes(/Personalización/.test(r.d[2]), `the notice says: ${r.d[2]}`); eq(r.all, 5, 'songs once they are back'); noErrors();
    });
    test('a round or the practice that starts straight from the welcome screen has everybody in their own clothes', () => {
      const keep = people('Ana', {pan: 5, cam: 3, bus: 0}, 'Luis', {pan: 3});
      for (const start of [`makeGame(['Ana', 'Luis'], 'prueba', 3, '0', 'sol', {accs: ['u1', 'u2']})`, `makePractice(['Ana', 'Luis'], ['u1', 'u2'])`]) {
        fresh(keep); const r = js(`const by = !!HL; hideAll(); ${start}; await sleep(300); return [by, paint(G[0].body, 2), paint(G[1].body, 2), ROPA.pan[5][1], ROPA.pan[3][1]]`);
        eq(r[0], true, 'clothes by chance before'); eq([r[1], r[2]], [[r[3]], [r[4]]], `trousers of Ana and Luis after ${start.slice(0, 12)}`);
      }
      noErrors();
    });
    test('on the welcome screen the golfers wear something else every time, by chance: different from each other and nothing golden; in the menu everybody has their own clothes back', () => {
      const keep = people('Ana', {pan: 5, cam: 3, bus: 0}, 'Luis', {pan: 3}); Object.assign(keep.users.u1, {logros: {h19q: '2026-12-01', h19: '2026-12-01'}, oro: 'gua', caja: false});
      const home = () => js(`return {on: [0, 1].map(i => JSON.stringify(G[i].on)), top: [0, 1, 2, 3].map(i => [outfit(i).s, outfit(i).s2, outfit(i).sp, outfit(i).long].join()), oro: [0, 1, 2, 3].map(i => outfit(i).oro).join('')}`), seen = [];
      for (let i = 0; i < 2; i++) { if (i) { ab('open', PHONE + '&escena=2'); open.at = null; until(`document.querySelector('.modal.on')`, 90000) } else open(PHONE + '&escena=2', keep); seen.push(home()) }
      const r = js(`const on = () => JSON.stringify(G[0].on), menu = async () => { $('hGo').click(); await waitFor(() => screen() === 'mMenu', 9000); await sleep(60) }; await menu(); const own = on(), out = {gold: outfit(0).oro, pan: outfit(0).p, own: [], home: []}; for (let i = 0; i < 6; i++) { $('mHomeB').click(); await sleep(60); out.home.push({on: [0, 1].map(i => JSON.stringify(G[i].on)), top: [0, 1, 2, 3].map(i => [outfit(i).s, outfit(i).s2, outfit(i).sp, outfit(i).long].join()), oro: [0, 1, 2, 3].map(i => outfit(i).oro).join('')}); await menu(); out.own.push(on() === own) } out.is = own; return out`);
      seen.push(...r.home); const all = seen.flatMap(s => s.on); eq(new Set(all).size, 16, 'different golfers in eight openings'); eq(all.includes(r.is), false, 'the look of Ana among them');
      for (const s of seen) { eq(new Set(s.top).size, 4, 'different shirts among the four'); eq(s.oro, '', 'golden things on the welcome screen') }
      eq([r.gold, r.pan, r.own], ['gua', js(`return ROPA.pan[5][1]`), Array(6).fill(true)], 'in the menu: [the golden glove, the trousers of Ana, the same look each time]');
      /* another account is chosen there: the scene goes on as it was, and the menu has the clothes of that one */
      js(`$('mHomeB').click(); await sleep(60); return 1`); const a = home().on; js(`$('hList').click(); document.querySelector('[data-acc=u2]').click(); await sleep(150); return 1`); eq(home().on, a, 'the golfers with another account'); eq(js(`$('hGo').click(); await waitFor(() => screen() === 'mMenu', 9000); await sleep(100); return paint(G[0].body, 2)`), [js(`return ROPA.pan[3][1]`)], 'trousers of Luis');
      eq(js(`$('mHomeB').click(); await sleep(60); $('hList').click(); $('hGuest').click(); await waitFor(() => screen() === 'mMenu', 9000); await sleep(100); return paint(G[0].body, 2)`), ['#2d3542'], 'trousers of a guest'); noErrors();
    });
    test('changing clothes compiles nothing and leaves nothing behind in the graphics card', () => {
      fresh(people('Ana'));
      const r = js(`hideAll(); makeGame(['Ana'], 'prueba', 3, '0', 'sol', {accs: ['u1']}); hud(); await sleep(900); const all = async () => { for (const k of ${JSON.stringify([...Object.keys(SHOTS), 'car', 'tal', 'tap'])}) for (let i = 0; i < ROPA[k].length; i++) { put({[k]: i}); await sleep(25) } put(lookFix(null)); await sleep(60) }; const I = renderer.info, p = I.programs.length; await all(); const g = I.memory.geometries, t = I.memory.textures; await all(); return {p: I.programs.length - p, g: I.memory.geometries - g, t: I.memory.textures - t}`);
      eq(r, {p: 0, g: 0, t: 0}, '[new programs, geometries and textures left behind]'); noErrors();
    });

    /* ---- the menu and the screen «Personalización» */
    const SIZES = [[914, 411], [800, 360], [740, 360], [1024, 480]], onMenu = () => until(`document.querySelector('.modal.on')?.id === 'mMenu'`), TABS = ['cam', 'bus', 'pan', 'cin', 'zap', 'gua', 'cab', 'gaf', 'piel', 'car', 'tal', 'sin'];
    const boxes = `const R = e => { const r = e.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom} };`;
    test('menu: «Personalización» is under «Jugar», as wide and half as tall, and the menu still fits', () => {
      fresh(people('Ana')); js(`toMenu(); return 1`); onMenu();
      for (const [w, h] of SIZES) {
        size(w, h); sleepSync(500);
        const r = js(`${boxes} const c = document.querySelector('#mMenu .card'); return {play: R($('mPlay')), ropa: R($('mRopaB')), reto: R($('tReto')), prac: R($('mPrac')), stat: R($('mStat')), over: c.scrollHeight - c.clientHeight, cut: [...document.querySelectorAll('#mMenu .tile b, #mMenu .tile small')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)}`), at = `${w}x${h}`;
        yes(r.ropa.h / r.play.h > .44 && r.ropa.h / r.play.h <= .51, `${at}: it is ${r1(r.ropa.h)} px tall and «Jugar» ${r1(r.play.h)}`);
        yes(Math.abs(r.ropa.w - r.play.w) < 1 && Math.abs(r.ropa.x - r.play.x) < 1 && r.ropa.y > r.play.b, `${at}: under «Jugar» and as wide`);
        yes(Math.abs(r.ropa.y - r.stat.y) < 1.5 && Math.abs(r.ropa.b - r.stat.b) < 1.5 && Math.abs(r.play.y - r.reto.y) < 1.5, `${at}: not in line with the tiles on the right`);
        yes(r.over <= 0, `${at}: the menu does not fit by ${r.over} px`); eq(r.cut, [], `${at}: texts cut`);
      }
      viewport(); noErrors();
    });
    test('every part of the wardrobe fits on the phone, with its options in sight and nothing cut', () => {
      fresh(people('Ana', {sin: ['vieja-escuela.ogg']})); js(`toMenu(); return 1`); onMenu(); js(`$('mRopaB').click(); return 1`); until(`document.querySelector('.modal.on')?.id === 'mRopa'`);
      const n = {cam: 8, bus: 6, pan: 6, cin: 5, zap: 4, gua: 2, cab: 7, gaf: 2, piel: 6, car: 8, tal: 13, sin: 5}, bad = [];
      for (const [w, h] of SIZES) {
        size(w, h); sleepSync(400);
        for (const k of TABS) {
          const r = js(`${boxes} document.querySelector('#ropaBox [data-part=${k}]').click(); await sleep(60); const c = $('ropaBox'), C = R(c), B = [...c.querySelectorAll('button')], out = B.filter(b => { const r = R(b); return r.x < C.x || r.r > C.r + .5 || r.y < C.y || r.b > C.b + .5 }).length, opts = [...c.querySelectorAll('[data-opt],[data-song]')];
            const over = []; for (let i = 0; i < B.length; i++) for (let j = 0; j < i; j++) { const a = R(B[i]), b = R(B[j]); if (Math.min(a.r, b.r) - Math.max(a.x, b.x) > 1 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 1) over.push([B[i].textContent, B[j].textContent]) }
            return {over: c.scrollHeight - c.clientHeight, out, n: opts.length, sel: c.querySelectorAll('[data-part][aria-pressed=true]').length, small: B.filter(b => R(b).h < 34 || R(b).w < 34).map(b => b.textContent + ' ' + Math.round(R(b).w) + 'x' + Math.round(R(b).h)), cut: [...c.querySelectorAll('button b, button small, button span')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => e.textContent), lap: over, left: C.x / innerWidth}`), at = `${w}x${h} ${k}`;
          if (r.over > 0) bad.push(`${at}: ${r.over} px do not fit`); if (r.out) bad.push(`${at}: ${r.out} buttons out of the card`); if (r.n !== n[k]) bad.push(`${at}: ${r.n} options`); if (r.sel !== 1) bad.push(`${at}: ${r.sel} parts chosen`);
          if (r.small.length) bad.push(`${at}: small buttons ${r.small}`); if (r.cut.length) bad.push(`${at}: texts cut ${r.cut}`); if (r.lap.length) bad.push(`${at}: buttons on each other ${JSON.stringify(r.lap[0])}`); if (r.left < .36) bad.push(`${at}: the card leaves ${Math.round(r.left * 100)} % of the width for the golfer`);
        }
      }
      viewport(); eq(bad, [], 'what does not fit'); noErrors();
    });
    /* where the thing being chosen is on the screen: the middle of it, as a share of the width and the height */
    const seen = `const spot = RP.look.clone().project(camera), sx = (spot.x + 1) / 2, sy = (1 - spot.y) / 2;`;
    test('the golfer, the cart and the bag are seen beside the card, whatever is being chosen', () => {
      fresh(people('Ana')); js(`toMenu(); $('mRopaB').click(); return 1`); until(`document.querySelector('.modal.on')?.id === 'mRopa'`); const bad = [];
      for (const [w, h] of [[914, 411], [740, 360]]) {
        size(w, h); sleepSync(500);
        for (const k of TABS) {
          js(`document.querySelector('#ropaBox [data-part=${k}]').click(); return 1`); sleepSync(k === 'car' ? 2600 : 1700);
          const r = js(`${boxes} ${seen} const left = R($('ropaBox')).x / innerWidth; /* what is drawn in the middle of the gap: the golfer or the cart, not the field behind */
            const ray = new THREE.Raycaster(), hit = []; scene.updateMatrixWorld(); for (const [dx, dy] of [[0, 0], [.03, 0], [-.03, 0], [0, .05], [0, -.05]]) { ray.setFromCamera(new THREE.Vector2(spot.x + dx, spot.y + dy), camera); for (const o of [G[0].root, CART.g]) { o.traverse(m => { if (m.isMesh && m.geometry.index) m.geometry.computeBoundingSphere() }); const q = ray.intersectObject(o, true).filter(q => q.object.visible); if (q.length) hit.push(o === CART.g ? 'cart' : 'golfer') } }
            return {sx, sy, left, z: spot.z, hit, both: [G[0].root.visible, CART.g.visible]}`), at = `${w}x${h} ${k}`;
          if (!(r.sx > r.left * .3 && r.sx < r.left * .7 && r.sy > .3 && r.sy < .7 && r.z < 1)) bad.push(`${at}: it is at ${r1(r.sx * 100)} %, ${r1(r.sy * 100)} % and the card starts at ${r1(r.left * 100)} %`);
          const cart = ['car', 'tal', 'sin'].includes(k); if (!r.hit.includes(cart ? 'cart' : 'golfer')) bad.push(`${at}: in the middle there is ${r.hit}`); if (r.both[0] === cart || r.both[1] !== cart) bad.push(`${at}: [golfer, cart] in sight: ${r.both}`);
        }
      }
      viewport(); eq(bad, [], 'what is not where it should'); noErrors();
    });
    /* what whoever dresses sees of the part k once everything has stopped: its pixels, without the things named in off. Where the golfer and the camera go does not wait for the clock */
    const SEE = `const VW = 320, VH = 144, still = (k, drag = 0) => { RP.k = k; RP.drag = drag; for (let i = 0; i < 3; i++) syncModels(); camSnap = true; camUpdate(.016); syncModels(); place(scene); shadowCheck() };
      const sight = (...off) => { const rt = window.__vt || (window.__vt = new THREE.WebGLRenderTarget(VW, VH, {encoding: THREE.sRGBEncoding})), px = new Uint8Array(VW * VH * 4), L = off.map(n => scene.getObjectByName(n)).filter(o => o && o.visible); L.forEach(o => o.visible = false);
        renderer.setRenderTarget(rt); renderer.render(scene, camera); renderer.readRenderTargetPixels(rt, 0, 0, VW, VH, px); renderer.setRenderTarget(null); L.forEach(o => o.visible = true); return px };`;
    test('behind whoever is being dressed is the shop: the same picture on any hole and in any weather, with nothing of the course', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana')); open.at = null;
      const bad = js(`${SEE} const bad = [], first = {}; for (const [seed, wx] of [['prueba', 'sol'], ['otra', 'tor'], ['playa', 'nie'], ['monte', 'ata']]) {
          hideAll(); makeGame(['Ana'], seed, 1, 'mix', 'sol', {accs: ['u1']}); setWx(hole(), wx, 1); applyWeather(); S.bg = true; openRopa(); await sleep(120);
          for (const k of ${JSON.stringify(TABS)}) { still(k); const p = sight('ventana', 'espejo', 'pantalla'); if (!first[k]) { first[k] = p; const n = apart(p, sight('ropero', 'pantalla')); if (n < (k === 'sin' ? 5 : 45)) bad.push(k + ': the shop is only ' + n.toFixed(0) + ' % of the picture') }
            else { const n = apart(p, first[k]); if (n > .3) bad.push(seed + ' ' + wx + ' ' + k + ': ' + n.toFixed(1) + ' % is not the same') } } }
        hideAll(); return bad`);
      eq(bad, [], 'what is seen'); noErrors();
    });
    test('the sign «ROPERO» is read whole beside the golfer when the screen opens, on any phone', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana')); open.at = null; js(`toMenu(); $('mRopaB').click(); return 1`); const bad = [];
      for (const [w, h] of SIZES) {
        size(w, h); sleepSync(500);
        const r = js(`${boxes} ${SEE} still('cam'); const s = scene.getObjectByName('cartel'), b = (s.geometry.computeBoundingBox(), s.geometry.boundingBox), ray = new THREE.Raycaster(), left = R($('ropaBox')).x / innerWidth, bad = [], L = [G[0].root, scene.getObjectByName('muebles'), scene.getObjectByName('cuarto')]; ray.layers.enableAll();
          for (let i = 0; i <= 12; i++) { const p = new THREE.Vector3(b.min.x + (b.max.x - b.min.x) * (.09 + .82 * i / 12), (b.min.y + b.max.y) / 2, b.max.z).applyMatrix4(s.matrixWorld), q = p.clone().project(camera), sx = (q.x + 1) / 2, sy = (1 - q.y) / 2; if (sx < .004 || sx > left || sy < .02) bad.push(i + ' out at ' + sx.toFixed(3) + ' ' + sy.toFixed(3));
            ray.set(camera.position, p.clone().sub(camera.position).normalize()); const hit = ray.intersectObjects(L, true).filter(o => o.object.visible)[0]; if (hit && hit.distance < p.distanceTo(camera.position) - .1) bad.push(i + ' behind ' + (hit.object.name || hit.object.parent.name)) } return bad`);
        if (r.length) bad.push(`${w}x${h}: ${r.slice(0, 4)}`);
      }
      viewport(); eq(bad, [], 'points of the sign that are not seen'); noErrors();
    });
    test('in the shop nothing stands between the camera and what is being dressed, and the camera is inside the room', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana')); open.at = null; js(`toMenu(); $('mRopaB').click(); return 1`); const bad = [];
      for (const [w, h] of [...SIZES, [1366, 768]]) {
        size(w, h); sleepSync(500);
        bad.push(...js(`${SEE} const bad = [], ray = new THREE.Raycaster(), M = scene.getObjectByName('muebles'), C = scene.getObjectByName('cuarto'); ray.layers.enableAll(); for (const m of [M, C]) m.geometry.computeBoundingBox(); const box = C.geometry.boundingBox;
          for (const k of ${JSON.stringify(TABS)}) for (const drag of ['car', 'tal'].includes(k) ? [0, 1.6, 3.2, 4.8] : [0]) { still(k, drag); const c = C.worldToLocal(camera.position.clone()), at = '${w}x${h} ' + k + (drag ? ' turned ' + drag : '');
            if (c.x < box.min.x + .15 || c.x > box.max.x - .15 || c.z > box.max.z - .15 || c.y > box.max.y - .15 || c.y < .1) bad.push(at + ': the camera is at ' + c.toArray().map(v => v.toFixed(1)));
            for (const [dx, dy] of [[0, 0], [.09, 0], [-.09, 0], [0, .2], [0, -.2]]) { const p = RP.look.clone().project(camera); ray.setFromCamera(new THREE.Vector2(p.x + dx, p.y + dy), camera); const hit = ray.intersectObjects([M, C])[0]; if (hit && hit.distance < RP.look.distanceTo(camera.position) - .05) bad.push(at + ': ' + hit.object.name + ' at ' + hit.distance.toFixed(2)) } }
          return bad`));
      }
      viewport(); eq(bad.slice(0, 8), [], `${bad.length} views with something in the way`); noErrors();
    });
    test('the golfer and the cart stand on the carpet, and the cart turns all the way round touching nothing', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana')); open.at = null;
      const r = js(`${SEE} toMenu(); $('mRopaB').click(); await sleep(200); const ray = new THREE.Raycaster(), C = scene.getObjectByName('cuarto'), M = scene.getObjectByName('muebles'), v = new THREE.Vector3(); ray.layers.enableAll();
        const pts = (o, f) => o.traverseVisible(m => { if (!m.isMesh || !m.geometry.attributes.position) return; const a = m.geometry.attributes.position; for (let i = 0; i < a.count; i++) f(v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld)) }), low = o => { let y = 1e9, p; pts(o, q => { if (q.y < y) { y = q.y; p = q.clone() } }); ray.set(p.clone().setY(y + .5), new THREE.Vector3(0, -1, 0)); return y - ray.intersectObject(C)[0].point.y };
        still('zap'); const feet = G[0].feet.map(low); still('car'); const wheels = CART.wh.map(([w]) => low(w)), c = CART.g.position; let far = 0, near = 1e9; pts(CART.g, p => { far = Math.max(far, Math.hypot(p.x - c.x, p.z - c.z)) }); pts(M, p => { near = Math.min(near, Math.hypot(p.x - c.x, p.z - c.z)) }); return {feet, wheels, far, near}`);
      for (const y of [...r.feet, ...r.wheels]) yes(Math.abs(y) < .012, `over the floor: feet ${r.feet.map(v => v.toFixed(3))}, wheels ${r.wheels.map(v => v.toFixed(3))}`);
      yes(r.near > r.far + .1, `the cart takes ${r.far.toFixed(2)} yd round its middle, and the nearest thing is at ${r.near.toFixed(2)}`); noErrors();
    });
    test('opening the shop compiles nothing, opening it again leaves nothing behind, and it is lighter to draw than the course', () => {
      fresh(people('Ana'));
      const r = js(`${SEE} toMenu(); await sleep(900); const I = renderer.info, size = () => { sight(); return [I.render.calls, I.render.triangles] }, sea = size(), p = I.programs.length, bad = [], go = async () => { $('mRopaB').click(); await sleep(150); for (const k of ${JSON.stringify(TABS)}) { document.querySelector('#ropaBox [data-part=' + k + ']').click(); await sleep(60); const n = size(); if (n[0] > sea[0] || n[1] > sea[1]) bad.push(k + ' ' + n + ' against ' + sea) } document.querySelector('#mRopa .mhead .back').click(); await sleep(150) };
        await go(); const g = I.memory.geometries, t = I.memory.textures; await go(); await go(); return {bad, p: I.programs.length - p, g: I.memory.geometries - g, t: I.memory.textures - t}`);
      eq(r, {bad: [], p: 0, g: 0, t: 0}, '[heavier parts, new programs, geometries and textures left behind]'); noErrors();
    });
    test('the shop is made a little at a time while the menu is on, not in the opening animation nor in a round, so that it opens at once; and it opens as well when it is not finished', () => {
      open(PHONE, people('Ana')); open.at = null;
      const r = js(`const real = shopStep; let n = 0; shopStep = () => { n++; real() }; __raf.fake(); await sleep(60); const run = ms => { n = 0; __raf.run(60, ms); return n }, out = {};
        const i = document.createElement('div'); i.id = 'intro'; document.body.append(i); toMenu(); out.intro = run(1000); i.remove(); const at0 = !!SHOP.mk;
        makeGame(['Ana'], 'prueba', 1, 'mix', 'sol', {accs: ['u1']}); out.round = run(1000); toMenu(); out.second = run(1000); out.half = !!SHOP.mk; let k = 0; while (SHOP.mk && k++ < 20) run(1000); out.made = k; out.after = run(1000); out.at0 = at0; return out`);
      eq([r.intro, r.round, r.after, r.half, r.at0], [0, 0, 0, true, true], '[pieces made in the opening animation, in a round, once it is finished; unfinished after a second of menu, before it]'); yes(r.second >= 5 && r.second <= 11, `${r.second} pieces in a second of menu`); yes(r.made <= 8, `finished only after ${r.made} s of menu`);
      open(PHONE, people('Ana')); open.at = null; eq(js(`toMenu(); $('mRopaB').click(); await sleep(300); return [!!SHOP.mk, ['cuarto', 'muebles', 'cartel', 'ventana', 'espejo'].filter(n => !scene.getObjectByName(n))]`), [false, []], 'opened at once: [something left to make, what is missing]'); noErrors();
    });
    test('through the window of the shop the hole is seen, by its own light, and not whoever is dressing', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana')); open.at = null;
      const r = js(`toMenu(); const pic = () => { const rt = SHOP.win, p = new Uint8Array(rt.width * rt.height * 4); renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, p); return p }, sum = p => p.reduce((a, v) => a + v, 0) / p.length, out = {};
        for (const wx of ['sol', 'tor']) { hideAll(); makeGame(['Ana'], 'prueba', 1, 'mix', 'sol', {accs: ['u1']}); setWx(hole(), wx, 1); applyWeather(); S.bg = true; const h = hole(), q = at(h, 52), a = Math.atan2(h.g.y - q.y, h.g.x - q.x); pose(G[0], idleAd(G[0], q.x, q.y, a), 0, V().set(h.g.x, 1, h.g.y), 0); CART.g.visible = true; CART.g.position.set(q.x, hAt(q.x, q.y), q.y + 3); openRopa(); const p = pic(); out[wx] = sum(p);
          for (const o of [...G.map(g => g.root), CART.g]) o.traverse(m => m.layers.disableAll()); shopLight(false); shopView(); shopLight(true); out[wx + 'Alone'] = apart(p, pic()); for (const o of [...G.map(g => g.root), CART.g]) o.traverse(m => { m.layers.enable(0); m.layers.enable(6) }) }
        return out`);
      for (const w of ['sol', 'tor']) yes(r[w + 'Alone'] < .05, `with the weather ${w}, ${r[w + 'Alone'].toFixed(2)} % of the window is taken by the golfer or the cart`); yes(r.sol > r.tor * 1.15, `through the window it is as light in a storm (${r1(r.tor)}) as in the sun (${r1(r.sol)})`); noErrors();
    });
    test('the light of the shop reaches the face under the peak of the cap: the skin that is chosen is seen on it', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana', {cab: 0, piel: 1})); open.at = null; js(`toMenu(); $('mRopaB').click(); return 1`); sleepSync(300);
      const r = js(`${SEE} const out = {}; for (const k of ['cab', 'gaf', 'piel']) { still(k); const px = sight(), lum = (x, y, z) => { const p = G[0].head.localToWorld(new THREE.Vector3(x, y, z)).project(camera), X = Math.round((p.x + 1) / 2 * VW), Y = Math.round((p.y + 1) / 2 * VH), o = (Y * VW + X) * 4; return px[o] + px[o + 1] + px[o + 2] }; out[k] = [lum(0, -.03, .125), lum(0, -.05, .12), lum(0, -.15, .06)] } return out`);
      for (const k in r) yes(Math.min(r[k][0], r[k][1]) > r[k][2] * .84, `${k}: the light [between the eyes, under them, on the neck] is ${r[k]}`); noErrors();
    });
    test('the mirror gives back whoever is before it, where a mirror would, in the clothes that are worn', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana', {cam: 0, piel: 1})); open.at = null; js(`toMenu(); $('mRopaB').click(); return 1`); sleepSync(300);
      const r = js(`${SEE} still('piel'); let T = performance.now() + 1e4; const E = scene.getObjectByName('espejo'), rt = E.material.map === SHOP.mir.texture ? SHOP.mir : null, w = rt.width, h = rt.height, snap = () => { SHOP.due = true; mirrorTick(T += 1e3); const px = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(rt, 0, 0, w, h, px); return px };
        const a = snap(); G[0].root.visible = false; const b = snap(); G[0].root.visible = true; put({cam: 6}); still('piel'); const c = snap(); let n = 0, X = 0, Y = 0; for (let i = 0; i < w * h; i++) if (Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]) > 40) { n++; X += i % w; Y += Math.floor(i / w) }
        /* by hand: the middle of the golfer, sent to the other side of the glass; where the line to it from the eye goes through the glass, and what the picture has there */
        const N = new THREE.Vector3(0, 0, 1).applyQuaternion(E.getWorldQuaternion(new THREE.Quaternion())), P = E.getWorldPosition(new THREE.Vector3()), q = G[0].geo.boundingSphere.center.clone(); q.addScaledVector(N, -2 * q.clone().sub(P).dot(N)); const e = camera.position, d = q.clone().sub(e), x = E.worldToLocal(e.clone().addScaledVector(d, P.clone().sub(e).dot(N) / d.dot(N))), uv = E.geometry.attributes.uv, pos = E.geometry.attributes.position;
        E.geometry.computeBoundingBox(); const B = E.geometry.boundingBox, lx = (x.x - B.min.x) / (B.max.x - B.min.x), ly = (x.y - B.min.y) / (B.max.y - B.min.y); let u0, u1, v0, v1; for (let i = 0; i < 4; i++) { if (pos.getX(i) < 0) u0 = uv.getX(i); else u1 = uv.getX(i); if (pos.getY(i) < 0) v0 = uv.getY(i); else v1 = uv.getY(i) }
        return {seen: n / (w * h) * 100, at: [X / n / w, Y / n / h], want: [u0 + (u1 - u0) * lx, v0 + (v1 - v0) * ly], cloth: apart(a, c), sx: E.getWorldPosition(new THREE.Vector3()).project(camera).x}`);
      yes(r.seen > 6, `the golfer is ${r1(r.seen)} % of what the mirror shows`); yes(Math.abs(r.at[0] - r.want[0]) < .06 && Math.abs(r.at[1] - r.want[1]) < .12, `the golfer is at ${r.at.map(v => v.toFixed(2))} of the mirror and should be at ${r.want.map(v => v.toFixed(2))}`);
      yes(r.cloth > 1.5, `with another shirt only ${r1(r.cloth)} % of the mirror changes`); yes(r.sx > -1 && r.sx < 0, 'the middle of the mirror is not beside the card'); noErrors();
    });
    test('the mirror is drawn while something moves, at most ten times a second in Ahorro, and not at all when everything is still', () => {
      open(PHONE, people('Ana')); open.at = null;
      const r = js(`toMenu(); $('mRopaB').click(); document.querySelector('#ropaBox [data-part=piel]').click(); await sleep(400); const real = renderer.render, S0 = SHOP; let n = 0; renderer.render = function (s, c) { if (c === S0.cam) n++; return real.apply(this, arguments) };
        __raf.fake(); await sleep(60); const run = ms => { n = 0; __raf.run(60, ms); return n }, turn = ms => { n = 0; for (let t = 0; t < ms; t += 100) { RP.drag += .15; __raf.run(60, 100) } return n }, out = [], rest = async () => { for (let i = 0; i < 30; i++) { run(50); await sleep(50) } };
        /* (what is turned comes to rest by the real clock) */
        await rest(); out.push(run(1000), turn(1000)); PREF.q = '0'; applyQPref(); await rest(); out.push(turn(1000)); await rest(); out.push(run(1000)); renderer.render = real; return out`);
      eq([r[0], r[3]], [0, 0], 'drawings of the mirror in a still second: [high, Ahorro]'); yes(r[1] >= 20, `turning, ${r[1]} drawings in a second`); yes(r[2] >= 5 && r[2] <= 11, `turning in Ahorro, ${r[2]} drawings in a second`); noErrors();
    });
    test('touching an option puts it on, marks it and keeps it; there is nothing to save', () => {
      fresh(people('Ana')); js(`toMenu(); $('mRopaB').click(); return 1`);
      const kept = () => js(`return JSON.parse(localStorage.getItem('hoyo19-cuenta')).users.u1.look`);
      for (const [part, key, i] of [['cam', 'cam', 3], ['bus', 'bus', 2], ['pan', 'pan', 5], ['cin', 'cin', 4], ['zap', 'zap', 2], ['gua', 'gua', 1], ['cab', 'cab', 6], ['gaf', 'gaf', 1], ['piel', 'piel', 4], ['car', 'car', 3], ['tal', 'tal', 6], ['tal', 'tap', 4]]) {
        const r = js(`document.querySelector('#ropaBox [data-part=${part}]').click(); document.querySelector('#ropaBox [data-opt="${key}-${i}"]').click(); return [...document.querySelectorAll('#ropaBox [data-opt^="${key}-"][aria-pressed=true]')].map(b => b.dataset.opt)`);
        eq(r, [`${key}-${i}`], `marked in ${key}`); eq(kept()[key], i, `${key} kept`);
      }
      const r = js(`const T = ROPA; return {legs: paint(G[0].body, 2), arms: paint(G[0].body, 1), cart: paint(body()).includes(T.car[3][1]), bag: [paint(CART.bags[0], 11), cloth(CART.bags[0], 11)], want: [T.pan[5][1], T.bus[2][1], T.gua[1][1], T.piel[4][1], T.tal[6][1], '8 ' + T.tal[6][2]]}`);
      eq(r.legs, [r.want[0]], 'trousers'); for (const c of r.want.slice(1, 4)) yes(r.arms.includes(c), `the arms are ${r.arms}, without ${c}`); yes(r.cart, 'red cart'); eq(r.bag, [[r.want[4]], [r.want[5]]], 'bag');
      js(`document.querySelector('#ropaBox [data-part=sin]').click(); document.querySelector('#ropaBox [data-song="playa-y-rumba.ogg"]').click(); return 1`);
      eq(js(`return document.querySelector('#ropaBox [data-song="playa-y-rumba.ogg"]').getAttribute('aria-pressed')`), 'false', 'the song is off'); eq(kept().sin, ['playa-y-rumba.ogg'], 'songs taken off');
      js(`document.querySelector('#ropaBox [data-song="playa-y-rumba.ogg"]').click(); return 1`); eq(kept().sin, [], 'the song is back'); noErrors();
    });
    test('dragging turns the golfer, and the cart in its turn', () => {
      fresh(people('Ana')); js(`toMenu(); $('mRopaB').click(); return 1`); sleepSync(900);
      const drag = `const go = async (dx) => { pt('pointerdown', 150, 200, {on: $('mRopa')}); for (let i = 1; i <= 8; i++) { pt('pointermove', 150 + dx * i / 8, 200, {on: $('mRopa')}); await sleep(20) } pt('pointerup', 150 + dx, 200, {on: $('mRopa')}); await sleep(700) };`;
      const r = js(`${drag} const f = () => Math.atan2(G[0].ia.F.z, G[0].ia.F.x), a = f(); await go(160); const b = f(); await go(-160); const c = f(); return [wrapA(b - a), wrapA(c - a)]`);
      yes(Math.abs(r[0]) > .8, `it turned ${r[0].toFixed(2)} rad`); yes(Math.abs(r[1]) < .1, `and back to ${r[1].toFixed(2)}`);
      const q = js(`${drag} document.querySelector('#ropaBox [data-part=car]').click(); await sleep(1500); const a = S.ct.a; await go(160); return wrapA(S.ct.a - a)`); yes(Math.abs(q) > .8, `the cart turned ${q.toFixed(2)} rad`); noErrors();
    });
    test('going back leaves the menu as it was: its light, its rain, the shade of the trees, the cart and the ground', () => {
      open(BASE + '?coarse=1&calm=1', people('Ana')); open.at = null;
      /* a storm whose lightning waits, for the pictures to be the same */
      js(`toMenu(); hole().wx = WX.tor; hole().wk = 'tor'; applyWeather(); ltT = 1e9; camSnap = true; await sleep(400); return 1`);
      const now = `[hole().wx.n, S.ct.x, S.ct.y, S.ct.a, rain.visible, camera.layers.mask, camera.fov, scene.fog.near, scene.fog.far, scene.fog.color.getHex(), sun.intensity, hemi.intensity, ...U.uSun.value.toArray(), U.uWet.value, U.uTS.value === shadeT.texture, hAt(0, 0), hAt(60, 4), CART.g.position.toArray(), !!scene.getObjectByName('ropero')]`, pic = `${SEE} rain.visible = false; const p = sight(); rain.visible = true;`;
      const was = js(`${pic} window.__was = p; return ${now}`), same = how => { eq(js(`return RP`), null, `the wardrobe is closed, ${how}`); eq(js(`return ${now}`), was, `[weather, cart, rain, camera, light, shade, ground] ${how}`); const n = js(`${pic} return apart(p, __was)`); yes(n < 1.5, `${r1(n)} % of the picture of the menu is not as it was, ${how}`) };
      const mid = js(`$('mRopaB').click(); await sleep(400); const a = [U.uSunC.value.getHex(), U.uHemiS.value.getHex()], t = U.uT.value; ltT = 0; await sleep(200); const r = {wx: hole().wx.n, day: scene.fog.near > 50 && U.uWet.value === 0 && U.uTS.value === null, only: camera.layers.mask, calm: a[0] === U.uSunC.value.getHex() && a[1] === U.uHemiS.value.getHex()}; ltT = 1e9; return r`); eq(mid, {wx: 'Tormenta', day: true, only: 64, calm: true}, 'in the shop, with a storm outside');
      js(`document.querySelector('#ropaBox [data-part=car]').click(); await sleep(300); document.querySelector('#mRopa .mhead .back').click(); return 1`); onMenu(); sleepSync(500); same('with the arrow');
      /* and by any other way out */
      js(`$('mRopaB').click(); await sleep(200); hideAll(); $('mSetB').click(); await sleep(300); return 1`); same('to the settings');
      js(`toMenu(); $('mRopaB').click(); await sleep(200); h19Back(); await sleep(300); return 1`); onMenu(); same('with the back button of the phone'); noErrors();
    });
    test('a guest is invited to create an account, and is seen in the clothes of a guest', () => {
      fresh(); js(`toMenu(); return 1`); onMenu();
      const r = js(`$('mRopaB').click(); await sleep(300); return {opts: document.querySelectorAll('#ropaBox [data-opt]').length, text: $('ropaBox').textContent, legs: paint(G[0].body, 2)}`);
      eq(r.opts, 0, 'options for a guest'); yes(/invitado/i.test(r.text) && /cuenta/i.test(r.text), `it says: ${r.text}`); eq(r.legs, ['#2d3542'], 'trousers of a guest');
      eq(js(`$('rpNew').click(); await sleep(300); return [screen(), !!$('hName')]`), ['mHome', true], 'to a new account'); noErrors();
    });
    test('losing the graphics with the wardrobe open and getting them back: everything is drawn again, also in the window and the mirror', () => {
      fresh(people('Ana', {cam: 4, bus: 0})); js(`toMenu(); $('mRopaB').click(); return 1`); sleepSync(1500);
      const look = () => js(`const p = photo(1.2, 1.5, 0), n = {}; for (let y = 60; y < 140; y += 4) for (let x = 70; x < 130; x += 4) { const o = (y * PX + x) * 4; n[[p[o] >> 5, p[o + 1] >> 5, p[o + 2] >> 5]] = 1 } return [Object.keys(n).length, [...photo(1.2, 1.5, 0)].reduce((a, v) => a + v, 0)]`);
      js(`document.querySelector('#ropaBox [data-part=piel]').click(); return 1`); sleepSync(2500);
      const pics = () => js(`return [SHOP.win, SHOP.mir].map(rt => { const p = new Uint8Array(rt.width * rt.height * 4), n = {}; renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, p); let s = 0; for (let i = 0; i < p.length; i += 4) { s += p[i] + p[i + 1] + p[i + 2]; n[p[i] >> 5 << 6 | p[i + 1] >> 5 << 3 | p[i + 2] >> 5] = 1 } return [Object.keys(n).length, Math.round(s / p.length * 4)] })`);
      const a = look(), pa = pics(); js(`const x = renderer.getContext().getExtension('WEBGL_lose_context'); x.loseContext(); await sleep(400); x.restoreContext(); await sleep(1500); return 1`); const b = look(), pb = pics();
      for (const i of [0, 1]) yes(pa[i][0] > 12 && pb[i][0] > 12 && Math.abs(pa[i][1] - pb[i][1]) < 12, `${['the window', 'the mirror'][i]}: [colours, light] ${pa[i]} before and ${pb[i]} after`);
      yes(b[0] > 4 && Math.abs(b[1] - a[1]) / a[1] < .03, `before ${a}, after ${b}`);
      eq(js(`document.querySelector('#ropaBox [data-part=cam]').click(); document.querySelector('#ropaBox [data-opt="cam-1"]').click(); return paint(G[0].body, 1).includes(ROPA.cam[1][1])`), true, 'and it can go on changing'); noErrors();
    });

    /* ---- the friends, each with their own account */
    const toStart = () => { js(`toMenu(); return 1`); onMenu(); js(`$('mPlay').click(); return 1`); until(`document.querySelector('.modal.on')?.id === 'mStart'`) };
    const picks = `const picks = () => [...document.querySelectorAll('#plist [data-pick]')].map(b => b.dataset.pick), rows = () => [...document.querySelectorAll('#plist .pl')].map(r => { const m = r.querySelector('.pme'); return m ? m.textContent.replace(/\\s+/g, ' ').trim() : 'invitado' });`;
    const kept = () => js(`return JSON.parse(localStorage.getItem('hoyo19-cuenta')).users`);
    /* finishes the hole being played without hitting a ball: [strokes over par, what happened in it] of each player. The notice that comes up */
    const holeOut = L => js(`const hi = S.hi, par = hole().par; ${JSON.stringify(L)}.forEach(([d, o], i) => { const p = S.players[i]; p.k = p.scores[hi] = par + d; p.done = true; Object.assign(p.hs[hi], {putts: 2}, o || {}) }); endHole(); return $('endBox').innerText.replace(/\\s+/g, ' ')`);
    test('«Añadir jugador» asks who plays: the accounts that are free, or a guest', () => {
      fresh(people('Ana', 'Luis', 'Eva')); toStart();
      eq(js(`${picks} $('addP').click(); return [picks(), rows()]`), [['u2', 'u3', ''], []], '[what it offers, players in sight]');
      eq(js(`${picks} document.querySelector('#plist [data-pick=u3]').click(); return [picks(), rows()]`), [[], ['Ana tu cuenta', 'Eva su cuenta']], 'with Eva');
      eq(js(`${picks} $('addP').click(); return picks()`), ['u2', ''], 'Eva is not offered twice');
      eq(js(`${picks} document.querySelector('#plist [data-pick=""]').click(); return [rows(), document.activeElement.id]`), [['Ana tu cuenta', 'Eva su cuenta', 'invitado'], 'pn2'], 'with a guest, whose name is written');
      eq(js(`${picks} document.querySelector('#plist [data-rm="1"]').click(); $('addP').click(); return [picks(), setup.names.length]`), [['u2', 'u3', ''], 2], 'Eva goes and can come back');
      eq(js(`${picks} document.querySelector('#plist [data-pick=u2]').click(); $('addP').click(); document.querySelector('#plist [data-pick=u3]').click(); return [rows(), $('addP').hidden]`), [['Ana tu cuenta', 'invitado', 'Luis su cuenta', 'Eva su cuenta'], true], 'four players, no more');
      js(`$('pn1').value = 'Leo'; $('pn1').dispatchEvent(new Event('input', {bubbles: true})); $('go').click(); await waitFor(() => !screen(), 60000); return 1`);
      eq(js(`return S.players.map((p, i) => [p.name, accOf(i) && accOf(i).name])`), [['Ana', 'Ana'], ['Leo', null], ['Luis', 'Luis'], ['Eva', 'Eva']], 'players and their accounts'); noErrors();
    });
    test('with no other account in the phone, «Añadir jugador» adds a guest at once', () => {
      fresh(people('Ana')); toStart();
      eq(js(`${picks} $('addP').click(); $('addP').click(); return [picks(), rows()]`), [[], ['Ana tu cuenta', 'invitado', 'invitado']], 'players'); noErrors();
    });
    test('going back from the question of who plays returns to the players, not to the menu', () => {
      fresh(people('Ana', 'Luis')); toStart();
      for (const [how, act] of [['its button', `document.querySelector('#plist [data-nopick]').click()`], ['the arrow', `document.querySelector('#mStart .mhead .back').click()`], ['the back button of the phone', `h19Back()`]])
        eq(js(`${picks} $('addP').click(); const n = picks().length; ${act}; await sleep(60); return [n, screen(), picks(), rows(), $('addP').hidden]`), [2, 'mStart', [], ['Ana tu cuenta'], false], how);
      eq(js(`h19Back(); await sleep(60); return screen()`), 'mMenu', 'and once more, the menu');
      eq(js(`${picks} $('mPlay').click(); $('addP').click(); toMenu(); $('mPlay').click(); return picks()`), [], 'coming in again, the question is not there'); noErrors();
    });
    test('the question of who plays fits on the phone, also with many accounts', () => {
      fresh(people('Ana', 'Luis', '<b>Eva</b>', 'Maximiliano JR', 'Leo', 'Sol', 'Teo', 'Paz', 'Iris')); toStart(); const bad = [];
      for (const [w, h] of SIZES) {
        size(w, h); sleepSync(400);
        const r = js(`${boxes} $('mStart').querySelectorAll('[data-nopick]').forEach(b => b.click()); const c = document.querySelector('#mStart .card'), was = R(c).h; $('addP').click(); await sleep(60); const L = document.querySelector('#plist .acl'), C = R(c), go = R($('go')), B = [...document.querySelectorAll('#plist button')], last = B.filter(b => b.dataset.pick).pop(); L.scrollTop = 1e4; await sleep(40);
          return {over: c.scrollHeight - c.clientHeight, grew: C.h - was, low: B.filter(b => !b.dataset.pick).map(b => R(b).b), go: go.y, end: [R(last).b, R(L).b], small: B.filter(b => R(b).h < 34).length, cut: [...L.querySelectorAll('.nm')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent), n: B.length, seen: R(L).h}`), at = `${w}x${h}`;
        if (r.over > 0) bad.push(`${at}: ${r.over} px do not fit`); if (Math.abs(r.grew) > 1) bad.push(`${at}: the card changes its height by ${r.grew} px`); if (r.low.some(b => b > r.go)) bad.push(`${at}: buttons over «Salir al tee»`);
        if (r.end[0] > r.end[1] + 1) bad.push(`${at}: the last account cannot be reached`); if (r.small) bad.push(`${at}: ${r.small} small buttons`); if (r.cut.length) bad.push(`${at}: cut ${r.cut}`); if (r.n !== 10) bad.push(`${at}: ${r.n} buttons`); if (r.seen < 100) bad.push(`${at}: the list is ${r.seen} px tall`);
      }
      viewport(); eq(bad, [], 'what does not fit');
      eq(js(`${picks} const n = document.querySelector('#plist [data-pick=u3] .nm').textContent; document.querySelector('#plist [data-pick=u3]').click(); return [n, rows()[1]]`), ['<b>Eva</b>', '<b>Eva</b> su cuenta'], 'a name with signs of HTML'); noErrors();
    });
    test('the names of the friends are read whole on the phone, also in net play', () => {
      fresh(people('Ana', 'Juan Pablo', 'Maximiliano JR', 'Mª Fernanda')); toStart(); const bad = [];
      js(`for (const k of ['u2', 'u3', 'u4']) { $('addP').click(); document.querySelector('#plist [data-pick=' + k + ']').click() } return 1`);
      for (const net of ['0', '1']) for (const [w, h] of SIZES) {
        js(`$('segH').querySelector('[data-v="${net}"]').click(); return 1`); size(w, h); sleepSync(400);
        const r = js(`${boxes} const c = document.querySelector('#mStart .card'); return {cut: [...document.querySelectorAll('#plist .nm')].filter(e => e.scrollWidth > e.clientWidth + 1 || R(e).b > R(e.parentNode).b).map(e => e.textContent + ' ' + e.clientWidth + '/' + e.scrollWidth), over: c.scrollHeight - c.clientHeight, small: [...document.querySelectorAll('#plist button, #plist input')].filter(b => R(b).h < 34 || R(b).w < 38).length, half: [...document.querySelectorAll('#plist .pme small')].filter(e => { const p = R(e.parentNode), r = R(e); return r.y < p.b && (r.b > p.b + .5 || r.r > p.r) }).length}`), at = `${w}x${h}${net === '1' ? ' net' : ''}`;
        if (r.cut.length) bad.push(`${at}: cut ${r.cut}`); if (r.over > 0) bad.push(`${at}: ${r.over} px do not fit`); if (r.small) bad.push(`${at}: ${r.small} small things to touch`); if (r.half) bad.push(`${at}: «su cuenta» is seen by halves`);
      }
      viewport(); eq(bad, [], 'what is not read'); noErrors();
    });
    test('at the end of a hole and of the round, the button to go on is in sight however much there is to tell', () => {
      fresh(people('Ana', 'Luis', 'Eva', 'Leo')); const bad = [];
      const inSight = (id, what) => { for (const [w, h] of SIZES) { size(w, h); sleepSync(300); const r = js(`${boxes} const b = R($('${id}')), c = R($('endBox')), x = b.x + b.w / 2, y = b.y + b.h / 2; return [b.b <= c.b + .5 && b.y >= c.y, document.elementFromPoint(x, y) === $('${id}')]`); if (!r[0] || !r[1]) bad.push(`${w}x${h}: ${what}`) } };
      js(`hideAll(); makeGame(['Ana', 'Luis', 'Eva', 'Leo'], 'prueba', 3, '0', 'sol', {accs: ['u1', 'u2', 'u3', 'u4']}); hud(); return 1`);
      holeOut([[-1, {dr: 260}], [-2], [0, {hd: 12}], [1, {hd: 11}]]); inSight('eNext', 'to the next hole'); viewport();
      for (let i = 0; i < 2; i++) { js(`$('eNext').click(); return 1`); holeOut([[0], [0], [0], [0]]); for (const [w, h] of SIZES) { size(w, h); sleepSync(300); const over = js(`const c = $('endBox'); return c.scrollHeight - c.clientHeight`); if (over > 0) bad.push(`${w}x${h}: with nothing new, the four players do not fit by ${over} px`) } viewport() } js(`$('eNext').click(); return 1`); inSight('eNew', 'to the menu');
      eq(js(`const b = $('endBox'); b.scrollTop = 1e4; await sleep(60); const t = [...b.querySelectorAll('table')].pop().getBoundingClientRect(), a = b.querySelector('.acts').getBoundingClientRect(); return t.bottom <= a.top + 1`), true, 'the end of the summary can be read over the buttons');
      viewport(); eq(bad, [], 'buttons out of sight'); noErrors();
    });
    test('each hole and the round are written in the account of each player, and nothing of the guests', () => {
      fresh(people('Ana', 'Luis')); js(`hideAll(); makeGame(['Ana', 'Leo', 'Luis'], 'prueba', 3, '0', 'sol', {accs: ['u1', null, 'u2']}); hud(); return 1`);
      const a = holeOut([[-1, {gir: true, fw: true, dr: 260, hd: 3}], [-2, {hd: 12}], [1, {fw: false, putts: 3, dr: 210, hd: 11}]]);
      let u = kept();
      const S1 = ({holes, strokes, toPar, res, fw, gir, putts, drive, longPutt, rounds}) => ({holes, toPar, res, fw, gir, putts, drive, longPutt, rounds});
      eq(S1(u.u1.st), {holes: 1, toPar: -1, res: [0, 1, 0, 0, 0, 0], fw: [1, 1], gir: [1, 1], putts: [2, 1], drive: 260, longPutt: 3, rounds: 0}, 'Ana after the first hole');
      eq(S1(u.u2.st), {holes: 1, toPar: 1, res: [0, 0, 0, 1, 0, 0], fw: [0, 1], gir: [0, 1], putts: [3, 1], drive: 210, longPutt: 11, rounds: 0}, 'Luis after the first hole');
      eq([Object.keys(u.u1.logros).sort(), Object.keys(u.u2.logros)], [['birdie', 'drive250'], ['putt10']], 'achievements after the first hole');
      yes(/Logro de Ana: Pajarito/.test(a) && /Logro de Ana: Cañonazo/.test(a) && /Logro de Luis: Putt de película/.test(a) && !/Águila/.test(a) && !/Leo:/.test(a), `it says: ${a}`);
      js(`endHole(); return 1`); eq([kept().u1.st.holes, kept().u2.st.holes], [1, 1], 'the same hole is not written twice');
      js(`$('eNext').click(); return 1`); holeOut([[0], [0], [0]]); js(`$('eNext').click(); return 1`); holeOut([[1], [0], [-1]]);
      const f = js(`$('eNext').click(); return $('endBox').innerText.replace(/\\s+/g, ' ')`); u = kept();
      for (const [k, tp, name] of [['u1', 0, 'Ana'], ['u2', 0, 'Luis']]) { eq([u[k].st.rounds, u[k].st.holes, u[k].hist.length, u[k].hist[0].tp, u[k].st.best[3].tp], [1, 3, 1, tp, tp], `the round of ${name}: [rounds, holes, history, its result, best]`); yes(u[k].logros.vuelta != null, `first round of ${name}`) }
      yes(/Logro de Ana y Luis: Primera vuelta/.test(f), `it says: ${f}`); yes(!/Tu mejor vuelta/.test(f), `of whom is «tu»?: ${f}`);
      eq(js(`final(); return ACC.users.u2.st.rounds`), 1, 'the round is not written twice'); noErrors();
    });
    test('a record in a round with friends says whose it is; alone, everything is said as always', () => {
      const k = people('Ana', 'Luis'), best = tp => ({rounds: 1, best: {3: {tp, t: 20, d: '2026-12-01'}}}); k.users.u1.st = best(-2); k.users.u2.st = best(5); fresh(k);
      const play = (names, accs, L) => { js(`hideAll(); makeGame(${JSON.stringify(names)}, 'prueba', 3, '0', 'sol', {accs: ${JSON.stringify(accs)}}); hud(); return 1`); let a = ''; for (let i = 0; i < 3; i++) { a += holeOut(L); if (i < 2) js(`$('eNext').click(); return 1`) } return [a, js(`$('eNext').click(); return $('endBox').innerText.replace(/\\s+/g, ' ')`)] };
      let [, f] = play(['Ana', 'Luis'], ['u1', 'u2'], [[0], [1]]);
      yes(/Récord personal de Luis en 3 hoyos: \+3/.test(f) && !/Récord personal de Ana/.test(f), `with friends it says: ${f}`);
      let [a, g] = play(['Ana'], ['u1'], [[-1]]);
      yes(/Logro: Pajarito/.test(a), `alone, the achievement: ${a}`); yes(/¡Nuevo récord personal en 3 hoyos!/.test(g), `alone, the record: ${g}`);
      [, g] = play(['Ana'], ['u1'], [[0]]); yes(/Tu mejor vuelta de 3 hoyos: −3\./.test(g), `alone, without a record: ${g}`);
      /* the first is a guest, and the friend has an account: it is written all the same */
      [, f] = play(['Leo', 'Luis'], [null, 'u2'], [[2], [0]]); eq(kept().u2.st.best[3].tp, 0, 'best of Luis, with a guest first'); yes(/Récord personal de Luis en 3 hoyos: ±0/.test(f), `with a guest first: ${f}`); noErrors();
    });
    test('a friend whose account is deleted, or who becomes the one who plays, leaves the list', () => {
      fresh(people('Ana', 'Luis', 'Eva')); toStart();
      js(`for (const k of ['u2', 'u3']) { $('addP').click(); document.querySelector('#plist [data-pick=' + k + ']').click() } return 1`);
      eq(js(`${picks} ACC.act = 'u2'; accSave(); toMenu(); $('mPlay').click(); return [rows(), setupAccs(), setupNames()]`), [['Luis tu cuenta', 'Eva su cuenta'], ['u2', 'u3'], ['Luis', 'Eva']], 'Luis plays now');
      eq(js(`${picks} delete ACC.users.u3; accSave(); toMenu(); $('mPlay').click(); return [rows(), setupAccs()]`), [['Luis tu cuenta'], ['u2']], 'Eva was deleted');
      js(`$('go').click(); await waitFor(() => !screen(), 60000); return 1`); eq(js(`return S.players.map(p => p.name)`), ['Luis'], 'who goes out');
      /* a guest goes first, with Luis; without the guest, it is Luis who plays */
      fresh({...people('Ana', 'Luis'), act: null}); toStart(); js(`$('addP').click(); document.querySelector('#plist [data-pick=u2]').click(); return 1`);
      eq(js(`${picks} const a = rows(); document.querySelector('#plist [data-rm="0"]').click(); return [a, rows(), me() && me().name, setupNames()]`), [['invitado', 'Luis su cuenta'], ['Luis tu cuenta'], 'Luis', ['Luis']], 'without the guest who went first'); noErrors();
    });
    test('in net play each account is offered its own handicap, and in the practice each friend wears their clothes', () => {
      const k = people('Ana', 'Luis', {pan: 5}, 'Eva'), h = tp => [1, 2, 3].map(d => ({d: `2026-12-0${d}`, n: 18, t: 72 + tp, tp, df: 'mix', tee: 'n', adj: 0})); k.users.u1.hist = h(10); k.users.u2.hist = h(18); fresh(k); toStart();
      js(`$('addP').click(); document.querySelector('#plist [data-pick=u2]').click(); $('segH').querySelector('[data-v="1"]').click(); return 1`);
      const hc = `[...document.querySelectorAll('#plist .hc')].map(e => e.value)`;
      eq(js(`return ${hc}`), ['8', '16'], 'handicaps when net play is chosen');
      js(`$('addP').click(); document.querySelector('#plist [data-pick=u3]').click(); return 1`); eq(js(`return ${hc}`), ['8', '16', '36'], 'Eva has no rounds yet: 36');
      js(`document.querySelector('#plist [data-rm="1"]').click(); return 1`); eq(js(`return ${hc}`), ['8', '36'], 'Luis goes with theirs');
      js(`$('addP').click(); document.querySelector('#plist [data-pick=u2]').click(); return 1`); eq(js(`return ${hc}`), ['8', '36', '16'], 'a friend who comes in with net play on');
      eq(js(`ACC.act = 'u2'; accSave(); toMenu(); $('mPlay').click(); return ${hc}`), ['16', '36'], 'another one plays: not the handicap of the one before');
      eq(js(`ACC.act = 'u1'; accSave(); toMenu(); $('mPlay').click(); $('addP').click(); document.querySelector('#plist [data-pick=u2]').click(); toMenu(); $('mPrac').click(); await sleep(300); return [S.players.map(p => p.name), [0, 1, 2].map(i => accOf(i).name), paint(G[2].body, 2)[0] === ROPA.pan[5][1]]`), [['Ana', 'Eva', 'Luis'], ['Ana', 'Eva', 'Luis'], true], 'in the practice'); noErrors();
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
