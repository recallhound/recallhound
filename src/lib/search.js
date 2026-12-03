// Client-side search over the static index built by scripts/build.mjs.
// /data/t/<2-char prefix>.json  -> { token: [docIndex, ...] }
// /data/u/<2-digit prefix>.json -> { upcCore: [docIndex, ...] }
// /data/d/<chunk>.json          -> [[path, title, subline, badge, date, source], ...]
export const STOP = new Set(
  'a an and are as at be by for from has in inc is it its llc ltd co corp company of on or the to with was were this that recall recalls recalled product products due'.split(' '),
);
export const CHUNK = 500;

export function tokenize(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

// Must match upcCores() in scripts/lib/util.mjs.
export function upcCores(digits) {
  const d = String(digits).replace(/\D/g, '');
  const out = new Set();
  if (d.length === 13) { out.add(d.slice(2, 12)); out.add(d.slice(1, 12)); out.add(d.slice(0, 12)); }
  else if (d.length === 12) out.add(d.slice(1, 11));
  else if (d.length === 11) { out.add(d.slice(1, 11)); out.add(d.slice(0, 10)); }
  else if (d.length === 10) out.add(d);
  else if (d.length === 14) out.add(d.slice(3, 13));
  else if (d.length === 8) out.add('e' + d);
  return [...out];
}

const cache = new Map();
async function getJson(url) {
  if (!cache.has(url)) {
    cache.set(
      url,
      fetch(url).then((r) => {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }).catch((e) => { cache.delete(url); throw e; }),
    );
  }
  return cache.get(url);
}

export async function docsFor(indexes) {
  const chunks = [...new Set(indexes.map((i) => Math.floor(i / CHUNK)))];
  const loaded = await Promise.all(chunks.map((c) => getJson(`/data/d/${c}.json`)));
  const byChunk = new Map(chunks.map((c, i) => [c, loaded[i] || []]));
  return indexes
    .map((i) => {
      const d = byChunk.get(Math.floor(i / CHUNK))[i % CHUNK];
      return d && { idx: i, path: d[0], title: d[1], sub: d[2], badge: d[3], date: d[4], source: d[5] };
    })
    .filter(Boolean);
}

async function postings(token, prefix) {
  const shard = await getJson(`/data/t/${token.slice(0, 2)}.json`);
  if (!shard) return new Set();
  if (!prefix) return new Set(shard[token] || []);
  const out = new Set();
  let n = 0;
  for (const k in shard) {
    if (k.startsWith(token)) {
      for (const i of shard[k]) out.add(i);
      if (++n > 200) break;
    }
  }
  return out;
}

export async function lookupUpc(code) {
  const cores = upcCores(code);
  const hits = new Set();
  for (const c of cores) {
    const shard = await getJson(`/data/u/${c.slice(0, 2)}.json`);
    for (const i of (shard && shard[c]) || []) hits.add(i);
  }
  return docsFor([...hits].sort((a, b) => a - b));
}

export async function search(q, limit = 60) {
  const raw = String(q || '').trim();
  const digits = raw.replace(/[\s-]/g, '');
  if (/^\d{8,14}$/.test(digits)) {
    const hits = await lookupUpc(digits);
    if (hits.length) return { results: hits, total: hits.length, upc: true };
  }
  const toks = [...new Set(tokenize(raw))];
  if (!toks.length) return { results: [], total: 0 };
  const sets = await Promise.all(toks.map((t, i) => postings(t, i === toks.length - 1 && !/\s$/.test(raw))));
  sets.sort((a, b) => a.size - b.size);
  let acc = sets[0];
  for (let i = 1; i < sets.length; i++) acc = new Set([...acc].filter((x) => sets[i].has(x)));
  const ids = [...acc].sort((a, b) => a - b);
  return { results: await docsFor(ids.slice(0, limit)), total: ids.length };
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function badgeClass(b) {
  if (/^CLASS I$|DO NOT DRIVE|PARK OUTSIDE|RECALLED/.test(b)) return 'b-1';
  if (/^CLASS II$/.test(b)) return 'b-2';
  return 'b-3';
}

export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function rowHtml(d) {
  return `<li><a class="row" href="${esc(d.path)}"><span class="badge ${badgeClass(d.badge)}">${esc(d.badge)}</span><span class="row-t"><b>${esc(d.title)}</b><span>${esc(d.sub)}</span><small>${esc(d.source)} · ${esc(fmtDate(d.date))}</small></span></a></li>`;
}
