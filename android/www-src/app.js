/* 19 Banderas app: the page side of the Android app. It runs before the game. The web version uses it too, for the unfinished round:
   there is no phone there, and the version is in the tag that loads this file (data-v).
   window.H19 is the phone (MainActivity's bridge): vibrate(json), saveFile(name, data, cb), version().
   The app calls back: h19Back() (the game's hook), __h19Pause(), __h19Resume(), __h19Insets(l, t, r, b), __h19Saved(cb, ok, code). */
(() => {
  'use strict';
  const N = window.H19;
  const has = f => !!N && typeof N[f] === 'function';
  const WEB = document.currentScript && document.currentScript.dataset.v || 'web';
  const VER = (() => { try { return has('version') ? String(N.version()) : WEB } catch (e) { return WEB } })();
  const KEY = 'hoyo19-app-ronda';

  /* vibration: the phone's own vibrator */
  if (has('vibrate')) {
    const vibrate = p => { try { N.vibrate(JSON.stringify(p)) } catch (e) { return false } return true };
    try { Object.defineProperty(navigator, 'vibrate', {value: vibrate, configurable: true, writable: true}) } catch (e) { /* keeps the browser's */ }
  }

  /* sound: every AudioContext the game makes is suspended while the app is in the background */
  const ctxs = [], held = new Set();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) {
    const H19Audio = class extends AC { constructor(...a) { super(...a); ctxs.push(this) } };
    window.AudioContext = H19Audio;
    if (window.webkitAudioContext) window.webkitAudioContext = H19Audio;
  }
  const quiet = () => { for (const c of ctxs) if (c.state === 'running') { held.add(c); c.suspend().catch(() => {}) } };
  const sound = () => { for (const c of held) c.resume().catch(() => {}); held.clear() };

  /* the unfinished round: the game hands its state to window.claude.hot, kept here in localStorage.
     A round saved by another version of the app is dropped: the game may have changed since. */
  let data = null, snap = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw != null) {
      const o = JSON.parse(raw);
      if (o && o.v === VER && o.s && typeof o.s === 'object') data = o.s;
      else localStorage.removeItem(KEY);
    }
  } catch (e) { try { localStorage.removeItem(KEY) } catch (_) { /* no storage */ } }
  const save = () => {
    if (!snap) return;
    let s;
    try { s = snap() } catch (e) { return }
    try { if (s == null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, JSON.stringify({v: VER, s})) } catch (e) { /* full or blocked */ }
  };

  /* saving a file (the account export): the phone asks where, then answers through __h19Saved */
  let next = 1;
  const waiting = new Map();
  window.__h19Saved = (cb, ok, code) => {
    const w = waiting.get(cb);
    if (!w) return;
    waiting.delete(cb);
    if (ok) w.res(); else w.rej({code: code || 'declined'});
  };
  const downloads = {
    save: ({filename, data: body}) => new Promise((res, rej) => {
      const cb = next++;
      waiting.set(cb, {res, rej});
      try { N.saveFile(String(filename), String(body), cb) } catch (e) { waiting.delete(cb); rej({code: 'host_unavailable'}) }
    }),
  };

  window.claude = {hot: {data, snapshot(fn) { snap = typeof fn === 'function' ? fn : null }}};
  if (N) window.claude.use = name => name === 'downloads' && has('saveFile') ? Promise.resolve(downloads) : Promise.reject({code: 'unavailable'});

  /* the camera cutout and the system bars, from the phone, in CSS px: the HUD keeps clear of them */
  let insets = null;
  window.__h19Insets = (l, t, r, b) => {
    const [L, T, R, B] = [l, t, r, b].map(v => Math.max(0, +v || 0) + 'px');
    if (!insets) { insets = document.createElement('style'); (document.head || document.documentElement).appendChild(insets) }
    insets.textContent = `#hudw{--sl:${L};--sr:${R};--st:${T};--sb:${B}}body.rot #hudw{--sl:${T};--sr:${B};--st:${R};--sb:${L}}`;
  };

  window.__h19Pause = () => { save(); quiet() };
  window.__h19Resume = () => { sound() };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { save(); quiet() } else sound() });
  addEventListener('pagehide', save);
  setInterval(save, 20000);

  /* a beta shows, over the game, how it is drawing: frames in the last second, the longest wait between two of them and the pixel ratio
     the automatic quality chose. Only screens drawn to the display count; a second with none (menus, the app in the background) shows 0
     and the wait across it is not counted */
  if (/-beta$/.test(VER) && window.THREE && THREE.WebGLRenderer) {
    const Base = THREE.WebGLRenderer;
    let gl = null, n = 0, worst = 0, prev = 0, box = null;
    THREE.WebGLRenderer = function (o) {
      const r = new Base(o), render = r.render;
      gl = r;
      r.render = function (s, c) {
        if (r.getRenderTarget() === null) { const t = performance.now(); if (prev && t - prev > worst) worst = t - prev; prev = t; n++ }
        return render.call(this, s, c);
      };
      return r;
    };
    THREE.WebGLRenderer.prototype = Base.prototype;
    setInterval(() => {
      if (!gl) return;
      if (!box) {
        box = document.createElement('div');
        box.id = 'h19fps';
        box.style.cssText = 'position:fixed;top:4px;left:50%;transform:translateX(-50%);z-index:99;pointer-events:none;padding:1px 8px;border-radius:8px;background:rgba(0,0,0,.45);color:#fff;font:600 11px/16px system-ui,sans-serif;white-space:nowrap';
        document.body.appendChild(box);
      }
      box.textContent = `${n} fps \u00b7 peor ${Math.round(worst)} ms \u00b7 res ${String(+gl.getPixelRatio().toFixed(2)).replace('.', ',')}`;
      if (!n) prev = 0;
      n = 0; worst = 0;
    }, 1000);
  }
})();
