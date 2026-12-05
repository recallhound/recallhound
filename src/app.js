import { search, rowHtml, esc } from './lib/search.js';
import { initInstallPrompt } from './lib/install.js';
import { initGetApp } from './lib/getapp.js';
import { initSaved, renderMyStuff } from './lib/saved.js';

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
}

// ---- Search results page ----
const out = document.getElementById('results');
if (out) {
  const params = new URLSearchParams(location.search);
  const q = params.get('q') || '';
  const input = document.getElementById('q');
  if (input) input.value = q;
  const status = document.getElementById('search-status');
  if (q.trim()) {
    document.title = `${q} recalls · RecallBeagle`;
    status.textContent = 'Sniffing';
    status.classList.add('searching');
    search(q)
      .finally(() => status.classList.remove('searching'))
      .then(({ results, total, upc }) => {
        if (!results.length) {
          status.textContent = '';
          out.innerHTML = '';
          document.getElementById('noresults').hidden = false;
          document.getElementById('noresults-q').textContent = q;
          return;
        }
        status.textContent = upc
          ? `The beagle found a match for barcode ${q}.`
          : `${total.toLocaleString('en-US')} recall${total === 1 ? '' : 's'} found${total > results.length ? `, showing the newest ${results.length}` : ''}.`;
        out.innerHTML = results.map(rowHtml).join('');
      })
      .catch(() => {
        status.textContent = 'Search could not load. Check your connection and try again.';
      });
  } else {
    status.textContent = 'Type a product, brand, car, model or barcode number.';
  }
}

// ---- Share button ----
for (const b of document.querySelectorAll('[data-share]')) {
  b.addEventListener('click', async () => {
    const data = { title: document.title, url: location.href };
    try {
      if (navigator.share) await navigator.share(data);
      else {
        await navigator.clipboard.writeText(location.href);
        b.setAttribute('aria-label', 'Link copied');
        b.title = 'Link copied';
      }
    } catch {}
  });
}

initSaved();
renderMyStuff();
initInstallPrompt();
initGetApp();
export { esc };
