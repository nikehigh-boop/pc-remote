(() => {
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

// ------------------------------------------------------------ settings
const DEF = { sens: 1.6, accel: 0.8, scrollSpd: 3, natural: true, haptics: true };
const S = Object.assign({}, DEF, JSON.parse(localStorage.getItem('pcr_settings') || '{}'));
const saveS = () => localStorage.setItem('pcr_settings', JSON.stringify(S));
for (const id of ['sens', 'accel', 'scrollSpd']) {
  const el = $('#' + id), out = $('#' + id + 'Val');
  el.value = S[id]; paintRange(el); if (out) out.value = S[id];
  el.addEventListener('input', () => { S[id] = parseFloat(el.value); saveS(); paintRange(el); if (out) out.value = S[id]; });
}
for (const id of ['natural', 'haptics']) {
  const el = $('#' + id); el.checked = S[id];
  el.addEventListener('change', () => { S[id] = el.checked; saveS(); });
}
const buzz = (ms = 12) => { if (S.haptics && navigator.vibrate) navigator.vibrate(ms); };

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1600);
}

function paintRange(el) {
  const v = parseFloat(el.value), lo = parseFloat(el.min), hi = parseFloat(el.max);
  el.style.setProperty('--p', ((v - lo) / (hi - lo) * 100).toFixed(1) + '%');
}

// ------------------------------------------------------------ relay config
let RELAY = '';
fetch('/api/config')
  .then(r => r.json())
  .then(c => {
    let r = (c.relay || '').replace(/^﻿/, '').trim().replace(/\/$/, '');
    if (r.startsWith('https://')) r = r.replace('https://', 'wss://');
    if (r.startsWith('http://'))  r = r.replace('http://', 'ws://');
    RELAY = r;
  })
  .catch(() => {})
  .finally(() => connect());

// ------------------------------------------------------------ pairing code / multi-PC
const params = new URLSearchParams(location.search);
let pcs = JSON.parse(localStorage.getItem('pcr_pcs') || '[]');
let activePcId = +(localStorage.getItem('pcr_active_id') || 0);
const getActivePc = () => pcs.find(p => p.id === activePcId) || pcs[0] || null;
const savePcs = () => {
  localStorage.setItem('pcr_pcs', JSON.stringify(pcs));
  localStorage.setItem('pcr_active_id', String(activePcId));
};
const urlCode = (params.get('k') || '').trim().toUpperCase();
if (urlCode) {
  let pc = pcs.find(p => p.code === urlCode);
  if (!pc) { pc = { id: Date.now(), name: 'My PC', code: urlCode }; pcs.push(pc); }
  activePcId = pc.id; savePcs();
} else if (pcs.length === 0) {
  const old = (localStorage.getItem('pcr_code') || '').trim().toUpperCase();
  if (old) { const pc = { id: Date.now(), name: 'My PC', code: old }; pcs.push(pc); activePcId = pc.id; savePcs(); }
} else if (!pcs.find(p => p.id === activePcId)) {
  activePcId = pcs[0].id;
}
let code = (getActivePc() || {}).code || '';

function setManifest() {
  let l = document.querySelector('link[rel=manifest]');
  if (!l) { l = document.createElement('link'); l.rel = 'manifest'; document.head.appendChild(l); }
  l.href = '/manifest.webmanifest' + (code ? '?k=' + encodeURIComponent(code) : '');
}
setManifest();

// ------------------------------------------------------------ connection
let ws = null, ready = false, retry = 0, authFailed = false, retryT;
let monitors = [], activeMonitor = 0;

function setStatus(state, text) {
  const d = $('#dot'); d.className = 'dot' + (state === 'on' ? ' on' : state === 'off' ? ' off' : '');
  $('#host').textContent = text;
  const st = $('#statusText'); if (st) st.textContent = state === 'on' ? 'Connected' : text;
}
function showOverlay(title, text, showForm = true) {
  $('#ovTitle').textContent = title; $('#ovText').textContent = text;
  $('#pairForm').style.display = showForm ? '' : 'none';
  const rb = $('#retryBtn'); if (rb) rb.hidden = showForm;
  $('#overlay').classList.remove('hidden');
  if (showForm) { $('#codeBox').value = code; }
}
const hideOverlay = () => $('#overlay').classList.add('hidden');
const rb = $('#retryBtn');
if (rb) rb.addEventListener('click', () => { hideOverlay(); retry = 0; connect(); });

