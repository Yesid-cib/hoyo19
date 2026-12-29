#!/usr/bin/env node
/* Tests for the service worker by itself: the same file that is published, with a network and a device that fail in ways a real browser
   cannot be asked for. What works in a browser is in web_test.js.
   Run: node web/tools/sw_test.js   (it takes web/site as it is: web/build_web.py makes it) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const CODE = fs.readFileSync(path.join(__dirname, '..', 'site', 'sw.js'), 'utf8'), HOME = 'https://x.test/golf/';
const VERSION = CODE.match(/const VERSION = "([^"]+)"/)[1], NEXT = 'web-0000000000', other = CODE.replaceAll(VERSION, NEXT);

class Req { constructor(u, o = {}) { this.url = new URL(u.url || u, HOME).href; this.method = 'GET'; this.mode = o.mode || 'cors' } }
const key = r => new Req(r).url.slice(HOME.length).split(/[?#]/)[0] || './';

/* a device that keeps what it is told to (store) and a site: site(name) is the status it answers, 'down' or 'never'. A minute lasts half a second */
function world() {
  const store = new Map(), w = {store, version: VERSION, broken: false, site: () => 200};
  const fetch = async q => {
    const n = key(q), a = w.site(n);
    if (a === 'down') throw new TypeError('Failed to fetch');
    if (a === 'never') return new Promise(() => {});
    return new Response(`${n} ${w.version}`, {status: a});
  };
  const caches = {
    async open(name) {
      if (w.broken) throw new Error('the storage does not open');
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      const add = async l => { const rs = await Promise.all(l.map(fetch)); if (rs.some(r => !r.ok)) throw new TypeError('bad answer'); l.forEach((q, i) => m.set(key(q), rs[i])) };
      return {match: async q => { const r = m.get(key(q)); return r && r.clone() }, put: async (q, r) => { m.set(key(q), r) }, add: q => add([q]), addAll: add};
    },
    keys: async () => [...store.keys()], delete: async name => store.delete(name),
  };
  /* a worker with this code: installed, in charge and asked for things */
  w.worker = code => {
    const on = {}, self = {addEventListener: (t, f) => { on[t] = f }, skipWaiting: async () => {}, clients: {claim: async () => {}}, registration: {scope: HOME}};
    vm.runInNewContext(code, {self, caches, fetch, Request: Req, URL, clearTimeout, setTimeout: (f, ms) => setTimeout(f, ms / 120)});
    const fire = async t => { const p = []; on[t]({waitUntil: x => p.push(x)}); await Promise.all(p) };
    return {
      async start() { await fire('install'); await fire('activate') },
      /* what the page gets: the text, the status if it is not good, or 'no answer' */
      async get(u, mode) {
        let r = null;
        on.fetch({request: new Req(u, {mode}), respondWith: x => { r = x }, waitUntil() {}});
        if (!r) return 'not ours';
        try { r = await r } catch (e) { return 'no answer' }
        return r ? r.ok ? r.text() : r.status : 'no answer';
      },
      page() { return this.get('?a=1', 'navigate') },
    };
  };
  return w;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) };
const S = v => `js/three.min.js?v=${v}`;

test('without internet the page, its scripts and the sounds already heard come from the device', async () => {
  const w = world(), s = w.worker(CODE); await s.start(); await s.get('audio/lluvia.ogg'); await new Promise(r => setTimeout(r, 5));
  w.site = () => 'down';
  eq([await s.page(), await s.get(S(VERSION)), await s.get('audio/lluvia.ogg'), await s.get('audio/trueno.ogg')], [`./ ${VERSION}`, `js/three.min.js ${VERSION}`, `audio/lluvia.ogg ${VERSION}`, 'no answer'], '[page, script, heard, never heard]');
});
test('a site that is paused, broken or never answers: the page kept comes out', async () => {
  const w = world(), s = w.worker(CODE); await s.start();
  for (const a of [503, 404, 500, 'never']) { w.site = () => a; eq(await s.page(), `./ ${VERSION}`, `with ${a}`) }
});
test('if the storage of the browser fails, the game loads from the network', async () => {
  const w = world(), s = w.worker(CODE); await s.start(); w.broken = true;
  eq([await s.page(), await s.get(S(VERSION)), await s.get('audio/lluvia.ogg')], [`./ ${VERSION}`, `js/three.min.js ${VERSION}`, `audio/lluvia.ogg ${VERSION}`], '[page, script, sound]');
});
test('a new page gets its own scripts, and the kept ones if the site fails right then', async () => {
  const w = world(), s = w.worker(CODE); await s.start(); w.version = NEXT;
  eq([await s.page(), await s.get(S(NEXT))], [`./ ${NEXT}`, `js/three.min.js ${NEXT}`], '[page, script]');
  for (const a of [503, 404, 'down']) { w.site = () => a; eq(await s.get(S(NEXT)), `js/three.min.js ${VERSION}`, `script with ${a}`) }
});
test('the poster of a new version is its own from the first time, and the kept one comes out without internet', async () => {
  const w = world(), s = w.worker(CODE), P = 'img/poster.webp'; await s.start(); w.version = NEXT;
  eq(await s.get(P), `${P} ${NEXT}`, 'with internet');
  for (const a of [503, 404, 'down', 'never']) { w.site = () => a; eq(await s.get(P), `${P} ${VERSION}`, `with ${a}`) }
});
test('a new version takes over and drops the old copies; one that cannot be brought whole changes nothing', async () => {
  const w = world(); await w.worker(CODE).start(); const kept = [...w.store.keys()].filter(k => !k.includes('audio'));
  w.version = NEXT; w.site = n => n === 'js/web.js' ? 503 : 200;
  let failed = false; try { await w.worker(other).start() } catch (e) { failed = true }
  w.site = () => 'down';
  eq([failed, await w.worker(CODE).page()], [true, `./ ${VERSION}`], '[not installed, the old one still opens]');
  w.site = () => 200; const s = w.worker(other); await s.start(); w.site = () => 'down';
  eq([await s.page(), kept.some(k => w.store.has(k))], [`./ ${NEXT}`, false], '[page, old copies left]');
});

(async () => {
  let bad = 0;
  for (const [name, fn] of tests) try { await fn(); console.log('ok   - ' + name) } catch (e) { bad++; console.log(`FAIL - ${name}: ${e.message}`) }
  console.log(`${tests.length - bad} of ${tests.length} passed`);
  process.exit(bad ? 1 : 0);
})();
