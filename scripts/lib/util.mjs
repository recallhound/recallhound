import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const DIST = path.join(ROOT, 'dist');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithRetry(url, { tries = 4, asJson = true, timeoutMs = 120000, okStatuses = [200] } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'RecallBeagle-data-refresh/1.0' } });
      clearTimeout(t);
      if (!okStatuses.includes(res.status)) {
        const body = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status} for ${url.replace(/api_key=[^&]+/, 'api_key=***')}: ${body.slice(0, 200)}`);
        err.status = res.status;
        // 404 from openFDA means "no matches", not a failure; let caller decide.
        if (res.status === 404 || (res.status >= 400 && res.status < 429 && res.status !== 408)) throw Object.assign(err, { fatal: true });
        throw err;
      }
      return asJson ? await res.json() : Buffer.from(await res.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (e.fatal) throw e;
      await sleep(2000 * (i + 1) ** 2);
    }
  }
  throw lastErr;
}

export function writeJsonGz(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj)));
  fs.renameSync(tmp, file);
}

export function readJsonGz(file, fallback = null) {
  try {
    return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  } catch {
    return fallback;
  }
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, obj, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, pretty ? 2 : 0));
}

export function slugify(s, max = 60) {
  const out = String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (out.length <= max) return out || 'item';
  return out.slice(0, max).replace(/-[^-]*$/, '') || out.slice(0, max);
}

export function ymd(d) {
  // Accepts YYYYMMDD, ISO strings, MM/DD/YYYY. Returns YYYY-MM-DD or ''.
  if (!d) return '';
  const s = String(d).trim();
  let m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return '';
}

const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
// Agency data is often ALL CAPS. Convert shouting text to sentence case, leaving mixed-case text alone.
export function tidyCase(s, mode = 'sentence') {
  if (!s) return '';
  s = String(s).replace(/\s+/g, ' ').trim();
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (!letters || letters !== letters.toUpperCase()) return s;
  if (mode === 'title') {
    return s
      .toLowerCase()
      .split(' ')
      .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/^([^a-z]*)([a-z])/, (_, p, c) => p + c.toUpperCase())))
      .join(' ');
  }
  const lower = s.toLowerCase();
  return lower.replace(/(^\s*[^a-z]*[a-z])|([.!?]\s+[^a-z]*[a-z])/g, (m) => m.toUpperCase());
}

export function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- UPC handling ----------
// Agency text lists UPCs in many shapes: "UPC 78742-11213", "0 12345 67890 5", "UPC: 012345678905".
// We reduce every UPC/EAN to a "core" (manufacturer + item digits) so partial and full codes match.
export function upcCores(digits) {
  const d = String(digits).replace(/\D/g, '');
  const out = new Set();
  if (d.length === 13) {
    // EAN-13. If it starts with 0 it is a UPC-A with a leading zero.
    out.add(d.slice(2, 12));
    out.add(d.slice(1, 12));
    out.add(d.slice(0, 12));
  } else if (d.length === 12) {
    out.add(d.slice(1, 11)); // drop number system + check digit
  } else if (d.length === 11) {
    out.add(d.slice(1, 11)); // missing check digit
    out.add(d.slice(0, 10)); // missing number system digit
  } else if (d.length === 10) {
    out.add(d);
  } else if (d.length === 14) {
    out.add(d.slice(3, 13)); // GTIN-14
  } else if (d.length === 8) {
    out.add('e' + d); // EAN-8/UPC-E kept exact
  }
  return [...out];
}

export function extractUpcs(text) {
  if (!text) return [];
  const found = new Set();
  const s = String(text);
  // Look for digit runs (allowing spaces/dashes) after a UPC/EAN/GTIN/barcode label.
  const re = /(?:UPC|U\.P\.C\.|EAN|GTIN|bar\s*code)[^0-9]{0,25}((?:\d[\d\s-]{6,20}\d)(?:\s*(?:,|and|&|\/|;)\s*\d[\d\s-]{6,20}\d)*)/gi;
  let m;
  while ((m = re.exec(s))) {
    for (const part of m[1].split(/,|and|&|\/|;/i)) {
      const d = part.replace(/\D/g, '');
      if (d.length >= 10 && d.length <= 14) found.add(d);
    }
  }
  return [...found];
}

export function log(...a) {
  console.log(new Date().toISOString().slice(11, 19), ...a);
}
