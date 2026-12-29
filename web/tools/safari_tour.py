#!/usr/bin/env python3
"""A tour of the web version in WebKit, the engine of Safari, as an iPhone shows it: a photo of every screen, and what is wrong in it: out of the window, covered,
cut, words on each other, too small for a finger, or under the notch of a phone that has one. It drives the browser of safari_test.py.

Run: python3 web/tools/safari_tour.py <folder for the photos> [view ...]   (it takes web/site as it is; ONLY=<regexp> goes only to the stops whose name matches)
A view is <width>x<height>, with an n at the end on a phone with a notch. 844x390n, 667x375 and 932x430n are the installed game and 844x331n is Safari with its bars; any other will do.
Held upright (390x844n and 375x667, and in Safari 390x664 and 375x553, where its bars cover the notch) the page is turned a quarter: everything is measured where it is
on the glass, so the notch is then at the left of the game.
"""
import json
import os
import re
import signal
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from safari_test import Safari, Server  # noqa: E402

DOOR = 'const hot=window.claude?.hot;'
# what the engine of a computer does not say of itself: a touch screen, opened from its icon (but with ?web), and with ?notch the margins and the shape of an iPhone 14
PRELUDE = """<style id="__ios" media="not all">:where(button){padding:0 1em}</style><script>(()=>{const q=new URLSearchParams(location.search),mm=matchMedia.bind(window),yes=m=>({matches:true,media:m,onchange:null,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
window.matchMedia=m=>/pointer:\\s*coarse/.test(m)||!q.has('web')&&/display-mode: standalone/.test(m)?yes(m):mm(m);if(!q.has('web'))Object.defineProperty(navigator,'standalone',{value:true});
/* no music: the players of this engine on a computer (GStreamer) sometimes get stuck when they start or stop, and the page with them. safari_test.py is the one that listens */
const M=HTMLMediaElement.prototype;Object.defineProperty(M,'src',{get(){return this.__src||''},set(v){this.__src=String(v)}});M.load=M.pause=()=>{};M.play=()=>Promise.resolve();window.Audio=function(u){const a=document.createElement('audio');a.src=u||'';return a};
if(!q.has('carta'))try{localStorage.setItem('hoyo19-novedades','ropero')}catch(e){}
/* a clock in our hands, for the gift */
const real=requestAnimationFrame.bind(window);let Q=[],fake=false,now=0,last=0,off=0;window.requestAnimationFrame=f=>fake?Q.push(f):real(t=>{last=Math.max(last,t+off);f(last)});
window.__raf={fake(){fake=true},back(){fake=false;off=Math.max(off,last-performance.now());const q=Q;Q=[];for(const f of q)requestAnimationFrame(f)},run(ms){now=Math.max(now,last);for(const end=now+ms;now<end;){now+=50;last=now;const q=Q;Q=[];for(const f of q)f(now)}}};
if(q.has('notch'))addEventListener('DOMContentLoaded',()=>{const up=innerHeight>innerWidth,d=document.createElement('div');d.id='__phone';d.innerHTML=
`<style>#__phone,#__phone i{position:fixed;pointer-events:none;z-index:2147483647}#__phone{inset:0;border-radius:44px;box-shadow:0 0 0 90px #000}#__phone i{background:#000;${up?'left:50%;top:0;width:210px;height:32px;margin-left:-105px;border-radius:0 0 20px 20px':'left:0;top:50%;width:32px;height:210px;margin-top:-105px;border-radius:0 20px 20px 0'}}#__phone b{position:fixed;left:50%;bottom:8px;width:${up?134:240}px;height:5px;margin-left:-${up?67:120}px;border-radius:3px;background:rgba(0,0,0,.75)}</style><i></i><b></b>`;document.documentElement.appendChild(d)})})()</script>"""
SIDE = {852: 59, 932: 59, 812: 50, 874: 62}  # the depth of the notch by the length of the phone, 47 if it is not here
NOTCH = '<style>:root{--saT:%dpx;--saR:0px;--saB:34px;--saL:0px}@media(orientation:landscape){:root{--saT:0px;--saR:%dpx;--saB:21px;--saL:%dpx}}</style>'


