// Barcode + VIN scanner. Everything happens on this one screen: no route changes while the camera is live
// (iPhone home-screen apps re-ask for camera permission on navigation).
import { lookupUpc, rowHtml, esc } from './lib/search.js';
import { initSaved } from './lib/saved.js';

const $ = (s) => document.querySelector(s);
const video = $('#cam');
const sheet = $('#sheet');
const hint = $('#hint');
const frame = $('#frame');
const camoff = $('#camoff');
const view = $('#main');
const setOff = (off) => { camoff.hidden = !off; view.classList.toggle('off', off); };
const torchBtn = $('#torch');
const photoInput = $('#photo');

const FORMATS = {
  upc: ['ean_13', 'upc_a', 'upc_e', 'ean_8'],
  vin: ['code_39', 'code_128', 'data_matrix', 'qr_code'],
};
let mode = new URLSearchParams(location.search).get('mode') === 'vin' ? 'vin' : 'upc';
let stream = null;
let detector = null;
let DetectorClass = null;
let nativeFormats = null;
let scanning = false;
let busy = false;
let timer = null;

const ICON_WARN = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#B3261E" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg>';
const ICON_NOSE = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0F2436" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';

async function getDetectorClass() {
  if (DetectorClass) return DetectorClass;
  if ('BarcodeDetector' in window) {
    try {
      const fmts = await window.BarcodeDetector.getSupportedFormats();
      if (fmts.includes('ean_13') && fmts.includes('code_39')) {
        // Some browsers list formats but fail on detect() ("service unavailable"). Probe once before trusting it.
        const probe = document.createElement('canvas');
        probe.width = probe.height = 8;
        await new window.BarcodeDetector({ formats: ['ean_13'] }).detect(probe);
        nativeFormats = fmts;
        return (DetectorClass = window.BarcodeDetector);
      }
    } catch {}
  }
  // iPhone Safari has no native BarcodeDetector: load the ZXing WebAssembly polyfill from our own server.
  const mod = await import('barcode-detector/ponyfill');
  mod.prepareZXingModule({
    overrides: { locateFile: (p, prefix) => (p.endsWith('.wasm') ? '/assets/zxing_reader.wasm' : prefix + p) },
  });
  return (DetectorClass = mod.BarcodeDetector);
}

async function makeDetector() {
  const C = await getDetectorClass();
  const formats = nativeFormats ? FORMATS[mode].filter((f) => nativeFormats.includes(f)) : FORMATS[mode];
  detector = new C({ formats });
}

function setMode(m) {
  mode = m;
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  frame.classList.toggle('vin', m === 'vin');
  hint.textContent = m === 'vin' ? 'Point at the VIN barcode on the door jamb or windshield' : 'Hold the barcode inside the frame';
  showIdle();
  makeDetector().catch(() => {});
  resume();
}

function showIdle() {
  if (mode === 'vin') {
    sheet.innerHTML = `
      <form class="manual" id="vinform"><label class="sr" for="vin">Type a VIN</label>
      <input id="vin" name="vin" maxlength="17" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Or type the 17-character VIN">
      <button class="btn btn-navy" type="submit">Check</button></form>
      <button class="btn btn-ghost btn-block" type="button" data-photo>Camera acting up? Take a photo instead</button>`;
    $('#vinform').addEventListener('submit', (e) => { e.preventDefault(); handleVin($('#vin').value); });
  } else {
    sheet.innerHTML = `
      <form class="manual" id="upcform"><label class="sr" for="upc">Type the barcode number</label>
      <input id="upc" class="num" name="upc" inputmode="numeric" autocomplete="off" placeholder="Or type the barcode number">
      <button class="btn btn-navy" type="submit">Check</button></form>
      <button class="btn btn-ghost btn-block" type="button" data-photo>Camera acting up? Take a photo instead</button>`;
    $('#upcform').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#upc').value.replace(/\D/g, ''); if (v.length >= 8) handleUpc(v); });
  }
}

sheet.addEventListener('click', (e) => {
  if (e.target.closest('[data-photo]')) photoInput.click();
  if (e.target.closest('[data-again]')) { showIdle(); resume(); }
});

async function startCamera() {
  if (stream) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setOff(true);
    camoff.querySelector('p').textContent = "This browser can't open the camera here. Take a photo of the barcode or type the number below.";
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    video.srcObject = stream;
    await video.play();
    setOff(false);
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities?.() || {};
    torchBtn.hidden = !caps.torch;
    resume();
  } catch (err) {
    setOff(true);
    camoff.querySelector('p').textContent =
      err && err.name === 'NotAllowedError'
        ? 'Camera access is off. Allow the camera in your browser settings, or take a photo of the barcode instead.'
        : "The camera didn't start. Take a photo of the barcode instead, or type the number below.";
  }
}

