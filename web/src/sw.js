/* 19 Banderas web: the service worker, which keeps the game in the device. build_web.py fills in the four constants.
   The page comes from the network, so that a new version arrives by itself, and from here when the network does not answer or answers badly.
   Its scripts and fonts come from here, unless the page is of another version (?v=); its pictures, as the page, from the network first. A sound is kept the first time it is heard; the installed game asks for all of them. */
'use strict';
const VERSION = null;
const CORE = null;
const SOUNDS = null;
const SOUNDS_VERSION = null;
const GAME = 'hoyo19-' + VERSION, AUDIO = 'hoyo19-audio-' + SOUNDS_VERSION;
const ask = url => new Request(url, {cache: 'no-cache'});

self.addEventListener('install', e => e.waitUntil((async () => {
  await (await caches.open(GAME)).addAll(CORE.map(ask));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('hoyo19-') && k !== GAME && k !== AUDIO) await caches.delete(k);
  await self.clients.claim();
})()));

/* the network's answer, if it is a good one and comes in time */
const soon = (req, ms) => new Promise((yes, no) => {
  const t = setTimeout(no, ms);
  fetch(req).then(r => r.ok ? yes(r) : no(), no).finally(() => clearTimeout(t));
});
/* what the device keeps; nothing if its storage fails, so that the network still answers */
const kept = (cache, name) => caches.open(cache).then(c => c.match(name)).catch(() => {});

async function script(q, name) {
  const v = new URL(q.url).searchParams.get('v'), had = await kept(GAME, name);
  return had && (!v || v === VERSION) ? had : fetch(q).then(r => r.ok || !had ? r : had, x => { if (had) return had; throw x });
}

async function sound(e, name) {
  const had = await kept(AUDIO, name);
  if (had) return had;
  const r = await fetch(ask(name));
  if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(AUDIO).then(c => c.put(name, copy)).catch(() => {})) }
  return r;
}

self.addEventListener('fetch', e => {
  const q = e.request, home = self.registration.scope;
  if (q.method !== 'GET' || !q.url.startsWith(home)) return;
  const name = q.url.slice(home.length).split(/[?#]/)[0];
  if (q.mode === 'navigate') {
    if (name === '' || name === 'index.html') e.respondWith(soon(q, 4000).catch(async () => await kept(GAME, './') || fetch(q)));
  } else if (name.startsWith('img/')) e.respondWith(soon(q, 4000).catch(async () => await kept(GAME, name) || fetch(q)));
  else if (SOUNDS.includes(name.replace('audio/', ''))) e.respondWith(sound(e, name));
  else if (CORE.includes(name)) e.respondWith(script(q, name));
});

/* {sounds: '.ogg'}: every sound in the format this browser plays, one after another; what is missing is asked for again the next time */
self.addEventListener('message', e => {
  const ext = e.data && e.data.sounds;
  if (ext) e.waitUntil((async () => {
    const c = await caches.open(AUDIO);
    for (const n of SOUNDS) if ((n.endsWith(ext) || n.endsWith('.mp3')) && !await c.match('audio/' + n)) await c.add(ask('audio/' + n)).catch(() => {});
  })());
});
