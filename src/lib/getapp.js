// The /app page ("Get the app"): shows only the steps this visitor's device needs to add
// RecallBeagle to a home screen or Dock. Without JavaScript the page shows both the Android
// and the iPhone steps. detectInstall() is pure so it can be tested against user-agent strings.

// In-app browsers that cannot add home-screen icons (checked first).
const IN_APP = [
  ['Facebook', /FBAN|FBAV|FB_IAB|FBIOS/i],
  ['Messenger', /Messenger|MessengerForiOS|Orca-Android/i],
  ['Instagram', /Instagram/i],
  ['TikTok', /musical_ly|TikTok|BytedanceWebview|trill_/i],
  ['Snapchat', /Snapchat/i],
  ['LinkedIn', /LinkedInApp/i],
  ['Pinterest', /Pinterest/i],
  ['the Google app', /\bGSA\//],
  ['Line', /\bLine\//],
];

// Returns { mode, browser, inApp, ipad }; mode is installed | inapp | ios | android | desktop.
export function detectInstall(ua = '', ctx = {}) {
  if (ctx.standalone) return { mode: 'installed', browser: null, inApp: null, ipad: false };
  const ipadAsMac = /Macintosh/.test(ua) && (ctx.maxTouchPoints || 0) > 0; // Macs report no touch points
  const ios = /iPhone|iPad|iPod/.test(ua) || ipadAsMac;
  const android = /Android/.test(ua);
  for (const [name, re] of IN_APP) if (re.test(ua)) return { mode: 'inapp', browser: null, inApp: name, ipad: false };
  // A bare Android WebView (an app showing a page) marks itself "; wv)".
  if (android && /;\s*wv\)/.test(ua)) return { mode: 'inapp', browser: null, inApp: 'this app', ipad: false };
  if (ios) {
    const b = /CriOS/.test(ua) ? 'chrome' : /FxiOS/.test(ua) ? 'firefox' : /EdgiOS/.test(ua) ? 'edge' : 'safari';
    return { mode: 'ios', browser: b, inApp: null, ipad: ipadAsMac || /iPad/.test(ua) };
  }
  if (android) {
    const a = /SamsungBrowser/.test(ua) ? 'samsung' : /Firefox/.test(ua) ? 'firefox' : /EdgA/.test(ua) ? 'edge' : 'chrome';
    return { mode: 'android', browser: a, inApp: null, ipad: false };
  }
  const d = /Edg\//.test(ua) ? 'edge' : /Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other';
  return { mode: 'desktop', browser: d, inApp: null, ipad: false };
}

export function initGetApp() {
  const box = document.getElementById('ga');
  if (!box) return;
  const $ = (s) => box.querySelector(s);
  const url = box.getAttribute('data-url');
  let prompt = null;

  const paintButton = () => {
    const on = !!prompt && box.getAttribute('data-mode') !== 'installed';
    box.querySelectorAll('.ga-install').forEach((b) => { b.hidden = !on; });
    box.classList.toggle('has-prompt', on);
  };
  const show = (info) => {
    box.setAttribute('data-mode', info.mode);
    box.setAttribute('data-browser', info.browser || '');
    if (info.inApp) $('#gaInApp').textContent = info.inApp;
    if (info.mode === 'ios') $('#gaIosH').textContent = info.ipad ? 'On iPad' : 'On iPhone';
    if (info.ipad) $('#gaIosAlt').textContent = 'On iPad, tap the Share button at the top of the screen instead.';
    const other = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox' }[info.browser];
    if (info.mode === 'ios' && other) $('#gaIosApp').textContent = other;
    paintButton();
  };

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const info = detectInstall(navigator.userAgent, { maxTouchPoints: navigator.maxTouchPoints || 0, standalone });
  show(info);

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; paintButton(); });
  addEventListener('appinstalled', () => { prompt = null; info.mode = 'installed'; show(info); });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('ga-install') && prompt) {
      const p = prompt;
      prompt = null;
      p.prompt();
      Promise.resolve(p.userChoice).then((c) => {
        if (c && c.outcome === 'accepted') info.mode = 'installed';
        show(info);
      }, () => show(info));
    } else if (b.id === 'gaShare') {
      navigator.share({ title: 'RecallBeagle', text: 'Scan a barcode or VIN to see if it has been recalled.', url }).catch(() => {});
    } else if (b.id === 'gaCopy') {
      const done = () => { b.textContent = 'Link copied'; setTimeout(() => { b.textContent = 'Copy link'; }, 2500); };
      const fallback = () => {
        const t = document.createElement('textarea');
        t.value = url;
        document.body.appendChild(t);
        t.select();
        try { document.execCommand('copy'); } catch {}
        t.remove();
        done();
      };
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, fallback);
      else fallback();
    }
  });
  if (typeof navigator.share === 'function') $('#gaShare').hidden = false;
}