function stopCamera() {
  scanning = false;
  clearTimeout(timer);
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = null;
  video.srcObject = null;
}

function resume() {
  if (!stream) return;
  scanning = true;
  loop();
}

async function loop() {
  clearTimeout(timer);
  if (!scanning || busy) return;
  if (video.readyState >= 2 && detector) {
    busy = true;
    try {
      const codes = await detector.detect(video);
      if (codes.length && scanning) handleCodes(codes);
    } catch {}
    busy = false;
  } else if (!detector) {
    makeDetector().catch(() => {});
  }
  if (scanning) timer = setTimeout(loop, 180);
}

function handleCodes(codes) {
  if (mode === 'vin') {
    for (const c of codes) {
      const vin = cleanVin(c.rawValue);
      if (vin) { scanning = false; navigator.vibrate?.(60); return handleVin(vin); }
    }
  } else {
    const c = codes.find((x) => /^\d{8,14}$/.test(x.rawValue));
    if (c) { scanning = false; navigator.vibrate?.(60); return handleUpc(c.rawValue); }
  }
}

function cleanVin(raw) {
  let v = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (v.length === 18 && v.startsWith('I')) v = v.slice(1); // import marker some door labels add
  const m = v.match(/[A-HJ-NPR-Z0-9]{17}/);
  return m ? m[0] : null;
}

async function handleUpc(code) {
  scanning = false;
  sheet.innerHTML = `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>Sniffing…</b><span>Barcode ${esc(code)}</span></span></div>`;
  try {
    const hits = await lookupUpc(code);
    if (hits.length) {
      sheet.innerHTML = `
        <div class="sheet-h"><span class="sheet-ic hit">${ICON_WARN}</span><span><b>The hound found a match</b><span>Barcode ${esc(code)} appears in ${hits.length === 1 ? 'a recall' : `${hits.length} recalls`}</span></span></div>
        ${hits.length === 1 ? `<a class="btn btn-navy btn-block" href="${esc(hits[0].path)}">See the recall</a>` : ''}
        <ul class="list">${hits.slice(0, 8).map(rowHtml).join('')}</ul>
        <p>Check the lot number, size and dates on the recall page against your package. A recall can cover only some lots.</p>
        <button class="btn btn-ghost btn-block" type="button" data-again>Scan another</button>`;
    } else {
      sheet.innerHTML = `
        <div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>No recall lists this barcode</b><span>Barcode ${esc(code)}</span></span></div>
        <p>Many recall notices don't include barcodes. Search by the product name, model number or lot number too.</p>
        <form class="manual" action="/search/" method="get"><label class="sr" for="byname">Search by name</label><input id="byname" class="num" name="q" placeholder="Product name or model"><button class="btn btn-navy" type="submit">Search</button></form>
        <p>Official lists: <a href="https://www.cpsc.gov/Recalls">CPSC</a> · <a href="https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts">FDA</a> · <a href="https://www.fsis.usda.gov/recalls">USDA</a> · <a href="https://www.nhtsa.gov/recalls">NHTSA</a></p>
        <button class="btn btn-ghost btn-block" type="button" data-again>Scan another</button>`;
    }
  } catch {
    sheet.innerHTML = `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>Couldn't check right now</b><span>Barcode ${esc(code)}</span></span></div><p>Check your connection and try again.</p><button class="btn btn-ghost btn-block" type="button" data-again>Try again</button>`;
  }
}

