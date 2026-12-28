#!/usr/bin/env node
/* Tests how the game plays: the wind, the tee, the swing, its messages, the rangefinder, the cart on the ground and its buttons,
   in a real browser held sideways like the user's phone.
   It builds the bundle, serves it with a door into the game's own code (test-only: __ev runs a text where the game's functions are)
   and drives agent-browser.
   Run: node android/tools/play_test.js   (ONLY=<regexp> runs the tests whose name matches; PART=1/3 the first of three shares) */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), ASSETS = path.join(ANDROID, 'app', 'src', 'main', 'assets');
const SESSION = 'hoyo19-playtest-' + process.pid;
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
  try { raw(`(async () => { if (window.claude && claude.hot && claude.hot.snapshot) claude.hot.snapshot(null); localStorage.clear(); sessionStorage.clear(); ${keep ? `localStorage.setItem('hoyo19-cuenta', ${JSON.stringify(JSON.stringify(keep))});` : ''} return JSON.stringify(1) })()`) } catch (e) { /* first page */ }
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
  try {
    viewport();
    ab('get', 'url');

    /* ---- the wind */
    test('without wind every club flies as far as ever', () => {
      round();
      eq(js(`return CLUBS.slice(0, 8).map(c => Math.round(flatCarry(c.v0, c.la, c.cl)))`), [255, 225, 200, 180, 155, 130, 110, 80], 'carry of each club in still air');
    });
    test('a wind behind lengthens every club, and one in the face shortens it more', () => {
      round();
      const r = js(`const fly = (c, w) => { const a = c.la * Math.PI / 180, s = {x: 0, y: 0, z: 0, vx: c.v0 * Math.cos(a), vy: 0, vz: c.v0 * Math.sin(a)};
          for (let i = 0; i < 2400; i++) { const x = s.x, z = s.z; fstep(s, c.cl, 0, w, 0, FDT); if (s.z < 0 && s.vz < 0) return x + (s.x - x) * z / (z - s.z) } };
        return CLUBS.slice(0, 8).map(c => [c.n, r1(fly(c, 20 * WK) - fly(c, 0)), r1(fly(c, -20 * WK) - fly(c, 0))])`);
      const bad = r.filter(([, tail, head]) => !(tail > 0 && head < -tail));
      eq(bad, [], '[club, yards with 20 km/h behind, in the face] that do not');
      yes(r[0][1] > 15 && r[4][1] > 5, `driver ${r[0][1]} and 7 iron ${r[4][1]} yd with 20 km/h behind`);
    });
    test('the panel says how many yards the wind moves the ball with the club in the hands', () => {
      round();
      const r = js(`const at = (club, k, deg) => { setClub(club); blow(k, deg); hud(); return [$('wK').textContent, $('wRel').textContent] };
        return [at(4, 20, 0), at(4, 20, 180), at(4, 20, 90), at(4, 20, -90), at(4, 20, 135), at(0, 20, 0), at(8, 20, 0), at(4, 0, 0)]`);
      const [tail, head, right, left, slant, driver, putter, calm] = r, n = s => +/\d+/.exec(s);
      yes(/^\d+ yd más$/.test(tail[0]) && tail[1] === 'a favor', `behind: ${tail}`); yes(/^\d+ yd menos$/.test(head[0]) && head[1] === 'en contra', `in the face: ${head}`);
      yes(n(head[0]) > n(tail[0]), `in the face ${head[0]}, behind ${tail[0]}`); yes(n(driver[0]) > n(tail[0]), `driver ${driver[0]}, 7 iron ${tail[0]}`);
      yes(/^\d+ yd$/.test(right[0]) && right[1] === 'a la derecha', `to the right: ${right}`); eq(left, [right[0], 'a la izquierda'], 'to the left');
      yes(/^\d+ yd menos$/.test(slant[0]) && /^\d+ a la derecha$/.test(slant[1]), `in the face and to the right: ${slant}`);
      eq(putter, ['Viento', 'no afecta al putt'], 'putter'); eq(calm, ['0 yd', 'calma'], 'no wind');
      noErrors();
    });
    test('no kilometres are left anywhere on the screen', () => {
      round();
      eq(js(`return (document.body.innerHTML.replace(/<script[^]*?<\\/script>/g, '').match(/.{0,20}km\\/h.{0,20}/g) || []).concat((document.querySelector('#mHow').textContent.match(/kilómetro|km/g) || []))`), [], 'texts with km');
    });

    /* ---- the tee */
    test('the ball is played from the line of the tee markers, and nobody steps on one', () => {
      const bad = [];
      for (const tee of ['b', 'n', 'f']) for (const n of [1, 4]) {
        round(n, {tee, wait: 400});
        const r = js(`const m = [], M = new THREE.Matrix4(), v = new THREE.Vector3(); holeGrp.traverse(o => { if (o.isInstancedMesh && o.geometry === MARKG) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); v.setFromMatrixPosition(M); m.push([v.x, v.z]) } });
          const T = teeAt(hole(), S.tee), pair = m.filter(q => Math.abs(q[0] - T.x) < .02), sides = [...new Set(pair.map(q => Math.sign(q[1] - T.y)))].length;
          const feet = G.slice(0, S.players.length).map(g => (g.ia || g.ad).P).map(P => Math.min(...m.map(q => Math.hypot(q[0] - P.x, q[1] - P.z))));
          return {fwd: '${tee}' !== 'f' || !!hole().tf, sides, balls: S.players.map(p => r1(p.x - T.x)), feet: r1(Math.min(...feet)), room: r1(Math.min(...S.players.map(p => 4.2 - Math.abs(p.y - T.y))))}`);
        if (!r.fwd) bad.push('no forward tee on this hole');
        if (r.sides !== 2) bad.push(`tee ${tee}: ${r.sides} markers in line with the ball`);
        if (r.balls.some(x => x)) bad.push(`tee ${tee}, ${n} players: balls ${r.balls} yd off the line`);
        if (r.feet < .5) bad.push(`tee ${tee}, ${n} players: feet ${r.feet} yd from a marker`);
        if (r.room < .8) bad.push(`tee ${tee}, ${n} players: a ball ${r.room} yd from a marker`);
      }
      eq(bad, [], 'tees');
      noErrors();
    });

    /* ---- the cart */
    /* one player in the driver's seat on the fairway of a new round, with the ball d yd ahead */
    const ride = (d = 150, o = {}) => { round(o.n || 1, o);
      js(`const h = hole(), a = at(h, 40), b = at(h, 40 + ${d}); S.ct = {x: a.x, y: a.y, a: Math.atan2(b.y - a.y, b.x - a.x)}; Object.assign(cur(), {x: b.x, y: b.y, k: 1}); nextTurn(); camSnap = true; await waitFor(() => S.phase === 'cart' && CT.seated); await sleep(300); return 1`) };
    test('the cart goes at 43 km/h and stops within 8 yards', () => {
      ride();
      const r = js(`const step = () => cartUpdate(1 / 60), kmh = v => v * .9144 * 3.6; let t = 0, m = 0; held.up = 1; for (; t < 360; t++) { step(); m = Math.max(m, CT.v) } held.up = 0;
        const c = {...S.ct}; held.dn = 1; for (let i = 0; i < 300 && CT.v > .01; i++) step(); held.dn = 0; return [kmh(m), Math.hypot(S.ct.x - c.x, S.ct.y - c.y), surf(hole(), c.x, c.y)]`);
      yes(r[0] > 41 && r[0] < 45, `${r1(r[0])} km/h on the ${r[2]}`); yes(r[1] < 8, `stops in ${r1(r[1])} yd`);
      noErrors();
    });

    /* the suspension: how high the body is over the plane of its wheels and how much it leans from it (cm and degrees: ahead up, left up), and how far (cm) the wheel that is worst
       placed is from the ground. ground(f): the land is made by f(distance ahead of where the cart starts), so that the hills are the same in every run; the page is not used again */
    const SPRINGS = `const c0 = {...S.ct}, KY1 = 1 / .9144, ground = f => { hAt = (x, y) => f((x - c0.x) * Math.cos(c0.a) + (y - c0.y) * Math.sin(c0.a)); CART.k = '' };
      const wheels = () => CART.wm.map(m => m.getWorldPosition(new THREE.Vector3()));
      const look1 = () => { const W4 = wheels(), g = W4.map(p => hAt(p.x, p.z)), o = CART.g.position, a = S.ct.a, ca = Math.cos(a), sa = Math.sin(a), hh = (f, l) => hAt(S.ct.x + ca * f + sa * l, S.ct.y + sa * f - ca * l), F = 1.3 * KY1, D = .56 * KY1,
          fl = hh(F, D), fr = hh(F, -D), rl = hh(-F, D), rr = hh(-F, -D), y = (fl + fr + rl + rr) / 4, z = Math.atan((fl + fr - rl - rr) / (4 * F)), l = Math.atan((fl + rl - fr - rr) / (4 * D)), X = new THREE.Vector3(1, 0, 0).applyQuaternion(CART.g.quaternion), Z = new THREE.Vector3(0, 0, 1).applyQuaternion(CART.g.quaternion);
        return {h: (o.y - y) / KY1 * 100, u: (Math.asin(Z.y) - z) * 57.3, v: (Math.asin(X.y) - l) * 57.3, w: Math.max(...W4.map((p, i) => Math.abs(p.y - g[i] - .22 * KY1))) / KY1 * 100} };
      const go = (ms, hz = 60) => { const L = []; for (let t = 0; t < ms; t += 1000 / hz) { __raf.run(hz, 1000 / hz - .001); L.push(look1()) } return L }, top = (L, k) => Math.max(...L.map(e => e[k])), low = (L, k) => Math.min(...L.map(e => e[k])); __raf.fake(); await sleep(120);`;
    const springs = (o, body) => { ride(200, o); try { return js(SPRINGS + body) } finally { open.at = null } };
    test('over a hill the body of the cart sinks and rises on its springs, and the wheels stay on the ground', () => {
      /* level, up 1.5 yd in 14, level on top and down again */
      const r = springs({}, `ground(d => 1.5 * (sm(d, 30, 44) - sm(d, 54, 68))); function sm(d, a, b) { const t = Math.max(0, Math.min(1, (d - a) / (b - a))); return t * t * (3 - 2 * t) }
        go(300); held.up = 1; const A = go(3000); const L = []; while ((S.ct.x - c0.x) * Math.cos(c0.a) + (S.ct.y - c0.y) * Math.sin(c0.a) < 90 && L.length < 900) L.push(...go(100)); held.up = 0; held.dn = 1; go(1600); held.dn = 0; const E = go(4000).slice(-60);
        return {low: low(L, 'h'), top: top(L, 'h'), wheel: Math.max(top(L, 'w'), top(A, 'w')), end: Math.max(top(E, 'h'), -low(E, 'h'), top(E, 'u'), -low(E, 'u')), busy: cartBusy(), v: CT.v}`);
      yes(r.low < -1.2 && r.top > 1.2, `the body moves from ${r1(r.low)} to ${r1(r.top)} cm`); yes(r.low >= -5.6 && r.top <= 8.8, `too far: from ${r1(r.low)} to ${r1(r.top)} cm`);
      yes(r.wheel < .8, `a wheel ${r1(r.wheel)} cm off the ground`); eq([Math.round(r.end * 1000), r.busy, r.v], [0, false, 0], 'at rest 4 s after stopping [body moved, busy, speed]');
    });
    test('it squats when it starts, nods when it brakes and leans out of the bends, only a little', () => {
      const r = springs({}, `ground(() => 0); go(300); held.up = 1; const a = go(900); go(2200); held.r = 1; const b = go(1200); held.r = 0; go(1200); held.up = 0; held.dn = 1; const d = go(700); held.dn = 0; go(3000); held.up = 1; go(2500); held.up = 0; const free = cartHits; cartHits = () => 1; const k = go(500); cartHits = free; return {crash: low(k, 'u'), v: CT.v, start: top(a, 'u'), right: [low(b, 'v'), top(b, 'v')], brake: low(d, 'u'), all: Math.max(...[...a, ...b, ...d].map(e => Math.max(Math.abs(e.u), Math.abs(e.v))))}`);
      yes(r.start > .25, `starting, the nose goes up ${r1(r.start)} degrees`); yes(r.brake < -.6, `braking, it goes down ${r1(r.brake)}`); yes(r.right[0] < -.5 && r.right[1] < .4, `turning right, the left side goes ${r.right.map(r1)}`); yes(r.all < 3, `up to ${r1(r.all)} degrees`); yes(r.crash < -.7 && r.crash > -2.5 && !r.v, `against a tree the nose goes down ${r1(r.crash)}`);
    });
    test('it moves alike on a slow phone and on a fast one, and not at all for who asks for less motion', () => {
      const hill = hz => `ground(d => Math.sin(d / 5) * .35); go(200, ${hz}); held.up = 1; go(3000, ${hz}); const L = go(3000, ${hz}); return [low(L, 'h'), top(L, 'h')].map(r1)`;
      const a = springs({}, hill(60)), b = springs({}, hill(25)), c = springs({url: PHONE + '&calm'}, hill(60));
      yes(a[1] - a[0] > 3, `at 60 Hz: ${a}`); yes(Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1, `at 60 Hz ${a} cm, at 25 Hz ${b} cm`); eq(c, [0, 0], 'with less motion');
    });
    test('the driver goes only half way with the body, eyes and shoulders alike, and the passengers stay in their seats', () => {
      const r = springs({n: 3, after: `S.players.forEach((q, i) => { if (i) Object.assign(q, {x: S.ct.x + 2000, y: S.ct.y, k: 1}) });`}, `ground(d => Math.sin(d / 5) * .35); go(300); held.up = 1; go(3000); const E = [], R = [];
        const seat = i => { const g = G[i]; return headW(g).clone().applyMatrix4(CART.g.matrixWorld.clone().invert()) }, mine = () => headW(G[S.cur]).distanceTo(camera.position), base = G.map((g, i) => g.seat > 0 ? seat(i) : null), D = [];
        for (let i = 0; i < 180; i++) { D.push(mine()); __raf.run(60, 16.6); const b = look1(), e = CEYE.clone().applyMatrix4(CART.g.matrixWorld); E.push([b.h, (e.y - camera.position.y) / KY1 * 100]); G.forEach((g, i) => { if (base[i]) R.push(seat(i).distanceTo(base[i])) }) }
        const h = E.map(e => e[0]), d = E.map(e => e[1]), span = L => Math.max(...L) - Math.min(...L); return [span(d) / span(h), Math.max(...R), base.filter(Boolean).length, span(D) / KY1 * 100]`);
      yes(r[0] > .35 && r[0] < .65, `the eyes leave ${r1(r[0] * 100)}% of the movement to the body`); yes(r[1] < .005 && r[2] >= 1, `a passenger moved ${r1(r[1] * 100)} cm in the cart, of ${r[2]}`); yes(r[3] < 1, `the driver's head moves ${r1(r[3])} cm from the eyes`);
    });

    /* ---- the screen under the finger */
    test('no button gets the phone\'s blue veil when it is touched', () => {
      round();
      eq(js(`return [...document.querySelectorAll('button, a, input, summary, canvas, [data-v]')].filter(e => getComputedStyle(e).webkitTapHighlightColor !== 'rgba(0, 0, 0, 0)').map(e => e.id || e.className || e.textContent.trim().slice(0, 20)).slice(0, 8)`), [], 'with a veil');
    });

    /* ---- the swing: its line starts on the ball, or anywhere if the settings say so */
    /* inside the game: a whole swing with a finger put down at (x, y) and moved in a straight line; false if the club was not gripped */
    const SWING = `const swing = async (x, y) => { pt('pointerdown', x, y); if (!grip) return false; const R = grip.R;
      for (let i = 1; i <= 10; i++) { await sleep(20); pt('pointermove', x + i * R * .095, y) } for (let i = 1; i <= 10; i++) { await sleep(12); pt('pointermove', x + R * (.95 - i * .14), y) } pt('pointerup', x - R * .45, y); return true };
      const said = () => [...$('toast').children].map(e => [e.textContent, e.className.replace('t-', '')]);`;
    test('the line of the swing starts at the centre of the ball', () => {
      round();
      const r = js(`${SWING} const b = ballScr(); pt('pointerdown', b.x + 5, b.y - 4); const g = grip && [grip.x0 - b.x, grip.y0 - b.y, grip.cur].map(r1); gripCancel(); await sleep(50); const ok = await swing(b.x, b.y); return [g, ok, S.phase, !!S.shot]`);
      eq(r, [[0, 0, 0], true, 'play', true], '[line from the ball, gripped, phase, shot]');
      noErrors();
    });
    test('a finger beside the ball swings as cleanly as one on it', () => {
      for (const [dx, dy] of [[28, 30], [-30, 28], [0, -40]]) { round(1, {wait: 500}); eq(js(`${SWING} const b = ballScr(), ok = await swing(b.x + ${dx}, b.y + ${dy}); return [ok, S.shot && S.shot.ct, S.shot && S.shot.cu]`), [true, 'Limpio', 'Recto'], `[gripped, contact, path] ${dx}, ${dy} px from the ball`) }
      noErrors();
    });
    test('far from the ball there is no swing: a red message says where it starts, and a ring shows the ball', () => {
      round();
      const r = js(`${SWING} const b = ballScr(), ring = () => { const k = swc.width / W, d = swc.getContext('2d').getImageData((b.x - 45) * k, (b.y - 45) * k, 90 * k, 90 * k).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++; return n };
        const before = ring(), out = [await swing(b.x, b.y + 90), await swing(b.x - 300, b.y + 60)]; await sleep(120); const lit = ring(); await sleep(2200); return [out, S.phase, S.shot, said(), before, lit > 60, ring()]`);
      eq(r, [[false, false], 'aim', null, [['Empieza el swing desde la bola', 'bad']], 0, true, 0], '[gripped, phase, shot, message, ring before, shown, after]');
      noErrors();
    });
    test('looking at the hole there is no swing, and the message suits a phone', () => {
      round();
      const r = js(`${SWING} held.look = true; await sleep(700); const ok = await swing(W / 2, H * .4), m = said(); held.look = false; return [ok, S.phase, m]`);
      eq(r, [false, 'aim', [['Mirando al hoyo no se golpea bien: suelta el ojo', 'bad']]], '[gripped, phase, message]');
    });
    test('the putter, the view from above and the upright phone: also from the ball', () => {
      round();
      const at = o => js(`${SWING} const h = hole(), p = cur(); ${o} camSnap = true; await sleep(400); const b = ballScr(); return [!!b, await swing(b.x + 10, b.y + 10), S.shot && S.shot.club]`);
      eq(at(`p.x = h.pin.x + 3; p.y = h.pin.y; p.k = 1; setClub(PT);`), [true, true, 'Putter'], 'putter [ball seen, gripped, club]');
      round(); eq(at(`view = 'aerea';`), [true, true, 'Driver'], 'from above');
      size(411, 914); sleepSync(500);
      try { round(); eq(js(`return ROT`), true, 'the game is drawn on its side'); eq(at(''), [true, true, 'Driver'], 'upright phone') } finally { size(914, 411); sleepSync(500) }
      noErrors();
    });
    test('the green seen from above, with the ball out of the picture: the message says what to do', () => {
      round();
      eq(js(`${SWING} toggleG(); camSnap = true; await sleep(500); const b = ballScr(), ok = await swing(W / 2, H / 2), m = said(); toggleG(); return [b, ok, m]`), [null, false, [['Desde aquí no se ve la bola: vuelve a tu vista para golpear', 'bad']]], '[ball, gripped, message]');
    });
    test('with the setting on, the swing starts anywhere, as before', () => {
      round(1, {pref: {swing: 'libre'}});
      const r = js(`${SWING} pt('pointerdown', 380, 250); const g = grip && [grip.x0, grip.y0]; gripCancel(); await sleep(50); return [g, await swing(380, 250), S.shot && S.shot.ct]`);
      js(`PREF.swing = 'bola'; return 1`); eq(r, [[380, 250], true, 'Limpio'], '[line from, gripped, contact]');
      noErrors();
    });
    test('the setting: off from the factory, kept on this device, and mended when it is damaged', () => {
      open(PHONE); open.at = PHONE;
      const seg = () => js(`openSet('menu'); return [PREF.swing, [...document.querySelectorAll('#sSw button')].map(b => [b.textContent, b.getAttribute('aria-pressed')])]`);
      eq(seg(), ['bola', [['Sí', 'false'], ['No', 'true']]], 'from the factory');
      eq(js(`document.querySelector('#sSw [data-v="libre"]').click(); return [PREF.swing, JSON.parse(localStorage.getItem(AK)).prefs.swing]`), ['libre', 'libre'], 'after «Sí» [in use, saved]');
      const keep = s => ({v: 1, act: null, users: {}, prefs: {cam: 'ojos', sens: '1', q: 'auto', snd: '1', vib: '1', ...s}, su: null});
      open(PHONE, keep({swing: 'libre'})); eq(js(`return PREF.swing`), 'libre', 'opened again');
      open(PHONE, keep({swing: 'otra'})); eq(js(`return PREF.swing`), 'bola', 'damaged'); open(PHONE, keep({})); open.at = PHONE; eq(js(`return PREF.swing`), 'bola', 'saved by 1.1');
      noErrors();
    });

    /* ---- messages: during play only the words, lower down and in the colour of what they say */
    const SAID = `const said = () => [...$('toast').children].map(e => [e.textContent, e.className.replace('t-', '')]);`;
    test('how the ball was struck, each part in its colour', () => {
      round();
      const r = js(`${SAID} const out = {}, hit = (n, club, q) => { const p = cur(), k = {x: p.x, y: p.y}; Object.assign(sw, {club, pow: .9, aim: S.aimA}); launch({h: 0, e: 0, head: false, bs: 1, vel: 1, over: 1, ...q}); out[n] = said(); fx = null; S.phase = 'aim'; Object.assign(p, k, {k: 1, z: 0}) }, d = Math.PI / 180;
        hit('limpio', 4, {}); hit('fade', 4, {e: 8 * d}); hit('draw', 4, {e: -8 * d}); hit('slice', 4, {e: 22 * d}); hit('hook', 4, {e: -22 * d}); hit('algo pesado', 4, {h: .1}); hit('pesado', 4, {h: .3}); hit('topado', 4, {h: -.3}); hit('lento', 4, {vel: .4}); hit('cabeza', 4, {head: true}); return out`);
      eq(r.limpio, [['¡Golpe limpio!', 'ok']], 'clean'); eq(r.fade, [['Golpe limpio', 'ok'], ['Fade', 'soft']], 'fade'); eq(r.draw, [['Golpe limpio', 'ok'], ['Draw', 'soft']], 'draw');
      eq(r.slice, [['Golpe limpio', 'ok'], ['Slice', 'warn']], 'slice'); eq(r.hook, [['Golpe limpio', 'ok'], ['Hook', 'warn']], 'hook');
      eq(r['algo pesado'], [['Algo pesado', 'soft']], 'a little heavy'); eq(r.pesado, [['Pesado: arrancas un divot', 'warn']], 'heavy'); eq(r.topado, [['Golpe topado', 'warn']], 'topped');
      eq(r.lento[1], ['Bajada lenta: le falta velocidad', 'soft'], 'slow'); eq(r.cabeza, [['Cabeza arriba: el golpe sale mal', 'warn']], 'head up');
      noErrors();
    });
    test('what stops a stroke is said in red', () => {
      round();
      const r = js(`${SAID} const b = ballScr(), out = []; pt('pointerdown', b.x, b.y); const R = grip.R; pt('pointermove', b.x - R * .4, b.y); out.push(said()); pt('pointerup', b.x - R * .4, b.y);
        pt('pointerdown', b.x, b.y); pt('pointermove', b.x + R * .8, b.y); await sleep(20); pt('pointermove', b.x + R * .4, b.y); await sleep(20); pt('pointerup', b.x + R * .4, b.y); out.push(said()); return out`);
      eq(r, [[['Primero lleva el palo hacia la derecha', 'bad']], [['Swing cancelado: vuelve con el palo hasta la bola', 'bad']]], 'messages');
    });
    test('during play a message is only words with a dark edge, over the clubs and clear of the ball; in a menu it keeps its card', () => {
      const look = `const e = $('toast'), c = getComputedStyle(e), r = e.getBoundingClientRect(), top = $('rackw').getBoundingClientRect().top;`;
      for (const [w, h] of [[914, 411], [740, 360]]) {
        size(w, h); sleepSync(500); round(1, {wait: 500});
        for (const v of ['ojos', 'aerea', 'putt']) {
          const r = js(`${v === 'putt' ? `Object.assign(cur(), {x: hole().pin.x + 5, y: hole().pin.y, k: 1}); setClub(PT); view = 'ojos';` : `view = '${v}';`} camSnap = true; await sleep(700); toast([['Golpe limpio', 'ok'], ['Fade', 'soft'], ['Slice', 'warn'], ['Mirando', 'bad'], ['nada']]); await sleep(400); ${look} const b = ballScr(), l = $('lbl').getBoundingClientRect();
            return {bg: c.backgroundColor, box: c.boxShadow, edge: c.textShadow !== 'none', col: [...e.children].map(x => getComputedStyle(x).color), rack: r1(top - r.bottom), mid: r1((r.left + r.right) / 2 - innerWidth / 2), ball: b.y < r.top - 12 || b.y > r.bottom + 12, low: (r.top + r.bottom) / 2 > innerHeight * .42, lbl: !l.width || l.top > r.bottom || l.bottom < r.top}`);
          eq([r.bg, r.box, r.edge], ['rgba(0, 0, 0, 0)', 'none', true], `${w} ${v}: [background, shadow of the card, dark edge]`); eq(new Set(r.col).size, 5, `${w} ${v}: colours ${r.col}`);
          yes(r.rack >= 0 && Math.abs(r.mid) < 2, `${w} ${v}: ${r.rack} px over the clubs, ${r.mid} px off the middle`); yes(r.ball, `${w} ${v}: over the ball`); yes(r.low || v === 'aerea', `${w} ${v}: too high`); yes(r.lbl, `${w} ${v}: over the reading of the putt`);
        }
      }
      size(914, 411); sleepSync(400);
      js(`toMenu(); toast('Cuenta exportada'); await sleep(400); return 1`);
      const m = js(`${look} return [c.backgroundColor, c.boxShadow !== 'none', e.textContent, Math.abs(r.top + r.height / 2 - innerHeight * .38) < 4]`);
      eq(m, ['rgb(255, 255, 255)', true, 'Cuenta exportada', true], 'in a menu [background, shadow, text, place]');
      noErrors();
    });

    /* ---- shadows */
    /* what the graphics card complains of: it draws nothing of a thing whose textures are not as its shader expects them */
    const CARD = `const gl = renderer.getContext(), card = () => { while (gl.getError()); renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); return gl.getError() };`;
    test('everything is drawn from the first frame, in every quality and after the phone took the graphics card away', () => {
      open(PHONE); eq(js(`${CARD} return card()`), 0, 'as it opens');
      round(1, {url: PHONE}); eq(js(`${CARD} return card()`), 0, 'on the tee');
      eq(js(`${CARD} const out = []; for (const q of ['2', '0', 'auto']) { PREF.q = q; applyQPref(); await sleep(150); out.push(card()) } return out`), [0, 0, 0], 'other qualities');
      eq(js(`${CARD} const x = gl.getExtension('WEBGL_lose_context'), back = new Promise(r => cv.addEventListener('webglcontextrestored', r, {once: true})); await sleep(50); x.loseContext(); await sleep(300); x.restoreContext(); await back; await sleep(400); return card()`), 0, 'after losing it');
      open.at = null;
      noErrors();
    });
    test('the live shadow keeps only its depth, the one thing that is read of it', () => {
      round(1, {url: PHONE});
      const kept = `const g = renderer.getContext(); if (!HWS) return 'no WebGL 2'; renderer.setRenderTarget(sun.shadow.map); const at = k => g.getFramebufferAttachmentParameter(g.FRAMEBUFFER, k, g.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE), r = [at(g.COLOR_ATTACHMENT0) !== g.NONE, at(g.DEPTH_ATTACHMENT) === g.TEXTURE, g.checkFramebufferStatus(g.FRAMEBUFFER) === g.FRAMEBUFFER_COMPLETE]; renderer.setRenderTarget(null); return r`;
      for (const q of ['auto', '2', '0']) eq(js(`PREF.q = '${q}'; applyQPref(); await sleep(400); ${kept}`), [false, true, true], `quality ${q}: [colours, depth, complete]`);
      js(`const x = renderer.getContext().getExtension('WEBGL_lose_context'); x.loseContext(); await sleep(500); x.restoreContext(); await sleep(1500); return 1`);
      eq(js(kept), [false, true, true], 'after the graphics card was taken away: [colours, depth, complete]');
      noErrors(); open.at = null;
    });
    test('the edge of a live shadow is a smooth ramp, without grain, in every quality', () => {
      round(1, {url: PHONE});
      for (const q of ['0', 'auto', '2']) {
        /* a pale board over the player's head, with the shadow of a smaller one on it, seen from right above. How much the light goes up and down along each row, against once down and once up */
        const r = js(`PREF.q = '${q}'; applyQPref(); camSnap = true; await sleep(500);
          const box = s => { const K = kit(); K.add(new THREE.BoxGeometry(s, .02, s), '#dddddd', 9, mat4(0, 0, 0, 1)); return new THREE.Mesh(K.done(), SOL) }, a = box(3), b = box(.5), d = U.uSun.value, N = 256, c = new THREE.OrthographicCamera(-.6, .6, .6, -.6, .1, 10), T = new THREE.WebGLRenderTarget(N, N), px = new Uint8Array(N * N * 4);
          a.position.copy(sunAt).addScaledVector(d, 2.6); b.position.copy(sunAt).addScaledVector(d, 3); b.rotation.y = .35; b.castShadow = true; scene.add(a, b);
          scene.updateMatrixWorld(); renderer.shadowMap.needsUpdate = true; renderer.render(scene, camera); b.visible = false;
          c.position.copy(a.position).addScaledVector(UP, 1); c.up.set(0, 0, -1); c.lookAt(a.position); c.updateMatrixWorld(); renderer.setRenderTarget(T); renderer.render(scene, c); renderer.readRenderTargetPixels(T, 0, 0, N, N, px); renderer.setRenderTarget(null);
          scene.remove(a, b); a.geometry.dispose(); b.geometry.dispose(); T.dispose(); renderer.shadowMap.needsUpdate = true;
          const out = []; for (let y = 88; y < 168; y += 8) { let tv = 0, lo = 999, hi = 0, last = null; for (let x = 0; x < N; x++) { const v = px[(y * N + x) * 4 + 1]; if (last !== null) tv += Math.abs(v - last); last = v; lo = Math.min(lo, v); hi = Math.max(hi, v) } out.push([hi - lo, +(tv / 2 / Math.max(1, hi - lo)).toFixed(2)]) } return out`);
        yes(r.every(([d]) => d > 40), `quality ${q}: no shadow on the board: ${JSON.stringify(r)}`);
        yes(r.every(([, k]) => k < 1.12), `quality ${q}: grain, up and down this many times too much: ${r.map(e => e[1])}`);
      }
      noErrors();
    });

    /* ---- frames per second: work that nobody sees is not done */
    /* counts, while f runs, the frames drawn, the times the live shadow was drawn again and the times a golfer's body was sent to the card */
    const COUNT = `const count = async f => { const sm = renderer.shadowMap, r0 = sm.render, rr = renderer.render, n = {frames: 0, shadows: 0}, v0 = G.map(g => g.geo.attributes.position.version); sm.render = function () { if (sm.autoUpdate || sm.needsUpdate) n.shadows++; return r0.apply(this, arguments) }; renderer.render = function (s, c) { if (c === camera) n.frames++; return rr.apply(this, arguments) }; try { await f() } finally { sm.render = r0; renderer.render = rr } n.bodies = G.reduce((a, g, i) => a + g.geo.attributes.position.version - v0[i], 0); return n };`;
    test('in a cart that stands still, neither the driver nor the shadow is worked out again', () => {
      ride(60, {url: PHONE});
      const r = js(`${COUNT} held.up = held.dn = 0; CT.v = 0; await waitFor(() => !SUS.on && !cartBusy()); await sleep(600); return count(() => sleep(1500))`);
      yes(r.frames >= 20, `only ${r.frames} frames`); yes(r.shadows <= 1 && r.bodies <= 1, JSON.stringify(r));
      /* and it is again as soon as the wheel turns */
      const t = js(`${COUNT} return count(async () => { held.l = 1; CT.v = 3; await sleep(500); held.l = 0; CT.v = 0; await sleep(100) })`);
      yes(t.shadows > 4 && t.bodies > 4, 'turning: ' + JSON.stringify(t));
      noErrors();
    });
    test('the shadow of the cart goes with it, also in the frames where it is not drawn again', () => {
      ride(140, {url: PHONE});
      /* where the live shadow says the middle of the cart is, against where it is: the difference, in yards */
      const r = js(`const out = []; let n = 0; const c = new THREE.Vector3(), rr = renderer.render, sm = renderer.shadowMap; renderer.render = function (s, k) { const again = sm.needsUpdate; rr.apply(this, arguments); if (k !== camera || out.length > 60) return; if (!again) n++; c.copy(sunAt).applyMatrix4(sun.shadow.matrix); const w = sun.shadow.camera.right * 2; out.push(+(Math.hypot(c.x - .5, c.y - .5) * w).toFixed(3)) }; held.up = 1; await waitFor(() => out.length > 60); held.up = 0; renderer.render = rr; return [Math.max(...out), n, CT.v > 3]`);
      yes(r[2], 'it did not move'); yes(r[0] < .03, `the shadow is ${r[0]} yd off`); yes(r[1] >= 20, `drawn again in all but ${r[1]} frames`);
      noErrors();
    });

    test('the mirrors leave out the cart, its driver and the grass around the ball', () => {
      ride(40, {url: PHONE, pref: {q: '2'}});
      const r = js(`const out = [], own = [], rr = renderer.render; renderer.render = function (s, c) { const n = renderer.info.render; if (c === MIR.cam) out.push([CART.g.visible, G[S.cur].root.visible, tufts.visible]); else if (c === camera && out.length) own.push([CART.g.visible, G[S.cur].root.visible, tufts.visible]); return rr.apply(this, arguments) }; try { await waitFor(() => out.length > 3 && own.length > 3) } finally { renderer.render = rr } return [[...new Set(out.map(String))], [...new Set(own.map(String))]]`);
      eq(r[0], ['false,false,false'], 'cart, driver and tufts in the mirrors'); eq(r[1], ['true,true,true'], 'and in the picture of the game itself, 40 yd from the ball');
      noErrors();
    });

    /* the picture as the game draws it, and with nothing left out for being out of sight: the greatest difference between the two, and the triangles of each.
       The grass around a ball that is 60 yd away or more is less than a pixel tall, and the game leaves it out whether it is in sight or not: it does not count */
    const WHOLE = `const shot = () => { const w = 640, h = 288, T = new THREE.WebGLRenderTarget(w, h, {encoding: THREE.sRGBEncoding}), px = new Uint8Array(w * h * 4); renderer.shadowMap.needsUpdate = true; renderer.setRenderTarget(T); renderer.render(scene, camera); const n = renderer.info.render.triangles; renderer.readRenderTargetPixels(T, 0, 0, w, h, px); renderer.setRenderTarget(null); T.dispose(); return [px, n] };
      const both = () => { const a = shot(), C = [], L = []; scene.traverse(o => { if (o.frustumCulled) { C.push(o); o.frustumCulled = false } }); for (const g of G) if (g.lay && g.root.visible) for (const o of g.laid) { L.push([o, o.visible]); o.visible = true } if (tufts.visible) for (const o of TUFP) { L.push([o, o.visible]); o.visible = true } const b = shot(); for (const o of C) o.frustumCulled = true; for (const [o, v] of L) o.visible = v; let d = 0; for (let i = 0; i < a[0].length; i++) d = Math.max(d, Math.abs(a[0][i] - b[0][i])); return [d, a[1], b[1]] };`;
    test('what is out of sight is not sent to the graphics card, and the picture is the same', () => {
      round(4, {url: PHONE, tee: 'mix'});
      const views = [];
      const see = (name, body) => { const r = js(`${WHOLE} ${body} camSnap = true; await sleep(250); return both()`); views.push([name, ...r]) };
      see('tee, the ball', ''); see('tee, the hole', 'held.look = true;');
      for (const a of [-2.2, -1, 1, 2.2]) see('tee, turned ' + a, `S.aimA += ${a};`);
      see('from the air', "S.aimA = Math.atan2(hole().pin.y - cur().y, hole().pin.x - cur().x); held.look = false; view = 'aerea';");
      for (const a of [1.3, .5, -.6, -1.8]) see('swing at ' + a, `view = 'ojos'; S.phase = 'swing'; sw.st = 'test'; sw.a = ${a};`);
      js(`sw.st = 'idle'; sw.a = 0; S.phase = 'aim'; return 1`);
      see('on the green', `const h = hole(); S.players.forEach((p, i) => { const a = 1 + i * 1.4; p.x = h.pin.x + Math.cos(a) * (4 + i); p.y = h.pin.y + Math.sin(a) * (4 + i); p.k = 2 }); S.ct.x = h.g.x - h.g.r - 14; S.ct.y = h.g.y; nextTurn(); await sleep(300);`);
      see('on the green, the hole', 'held.look = true;');
      round(4, {url: PHONE});
      js(`const h = hole(), a = at(h, 40), b = at(h, 60); S.players.forEach((p, i) => { const q = at(h, 190 + 9 * i); Object.assign(p, {x: q.x, y: q.y, k: 1}) }); S.ct = {x: a.x, y: a.y, a: Math.atan2(b.y - a.y, b.x - a.x)}; nextTurn(); camSnap = true; await waitFor(() => S.phase === 'cart' && CT.seated); await sleep(300); return 1`);
      see('in the cart', ''); see('in the cart, looking back', 'S.ct.a += 2.6;');
      eq(views.filter(v => v[1] > 0), [], 'the picture changes [view, difference, triangles, all of them]');
      const tee = views[0], cart = views[views.length - 2];
      yes(tee[2] < tee[3] * .55, `at the tee it still draws ${tee[2]} of ${tee[3]} triangles`); yes(cart[2] < cart[3] * .7, `in the cart it still draws ${cart[2]} of ${cart[3]} triangles`);
      noErrors();
    });

    /* ---- the rangefinder. Someone who asks for less motion has it at the eye at once, which is quicker to test */
    const CALM = PHONE + '&calm';
    /* inside the game: the ball d yd from the pin, on the side it is played from and off degrees round it; the rangefinder up, on what it shows by itself; and pointed at a place */
    const SCOPE = `const foot = () => { const P = hole().pin; return [P.x, hAt(P.x, P.y), P.y] }, clear = (x, y, z) => { const o = VIS.eye, v = new THREE.Vector3(x - o.x, y - o.y, z - o.z), l = v.length(); v.multiplyScalar(1 / l); return rayTrees(hole(), o, v, l) === Infinity && rayGround(o, v, l - 1) === Infinity };
      const put = async (d, off = 0) => { const h = hole(), P = h.pin, q = at(h, Math.max(0, h.total - 60)), a = Math.atan2(q.y - P.y, q.x - P.x) + off * Math.PI / 180, p = cur(); Object.assign(p, {x: P.x + Math.cos(a) * d, y: P.y + Math.sin(a) * d, k: 1, z: 0}); S.phase = 'aim'; CT.on = false; view = 'ojos'; S.aimA = Math.atan2(P.y - p.y, P.x - p.x); setClub(autoClub(surf(h, p.x, p.y), d)); camSnap = true; await sleep(60); return !['water', 'ob'].includes(surf(h, p.x, p.y)) };
      const reads = () => { visCam(); visMeasure(); return [$('vNum').textContent, VIS.locked] }, raise = async () => { await visRaise(); await sleep(30); return reads() }, lower = async () => { await visLower(); await sleep(30) };
      const real = (x, y, z) => Math.round(Math.hypot(x - VIS.eye.x, y - VIS.eye.y, z - VIS.eye.z)), point = (x, y, z) => { const o = VIS.eye; VIS.yaw = Math.atan2(z - o.z, x - o.x); VIS.pitch = Math.atan2(y - o.y, Math.hypot(x - o.x, z - o.z)); return reads() };`;
    test('the rangefinder comes up on the flag whenever it can be seen, and reads its yards', () => {
      const bad = []; let n = 0;
      for (const seed of ['visor-a', 'visor-b']) { round(1, {url: CALM, seed});
        for (const hi of [0, 1, 2]) { const r = js(`${SCOPE} startHole(${hi}); await sleep(200); const out = []; for (const d of [4, 8, 15, 25, 40, 60, 90, 130, 180]) for (const off of [-35, 0, 35]) { if (!await put(d, off)) continue; const got = await raise(), [x, y, z] = foot(), seen = [.4, 1.2, 2.1].some(k => clear(x, y + k, z)); if (seen) out.push([d, off, got, real(x, y, z)]); await lower() } return out`);
          for (const [d, off, [num, lock], want] of r) { n++; if (!lock || Math.abs(num - want) > 1) bad.push(`${seed} ${hi + 1}, ${d} yd at ${off}: ${num}${lock ? '' : ' not locked'}, it is ${want}`) } } }
      yes(n > 80, `only ${n} cases`); eq([bad.length, bad.slice(0, 6)], [0, []], `wrong of ${n}`);
      noErrors();
    });
    test('any part of the flag will do: the cloth, the middle of the pole and its foot', () => {
      const bad = []; round(1, {url: CALM, seed: 'visor-a'});
      for (const [k, deg] of [[2, 0], [25, 90], [25, 0]]) {
        const r = js(`${SCOPE} blow(${k}, ${deg}); U.uWi.value = ${k}; const w = hole().wind.a, out = []; for (const d of [6, 12, 30, 70, 150]) { if (!await put(d)) continue; await raise(); const [x, y, z] = foot(), want = real(x, y, z), droop = ${k} < 5; for (const [name, dx, up] of [['foot', 0, .1], ['middle', 0, 1.2], ['top', 0, 2.3], ['cloth', droop ? .12 : .45, droop ? 1.75 : 2.1]]) if (clear(x, y + up, z)) { const got = point(x + Math.cos(w) * dx, y + up, z + Math.sin(w) * dx); if (!got[1] || Math.abs(got[0] - want) > 1) out.push([d, name, ...got, want]) } await lower() } return out`);
        for (const e of r) bad.push(`wind ${k}: ` + e.join(' '));
      }
      eq([bad.length, bad.slice(0, 6)], [0, []], 'not measured');
      noErrors();
    });
    test('it always reads something but the sky: what hides the flag, or the ground at the edge of the circle', () => {
      round(1, {url: CALM, seed: 'visor-a'});
      /* right behind a tree, which hides the flag */
      const r = js(`${SCOPE} const out = []; for (const t of hole().trees.filter(t => { const P = hole().pin, d = Math.hypot(t.x - P.x, t.y - P.y); return t.c === 0 && t.r > 1.5 && d > 40 && d < 330 })) { if (out.length >= 6) break; const P = hole().pin, d = Math.hypot(t.x - P.x, t.y - P.y), p = cur(), k = (d + 7) / d, x = P.x + (t.x - P.x) * k, y = P.y + (t.y - P.y) * k; await put(d); Object.assign(p, {x, y}); S.aimA = Math.atan2(P.y - y, P.x - x); camSnap = true; await sleep(60); const got = await raise(), [fx, fy, fz] = foot(); if (![.2, 1.2, 2.1, 2.35].some(k => clear(fx, fy + k, fz))) out.push(got); await lower() } return out`);
      yes(r.length >= 3, `only ${r.length} hidden flags`); yes(r.every(([n, lock]) => !lock && +n > 0 && +n < 60), 'behind a tree: ' + JSON.stringify(r));
      /* the middle of the circle on the sky, just over the ground, the edge on it; and all of it in the sky */
      const e = js(`${SCOPE} await put(150); await raise(); const o = VIS.eye, a = S.aimA + .5, hits = p => { VIS.yaw = a; VIS.pitch = p; return Math.min(rayGround(o, visDir(vDir), 900), rayTrees(hole(), o, vDir, 900)) < Infinity }; let lo = -.5, hi = .34; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (hits(m)) lo = m; else hi = m } const px = visFz() / H; VIS.pitch = hi + 8 * px; const edge = reads(); VIS.pitch = .34; const sky = reads(); await lower(); return [edge, sky]`);
      yes(+e[0][0] > 0 && !e[0][1], 'over the skyline: ' + JSON.stringify(e[0])); eq(e[1], ['---', false], 'the sky');
      noErrors();
    });
    test('from the cart, stopped, it also comes up on the flag', () => {
      ride(60, {url: CALM, seed: 'visor-a'});
      const r = js(`${SCOPE} const h = hole(), c = at(h, h.total - 120), e = h.pin; S.ct = {x: c.x, y: c.y, a: Math.atan2(e.y - c.y, e.x - c.x) + .5}; camSnap = true; await sleep(200); const got = await raise(), [x, y, z] = foot(), seen = [.4, 1.2, 2.1].some(k => clear(x, y + k, z)); const w = real(x, y, z); await lower(); return [seen, got[1], Math.abs(got[0] - w) <= 1, S.phase]`);
      eq(r, [true, true, true, 'cart'], '[flag in sight, locked, right, phase]');
      noErrors();
    });
    test('on the range it reads the target it is aimed at', () => {
      round(1, {url: CALM});
      js(`toMenu(); $('mPrac').click(); await waitFor(() => S.practice); hideAll(); pracZone('range'); await waitFor(() => S.phase === 'aim' && !document.querySelector('.modal.on')); await sleep(500); return 1`);
      const r = js(`${SCOPE} const h = hole(), out = []; for (const t of h.tg) { const p = cur(); S.aimA = Math.atan2(t.y - p.y, t.x - p.x); camSnap = true; await sleep(80); const got = await raise(); out.push([t.d, ...got, real(t.x, hAt(t.x, t.y), t.y)]); await lower() } return out`);
      eq(r.filter(([, n, lock, want]) => !lock || Math.abs(n - want) > 1), [], 'wrong [target, reads, locked, it is]'); yes(r.length >= 5, 'targets'); open.at = null;
      noErrors();
    });

    /* ---- the driving buttons, where the player wants them */
    /* inside the game: where a button is on the stage; a drag of one to a point; what is wrong with the six of them */
    const LAYOUT = `const IDS = ['cL', 'cR', 'cBrk', 'cAcc', 'cRadio', 'cNext'], box = id => layBox($(id)), mid = id => { const b = box(id); return [Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)] };
      const drag = async (id, x, y) => { const [a, b] = mid(id), on = $('mLay'); pt('pointerdown', a, b, {on}); for (let i = 1; i <= 12; i++) { pt('pointermove', a + (x - a) * i / 12, b + (y - b) * i / 12, {on}); await sleep(8) } const red = $(id).classList.contains('no'); pt('pointerup', x, y, {on}); await sleep(60); return red };
      const wrong = () => { const out = [], L = [...IDS, ...document.querySelectorAll('#hudw .info, #hudw .wind, #hudw .col .rb')].map(e => typeof e === 'string' ? $(e) : e).filter(e => e.offsetWidth).map(e => [e.id || e.className, layBox(e)]);
        for (const [n, b] of L) if (b.x < 0 || b.y < 0 || b.x + b.w > W || b.y + b.h > H) out.push(n + ' off the screen');
        L.forEach(([n, a], i) => L.slice(i + 1).forEach(([m, b]) => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(n + '/' + m) })); for (const id of IDS) { const e = $(id); if (!e.offsetWidth || getComputedStyle(e).visibility !== 'visible' || getComputedStyle($('hudw')).opacity !== '1') out.push(id + ' not shown') } return out };
      const openLay = async from => { openSet(from || 'menu'); $('layB').click(); await sleep(250) };`;
    const PREFS = o => ({v: 1, act: null, users: {}, prefs: {cam: 'ojos', sens: '1', q: 'auto', snd: '1', vib: '1', ...o}, su: null});
    test('Ajustes opens the screen to move the driving buttons, on a touch screen only', () => {
      open(PHONE); open.at = PHONE;
      eq(js(`${LAYOUT} openSet('menu'); const row = !!$('layRow').offsetWidth; $('layB').click(); await sleep(300); return [row, screen(), wrong(), [...document.querySelectorAll('.tc, .rackw')].some(e => e.offsetWidth)]`), [true, 'mLay', [], false], '[row in Ajustes, screen, buttons badly placed, clubs shown]');
      js(`$('layOk').click(); await sleep(150); return 1`); eq(js(`return [screen(), document.body.classList.contains('lay'), !!$('cartw').offsetWidth]`), ['mSet', false, false], 'after «Listo» [screen, still moving, driving buttons]');
      open(BASE); open.at = null; eq(js(`openSet('menu'); return !!$('layRow').offsetWidth`), false, 'the row on a computer');
      noErrors();
    });
    test('a button goes where it is dragged, and is there on the next drive', () => {
      open(PHONE); open.at = PHONE;
      const at = js(`${LAYOUT} await openLay(); const was = mid('cBrk'); await drag('cAcc', 600, 200); await drag('cRadio', 420, 330); const r = [mid('cAcc'), mid('cRadio'), mid('cBrk').join() === was.join(), wrong()]; $('layOk').click(); return r`);
      eq(at, [[600, 200], [420, 330], true, []], '[accelerator, radio, the brake stays, badly placed]');
      const saved = js(`return JSON.parse(localStorage.getItem(AK))`); yes(saved.prefs.cart, 'saved');
      ride(150, {keep: saved, url: PHONE + '&otra=1'});
      eq(js(`${LAYOUT} return [mid('cAcc'), mid('cRadio'), wrong()]`), [[600, 200], [420, 330], []], 'on a drive after opening the game again [accelerator, radio, badly placed]');
      const r = js(`${LAYOUT} const e = $('cAcc'), [x, y] = mid('cAcc'); pt('pointerdown', x, y, {on: document.elementFromPoint(x, y)}); const a = [held.up, e.classList.contains('on')]; pt('pointerup', x, y, {on: e}); return [a, held.up]`);
      eq(r, [[1, true], 0], 'the pedal that was moved [held, pressed], released');
      noErrors();
    });
    test('a button cannot leave the screen, nor stay on another one or on a panel', () => {
      open(PHONE); open.at = PHONE;
      const r = js(`${LAYOUT} __h19Insets(30, 0, 24, 0); await openLay(); const out = {}; await drag('cL', -200, 900); out.corner = [box('cL').x, box('cL').y + box('cL').h - H];
        await drag('cNext', 2000, -300); out.other = wrong(); const [x, y] = mid('cBrk'); out.red = await drag('cR', x, y); out.onBrake = wrong(); out.redPanel = await drag('cR', 60, 30); out.onPanel = wrong(); const [u, v] = mid('bView'); await drag('cR', u, v); out.onColumn = wrong(); $('layOk').click(); return out`);
      yes(r.corner[0] >= 30 && r.corner[0] < 40 && r.corner[1] <= 0 && r.corner[1] > -10, `in the corner, clear of the camera hole: ${r.corner}`);
      eq([r.other, r.onBrake, r.onPanel, r.onColumn], [[], [], [], []], 'badly placed'); eq([r.red, r.redPanel], [true, true], 'red where it cannot stay');
      noErrors();
    });
    test('Ajustes fits every phone, without scrolling when it is held sideways', () => {
      const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480], [411, 914], [360, 740]]) {
        size(w, h); sleepSync(400); open(PHONE); open.at = PHONE;
        const r = js(`openSet('menu'); await sleep(150); const c = document.querySelector('#mSet .card'), out = []; if (innerWidth > innerHeight && c.scrollHeight > c.clientHeight + 1) out.push('scrolls ' + (c.scrollHeight - c.clientHeight) + ' px'); if (c.scrollWidth > c.clientWidth + 1) out.push('too wide');
          for (const e of c.querySelectorAll('button')) { if (e.offsetWidth && e.scrollWidth > e.clientWidth + 1) out.push('text: ' + e.textContent); if (e.offsetWidth && e.offsetHeight < 28) out.push('small: ' + e.textContent) } return out`);
        if (r.length) bad.push(`${w}x${h}: ${r.join(', ')}`);
      }
      size(914, 411); sleepSync(300); open.at = null; eq(bad, [], 'problems');
      noErrors();
    });
    test('«Restablecer» puts them all back', () => {
      open(PHONE); open.at = PHONE;
      eq(js(`${LAYOUT} await openLay(); const a = IDS.map(mid); await drag('cL', 300, 200); await drag('cBrk', 500, 120); const moved = PREF.cart && Object.keys(PREF.cart).sort(); $('layR').click(); await sleep(60); const same = IDS.map(mid).join() === a.join(); $('layOk').click(); return [moved, same, PREF.cart, JSON.parse(localStorage.getItem(AK)).prefs.cart]`), [['cBrk', 'cL'], true, null, null], '[moved, all back, in use, saved]');
    });
    test('a damaged place, or one that does not suit this screen, never leaves a button out of reach', () => {
      for (const [name, cart] of [['nonsense', 'hola'], ['not numbers', {cAcc: ['x', null], otro: [.5, .5]}], ['off the screen', {cAcc: [7, -3]}], ['one on another', {cAcc: [.5, .5], cBrk: [.51, .5]}], ['in a corner of a larger screen', {cAcc: [.999, .999], cL: [0, 1]}]]) {
        ride(150, {keep: PREFS({cart}), url: PHONE + '&d=' + encodeURIComponent(name)}); eq(js(`${LAYOUT} return wrong()`), [], name);
      }
      size(740, 360); sleepSync(500); try { eq(js(`${LAYOUT} return wrong()`), [], 'on a smaller screen') } finally { size(914, 411); sleepSync(300) }
      noErrors();
    });
    test('back from there goes to Ajustes, also in the middle of a drive, and the drive goes on', () => {
      ride();
      const r = js(`${LAYOUT} held.up = 0; await openNB(); await sleep(1200); $('cSet').click(); await sleep(100); await openLay('game'); const a = [screen(), wrong()]; const b = h19Back(); await sleep(150); const c = screen(); h19Back(); await sleep(150); return [a, b, c, screen(), S.phase, !!$('cartw').offsetWidth]`);
      eq(r, [['mLay', []], true, 'mSet', null, 'cart', true], '[there, back, then, after another back, phase, driving buttons]');
      noErrors();
    });
    test('the screen to move them fits every phone, also upright', () => {
      const bad = [];
      for (const [w, h] of [[914, 411], [800, 360], [740, 360], [1024, 480], [411, 914]]) {
        size(w, h); sleepSync(400); open(PHONE); open.at = PHONE;
        const r = js(`${LAYOUT} await openLay(); const out = wrong(), b = layBox(document.querySelector('.laybar')), hit = (n, a) => { if (a.w && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push('bar/' + n) }; for (const id of IDS) hit(id, box(id)); for (const q of ['.info', '.wind', '.col']) hit(q, layBox(document.querySelector('#hudw ' + q)));
          for (const e of document.querySelectorAll('.laybar button')) if (e.scrollWidth > e.clientWidth + 1) out.push('text: ' + e.textContent); if (b.x < 0 || b.y < 0 || b.x + b.w > W || b.y + b.h > H) out.push('bar off the screen'); if (W < H) out.push('drawn upright'); await drag('cBrk', W / 2, H * .6); const [x, y] = mid('cBrk'); if (Math.abs(x - W / 2) > 1 || Math.abs(y - H * .6) > 1) out.push('dragged to ' + x + ',' + y); $('layOk').click(); await sleep(200); return out`);
        if (r.length) bad.push(`${w}x${h}: ${r.join(', ')}`);
      }
      size(914, 411); sleepSync(300); open.at = null; eq(bad, [], 'problems');
      noErrors();
    });

    /* ---- the birds (sound_test.js hears them) */
    test('which bird sings next, from where and when is left to chance; with wind or fog there are fewer', () => {
      round();
      const r = js(`const take = k => Array.from({length: 600}, () => birdNext(k)), A = take(1), B = take(.5), mm = (L, f) => [Math.min(...L.map(f)), Math.max(...L.map(f))].map(v => Math.round(v * 100) / 100), avg = L => L.reduce((s, c) => s + c.wait, 0) / L.length;
        return {used: new Set(A.map(c => c.i)).size, all: BIRDS.length, twice: A.filter((c, i) => i && c.i === A[i - 1].i).length, rate: mm(A, c => c.rate), pan: mm(A, c => c.pan), vol: mm(A, c => c.vol), wait: mm(A, c => c.wait), avg: avg(A), fog: avg(B) / avg(A), end: Math.max(...BIRDS.map(b => b[0] + b[1]))}`);
      eq([r.used, r.twice], [r.all, 0], '[songs used, the same one twice running]'); yes(r.all >= 6 && r.end <= 14, `${r.all} songs, the last ends at ${r.end} s of 14`);
      yes(r.wait[0] >= 2.5 && r.wait[1] <= 9 && r.wait[1] - r.wait[0] > 5, `silences of ${r.wait} s`); yes(r.pan[0] < -.6 && r.pan[1] > .6 && r.rate[0] >= .85 && r.rate[1] <= 1.15 && r.rate[1] - r.rate[0] > .15 && r.vol[0] < .5 && r.vol[1] > .9, `side ${r.pan}, pitch ${r.rate}, volume ${r.vol}`);
      yes(Math.abs(r.fog - 2) < .3, `with fog the silences are ${r.fog} times as long`);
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
