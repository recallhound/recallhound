// openFDA enforcement reports: food, drugs, medical devices.
// One RecallBeagle page per FDA recall event (an event groups the products one firm recalled together).
import path from 'node:path';
import { fetchWithRetry, ymd, slugify, tidyCase, upcCores, extractUpcs, readJsonGz, writeJsonGz, CACHE_DIR, log } from '../lib/util.mjs';

const KINDS = {
  food: { endpoint: 'food', label: 'food' },
  drug: { endpoint: 'drug', label: 'drug' },
  device: { endpoint: 'device', label: 'device' },
};

const KEEP = [
  'status', 'city', 'state', 'country', 'classification', 'event_id', 'recalling_firm', 'voluntary_mandated',
  'distribution_pattern', 'recall_number', 'product_description', 'product_quantity', 'reason_for_recall',
  'recall_initiation_date', 'center_classification_date', 'termination_date', 'report_date', 'code_info',
  'more_code_info', 'product_type',
];

const PET_RE = /\b(dogs?|cats?|pets?|pupp(y|ies)|kittens?|canine|feline|animal feed|horse feed|equine|livestock|poultry feed|cattle feed|bird ?seed|chews? for dogs|rawhide|kibble)\b/i;
const BABY_RE = /\b(infant formula|infants?|bab(y|ies)|toddlers?|teething)\b/i;

function apiKeyParam() {
  return process.env.OPENFDA_API_KEY ? `&api_key=${encodeURIComponent(process.env.OPENFDA_API_KEY)}` : '';
}

async function fetchRange(endpoint, from, to) {
  const out = [];
  const base = `https://api.fda.gov/${endpoint}/enforcement.json?search=report_date:[${from}+TO+${to}]&limit=1000${apiKeyParam()}`;
  let skip = 0;
  let total = Infinity;
  while (skip < total) {
    let page;
    try {
      page = await fetchWithRetry(`${base}&skip=${skip}`);
    } catch (e) {
      if (e.status === 404) return out; // no records in range
      throw e;
    }
    total = page.meta.results.total;
    if (total > 26000) throw new Error(`openFDA ${endpoint} range ${from}-${to} too large (${total})`);
    for (const r of page.results) {
      const k = {};
      for (const f of KEEP) if (r[f]) k[f] = r[f];
      out.push(k);
    }
    skip += 1000;
    await new Promise((r) => setTimeout(r, process.env.OPENFDA_API_KEY ? 150 : 400));
  }
  return out;
}

const fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');

// Full pull by year; incremental pulls the last 120 days and merges by recall_number.
export async function fetchFdaKind(kind, { full }) {
  const { endpoint } = KINDS[kind];
  const cacheFile = path.join(CACHE_DIR, `fda-${kind}-raw.json.gz`);
  const cached = readJsonGz(cacheFile, null);
  const now = new Date();
  let records;
  if (full || !cached || cached.length < 1000) {
    records = [];
    for (let y = 2004; y <= now.getUTCFullYear(); y++) {
      const part = await fetchRange(endpoint, `${y}0101`, `${y}1231`);
      records.push(...part);
    }
    log(`fda ${kind}: full pull ${records.length}`);
  } else {
    const since = new Date(now.getTime() - 120 * 864e5);
    const fresh = await fetchRange(endpoint, fmt(since), fmt(new Date(now.getTime() + 864e5)));
    const byNum = new Map(cached.map((r) => [r.recall_number, r]));
    for (const r of fresh) byNum.set(r.recall_number, r);
    records = [...byNum.values()];
    log(`fda ${kind}: incremental +${fresh.length} -> ${records.length}`);
  }
  if (records.length < 1000) throw new Error(`openFDA ${kind} returned only ${records.length} records`);
  writeJsonGz(cacheFile, records);
  return normalizeKind(kind, records);
}

export function normalizeKind(kind, records) {
  const events = new Map();
  for (const r of records) {
    const key = r.event_id || r.recall_number;
    if (!events.has(key)) events.set(key, []);
    events.get(key).push(r);
  }
  const out = [];
  for (const [eventId, rows] of events) out.push(normalizeEvent(kind, eventId, rows));
  return out;
}

const CLASS_RANK = { 'Class I': 1, 'Class II': 2, 'Class III': 3 };

