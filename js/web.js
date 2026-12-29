/* 19 Banderas web: the page side of the browser version. It runs before the game and after app.js, which keeps the unfinished round.
   window.H19WEB tells the game that it is in a browser: installed is true when it was opened from its own icon (full screen on a computer is only F11). */
(() => {
  'use strict';
  const is = q => matchMedia(q).matches;
  const installed = navigator.standalone === true || is('(display-mode: standalone)') || is('(display-mode: fullscreen)') && is('(pointer: coarse)');
  const safari = /^Apple/.test(navigator.vendor || '');
  window.H19WEB = {installed};

  /* playing without internet */
  if ('serviceWorker' in navigator) addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    if (!installed) return;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const sounds = () => navigator.serviceWorker.ready.then(r => r.active.postMessage({sounds: safari ? '.m4a' : '.ogg'}));
    sounds();
    /* a new version that takes over may have others */
    if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', sounds);
  });

  /* exporting the account on an iPhone: the installed game has no downloads, so the file goes to the share sheet, which can save it */
  if (safari && navigator.maxTouchPoints > 0 && navigator.canShare) {
    const file = (name, data) => new File([data], name, {type: 'application/json'});
    if (navigator.canShare({files: [file('a.json', '{}')]})) {
      const save = ({filename, data}) => navigator.share({files: [file(filename, data)]}).catch(e => { throw {code: e && e.name === 'AbortError' ? 'declined' : 'host_unavailable'} });
      window.claude.use = name => name === 'downloads' ? Promise.resolve({save}) : Promise.reject({code: 'unavailable'});
    }
  }

  /* an iPhone may still give the old size when it says that it turned */
  addEventListener('orientationchange', () => setTimeout(() => dispatchEvent(new Event('resize')), 400));

  /* Netlify's free plan puts a badge in the bottom right corner: with the class nfb the game makes room for it (web.css), until the player hides it */
  const badge = () => {
    const is = !!document.getElementById('nl-badge-frame'), was = document.body.classList.contains('nfb');
    if (is !== was) { document.body.classList.toggle('nfb', is); dispatchEvent(new Event('resize')) }
  };
  new MutationObserver(badge).observe(document.body, {childList: true});
  badge();
})();
