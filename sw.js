/* 19 Banderas web: the service worker, which keeps the game in the device. build_web.py fills in the four constants.
   The page comes from the network, so that a new version arrives by itself, and from here when the network does not answer or answers badly.
   Its scripts and fonts come from here, unless the page is of another version (?v=); its pictures, as the page, from the network first. A sound is kept the first time it is heard; the installed game asks for all of them. */
'use strict';
const VERSION = "web-c6e7465257";
const CORE = ["./", "js/three.min.js", "js/app.js", "js/web.js", "fonts/fonts.css", "fonts/barlowcondensed-v13-HTxwL3I-JCGChYJ8VI-L6OO_au7B4-Lwz3bWuYMBYro.woff2", "fonts/barlowcondensed-v13-HTxwL3I-JCGChYJ8VI-L6OO_au7B46r2z3bWuYMBYro.woff2", "fonts/barlowcondensed-v13-HTxwL3I-JCGChYJ8VI-L6OO_au7B47b1z3bWuYMBYro.woff2", "fonts/barlowcondensed-v13-HTxwL3I-JCGChYJ8VI-L6OO_au7B4873z3bWuYMBYro.woff2", "fonts/caveat-v23-Wnz6HAc5bAfYB2Q7ZjYYiAzcPA.woff2", "fonts/inter-v21-UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7W0Q5nw.woff2", "fonts/sora-v17-xMQ9uFFYT72X5wkB_18qmnndmSdSnh2BAfO5mnuyOo1lfiQwV6-xo6eeIw.woff2", "img/poster.webp"];
const SOUNDS = ["fairway-breeze.mp3", "fuego-en-la-disco.m4a", "fuego-en-la-disco.ogg", "golfito-alegre.m4a", "golfito-alegre.ogg", "green-horizon.m4a", "green-horizon.ogg", "lluvia.m4a", "lluvia.ogg", "pajaros.m4a", "pajaros.ogg", "playa-y-rumba.m4a", "playa-y-rumba.ogg", "que-suba-la-marea.m4a", "que-suba-la-marea.ogg", "tormenta.m4a", "tormenta.ogg", "trueno-lejano.m4a", "trueno-lejano.ogg", "trueno.m4a", "trueno.ogg", "vieja-escuela.m4a", "vieja-escuela.ogg"];
const SOUNDS_VERSION = "40bb182014";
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
