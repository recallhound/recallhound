// Category icons and the shared recall-row markup, used by the build (Node) and the browser.

const svg = (inner, s = 22) =>
  `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

const PATHS = {
  cars: '<path d="M4 16v-4l2.2-5h11.6l2.2 5v4"/><path d="M4 12h16"/><path d="M4 16h16"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.5" cy="16.5" r="1.8"/>',
  baby: '<path d="M4 11a8 8 0 0 1 8-8v8z"/><path d="M4 11h13.5l-1.3 4.5H6.2z"/><path d="M17.5 11l1.7-5H21"/><circle cx="7.5" cy="19" r="1.6"/><circle cx="15" cy="19" r="1.6"/>',
  food: '<path d="M12 7.5c-1.8-1.6-7-1.9-7 3.8 0 5.4 3.6 9.2 7 9.2s7-3.8 7-9.2c0-5.7-5.2-5.4-7-3.8z"/><path d="M12 7.5c0-2.3 1-4 3.2-4.5"/>',
  medicine: '<rect x="3" y="8.5" width="18" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M9.5 9.5l5 5"/>',
  pet: '<ellipse cx="12" cy="16" rx="4" ry="3.3"/><circle cx="6.6" cy="10.6" r="1.7"/><circle cx="10" cy="6.8" r="1.7"/><circle cx="14" cy="6.8" r="1.7"/><circle cx="17.4" cy="10.6" r="1.7"/>',
  devices: '<path d="M6 3v6a4 4 0 0 0 8 0V3"/><path d="M10 13v2a5 5 0 0 0 10 0v-2.2"/><circle cx="20" cy="10.8" r="2"/>',
  products: '<path d="M3 11l9-7 9 7"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
  hound: '<path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/>',
};

export const catIcon = (cat, s = 22) => svg(PATHS[cat] || PATHS.hound, s);

// The category a recall is filed under for its icon and back link ("baby" only when it is the only one).
export const primaryCat = (cats = []) => (cats.includes('baby') && cats.length > 1 ? cats.find((c) => c !== 'baby') : cats[0]);

const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function levelClass(b) {
  if (/^CLASS I$|DO NOT DRIVE|PARK OUTSIDE|RECALLED/.test(b)) return 'b-1';
  if (/^CLASS II$/.test(b)) return 'b-2';
  return 'b-3';
}

// One recall row. Every row is a recall, so the plain "RECALLED" badge is left off; FDA classes and
// NHTSA "do not drive" / "park outside" warnings still show.
export function recallRow({ path, title, sub, badge, source, date, cat }) {
  const tag = badge && badge !== 'RECALLED' ? `<span class="badge sm ${levelClass(badge)}">${escH(badge)}</span>` : '';
  return `<li><a class="row" href="${escH(path)}"><span class="row-ic">${catIcon(cat)}</span><span class="row-t"><b>${escH(title)}</b><span>${escH(sub)}</span><small>${tag}${escH(source)} · ${escH(date)}</small></span></a></li>`;
}
