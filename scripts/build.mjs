// Builds the static site into dist/ from the normalized data in data/cache/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import sharp from 'sharp';
import cfg from './site.config.mjs';
import { ROOT, CACHE_DIR, DIST, readJsonGz, readJson, slugify, log } from './lib/util.mjs';
import { tokenize, CHUNK } from '../src/lib/search.js';
import { catIcon, primaryCat, recallRow } from '../src/lib/icons.js';

const t0 = Date.now();
const BUILD_DATE = new Date();
const TODAY = BUILD_DATE.toISOString().slice(0, 10);

// ---------------------------------------------------------------- data
const SOURCES = ['cpsc', 'fda-food', 'fda-drug', 'fda-device', 'nhtsa'];
let all = [];
for (const s of SOURCES) {
  const recs = readJsonGz(path.join(CACHE_DIR, `${s}.json.gz`), []);
  if (!recs.length) throw new Error(`No data for ${s}. Run npm run fetch first.`);
  all.push(...recs);
}
const status = readJson(path.join(CACHE_DIR, 'status.json'), { sources: {} });
// Newest first. Ties broken by id so ordering is stable between builds.
all.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id));
all.forEach((r, i) => {
  r.idx = i;
  r.path = `/recall/${r.id}/`;
});
log(`records: ${all.length}`);

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};
const clipText = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s\S*$/, '') + '…' : s);
const AGENCY = {
  CPSC: { short: 'CPSC', long: 'U.S. Consumer Product Safety Commission', home: 'https://www.cpsc.gov/Recalls' },
  FDA: { short: 'FDA', long: 'U.S. Food and Drug Administration', home: 'https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts' },
  NHTSA: { short: 'NHTSA', long: 'National Highway Traffic Safety Administration', home: 'https://www.nhtsa.gov/recalls' },
};
const CATS = {
  cars: { label: 'Cars', path: '/cars/', listPath: '/cars/recalls/', h1: 'Car recalls', intro: 'Vehicle, tire, equipment and car seat recalls filed with NHTSA since 2010, newest first.' },
  baby: { label: 'Baby gear', path: '/baby-gear/', h1: 'Baby gear recalls', intro: 'Recalls of cribs, strollers, car seats, infant formula and other products for babies and toddlers, from CPSC, FDA and NHTSA.' },
  food: { label: 'Food', path: '/food/', h1: 'Food recalls', intro: 'Food recalls from FDA enforcement reports, newest first.' },
  medicine: { label: 'Medicine', path: '/medicine/', h1: 'Medicine recalls', intro: 'Prescription and over-the-counter drug recalls from FDA enforcement reports, newest first.' },
  pet: { label: 'Pet food', path: '/pet-food/', h1: 'Pet food recalls', intro: 'Pet food and animal feed recalls from FDA enforcement reports, newest first.' },
  devices: { label: 'Medical devices', path: '/medical-devices/', h1: 'Medical device recalls', intro: 'Medical device recalls from FDA enforcement reports, newest first.' },
  products: { label: 'Home & products', path: '/products/', h1: 'Consumer product recalls', intro: 'Recalls of toys, furniture, appliances and other consumer products from the CPSC, newest first.' },
};
const HOME_CHIPS = ['cars', 'baby', 'food', 'medicine', 'pet'];

const ICONS = {
  hound: (c = '#FF8A2B', s = 22) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/><circle cx="14" cy="8" r="0.6" fill="${c}"/></svg>`,
  scan: (c = 'currentColor', s = 22) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M13 8v8M17 8v8"/></svg>`,
  home: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  heart: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.5-7-11a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 6.5-7 11-7 11z"/></svg>',
  search: (c = '#5A6B78') => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>`,
  back: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  share: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  close: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  torch: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2h10v5l-3 4v11h-4V11L7 7z"/><path d="M7 7h10"/></svg>',
};

// ---------------------------------------------------------------- output
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
const sitemapUrls = [];
let pageCount = 0;
function write(rel, content, { sitemap = false, lastmod = '' } = {}) {
  const file = path.join(DIST, rel.endsWith('/') ? rel + 'index.html' : rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (rel.endsWith('/') || rel.endsWith('.html')) pageCount++;
  if (sitemap) sitemapUrls.push([rel, lastmod]);
}

// ---------------------------------------------------------------- assets
const ASSETS = path.join(DIST, 'assets');
fs.mkdirSync(ASSETS, { recursive: true });
const built = await esbuild.build({
  entryPoints: { app: path.join(ROOT, 'src/app.js'), scan: path.join(ROOT, 'src/scan.js') },
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: ['safari15', 'chrome100'],
  outdir: ASSETS,
  entryNames: '[name]-[hash]',
  chunkNames: 'c-[hash]',
  metafile: true,
  logLevel: 'warning',
});
const outFor = (entry) => '/' + path.relative(DIST, Object.entries(built.metafile.outputs).find(([, o]) => o.entryPoint === `src/${entry}.js`)[0]).split(path.sep).join('/');
const css = fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
const cssHash = crypto.createHash('sha1').update(css).digest('hex').slice(0, 8);
const minCss = (await esbuild.transform(css, { loader: 'css', minify: true })).code;
fs.writeFileSync(path.join(ASSETS, `styles-${cssHash}.css`), minCss);
const A = { css: `/assets/styles-${cssHash}.css`, app: outFor('app'), scan: outFor('scan') };
fs.copyFileSync(path.join(ROOT, 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'), path.join(ASSETS, 'zxing_reader.wasm'));

// Icons
const logoSvg = (bg = '#0F2436', pad = 0) => {
  const s = 512, inner = s - pad * 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}"><rect width="${s}" height="${s}" rx="${pad ? 0 : 112}" fill="${bg}"/><g transform="translate(${pad + inner * 0.16} ${pad + inner * 0.16}) scale(${(inner * 0.68) / 24})" fill="none" stroke="#FF8A2B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/><circle cx="14" cy="8" r="0.6" fill="#FF8A2B"/></g></svg>`);
};
const ICON_DIR = path.join(DIST, 'icons');
fs.mkdirSync(ICON_DIR, { recursive: true });
await sharp(logoSvg()).resize(192, 192).png().toFile(path.join(ICON_DIR, 'icon-192.png'));
await sharp(logoSvg()).resize(512, 512).png().toFile(path.join(ICON_DIR, 'icon-512.png'));
await sharp(logoSvg('#0F2436', 80)).resize(512, 512).png().toFile(path.join(ICON_DIR, 'maskable-512.png'));
await sharp(logoSvg('#0F2436', 40)).resize(180, 180).png().toFile(path.join(DIST, 'apple-touch-icon.png'));
await sharp(logoSvg()).resize(32, 32).png().toFile(path.join(DIST, 'favicon-32.png'));
fs.writeFileSync(path.join(DIST, 'favicon.svg'), logoSvg());
// Social share image
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#0F2436"/><g transform="translate(90 170) scale(12)" fill="none" stroke="#FF8A2B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/></g><text x="430" y="300" font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="92" fill="#fff">RecallBeagle</text><text x="434" y="380" font-family="Helvetica, Arial, sans-serif" font-size="40" fill="#EAF0F3">Is it recalled? Let the beagle sniff.</text></svg>`)).png().toFile(path.join(DIST, 'og.png'));

fs.writeFileSync(
  path.join(DIST, 'manifest.webmanifest'),
  JSON.stringify({
    name: 'RecallBeagle',
    short_name: 'RecallBeagle',
    description: 'Check if a car, product, food or medicine has been recalled. Scan a barcode or VIN.',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    background_color: '#EAF0F3',
    theme_color: '#0F2436',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Scan a barcode', url: '/scan/', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }],
  }),
);