function connect() {
  clearTimeout(retryT);
  const pc = getActivePc();
  if (!pc) { showOverlay('Pair with your PC', 'Enter the pairing code shown when PC Remote starts on your PC.'); return; }
  code = pc.code;
  const wsBase = pc.ip
    ? `ws://${pc.ip.includes(':') ? pc.ip : pc.ip + ':8765'}`
    : RELAY;
  if (!wsBase) { setStatus('wait', 'Loading…'); return; }
  if (ws && ws.readyState <= 1) return;
  authFailed = false;
  setStatus('wait', 'Connecting…');
  ws = new WebSocket(`${wsBase}/ws?k=${encodeURIComponent(code)}`);
  ws.binaryType = 'blob';
  ws.onmessage = e => {
    // Binary = screen frame JPEG
    if (e.data instanceof Blob) {
      const url = URL.createObjectURL(e.data);
      const old = shot.src;
      shot.onload = () => { if (old.startsWith('blob:')) URL.revokeObjectURL(old); frames++; shotMsg.style.display = 'none'; };
      shot.src = url;
      return;
    }
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'hello') {
      ready = true; retry = 0; hideOverlay();
      setStatus('on', m.host || 'Connected');
      if (pc.name === 'My PC' || !pc.name) { pc.name = m.host || 'My PC'; savePcs(); }
      if (new URLSearchParams(location.search).get('k') !== code) {
        history.replaceState(null, '', '/?k=' + encodeURIComponent(code));
        setManifest();
      }
      monitors = m.monitors || []; activeMonitor = 0;
      renderMonitors();
      renderLaunchers(m.launchers || []);
      renderPcList();
    } else if (m.t === 'auth' && !m.ok) {
      authFailed = true;
      if (m.reason === 'locked') showOverlay('Too many tries', 'Wait 5 minutes, then try again.');
      else showOverlay('Wrong code', 'Check the pairing code on your PC and try again.');
      setStatus('off', 'Not paired');
    } else if (m.t === 'waiting') {
      setStatus('wait', 'Waiting for PC…');
    } else if (m.t === 'host_gone') {
      ready = false; stopScreen();
      setStatus('off', 'PC disconnected'); renderPcList();
    } else if (m.t === 'pong') {
      $('#host').title = `${Math.round(performance.now() - m.id)} ms`;
    }
  };
  ws.onclose = () => {
    ready = false; stopScreen();
    if (authFailed) return;
    setStatus('off', 'Reconnecting…'); renderPcList();
    if (retry > 3) showOverlay('Can\'t reach relay', 'Make sure the agent is running on your PC.', false);
    retryT = setTimeout(connect, Math.min(4000, 400 * 2 ** retry++));
  };
}
function send(o) { if (ready && ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (!ws || ws.readyState > 1)) { retry = 0; connect(); }
});
setInterval(() => send({ t: 'ping', id: performance.now() }), 10000);

$('#pairForm').addEventListener('submit', e => {
  e.preventDefault();
  const newCode = $('#codeBox').value.trim().toUpperCase().replace(/\s+/g, '');
  if (!newCode) return;
  let pc = getActivePc();
  if (pc) { pc.code = newCode; savePcs(); }
  else { pc = { id: Date.now(), name: 'My PC', code: newCode }; pcs.push(pc); activePcId = pc.id; savePcs(); }
  code = newCode;
  setManifest(); hideOverlay(); retry = 0;
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  connect();
});
$('#forget').addEventListener('click', () => {
  const ap = getActivePc();
  if (ap) { pcs = pcs.filter(p => p.id !== ap.id); savePcs(); }
  if (pcs.length > 0) {
    activePcId = pcs[0].id; code = pcs[0].code;
    if (ws) { ws.onclose = null; ws.close(); ws = null; ready = false; }
    retry = 0; renderPcList(); connect();
  } else {
    activePcId = 0; code = '';
    history.replaceState(null, '', '/');
    if (ws) { ws.onclose = null; ws.close(); ws = null; ready = false; }
    setStatus('off', 'Not paired');
    showOverlay('Pair with your PC', 'Enter the pairing code shown when PC Remote starts on your PC.');
  }
});

