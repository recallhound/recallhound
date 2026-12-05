// "Add RecallBeagle to your home screen" prompt.
const KEY = 'rh-install-dismissed';

export function initInstallPrompt() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone || document.body.classList.contains('scan-page') || document.getElementById('ga')) return;
  let dismissed = 0;
  try { dismissed = +localStorage.getItem(KEY) || 0; } catch {}
  if (Date.now() - dismissed < 30 * 864e5) return;
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMobile = isIos || /Android/.test(ua);
  if (!isMobile) return;

  const show = (html, onInstall) => {
    const el = document.createElement('div');
    el.className = 'install';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Add RecallBeagle to your home screen');
    el.innerHTML = `<p>${html}</p>${onInstall ? '<button class="btn btn-orange" type="button" data-i>Add</button>' : ''}<button class="x" type="button" aria-label="Close"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    const close = () => { el.remove(); try { localStorage.setItem(KEY, String(Date.now())); } catch {} };
    el.querySelector('.x').addEventListener('click', close);
    el.querySelector('[data-i]')?.addEventListener('click', async () => { await onInstall(); close(); });
    document.body.appendChild(el);
  };

  if (isIos) {
    // Only Safari can add to the home screen on iPhone.
    const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    setTimeout(() => show(
      safari
        ? '<b>Add RecallBeagle to your home screen</b>Tap the Share button <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>, then <b style="display:inline;font:inherit;font-weight:700">Add to Home Screen</b>.'
        : '<b>Add RecallBeagle to your home screen</b><a href="/app/">See the three taps</a>.',
    ), 4000);
  } else {
    addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      show('<b>Add RecallBeagle to your home screen</b>Scan barcodes in one tap.', async () => { e.prompt(); await e.userChoice; });
    });
  }
}