// ---------------------------------------------------------------- layout
const adsHead = cfg.adsenseClient
  ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(cfg.adsenseClient)}" crossorigin="anonymous"></script>`
  : '';
function adSlot(slot) {
  if (!cfg.adsenseClient || !slot) return '';
  return `<div class="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(cfg.adsenseClient)}" data-ad-slot="${esc(slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins><script>(adsbygoogle=window.adsbygoogle||[]).push({});</script></div>`;
}

function page({ title, desc, canonical, body, nav = '', bodyClass = '', script = A.app, noindex = false, extraHead = '' }) {
  const fullTitle = title.includes('RecallBeagle') ? title : `${title} · RecallBeagle`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(clipText(desc, 158))}">
${canonical ? `<link rel="canonical" href="${cfg.origin}${esc(canonical)}">` : ''}
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="#0F2436">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="RecallBeagle">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(clipText(desc, 200))}">
<meta property="og:type" content="website">
${canonical ? `<meta property="og:url" content="${cfg.origin}${esc(canonical)}">` : ''}
<meta property="og:image" content="${cfg.origin}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&amp;family=Inter:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="${A.css}">
${extraHead}${adsHead}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#main">Skip to content</a>
${body}
${bodyClass === 'scan-page' ? '' : bottomNav(nav)}
<script type="module" src="${script}"></script>
${cfg.cfAnalyticsToken ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${esc(cfg.cfAnalyticsToken)}"}'></script>` : ''}
</body>
</html>`;
}

function topBar(active = '', dark = false) {
  const l = (href, label, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="top${dark ? ' on-dark' : ''}"><a class="brand" href="/" aria-label="RecallBeagle home"><span class="brand-mark">${ICONS.hound()}</span><span class="brand-name">RecallBeagle</span></a>
<nav class="top-links" aria-label="Main">${l('/scan/', 'Scan', 'scan')}${l('/cars/', 'Cars', 'cars')}${l('/food/', 'Food', 'food')}${l('/medicine/', 'Medicine', 'medicine')}${l('/products/', 'Products', 'products')}${l('/my-stuff/', 'My stuff', 'mine')}</nav></header>`;
}