function normalizeEvent(kind, eventId, rows) {
  rows.sort((a, b) => (a.recall_number || '').localeCompare(b.recall_number || '', 'en', { numeric: true }));
  const first = rows[0];
  const cls = rows.map((r) => r.classification).filter(Boolean).sort((a, b) => (CLASS_RANK[a] || 9) - (CLASS_RANK[b] || 9))[0] || '';
  const statuses = new Set(rows.map((r) => r.status));
  const status = statuses.has('Ongoing') ? 'Ongoing' : statuses.has('Completed') ? 'Completed' : statuses.has('Terminated') ? 'Terminated' : [...statuses][0] || '';
  const products = rows.slice(0, 300).map((r) => ({
    name: productName(r.product_description),
    detail: clip(tidyCase(r.product_description || ''), 1500),
    codes: clip(tidyCase([r.code_info, r.more_code_info].filter(Boolean).join(' ')), 1500),
    qty: r.product_quantity || '',
    number: r.recall_number,
    cls: r.classification,
  }));
  const reasons = [...new Set(rows.map((r) => tidyCase(r.reason_for_recall || '')).filter(Boolean))];
  const allText = rows.map((r) => `${r.product_description} ${r.code_info || ''} ${r.more_code_info || ''}`).join(' ');
  const upcs = [...new Set(extractUpcs(allText))];
  let cats;
  if (kind === 'food') cats = PET_RE.test(rows.map((r) => r.product_description).join(' ')) ? ['pet'] : ['food'];
  else if (kind === 'drug') cats = ['medicine'];
  else cats = ['devices'];
  if (kind !== 'device' && BABY_RE.test(rows.map((r) => r.product_description).join(' '))) cats.push('baby');
  const title = products[0].name + (products.length > 1 ? ` and ${products.length - 1} more` : '');
  const firm = first.recalling_firm || '';
  const dates = rows.map((r) => ymd(r.report_date)).filter(Boolean).sort();
  return {
    id: `fda-${kind}-${eventId}`,
    slug: slugify(`${products[0].name} ${firm}`),
    source: 'FDA',
    fdaKind: kind,
    cats,
    title,
    headline: title,
    reasonShort: shortReason(reasons[0] || ''),
    reason: reasons.join(' '),
    level: cls ? cls.toUpperCase() : 'RECALLED',
    cls,
    whatToDo: '',
    firm,
    firmPlace: [first.city, first.state, first.country && first.country !== 'United States' ? first.country : ''].filter(Boolean).join(', '),
    date: ymd(first.recall_initiation_date) || dates[0] || '',
    reportDate: dates[dates.length - 1] || '',
    updated: dates[dates.length - 1] || '',
    terminated: ymd(rows.map((r) => r.termination_date).filter(Boolean).sort().pop() || ''),
    status,
    voluntary: first.voluntary_mandated || '',
    distribution: tidyCase(first.distribution_pattern || ''),
    products,
    units: products.length === 1 ? products[0].qty : '',
    upcs,
    upcCores: [...new Set(upcs.flatMap(upcCores))],
    sourceUrl: `https://api.fda.gov/${KINDS[kind].endpoint}/enforcement.json?search=event_id:${encodeURIComponent(eventId)}&limit=100`,
    eventId,
  };
}

// Pull a readable product name out of FDA's long product_description.
export function productName(desc) {
  let s = tidyCase(String(desc || '').replace(/\s+/g, ' ').trim(), 'title');
  s = s.replace(/^(product|item)\s*(name)?\s*[:#-]\s*/i, '');
  s = s.replace(/^["'“]+/, '');
  const cut = s.search(
    /(;|\s\(?UPC\b|\bNDC\b|\bLot\b|\bCatalog\b|\bREF\b|\bModel\b|\bnet w(?:t|eigh)|\bnet\.? ?wt|\b\d[\d,]*(?:\.\d+)?\s?-?(?:oz|ounce|lb|lbs|g|kg|ml|mL|fl|ct|count|mg|mcg|tablets|capsules)\b|(?<!\b(?:No|no|NO|St|Dr|Mr|Inc|Co|oz|Ct|Lb|Fl|Vol|Pkg|Ref|Cat)|\b[A-Z])\.\s|,\s(?:Rx|OTC)\b|,?\s(?:Pkg|Mfg|Size|Item|Sku|SKU)\b|\bRx only|\bManufactured\b|\bDistributed\b|\bPacked\b|\bPackaged\b)/i,
  );
  if (cut > 8) s = s.slice(0, cut);
  s = s.replace(/[\s,.:;(-]+$/, '').trim();
  if (s.length > 90) s = s.slice(0, 88).replace(/[\s,]+\S*$/, '') + '…';
  return s || 'Recalled product';
}

function clip(s, n) {
  return s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + ' … (full list in the FDA record)' : s;
}

function shortReason(r) {
  const s = r.split(/(?<=[a-z0-9)]{3}[.;])\s+(?=[A-Z(])/)[0].replace(/[.;]$/, '');
  const out = s.length > 110 ? s.slice(0, 107).replace(/\s\S*$/, '') + '…' : s;
  return out.charAt(0).toUpperCase() + out.slice(1);
}
