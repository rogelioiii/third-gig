// Third Gig - set lists, gig mode, batch prepare, backup & restore.
// Uses helpers from app.js ($, api, say, pollJob, makeCombo, songs, openBundle, ...).

function openModal(id) { $(id).hidden = false; }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('.modal').hidden = true);
document.querySelectorAll('.modal').forEach(m => m.addEventListener('mousedown', e => { if (e.target === m) m.hidden = true; }));

/* =====================================================================
   SET LISTS
   ===================================================================== */
let setlists = [], setlist = null, readiness = {};
const setlistCombo = makeCombo($('setlistCombo'), '🔎 Choose a set list…', id => pickSetlist(id));
const slAddCombo = makeCombo($('slAddCombo'), '➕ Add a song…', id => { if (!setlist) return; setlist.songs.push(id); slAddCombo.set(''); saveSetlist(); drawSetlist(); });

async function loadSetlists() {
  setlists = await api('/api/setlists');
  setlistCombo.setItems(setlists.map(s => ({ id: s.id, label: s.name, extra: s.songs.length + ' songs' })));
  setlistCombo.set(setlist ? setlist.id : '');
}
function pickSetlist(id) {
  setlist = structuredClone(setlists.find(s => s.id === id)); readiness = {};
  localStorage.setItem('lastSetlist', id); drawSetlist();
}
const songName = id => (songs.find(s => s.id === id) || {}).name || '(deleted song)';
function drawSetlist() {
  $('slBody').hidden = !setlist; $('slEmpty').hidden = !!setlist;
  if (!setlist) return;
  $('slName').value = setlist.name;
  slAddCombo.setItems(songs.map(s => ({ id: s.id, label: s.name })));
  const ol = $('slSongs'); ol.innerHTML = '';
  setlist.songs.forEach((id, i) => {
    const li = document.createElement('li');
    const r = readiness[id];
    const icon = !r ? '' : r.ready ? (r.problems.length ? '✅ ' : '✅ ') : '⚠️ ';
    li.innerHTML = '<span class="slName"></span><span class="slProb muted"></span>' +
      '<button class="secondary small" data-a="up" title="Move up">▲</button>' +
      '<button class="secondary small" data-a="down" title="Move down">▼</button>' +
      '<button class="danger small" data-a="del" title="Remove from this set list">✕</button>';
    li.querySelector('.slName').textContent = icon + songName(id);
    li.querySelector('.slProb').textContent = r && r.problems.length ? r.problems.join(', ') : '';
    li.querySelectorAll('button').forEach(b => b.onclick = () => {
      const a = b.dataset.a, L = setlist.songs;
      if (a === 'up' && i > 0) [L[i - 1], L[i]] = [L[i], L[i - 1]];
      if (a === 'down' && i < L.length - 1) [L[i + 1], L[i]] = [L[i], L[i + 1]];
      if (a === 'del') L.splice(i, 1);
      saveSetlist(); drawSetlist();
    });
    ol.appendChild(li);
  });
  if (!setlist.songs.length) ol.innerHTML = '<li class="muted">No songs yet. Use "Add a song" above.</li>';
}
let slTimer;
function saveSetlist() {
  clearTimeout(slTimer);
  slTimer = setTimeout(async () => { const saved = await api('/api/setlists', { json: setlist }); setlist.id = saved.id; loadSetlists(); }, 400);
}
$('slName').oninput = () => { if (setlist) { setlist.name = $('slName').value || 'Untitled'; saveSetlist(); } };
$('slNew').onclick = async () => {
  const name = prompt('Name for the new set list (for example "Saturday market"):'); if (!name || !name.trim()) return;
  setlist = await api('/api/setlists', { json: { name: name.trim(), songs: [] } });
  await loadSetlists(); setlistCombo.set(setlist.id); drawSetlist();
};
$('slDelete').onclick = async () => {
  if (!setlist || !confirm('Delete the set list "' + setlist.name + '"? Your songs are kept.')) return;
  await api('/api/setlists/' + setlist.id, { method: 'DELETE' }); setlist = null; loadSetlists(); drawSetlist();
};
async function checkSetlist() {
  if (!setlist) return;
  clearTimeout(slTimer); await api('/api/setlists', { json: setlist });
  const res = await api(`/api/setlists/${setlist.id}/check`);
  readiness = {}; res.forEach(r => readiness[r.id] = r);
  const bad = res.filter(r => !r.ready).length, fixable = res.some(r => r.fixable);
  say('slStatus', bad ? `${bad} of ${res.length} songs are not ready to play offline. See ⚠️ below.` :
    `All ${res.length} songs are ready to play without internet. ✅`, !!bad);
  $('slPrepare').hidden = !fixable;
  drawSetlist();
}
$('slCheck').onclick = checkSetlist;
$('slPrepare').onclick = async () => {
  $('slPrepare').disabled = true;
  const j = await api(`/api/setlists/${setlist.id}/prepare`, { method: 'POST' });
  await pollJob(j.job_id, 'slStatus'); $('slPrepare').disabled = false; checkSetlist();
};
$('setlistBtn').onclick = async () => {
  await loadSongs(); await loadSetlists();
  if (!setlist && localStorage.getItem('lastSetlist') && setlists.some(s => s.id === localStorage.getItem('lastSetlist')))
    { pickSetlist(localStorage.getItem('lastSetlist')); setlistCombo.set(setlist.id); }
  drawSetlist(); openModal('setlistModal');
};
$('wGig').onclick = () => { $('welcome').hidden = true; $('setlistBtn').click(); };
$('slStart').onclick = () => { if (setlist && setlist.songs.length) startGig(); else say('slStatus', 'Add some songs first.', true); };