function bottomNav(active) {
  const a = (href, label, icon, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${icon}${label}</a>`;
  return `<nav class="nav" aria-label="App">${a('/', 'Home', ICONS.home, 'home')}${a('/scan/', 'Scan', ICONS.scan(), 'scan')}${a('/my-stuff/', 'My stuff', ICONS.heart, 'mine')}</nav>`;
}

function footer() {
  return `<footer class="foot"><a href="/about/">About</a><a href="/contact/">Contact</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a><a href="/cars/">Cars</a><a href="/baby-gear/">Baby gear</a><a href="/food/">Food</a><a href="/medicine/">Medicine</a><a href="/pet-food/">Pet food</a><a href="/medical-devices/">Medical devices</a><a href="/products/">Products</a><a href="/app/">Get the app</a>
<p>RecallBeagle republishes public recall information from the CPSC, FDA and NHTSA. It is not affiliated with any government agency. Always check the official notice.</p>
<a class="pmi-badge" href="https://protectmyinterests.org/" title="Protect My Interests: a network of public-records sites">
  <span class="pmi-badge__stamp" aria-hidden="true">P</span>
  <span class="pmi-badge__text">Part of the <b>PROTECT MY INTERESTS</b> network</span>
</a></footer>`;
}

const shell = (inner, active = '') => `<div class="wrap wide">${topBar(active)}<main id="main">${inner}${footer()}</main></div>`;

function rowHtml(r) {
  return recallRow({ path: r.path, title: r.title, sub: r.reasonShort, badge: r.level, source: r.source, date: fmtDate(r.date), cat: primaryCat(r.cats) });
}

const searchForm = (value = '', autofocus = false) => `<form class="searchbox" action="/search/" method="get" role="search"><label class="sr" for="q">Search recalls</label>${ICONS.search()}<input id="q" name="q" type="search" value="${esc(value)}" placeholder="Type a product, brand or car" autocomplete="off" enterkeyhint="search"${autofocus ? ' autofocus' : ''}><button type="submit">Search</button></form>`;

// ---------------------------------------------------------------- recall detail pages
const CLASS_NOTE = {
  'Class I': "Class I is the FDA's most serious recall level: use of the product could cause serious health problems or death.",
  'Class II': 'Class II means use of the product may cause temporary or medically reversible health problems, or a remote chance of serious problems.',
  'Class III': 'Class III means use of the product is not likely to cause health problems, but it violates FDA rules.',
};
const FDA_KIND = { food: 'Food', drug: 'Drug', device: 'Medical device' };

function factRows(rows) {
  return `<div class="facts">${rows.filter(([, v]) => v).map(([k, v]) => `<div class="fact"><span>${esc(k)}</span><span>${v}</span></div>`).join('')}</div>`;
}

const makeSlugs = new Map(); // make -> slug
const modelSlugs = new Map(); // make|model -> slug
function makeSlug(make) {
  if (!makeSlugs.has(make)) makeSlugs.set(make, slugify(make));
  return makeSlugs.get(make);
}
function modelSlug(make, model) {
  const k = `${make}|${model}`;
  if (!modelSlugs.has(k)) {
    const base = slugify(model) || 'model';
    let s = base, n = 2;
    const used = new Set([...modelSlugs.entries()].filter(([kk]) => kk.startsWith(make + '|')).map(([, v]) => v));
    while (used.has(s)) s = `${base}-${n++}`;
    modelSlugs.set(k, s);
  }
  return modelSlugs.get(k);
}

function detailPage(r) {
  const ag = AGENCY[r.source];
  const pCat = primaryCat(r.cats);
  const back = CATS[pCat]?.path || '/';
  const done = /Terminated|Completed/.test(r.status);
  const headCls = done ? 'done' : r.cls === 'Class II' ? 'cls-2' : r.cls === 'Class III' ? 'cls-3' : '';
  const tagO = [r.cls, r.status].filter(Boolean).join(' · ') || (r.source === 'NHTSA' ? r.nhtsaType : '');
  let sub = '';
  if (r.source === 'FDA') sub = [FDA_KIND[r.fdaKind], r.firm].filter(Boolean).join(' · ');
  else if (r.source === 'NHTSA') sub = [r.component, r.firm].filter(Boolean).join(' · ');
  else sub = [r.firm, r.units ? `${r.units} units` : ''].filter(Boolean).join(' · ');

  const why = [];
  if (r.source === 'FDA') {
    why.push(`<span class="big">${esc(r.reasonShort || 'Reason not listed')}</span>`);
    if (r.reason && r.reason.length > r.reasonShort.length + 5) why.push(`<p>${esc(r.reason)}</p>`);
    if (CLASS_NOTE[r.cls]) why.push(`<span class="muted">${esc(CLASS_NOTE[r.cls])}</span>`);
  } else if (r.source === 'NHTSA') {
    why.push(`<span class="big">${esc(r.component)}</span>`);
    if (r.reason) why.push(`<p>${esc(r.reason)}</p>`);
    if (r.consequence) why.push(`<span class="muted"><b>Consequence:</b> ${esc(r.consequence)}</span>`);
  } else {
    why.push(`<span class="big">${esc(r.reasonShort || 'Hazard')}</span>`);
    if (r.reason && r.reason.trim() !== (r.reasonShort || '').trim()) why.push(`<p>${esc(r.reason)}</p>`);
    if (r.injuries) why.push(`<span class="muted"><b>Incidents/injuries:</b> ${esc(r.injuries)}</span>`);
  }

  let todo;
  if (r.whatToDo) {
    todo = `<p>${esc(r.whatToDo)}</p>${r.contact ? `<span class="muted" style="color:#C9D5DD"><b>Contact:</b> ${esc(r.contact)}</span>` : ''}`;
  } else {
    todo = `<p>The ${ag.short} record does not include instructions for consumers. Check the recall notice from ${esc(r.firm || 'the recalling firm')}, or contact the firm or the store where you bought it.</p>`;
  }

  const facts = [
    ['Recall started', fmtDate(r.date)],
    r.source === 'FDA' && r.reportDate && r.reportDate !== r.date ? ['FDA report', fmtDate(r.reportDate)] : null,
    r.ownerNotified ? ['Owners notified', fmtDate(r.ownerNotified)] : null,
    r.status ? ['Status', esc(r.status) + (r.terminated && done ? ` (${fmtDate(r.terminated)})` : '')] : null,
    [r.source === 'NHTSA' ? 'Manufacturer' : 'Recalling firm', esc(r.firm) + (r.firmPlace ? `<br><span style="font-weight:400;color:#3B4D5C">${esc(r.firmPlace)}</span>` : '')],
    r.units ? ['Units', esc(r.units)] : null,
    r.distribution ? ['Where it went', esc(clipText(r.distribution, 400))] : null,
    r.soldAt ? ['Where it was sold', esc(clipText(r.soldAt.replace(/^Sold (Online )?At:?\s*/i, ''), 400))] : null,
    r.countries?.length ? ['Made in', esc(r.countries.join(', '))] : null,
    r.campaign ? ['NHTSA campaign', esc(r.campaign)] : null,
    r.mfrCampaign ? ['Manufacturer campaign', esc(r.mfrCampaign)] : null,
    r.recallNumber ? ['CPSC recall number', esc(r.recallNumber)] : null,
    r.upcs?.length ? ['UPC', esc(r.upcs.slice(0, 12).join(', ') + (r.upcs.length > 12 ? ` and ${r.upcs.length - 12} more` : ''))] : null,
    ['Source', `<a href="${esc(r.sourceUrl)}" rel="noopener">${ag.short}${r.source === 'FDA' ? ' Enforcement Report' : ''}</a>`],
  ].filter(Boolean);

  let productsCard = '';
  if (r.source === 'FDA') {
    const items = r.products.map((p) => `<li><b>${esc(p.name)}</b>${p.detail && p.detail !== p.name ? `<span>${esc(p.detail)}</span>` : ''}${p.codes ? `<div class="codes"><b style="display:inline">Codes:</b> ${esc(p.codes)}</div>` : ''}${p.qty ? `<div class="codes">Quantity: ${esc(p.qty)}</div>` : ''}${r.products.length > 1 && p.cls ? `<div class="codes">${esc(p.cls)} · ${esc(p.number)}</div>` : ''}</li>`);
    const head = items.slice(0, 25).join('');
    const rest = items.slice(25);
    productsCard = `<section class="card" aria-labelledby="ph"><h2 class="lbl" id="ph">${r.products.length === 1 ? 'The product' : `${r.products.length} products`}</h2><ul class="prods">${head}</ul>${rest.length ? `<details><summary>Show ${rest.length} more</summary><ul class="prods">${rest.join('')}</ul></details>` : ''}</section>`;
  } else if (r.source === 'CPSC') {
    const imgs = r.images?.length ? `<div class="imgs">${r.images.map((i) => `<img src="${esc(i.url)}" alt="${esc(i.caption || r.title)}" loading="lazy" width="140" height="140" referrerpolicy="no-referrer">`).join('')}</div>` : '';
    const prods = r.products.filter((p) => p.name || p.detail).map((p) => `<li><b>${esc(p.name)}</b>${p.detail ? `<span>${esc(p.detail)}</span>` : ''}${p.qty ? `<div class="codes">Units: ${esc(p.qty)}</div>` : ''}</li>`).join('');
    productsCard = `<section class="card" aria-labelledby="ph"><h2 class="lbl" id="ph">The product</h2>${imgs}${r.description ? `<p>${esc(r.description)}</p>` : ''}${prods ? `<ul class="prods">${prods}</ul>` : ''}</section>`;
  } else {
    const vs = r.vehicles
      .slice()
      .sort((a, b) => a.make.localeCompare(b.make) || a.model.localeCompare(b.model))
      .map((v) => {
        const years = v.years.length ? (v.years.length > 6 ? `${v.years[0]}–${v.years[v.years.length - 1]}` : v.years.join(', ')) : '';
        const label = `${esc(prettyName(v.make))} ${esc(prettyName(v.model))}${years ? ` <span class="codes">(${years})</span>` : ''}`;
        return r.nhtsaType === 'Vehicle' ? `<li><a href="/cars/${makeSlug(v.make)}/${modelSlug(v.make, v.model)}/">${label}</a></li>` : `<li>${label}</li>`;
      });
    productsCard = `<section class="card" aria-labelledby="ph"><h2 class="lbl" id="ph">${r.nhtsaType === 'Vehicle' ? 'Vehicles covered' : 'Products covered'}</h2><ul class="prods">${vs.slice(0, 60).join('')}</ul>${vs.length > 60 ? `<details><summary>Show ${vs.length - 60} more</summary><ul class="prods">${vs.slice(60).join('')}</ul></details>` : ''}${r.nhtsaType === 'Vehicle' ? '<p class="muted">Not every vehicle of these models and years is included. Check your VIN at NHTSA or with a dealer.</p>' : ''}</section>`;
  }

  const save = esc(JSON.stringify({ type: 'recall', path: r.path, title: r.title, sub: r.reasonShort }));
  const notes = r.notes ? `<section class="card"><h2 class="lbl">Notes</h2><p>${esc(r.notes)}</p></section>` : '';
  const body = `<div class="rhead ${headCls}"><div class="wrap">
<div class="rbar"><a class="circ" href="${back}" aria-label="Back to ${esc(CATS[pCat]?.label || 'home')}">${ICONS.back}</a><button class="circ" type="button" data-share aria-label="Share">${ICONS.share}</button></div>
<div class="tags"><span class="tag-w">${r.level === 'RECALLED' || /^CLASS/.test(r.level) ? 'RECALLED' : esc(r.level)}</span>${tagO ? `<span class="tag-o">${esc(tagO)}</span>` : ''}</div>
<h1>${esc(r.title)}</h1>
<p>${esc(sub)}</p>
</div></div>
<div class="wrap"><main id="main">
<div class="cards">
${r.flags?.length ? `<div class="flag" role="note">${esc(r.flags.join(' '))}</div>` : ''}
<section class="card" aria-labelledby="why"><h2 class="lbl" id="why">Why it was pulled</h2>${why.join('')}</section>
<section class="card card-dark" aria-labelledby="todo"><h2 class="lbl" id="todo">What to do</h2>${todo}</section>
${adSlot(cfg.adSlotDetail)}
${factRows(facts)}
${productsCard}
${notes}
<button class="btn btn-orange btn-block" type="button" data-save="${save}"><span data-label>Save to My stuff</span></button>
<a class="btn btn-ghost btn-block" href="${esc(r.sourceUrl)}" rel="noopener">Read the official ${ag.short} record</a>
</div>
<p class="disclaimer">Source: ${ag.long}. RecallBeagle shows what the agency published and does not add to it. Details can change; the official record is the final word. Page updated ${fmtDate(TODAY)}.</p>
${footer()}
</main></div>`;
  const descText = `${r.title}: ${r.reasonShort}. ${r.source} recall${r.date ? ` from ${fmtDate(r.date)}` : ''}${r.firm ? `, ${r.firm}` : ''}. What happened, what to do and the official source.`;
  // Structured data for search engines and AI tools. Facts only, straight from the agency record.
  const ld = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: `${r.title} recall`,
      description: clipText(descText, 300),
      url: cfg.origin + r.path,
      ...(r.date ? { datePublished: r.date } : {}),
      dateModified: TODAY,
      isBasedOn: r.sourceUrl,
      sourceOrganization: { '@type': 'GovernmentOrganization', name: ag.long, url: ag.home },
      // 'Thing', not 'Product': Google treats Product as a shopping listing and flags it
      // unless it has offers, reviews or ratings, which a recall page must never carry.
      about: { '@type': 'Thing', name: r.title },
      ...(r.firm ? { mentions: { '@type': 'Organization', name: r.firm } } : {}),
      publisher: { '@type': 'Organization', name: 'RecallBeagle', url: cfg.origin + '/' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'RecallBeagle', item: cfg.origin + '/' },
        ...(CATS[pCat] ? [{ '@type': 'ListItem', position: 2, name: CATS[pCat].label, item: cfg.origin + CATS[pCat].path }] : []),
        { '@type': 'ListItem', position: CATS[pCat] ? 3 : 2, name: clipText(r.title, 80), item: cfg.origin + r.path },
      ],
    },
  ];
  const extraHead = ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('');
  return page({ title: `${clipText(r.title, 70)} recall`, desc: descText, canonical: r.path, body, nav: '', extraHead });
}

// Same casing logic as the NHTSA source, for make/model labels.
const KEEP_CASE = new Set(['Kia', 'Ram', 'Fiat', 'Ford', 'Audi', 'Mini', 'Jeep', 'Ion', 'Ace']);
function prettyName(m) {
  return String(m || '')
    .trim()
    .split(/\s+/)
    .map((w) => {
      if (/[a-z]/.test(w) || /\d/.test(w)) return w;
      const t = w.charAt(0) + w.slice(1).toLowerCase();
      if (KEEP_CASE.has(t)) return t;
      if (w.replace(/[^A-Z]/g, '').length <= 3) return w;
      return t.replace(/([-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase());
    })
    .join(' ');
}

// Pre-assign vehicle slugs in a stable order so links match pages.
const vehicleIndex = new Map(); // make -> Map(model -> Set(record))
for (const r of all) {
  if (r.source !== 'NHTSA' || r.nhtsaType !== 'Vehicle') continue;
  for (const v of r.vehicles) {
    if (!vehicleIndex.has(v.make)) vehicleIndex.set(v.make, new Map());
    const mm = vehicleIndex.get(v.make);
    if (!mm.has(v.model)) mm.set(v.model, new Map());
    mm.get(v.model).set(r.id, { r, years: v.years });
  }
}
for (const make of [...vehicleIndex.keys()].sort()) {
  makeSlug(make);
  for (const model of [...vehicleIndex.get(make).keys()].sort()) modelSlug(make, model);
}

for (const r of all) write(r.path, detailPage(r), { sitemap: true, lastmod: r.updated || r.date });
log(`detail pages: ${all.length}`);

// ---------------------------------------------------------------- list pages
function listPages({ base, records, h1, intro, crumbs = '', canonicalFirst = base, nav = '', active = '', head = '' }) {
  const per = cfg.pageSize;
  const pages = Math.max(1, Math.ceil(records.length / per));
  for (let p = 1; p <= pages; p++) {
    const slice = records.slice((p - 1) * per, p * per);
    const url = p === 1 ? canonicalFirst : `${base}page/${p}/`;
    const prev = p > 1 ? (p === 2 ? canonicalFirst : `${base}page/${p - 1}/`) : '';
    const next = p < pages ? `${base}page/${p + 1}/` : '';
    const rows = slice.map(rowHtml);
    if (rows.length > 20 && cfg.adsenseClient && cfg.adSlotList) rows.splice(20, 0, `<li>${adSlot(cfg.adSlotList)}</li>`);
    const inner = `${crumbs}<div class="ph"><h1>${esc(h1)}${p > 1 ? ` <span style="font-size:.6em;color:#3B4D5C">page ${p}</span>` : ''}</h1>${p === 1 ? `<p>${esc(intro)}</p>` : ''}</div>
${p === 1 ? head : ''}
<p class="status">${records.length.toLocaleString('en-US')} recalls · page ${p} of ${pages}</p>
<ul class="list">${rows.join('')}</ul>
<nav class="pager" aria-label="Pages">${prev ? `<a class="btn btn-ghost" href="${prev}" rel="prev">Newer</a>` : '<span></span>'}${next ? `<a class="btn btn-ghost" href="${next}" rel="next">Older</a>` : ''}</nav>`;
    write(url, page({ title: p === 1 ? h1 : `${h1}, page ${p}`, desc: intro, canonical: url, body: shell(inner, active), nav }), { sitemap: true, lastmod: slice[0]?.updated || TODAY });
  }
}

for (const [key, c] of Object.entries(CATS)) {
  const recs = all.filter((r) => r.cats.includes(key));
  if (key === 'cars') {
    listPages({ base: c.listPath, records: recs, h1: 'All car recalls', intro: c.intro, crumbs: `<p class="crumbs"><a href="/cars/">Cars</a></p>`, active: 'cars' });
  } else {
    const chips = `<div class="chips" style="margin-bottom:10px">${Object.entries(CATS).filter(([k]) => k !== key).map(([, cc]) => `<a class="chip" href="${cc.path}">${esc(cc.label)}</a>`).join('')}</div>`;
    listPages({ base: c.path, records: recs, h1: c.h1, intro: c.intro, active: key, head: chips });
  }
  c.count = recs.length;
}

// Cars hub, make pages, model pages
{
  const makes = [...vehicleIndex.entries()].map(([make, models]) => {
    const ids = new Set();
    for (const m of models.values()) for (const id of m.keys()) ids.add(id);
    return { make, models, count: ids.size };
  });
  makes.sort((a, b) => b.count - a.count || a.make.localeCompare(b.make));
  const top = makes.slice(0, 40);
  const carRecs = all.filter((r) => r.cats.includes('cars'));
  const hub = `<div class="ph"><h1>Car recalls</h1><p>${esc(CATS.cars.intro)} Scan your VIN for the newest list straight from NHTSA.</p></div>
<a class="sniff" href="/scan/?mode=vin"><span class="sniff-ic">${ICONS.scan('#FF8A2B', 30)}</span><span class="sniff-t"><b>Scan your VIN</b><span>Door jamb or windshield barcode</span></span></a>
<section class="sec"><div class="sec-h"><h2>Pick a make</h2><a href="/cars/makes/">All ${makes.length} makes</a></div><ul class="grid-links">${top.map((m) => `<li><a href="/cars/${makeSlug(m.make)}/">${esc(prettyName(m.make))}<small>${m.count}</small></a></li>`).join('')}</ul></section>
<section class="sec"><div class="sec-h"><h2>Fresh scent</h2><a href="/cars/recalls/">All car recalls</a></div><ul class="list">${carRecs.slice(0, 15).map(rowHtml).join('')}</ul></section>`;
  write('/cars/', page({ title: 'Car recalls by make and model', desc: 'Look up vehicle recalls by make, model and year, or scan your VIN. Data from NHTSA, updated daily.', canonical: '/cars/', body: shell(hub, 'cars') }), { sitemap: true, lastmod: TODAY });

  const alpha = [...makes].sort((a, b) => a.make.localeCompare(b.make));
  write('/cars/makes/', page({ title: 'All vehicle makes with recalls', desc: 'Every vehicle make with NHTSA recalls since 2010.', canonical: '/cars/makes/', body: shell(`<p class="crumbs"><a href="/cars/">Cars</a></p><div class="ph"><h1>All makes</h1><p>Vehicle makes with NHTSA recalls since 2010. The number is how many recalls name that make.</p></div><ul class="grid-links">${alpha.map((m) => `<li><a href="/cars/${makeSlug(m.make)}/">${esc(prettyName(m.make))}<small>${m.count}</small></a></li>`).join('')}</ul>`, 'cars') }), { sitemap: true, lastmod: TODAY });

  let modelPages = 0;
  for (const m of makes) {
    const mk = prettyName(m.make);
    const ms = makeSlug(m.make);
    const models = [...m.models.entries()].map(([model, recs]) => ({ model, recs, count: recs.size })).sort((a, b) => a.model.localeCompare(b.model));
    const makeRecs = [...new Map(models.flatMap((x) => [...x.recs.values()].map((v) => [v.r.id, v.r]))).values()].sort((a, b) => a.idx - b.idx);
    const inner = `<p class="crumbs"><a href="/cars/">Cars</a> › <a href="/cars/makes/">Makes</a></p><div class="ph"><h1>${esc(mk)} recalls</h1><p>${makeRecs.length} NHTSA recall${makeRecs.length === 1 ? '' : 's'} since 2010 name ${esc(mk)} vehicles. Pick a model to see recalls by year.</p></div>
<ul class="grid-links">${models.map((x) => `<li><a href="/cars/${ms}/${modelSlug(m.make, x.model)}/">${esc(prettyName(x.model))}<small>${x.count}</small></a></li>`).join('')}</ul>
<section class="sec"><div class="sec-h"><h2>Newest ${esc(mk)} recalls</h2></div><ul class="list">${makeRecs.slice(0, 30).map(rowHtml).join('')}</ul></section>`;
    write(`/cars/${ms}/`, page({ title: `${mk} recalls`, desc: `${mk} vehicle recalls from NHTSA, by model and year. ${makeRecs.length} recalls since 2010.`, canonical: `/cars/${ms}/`, body: shell(inner, 'cars') }), { sitemap: true, lastmod: makeRecs[0]?.date || TODAY });

    for (const x of models) {
      const md = prettyName(x.model);
      const url = `/cars/${ms}/${modelSlug(m.make, x.model)}/`;
      const byYear = new Map();
      const noYear = [];
      for (const { r, years } of x.recs.values()) {
        if (!years.length) noYear.push(r);
        for (const y of years) {
          if (!byYear.has(y)) byYear.set(y, []);
          byYear.get(y).push(r);
        }
      }
      const years = [...byYear.keys()].sort((a, b) => b - a);
      const sections = years
        .map((y) => `<section class="sec" id="y${y}"><div class="sec-h"><h2>${y} ${esc(mk)} ${esc(md)}</h2><span>${byYear.get(y).length} recall${byYear.get(y).length === 1 ? '' : 's'}</span></div><ul class="list">${byYear.get(y).sort((a, b) => a.idx - b.idx).map(rowHtml).join('')}</ul></section>`)
        .join('');
      const span = years.length ? (years.length > 1 ? `${years[years.length - 1]}–${years[0]}` : `${years[0]}`) : '';
      const inner = `<p class="crumbs"><a href="/cars/">Cars</a> › <a href="/cars/${ms}/">${esc(mk)}</a></p><div class="ph"><h1>${esc(mk)} ${esc(md)} recalls</h1><p>${x.count} NHTSA recall${x.count === 1 ? '' : 's'} since 2010${span ? ` covering model years ${span}` : ''}. A recall may cover only some vehicles of a model year; check your VIN to be sure.</p></div>
<a class="btn btn-navy btn-block" href="/scan/?mode=vin">Check my VIN</a>
${years.length > 1 ? `<nav class="yearnav" aria-label="Model years">${years.map((y) => `<a href="#y${y}">${y}</a>`).join('')}</nav>` : ''}
${sections}${noYear.length ? `<section class="sec"><div class="sec-h"><h2>Model year not listed</h2></div><ul class="list">${noYear.map(rowHtml).join('')}</ul></section>` : ''}`;
      write(url, page({ title: `${mk} ${md} recalls${span ? ` (${span})` : ''}`, desc: `${x.count} ${mk} ${md} recalls from NHTSA${span ? `, model years ${span}` : ''}. See each recall by year, what's wrong and what to do.`, canonical: url, body: shell(inner, 'cars') }), { sitemap: true, lastmod: [...x.recs.values()].map((v) => v.r.date).sort().pop() || TODAY });
      modelPages++;
    }
  }
  log(`makes: ${makes.length}, model pages: ${modelPages}`);
}