async function handleVin(input) {
  const vin = cleanVin(input);
  if (!vin) {
    sheet.querySelector('#vin')?.setAttribute('aria-invalid', 'true');
    const p = document.createElement('p');
    p.textContent = 'A VIN has 17 letters and numbers, and never uses I, O or Q.';
    sheet.appendChild(p);
    return;
  }
  scanning = false;
  sheet.innerHTML = `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>Sniffing…</b><span>VIN ${esc(vin)}</span></span></div>`;
  try {
    const dec = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`).then((r) => r.json());
    const v = dec.Results?.[0] || {};
    if (!v.Make || !v.ModelYear) throw Object.assign(new Error('decode'), { decode: true });
    await showVehicle({ year: v.ModelYear, make: v.Make, model: v.Model, vin });
  } catch (e) {
    sheet.innerHTML = `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>${e.decode ? "Couldn't read that VIN" : "Couldn't check right now"}</b><span>VIN ${esc(vin)}</span></span></div>
      <p>${e.decode ? 'NHTSA could not decode this VIN. Check the 17 characters and try again.' : 'Check your connection and try again.'}</p>
      <p>You can also check at <a href="https://www.nhtsa.gov/recalls">NHTSA's recall lookup</a>.</p>
      <button class="btn btn-ghost btn-block" type="button" data-again>Try again</button>`;
  }
}

// NHTSA's recallsByVehicle dates are DD/MM/YYYY.
const nDate = (s) => {
  const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
};
const fmtD = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const tc = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

async function showVehicle({ year, make, model, vin }) {
  const name = `${year} ${tc(make)} ${model || ''}`.trim();
  const r = await fetch(
    `https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model || '')}&modelYear=${encodeURIComponent(year)}`,
  ).then((x) => x.json());
  const list = (r.results || []).sort((a, b) => nDate(b.ReportReceivedDate).localeCompare(nDate(a.ReportReceivedDate)));
  const save = esc(JSON.stringify({ type: 'car', year: String(year), make: tc(make), model: model || '' }));
  const rows = list
    .map((x) => {
      const camp = x.NHTSACampaignNumber;
      const yy = parseInt(camp.slice(0, 2), 10);
      const href = yy >= 10 && yy < 80 ? `/recall/nhtsa-${camp}/` : `https://www.nhtsa.gov/recalls?nhtsaId=${camp}`;
      const comp = tc(String(x.Component || '').split(':').join(', '));
      const badge = x.parkIt ? 'DO NOT DRIVE' : x.parkOutSide ? 'PARK OUTSIDE' : 'RECALLED';
      return `<li><a class="row" href="${esc(href)}"><span class="badge b-1">${badge}</span><span class="row-t"><b>${esc(comp)}</b><span>NHTSA campaign ${esc(camp)}</span><small>Reported ${esc(fmtD(nDate(x.ReportReceivedDate)))}</small></span></a></li>`;
    })
    .join('');
  sheet.innerHTML = list.length
    ? `<div class="sheet-h"><span class="sheet-ic hit">${ICON_WARN}</span><span><b>The hound found ${list.length} recall${list.length === 1 ? '' : 's'}</b><span>${esc(name)}${vin ? ` · VIN ${esc(vin)}` : ''}</span></span></div>
       <ul class="list">${rows}</ul>
       <p>These recalls cover this model year. To see whether this exact car still needs a repair, enter the VIN at <a href="https://www.nhtsa.gov/recalls">NHTSA's VIN lookup</a> or call a dealer.</p>
       <button class="btn btn-ghost btn-block" type="button" data-save='${save}'><span data-label>Save to My stuff</span></button>
       <button class="btn btn-ghost btn-block" type="button" data-again>Scan another</button>`
    : `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>No recalls found for this model year</b><span>${esc(name)}${vin ? ` · VIN ${esc(vin)}` : ''}</span></span></div>
       <p>NHTSA's list shows no recalls for this make, model and year right now. You can confirm at <a href="https://www.nhtsa.gov/recalls">NHTSA's VIN lookup</a>.</p>
       <button class="btn btn-ghost btn-block" type="button" data-save='${save}'><span data-label>Save to My stuff</span></button>
       <button class="btn btn-ghost btn-block" type="button" data-again>Scan another</button>`;
  initSaved(sheet);
}

// Photo fallback: decode a still image.
photoInput.addEventListener('change', async () => {
  const f = photoInput.files?.[0];
  photoInput.value = '';
  if (!f) return;
  scanning = false;
  sheet.innerHTML = `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>Reading your photo…</b><span>&nbsp;</span></span></div>`;
  try {
    if (!detector) await makeDetector();
    const bmp = await createImageBitmap(f);
    const codes = await detector.detect(bmp);
    if (codes.length) handleCodes(codes);
    if (!codes.length || sheet.textContent.includes('Reading your photo')) throw new Error('none');
  } catch {
    sheet.innerHTML = `<div class="sheet-h"><span class="sheet-ic">${ICON_NOSE}</span><span><b>No barcode found in that photo</b><span>Try again closer, with good light</span></span></div>
      <button class="btn btn-navy btn-block" type="button" data-photo>Take another photo</button>
      <button class="btn btn-ghost btn-block" type="button" data-again>Back to the camera</button>`;
  }
});

torchBtn.addEventListener('click', async () => {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  const on = torchBtn.getAttribute('aria-pressed') !== 'true';
  try { await track.applyConstraints({ advanced: [{ torch: on }] }); torchBtn.setAttribute('aria-pressed', String(on)); } catch {}
});

for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));
$('#camstart')?.addEventListener('click', startCamera);
$('#close').addEventListener('click', (e) => {
  if (history.length > 1 && document.referrer.startsWith(location.origin)) { e.preventDefault(); stopCamera(); history.back(); }
});

// Release the camera when the app is hidden; restart when it comes back (helps with iPhone camera freezes).
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
  else startCamera();
});
addEventListener('pagehide', stopCamera);

setMode(mode);
const qp = new URLSearchParams(location.search);
if (qp.get('make') && qp.get('year')) {
  setMode('vin');
  showVehicle({ year: qp.get('year'), make: qp.get('make'), model: qp.get('model') || '' }).catch(() => {});
}
startCamera();