// ------------------------------------------------------------ tabs
let currentTab = 'mouse';
function showTab(name) {
  currentTab = name;
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  if (name === 'screen') startScreen(); else stopScreen();
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#kbBtn').addEventListener('click', () => { showTab('keys'); $('#typeBox').focus(); });

// ------------------------------------------------------------ trackpad
const pad = $('#pad'), strip = $('#scrollStrip');
const acc = { dx: 0, dy: 0, h: 0, v: 0 }; let raf = false;
function flush() {
  raf = false;
  if (acc.dx || acc.dy) { send({ t: 'move', dx: +acc.dx.toFixed(2), dy: +acc.dy.toFixed(2) }); acc.dx = acc.dy = 0; }
  if (acc.h || acc.v) { send({ t: 'scroll', h: +acc.h.toFixed(1), v: +acc.v.toFixed(1) }); acc.h = acc.v = 0; }
}
const queue = () => { if (!raf) { raf = true; requestAnimationFrame(flush); } };
function addScroll(dx, dy) {
  const k = S.scrollSpd, dir = S.natural ? 1 : -1;
  acc.v += dy * k * dir; acc.h += -dx * k * dir; queue();
}

let g = null, holdT = null; const last = {};
function ripple(x, y) {
  const r = pad.getBoundingClientRect(), el = document.createElement('div');
  el.className = 'ripple'; el.style.left = (x - r.left) + 'px'; el.style.top = (y - r.top) + 'px';
  pad.appendChild(el); setTimeout(() => el.remove(), 400);
}
pad.addEventListener('touchstart', e => {
  e.preventDefault(); pad.classList.add('used');
  const onStrip = e.target.closest('#scrollStrip');
  if (!g) {
    g = { t0: performance.now(), maxF: 0, moved: 0, drag: false, strip: !!onStrip };
    if (g.strip) strip.classList.add('active');
    clearTimeout(holdT);
    if (!g.strip) holdT = setTimeout(() => {
      if (g && g.maxF === 1 && g.moved < 10) { g.drag = true; send({ t: 'down', b: 'left' }); pad.classList.add('dragging'); buzz(35); }
    }, 450);
  }
  g.maxF = Math.max(g.maxF, e.touches.length);
  if (e.touches.length > 1) clearTimeout(holdT);
  for (const t of e.changedTouches) last[t.identifier] = { x: t.clientX, y: t.clientY };
}, { passive: false });

pad.addEventListener('touchmove', e => {
  e.preventDefault(); if (!g) return;
  let sx = 0, sy = 0, n = 0;
  for (const t of e.changedTouches) {
    const p = last[t.identifier]; if (!p) continue;
    sx += t.clientX - p.x; sy += t.clientY - p.y; n++;
    last[t.identifier] = { x: t.clientX, y: t.clientY };
  }
  if (!n) return;
  const dx = sx / n, dy = sy / n;
  g.moved += Math.hypot(dx, dy);
  if (g.moved > 10) clearTimeout(holdT);
  if (g.strip) { addScroll(0, dy * 1.5); return; }
  if (e.touches.length >= 2) { addScroll(dx, dy); return; }
  if (g.maxF > 1) return;
  const speed = Math.hypot(dx, dy);
  const f = S.sens * (1 + S.accel * Math.min(speed, 40) / 8);
  acc.dx += dx * f; acc.dy += dy * f; queue();
}, { passive: false });

function endTouch(e) {
  e.preventDefault();
  for (const t of e.changedTouches) delete last[t.identifier];
  if (e.touches.length || !g) return;
  clearTimeout(holdT);
  const dur = performance.now() - g.t0;
  const t = e.changedTouches[0];
  if (g.drag) { send({ t: 'up', b: 'left' }); pad.classList.remove('dragging'); }
  else if (!g.strip && dur < 260 && g.moved < 12) {
    const b = g.maxF >= 3 ? 'middle' : g.maxF === 2 ? 'right' : 'left';
    send({ t: 'click', b }); buzz(); if (t) ripple(t.clientX, t.clientY);
  }
  strip.classList.remove('active');
  g = null;
}
pad.addEventListener('touchend', endTouch, { passive: false });
pad.addEventListener('touchcancel', endTouch, { passive: false });

$$('[data-btn]').forEach(b => {
  const btn = b.dataset.btn; let isDown = false;
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); isDown = true; b.classList.add('held'); send({ t: 'down', b: btn }); buzz(); });
  const up = () => { if (!isDown) return; isDown = false; b.classList.remove('held'); send({ t: 'up', b: btn }); };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  b.addEventListener('contextmenu', e => e.preventDefault());
});