// ---------------------------------------------------------------- home
{
  const fresh = all.filter((r) => r.date <= TODAY).slice(0, 10);
  const lastData = Object.values(status.sources).map((s) => s.lastSuccess).filter(Boolean).sort().pop();
  const total = all.length.toLocaleString('en-US');
  const updated = fmtDate((lastData || TODAY).slice(0, 10));
  const top = `<div class="navy"><div class="wrap wide">${topBar('home', true)}</div></div>`;
  const hero = `<section class="navy hero-a"><div class="wrap wide"><div class="hero-l"><h1>Is it recalled?<br><span>Let the beagle sniff.</span></h1><p>Cars, car seats, food and medicine, checked against federal recall lists every day.</p></div>
<div class="hero-r"><a class="sniff" href="/scan/"><span class="sniff-ic">${ICONS.scan('#FF8A2B', 30)}</span><span class="sniff-t"><b>Sniff it out</b><span>Scan a barcode or a car's VIN</span></span></a>
${searchForm()}
<dl class="stats"><div><dt>Recalls tracked</dt><dd>${total}</dd></div><div><dt>Checked</dt><dd>Daily</dd></div><div><dt>Updated</dt><dd>${updated.replace(/, \d{4}$/, '')}</dd></div></dl>
<p class="stats-src">From the CPSC, FDA and NHTSA</p></div></div></section>`;
  const chips = `<div class="chips icons">${HOME_CHIPS.map((k) => `<a class="chip" href="${CATS[k].path}">${catIcon(k, 18)}${esc(CATS[k].label)}</a>`).join('')}</div>`;
  const feed = `<section class="sec"><div class="sec-h"><h2>Fresh scent</h2><span>Updated ${updated}</span></div><ul class="list one">${fresh.map(rowHtml).join('')}</ul></section>`;
  const browse = `<section class="sec"><div class="sec-h"><h2>Browse by kind</h2></div><ul class="tiles">${Object.entries(CATS).map(([k, c]) => `<li><a href="${c.path}"><span class="row-ic">${catIcon(k)}</span><span>${esc(c.label)}<small>${c.count.toLocaleString('en-US')} recalls</small></span></a></li>`).join('')}</ul>
<a class="vin-card" href="/scan/?mode=vin"><b>Check your car by VIN</b><span>Scan the barcode in the driver's door jamb. The beagle reads the make, model and year and lists NHTSA recalls for them.</span></a></section>`;
  const body = `${top}<main id="main">${hero}<div class="wrap wide">${chips}<div class="home-cols">${feed}<div>${browse}</div></div>${footer()}</div></main>`;
  write('/', page({ title: 'RecallBeagle: Is it recalled? Scan a barcode or VIN', desc: 'Check if a car, car seat, food, medicine or product has been recalled. Scan a barcode or VIN, or search federal recall lists from the CPSC, FDA and NHTSA, updated daily.', canonical: '/', body, nav: 'home', extraHead: `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: 'RecallBeagle', url: cfg.origin + '/', potentialAction: { '@type': 'SearchAction', target: `${cfg.origin}/search/?q={query}`, 'query-input': 'required name=query' } })}</script>` }), { sitemap: true, lastmod: TODAY });
}

