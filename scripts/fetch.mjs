// Daily data refresh. Pulls each source; on failure keeps the last good data and records the error.
// Output: data/cache/<source>.json.gz (normalized records) and data/cache/status.json.
import path from 'node:path';
import { CACHE_DIR, readJson, writeJson, writeJsonGz, log } from './lib/util.mjs';
import { fetchCpsc } from './sources/cpsc.mjs';
import { fetchFdaKind } from './sources/fda.mjs';
import { fetchNhtsa } from './sources/nhtsa.mjs';

const statusFile = path.join(CACHE_DIR, 'status.json');
const status = readJson(statusFile, { sources: {} });
const now = new Date();
// Full FDA re-pull on Sundays (picks up status changes on older recalls), or when FULL=1.
const full = process.env.FULL === '1' || now.getUTCDay() === 0;
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;

const jobs = {
  cpsc: () => fetchCpsc(),
  'fda-food': () => fetchFdaKind('food', { full }),
  'fda-drug': () => fetchFdaKind('drug', { full }),
  'fda-device': () => fetchFdaKind('device', { full }),
  nhtsa: () => fetchNhtsa(),
};

for (const [name, job] of Object.entries(jobs)) {
  if (only && !only.includes(name)) continue;
  const s = (status.sources[name] ||= {});
  s.lastAttempt = now.toISOString();
  try {
    const recs = await job();
    writeJsonGz(path.join(CACHE_DIR, `${name}.json.gz`), recs);
    s.ok = true;
    s.lastSuccess = new Date().toISOString();
    s.count = recs.length;
    delete s.error;
    log(`${name}: ok (${recs.length})`);
  } catch (e) {
    s.ok = false;
    s.error = String(e.message || e).slice(0, 300);
    log(`${name}: FAILED, keeping last good data. ${s.error}`);
  }
}
status.lastRun = now.toISOString();
writeJson(statusFile, status, true);
