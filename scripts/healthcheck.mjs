// Daily health check. Prints exactly "All clear: site is up and working" when everything passes,
// otherwise one line per problem. Exit code 0 = all clear, 1 = problems.
import tls from 'node:tls';
import cfg from './site.config.mjs';

const ORIGIN = process.env.SITE_ORIGIN || cfg.origin;
const problems = [];
const MAX_AGE_DAYS = 3;

async function get(path, { json = false } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const res = await fetch(ORIGIN + path, { signal: ctl.signal, headers: { 'User-Agent': 'RecallBeagle-healthcheck/1.0', 'Cache-Control': 'no-cache' } });
    const body = json ? await res.json().catch(() => null) : await res.text();
    return { status: res.status, body };
  } catch (e) {
    return { status: 0, body: null, error: e.name === 'AbortError' ? 'timed out' : e.message };
  } finally {
    clearTimeout(t);
  }
}

const ageDays = (iso) => (Date.now() - new Date(iso).getTime()) / 864e5;

// 1. Home page
const home = await get('/');
if (home.status !== 200 || !String(home.body).includes('Let the beagle sniff')) problems.push(`Home page is down (${home.status || home.error}).`);

// 2. Status + data freshness
const st = await get('/status.json', { json: true });
let status = null;
if (st.status !== 200 || !st.body) problems.push(`Status file did not load (${st.status || st.error}).`);
else {
  status = st.body;
  if (ageDays(status.builtAt) > MAX_AGE_DAYS) problems.push(`Site was last rebuilt ${Math.floor(ageDays(status.builtAt))} days ago; the daily refresh may be failing.`);
  const names = { cpsc: 'CPSC', 'fda-food': 'FDA food', 'fda-drug': 'FDA drugs', 'fda-device': 'FDA devices', nhtsa: 'NHTSA' };
  for (const [k, label] of Object.entries(names)) {
    const s = status.sources?.[k];
    if (!s) { problems.push(`${label} data is missing.`); continue; }
    if (!s.lastSuccess || ageDays(s.lastSuccess) > MAX_AGE_DAYS) {
      problems.push(`${label} data is ${s.lastSuccess ? Math.floor(ageDays(s.lastSuccess)) + ' days' : 'too'} old${s.error ? ` (last error: ${s.error})` : ''}.`);
    } else if (s.ok === false) {
      problems.push(`${label} refresh failed on the last run; showing the previous day's data. Error: ${s.error}`);
    }
  }
}

// 3. Search works: the "honda" token resolves to recall documents.
const shard = await get('/data/t/ho.json', { json: true });
const ids = shard.body?.honda;
if (!Array.isArray(ids) || !ids.length) problems.push('Search index is not returning results.');
else {
  const chunk = await get(`/data/d/${Math.floor(ids[0] / 500)}.json`, { json: true });
  const doc = chunk.body?.[ids[0] % 500];
  if (!doc) problems.push('Search results did not load.');
}

// 4. A known recall page
const samplePath = status?.samplePath || '/recall/nhtsa-15V285000/';
const sample = await get(samplePath);
if (sample.status !== 200 || !String(sample.body).includes('Why it was pulled')) problems.push(`Recall page ${samplePath} did not load (${sample.status || sample.error}).`);

// 5. Scanner page and its decoder file
const scan = await get('/scan/');
if (scan.status !== 200) problems.push(`Scanner page did not load (${scan.status || scan.error}).`);
const wasm = await fetch(ORIGIN + '/assets/zxing_reader.wasm', { method: 'HEAD' }).catch(() => null);
if (!wasm || wasm.status !== 200) problems.push('Barcode decoder file (for iPhone scanning) is missing.');

// 6. SSL certificate
if (ORIGIN.startsWith('https://')) {
  const host = new URL(ORIGIN).hostname;
  const cert = await new Promise((resolve) => {
    const sock = tls.connect({ host, port: 443, servername: host, timeout: 15000 }, () => {
      const c = sock.getPeerCertificate();
      resolve({ authorized: sock.authorized, error: sock.authorizationError, validTo: c.valid_to });
      sock.end();
    });
    sock.on('error', (e) => resolve({ authorized: false, error: e.message }));
    sock.on('timeout', () => { sock.destroy(); resolve({ authorized: false, error: 'timed out' }); });
  });
  if (!cert.authorized) problems.push(`SSL certificate is not valid (${cert.error}).`);
  else {
    const days = (new Date(cert.validTo).getTime() - Date.now()) / 864e5;
    if (days < 10) problems.push(`SSL certificate expires in ${Math.max(0, Math.floor(days))} days (${cert.validTo}).`);
  }
}

if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log('All clear: site is up and working');