// ---------------------------------------------------------------- search, scan, my stuff, static pages
write('/search/', page({
  title: 'Search recalls',
  desc: 'Search CPSC, FDA and NHTSA recalls by product, brand, car, model or barcode.',
  canonical: '/search/',
  noindex: true,
  body: shell(`<div class="ph"><h1>Search recalls</h1></div>${searchForm('', false)}
<p class="status" id="search-status" role="status"></p>
<ul class="list" id="results"></ul>
<div class="empty" id="noresults" hidden><h2>No recalls found for this search</h2><p>RecallBeagle found no recalls matching “<span id="noresults-q"></span>”. That does not mean no recall exists.</p><ul><li>Try the product name, brand, model number or lot number.</li><li>Try fewer words, or a different spelling.</li><li>For a car, scan or type the VIN on the <a href="/scan/?mode=vin">scanner</a>.</li></ul><p>Official lists: <a href="https://www.cpsc.gov/Recalls">CPSC</a> · <a href="https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts">FDA</a> · <a href="https://www.fsis.usda.gov/recalls">USDA (meat, poultry, eggs)</a> · <a href="https://www.nhtsa.gov/recalls">NHTSA</a></p></div>`),
}));

write('/scan/', page({
  title: 'Scan a barcode or VIN',
  desc: 'Scan a product barcode or a car VIN with your phone camera to check for recalls.',
  canonical: '/scan/',
  bodyClass: 'scan-page',
  script: A.scan,
  body: `<div class="scanner"><header class="scan-top"><a class="circ" id="close" href="/" aria-label="Close scanner">${ICONS.close}</a><h1>Sniffing…</h1><span style="width:44px;display:flex"><button class="circ" id="torch" type="button" aria-label="Flashlight" aria-pressed="false" hidden>${ICONS.torch}</button></span></header>
<div class="seg"><div role="group" aria-label="What are you scanning"><button type="button" data-mode="upc" aria-pressed="true">Product barcode</button><button type="button" data-mode="vin" aria-pressed="false">Car VIN</button></div></div>
<main id="main" class="view"><video id="cam" playsinline muted autoplay aria-label="Camera view"></video>
<div class="frame" id="frame" aria-hidden="true"><i></i><i></i><i></i><i></i><div class="sweep"></div></div>
<div class="camoff" id="camoff" hidden><p>Starting the camera…</p><button class="btn btn-orange" id="camstart" type="button">Turn on camera</button></div>
<p class="hint" id="hint">Hold the barcode inside the frame</p></main>
<section class="sheet" id="sheet" aria-live="polite"></section>
<input type="file" id="photo" accept="image/*" capture="environment" hidden>
</div>`,
}), { sitemap: true, lastmod: TODAY });

