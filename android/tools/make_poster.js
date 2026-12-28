#!/usr/bin/env node
/* Makes img/poster.webp, the poster of the letter with the news (#mNews in the game): four golfers on the green of the hole 19, each with other clothes,
   the one in front with the golden glove. It is the game that draws it, with its own models, its own light and its own letters: this only puts everybody
   in their place, and the title between the golfer in front and the rest.
   It builds the bundle, serves it with a door into the game's own code (as the tests do) and drives agent-browser. The luck is always the same, and so is the picture.
   Run: node android/tools/make_poster.js */
'use strict';
const {execFileSync, spawn} = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');

const TOOLS = __dirname, ANDROID = path.dirname(TOOLS), WWW = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'www'), IMG = path.join(ANDROID, '..', 'img');
const OUT = path.join(IMG, 'poster.webp');
const SESSION = 'hoyo19-poster-' + process.pid;
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp'};
const DOOR = 'const hot=window.claude?.hot;';
const PRELUDE = `<script>let __seed = 19; Math.random = () => (__seed = __seed * 16807 % 2147483647) / 2147483647; try { localStorage.setItem('hoyo19-novedades', 'ropero') } catch (e) { /* no storage */ }</script>`;

/* the picture: 2 wide by 3 high, as #newsPic in the game */
const W = 640, H = 960, QUALITY = .86, MOST = 260e3;
/* Everything is placed from the flag, as the camera sees it: r yards to its right and f beyond it; u is how high. Angles in degrees; th: where the camera looks on the course */
const SCENE = {
  hole: 3, seed: 'poster', th: 140, cam: {r: 0, f: -9.2, u: .74, fov: 45, look: 2.32},
  /* the sun, from behind the camera: how much to its side and how high; the flag flies to the right */
  sun: [-38, 42], flag: 82, car: 6, cart: {r: -1.9, f: 4.6, a: 150},
  /* aim: where the shot goes, to the right of where the camera looks; a: the swing (+ going back, - after the ball); club: 0 the driver, 8 the putter; look: as in the wardrobe */
  cast: [
    {r: .4, f: -4.9, aim: 112, club: 0, a: -2.35, gold: true, eyes: 'camera', look: {cam: 5, bus: 0, pan: 3, cab: 6, zap: 2, cin: 1, gaf: 0, piel: 2, tal: 7, tap: 3}},
    {r: -1.3, f: -2.2, aim: 35, club: 4, a: 1.9, look: {cam: 7, bus: 0, pan: 4, cab: 1, zap: 0, cin: 3, gaf: 1, piel: 5, tal: 3, tap: 1}},
    {r: -.45, f: 1.5, aim: 150, club: 8, a: 0, look: {cam: 0, bus: 3, pan: 1, cab: 3, zap: 2, cin: 0, gaf: 0, piel: 0, tal: 4, tap: 2}},
    {drives: true, look: {cam: 1, bus: 0, pan: 2, cab: 4, zap: 0, cin: 0, gaf: 0, piel: 3, tal: 6, tap: 4}},
  ],
};

