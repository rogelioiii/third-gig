// Third Gig tablet: start-up, importing song packages (.thirdgig) and managing storage.
// A small "loading" note (in index.html) stays on screen until the app is ready, and shows any problem.
function bootNote(msg) { const el = document.getElementById('boot'); if (el) el.querySelector('p').innerHTML = msg; }
window.addEventListener('error', e => bootNote('Something went wrong: ' + (e.message || 'a file did not load') +
  '<br><br>Try closing this page and opening the link again in <b>Chrome</b> (Android) or <b>Safari</b> (iPad/iPhone).'));
(async function boot() {
  try {
    if (!('serviceWorker' in navigator) || !window.indexedDB) {
      bootNote('This browser can\'t run Third Gig. Please open this link in <b>Chrome</b> (Android) or <b>Safari</b> (iPad/iPhone).');
      return;
    }
    const reg = await navigator.serviceWorker.register('sw.js');
    if (!navigator.serviceWorker.controller) {   // first visit: wait until the offline helper takes over this page
      bootNote('Setting up Third Gig for offline use…');
      await new Promise(res => {
        navigator.serviceWorker.addEventListener('controllerchange', res, { once: true });
        setTimeout(res, 10000);
      });
      if (!navigator.serviceWorker.controller) {
        if (!sessionStorage.getItem('tg-reloaded')) { sessionStorage.setItem('tg-reloaded', '1'); location.reload(); return; }
        bootNote('Third Gig could not finish setting up. Check the internet connection, then reload this page.<br><br>' +
          'If it still doesn\'t work, open the link in <b>Chrome</b> (Android) or <b>Safari</b> (iPad/iPhone).');
        return;
      }
    }
    reg.update().catch(() => {});
    for (const src of ['static/app.js', 'static/gig.js']) {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src + ' did not load')); document.body.appendChild(s); });
    }
    tabletSetup();
    document.getElementById('boot')?.remove();
    showInstallHint();
  } catch (err) {
    bootNote('Third Gig could not start: ' + err.message + '<br><br>Check the internet connection and reload. ' +
      'If it still doesn\'t work, open the link in <b>Chrome</b> (Android) or <b>Safari</b> (iPad/iPhone).');
  }
})();

/* ---------- storage (shared with the service worker) ---------- */
function tgDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('thirdgig', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tgPut(key, blob) {
  const d = await tgDb();
  await new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(blob, key); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('storage full?')); });
}
async function tgAll(fn) {
  const d = await tgDb();
  return new Promise((res, rej) => {
    const t = d.transaction('files', 'readonly'), out = [];
    t.objectStore('files').openCursor().onsuccess = e => { const c = e.target.result; if (c) { out.push(fn(c.key, c.value)); c.continue(); } };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
  });
}
async function tgHas(key) {
  const d = await tgDb();
  return new Promise(res => { const r = d.transaction('files').objectStore('files').count(key); r.onsuccess = () => res(r.result > 0); r.onerror = () => res(false); });
}
async function tgDelete(keys) {
  const d = await tgDb();
  await new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'); for (const k of keys) t.objectStore('files').delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); });
}

/* ---------- reading a .thirdgig file (a zip) without loading it all into memory ---------- */
async function readZip(file) {
  const tailLen = Math.min(file.size, 65557 + 20);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('this file is not a Third Gig package');
  let count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff || count === 0xffff) {   // large (zip64) package
    const loc = eocd - 20; const z64Off = Number(tail.getBigUint64(loc + 8, true));
    const z = new DataView(await file.slice(z64Off, z64Off + 56).arrayBuffer());
    count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
  }
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder(), entries = [];
  for (let p = 0, i = 0; i < count; i++) {
    const method = cd.getUint16(p + 10, true); let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
    const nlen = cd.getUint16(p + 28, true), elen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
    let off = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    for (let e = p + 46 + nlen; e < p + 46 + nlen + elen;) {   // zip64 sizes / offset
      const id = cd.getUint16(e, true), sz = cd.getUint16(e + 2, true);
      if (id === 1) { let q = e + 4; if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; } if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; } if (off === 0xffffffff) off = Number(cd.getBigUint64(q, true)); }
      e += 4 + sz;
    }
    entries.push({ name, method, csize, usize, off });
    p += 46 + nlen + elen + clen;
  }
  const blobOf = async en => {
    const h = new DataView(await file.slice(en.off, en.off + 30).arrayBuffer());
    const start = en.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const raw = file.slice(start, start + en.csize);
    if (en.method === 0) return raw;
    if (en.method === 8) return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    throw new Error('unsupported package format');
  };
  return { entries, blobOf };
}