def change(page, address):
    """The page as an iPhone would have it, with a door into the game's own code: __ev runs a text where its functions are."""
    if DOOR not in page:
        raise SystemExit('safari_tour: no place for the door in the game')
    page = page.replace('<head>', '<head>' + PRELUDE, 1).replace(DOOR, 'window.__ev=s=>eval(s);' + DOOR, 1)
    page = re.sub(r'\(((any-)?pointer:\s*coarse|hover:\s*none)\)', '(min-width:0px)', page)  # in the styles; what is asked from a script, above
    if 'notch' in address:
        n = int(re.search(r'notch=(\d+)', address).group(1))
        page = re.sub(r'env\(safe-area-inset-(top|right|bottom|left)(?:,\s*0px)?\)', lambda m: f'var(--sa{m.group(1)[0].upper()})', page).replace('<style media=', NOTCH % (n, n, n) + '<style media=', 1)
    return page


LIB = r"""
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(f, ms = 45000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out: ' + f); await sleep(60) } }
const screen = () => { const m = [...document.querySelectorAll('.modal.on')].sort((a, b) => getComputedStyle(a).zIndex - getComputedStyle(b).zIndex).pop(); return m ? m.id : null };
const frames = n => new Promise(r => { const f = () => n-- > 0 ? requestAnimationFrame(f) : r(); f() });
/* nothing is moving any more: the styles' own animations, but those without an end */
const still = async () => { await waitFor(() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getComputedTiming().iterations === Infinity), 15000) };
const LV = n => Array.from({length: 8}, () => [n, 0]), D19 = '2026-12-01', BOTH = {h19q: D19, h19: D19};
/* nothing is open and nobody is in the middle of anything */
const clear = async () => { if (grip) gripCancel(); if (GIFT.st) { $('gBack').click(); await sleep(50) } ovG = null; if (VIS.on) { visLower(); await waitFor(() => !VIS.on) } nbReset(); $('mCard').classList.remove('on'); hide('mNews'); hide('mOro'); hideAll(); fx = null; CT.on = false; if (view !== 'ojos') view = 'ojos' };
const menu = async () => { await clear(); document.querySelector('#mStart .rules').open = false; toMenu() };
const click = s => { const e = document.querySelector(s); if (!e) throw new Error('there is no ' + s); e.click() };
/* the official course with these players; the ball of the first one at the share f of the hole hi, dy yards to the right of its line, for the second stroke */
const course = (o = {}) => makeGame(o.names || ['Ana María'], 'oficial', 18, 'mix', 'sol', {wd: '2027-03-01', accs: ['u1', 'u2'], cad: [true, true], ...o});
const put = (hi, f, dy = 0, k = 1) => { startHole(hi); const h = hole(), p = S.players[0], q = at(h, h.total * f); Object.assign(p, {x: q.x + q.nx * dy, y: q.y + q.ny * dy, z: 0, k, done: false}); p.lx = p.x; p.ly = p.y; S.cur = 0; S.phase = 'aim'; CT.on = false; fx = null; setClub(autoClub(surf(h, p.x, p.y), dPin(p))); camSnap = true; hud() };
const think = async () => { for (let i = 0; i < 4000 && !CAD.adv; i++) cadTick(); hud(); await frames(2) };
/* the ball of whoever plays ends there, without waiting for its flight */
const spot = (f, dy = 0) => { const h = hole(), q = at(h, h.total * f); return [q.x + q.nx * dy, q.y + q.ny * dy] };
const to = ([x, y], type = 'stop') => { const p = cur(), h = hole(); if (S.phase === 'cart') cartExit(); syncModels(); p.lx = p.x; p.ly = p.y; p.k++;
  S.shot = {club: 'Hierro 7', lie: surf(h, p.x, p.y), k: p.k, pow: 1, bs: 1, vel: 1, sx: p.x, sy: p.y, a: S.aimA, carry: null, total: null, off: null, apex: null, putt: false, head: false, tee: p.k === 1, ct: 'Limpio', ctC: 'ok', cu: 'Recto', cuC: 'ok'};
  S.phase = 'play'; fx = {pts: [[0, p.x, p.y, 0], [.01, x, y, 0]], ev: [], end: {type, x, y}, dry: {x, y}, t: 0, i: 0, e: 0, k: 1, flying: false}; update(1); S.tk++; if (S.phase === 'wait') nextTurn() };
/* the hole hi is over, with these strokes over par */
const over = (hi, ...d) => { fx = null; hide('mEnd'); S.hi = hi; const h = hole(); S.players.forEach((p, i) => { p.scores[hi] = h.par + d[i]; p.k = h.par + d[i]; p.done = true; p.hs[hi] = {putts: 2, pen: 0, fw: null, gir: false, dr: 0, hd: 0, out: false, cup: true} }); endHole() };
const tapG = () => $('mGift').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerId: 3, button: 0, clientX: innerWidth / 2, clientY: innerHeight / 2}));

/* what is wrong in what is on the screen. m: the margins of the phone, [top, right, bottom, left]; under: what is covered on purpose */
const FITS = '#mHome .hcard,#mMenu .card,#mStart .card,#mStart .lsrb,#retoBox,#mSet .card,#mZone .card,#mIns .card,#oroBox,#ropaBox';
const look = (m, under = '#none') => {
  const W0 = innerWidth, H0 = innerHeight, id = screen(), root = id ? $(id) : $('hudw'), bad = [], note = []; let press = 0; const R = e => e.getBoundingClientRect(), tall = H0 > W0, up = tall && !ROT; if (W < H) bad.push('no sale en horizontal');
  const shown = e => e.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}), name = e => (e.id ? '#' + e.id : e.className && e.className.baseVal === undefined ? '.' + String(e.className).split(' ')[0] : e.tagName) , say = e => (e.textContent.trim().replace(/\s+/g, ' ') || e.getAttribute('aria-label') || e.placeholder || name(e)).slice(0, 34);
  /* the part of a box that its containers let see: none, if it is waiting to be scrolled to */
  const seen = (r, e) => { const q = {l: r.left, t: r.top, r: r.right, b: r.bottom, cut: 0}; for (let p = e; p && p.id !== 'stage' && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; if (p === e && !p.children.length && s.textOverflow === 'ellipsis') continue; const k = R(p), roll = /auto|scroll/.test(s.overflowY + s.overflowX) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1);
      const c = Math.max(k.left - q.l, q.r - k.right, k.top - q.t, q.b - k.bottom); if (!roll && c > 2) q.cut = Math.max(q.cut, Math.round(c)); q.l = Math.max(q.l, k.left); q.t = Math.max(q.t, k.top); q.r = Math.min(q.r, k.right); q.b = Math.min(q.b, k.bottom) } return q };
  const margin = (q, what) => { const o = [['arriba', m[0] - q.t], ['derecha', q.r - (W0 - m[1])], ['abajo', q.b - (H0 - m[2])], ['izquierda', m[3] - q.l]].filter(([k, v], i) => m[i] && v > 1);
    if (!o.length) return; /* where the notch itself is, on the side it is held to, or the bar of the clock when it is upright */
    const hole = tall ? q.t < 40 : (q.l < 40 || q.r > W0 - 40) && q.t < H0 / 2 + 106 && q.b > H0 / 2 - 106; (hole ? bad : note).push((hole ? 'bajo la muesca: ' : 'en el margen: ') + what + ' (' + o.map(([k, v]) => k + ' ' + Math.round(v)).join(', ') + ')') };
  const out = q => Math.round(Math.max(-q.l, q.r - W0, -q.t, q.b - H0));
  for (const e of root.querySelectorAll('button,a[href],input,summary,.lgx.go')) { if (e.type === 'file' || e.closest(under) || !shown(e) || !e.getClientRects().length) continue; const q = seen(R(e), e), w = q.r - q.l, h = q.b - q.t; if (w < 4 || h < 4) continue; press++; const r = R(e);
    if (out(q) > 1) bad.push('fuera ' + out(q) + ' px: ' + say(e)); const x = (q.l + q.r) / 2, y = Math.min(q.b - 2, (q.t + q.b) / 2), t = document.elementFromPoint(Math.min(W0 - 1, Math.max(0, x)), Math.min(H0 - 1, Math.max(0, y)));
    if (t && t !== e && !e.contains(t) && !t.contains(e)) bad.push('tapado: ' + say(e) + ' por ' + name(t)); if (Math.min(r.width, r.height) < 34 && !e.matches('.lnk,summary,.trs button,a')) note.push('pequeño ' + Math.round(r.width) + 'x' + Math.round(r.height) + ': ' + say(e)); margin(q, say(e)) }
  /* until 18.3 the buttons of an iPhone have 1em at each side, where the game does not say another thing: what moves with that (this engine alone would not show it) */
  const B = [...root.querySelectorAll('button')].filter(e => !e.closest(under) && shown(e) && e.getClientRects().length), at = () => B.map(e => { const g = document.createRange(); g.selectNodeContents(e); const a = g.getBoundingClientRect(), b = R(e); return [a.left - b.left, a.width, b.width, b.height] }), a0 = at(); $('__ios').media = 'all'; const a1 = at(); $('__ios').media = 'not all'; const a2 = at(), far = (p, q) => Math.max(...p.map((v, j) => Math.abs(v - q[j])));
  B.forEach((e, i) => { const d = far(a0[i], a1[i]); if (d > 1.5 && far(a0[i], a2[i]) < .5) bad.push('Safari 15-18.3 lo mueve ' + Math.round(d) + ' px: ' + say(e)) });
  if (id && id !== 'mGift' && !press) bad.push('no hay nada que pulsar');
  const T = [], g = document.createRange(), bar = [...root.querySelectorAll('*')].filter(e => getComputedStyle(e).position === 'sticky' && getComputedStyle(e).bottom !== 'auto' && shown(e));
  const behind = (e, q) => bar.some(b => !b.contains(e) && b.closest('.card') && b.closest('.card').scrollHeight > b.closest('.card').clientHeight + 1 && q.b > R(b).top + 1);
  for (const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); w.nextNode();) { const n = w.currentNode, e = n.parentElement; if (!n.data.trim() || /^(STYLE|SCRIPT)$/.test(e.tagName) || e.closest('svg,#stats:not(.on),' + under) || !shown(e)) continue; g.selectNodeContents(n);
    for (const r of g.getClientRects()) { if (r.width < 2 || r.height < 2) continue; const q = seen(r, e); if (q.r - q.l < 2 || q.b - q.t < 3 || behind(e, q)) continue; const s = n.data.trim().replace(/\s+/g, ' ').slice(0, 34); if (m[2]) { const x = Math.min(q.l, W0 - q.r), y = Math.min(q.t, H0 - q.b); if (x < 47 && y < 47 && Math.hypot(47 - x, 47 - y) > 47) bad.push('en la esquina redonda: «' + s + '»') } if (out(q) > 1) bad.push('fuera ' + out(q) + ' px: «' + s + '»'); if (q.cut > Math.max(2, .2 * r.height)) bad.push('cortado ' + q.cut + ' px: «' + s + '»');
      const t = document.elementFromPoint((q.l + q.r) / 2, (q.t + q.b) / 2); if (id && t && !t.contains(e) && !e.contains(t)) bad.push('tapado: «' + s + '» por ' + name(t)); if (!e.closest('button,a,summary')) margin(q, '«' + s + '»'); T.push([q, e, s]) } }
  for (let i = 0; i < T.length; i++) for (let j = 0; j < i; j++) { const [a, e, s] = T[i], [b, f, z] = T[j]; if (e === f || id === 'mCard') continue; const x = Math.min(a.r, b.r) - Math.max(a.l, b.l), y = Math.min(a.b, b.b) - Math.max(a.t, b.t); const k = .4 * Math.min(a.r - a.l, a.b - a.t, b.r - b.l, b.b - b.t); if (x > k && y > k && Math.max(x, y) > 3) bad.push('uno sobre otro: «' + z + '» y «' + s + '»') }
  for (const e of root.querySelectorAll('*')) { if (!shown(e) || e.closest('svg')) continue; const s = getComputedStyle(e); if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) note.push('acortado: ' + say(e)); const v = e.scrollHeight - e.clientHeight, z = e.scrollWidth - e.clientWidth; if (/auto|scroll/.test(s.overflowX) && z > 1) bad.push('se sale de lado ' + z + ' px: ' + name(e)); if (/auto|scroll/.test(s.overflowY) && v > 1) (!up && e.matches(FITS) ? bad : note).push((!up && e.matches(FITS) ? 'no cabe, sobran ' : 'se desplaza ') + v + ' px: ' + name(e)) }
  /* what those rules leave in sight of what is under them */
  if (under !== '#none' && !up) { const a = R(document.querySelector('.lsrb')), b = R(document.querySelector(under)), c = R(document.querySelector(under).closest('.card')); if (Math.min(b.bottom, c.bottom) > a.bottom + 1) bad.push('asoma por debajo ' + Math.round(Math.min(b.bottom, c.bottom) - a.bottom) + ' px de lo que tapan las reglas') }
  return {id: id || 'juego', rot: ROT, size: [W0, H0], bad: [...new Set(bad)], note: [...new Set(note)], errs: window.__errs.splice(0)} };
"""