/* from here on, what runs inside the game: S, G, CART, camera and the rest of its names are at hand */
const DRAW = `
const V3 = (x, y, z) => new THREE.Vector3(x, y, z), rad = d => d * Math.PI / 180;

/* the hole, its light and everybody in their place; returns the camera of the picture and where the golden glove is */
async function stage(o, w, h) {
  PREF.q = '2'; applyQPref();
  makeGame(['a', 'b', 'c', 'd'], o.seed, 1, '2', 'sol', {h19: o.hole, hl: hlOf(10)});
  await new Promise(r => setTimeout(r, 500));
  const hl = hole(), pin = hl.pin, th = rad(o.th);
  const at = (r, f) => [pin.x + Math.cos(th) * f - Math.sin(th) * r, pin.y + Math.sin(th) * f + Math.cos(th) * r], up = ([x, y], u) => V3(x, hAt(x, y) + u, y);
  const sa = th + Math.PI + rad(o.sun[0]), se = rad(o.sun[1]);
  hl.wx = {...WX.sol, sp: [Math.cos(sa) * Math.cos(se), Math.sin(se), Math.sin(sa) * Math.cos(se)]}; hl.wind = {...hl.wind, k: 9, a: th + rad(o.flag)}; applyWeather();
  S.phase = 'hole'; hideAll();

  HL = o.cast.map(q => lookFix({...q.look, car: o.car, gua: 0}));
  o.cast.forEach((q, i) => { const u = outfit(i); if (q.gold) { u.oro = 'gua'; u.g = GOLD } dress(i, u); CART.bags[i].dress(u); if (!i) CART.paint(u.car) });
  for (const b of balls) ballOff(b);
  const [cx, cy] = at(o.cart.r, o.cart.f); S.ct = {x: cx, y: cy, a: th + rad(o.cart.a)}; syncCarts();

  const eye = up(at(o.cam.r, o.cam.f), o.cam.u), mid = V3(0, 0, 0); let glove = null, n = 0;
  o.cast.forEach((q, i) => {
    const g = G[i]; g.see(false); g.free = null; g.clubs.forEach(c => { c.visible = false }); laySh(g, false);
    if (q.drives) { paxOut(g); seatPose(g, CART, 0); g.root.visible = true; return }
    /* address puts the feet where they reach the ball: here the feet are what is placed */
    const aim = th + rad(q.aim), c = CLUBS[q.club], [x, y] = at(q.r, q.f), a0 = address(g, {x, y, z: 0}, aim, c), ball = {x: 2 * x - a0.P.x, y: 2 * y - a0.P.z, z: 0}, ad = address(g, ball, aim, c);
    g.pHd = null; pose(g, ad, q.a, q.eyes === 'camera' ? eye : up([ball.x, ball.y], BR), 0); g.root.visible = true; laySh(g, false);
    if (q.gold) glove = A.lh.clone();
    mid.add(ad.P); n++;
  });
  mid.multiplyScalar(1 / n);

  /* one shadow for all of them */
  const s = sun.shadow.camera, k = 8; s.left = s.bottom = -k; s.right = s.top = k; s.updateProjectionMatrix();
  sun.target.position.copy(mid).addScaledVector(UP, .9); sun.position.copy(sun.target.position).addScaledVector(U.uSun.value, 30); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  /* nothing of what helps to aim */
  for (const m of [aimArc, ring, disc, aimLine, CLINE.mesh, CLINE.ring, CLINE.dot, CLINE.edge, GLN.mesh, gGrid, gArr]) if (m) m.visible = false;

  const c = new THREE.PerspectiveCamera(o.cam.fov, w / h, .05, 1400); c.position.copy(eye); c.lookAt(up(at(0, 0), o.cam.look)); c.updateMatrixWorld();
  /* the flag, the tufts and the bushes are made for the game's camera */
  camera.position.copy(eye); camera.quaternion.copy(c.quaternion); camera.fov = c.fov; camera.aspect = c.aspect; camera.clearViewOffset(); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  syncFx(); plantTufts(); for (const x of wild) wildLod(x);
  scene.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert(); seen(c);
  return {c, glove: glove.project(c)};
}

/* what the camera c sees, w by h, drawn at twice the size; alone: only what is in the layer 6, on nothing */
function shot(c, w, h, alone) {
  const W2 = w * 2, H2 = h * 2, rt = new THREE.WebGLRenderTarget(W2, H2, {encoding: THREE.sRGBEncoding}), px = new Uint8Array(W2 * H2 * 4), cut = U.uCut.value;
  U.uCut.value = .5; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, c); renderer.readRenderTargetPixels(rt, 0, 0, W2, H2, px); renderer.setRenderTarget(null); rt.dispose(); U.uCut.value = cut;
  const a = cnv(W2, H2), b = cnv(w, h), x = a.getContext('2d'), z = b.getContext('2d'), im = x.createImageData(W2, H2), row = W2 * 4;
  for (let y = 0; y < H2; y++) im.data.set(px.subarray((H2 - 1 - y) * row, (H2 - y) * row), y * row);
  for (let i = 3; i < im.data.length; i += 4) im.data[i] = alone && im.data[i] < 128 ? 0 : 255;
  x.putImageData(im, 0, 0); z.imageSmoothingQuality = 'high'; z.drawImage(a, 0, 0, w, h); return b;
}
/* the golfer in front, cut out: with the shadows as they fell in the whole picture */
function cutOut(c, w, h) {
  const sm = renderer.shadowMap, was = sm.autoUpdate, alpha = renderer.getClearAlpha(), clear = renderer.getClearColor(new THREE.Color()).clone(), all = [];
  G[0].root.traverse(q => { all.push([q, q.layers.mask]); q.layers.enable(6) }); for (const l of [hemi, sun]) l.layers.enable(6);
  G[0].sh.visible = false; sm.autoUpdate = false; sm.needsUpdate = false; c.layers.set(6); renderer.setClearColor(0, 0);
  const b = shot(c, w, h, true);
  c.layers.set(0); renderer.setClearColor(clear, alpha); sm.autoUpdate = was; G[0].sh.visible = true; for (const [q, m] of all) q.layers.mask = m; for (const l of [hemi, sun]) l.layers.disable(6);
  return b;
}

/* the title, on a sky that is darker at the top; the grass is darker at the bottom, for the ribbon. u: a hundredth of the width */
function title(z, w, h) {
  const u = w / 100; let g = z.createLinearGradient(0, 0, 0, h * .36); g.addColorStop(0, 'rgba(8,44,84,.62)'); g.addColorStop(1, 'rgba(8,44,84,0)'); z.fillStyle = g; z.fillRect(0, 0, w, h * .36);
  g = z.createLinearGradient(0, h * .8, 0, h); g.addColorStop(0, 'rgba(4,26,14,0)'); g.addColorStop(1, 'rgba(4,26,14,.72)'); z.fillStyle = g; z.fillRect(0, h * .8, w, h * .2);
  z.save(); z.textAlign = 'center'; z.shadowColor = 'rgba(3,22,40,.55)'; z.shadowBlur = u * 2.6; z.shadowOffsetY = u * .7;
  z.font = '800 ' + u * 24 + 'px Sora'; z.letterSpacing = -u * 1.2 + 'px'; z.fillStyle = '#ffd23f'; z.fillText('19', w / 2, u * 23.5);
  z.font = '800 ' + u * 18 + 'px Sora'; z.letterSpacing = -u * .7 + 'px'; z.fillStyle = '#fff'; z.fillText('Banderas', w / 2, u * 39.2); z.restore();
}
function ribbon(z, w, h) {
  const u = w / 100, bw = u * 74, bh = u * 13.5; z.save(); z.translate(w / 2, h - u * 13.2); z.rotate(-.022);
  const g = z.createLinearGradient(-bw / 2, -bh / 2, bw / 2, bh / 2); for (const [k, c] of [[0, '#ffe88f'], [.45, '#f7c93b'], [.55, '#ffe27a'], [1, '#d99a1c']]) g.addColorStop(k, c);
  z.beginPath(); const x = -bw / 2, y = -bh / 2, r = u * 3.2; z.moveTo(x + r, y); z.arcTo(x + bw, y, x + bw, y + bh, r); z.arcTo(x + bw, y + bh, x, y + bh, r); z.arcTo(x, y + bh, x, y, r); z.arcTo(x, y, x + bw, y, r); z.closePath();
  z.shadowColor = 'rgba(0,0,0,.45)'; z.shadowBlur = u * 3; z.shadowOffsetY = u; z.fillStyle = g; z.fill(); z.shadowColor = 'transparent'; z.lineWidth = u * .45; z.strokeStyle = 'rgba(255,250,220,.9)'; z.stroke();
  z.font = '800 ' + u * 7.7 + 'px Sora'; z.textAlign = 'center'; z.fillStyle = '#231700'; z.fillText('Update Ropero', 0, u * 2.75); z.restore();
}
/* the glitter of the golden glove, at x, y */
function glitter(z, w, x, y) {
  const u = w / 100, star = (x, y, r, k) => {
    const q = z.createRadialGradient(x, y, 0, x, y, r * .75); q.addColorStop(0, 'rgba(255,244,190,' + .75 * k + ')'); q.addColorStop(.35, 'rgba(255,214,90,' + .3 * k + ')'); q.addColorStop(1, 'rgba(255,205,70,0)');
    z.globalCompositeOperation = 'screen'; z.fillStyle = q; z.beginPath(); z.arc(x, y, r * .75, 0, 7); z.fill(); z.globalCompositeOperation = 'source-over';
    z.fillStyle = 'rgba(255,252,232,' + k + ')'; z.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 - Math.PI / 2, R = r * (i % 2 ? .085 : i % 4 ? .62 : 1); z.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R) } z.closePath(); z.fill() };
  star(x + u * 2.6, y - u * 1.9, u * 5.4, .95); star(x - u * 2.7, y + u * 4.6, u * 2.4, .9); star(x + u * 5.2, y + u * 3.6, u * 1.9, .8);
}

async function poster(o, w, h, quality) {
  await document.fonts.load('800 40px Sora', '19 Banderas');
  const {c, glove} = await stage(o, w, h); renderer.shadowMap.needsUpdate = true;
  const b = shot(c, w, h), z = b.getContext('2d'), front = cutOut(c, w, h);
  title(z, w, h);
  z.save(); z.shadowColor = 'rgba(3,18,34,.5)'; z.shadowBlur = w * .02; z.drawImage(front, 0, 0); z.restore();
  ribbon(z, w, h); glitter(z, w, (glove.x + 1) / 2 * w, (1 - glove.y) / 2 * h);
  return b.toDataURL('image/webp', quality);
}
`;

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ab = (...a) => execFileSync('timeout', ['170', 'agent-browser', '--session', SESSION, ...a], {encoding: 'utf8', timeout: 180000, maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe']}).trim();
const raw = code => JSON.parse(JSON.parse(ab('eval', '-b', Buffer.from(code).toString('base64')).split('\n').pop()));
const js = body => raw(`window.__ev(${JSON.stringify(`(async () => JSON.stringify(await (async () => { ${body} })()))()`)})`);
const fail = msg => { throw new Error(msg) };

/* the bundle, served from its own process: agent-browser calls block this one */
function serveForever() {
  const srv = http.createServer((req, rsp) => {
    const rel = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[/\\]+/, ''), f = path.join(WWW, rel);
    if (!f.startsWith(WWW + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { rsp.writeHead(404); rsp.end(); return }
    let body = fs.readFileSync(f);
    if (rel === 'index.html') {
      const t = body.toString('utf8');
      if (!t.includes(DOOR)) fail('no place for the door in the game');
      body = Buffer.from(t.replace('<head>', '<head>\n' + PRELUDE).replace(DOOR, 'window.__ev=s=>eval(s);' + DOOR));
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

async function main() {
  fs.mkdirSync(IMG, {recursive: true});
  execFileSync('python3', ['-I', path.join(TOOLS, 'build_www.py')], {stdio: 'inherit'});
  const srv = await serve();
  try {
    ab('open', `http://127.0.0.1:${srv.port}/index.html`); ab('set', 'viewport', '914', '411', '1');
    for (let i = 0; ; i++) {
      try { if (js(`if (window.__introSkip) __introSkip(); return !!document.querySelector('.modal.on') && !document.getElementById('intro')`)) break } catch (e) { /* loading */ }
      if (i > 200) fail('the game did not start');
      sleepSync(300);
    }
    const url = js(`${DRAW}\nreturn poster(${JSON.stringify(SCENE)}, ${W}, ${H}, ${QUALITY})`), [head, data] = url.split(',');
    if (head !== 'data:image/webp;base64') fail('this browser does not write WebP: ' + head);
    const b = Buffer.from(data, 'base64');
    if (b.length > MOST) fail(`the poster takes ${b.length} bytes, over ${MOST}: lower QUALITY`);
    fs.writeFileSync(OUT, b);
    console.log(`make_poster: ${path.relative(path.dirname(ANDROID), OUT)} ${W}x${H} (${(b.length / 1e3).toFixed(0)} kB)`);
  } finally {
    try { ab('close') } catch (e) { /* already closed */ }
    srv.child.kill();
  }
}

if (process.argv[2] === '--serve') serveForever();
else main().catch(e => { console.error('make_poster: ' + (e.stderr ? String(e.stderr).trim() : e.message)); process.exit(1) });
