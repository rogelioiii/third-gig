// Third Gig tablet: this service worker makes the app work offline and acts as the
// "laptop server" on the tablet, answering the same /api, /audio and /video requests
// from songs stored on the tablet (IndexedDB).
const VERSION = 'thirdgig-tablet-v14';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'static/style.css', 'static/app.js', 'static/gig.js',
  'static/tablet.js', 'static/pitch-worklet.js', 'static/logo.svg',
  'static/fonts/inter-latin-wght-normal.woff2', 'static/fonts/inter-latin-ext-wght-normal.woff2',
  'static/fonts/jetbrains-mono-latin-wght-normal.woff2', 'static/fonts/jetbrains-mono-latin-ext-wght-normal.woff2',
  'static/fonts/iosevka-latin-400-normal.woff2', 'static/fonts/iosevka-latin-700-normal.woff2', 'static/fonts/inter-tight-latin-wght-normal.woff2', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* ---------- storage (same database the page uses for imports) ---------- */
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('thirdgig', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('files', mode), st = t.objectStore('files');
    let out; Promise.resolve(fn(st)).then(v => out = v);
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const getFile = key => tx('readonly', st => req(st.get(key)));
const putFile = (key, val) => tx('readwrite', st => req(st.put(val, key)));
const delFile = key => tx('readwrite', st => req(st.delete(key)));
const keysWith = prefix => tx('readonly', st => req(st.getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿'))));
async function getJSON(key) { const b = await getFile(key); return b ? JSON.parse(await b.text()) : null; }
const putJSON = (key, obj) => putFile(key, new Blob([JSON.stringify(obj)], { type: 'application/json' }));
async function listJSON(folder) {
  const keys = (await keysWith(folder + '/')).filter(k => k.endsWith('.json') && k.split('/').length === 2);
  return Promise.all(keys.map(getJSON));
}
const slug = t => (String(t).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60)) || 'song';
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

async function trackInfo(id, withAnalysis) {
  const meta = await getJSON(`tracks/${id}/track.json`); if (!meta) return null;
  const vids = (await keysWith(`tracks/${id}/video.`)); meta.video = vids.length ? vids[0].split('/').pop() : null;
  if (withAnalysis) meta.analysis = await getJSON(`tracks/${id}/analysis.json`);
  return meta;
}
const stemsOf = meta => meta.stems || ['vocals', 'guitar', 'band'];
async function hasPitch(id, p) {
  const meta = await getJSON(`tracks/${id}/track.json`); if (!meta) return false;
  for (const n of stemsOf(meta)) if (!(await getFile(`tracks/${id}/${n}.pitch${p > 0 ? '+' : ''}${p}.flac`))) return false;
  return true;
}

async function readiness(songId) {
  const song = await getJSON(`songs/${slug(songId)}.json`);
  if (!song) return { id: songId, name: songId, ready: false, problems: ['song is not on this tablet'], fixable: false };
  const st = song.settings || {}, problems = []; let blocking = false;
  if (song.track_id) {
    const meta = await getJSON(`tracks/${song.track_id}/track.json`);
    if (!meta) { problems.push('backtrack is not on this tablet'); blocking = true; }
    else {
      for (const n of stemsOf(meta)) if (!(await getFile(`tracks/${song.track_id}/${n}.flac`))) { problems.push('backtrack files are missing'); blocking = true; break; }
      const p = +st.pitch || 0;
      if (p && !(await hasPitch(song.track_id, p))) problems.push(`key ${p > 0 ? '+' : ''}${p} will use the rougher live key change`);
      if (!(await getFile(`tracks/${song.track_id}/analysis.json`))) problems.push('no tempo / count-in info');
      if (!(await keysWith(`tracks/${song.track_id}/video.`)).length) problems.push('no video (music still plays)');
    }
  }
  if (song.sheet_id && !(await getFile(`sheets/${slug(song.sheet_id)}.json`))) { problems.push('chords are missing'); blocking = true; }
  return { id: song.id, name: song.name, ready: !blocking, problems, fixable: false };
}

async function rangeResponse(request, blob, type) {
  const size = blob.size, range = request.headers.get('Range');
  if (!range) return new Response(blob, { headers: { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' } });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : size - 1;
  if (!m[1] && m[2]) { start = size - +m[2]; end = size - 1; }
  end = Math.min(end, size - 1);
  return new Response(blob.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' } });
}

async function api(request, url) {
  const path = url.pathname.replace(/^.*?\/(api|audio|video)\//, '/$1/'), method = request.method;
  const body = async () => { try { return await request.json(); } catch (e) { return {}; } };
  let m;
  if (path === '/api/version') return json({ version: 7, tablet: true });
  // songs
  if (path === '/api/songs' && method === 'GET') return json((await listJSON('songs')).sort((a, b) => a.name.localeCompare(b.name)));
  if (path === '/api/songs' && method === 'POST') { const s = await body(); if (!s.name) return json({ error: 'Give the song a name.' }, 400); s.id = slug(s.id || s.name); await putJSON(`songs/${s.id}.json`, s); return json(s); }
  if ((m = path.match(/^\/api\/songs\/([^/]+)$/)) && method === 'DELETE') { await delFile(`songs/${slug(m[1])}.json`); return json({ ok: true }); }
  // tracks
  if (path === '/api/tracks' && method === 'GET') {
    const keys = (await keysWith('tracks/')).filter(k => k.endsWith('/track.json'));
    const out = (await Promise.all(keys.map(k => trackInfo(k.split('/')[1], false)))).filter(Boolean);
    return json(out.sort((a, b) => a.title.localeCompare(b.title)));
  }
  if ((m = path.match(/^\/api\/tracks\/([a-f0-9]+)$/))) {
    if (method === 'DELETE') { for (const k of await keysWith(`tracks/${m[1]}/`)) await delFile(k); return json({ ok: true }); }
    const t = await trackInfo(m[1], true); return t ? json(t) : json({ error: 'not found' }, 404);
  }
  if ((m = path.match(/^\/api\/tracks\/([a-f0-9]+)\/pitch$/))) {
    const p = +(await body()).semitones || 0;
    return json({ job_id: !p || (await hasPitch(m[1], p)) ? 'ok' : 'live' });
  }
  if ((m = path.match(/^\/api\/jobs\/(.+)$/))) {
    if (m[1] === 'live') return json({ status: 'done', live: true, message: 'Using the live key change (a bit rougher). For best sound, set this key on the laptop and send the song again.' });
    return json({ status: 'done', message: '' });
  }
  // chords
  if (path === '/api/sheets' && method === 'GET') return json((await listJSON('sheets')).map(s => ({ id: s.id, title: s.title, artist: s.artist, transpose: s.transpose, track_id: s.track_id })).sort((a, b) => (a.title || '').localeCompare(b.title || '')));
  if (path === '/api/sheets' && method === 'POST') { const s = await body(); if (!s.text) return json({ error: 'Nothing to save.' }, 400); s.id = slug(s.id || `${s.artist || ''} ${s.title || ''}`); await putJSON(`sheets/${s.id}.json`, s); return json(s); }
  if ((m = path.match(/^\/api\/sheets\/([^/]+)$/))) {
    if (method === 'DELETE') { await delFile(`sheets/${slug(m[1])}.json`); return json({ ok: true }); }
    const s = await getJSON(`sheets/${slug(m[1])}.json`); return s ? json(s) : json({ error: 'not found' }, 404);
  }
  // set lists
  if (path === '/api/setlists' && method === 'GET') return json((await listJSON('setlists')).sort((a, b) => a.name.localeCompare(b.name)));
  if (path === '/api/setlists' && method === 'POST') { const s = await body(); if (!s.name) return json({ error: 'Give the set list a name.' }, 400); s.id = slug(s.id || s.name); s.songs = (s.songs || []).map(slug); await putJSON(`setlists/${s.id}.json`, s); return json(s); }
  if ((m = path.match(/^\/api\/setlists\/([^/]+)\/check$/))) {
    const sl = await getJSON(`setlists/${slug(m[1])}.json`); if (!sl) return json({ error: 'not found' }, 404);
    return json(await Promise.all(sl.songs.map(readiness)));
  }
  if ((m = path.match(/^\/api\/setlists\/([^/]+)$/)) && method === 'DELETE') { await delFile(`setlists/${slug(m[1])}.json`); return json({ ok: true }); }
  // media
  if ((m = path.match(/^\/audio\/([a-f0-9]+)\/([a-z]+)\.flac$/))) {
    const p = +url.searchParams.get('pitch') || 0;
    const blob = (p && await getFile(`tracks/${m[1]}/${m[2]}.pitch${p > 0 ? '+' : ''}${p}.flac`)) || await getFile(`tracks/${m[1]}/${m[2]}.flac`);
    return blob ? new Response(blob, { headers: { 'Content-Type': 'audio/flac' } }) : new Response('missing', { status: 404 });
  }
  if ((m = path.match(/^\/video\/([a-f0-9]+)\/(video\.[a-z0-9]+)$/))) {
    const blob = await getFile(`tracks/${m[1]}/${m[2]}`);
    return blob ? rangeResponse(request, blob, m[2].endsWith('.webm') ? 'video/webm' : 'video/mp4') : new Response('missing', { status: 404 });
  }
  return json({ error: 'That only works on the laptop.' }, 404);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (/\/(api|audio|video)\//.test(url.pathname)) { e.respondWith(api(e.request, url).catch(err => json({ error: String(err) }, 500))); return; }
  if (e.request.method !== 'GET') return;
  // app files: offline first, refreshed in the background
  e.respondWith(caches.open(VERSION).then(async c => {
    const key = e.request.mode === 'navigate' ? new URL('index.html', self.registration.scope).href : e.request;
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok && e.request.mode !== 'navigate') c.put(e.request, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response('Offline', { status: 503 });
  }));
});