/* =====================================================================
   GIG MODE
   ===================================================================== */
let gigIndex = 0;
const inGig = () => document.body.classList.contains('gig');
async function startGig() {
  clearTimeout(slTimer); await api('/api/setlists', { json: setlist });
  $('setlistModal').hidden = true;
  document.body.classList.add('gig'); $('gigBar').hidden = false;
  try { await document.documentElement.requestFullscreen(); } catch (e) {}
  gigGo(0);
}
async function gigGo(i) {
  if (!setlist || i < 0 || i >= setlist.songs.length) return;
  gigIndex = i; drawGigInfo();
  await loadSongs();
  await openBundle(setlist.songs[i]);
  $('sheetScroll').scrollTop = 0;
  drawGigInfo(); preloadNext();
}
function drawGigInfo() {
  const n = setlist.songs.length;
  $('gigNow').textContent = `${gigIndex + 1} / ${n}  ·  ${songName(setlist.songs[gigIndex])}`;
  $('gigNext').textContent = gigIndex + 1 < n ? 'Next: ' + songName(setlist.songs[gigIndex + 1]) : 'Last song of the set 🎉';
  $('gigPrev').disabled = gigIndex === 0; $('gigNextBtn').disabled = gigIndex + 1 >= n;
}
async function preloadNext() {  // decode the next song's audio in the background
  if (IS_TABLET) return;  // tablets have less memory: load each song when it's needed
  const nextId = setlist.songs[gigIndex + 1]; const b = songs.find(s => s.id === nextId);
  if (!b || !b.track_id || !ctx) return;
  try {
    const t = await api('/api/tracks/' + b.track_id); const p = (b.settings || {}).pitch || 0;
    if (p) { const j = await api(`/api/tracks/${t.id}/pitch`, { json: { semitones: p } }); const s = await pollJob(j.job_id, 'status'); if (s.status !== 'done') return; say('status', ''); }
    await decodeTrack(t.id, t.stems, p);
  } catch (e) {}
}
function gigNext() { if (playing) stop(); gigGo(gigIndex + 1); }
function gigPrev() { if (playing) stop(); gigGo(gigIndex - 1); }
function exitGig() {
  document.body.classList.remove('gig'); $('gigBar').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
$('gigNextBtn').onclick = gigNext;
$('gigPrev').onclick = gigPrev;
$('gigPlay').onclick = () => {
  if (prefs.backtrackOn && track) { if (!$('play').disabled) $('play').click(); }
  else if (sheet) $('scrollBtn').click();
};
$('gigExit').onclick = () => { if (confirm('Leave gig mode?')) exitGig(); };
$('gigSlower').onclick = () => { S.scrollSpeed = Math.max(1, S.scrollSpeed - 1); applySettingsUI(); settingsChanged(); };
$('gigFaster').onclick = () => { S.scrollSpeed = Math.min(20, S.scrollSpeed + 1); applySettingsUI(); settingsChanged(); };
setInterval(() => {
  if (!inGig()) return;
  const on = prefs.backtrackOn && track ? playing : S.autoScroll;
  $('gigPlay').textContent = on ? '⏸ Pause' : '▶ Play';
}, 200);
// Foot pedals act like keyboard keys: Right / PageDown = next song, Left / PageUp = previous.
// Down / Up arrows scroll the chords. Spacebar = play / pause (handled in app.js).
document.addEventListener('keydown', e => {
  if (!inGig() || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  const k = e.key;
  if (k === 'ArrowRight' || k === 'PageDown' || k === 'n' || k === 'N') { e.preventDefault(); gigNext(); }
  else if (k === 'ArrowLeft' || k === 'PageUp' || k === 'p' || k === 'P') { e.preventDefault(); gigPrev(); }
  else if (k === 'ArrowDown') { e.preventDefault(); $('sheetScroll').scrollBy({ top: $('sheetScroll').clientHeight * 0.4, behavior: 'smooth' }); }
  else if (k === 'ArrowUp') { e.preventDefault(); $('sheetScroll').scrollBy({ top: -$('sheetScroll').clientHeight * 0.4, behavior: 'smooth' }); }
});

/* =====================================================================
   TOOLS: batch prepare + backup / restore
   ===================================================================== */
function showTab(which) {
  for (const t of ['Batch', 'Backup', 'Tablet']) { $('pane' + t).hidden = which !== t.toLowerCase(); $('tab' + t).classList.toggle('on', which === t.toLowerCase()); }
  if (which === 'backup') loadLocations();
  if (which === 'tablet') { loadPkgChoices(); loadInstallQr(); }
}
$('tabTablet').onclick = () => showTab('tablet');
async function loadInstallQr() {
  if ($('installQr').dataset.done) return;
  const r = await api('/api/install-qr').catch(() => null);
  if (!r) return;
  $('installUrl').textContent = r.url;
  $('installQr').innerHTML = r.qr || '<p class="muted">No QR picture: run setup-windows.bat again to get it. Typing the address works too.</p>';
  $('installQr').dataset.done = '1';
}

/* --- tablet: Wi-Fi sharing + package files --- */
let pkgPick = '';
const pkgCombo = makeCombo($('pkgCombo'), '🔎 Choose a set list or song…', id => { pkgPick = id; });
async function loadPkgChoices(preselect) {
  await loadSongs(); await loadSetlists();
  pkgCombo.setItems([...setlists.map(s => ({ id: 'setlist:' + s.id, label: '📋 ' + s.name, extra: s.songs.length + ' songs' })),
    ...songs.map(s => ({ id: 'song:' + s.id, label: '🎵 ' + s.name }))]);
  if (preselect) { pkgCombo.set(preselect); pkgPick = preselect; }
}
$('pkgMake').onclick = async () => {
  const pick = pkgPick; if (!pick) return say('pkgStatus', 'Choose a set list or song first.', true);
  const [kind, id] = pick.split(':');
  $('pkgMake').disabled = true;
  const j = await api('/api/package', { json: { [kind === 'setlist' ? 'setlists' : 'songs']: [id], video: $('pkgVideo').checked } });
  const s = await pollJob(j.job_id, 'pkgStatus'); $('pkgMake').disabled = false;
  if (s.status === 'done') $('pkgOpen').hidden = false;
};
$('pkgOpen').onclick = () => api('/api/open-exports', { json: {} });
$('shareStart').onclick = async () => {
  say('shareStatus', 'Starting…');
  let r;
  try { r = await api('/api/share/start', { method: 'POST' }); }
  catch (e) { say('shareStatus', e.message, true); return; }
  $('shareQr').innerHTML = r.qr || '<p class="muted">No QR picture: run setup-windows.bat again to get it. Typing the address works too.</p>';
  $('shareUrl').textContent = r.url; $('shareCode').textContent = r.code;
  say('shareStatus', '');
  $('shareBox').hidden = false; $('shareStop').hidden = false; $('shareStart').textContent = '🔄 New code';
};
$('shareStop').onclick = async () => {
  await api('/api/share/stop', { method: 'POST' });
  $('shareBox').hidden = true; $('shareStop').hidden = true; $('shareStart').textContent = '📶 Start Wi-Fi sharing';
};
$('slSend').onclick = async () => {
  if (!setlist) return;
  $('setlistModal').hidden = true; openModal('toolsModal'); showTab('tablet'); loadPkgChoices('setlist:' + setlist.id);
};
$('tabBatch').onclick = () => showTab('batch');
$('tabBackup').onclick = () => showTab('backup');
$('toolsBtn').onclick = () => { openModal('toolsModal'); drawQueue(); };

let lastDone = -1;
async function drawQueue() {
  const q = await api('/api/batch').catch(() => null); if (!q) return;
  const ol = $('queue'); ol.innerHTML = '';
  const icon = { waiting: '⏳', working: '⚙️', done: '✅', error: '❌' };
  for (const it of q) {
    const li = document.createElement('li');
    li.textContent = `${icon[it.status] || ''} ${it.url}${it.chords_url ? '  + chords' : ''}  —  ${it.message || it.status}`;
    li.className = it.status; ol.appendChild(li);
  }
  if (!q.length) ol.innerHTML = '<li class="muted">The queue is empty.</li>';
  const done = q.filter(it => it.status === 'done').length;
  if (done !== lastDone) { lastDone = done; loadTrackList(); loadSongs(); loadSheetList(); }
}
setInterval(() => { if (!$('toolsModal').hidden && !$('paneBatch').hidden) drawQueue(); }, 2000);
$('batchAdd').onclick = async () => {
  const r = await api('/api/batch', { json: { text: $('batchText').value } });
  say('batchStatus', `Added ${r.added} to the queue.` + (r.skipped.length ? ` Skipped ${r.skipped.length} line(s) with no YouTube link.` : ''), r.added === 0);
  if (r.added) $('batchText').value = '';
  drawQueue();
};
$('batchClear').onclick = async () => { await api('/api/batch/clear', { method: 'POST' }); drawQueue(); };
$('batchCancel').onclick = async () => { await api('/api/batch/cancel', { method: 'POST' }); drawQueue(); };

let chosenFolder = '';
async function loadLocations() {
  const locs = await api('/api/backup/locations');
  const box = $('locations'); box.innerHTML = '';
  if (!chosenFolder || !locs.some(l => l.path === chosenFolder)) chosenFolder = locs[0].path;
  for (const l of locs) {
    const lab = document.createElement('label'); lab.className = 'loc';
    const r = document.createElement('input'); r.type = 'radio'; r.name = 'loc'; r.checked = l.path === chosenFolder;
    r.onchange = () => { chosenFolder = l.path; $('customFolder').value = ''; };
    lab.append(r, ' ' + l.label + '  ', Object.assign(document.createElement('small'), { textContent: l.path }));
    box.appendChild(lab);
  }
}
const targetFolder = () => $('customFolder').value.trim() || chosenFolder;
$('refreshLoc').onclick = loadLocations;
$('backupNow').onclick = async () => {
  $('backupNow').disabled = true;
  const j = await api('/api/backup', { json: { folder: targetFolder() } });
  await pollJob(j.job_id, 'backupStatus'); $('backupNow').disabled = false;
};
$('findBackups').onclick = async () => {
  const files = await api('/api/backup/files?folder=' + encodeURIComponent(targetFolder()));
  const ul = $('backupFiles'); ul.innerHTML = '';
  if (!files.length) { ul.innerHTML = '<li class="muted">No backups found there.</li>'; return; }
  for (const f of files) {
    const li = document.createElement('li');
    const b = document.createElement('button'); b.className = 'secondary small'; b.textContent = 'Restore…';
    b.onclick = () => restore(f.path);
    li.append(`${f.name}  (${f.size_mb} MB)  `, b); ul.appendChild(li);
  }
};
async function restore(file) {
  let info;
  try { info = await api('/api/backup/inspect', { json: { file } }); } catch (e) { return say('restoreStatus', e.message, true); }
  let overwrite = false;
  const summary = `This backup (${info.created}) has ${info.songs} songs, ${info.setlists} set lists and ${info.tracks} backtracks.`;
  if (info.conflicts.length) {
    const list = info.conflicts.slice(0, 8).join(', ') + (info.conflicts.length > 8 ? '…' : '');
    overwrite = confirm(summary + `\n\nYou already have ${info.conflicts.length} of these: ${list}.\n\n` +
      'Replace YOUR versions with the ones from the backup?\nOK = replace mine.   Cancel = keep mine, only add what is new.');
  }
  if (!confirm(summary + '\n\n' + (overwrite ? 'Your existing songs will be REPLACED. ' : 'Songs you already have stay as they are. ') + 'Restore now?')) return;
  const j = await api('/api/backup/restore', { json: { file, overwrite } });
  const s = await pollJob(j.job_id, 'restoreStatus');
  if (s.status === 'done') { loadSongs(); loadTrackList(); loadSheetList(); loadSetlists(); }
}
