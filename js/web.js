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

  /* Safari's engine stops showing a canvas that was hidden until something is drawn in it again. The map of the card is drawn once for each hole, so from the second time
     the card came out its page was blank: the same picture is put back each time */
  if (safari) {
    const card = document.getElementById('mCard'), map = document.getElementById('nbMap');
    new MutationObserver(() => {
      if (!card.classList.contains('nbo')) return;
      const c = map.getContext('2d');
      c.putImageData(c.getImageData(0, 0, map.width, map.height), 0, 0);
    }).observe(card, {attributes: true, attributeFilter: ['class']});
  }

  /* With the page turned a quarter (turned.css), Safari's engine takes the width of a card for its height, and what is stuck to its bottom is out of sight, or in the middle of
     a card taller than wide. A card of a try tells whether this one does it; if so, --stick has the difference */
  if (window.ResizeObserver) {
    const t = document.createElement('div');
    t.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;transform:rotate(90deg)';
    t.innerHTML = '<div style="width:200px;height:100px;overflow:auto"><div style="height:300px"></div><div style="position:sticky;bottom:0;height:20px"></div></div>';
    document.body.append(t);
    const c = t.firstChild, wrong = Math.abs(c.lastChild.getBoundingClientRect().left - c.getBoundingClientRect().left) > 1;
    t.remove();
    if (wrong) {
      const o = new ResizeObserver(l => l.forEach(({target, contentRect: r}) => target.style.setProperty('--stick', r.width - r.height + 'px')));
      document.querySelectorAll('#mStart .card,#mEnd .card').forEach(e => o.observe(e));
    }
  }

  /* Netlify's free plan puts a badge in the bottom right corner: with the class nfb the game makes room for it (web.css), until the player hides it */
  const badge = () => {
    const is = !!document.getElementById('nl-badge-frame'), was = document.body.classList.contains('nfb');
    if (is !== was) { document.body.classList.toggle('nfb', is); dispatchEvent(new Event('resize')) }
  };
  new MutationObserver(badge).observe(document.body, {childList: true});
  badge();
})();