PEOPLE = {'v': 1, 'act': 'u1', 'users': {'u1': {'name': 'Ana María'}, 'u2': {'name': 'Maximiliano'}}, 'prefs': {}, 'su': None}
PARTS = ['cam', 'bus', 'pan', 'cin', 'zap', 'gua', 'cab', 'gaf', 'piel', 'car', 'tal', 'sin']
FOUR = "names: ['Ana María', 'Maximiliano', 'Eva', 'Leo']"
# every stop: its name and how it is reached, from wherever the one before was left
STOPS = [
    ('titulo', "await clear(); openHome()"),
    ('titulo, cuenta nueva', "await clear(); openHome('new')"),
    ('titulo, cuentas', "await clear(); openHome('list')"),
    ('menu', "await menu()"),
    ('nueva vuelta', "await menu(); click('#mPlay')"),
    ('nueva vuelta, cuatro y caddie', "await menu(); click('#mPlay'); click('#segO [data-v=n]'); for (let i = 0; i < 3; i++) { click('#addP'); const b = document.querySelector('#plist [data-pick]'); if (b) b.click() } click('#segK [data-v=\"1\"]'); click('#segC [data-v=new]')"),
    ('nueva vuelta, scramble', "await menu(); click('#mPlay'); click('#segO [data-v=s]')"),
    ('nueva vuelta, reglas', "await menu(); click('#mPlay'); click('#segO [data-v=n]'); document.querySelector('#mStart .rules').open = true"),
    ('reto', "await menu(); click('#tReto')"),
    *[(f'ropero, {k}', f"if (screen() !== 'mRopa') {{ await menu(); click('#mRopaB') }} click('#ropaBox [data-part={k}]'); await sleep(1300)") for k in PARTS],
    ('ropero, invitado', "await menu(); const was = ACC.act; ACC.act = null; try { click('#mRopaB') } finally { ACC.act = was } await sleep(300)"),
    ('estadisticas', "await menu(); click('#mStat')"),
    ('logros del hoyo 19', "await menu(); Object.assign(me(), {logros: {h19q: D19}, oro: null, caja: false}); openStats(true)"),
    ('logros, premio por reclamar', "await menu(); Object.assign(me(), {logros: {...BOTH}, oro: 'gua', caja: true}); openStats(true)"),
    ('ventana dorada', "await menu(); hideAll(); makeGame(['Ana María'], 'oro', 18, '2', 'sol', {accs: ['u1']}); hud(); await frames(2); goldWin('Logro desbloqueado · Ana María', '¿19 hoyos?', 'Tres birdies en una vuelta en Difícil. Ya tienes un hoyo extra por jugar: el hoyo 19. Para jugarlo, pulsa «HOYO 19» en tus logros, dentro de Mis estadísticas.', 'Seguir')"),
    ('hoyo 19', "await clear(); Object.assign(me(), {logros: {h19q: D19}, oro: null, caja: false}); startH19()"),
    ('regalo', "await menu(); Object.assign(me(), {logros: {...BOTH}, oro: 'gua', caja: true}); accSave(); openStats(true); __raf.fake(); await sleep(400); openGift(); __raf.run(4200)"),
    ('premio', "for (let i = 0; i < 6; i++) { tapG(); __raf.run(300) } __raf.run(4200)"),
    ('ajustes', "$('gOk') && $('gOk').click(); __raf.run(300); __raf.back(); await menu(); click('#mSetB')"),
    ('mover los botones', "await menu(); openSet('menu'); $('layB').click(); await sleep(400)"),
    ('como se juega', "$('layOk').click(); await sleep(200); await menu(); click('#mHowB')"),
    ('instalar', "await menu(); click('#mInsB')"),
    ('practica, draw', "await clear(); me().pal = LV(7); makePractice(['Ana María'], ['u1']); setClub(4); hud(); click('#tre [data-v=d]')"),
    ('practica, menu', "openZones()"),
    ('caddie', "await clear(); me().pal = LV(10); course(); put(0, .45); await think(); CAD.say('Viento de lado: apunta un poco a la izquierda y deja que la bola vuelva', 60000); hud()"),
    ('caddie, green', "await clear(); course(); put(0, 1); { const h = hole(), p = cur(); p.x = h.pin.x - 7; p.y = h.pin.y + 3; p.lx = p.x; p.ly = p.y; setClub(PT); camSnap = true } hud(); await think()"),
    ('green desde arriba', "click('#bGreen'); await sleep(900)"),
    ('mulligan', "await clear(); course({mull: 2, cad: [false, false]}); put(0, .45); S.mull = {pi: 0, hi: 0, club: 1, aimA: 0, aimP: .9, snap: JSON.stringify(cur())}; hud()"),
    ('tarjeta', "await clear(); course({" + FOUR + ", cad: []}); await frames(2); openNB(); await waitFor(() => NB.open && !NB.busy); await sleep(700)"),
    ('eleccion del scramble', "await clear(); course({" + FOUR + ", scr: true, cad: []}); await frames(2); to(spot(.55), 'water'); to(spot(.5, 90), 'ob'); await waitFor(() => $('mCard').classList.contains('on') && NB.open); await waitFor(() => NB.pt === 0); await sleep(700)"),
    ('visor', "await clear(); course({cad: []}); put(0, .45); await frames(3); visRaise(); await waitFor(() => VIS.up && !VIS.busy); await frames(4)"),
    ('carrito con radio', "await clear(); course({cad: []}); { const h = hole(), a = at(h, 40), b = at(h, 230); S.ct = {x: a.x, y: a.y, a: Math.atan2(b.y - a.y, b.x - a.x)}; Object.assign(cur(), {x: b.x, y: b.y, k: 1}) } nextTurn(); camSnap = true; await waitFor(() => S.phase === 'cart' && CT.seated); radioSet(true); await frames(4)"),
    ('fin del hoyo', "radioSet(false); await clear(); me().logros = {}; course({" + FOUR + ", cad: []}); await frames(2); over(0, -1, 0, 1, 2)"),
    ('fin de la vuelta', "await clear(); makeGame(['Ana María', 'Maximiliano', 'Eva', 'Leo'], 'fin', 3, '0', 'sol', {accs: ['u1', 'u2']}); await frames(2); for (let i = 0; i < 3; i++) over(i, -1, 0, 1, 2); final()"),
]
VIEWS = {'844x390n': '', '844x331n': '&web', '667x375': '', '932x430n': '', '390x844n': '', '390x664': '&web', '375x667': '', '375x553': '&web'}


