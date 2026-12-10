const APP_BASE = (document.currentScript && document.currentScript.src) || location.href;
const IS_TABLET = document.body.classList.contains('tablet');
// Third Gig - backtrack + video on the left, chords on the right, "songs" bundle both with settings.
const $ = id => document.getElementById(id);
const api = async (url, opts = {}) => {
  if (opts.json !== undefined) { opts.method = opts.method || 'POST'; opts.headers = { 'Content-Type': 'application/json' }; opts.body = JSON.stringify(opts.json); }
  const r = await fetch(url, opts); const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText); return j;
};
function say(el, msg, err) { $(el).textContent = msg || ''; $(el).className = 'status' + (err ? ' error' : '') + (el === 'status2' ? ' hide-stage' : ''); }
function fmt(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function pollJob(jobId, statusEl) {
  return new Promise(resolve => {
    const check = async () => {
      const s = await api('/api/jobs/' + jobId).catch(() => null);
      if (s) { say(statusEl, s.message, s.status === 'error'); if (s.status !== 'working') return resolve(s); }
      setTimeout(check, 1000);
    };
    check();
  });
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* =====================================================================
   SEARCHABLE DROPDOWN
   ===================================================================== */
function makeCombo(el, placeholder, onPick) {
  el.innerHTML = '<input type="text" autocomplete="off"><ul></ul>';
  const input = el.querySelector('input'), ul = el.querySelector('ul');
  input.placeholder = placeholder;
  let items = [], shown = [], hl = 0, value = '';
  const label = id => (items.find(i => i.id === id) || {}).label || '';
  function draw() {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = items.filter(i => words.every(w => (i.label + ' ' + (i.extra || '')).toLowerCase().includes(w)));
    hl = clamp(hl, 0, Math.max(0, shown.length - 1));
    ul.innerHTML = shown.length ? '' : '<li class="empty">Nothing found</li>';
    shown.forEach((it, k) => {
      const li = document.createElement('li'); li.textContent = it.label;
      if (it.extra) { const s = document.createElement('small'); s.textContent = it.extra; li.appendChild(s); }
      if (k === hl) li.className = 'hl';
      li.onpointerdown = e => { e.preventDefault(); pick(it.id); };
      ul.appendChild(li);
    });
    const h = ul.querySelector('.hl'); if (h) h.scrollIntoView({ block: 'nearest' });
  }
  function pick(id) { value = id; input.value = label(id); el.classList.remove('open'); input.blur(); onPick(id); }
  input.onfocus = () => { hl = Math.max(0, shown.length ? items.findIndex(i => i.id === value) : 0); input.value = ''; el.classList.add('open'); draw(); };
  input.onblur = () => { el.classList.remove('open'); input.value = label(value); };
  input.oninput = () => { hl = 0; draw(); };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown') { hl++; draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hl--; draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { if (shown[hl]) pick(shown[hl].id); e.preventDefault(); }
    else if (e.key === 'Escape') input.blur();
  };
  return {
    setItems(list) { items = list; if (document.activeElement !== input) input.value = label(value); },
    set(id) { value = id || ''; if (document.activeElement !== input) input.value = label(value); },
  };
}

/* =====================================================================
   SETTINGS  (live settings; saved into the open song, and per backtrack / chords)
   ===================================================================== */
const DEFAULT_MIX = { vocals: 0, guitar: 25, drums: 100, bass: 100, other: 100, band: 100, click: 70, master: 90 };
const STEM_LABEL = { vocals: 'Vocals', guitar: 'Guitar', drums: 'Drums', bass: 'Bass', other: 'Keys & other', band: 'Band' };
const DEFAULTS = { mix: DEFAULT_MIX, pitch: 0, linked: true, transpose: 0, flats: false, fontSize: 20,
  autoScroll: false, scrollSpeed: 4, countIn: true, clickOn: false, capo: 0, simplify: false };
let S = structuredClone(DEFAULTS);
let bundle = null;        // the open song
let prefs = Object.assign({ videoOn: true, backtrackOn: true, light: false }, JSON.parse(localStorage.getItem('prefs') || '{}'));

let bundleTimer;
function settingsChanged() {
  if (bundle) { clearTimeout(bundleTimer); bundleTimer = setTimeout(() => { bundle.settings = S; api('/api/songs', { json: bundle }).then(loadSongs).catch(() => {}); }, 700); }
  if (track) localStorage.setItem('track:' + track.id, JSON.stringify({ mix: S.mix, pitch: S.pitch, linked: S.linked, countIn: S.countIn, clickOn: S.clickOn }));
  if (sheet) { Object.assign(sheet, { transpose: S.transpose, flats: S.flats, fontSize: S.fontSize, autoScroll: S.autoScroll, scrollSpeed: S.scrollSpeed, capo: S.capo, simplify: S.simplify }); saveSheetSoon(); }
}
function applySettingsUI() {
  document.querySelectorAll('.mixGrid input').forEach(el => { el.value = S.mix[el.dataset.stem] ?? DEFAULT_MIX[el.dataset.stem]; applySlider(el); });
  $('capoSel').value = String(S.capo || 0);
  $('pitchVal').textContent = S.pitch ? (S.pitch > 0 ? '+' : '') + S.pitch : 'Original';
  $('linked').checked = S.linked; $('countIn').checked = S.countIn; $('clickOn').checked = S.clickOn;
  $('speed').value = S.scrollSpeed; $('speedVal').textContent = S.scrollSpeed;
  $('scrollBtn').textContent = 'Auto-scroll: ' + (S.autoScroll ? 'On' : 'Off');
  $('scrollBtn').classList.toggle('secondary', !S.autoScroll);
  if (sheet) render();
}
function applyPrefs() {
  localStorage.setItem('prefs', JSON.stringify(prefs));
  document.body.classList.toggle('noVideo', !prefs.videoOn);
  document.body.classList.toggle('chordsOnly', !prefs.backtrackOn);
  document.body.classList.toggle('light', !!prefs.light);
  $('themeBtn').textContent = prefs.light ? '🌙 Dark' : '☀️ Light';
  $('videoBtn').textContent = '🎬 Video: ' + (prefs.videoOn ? 'On' : 'Off'); $('videoBtn').classList.toggle('off', !prefs.videoOn);
  $('backBtn').textContent = '🎵 Backtrack: ' + (prefs.backtrackOn ? 'On' : 'Off'); $('backBtn').classList.toggle('off', !prefs.backtrackOn);
  setVideoSource();
  if (!prefs.backtrackOn && playing) stop();
  if (sheet) updateSyncHint();
}
$('themeBtn').onclick = () => { prefs.light = !prefs.light; applyPrefs(); };
$('videoBtn').onclick = () => { prefs.videoOn = !prefs.videoOn; applyPrefs(); };
$('backBtn').onclick = () => { prefs.backtrackOn = !prefs.backtrackOn; applyPrefs(); };

/* =====================================================================
   SONGS (bundles)
   ===================================================================== */
let songs = [];
const songCombo = makeCombo($('songCombo'), '🔎 Search my songs…', id => openBundle(id));
async function loadSongs() {
  songs = await api('/api/songs');
  songCombo.setItems(songs.map(s => ({ id: s.id, label: s.name })));
  songCombo.set(bundle ? bundle.id : '');
}
async function openBundle(id) {
  const b = songs.find(s => s.id === id); if (!b) return;
  stop(); bundle = structuredClone(b);
  S = Object.assign(structuredClone(DEFAULTS), b.settings || {});
  S.mix = Object.assign({}, DEFAULT_MIX, (b.settings || {}).mix || {});
  if (!!b.track_id !== prefs.backtrackOn) { prefs.backtrackOn = !!b.track_id; applyPrefs(); }
  if (b.sheet_id) await openSheet(b.sheet_id).catch(clearSheet); else clearSheet();
  if (b.track_id) await openTrack(b.track_id); else clearTrack();
  applySettingsUI();
}
$('saveSong').onclick = async () => {
  if (!track && !sheet) return say('status', 'Choose a backtrack and/or chords first.', true);
  const def = bundle ? bundle.name : sheet ? sheet.title + (sheet.artist ? ' - ' + sheet.artist : '') : track.title;
  const name = prompt('Name for this song:', def); if (!name || !name.trim()) return;
  const b = { id: bundle && bundle.name === name.trim() ? bundle.id : undefined, name: name.trim(),
    track_id: track && prefs.backtrackOn ? track.id : null, sheet_id: sheet ? sheet.id : null, settings: S };
  try { bundle = await api('/api/songs', { json: b }); await loadSongs(); say('status', 'Saved "' + bundle.name + '". Pick it from the songs list at your gig.'); }
  catch (e) { say('status', e.message, true); }
};
$('delSong').onclick = async () => {
  if (!bundle || !confirm('Delete the song "' + bundle.name + '"? The backtrack and chords stay in your library.')) return;
  await api('/api/songs/' + bundle.id, { method: 'DELETE' }); bundle = null; loadSongs();
};

/* =====================================================================
   BACKTRACK PLAYER
   ===================================================================== */
let ctx, buffers = {}, gains = {}, master, clickGain, bandBus, sources = [], clicks = [];
let track = null, analysis = null, duration = 0, loadToken = 0;
let playing = false, offset = 0, audioWhen = 0, firstBeatWhen = 0;

const trackCombo = makeCombo($('trackCombo'), '🔎 Search backtracks…', id => openTrack(id, true));
async function loadTrackList() {
  const tracks = await api('/api/tracks');
  trackCombo.setItems(tracks.map(t => ({ id: t.id, label: t.title })));
  trackCombo.set(track ? track.id : '');
}

$('make').onclick = async () => {
  const url = $('ytUrl').value.trim(); if (!url) return say('status', 'Paste a YouTube link first.', true);
  $('make').disabled = true;
  try {
    const j = await api('/api/tracks', { json: { url } });
    const s = await pollJob(j.job_id, 'status');
    if (s.status === 'done') { $('ytUrl').value = ''; await loadTrackList(); openTrack(s.track_id, true); }
  } catch (e) { say('status', e.message, true); }
  $('make').disabled = false;
};
$('ytUrl').addEventListener('keydown', e => { if (e.key === 'Enter') $('make').click(); });

$('delTrack').onclick = async () => {
  if (!track || !confirm('Delete the backtrack "' + track.title + '"?')) return;
  await api('/api/tracks/' + track.id, { method: 'DELETE' }); clearTrack(); loadTrackList();
};
function clearTrack() {
  stop(); track = null; analysis = null; buffers = {}; duration = 0; trackCombo.set('');
  setVideoSource(); $('play').disabled = true; $('upgrade').hidden = true;
  ['bpm', 'musicStart', 'barBeat'].forEach(i => $(i).textContent = '–'); $('time').textContent = '0:00 / 0:00';
}
$('upgrade').onclick = async () => {
  $('upgrade').disabled = true;
  const j = await api('/api/tracks/' + track.id + '/upgrade', { method: 'POST' });
  await pollJob(j.job_id, 'status'); $('upgrade').disabled = false; openTrack(track.id);
};

function setVideoSource() {
  const v = $('video');
  const want = prefs.videoOn && prefs.backtrackOn && track && track.video ? `/video/${track.id}/${track.video}` : '';
  if (!want) {
    if (v.getAttribute('src')) { v.pause(); v.removeAttribute('src'); v.load(); }   // frees the video decoder
    $('noVideo').style.display = ''; $('noVideo').textContent = !track ? 'Choose a song or a backtrack above' : 'No video for this song yet';
    return;
  }
  if (v.getAttribute('src') !== want) v.src = want;
  $('noVideo').style.display = 'none';
  syncVideo(true);
}

async function openTrack(id, userPicked) {
  stop(); offset = 0; const token = ++loadToken;
  try { track = await api('/api/tracks/' + id); } catch (e) { return say('status', e.message, true); }
  analysis = track.analysis; trackCombo.set(id);
  if (!bundle) { // remember per-backtrack settings when no song is open
    const mem = JSON.parse(localStorage.getItem('track:' + id) || '{}');
    Object.assign(S, { pitch: 0, linked: true }, mem); S.mix = Object.assign({}, DEFAULT_MIX, mem.mix || {});
  }
  if (!prefs.backtrackOn && userPicked) { prefs.backtrackOn = true; applyPrefs(); }
  setVideoSource();
  const oldSplit = (track.stems || ['band']).includes('band');
  $('upgrade').hidden = !!(track.video && analysis && !oldSplit);
  $('upgrade').textContent = oldSplit ? 'Give drums, bass and keys their own sliders (re-downloads the song, a few minutes)' : 'Add video & tempo to this song';
  $('bpm').textContent = analysis ? Math.round(analysis.bpm) : '–';
  $('musicStart').textContent = analysis ? fmt(analysis.music_start) + '.' + Math.floor((analysis.music_start % 1) * 10) : '–';
  $('barBeat').textContent = '–';
  ctx = ctx || new AudioContext();
  if (!master) {
    master = ctx.createGain(); master.connect(ctx.destination);
    clickGain = ctx.createGain(); clickGain.connect(ctx.destination);
    bandBus = ctx.createGain(); bandBus.connect(master);   // drums + bass + keys go through the Band slider
  }
  const stems = track.stems || ['vocals', 'guitar', 'band'];
  for (const n of stems) if (!gains[n]) { gains[n] = ctx.createGain(); gains[n].connect(BAND_PARTS.includes(n) ? bandBus : master); }
  buildMixer(stems);
  applySettingsUI();
  const ok = await loadAudio(token, S.pitch);
  if (!ok) return;
  if (analysis && analysis.music_start > 1) offset = Math.max(0, analysis.music_start - 0.3);
  syncVideo(true);
  if (!bundle && userPicked) autoOpenLinkedSheet();
}

// decoded audio for the current and the next song (so "Next song" starts instantly)
const audioCache = new Map();
async function decodeTrack(id, stems, pitch) {
  const key = id + '|' + pitch;
  if (!audioCache.has(key)) {
    const p = (async () => {
      const out = {};
      await Promise.all((stems || ['vocals', 'guitar', 'band']).map(async name => {
        const r = await fetch(`/audio/${id}/${name}.flac?pitch=${pitch}`);
        if (!r.ok) throw new Error('audio file missing');
        out[name] = await ctx.decodeAudioData(await r.arrayBuffer());
      }));
      return out;
    })();
    audioCache.set(key, p);
    p.catch(() => audioCache.delete(key));
  }
  const res = await audioCache.get(key);
  while (audioCache.size > (IS_TABLET ? 1 : 2)) audioCache.delete(audioCache.keys().next().value);
  return res;
}

async function loadAudio(token, pitch) {
  $('play').disabled = true;
  let filePitch = pitch, live = 0, note = '';
  if (pitch) {
    const j = await api(`/api/tracks/${track.id}/pitch`, { json: { semitones: pitch } });
    const s = await pollJob(j.job_id, 'status');
    if (s.status !== 'done' || token !== loadToken) return false;
    if (s.live) { filePitch = 0; live = pitch; note = s.message || ''; }  // tablet: key not prepared on the laptop
  }
  say('status', 'Loading audio…');
  let fresh;
  try { fresh = await decodeTrack(track.id, track.stems, filePitch); await setLivePitch(live); }
  catch (e) { say('status', 'Could not load this song: ' + e, true); return false; }
  if (token !== loadToken) return false;
  buffers = fresh; duration = Math.max(...Object.values(buffers).map(b => b.duration));
  say('status', note); $('play').disabled = false;
  return true;
}

// Rough real-time key change (used on the tablet when a key wasn't prepared on the laptop)
let pitchNode = null, pitchModuleLoaded = false;
async function setLivePitch(semitones) {
  if (!master) return;
  if (!semitones) {
    if (pitchNode) { master.disconnect(); pitchNode.disconnect(); master.connect(ctx.destination); pitchNode = null; }
    return;
  }
  if (!pitchModuleLoaded) { await ctx.audioWorklet.addModule(new URL('pitch-worklet.js', APP_BASE).href); pitchModuleLoaded = true; }
  if (!pitchNode) {
    pitchNode = new AudioWorkletNode(ctx, 'pitch-shift', { outputChannelCount: [2] });
    master.disconnect(); master.connect(pitchNode); pitchNode.connect(ctx.destination);
  }
  pitchNode.parameters.get('ratio').value = Math.pow(2, semitones / 12);
}

async function setPitch(p, fromChords) {
  p = clamp(p, -6, 6);
  const d = p - S.pitch; if (!d) return;
  S.pitch = p;
  if (S.linked && !fromChords) S.transpose = wrapT(S.transpose + d);
  applySettingsUI(); settingsChanged();
  if (track) {
    const was = playing, pos = now(); stop(); offset = clamp(pos, 0, duration);
    const ok = await loadAudio(++loadToken, S.pitch);
    if (ok && was) play();
  }
}
$('pitchUp').onclick = () => setPitch(S.pitch + 1);
$('pitchDown').onclick = () => setPitch(S.pitch - 1);
$('linked').onchange = () => { S.linked = $('linked').checked; settingsChanged(); };
$('countIn').onchange = () => { S.countIn = $('countIn').checked; settingsChanged(); };
$('clickOn').onchange = () => { S.clickOn = $('clickOn').checked; settingsChanged(); };

const BAND_PARTS = ['drums', 'bass', 'other'];
function applySlider(el) {
  el.nextElementSibling.textContent = el.value + '%';
  const v = (el.value / 100) ** 2, n = el.dataset.stem;
  if (n === 'band') { if (bandBus) bandBus.gain.value = v; if (gains.band) gains.band.gain.value = v; return; }
  const node = { master, click: clickGain }[n] || gains[n];
  if (node) node.gain.value = v;
}
let mixerStems = ['vocals', 'guitar', 'drums', 'bass', 'other'];
function buildMixer(stems) {
  mixerStems = stems;
  const grid = $('mixGrid'); grid.innerHTML = '';
  const split = BAND_PARTS.some(n => stems.includes(n));
  const rows = split ? ['vocals', 'guitar', 'band', ...BAND_PARTS.filter(n => stems.includes(n)), 'click', 'master'] : [...stems, 'click', 'master'];
  for (const n of rows) {
    const sub = split && BAND_PARTS.includes(n);
    const lab = document.createElement('label'); lab.textContent = (sub ? '↳ ' : '') + (STEM_LABEL[n] || n[0].toUpperCase() + n.slice(1));
    const inp = document.createElement('input'); inp.type = 'range'; inp.min = 0; inp.max = 100; inp.dataset.stem = n;
    const out = document.createElement('output');
    if (sub) [lab, inp, out].forEach(e => e.classList.add('sub'));
    inp.oninput = () => { applySlider(inp); S.mix = Object.assign({}, S.mix, { [n]: +inp.value }); settingsChanged(); };
    grid.append(lab, inp, out);
    inp.value = S.mix[n] ?? DEFAULT_MIX[n] ?? 100; applySlider(inp);
  }
  $('moreMix').hidden = !split;
  $('moreMix').textContent = prefs.moreMix ? 'Fewer sliders ▴' : 'More: drums, bass, keys ▾';
  grid.classList.toggle('more', !!prefs.moreMix);
}
$('moreMix').onclick = () => { prefs.moreMix = !prefs.moreMix; localStorage.setItem('prefs', JSON.stringify(prefs)); buildMixer(mixerStems); };
$('resetMix').onclick = () => { S.mix = structuredClone(DEFAULT_MIX); buildMixer(mixerStems); settingsChanged(); say('status', 'Mixer reset to the starting levels.'); };
buildMixer(['vocals', 'guitar', 'drums', 'bass', 'other']);

const beats = () => (analysis && analysis.beats) || [];
const period = () => analysis ? 60 / analysis.bpm : 0.5;

function playClick(when, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(0.9, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
  o.connect(g); g.connect(clickGain); o.start(when); o.stop(when + 0.08); clicks.push(o);
}

function play() {
  if (!track || !Object.keys(buffers).length || !prefs.backtrackOn) return;
  if (ctx.state === 'suspended') ctx.resume();
  if (offset >= duration - 0.2) offset = 0;
  const now0 = ctx.currentTime + 0.08, p = period();
  const nextBeat = beats().find(b => b >= offset - 0.02);
  audioWhen = now0; firstBeatWhen = 0;
  if (S.countIn && analysis && nextBeat !== undefined) {
    const lead = nextBeat - offset;
    audioWhen = Math.max(now0, now0 + 4 * p - lead);
    firstBeatWhen = audioWhen + lead;
    for (let k = 4; k >= 1; k--) { const w = firstBeatWhen - k * p; if (w >= now0 - 0.001) playClick(w, k === 4); }
  }
  sources = Object.entries(buffers).map(([n, buf]) => { const s = ctx.createBufferSource(); s.buffer = buf; s.connect(gains[n]); return s; });
  sources.forEach(s => s.start(audioWhen, offset));
  if (S.clickOn) {
    const bs = beats(), first = bs.findIndex(b => b >= offset);
    if (first >= 0) for (let i = first; i < bs.length; i++) playClick(audioWhen + bs[i] - offset, i % 4 === 0);
  }
  playing = true; $('play').textContent = '⏸';
  const v = $('video'); if (v.getAttribute('src')) { v.pause(); v.currentTime = offset; }
}
function now() { return playing ? offset + (ctx.currentTime - audioWhen) : offset; }
function stop() {
  if (playing) offset = clamp(Math.max(offset, now()), 0, duration);
  sources.forEach(s => { try { s.stop(); } catch (e) {} });
  clicks.forEach(o => { try { o.stop(); } catch (e) {} });
  sources = []; clicks = []; playing = false; $('play').textContent = '▶';
  $('countdown').classList.remove('on'); $('countBig').textContent = ''; $('video').pause();
}
function seekTo(t) { const was = playing; stop(); offset = clamp(t, 0, duration); if (was) play(); syncVideo(true); }
$('play').onclick = () => playing ? stop() : play();
$('toStart').onclick = () => { seekTo(analysis ? Math.max(0, analysis.music_start - 0.3) : 0); if (S.autoScroll) $('sheetScroll').scrollTop = 0; };

let dragging = false;
$('seek').oninput = () => { dragging = true; $('time').textContent = fmt($('seek').value / 1000 * duration) + ' / ' + fmt(duration); };
$('seek').onchange = () => { dragging = false; seekTo($('seek').value / 1000 * duration); };

function syncVideo(force) {
  const v = $('video'); if (!v.getAttribute('src') || !track) return;
  const inCount = playing && ctx.currentTime < audioWhen;
  if (!playing || inCount) { if (!v.paused) v.pause(); if (force || Math.abs(v.currentTime - offset) > 0.1) v.currentTime = offset; return; }
  const t = now(), d = v.currentTime - t;
  if (v.paused) { v.currentTime = t; v.play().catch(() => {}); return; }
  if (Math.abs(d) > 0.3) { v.currentTime = t; v.playbackRate = 1; }
  else v.playbackRate = clamp(1 - d * 0.6, 0.94, 1.06);
}

let lastBeatIdx = -1, lastFrame = performance.now();
function tick(ts) {
  const dt = Math.min(0.1, Math.max(0, (ts - lastFrame) / 1000)); lastFrame = ts;
  if (track && duration) {
    const t = now();
    if (playing && t >= duration) { stop(); offset = 0; }
    if (!dragging) { $('seek').value = Math.round(Math.max(0, t) / duration * 1000); $('time').textContent = fmt(t) + ' / ' + fmt(duration); }
    let count = '';
    if (playing && firstBeatWhen && ctx.currentTime < firstBeatWhen - 0.02) {
      const left = Math.ceil((firstBeatWhen - ctx.currentTime) / period() - 0.001);
      if (left <= 4) count = String(5 - left);
    }
    $('countdown').textContent = count; $('countdown').classList.toggle('on', !!count); $('countBig').textContent = count;
    const bs = beats();
    if (bs.length) {
      let i = lastBeatIdx;
      if (i < 0 || i >= bs.length || bs[i] > t + 0.001 || (bs[i + 1] !== undefined && bs[i + 1] <= t)) {
        i = -1; let lo = 0, hi = bs.length - 1;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (bs[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
      }
      lastBeatIdx = i;
      const onBeat = playing && i >= 0 && t - bs[i] < 0.12;
      const countFlash = !!count && ((firstBeatWhen - ctx.currentTime) / period()) % 1 > 0.85;
      $('beatLight').classList.toggle('on', onBeat || countFlash);
      $('beatLight').classList.toggle('one', i >= 0 && i % 4 === 0);
      $('barBeat').textContent = i >= 0 ? (Math.floor(i / 4) + 1) + '.' + (i % 4 + 1) : '–';
    }
    syncVideo(false);
  }
  scrollTick(dt);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

document.addEventListener('keydown', e => {
  const tag = e.target.tagName;
  if ((tag === 'INPUT' && !['range', 'checkbox'].includes(e.target.type)) || tag === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (prefs.backtrackOn && track) { if (!$('play').disabled) $('play').click(); }
    else if (sheet) $('scrollBtn').click();
  }
  else if (e.key === 'Escape' && document.body.classList.contains('stage')) $('stageBtn').click();
});

/* =====================================================================
   CHORDS
   ===================================================================== */
let sheet = null;  // {id, title, artist, text, track_id, sync, ...}
let units = [];

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const NOTE = { C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11 };
const CHORD_RE = /^\(?([A-G][#b]?)((?:maj|min|m|M|dim|aug|sus|add|no|[0-9]|\+|-|°|ø|\(|\)|#|b|\*|\/(?=[0-9]))*)(?:\/([A-G][#b]?))?\)?$/;
const FILLER_RE = /^(\||\|\||x\d+|\d+x|-+|\.+|\(|\)|N\.?C\.?|%)$/i;
const SECTION_RE = /^\s*(\[[^\]]*\]|(verse|chorus|bridge|intro|outro|pre-chorus|interlude|solo|refrain)\b[^a-z]*)\s*$/i;
const wrapT = t => t > 11 ? t - 12 : t < -11 ? t + 12 : t;

const isChord = tok => CHORD_RE.test(tok);
function isChordLine(line) {
  const toks = line.trim().split(/\s+/).filter(Boolean); if (!toks.length) return false;
  let n = 0; for (const t of toks) { if (isChord(t)) n++; else if (!FILLER_RE.test(t)) return false; } return n > 0;
}
const shiftNote = (n, steps, flats) => (flats ? FLATS : SHARPS)[(NOTE[n] + steps + 120) % 12];
function simpleSuffix(suf) {  // Cmaj7 -> C, Am7 -> Am, Dsus4 -> D, Bdim stays Bdim
  if (/^(m|min)(?!aj)/.test(suf || '')) return 'm';
  if (/^dim/.test(suf || '')) return 'dim';
  return '';
}
function transposeChord(tok, steps, flats) {
  const m = tok.match(CHORD_RE); if (!m || (!steps && !S.simplify)) return tok;
  const open = tok.startsWith('(') ? '(' : '', close = tok.endsWith(')') && open ? ')' : '';
  const root = steps ? shiftNote(m[1], steps, flats) : m[1];
  let out = root + (S.simplify ? simpleSuffix(m[2]) : (m[2] || ''));
  if (m[3] && !S.simplify) out += '/' + (steps ? shiftNote(m[3], steps, flats) : m[3]);
  return open + out + close;
}
function transposeLine(line, steps, flats) {
  let out = '', re = /\S+/g, m;
  while ((m = re.exec(line))) {
    const tok = (steps || S.simplify) && isChord(m[0]) ? transposeChord(m[0], steps, flats) : m[0];
    out += ' '.repeat(Math.max(m.index - out.length, out.length ? 1 : 0)) + tok;
  }
  return out;
}
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hasInline = line => /\[[A-G][^\]\s]*\]/.test(line) && !SECTION_RE.test(line);
function lineKind(line) {
  if (!line.trim()) return 'blank';
  if (hasInline(line)) return 'lyric';
  if (SECTION_RE.test(line)) return 'section';
  if (isChordLine(line)) return 'chords';
  return 'lyric';
}
function buildUnits(lines) {
  const kinds = lines.map(lineKind), out = [];
  for (let i = 0; i < lines.length; i++) {
    if (kinds[i] === 'chords' && kinds[i + 1] === 'lyric') { out.push({ lines: [i, i + 1] }); i++; }
    else if (kinds[i] === 'chords' || kinds[i] === 'lyric') out.push({ lines: [i] });
  }
  return { kinds, units: out };
}

/* On a phone the chords get a bit smaller, and long lines wrap with the chords staying above the right words.
   A+ / A- still make them bigger or smaller. */
const PHONE = matchMedia('(max-width: 700px), (max-height: 500px)');
let shownFont = 20;
function charWidth(px) {          // width of one letter in the chord font, measured once per size
  const c = charWidth.c || (charWidth.c = document.createElement('canvas').getContext('2d'));
  c.font = `${px}px ${getComputedStyle($('sheet')).fontFamily}`;
  return c.measureText('MMMMMMMMMM').width / 10;
}
function phoneLayout(lines) {
  const base = S.fontSize || 20;
  if (!PHONE.matches && !IS_TABLET) { shownFont = base; return 0; }
  const avail = ($('sheetScroll').clientWidth || window.innerWidth) - 14;
  const lens = lines.map(l => l.replace(/\s+$/, '').length).filter(n => n).sort((x, y) => x - y);
  const longest = Math.max(20, lens[Math.floor(lens.length * 0.95)] || 0);
  const fit = avail / (longest * charWidth(100) / 100);           // size that fits the longest line
  shownFont = Math.floor(Math.max(base * 0.8, Math.min(base, fit)));  // round down so the longest line still fits
  return Math.max(12, Math.floor(avail / charWidth(shownFont)));  // letters per line
}
const nonSpace = ch => ch !== undefined && ch !== ' ';
function splitPair(c, l, cols) {  // cut a chord line + lyric line at the same places
  const out = []; let pos = 0;
  const len = Math.max(c.length, l.length);
  while (len - pos > cols) {
    let cut = 0;
    for (let k = pos + cols; k > pos + cols * 0.4; k--)
      if (!(nonSpace(c[k - 1]) && nonSpace(c[k])) && (l[k] === ' ' || l[k - 1] === ' ' || k >= l.length)) { cut = k; break; }
    if (!cut) for (let k = pos + cols; k > pos + cols * 0.4; k--) if (!(nonSpace(c[k - 1]) && nonSpace(c[k]))) { cut = k; break; }
    if (!cut) cut = pos + cols;
    out.push([c.slice(pos, cut), l.slice(pos, cut)]); pos = cut;
  }
  out.push([c.slice(pos), l.slice(pos)]);
  return out.map(([cs, ls], i) => {
    if (!i) return [cs, ls];
    const lead = t => t.length - t.trimStart().length;
    const k = ls.trim() ? Math.min(lead(cs), lead(ls)) : lead(cs);
    return [cs.slice(k), ls.slice(k)];
  });
}

function render() {
  if (!sheet) return;
  const steps = wrapT((S.transpose || 0) - (S.capo || 0)), flats = !!S.flats, lines = sheet.text.split('\n');
  const b = buildUnits(lines); units = b.units;
  const cols = phoneLayout(lines);
  const unitOf = {}; units.forEach((u, k) => u.lines.forEach(l => unitOf[l] = k));
  const chordHTML = t => esc(t).replace(/\S+/g, x => isChord(x) ? '<span class="chord">' + x + '</span>' : x);
  const html = []; let open = -1;
  const line = (h, cls) => html.push('<div class="line' + (cls ? ' ' + cls : '') + '">' + (h || ' ') + '</div>');
  lines.forEach((raw, i) => {
    const k = unitOf[i];
    if (k !== undefined && units[k].lines[0] === i) { html.push(`<div class="unit" data-u="${k}">`); open = k; }
    const kind = b.kinds[i];
    if (kind === 'lyric' && hasInline(raw))
      line(esc(raw).replace(/\[([A-G][^\]\s]*)\]/g, (all, c) => isChord(c) ? '<span class="chord">[' + esc(transposeChord(c, steps, flats)) + ']</span>' : all));
    else if (kind === 'section') line('<span class="section">' + esc(raw.trim().replace(/^\[\s*(.*?)\s*\]$/, '$1') || raw) + '</span>', 'sec');
    else if (kind === 'chords' && cols && b.kinds[i + 1] === 'lyric' && unitOf[i + 1] === k && !hasInline(lines[i + 1])) {
      splitPair(transposeLine(raw, steps, flats), lines[i + 1], cols).forEach(([c, l]) => { line(chordHTML(c), 'ch'); line(esc(l)); });
    } else if (kind === 'lyric' && cols && b.kinds[i - 1] === 'chords' && unitOf[i - 1] === k && !hasInline(raw)) {
      /* already drawn together with its chords */
    } else if (kind === 'chords') line(chordHTML(transposeLine(raw, steps, flats)), 'ch');
    else line(esc(raw));
    if (open >= 0 && units[open].lines[units[open].lines.length - 1] === i) { html.push('</div>'); open = -1; }
  });
  $('sheet').innerHTML = html.join('');
  $('sheet').classList.toggle('wrap', !!cols);
  $('sheet').style.fontSize = shownFont + 'px';
  $('songTitle').textContent = sheet.title || 'Untitled';
  $('songArtist').textContent = sheet.artist || '';
  const T = S.transpose || 0;
  $('key').textContent = T === 0 ? 'Original key' : (T > 0 ? '+' : '') + T + ' semitone' + (Math.abs(T) === 1 ? '' : 's');
  $('flats').textContent = flats ? 'Use sharps' : 'Use flats';
  $('simplify').textContent = 'Simplify: ' + (S.simplify ? 'On' : 'Off'); $('simplify').classList.toggle('secondary', !S.simplify);
  $('sheetView').hidden = false; $('noSheet').hidden = true;
  updateSyncHint(); updateCapo();
}

let refit = 0;
/* the chord font is stored with the app; once it has loaded, measure and draw again so phone wrapping uses the real letter width */
if (document.fonts) document.fonts.load('20px ' + getComputedStyle($('sheet')).fontFamily).then(() => document.fonts.ready).then(() => { if (sheet) render(); }).catch(() => {});
const refitSoon = () => { clearTimeout(refit); refit = setTimeout(() => {
  if (!sheet) return;
  if (!document.fonts) return render();
  document.fonts.load('20px ' + getComputedStyle($('sheet')).fontFamily).then(() => render(), () => render());  // phone and laptop use different fonts
}, 150); };
window.addEventListener('resize', () => { if (PHONE.matches || IS_TABLET) refitSoon(); });
if (PHONE.addEventListener) PHONE.addEventListener('change', refitSoon);

/* --- auto-scroll (simple, by speed) --- */
let scrollCarry = 0;
function scrollActive() {
  if (!S.autoScroll || !sheet) return false;
  if (!prefs.backtrackOn || !track) return true;            // chords only: scrolls on its own
  return playing && ctx.currentTime >= audioWhen;           // with backtrack: moves with the music
}
function scrollTick(dt) {
  if (!scrollActive()) return;
  scrollCarry += dt * S.scrollSpeed * 4 * (shownFont / 20);
  const px = Math.floor(scrollCarry);
  if (px) { scrollCarry -= px; $('sheetScroll').scrollTop += px; }
}
/* phone held upright: extra header buttons and the backtrack extras fold away so the chords get most of the screen */
$('menuBtn').onclick = () => { const o = document.body.classList.toggle('menuOpen'); $('menuBtn').textContent = o ? '✕' : '☰'; };
$('mixToggle').onclick = () => { const o = document.body.classList.toggle('mixOpen'); $('mixToggle').textContent = o ? '✕ Close' : '🎚 Mixer'; };
/* phone held sideways: chord controls are tucked away so the chords get the screen */
$('ctlToggle').onclick = () => {
  const open = document.body.classList.toggle('ctlOpen');
  $('ctlToggle').textContent = open ? '✕ Hide controls' : '⚙ Controls';
  if (open) $('right').scrollTop = 0;
};
$('scrollBtn').onclick = () => { S.autoScroll = !S.autoScroll; applySettingsUI(); settingsChanged(); };
$('speed').oninput = () => { S.scrollSpeed = +$('speed').value; $('speedVal').textContent = S.scrollSpeed; settingsChanged(); };

function updateSyncHint() {
  if (!sheet) return;
  $('syncHint').textContent = S.autoScroll
    ? (prefs.backtrackOn && track ? 'Auto-scroll moves while the backtrack plays. Spacebar = play / pause.' : 'Auto-scroll is on. Spacebar = start / stop scrolling.')
    : 'Tip: turn on Auto-scroll and set the speed. It is saved with the song.';
}

/* --- capo helper: find a capo that lets you use easy open chords --- */
const EASY = {  // chord shapes that need no barre
  maj: ['C', 'D', 'E', 'G', 'A'], min: ['A', 'D', 'E'], 7: ['A', 'B', 'C', 'D', 'E', 'G'],
  m7: ['A', 'B', 'D', 'E'], maj7: ['A', 'C', 'D', 'E', 'F', 'G'], sus: ['A', 'D', 'E', 'G'],
  add: ['A', 'C', 'D', 'E', 'G'], 6: ['A', 'C', 'D', 'E', 'G'], other: ['A', 'C', 'D', 'E', 'G'],
};
function chordClass(suf) {
  if (!suf) return 'maj';
  if (/^(maj7|M7|maj9)/.test(suf)) return 'maj7';
  if (/^m7/.test(suf)) return 'm7';
  if (/^(m|min)(?!aj)/.test(suf)) return 'min';
  if (/^7/.test(suf)) return '7';
  if (/^sus|^7sus/.test(suf)) return 'sus';
  if (/^(add|2|9)/.test(suf)) return 'add';
  if (/^6/.test(suf)) return '6';
  return 'other';
}
function songChords() {
  const counts = {};
  for (const line of sheet.text.split('\n')) {
    let toks = [];
    if (hasInline(line)) toks = [...line.matchAll(/\[([A-G][^\]\s]*)\]/g)].map(m => m[1]);
    else if (lineKind(line) === 'chords') toks = line.trim().split(/\s+/);
    for (const t of toks) { const m = t.replace(/^\(|\)$/g, '').match(CHORD_RE); if (m) { const k = m[1] + '|' + (m[2] || ''); counts[k] = (counts[k] || 0) + 1; } }
  }
  return Object.entries(counts).map(([k, n]) => { const [root, suf] = k.split('|'); return { root, suf, n }; });
}
function hardCount(chords, steps) {
  let hard = 0;
  for (const c of chords) { const r = shiftNote(c.root, steps, false); if (!EASY[chordClass(S.simplify ? simpleSuffix(c.suf) : c.suf)].includes(r)) hard += c.n; }
  return hard;
}
function updateCapo() {
  const box = $('capoHint'); if (!sheet) return;
  const chords = songChords(), total = chords.reduce((a, c) => a + c.n, 0);
  if (!total) { box.hidden = true; return; }
  const T = S.transpose || 0, cur = S.capo || 0;
  let best = 0, bestHard = Infinity;
  for (let c = 0; c <= 7; c++) { const h = hardCount(chords, T - c); if (h < bestHard - 0.0001) { best = c; bestHard = h; } }
  const curHard = hardCount(chords, T - cur);
  const first = chords.length ? (() => { const line = sheet.text.split('\n').find(l => lineKind(l) === 'chords' || hasInline(l)) || ''; const m = (line.match(/\[?([A-G][#b]?)/) || [])[1]; return m; })() : null;
  const asKey = c => first ? shiftNote(first, T - c, S.flats) : '';
  if (best !== cur && bestHard < curHard) {
    box.hidden = false;
    box.innerHTML = '';
    const txt = document.createElement('span');
    txt.textContent = `💡 Easier: Capo ${best || 'none'}${best ? ', play as ' + asKey(best) + ' shapes' : ''} ` +
      `(${bestHard ? bestHard + ' barre chord' + (bestHard === 1 ? '' : 's') + ' left' : 'all open chords'}, now ${curHard}).`;
    const btn = document.createElement('button'); btn.className = 'small'; btn.textContent = best ? `Use capo ${best}` : 'No capo';
    btn.onclick = () => setCapo(best);
    box.append(txt, btn);
  } else if (cur) {
    box.hidden = false;
    box.textContent = `🎸 Capo ${cur}: chords are shown as the shapes you play` + (first ? ` (as ${asKey(cur)})` : '') + '. It sounds in the key above.';
  } else box.hidden = true;
}
function setCapo(c) { S.capo = clamp(+c || 0, 0, 9); $('capoSel').value = String(S.capo); render(); settingsChanged(); }
$('capoSel').onchange = () => setCapo($('capoSel').value);

/* --- chords library --- */
const sheetCombo = makeCombo($('sheetCombo'), '🔎 Search chords…', id => openSheet(id, true));
async function loadSheetList() {
  const list = await api('/api/sheets');
  sheetCombo.setItems(list.map(s => ({ id: s.id, label: s.title, extra: s.artist || '' })));
  sheetCombo.set(sheet ? sheet.id : '');
  return list;
}
async function openSheet(id, userPicked) {
  sheet = await api('/api/sheets/' + id); sheetCombo.set(id);
  if (!bundle) Object.assign(S, {
    transpose: sheet.transpose || 0, flats: !!sheet.flats, fontSize: sheet.fontSize || 20,
    autoScroll: !!sheet.autoScroll, scrollSpeed: sheet.scrollSpeed || 4, capo: sheet.capo || 0, simplify: !!sheet.simplify });
  if (userPicked && track && !sheet.track_id) { sheet.track_id = track.id; saveSheet(sheet); }
  $('sheetScroll').scrollTop = 0;
  applySettingsUI(); render();
}
function clearSheet() { sheet = null; sheetCombo.set(''); $('sheetView').hidden = true; $('noSheet').hidden = false; }
async function autoOpenLinkedSheet() {
  const list = await api('/api/sheets');
  const linked = list.find(s => s.track_id === track.id);
  if (linked && (!sheet || sheet.id !== linked.id)) openSheet(linked.id);
}
async function saveSheet(s) { try { return await api('/api/sheets', { json: s }); } catch (e) { say('status2', e.message, true); return null; } }
let sheetTimer; function saveSheetSoon() { clearTimeout(sheetTimer); sheetTimer = setTimeout(() => sheet && saveSheet(sheet), 600); }

$('fetch').onclick = async () => {
  const url = $('ugUrl').value.trim(); if (!url) return say('status2', 'Paste a link first.', true);
  say('status2', 'Getting chords…'); $('fetch').disabled = true;
  try {
    const j = await api('/api/fetch-chords', { json: { url } });
    j.transpose = 0; if (track) j.track_id = track.id;
    const saved = await saveSheet(j);
    if (saved) { say('status2', 'Saved "' + saved.title + '".'); $('ugUrl').value = ''; await loadSheetList(); await openSheet(saved.id); }
  } catch (e) { say('status2', e.message, true); }
  $('fetch').disabled = false;
};
$('ugUrl').addEventListener('keydown', e => { if (e.key === 'Enter') $('fetch').click(); });

let editing = false;
$('pasteBtn').onclick = () => { editing = false; $('inTitle').value = track ? track.title : ''; $('inArtist').value = ''; $('inText').value = ''; $('pasteBox').classList.add('open'); $('inTitle').focus(); };
$('edit').onclick = () => { editing = true; $('inTitle').value = sheet.title || ''; $('inArtist').value = sheet.artist || ''; $('inText').value = sheet.text; $('pasteBox').classList.add('open'); };
$('cancelPaste').onclick = () => $('pasteBox').classList.remove('open');
$('saveText').onclick = async () => {
  const base = editing && sheet ? sheet : { transpose: 0, track_id: track ? track.id : undefined };
  const s = Object.assign({}, base, { title: $('inTitle').value.trim() || 'Untitled', artist: $('inArtist').value.trim(), text: $('inText').value });
  const saved = await saveSheet(s);
  if (saved) { $('pasteBox').classList.remove('open'); await loadSheetList(); await openSheet(saved.id); say('status2', 'Saved.'); }
};
$('delSheet').onclick = async () => {
  if (!sheet || !confirm('Delete the chords for "' + sheet.title + '"?')) return;
  await api('/api/sheets/' + sheet.id, { method: 'DELETE' }); clearSheet(); loadSheetList();
};

function setTranspose(t) {
  const d = t - S.transpose; S.transpose = wrapT(t);
  render(); settingsChanged();
  if (S.linked && track && prefs.backtrackOn) {
    const p = S.pitch + d;
    if (p >= -6 && p <= 6) setPitch(p, true);
    else say('status', 'The music key can only move 6 steps up or down, so only the chords changed.', true);
  }
}
$('up').onclick = () => setTranspose(S.transpose + 1);
$('down').onclick = () => setTranspose(S.transpose - 1);
$('simplify').onclick = () => { S.simplify = !S.simplify; render(); settingsChanged(); };
$('flats').onclick = () => { S.flats = !S.flats; render(); settingsChanged(); };
$('bigger').onclick = () => { S.fontSize = Math.min(48, S.fontSize + 2); render(); settingsChanged(); };
$('smaller').onclick = () => { S.fontSize = Math.max(10, S.fontSize - 2); render(); settingsChanged(); };

/* =====================================================================
   LAYOUT
   ===================================================================== */
$('stageBtn').onclick = () => { const on = document.body.classList.toggle('stage'); $('stageBtn').textContent = on ? 'Exit stage mode' : 'Stage mode'; };
(() => {
  const saved = localStorage.getItem('splitPct'); if (saved) $('left').style.width = saved + '%';
  let drag = false;
  $('divider').onpointerdown = e => { drag = true; e.preventDefault(); };
  window.addEventListener('pointermove', e => {
    if (!drag) return; const pct = clamp(e.clientX / window.innerWidth * 100, 25, 75);
    $('left').style.width = pct + '%'; localStorage.setItem('splitPct', pct.toFixed(1));
  });
  window.addEventListener('pointerup', () => drag = false);
})();

fetch('/api/version').then(r => r.ok ? r.json() : null).catch(() => null).then(v => {
  if (!v || v.version < 7) say('status', 'An old version of the app is still running. Close ALL the black windows, then double-click start-windows.bat again.', true);
});
/* =====================================================================
   MP3 EXPORT, WELCOME, EXIT
   ===================================================================== */
$('exportBtn').onclick = async () => {
  if (!track) return say('status', 'Choose a backtrack first.', true);
  const name = (bundle && bundle.name) || (sheet && sheet.title) || track.title;
  $('exportBtn').disabled = true;
  try {
    const j = await api(`/api/tracks/${track.id}/export`, { json: { mix: S.mix, pitch: S.pitch, name } });
    const s = await pollJob(j.job_id, 'status');
    if (s.status === 'done') $('openExports').hidden = false;
  } catch (e) { say('status', e.message, true); }
  $('exportBtn').disabled = false;
};
$('openExports').onclick = () => api('/api/open-exports', { json: {} }).catch(e => say('status', e.message, true));

function showWelcome() {
  $('welcome').hidden = false;
  const box = $('recent'); box.innerHTML = '';
  for (const s of songs.slice(0, 12)) {
    const b = document.createElement('button'); b.textContent = s.name;
    b.onclick = () => { $('welcome').hidden = true; openBundle(s.id); };
    box.appendChild(b);
  }
  $('recentTitle').hidden = !songs.length;
}
$('wOpen').onclick = () => { $('welcome').hidden = true; setTimeout(() => $('songCombo').querySelector('input').focus(), 50); };
$('wNew').onclick = () => { $('welcome').hidden = true; if (!prefs.backtrackOn) { prefs.backtrackOn = true; applyPrefs(); } $('ytUrl').focus(); };
$('wChords').onclick = () => { $('welcome').hidden = true; prefs.backtrackOn = false; applyPrefs(); setTimeout(() => $('sheetCombo').querySelector('input').focus(), 50); };
$('welcome').addEventListener('click', () => $('welcome').classList.add('skip'), true);
$('wSkip').onclick = () => { $('welcome').hidden = true; };
$('homeBtn').onclick = () => { stop(); showWelcome(); };
$('exitBtn').onclick = async () => {
  if (!confirm('Close Third Gig?')) return;
  stop();
  try { await api('/api/shutdown', { json: {} }); } catch (e) {}
  $('welcome').hidden = true; $('goodbye').hidden = false;
};

// so the spacebar never re-presses the last clicked button
document.addEventListener('click', e => { const bt = e.target.closest('button'); if (bt) bt.blur(); });
applyPrefs(); applySettingsUI();
loadSongs().then(showWelcome); loadTrackList(); loadSheetList();
