export const APP_VERSION = 'v12';
const footer = document.getElementById('version');
if (footer) footer.textContent = '网页版本 ' + APP_VERSION;

let pending = false;
window.__pwaBusy = false;

function refreshIfIdle() {
  if (!pending || window.__pwaBusy) return;
  pending = false;
  location.reload();
}

export function setPwaBusy(busy) {
  window.__pwaBusy = busy;
  refreshIfIdle();
}

if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  let previous = sw.controller;
  let banner;
  sw.addEventListener('controllerchange', () => {
    const current = sw.controller;
    const upgraded = previous && current && current !== previous;
    previous = current;
    if (!upgraded) return; // A first install also claims the page.
    pending = true;
    if (window.__pwaBusy && !banner) {
      banner = document.createElement('button');
      banner.type = 'button';
      banner.className = 'primary pwa-update';
      banner.textContent = '有新版本，点此刷新';
      banner.onclick = () => {
        if (window.__pwaBusy) banner.textContent = '蓝牙使用中，结束后自动刷新';
        refreshIfIdle();
      };
      document.body.prepend(banner);
    }
    refreshIfIdle();
  });

  let registration;
  async function check() {
    try {
      registration ??= sw.register('./sw.js', {updateViaCache: 'none'}).catch(error => {
        registration = undefined; // Retry registration if the page initially opened offline.
        throw error;
      });
      await (await registration).update();
    } catch { /* Keep using the installed shell while offline. */ }
  }
  void check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
  setInterval(check, 30 * 60 * 1000);
}