const TYPES = { flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm', json: 'application/json' };

async function importPackage(file) {
  const st = $('importStatus');
  try {
    say('importStatus', 'Opening ' + file.name + '…');
    const zip = await readZip(file);
    const me = zip.entries.find(e => e.name === 'manifest.json');
    if (!me) throw new Error('this file is not a Third Gig package');
    const manifest = JSON.parse(await (await zip.blobOf(me)).text());
    if (manifest.format !== 'thirdgig-package') throw new Error('this file is not a Third Gig package');
    const songsIn = manifest.songs || [], setsIn = manifest.setlists || [];
    const conflicts = [];
    for (const s of songsIn) if (await tgHas(`songs/${s.id}.json`)) conflicts.push(s.name);
    for (const s of setsIn) if (await tgHas(`setlists/${s.id}.json`)) conflicts.push('set list ' + s.name);
    let replace = false;
    if (conflicts.length) {
      replace = confirm(`This package has ${songsIn.length} song(s)${setsIn.length ? ' and ' + setsIn.length + ' set list(s)' : ''}.\n\n` +
        `You already have: ${conflicts.slice(0, 8).join(', ')}${conflicts.length > 8 ? '…' : ''}.\n\n` +
        'Replace them with the laptop\'s versions? Any changes you made to them on this tablet will be lost.\n\n' +
        'OK = replace.   Cancel = keep the tablet\'s versions (only add what is new).');
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const files = zip.entries.filter(e => e.name !== 'manifest.json' && !e.name.endsWith('/'));
    let done = 0, skipped = 0;
    for (const en of files) {
      const isSetting = /^(songs|setlists|sheets)\//.test(en.name);
      const exists = await tgHas(en.name);
      // keep the tablet's versions unless asked to replace; big audio/video files that are already here are reused
      if (exists && (!replace || !isSetting) && (!replace || /\.(flac|mp4|webm)$/.test(en.name))) { skipped++; continue; }
      const ext = en.name.split('.').pop();
      const blob = await zip.blobOf(en);
      await tgPut(en.name, new Blob([blob], { type: TYPES[ext] || 'application/octet-stream' }));
      done++;
      say('importStatus', `Importing… ${Math.round(100 * done / files.length)}%`);
    }
    say('importStatus', `Done! Imported ${songsIn.length} song(s)${setsIn.length ? ' and ' + setsIn.length + ' set list(s)' : ''}.` + (skipped ? ` (${skipped} files were already here.)` : ''));
    await loadSongs(); loadTrackList(); loadSheetList(); drawStorage();
  } catch (e) {
    say('importStatus', 'Import failed: ' + (e.name === 'QuotaExceededError' ? 'the tablet is out of space for Third Gig. Remove some songs below, or import without video.' : e.message), true);
  }
}

async function drawStorage() {
  const box = $('storageList'); if (!box) return;
  const sizes = {}; let total = 0;
  await tgAll((k, v) => { const sz = v && v.size || 0; total += sz; const m = k.match(/^tracks\/([^/]+)\//); if (m) sizes[m[1]] = (sizes[m[1]] || 0) + sz; });
  const list = await api('/api/songs');
  box.innerHTML = '';
  for (const s of list) {
    const li = document.createElement('li');
    const mb = s.track_id && sizes[s.track_id] ? Math.round(sizes[s.track_id] / 1e6) + ' MB' : 'chords only';
    li.append(`${s.name}  `, Object.assign(document.createElement('small'), { textContent: mb + '  ' }));
    const b = document.createElement('button'); b.className = 'danger small'; b.textContent = 'Remove';
    b.onclick = async () => {
      if (!confirm(`Remove "${s.name}" from this tablet? (It stays on your laptop.)`)) return;
      const keys = [`songs/${s.id}.json`];
      const others = list.filter(x => x.id !== s.id);
      if (s.track_id && !others.some(x => x.track_id === s.track_id)) await tgAll((k) => { if (k.startsWith(`tracks/${s.track_id}/`)) keys.push(k); });
      if (s.sheet_id && !others.some(x => x.sheet_id === s.sheet_id)) keys.push(`sheets/${s.sheet_id}.json`);
      await tgDelete(keys); await loadSongs(); loadTrackList(); loadSheetList(); drawStorage();
    };
    li.appendChild(b); box.appendChild(li);
  }
  if (!list.length) box.innerHTML = '<li class="muted">No songs on this tablet yet.</li>';
  let free = '';
  if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); free = ` · about ${Math.round((e.quota - e.usage) / 1e9)} GB free for Third Gig`; }
  $('storageInfo').textContent = `Using ${Math.round(total / 1e6)} MB${free}`;
}

function tabletSetup() {
  // Import button in the header and on the welcome page
  const btn = Object.assign(document.createElement('button'), { id: 'importBtn', className: 'hide-stage', textContent: '📥 Import' });
  $('setlistBtn').before(btn);
  const wb = Object.assign(document.createElement('button'), { className: 'secondary', textContent: '📥 Import songs' });
  $('wOpen').after(wb);
  const modal = document.createElement('div');
  modal.className = 'modal'; modal.id = 'importModal'; modal.hidden = true;
  modal.innerHTML = `<div class="modalCard wide">
    <div class="modalHead"><h2>📥 Import songs</h2><button class="secondary" data-close>✕</button></div>
    <ol class="steps">
      <li><b>Over Wi-Fi:</b> on the laptop click <b>🧰 Tools → 📱 Tablet → Start Wi-Fi sharing</b>.
        Scan the QR code with this tablet's camera, then tap a song or set list to download it.</li>
      <li><b>Or by Bluetooth / Nearby Share (Android):</b> on the laptop click <b>Save package file</b>
        and send the <b>.thirdgig</b> file to this tablet.</li>
      <li>Then tap the button below and pick the downloaded <b>.thirdgig</b> file.</li>
    </ol>
    <label class="pickFile">📂 Choose a .thirdgig file<input type="file" id="importFile" accept=".thirdgig,application/zip,application/octet-stream" hidden></label>
    <div class="status" id="importStatus"></div>
    <h3>Songs on this tablet</h3>
    <div class="muted" id="storageInfo"></div>
    <ul class="storageList" id="storageList"></ul>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector('[data-close]').onclick = () => modal.hidden = true;
  const open = () => { $('welcome').hidden = true; modal.hidden = false; drawStorage(); };
  btn.onclick = open; wb.onclick = open;
  $('importFile').onchange = e => { const f = e.target.files[0]; if (f) importPackage(f); e.target.value = ''; };
  // first launch with no songs: point straight to import
  api('/api/songs').then(list => { if (!list.length) $('recentTitle').hidden = true; });
}

/* ---------- "install me" hint while running in a normal browser tab ---------- */
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => {   // Chrome / Samsung Internet: we can show our own Install button
  e.preventDefault(); installEvent = e;
  const b = document.getElementById('installNow'); if (b) b.hidden = false;
});
window.addEventListener('appinstalled', () => document.querySelector('.installHint')?.remove());
function showInstallHint() {
  const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
  if (installed) return;
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const how = ios ? 'In Safari, tap <b>Share</b> → <b>Add to Home Screen</b>.'
    : /SamsungBrowser/.test(ua) ? 'Tap the <b>⬇</b> icon in the address bar, or <b>☰ / ⋮</b> (bottom right) → <b>Add page to</b> → <b>Home screen</b>.'
    : 'Tap <b>⋮</b> (top right) → <b>Install app</b> or <b>Add to Home screen</b>.';
  const box = document.createElement('div');
  box.className = 'installHint';
  box.innerHTML = '<b>Not installed yet.</b> Install Third Gig so your songs work offline:' +
    '<div><button id="installNow" hidden>📲 Install Third Gig</button></div>' +
    '<div class="how">' + how + ' Then open Third Gig from its home screen icon.</div>';
  const card = document.querySelector('#welcome .welcomeCard');
  if (card) card.insertBefore(box, card.querySelector('.heroButtons'));
  const btn = document.getElementById('installNow');
  btn.hidden = !installEvent;
  btn.onclick = async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; btn.hidden = true; };
}
