// "My stuff": recalls and cars saved on this device (localStorage only; nothing leaves the phone).
import { esc, fmtDate } from './search.js';

const KEY = 'rh-saved';
export function getSaved() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
function setSaved(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}
const keyOf = (i) => (i.type === 'car' ? `car:${i.year}:${i.make}:${i.model}`.toLowerCase() : `recall:${i.path}`);

export function isSaved(item) {
  return getSaved().some((i) => keyOf(i) === keyOf(item));
}
export function toggleSaved(item) {
  const list = getSaved();
  const k = keyOf(item);
  const idx = list.findIndex((i) => keyOf(i) === k);
  if (idx >= 0) list.splice(idx, 1);
  else list.unshift({ ...item, savedAt: new Date().toISOString().slice(0, 10) });
  setSaved(list);
  return idx < 0;
}

function paint(btn, on) {
  btn.setAttribute('aria-pressed', String(on));
  const label = btn.querySelector('[data-label]');
  if (label) label.textContent = on ? 'Saved to My stuff' : btn.dataset.offText || 'Save to My stuff';
}

// Buttons: <button data-save='{"type":"recall","path":"/recall/x/","title":"..."}'>
export function initSaved(root = document) {
  for (const btn of root.querySelectorAll('[data-save]')) {
    if (btn.dataset.bound) continue;
    btn.dataset.bound = '1';
    const item = JSON.parse(btn.dataset.save);
    paint(btn, isSaved(item));
    btn.addEventListener('click', () => paint(btn, toggleSaved(item)));
  }
}

export async function renderMyStuff() {
  const el = document.getElementById('mystuff');
  if (!el) return;
  const list = getSaved();
  if (!list.length) {
    document.getElementById('mystuff-empty').hidden = false;
    return;
  }
  el.innerHTML = list
    .map((i, n) => {
      if (i.type === 'car') {
        return `<li><div class="row" style="justify-content:space-between"><span class="row-t"><b>${esc(i.year)} ${esc(i.make)} ${esc(i.model)}</b><span data-car="${n}">Checking NHTSA…</span><small>Saved ${esc(fmtDate(i.savedAt))}</small></span><button class="btn btn-ghost" type="button" data-rm="${n}" aria-label="Remove ${esc(i.year)} ${esc(i.make)} ${esc(i.model)}">Remove</button></div></li>`;
      }
      return `<li><div class="row" style="justify-content:space-between"><a class="row-t" href="${esc(i.path)}" style="text-decoration:none;color:inherit"><b>${esc(i.title)}</b><span>${esc(i.sub || '')}</span><small>Saved ${esc(fmtDate(i.savedAt))}</small></a><button class="btn btn-ghost" type="button" data-rm="${n}" aria-label="Remove ${esc(i.title)}">Remove</button></div></li>`;
    })
    .join('');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    const l = getSaved();
    l.splice(+b.dataset.rm, 1);
    setSaved(l);
    location.reload();
  });
  // Re-check saved cars against NHTSA's live recall list.
  list.forEach(async (i, n) => {
    if (i.type !== 'car') return;
    const span = el.querySelector(`[data-car="${n}"]`);
    try {
      const r = await fetch(`https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(i.make)}&model=${encodeURIComponent(i.model)}&modelYear=${encodeURIComponent(i.year)}`).then((r) => r.json());
      const c = (r.results || []).length;
      span.innerHTML = c
        ? `<a href="/scan/?vin=&amp;make=${encodeURIComponent(i.make)}&amp;model=${encodeURIComponent(i.model)}&amp;year=${encodeURIComponent(i.year)}">NHTSA lists ${c} recall${c === 1 ? '' : 's'} for this model year</a>`
        : 'No NHTSA recalls listed for this model year right now';
    } catch {
      span.textContent = 'Could not reach NHTSA. Try again later.';
    }
  });
}
