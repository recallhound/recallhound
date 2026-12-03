// U.S. Consumer Product Safety Commission recalls.
import { fetchWithRetry, ymd, stripHtml, slugify, upcCores, extractUpcs } from '../lib/util.mjs';

const URL_ALL = 'https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=1900-01-01';

export const BABY_RE =
  /\b(bab(y|ies)|infants?|toddlers?|newborns?|cribs?|bassinets?|strollers?|car seats?|high ?chairs?|play ?yards?|playpens?|pacifiers?|teethers?|bottles? nipples?|baby bottles?|sippy|diapers?|changing (table|pad)s?|bouncers?|swings? for (infants|babies)|rockers? for infants|baby walkers?|jumpers?|onesies?|bibs?|nursery|carriers? for (infants|babies)|baby carriers?|sleep(ers|ing bags?) for (infants|babies)|children'?s? sleepwear|kids'? sleepwear|baby gates?|bath seats?)\b/i;

export async function fetchCpsc() {
  const raw = await fetchWithRetry(URL_ALL, { timeoutMs: 300000 });
  if (!Array.isArray(raw) || raw.length < 5000) throw new Error(`CPSC returned ${Array.isArray(raw) ? raw.length : 'non-array'} records`);
  return raw.map(normalize).filter(Boolean);
}

const names = (arr, key = 'Name') => (arr || []).map((x) => stripHtml(x[key])).filter((x) => x && !/^none reported$/i.test(x));

function normalize(r) {
  if (!r || !r.RecallID) return null;
  const products = (r.Products || []).map((p) => ({
    name: stripHtml(p.Name),
    detail: [stripHtml(p.Description), p.Model ? `Model: ${stripHtml(p.Model)}` : ''].filter(Boolean).join(' · '),
    qty: stripHtml(p.NumberOfUnits),
  }));
  const productName = products.map((p) => p.name).filter(Boolean)[0] || '';
  const title = productName || stripHtml(r.Title);
  const hazard = names(r.Hazards).join(' ');
  const remedy = names(r.Remedies).join(' ');
  const upcs = new Set((r.ProductUPCs || []).map((u) => String(u.UPC || '').replace(/\D/g, '')).filter((u) => u.length >= 8));
  for (const u of extractUpcs(r.Description)) upcs.add(u);
  const desc = stripHtml(r.Description);
  const text = `${r.Title} ${products.map((p) => p.name + ' ' + p.detail).join(' ')} ${desc}`;
  const cats = ['products'];
  if (BABY_RE.test(text)) cats.push('baby');
  const date = ymd(r.RecallDate);
  const soldAt = names(r.Retailers).join(' ');
  const firms = [...names(r.Manufacturers), ...names(r.Importers), ...names(r.Distributors)];
  return {
    id: `cpsc-${r.RecallID}`,
    slug: slugify(title),
    source: 'CPSC',
    cats,
    title,
    headline: stripHtml(r.Title),
    reasonShort: shortHazard(r.Title, hazard),
    reason: hazard,
    level: 'RECALLED',
    whatToDo: remedy,
    firm: firms[0] || '',
    firms,
    date,
    updated: ymd(r.LastPublishDate) || date,
    status: '',
    description: desc,
    products,
    units: products.map((p) => p.qty).filter(Boolean).join('; '),
    soldAt,
    contact: stripHtml(r.ConsumerContact),
    injuries: names(r.Injuries).join(' '),
    countries: (r.ManufacturerCountries || []).map((c) => c.Country).filter(Boolean),
    images: (r.Images || []).filter((i) => i.URL).slice(0, 6).map((i) => ({ url: i.URL, caption: stripHtml(i.Caption) })),
    upcs: [...upcs],
    upcCores: [...new Set([...upcs].flatMap(upcCores))],
    sourceUrl: r.URL || `https://www.cpsc.gov/Recalls`,
    recallNumber: r.RecallNumber || '',
  };
}

function shortHazard(title, hazard) {
  // CPSC titles read "X Recalls Y Due to Z Hazard". Use the "Due to" clause when present.
  const m = String(title || '').match(/\bdue to (.+?)(?:;|$)/i);
  if (m) return cap(m[1].replace(/\s+/g, ' ').trim());
  const first = String(hazard || '').split(/(?<=\.)\s/)[0];
  return first.length > 120 ? first.slice(0, 117).replace(/\s\S*$/, '') + '…' : first;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