write('/my-stuff/', page({
  title: 'My stuff',
  desc: 'Recalls and cars you saved on this device.',
  canonical: '/my-stuff/',
  noindex: true,
  nav: 'mine',
  body: shell(`<div class="ph"><h1>My stuff</h1><p>Recalls and cars you saved. They stay on this device only.</p></div><ul class="list" id="mystuff"></ul><div class="empty" id="mystuff-empty" hidden><h2>Nothing saved yet</h2><p>Tap “Save to My stuff” on a recall, or save your car after a VIN scan. Saved cars are checked against NHTSA each time you open this page.</p><p><a class="btn btn-orange" href="/scan/?mode=vin">Scan my VIN</a></p></div>`, 'mine'),
}));

// "Get the app": steps to add RecallBeagle to a home screen. Linked from the footer; not in the sitemap.
{
  const K = (t) => `<b class="ga-key">${t}</b>`;
  const SHARE = `<svg class="ga-icon" viewBox="0 0 20 24" width="16" height="19" role="img" aria-label="Share button"><path d="M10 2v13M5.5 6.5 10 2l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.5 10H3.5v12h13V10h-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  const inner = `<div class="ga-hero"><img src="/icons/icon-192.png" alt="" width="84" height="84"><div class="ph"><h1>Get the app</h1><p>Keep the beagle in your pocket. Put RecallBeagle on your home screen and one tap opens the barcode and VIN scanner. No app store, nothing to pay.</p></div></div>
<div class="ga" id="ga" data-url="${cfg.origin}/app/">
<section class="ga-box ga-only ga-done" aria-live="polite"><h2>You're all set</h2>
<p>RecallBeagle is on your home screen. Tap its icon any time to sniff out a recall.</p><p><a class="btn btn-orange" href="/scan/">Sniff it out</a></p></section>
<section class="ga-box ga-only ga-inapp"><h2>Open this page in your browser first</h2>
<p>You're reading this inside <span id="gaInApp">another app</span>, which can't add icons to your home screen. Tap the menu (${K('⋯')} or ${K('⋮')}) and choose ${K('Open in browser')} (it may say ${K('Open in Safari')} or ${K('Open in Chrome')}). Or copy the link below and paste it into your browser.</p></section>
<section class="ga-box ga-only ga-desk"><h2>Open this on your phone</h2>
<p>The scanner works best on a phone. On your phone, go to <b>recallbeagle.com/app</b> and follow the steps there, or use the buttons below to send yourself the link.</p>
<div class="ga-mac"><p>To put it in this Mac's Dock: in Safari, choose ${K('File')} → ${K('Add to Dock')}, then click ${K('Add')}.</p></div>
<div class="ga-pc"><p>Or add it to this computer:</p><p class="ga-install" hidden><button type="button" class="btn btn-orange ga-install">Add to home screen</button></p></div></section>
<section class="ga-box ga-and"><h2>On Android</h2>
<p class="ga-install" hidden><button type="button" class="btn btn-orange ga-install">Add to home screen</button></p>
<ol class="ga-chr"><li>Tap the menu ${K('⋮')} at the top right of Chrome.</li><li>Tap ${K('Add to Home screen')} or ${K('Install app')}.</li><li>Tap ${K('Install')} (or ${K('Add')}).</li></ol>
<ol class="ga-sam"><li>Tap the menu ${K('☰')} at the bottom right.</li><li>Tap ${K('Add page to')}, then ${K('Home screen')}.</li><li>Tap ${K('Add')}.</li></ol></section>
<section class="ga-box ga-ios"><h2 id="gaIosH">On iPhone or iPad</h2>
<p class="ga-note">Apple doesn't allow an install button, so it takes three taps:</p>
<ol class="ga-saf"><li>Tap ${K('⋯')} beside the address bar, then ${K('Share')}. <span class="ga-alt" id="gaIosAlt">On older iPhones, tap the Share button ${SHARE} in the toolbar instead.</span></li>
<li>Scroll down and tap ${K('Add to Home Screen')} (it may be under ${K('View More')}).</li><li>Leave ${K('Open as Web App')} on, and tap ${K('Add')}.</li></ol>
<ol class="ga-other"><li>In <span id="gaIosApp">your browser</span>, tap the Share button ${SHARE} beside the address bar (in Firefox, it is in the ${K('☰')} menu).</li>
<li>Tap ${K('Add to Home Screen')}.</li><li>Tap ${K('Add')}.</li></ol></section>
<p class="ga-share"><button type="button" class="btn btn-navy" id="gaShare" hidden>Share this page</button><button type="button" class="btn btn-ghost" id="gaCopy">Copy link</button></p>
</div>`;
  write('/app/', page({ title: 'Get the app', desc: 'Add RecallBeagle to your phone’s home screen: one tap opens the barcode and VIN recall scanner. No app store needed.', canonical: '/app/', body: shell(inner) }));
}

const staticPage = (url, title, desc, html) => write(url, page({ title, desc, canonical: url, body: shell(`<div class="ph"><h1>${esc(title)}</h1></div><div class="prose">${html}</div>`) }), { sitemap: true, lastmod: TODAY });

staticPage('/about/', 'About RecallBeagle', 'What RecallBeagle is and where its recall data comes from.', `
<p>RecallBeagle is a free tool for checking whether a car, product, food or medicine has been recalled. Search by name, or scan a barcode or VIN with your phone.</p>
<h2>Where the data comes from</h2>
<p>Every recall on RecallBeagle comes from a U.S. government source, and every recall page links to it:</p>
<p><b>CPSC</b> (U.S. Consumer Product Safety Commission): toys, cribs, appliances, furniture and other consumer products, through the <a href="https://www.saferproducts.gov/">SaferProducts.gov</a> recall data service.<br>
<b>FDA</b> (U.S. Food and Drug Administration): food, drug and medical device recalls from the weekly FDA Enforcement Report, through <a href="https://open.fda.gov/">openFDA</a>.<br>
<b>NHTSA</b> (National Highway Traffic Safety Administration): vehicle, tire, equipment and car seat recalls, from NHTSA's public recall data and its <a href="https://vpic.nhtsa.dot.gov/api/">vPIC</a> VIN decoder.</p>
<p>RecallBeagle checks these sources every day. Meat, poultry and egg recalls from USDA are not included yet; see <a href="https://www.fsis.usda.gov/recalls">USDA FSIS</a> for those.</p>
<h2>What RecallBeagle does and doesn't do</h2>
<p>RecallBeagle reports what the agency published. It does not rate products or companies. If a search or scan finds no recall, that only means none of these lists matched; it is not a statement that a product is safe. Recall notices often leave out barcodes, so try searching by name, model or lot number too.</p>
<p>RecallBeagle is not affiliated with, or endorsed by, any government agency. It is supported by ads.</p>
<p>Data as of ${fmtDate(TODAY)}: ${all.length.toLocaleString('en-US')} recalls.</p>`);

staticPage('/privacy/', 'Privacy policy', 'How RecallBeagle handles your information.', `
<p>Last updated ${fmtDate('2026-12-04')}.</p>
<h2>What we collect</h2>
<p>RecallBeagle does not ask you to create an account. Searches run in your browser against files on our server; we do not store your search terms in a database. Like most websites, our host keeps standard server logs (such as IP address, browser type and pages requested) for security and reliability.</p>
<h2>The camera</h2>
<p>The scanner uses your camera only while the scanner screen is open, and only after you allow it. Barcodes are read on your device. Video and photos are never uploaded. When you scan or type a VIN, the VIN is sent to NHTSA's public services (vpic.nhtsa.dot.gov and api.nhtsa.gov) to decode it and look up recalls.</p>
<h2>My stuff</h2>
<p>Items you save to “My stuff” are stored in your browser's local storage on your device. We never receive them. Saved cars are re-checked by sending the make, model and year to NHTSA.</p>
<h2>Advertising and cookies</h2>
<p>RecallBeagle shows ads through Google AdSense. Google and its partners may use cookies or similar technologies to show ads based on your visits to this and other websites. You can learn how Google uses this information at <a href="https://policies.google.com/technologies/partner-sites">policies.google.com/technologies/partner-sites</a> and turn off personalized ads at <a href="https://adssettings.google.com/">Google Ad Settings</a>. Where the law requires, you will be asked for consent first.</p>
${cfg.cfAnalyticsToken ? '<h2>Visitor counts</h2>\n<p>RecallBeagle counts visits with Cloudflare Web Analytics, which does not use cookies and does not track you across other websites. It records pages viewed, the referring site, browser type and country.</p>\n' : ''}<h2>Fonts</h2>
<p>Pages load fonts from Google Fonts, which receives your IP address when the fonts load.</p>
<h2>Children</h2>
<p>RecallBeagle is not directed to children under 13 and does not knowingly collect their personal information.</p>
<h2>Contact</h2>
<p>Questions about privacy: <a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a>.</p>`);

staticPage('/terms/', 'Terms of use', 'Terms for using RecallBeagle.', `
<p>Last updated ${fmtDate('2026-12-04')}.</p>
<p>RecallBeagle provides recall information published by U.S. government agencies (CPSC, FDA and NHTSA) for general information. By using the site you agree to these terms.</p>
<h2>No guarantee</h2>
<p>We work to show recall information accurately and promptly, but agency data can be incomplete, delayed or changed after publication, and our matching of barcodes and names can miss recalls. RecallBeagle is provided “as is,” without warranties of any kind. A search or scan with no match does not mean a product is safe or free of recalls. Always check the official agency notice, the manufacturer, or a professional (for example a doctor, pharmacist or car dealer) before acting.</p>
<h2>Not medical or legal advice</h2>
<p>Nothing on RecallBeagle is medical, legal or safety advice. If you think a product has harmed you, contact a medical professional and report it to the relevant agency.</p>
<h2>Agency content</h2>
<p>Recall descriptions, hazards and remedies are the agencies' words, shown with a link to the source. Company names appear because the agency named them in its recall notice. RecallBeagle makes no claims about any company beyond what the agency published.</p>
<h2>Limitation of liability</h2>
<p>To the fullest extent the law allows, RecallBeagle and its owner are not liable for any loss or damage arising from use of the site or reliance on its information.</p>
<h2>Changes</h2>
<p>We may update these terms. The date at the top shows the latest version.</p>
<h2>Contact</h2>
<p><a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a></p>`);

staticPage('/contact/', 'Contact', 'How to reach RecallBeagle.', `
<p>Spotted an error, or a recall that looks out of date? Email <a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a>. Please include the page link.</p>
<p>RecallBeagle shows what the agencies published. To correct the underlying recall record, contact the agency that issued it: <a href="https://www.cpsc.gov/About-CPSC/Contact-Information">CPSC</a>, <a href="https://www.fda.gov/about-fda/contact-fda">FDA</a> or <a href="https://www.nhtsa.gov/report-a-safety-problem">NHTSA</a>.</p>
<p>To report an unsafe product: <a href="https://www.saferproducts.gov/">SaferProducts.gov</a> (consumer products), <a href="https://www.fda.gov/safety/medwatch-fda-safety-information-and-adverse-event-reporting-program">FDA MedWatch</a> (drugs and devices), <a href="https://www.safetyreporting.hhs.gov/">Safety Reporting Portal</a> (food) or <a href="https://www.nhtsa.gov/report-a-safety-problem">NHTSA</a> (vehicles).</p>`);

write('/404.html', page({ title: 'Page not found', desc: 'Page not found.', noindex: true, body: shell(`<div class="ph"><h1>The beagle lost the trail</h1><p>That page doesn't exist. Try a search.</p></div>${searchForm()}`) }));
write('/offline/', page({ title: 'Offline', desc: 'You are offline.', noindex: true, body: shell(`<div class="ph"><h1>No connection</h1><p>The beagle needs the internet to check recalls. Reconnect and try again.</p></div>`) }));

// ---------------------------------------------------------------- search index
{
  const tokMap = new Map();
  const add = (tok, i) => {
    let s = tokMap.get(tok);
    if (!s) tokMap.set(tok, (s = new Set()));
    s.add(i);
  };
  const upcMap = new Map();
  for (const r of all) {
    const parts = [r.title, r.firm, r.reasonShort, r.headline, r.component, r.campaign, r.recallNumber];
    for (const p of (r.products || []).slice(0, 15)) parts.push(p.name);
    if (r.source === 'CPSC') for (const p of r.products || []) parts.push(p.detail);
    if (r.source === 'NHTSA') for (const v of r.vehicles) parts.push(v.make, v.model, ...v.years.map(String));
    if (r.source === 'FDA' && r.fdaKind !== 'device') {
      // Lot and code tokens let people search by lot number (capped so the index stays small).
      const codeToks = tokenize((r.products || []).slice(0, 10).map((p) => p.codes).join(' ')).filter((t) => /\d/.test(t) && t.length >= 4);
      parts.push(codeToks.slice(0, 60).join(' '));
    }
    for (const u of r.upcs || []) parts.push(u);
    for (const t of new Set(tokenize(parts.filter(Boolean).join(' ')))) if (t.length <= 24) add(t, r.idx);
    for (const c of r.upcCores || []) {
      if (!upcMap.has(c)) upcMap.set(c, new Set());
      upcMap.get(c).add(r.idx);
    }
  }
  const shards = new Map();
  for (const [tok, set] of tokMap) {
    const k = tok.slice(0, 2);
    if (!shards.has(k)) shards.set(k, {});
    shards.get(k)[tok] = [...set].sort((a, b) => a - b);
  }
  let bytes = 0;
  fs.mkdirSync(path.join(DIST, 'data/t'), { recursive: true });
  for (const [k, obj] of shards) {
    const s = JSON.stringify(obj);
    bytes += s.length;
    fs.writeFileSync(path.join(DIST, 'data/t', `${k}.json`), s);
  }
  const ushards = new Map();
  for (const [c, set] of upcMap) {
    const k = c.slice(0, 2);
    if (!ushards.has(k)) ushards.set(k, {});
    ushards.get(k)[c] = [...set];
  }
  fs.mkdirSync(path.join(DIST, 'data/u'), { recursive: true });
  for (const [k, obj] of ushards) fs.writeFileSync(path.join(DIST, 'data/u', `${k}.json`), JSON.stringify(obj));
  fs.mkdirSync(path.join(DIST, 'data/d'), { recursive: true });
  for (let c = 0; c * CHUNK < all.length; c++) {
    const docs = all.slice(c * CHUNK, (c + 1) * CHUNK).map((r) => [r.path, r.title, r.reasonShort, r.level, r.date, r.source, primaryCat(r.cats)]);
    fs.writeFileSync(path.join(DIST, 'data/d', `${c}.json`), JSON.stringify(docs));
  }
  log(`search: ${tokMap.size} tokens in ${shards.size} shards (${(bytes / 1e6).toFixed(1)} MB), ${upcMap.size} UPC keys`);
}

// ---------------------------------------------------------------- sitemap, robots, status, sw
{
  const files = [];
  for (let i = 0; i * 40000 < sitemapUrls.length; i++) {
    const slice = sitemapUrls.slice(i * 40000, (i + 1) * 40000);
    const name = `sitemap-${i + 1}.xml`;
    fs.writeFileSync(path.join(DIST, name), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${slice.map(([u, lm]) => `<url><loc>${cfg.origin}${esc(u)}</loc>${lm ? `<lastmod>${lm.slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);
    files.push(name);
  }
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map((f) => `<sitemap><loc>${cfg.origin}/${f}</loc><lastmod>${TODAY}</lastmod></sitemap>`).join('\n')}\n</sitemapindex>\n`);
  fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /search/\nDisallow: /my-stuff/\n\nSitemap: ${cfg.origin}/sitemap.xml\n`);
  fs.writeFileSync(
    path.join(DIST, 'llms.txt'),
    `# RecallBeagle

> Free lookup of U.S. government recalls for cars, car seats, food, medicine, medical devices, pet food and consumer products. Every recall page restates one agency record (CPSC, FDA or NHTSA) and links to it. Rebuilt daily; data as of ${TODAY}.

RecallBeagle reports what the agency published and adds no ratings or verdicts. A missing match does not mean a product is safe. The official agency record is the final word.

## Browse by category
${Object.values(CATS).map((c) => `- [${c.label}](${cfg.origin}${c.path})`).join('\n')}

## About the data
- [About RecallBeagle and its sources](${cfg.origin}/about/)
- [Sitemap of every recall page](${cfg.origin}/sitemap.xml)

## Sources
- [CPSC recalls](${AGENCY.CPSC.home})
- [FDA recalls](${AGENCY.FDA.home})
- [NHTSA recalls](${AGENCY.NHTSA.home})
`
  );
  fs.writeFileSync(path.join(DIST, `${cfg.indexNowKey}.txt`), cfg.indexNowKey);
  if (cfg.adsenseClient) fs.writeFileSync(path.join(DIST, 'ads.txt'), `google.com, ${cfg.adsenseClient.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);

  const newest = {};
  for (const r of all) if (!newest[r.source] || r.date > newest[r.source]) newest[r.source] = r.date;
  // A long-lived recall page the health check can load every day.
  const sample = all.find((r) => r.id === 'nhtsa-15V285000') || all[Math.floor(all.length / 2)];
  fs.writeFileSync(
    path.join(DIST, 'status.json'),
    JSON.stringify({ builtAt: BUILD_DATE.toISOString(), records: all.length, pages: pageCount, newestRecord: newest, sources: status.sources, samplePath: sample.path, sampleQuery: 'honda' }, null, 2),
  );

  // this-month.json: small cross-site feed read by protectmyinterests.org/this-month/.
  // Window is the 30 days ending on the "Updated" date shown on the home page. Every record has a detail page.
  {
    const lastData = Object.values(status.sources).map((s) => s.lastSuccess).filter(Boolean).sort().pop();
    const asOf = (lastData || TODAY).slice(0, 10);
    const WINDOW = 30;
    const from = new Date(Date.parse(asOf + 'T00:00:00Z') - (WINDOW - 1) * 86400000).toISOString().slice(0, 10);
    // CPSC records with no product name fall back to the headline ("Firm Recalls Product Due to Hazard").
    // The feed shows only the product part so no hazard wording appears in it.
    const feedTitle = (t) => {
      let s = t.trim().replace(/\s*\(Recall Alert\)\s*$/i, '');
      const m = s.match(/^.+?\s+Recalls\s+(.+?)(?:\s+Due to\b.*)?$/i);
      if (m) s = m[1];
      return s.replace(/\s+Due to\b.*$/i, '').trim() || t.trim();
    };
    const inWindow = all.filter((r) => r.date && r.date >= from && r.date <= asOf && r.title); // `all` is newest first
    const feed = {
      version: 1,
      site: 'RecallBeagle',
      site_url: cfg.origin + '/',
      generated_at: BUILD_DATE.toISOString().replace(/\.\d+Z$/, 'Z'),
      data_as_of: asOf,
      window_days: WINDOW,
      count: inWindow.length,
      count_label: `new recalls posted in the past ${WINDOW} days`,
      items: inWindow.slice(0, 5).map((r) => ({
        title: clipText(feedTitle(r.title), 90),
        ...(CATS[primaryCat(r.cats)] ? { detail: CATS[primaryCat(r.cats)].label } : {}),
        source: r.source,
        date: r.date,
        date_label: 'Posted',
        url: cfg.origin + r.path,
      })),
      all_url: cfg.origin + '/',
    };
    fs.writeFileSync(path.join(DIST, 'this-month.json'), JSON.stringify(feed, null, 2) + '\n');
  }

  const version = crypto.createHash('sha1').update(JSON.stringify(A) + BUILD_DATE.toISOString()).digest('hex').slice(0, 10);
  const precache = ['/', '/scan/', '/offline/', '/my-stuff/', '/search/', A.css, A.app, A.scan, '/manifest.webmanifest', '/icons/icon-192.png', '/favicon.svg'];
  const sw = fs.readFileSync(path.join(ROOT, 'src/sw.js'), 'utf8').replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache));
  fs.writeFileSync(path.join(DIST, 'sw.js'), sw);
  if (process.env.CNAME) fs.writeFileSync(path.join(DIST, 'CNAME'), process.env.CNAME + '\n');
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
}

log(`done: ${pageCount} pages in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