// ------------------------------------------------------------ modifiers
const mods = { ctrl: 0, alt: 0, shift: 0, win: 0 };
const lastTapMod = {};
function paintMods() { $$('[data-mod]').forEach(b => { const s = mods[b.dataset.mod]; b.classList.toggle('on', s === 1); b.classList.toggle('locked', s === 2); }); }
$$('[data-mod]').forEach(b => b.addEventListener('click', () => {
  const m = b.dataset.mod, now = Date.now();
  if (mods[m] === 1 && now - (lastTapMod[m] || 0) < 350) mods[m] = 2;
  else mods[m] = mods[m] ? 0 : 1;
  lastTapMod[m] = now; paintMods(); buzz(8);
}));
const activeMods = () => Object.keys(mods).filter(m => mods[m]);
function consumeMods() { for (const m in mods) if (mods[m] === 1) mods[m] = 0; paintMods(); }
function key(k, extraMods = []) {
  const m = [...new Set([...extraMods, ...activeMods()])];
  send({ t: 'key', k, mods: m }); consumeMods();
}

function bindPress(el, fire) {
  let rT, iT;
  const stop = () => { clearTimeout(rT); clearInterval(iT); el.classList.remove('pressed'); };
  el.addEventListener('pointerdown', e => {
    e.preventDefault(); fire(); buzz(8); el.classList.add('pressed');
    if (el.hasAttribute('data-repeat')) rT = setTimeout(() => { iT = setInterval(fire, 70); }, 380);
  });
  el.addEventListener('pointerup', stop); el.addEventListener('pointerleave', stop); el.addEventListener('pointercancel', stop);
  el.addEventListener('contextmenu', e => e.preventDefault());
}
$$('[data-key]').forEach(b => bindPress(b, () => key(b.dataset.key)));
$$('[data-key-direct]').forEach(b => bindPress(b, () => send({ t: 'key', k: b.dataset.keyDirect, mods: [] })));
$$('[data-combo]').forEach(b => bindPress(b, () => {
  const parts = b.dataset.combo.split('+'); const k = parts.pop(); send({ t: 'key', k, mods: parts });
}));

// ------------------------------------------------------------ live typing
const tb = $('#typeBox'), SENT = '​';
let prev = SENT;
const tbWrap = tb.parentElement;
const paintTb = () => tbWrap.classList.toggle('has-text', tb.value.length > 1);
const resetBox = () => { tb.value = SENT; prev = SENT; paintTb(); };
resetBox();
$('#tbClear').addEventListener('click', () => { resetBox(); });
tb.addEventListener('focus', () => { if (!tb.value.startsWith(SENT)) resetBox(); });
tb.addEventListener('input', () => {
  let v = tb.value, i = 0;
  while (i < prev.length && i < v.length && prev[i] === v[i]) i++;
  const del = prev.length - i, add = v.slice(i);
  if (del) send({ t: 'bs', n: del });
  if (add) {
    if (activeMods().length && add.length === 1) key(add.toLowerCase());
    else send({ t: 'text', s: add });
  }
  if (!v.startsWith(SENT)) { v = SENT + v; tb.value = v; }
  if (v.length > 300) { resetBox(); v = SENT; }
  prev = v; paintTb();
});
tb.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); key('enter'); resetBox(); }
  else if (e.key === 'Tab') { e.preventDefault(); key('tab'); }
});

// ------------------------------------------------------------ screen view (via WS binary frames)
const shot = $('#shot'), shotMsg = $('#shotMsg');
let screenOn = false, frames = 0, fpsT = null, tapMode = 'left';

function renderMonitors() {
  const sel = $('#monitorSel');
  if (!sel) return;
  if (monitors.length <= 1) { sel.setAttribute('hidden', ''); return; }
  sel.removeAttribute('hidden');
  sel.innerHTML = '';
  monitors.forEach((m, i) => {
    const btn = document.createElement('button');
    btn.innerHTML = `<svg><use href="#i-monitor"/></svg><span>${i === 0 ? 'Main' : 'Display ' + (i + 1)}</span>`;
    if (i === activeMonitor) btn.classList.add('on');
    btn.addEventListener('click', () => {
      if (activeMonitor === i) return;
      activeMonitor = i; renderMonitors();
      sz = 1; szX = 0; szY = 0; szApply();
      if (screenOn) {
        const ww = Math.min(1920, Math.round(shot.parentElement.clientWidth * (window.devicePixelRatio || 1) * 1.2));
        send({ t: 'screen_start', w: ww, q: 55, monitor: i });
      }
    });
    sel.appendChild(btn);
  });
}

