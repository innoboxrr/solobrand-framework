/**
 * `/assets/sb-recover.js` (P24-310): a page that comes from one version and asks for files of another
 * (while a version is being published, or a tab opened before it) loads itself again instead of staying
 * blank. `sb build` puts it first in the page's `<head>`, in every app, with nothing to add to `web/`.
 *
 * It is a plain script with a fixed name, so every version has it, and a file of its own, so the page's
 * CSP (no inline scripts) lets it in. It acts only when a built file failed AND the page cannot go on:
 *  - a script or stylesheet of the page itself failed before the page finished loading; or
 *  - a part loaded later failed and nothing is left on screen. If the app still shows something (its own
 *    error, a form half filled in), it is left alone.
 * At most 5 times in a minute, waiting longer each time; then it says so, with a button.
 */
import type { Plugin } from 'vite';

export const RECOVER_FILE = 'sb-recover.js';

/** Old browsers read it too: no syntax past ES5. */
export const RECOVER_SOURCE = `(function () {
  var KEY = 'sb-recover', WAITS = [300, 1000, 2000, 4000, 8000], started = false, loaded = false;
  function root() { return document.getElementById('root'); }
  function blank() { var r = root(); return r === null ? document.body === null || document.body.innerText.trim() === '' : r.childElementCount === 0; }
  function tries() {
    try {
      var s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      return s && Date.now() - s.at < 60000 ? s : { n: 0, at: Date.now() };
    } catch (e) { return null; }
  }
  function say() {
    var es = (document.documentElement.lang || navigator.language || '').slice(0, 2) === 'es';
    var box = document.createElement('div'), p = document.createElement('p'), b = document.createElement('button');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'padding:3rem 1rem;text-align:center;font-family:system-ui,sans-serif';
    p.textContent = es ? 'La página no terminó de cargar.' : 'The page did not finish loading.';
    b.type = 'button';
    b.textContent = es ? 'Volver a intentar' : 'Try again';
    b.onclick = function () { try { sessionStorage.removeItem(KEY); } catch (e) {} location.reload(); };
    box.appendChild(p); box.appendChild(b);
    (root() || document.body).appendChild(box);
  }
  function again(always) {
    if (started) return;
    started = true;
    var s = tries(), wait;
    if (s === null) {
      // Nowhere to count: once, never in a loop.
      var nav = performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
      wait = nav && nav.type !== 'reload' ? WAITS[0] : undefined;
    } else wait = WAITS[s.n];
    setTimeout(function () {
      started = false;
      if (!always && !blank()) return;
      if (wait === undefined) { if (blank()) say(); return; }
      if (s !== null) try { sessionStorage.setItem(KEY, JSON.stringify({ n: s.n + 1, at: s.at })); } catch (e) {}
      location.reload();
    }, wait === undefined ? 0 : wait);
  }
  window.addEventListener('load', function () { loaded = true; });
  window.addEventListener('error', function (e) {
    var t = e.target, url = t && (t.tagName === 'SCRIPT' ? t.src : t.tagName === 'LINK' && /stylesheet|modulepreload/.test(t.rel) ? t.href : '');
    if (!url || url.indexOf(location.origin + '__ASSETS__') !== 0) return;
    again(!loaded && t.rel !== 'modulepreload');
  }, true);
  window.addEventListener('vite:preloadError', function () { again(false); });
})();
`;

/** Emits the script next to the built files and names it first in `<head>`. */
export function recoverPlugin(): Plugin {
  let assets = '/assets/';
  return {
    name: 'solobrand:recover',
    apply: 'build',
    configResolved(config) {
      assets = `${config.base}${config.build.assetsDir}/`.replace(/\/{2,}/g, '/');
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: `${assets.replace(/^\//, '')}${RECOVER_FILE}`, source: RECOVER_SOURCE.replace('__ASSETS__', assets) });
    },
    transformIndexHtml: { order: 'post', handler: () => [{ tag: 'script', attrs: { src: `${assets}${RECOVER_FILE}` }, injectTo: 'head-prepend' }] },
  };
}