def tour(view, folder):
    w, h = map(int, view.rstrip('n').split('x'))
    n = SIDE.get(max(w, h), 47) if view.endswith('n') else 0
    m = ([n, 0, 34, 0] if h > w else [0, n, 21, n]) if n else [0, 0, 0, 0]
    how = VIEWS.get(view, '') + (f'&notch={n}' if n else '')
    srv, b, res = Server(change), Safari(w, h), []
    ev = lambda body: b.js('return await window.__ev(args[0])', '(async()=>{' + LIB + body + '})()')  # noqa: E731

    def stop(name, go):
        if os.environ.get('ONLY') and not re.search(os.environ['ONLY'], name):
            return
        t = time.time()
        try:
            ev(go + '\nawait still(); await new Promise(r => setTimeout(r, 120));')
            r = ev(f'await still(); return look({m}' + (", '#mStart .lsB'" if 'reglas' in name else '') + ')')
        except OSError as e:
            raise SystemExit(f'safari_tour: {view}: the page no longer answers at «{name}» ({e})') from None
        except Exception as e:
            r = {'id': '?', 'bad': ['NO SE LLEGA: ' + str(e).splitlines()[0][:300]], 'note': [], 'errs': []}
        f = re.sub(r'\W+', '-', name)
        b.shot(folder / f'{view}-{len(res):02d}-{f}.png')
        res.append({'view': view, 'stop': name, **r})
        print(f"{'MAL ' if r['bad'] or r['errs'] else 'bien'} {view} {name} [{r['id']}] {time.time() - t:.0f} s" + ''.join('\n       ' + x for x in r['bad'] + ['ERROR ' + x for x in r['errs']]) + (('\n     · ' + ' | '.join(r['note'][:9])) if r['note'] else ''), flush=True)

    try:
        b('POST', '/timeouts', {'script': 120000, 'pageLoad': 120000})
        # nobody has an account yet, and the letter with the news has not been read
        b.open(srv.url + '?escena=1&carta' + how)
        b.until("window.__ev&&!document.getElementById('load')&&document.querySelector('.modal.on')", 90)
        size = b.js('return [innerWidth,innerHeight,H19WEB.installed]')
        if size != [w, h, '&web' not in how]:
            raise SystemExit(f'safari_tour: the window is {size}')
        ev("if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await frames(2)")
        stop('carta', "await waitFor(() => screen() === 'mNews' && $('newsImg').complete)")
        stop('carta, hasta el final', "$('newsList').scrollTop = 1e5; await sleep(150)")
        stop('titulo, primera vez', "click('#newsOk'); await sleep(200)")
        # from here on there are two accounts in the phone
        b.js("claude.hot.snapshot(null);localStorage.setItem('hoyo19-cuenta',args[0])", json.dumps(PEOPLE))
        b.open(srv.url + '?escena=1' + how)
        b.until("window.__ev&&!document.getElementById('load')&&document.querySelector('.modal.on')", 90)
        ev("if (window.__introSkip) __introSkip(); await waitFor(() => !$('intro')); await frames(2)")
        for name, go in STOPS:
            if name == 'instalar' and '&web' not in how:
                continue
            stop(name, go)
    finally:
        b.close()
        srv.http.shutdown()
    (folder / f'{view}.json').write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding='utf8')
    return res


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit('safari_tour: stopped'))  # it closes its browser too
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    wrong = sum(bool(r['bad'] or r['errs']) for v in sys.argv[2:] or VIEWS for r in tour(v, out))
    print(f'{wrong} stops with something wrong')