function startScreen() {
  if (screenOn) return;
  screenOn = true; frames = 0;
  fpsT = setInterval(() => { $('#fps').textContent = frames + ' fps'; frames = 0; }, 1000);
  const w = Math.min(1920, Math.round(shot.parentElement.clientWidth * (window.devicePixelRatio || 1) * 1.2));
  send({ t: 'screen_start', w, q: 55, monitor: activeMonitor });
}
function stopScreen() {
  if (!screenOn) return;
  screenOn = false; clearInterval(fpsT);
  send({ t: 'screen_stop' });
}

$('#tapClick').addEventListener('click', () => { tapMode = 'left'; $('#tapClick').classList.add('on'); $('#tapMove').classList.remove('on'); });
$('#tapMove').addEventListener('click', () => { tapMode = null; $('#tapMove').classList.add('on'); $('#tapClick').classList.remove('on'); });

// ---- pinch-to-zoom + tap on screen ----
const shotWrap = shot.parentElement;
let sz = 1, szX = 0, szY = 0;
const szPts = {};
let szPin = null, szPan = null, szTap = null, szMoved = false;

function szApply() {
  shot.style.transform = sz === 1 && szX === 0 && szY === 0 ? '' : `translate(${szX}px,${szY}px) scale(${sz})`;
}
function szClamp() {
  if (sz <= 1) { sz = 1; szX = 0; szY = 0; return; }
  const cW = shotWrap.clientWidth, iH = shot.clientHeight || cW * 0.5625;
  szX = Math.max(cW * (1 - sz), Math.min(0, szX));
  szY = Math.max(iH * (1 - sz), Math.min(0, szY));
}

shotWrap.addEventListener('touchstart', e => {
  e.preventDefault();
  for (const t of e.changedTouches) szPts[t.identifier] = {x: t.clientX, y: t.clientY};
  const ids = Object.keys(szPts);
  if (ids.length >= 2) {
    const a = szPts[ids[0]], b = szPts[ids[1]];
    const rect = shotWrap.getBoundingClientRect();
    szPin = {
      dist: Math.hypot(b.x - a.x, b.y - a.y),
      s0: sz, x0: szX, y0: szY,
      cx: (a.x + b.x) / 2 - rect.left,
      cy: (a.y + b.y) / 2 - rect.top
    };
    szPan = null; szTap = null;
  } else if (ids.length === 1) {
    const t = e.changedTouches[0];
    szPan = {lx: t.clientX, ly: t.clientY, x0: szX, y0: szY};
    szTap = {x: t.clientX, y: t.clientY}; szMoved = false;
  }
}, {passive: false});

shotWrap.addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) szPts[t.identifier] = {x: t.clientX, y: t.clientY};
  const ids = Object.keys(szPts);
  if (szPin && ids.length >= 2) {
    const a = szPts[ids[0]], b = szPts[ids[1]];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const newSz = Math.max(1, Math.min(5, szPin.s0 * dist / szPin.dist));
    szX = szPin.cx - (szPin.cx - szPin.x0) * (newSz / szPin.s0);
    szY = szPin.cy - (szPin.cy - szPin.y0) * (newSz / szPin.s0);
    sz = newSz; szClamp(); szApply();
  } else if (szPan && ids.length === 1) {
    const t = e.changedTouches[0];
    if (Math.hypot(t.clientX - szPan.lx, t.clientY - szPan.ly) > 5) szMoved = true;
    if (sz > 1) {
      szX = szPan.x0 + (t.clientX - szPan.lx);
      szY = szPan.y0 + (t.clientY - szPan.ly);
      szClamp(); szApply();
    }
  }
}, {passive: false});

function szEnd(e) {
  e.preventDefault();
  for (const t of e.changedTouches) delete szPts[t.identifier];
  const remaining = Object.keys(szPts).length;
  if (remaining === 0) {
    if (!szMoved && szTap) {
      const r = shot.getBoundingClientRect();
      if (r.width > 0) send({ t: 'abs', x: (szTap.x - r.left) / r.width, y: (szTap.y - r.top) / r.height, click: tapMode });
      buzz();
    }
    if (sz < 1.1) { sz = 1; szX = 0; szY = 0; szApply(); }
    szPin = null; szPan = null; szTap = null;
  } else if (remaining === 1) {
    szPin = null;
    const id = Object.keys(szPts)[0];
    szPan = {lx: szPts[id].x, ly: szPts[id].y, x0: szX, y0: szY};
  }
}
shotWrap.addEventListener('touchend', szEnd, {passive: false});
shotWrap.addEventListener('touchcancel', szEnd, {passive: false});

