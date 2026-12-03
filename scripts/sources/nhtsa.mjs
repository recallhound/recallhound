// NHTSA vehicle, equipment, tire and child-seat recalls (campaigns since 2010) from NHTSA's public flat file.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fetchWithRetry, ymd, slugify, tidyCase, CACHE_DIR, log } from '../lib/util.mjs';

const ZIP_URL = 'https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_POST_2010.zip';

const TYPE = { V: 'Vehicle', E: 'Equipment', T: 'Tires', C: 'Child seat' };

export async function fetchNhtsa() {
  const buf = await fetchWithRetry(ZIP_URL, { asJson: false, timeoutMs: 600000 });
  if (buf.length < 5e6) throw new Error(`NHTSA flat file too small (${buf.length} bytes)`);
  const dir = path.join(CACHE_DIR, 'nhtsa-tmp');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, 'rcl.zip');
  fs.writeFileSync(zip, buf);
  execFileSync('unzip', ['-o', '-q', zip, '-d', dir]);
  const txt = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.txt'));
  if (!txt) throw new Error('NHTSA zip had no .txt file');
  const records = parse(fs.readFileSync(path.join(dir, txt), 'latin1'));
  fs.rmSync(dir, { recursive: true, force: true });
  if (records.length < 8000) throw new Error(`NHTSA parsed only ${records.length} campaigns`);
  log(`nhtsa: ${records.length} campaigns`);
  return records;
}

function component(c) {
  return tidyCase(
    String(c || '')
      .split(':')
      .map((p) => p.trim())
      .filter(Boolean)
      .join(', '),
  );
}

function cleanNhtsaText(s) {
  return tidyCase(
    String(s || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function parse(text) {
  const camps = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const p = line.split('\t');
    if (p.length < 22) continue;
    const id = p[1];
    let c = camps.get(id);
    if (!c) {
      c = {
        campno: id,
        type: p[10],
        mfr: p[7],
        comps: new Set(),
        vehicles: new Map(),
        potaff: 0,
        odate: p[12],
        rcdate: p[15],
        defect: p[19],
        consequence: p[20],
        corrective: p[21],
        notes: p[22] || '',
        mfrCamp: p[5],
        doNotDrive: /^y/i.test(p[27] || ''),
        parkOutside: /^y/i.test(p[28] || ''),
        initiatedBy: p[13],
      };
      camps.set(id, c);
    }
    if (p[6]) c.comps.add(p[6]);
    const pot = parseInt(p[11], 10);
    if (pot > c.potaff) c.potaff = pot;
    const make = p[2].trim();
    const model = p[3].trim();
    const key = `${make}\u0000${model}`;
    if (!c.vehicles.has(key)) c.vehicles.set(key, { make, model, years: new Set() });
    if (p[4] && p[4] !== '9999') c.vehicles.get(key).years.add(+p[4]);
  }
  return [...camps.values()].map(normalize);
}

function yearSpan(years) {
  if (!years.length) return '';
  const a = Math.min(...years), b = Math.max(...years);
  return a === b ? String(a) : `${a}–${b}`;
}

const KEEP_CASE = new Set(['Kia', 'Ram', 'Fiat', 'Ford', 'Audi', 'Mini', 'Jeep', 'Ion', 'Ace']);
// Agency data is ALL CAPS. Title-case it, but keep short trim/brand codes (RV, GTS, BMW, GMC) upper case.
export function prettyName(m) {
  return String(m || '')
    .trim()
    .split(/\s+/)
    .map((w) => {
      if (/[a-z]/.test(w)) return w;
      if (/\d/.test(w)) return w;
      const t = w.charAt(0) + w.slice(1).toLowerCase();
      if (KEEP_CASE.has(t)) return t;
      if (w.replace(/[^A-Z]/g, '').length <= 3) return w;
      return t.replace(/([-\/(])([a-z])/g, (_, a, b) => a + b.toUpperCase());
    })
    .join(' ');
}
const prettyMake = prettyName;
const prettyModel = prettyName;

function normalize(c) {
  const vehicles = [...c.vehicles.values()].map((v) => ({ make: v.make, model: v.model, years: [...v.years].sort((a, b) => a - b) }));
  const allYears = vehicles.flatMap((v) => v.years);
  const comp = component([...c.comps][0]);
  const makes = [...new Set(vehicles.map((v) => prettyMake(v.make)))];
  const models = [...new Set(vehicles.map((v) => prettyModel(v.model)))];
  let what;
  if (c.type === 'V') {
    // "2026 Chevrolet Traverse, GMC Acadia" or "2020–2022 Honda Accord, Civic and 3 more"
    const byMake = new Map();
    for (const v of vehicles) {
      const mk = prettyMake(v.make);
      if (!byMake.has(mk)) byMake.set(mk, []);
      const md = prettyModel(v.model);
      if (!byMake.get(mk).includes(md)) byMake.get(mk).push(md);
    }
    const parts = [];
    let shown = 0;
    for (const [mk, mds] of byMake) {
      if (shown >= 3) break;
      const take = mds.slice(0, 3 - shown);
      shown += take.length;
      parts.push(`${mk} ${take.join(', ')}`);
    }
    const more = models.length > shown ? ` and ${models.length - shown} more` : '';
    what = `${yearSpan(allYears)} ${parts.join(', ')}${more}`.trim();
  } else {
    what = `${makes.slice(0, 2).join(', ')} ${models.slice(0, 2).join(', ')}`.trim();
  }
  const cats = c.type === 'C' ? ['cars', 'baby'] : ['cars'];
  const date = ymd(c.rcdate);
  const remedy = cleanNhtsaText(c.corrective);
  const flags = [];
  if (c.doNotDrive) flags.push('NHTSA lists this recall as Do Not Drive.');
  if (c.parkOutside) flags.push('NHTSA lists this recall as Park Outside.');
  return {
    id: `nhtsa-${c.campno}`,
    slug: slugify(`${what} ${comp}`),
    source: 'NHTSA',
    nhtsaType: TYPE[c.type] || c.type,
    cats,
    title: what || prettyMake(c.mfr),
    headline: `${what}: ${comp}`,
    reasonShort: comp,
    component: comp,
    reason: cleanNhtsaText(c.defect),
    consequence: cleanNhtsaText(c.consequence),
    level: c.doNotDrive ? 'DO NOT DRIVE' : c.parkOutside ? 'PARK OUTSIDE' : 'RECALLED',
    flags,
    whatToDo: remedy,
    notes: cleanNhtsaText(c.notes),
    firm: tidyCase(c.mfr, 'title'),
    date,
    ownerNotified: ymd(c.odate),
    updated: date,
    status: '',
    vehicles,
    units: c.potaff ? `${c.potaff.toLocaleString('en-US')} potentially affected` : '',
    mfrCampaign: c.mfrCamp || '',
    campaign: c.campno,
    initiatedBy: c.initiatedBy,
    upcs: [],
    upcCores: [],
    sourceUrl: `https://www.nhtsa.gov/recalls?nhtsaId=${c.campno}`,
  };
}