// ------------------------------------------------------------ power
$$('[data-power]').forEach(b => {
  const a = b.dataset.power;
  if (!b.hasAttribute('data-hold')) { b.addEventListener('click', () => { send({ t: 'power', a }); buzz(); toast(b.textContent.trim() + ' sent'); }); return; }
  let t;
  const cancel = () => { clearTimeout(t); b.classList.remove('charging'); };
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); b.classList.add('charging'); buzz(8);
    t = setTimeout(() => { b.classList.remove('charging'); send({ t: 'power', a }); buzz(60); toast(b.textContent.trim() + ' sent'); }, 1000);
  });
  b.addEventListener('pointerup', cancel); b.addEventListener('pointerleave', cancel); b.addEventListener('pointercancel', cancel);
  b.addEventListener('contextmenu', e => e.preventDefault());
});

// ------------------------------------------------------------ launchers / url
function renderLaunchers(names) {
  const box = $('#launchers'); box.innerHTML = '';
  names.forEach((n, i) => {
    const b = document.createElement('button');
    b.innerHTML = '<svg><use href="#i-open"/></svg><span></span>';
    b.querySelector('span').textContent = n;
    b.addEventListener('click', () => { send({ t: 'launch', i }); buzz(); toast('Opening ' + n); });
    box.appendChild(b);
  });
}
$('#urlForm').addEventListener('submit', e => {
  e.preventDefault(); const u = $('#urlBox').value.trim(); if (!u) return;
  send({ t: 'url', u }); $('#urlBox').value = ''; $('#urlBox').blur(); toast('Opening on PC');
});

// ------------------------------------------------------------ PC switcher
function switchToPc(id) {
  activePcId = id; savePcs();
  code = (getActivePc() || {}).code || '';
  if (ws) { ws.onclose = null; ws.close(); ws = null; ready = false; }
  retry = 0; renderPcList(); connect();
}
function renderPcList() {
  const box = $('#pcList'); if (!box) return;
  box.innerHTML = '';
  const ap = getActivePc();
  pcs.forEach(pc => {
    const row = document.createElement('div');
    row.className = 'pc-row' + (ap && pc.id === ap.id ? ' active-pc' : '');
    const dot = document.createElement('span');
    dot.className = 'dot' + (ready && ap && pc.id === ap.id ? ' on' : '');
    const name = document.createElement('span');
    name.className = 'pc-row-name';
    name.textContent = pc.name;
    if (pc.ip) { const tag = document.createElement('span'); tag.className = 'pc-row-tag'; tag.textContent = 'local'; name.appendChild(tag); }
    const btn = document.createElement('button');
    btn.className = 'pc-row-btn' + (ap && pc.id === ap.id ? '' : ' accent');
    btn.textContent = ap && pc.id === ap.id ? (ready ? 'Active' : 'Connecting…') : 'Connect';
    btn.disabled = !!(ap && pc.id === ap.id);
    if (!(ap && pc.id === ap.id)) btn.addEventListener('click', () => { buzz(); switchToPc(pc.id); });
    const del = document.createElement('button');
    del.className = 'pc-row-del'; del.textContent = '×'; del.setAttribute('aria-label', 'Remove');
    del.addEventListener('click', () => {
      if (pcs.length <= 1) { toast('Add another PC before removing this one'); return; }
      pcs = pcs.filter(p => p.id !== pc.id); savePcs();
      if (ap && pc.id === ap.id) switchToPc(pcs[0].id); else renderPcList();
    });
    row.append(dot, name, btn, del); box.appendChild(row);
  });
}
$('#addPcBtn').addEventListener('click', () => {
  const f = $('#addPcForm'); f.style.display = f.style.display === 'none' ? '' : 'none';
});
$('#cancelAddPc').addEventListener('click', () => { $('#addPcForm').style.display = 'none'; });
$('#saveNewPc').addEventListener('click', () => {
  const name = $('#newPcName').value.trim() || 'New PC';
  const ip = $('#newPcIp').value.trim().replace(/^https?:\/\//i, '');
  const c = $('#newPcHost').value.trim().toUpperCase();
  if (!c) { toast('Enter a pairing code'); return; }
  const pc = { id: Date.now(), name, code: c, ...(ip && { ip }) };
  pcs.push(pc); savePcs();
  $('#newPcName').value = ''; $('#newPcIp').value = ''; $('#newPcHost').value = '';
  $('#addPcForm').style.display = 'none';
  switchToPc(pc.id);
});

document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());

renderPcList();
// connect() is called after relay config loads (see top of file)
})();
