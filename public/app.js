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
  const ld = $('#lpDot'); if (ld) ld.className = d.className;
  const lh = $('#lpHost'); if (lh) lh.textContent = state === 'on' ? text : (st ? st.textContent : text);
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
      if (restoreTab) { const t = restoreTab; restoreTab = null; showTab(t); }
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
// ---- self-update: reload into the newest version when one is deployed ----
let restoreTab = null;
try { restoreTab = sessionStorage.getItem('pcr_tab'); sessionStorage.removeItem('pcr_tab'); } catch (e) {}
let appVersion = null, updateReady = false, lastTouch = Date.now();
['touchstart', 'pointerdown', 'keydown'].forEach(ev =>
  document.addEventListener(ev, () => { lastTouch = Date.now(); }, { capture: true, passive: true }));
async function checkVersion() {
  try {
    const r = await fetch('/api/version', { cache: 'no-store' });
    const { v } = await r.json();
    if (!v) return;
    if (!appVersion) { appVersion = v; return; }
    if (v !== appVersion) { updateReady = true; reloadIfIdle(); }
  } catch (e) {}
}
function reloadIfIdle() {
  if (!updateReady) return;
  // Never yank the app away mid-use: wait until it's in the background or untouched for 20s,
  // and not while you're watching the screen full screen.
  const idle = Date.now() - lastTouch > 20000 && !document.body.classList.contains('theater');
  if (!document.hidden && !idle) return;
  try { sessionStorage.setItem('pcr_tab', currentTab); sessionStorage.setItem('pcr_updated', '1'); } catch (e) {}
  location.reload();
}
checkVersion();
setInterval(checkVersion, 2 * 60 * 1000);
setInterval(reloadIfIdle, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastTouch = 0; checkVersion(); } });
try { if (sessionStorage.getItem('pcr_updated')) { sessionStorage.removeItem('pcr_updated'); setTimeout(() => toast('Updated to the latest version'), 600); } } catch (e) {}
function showTab(name) {
  currentTab = name;
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  if (name !== 'screen') exitTheater();
  if (name === 'screen') startScreen(); else stopScreen();
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#kbBtn').addEventListener('click', () => { showTab('keys'); $('#typeBox').focus(); });

// ------------------------------------------------------------ trackpad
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

// One function so the phone trackpad and the laptop-mode trackpad share every gesture.
function bindTrackpad(pad, strip) {
  let g = null, holdT = null; const last = {};
  function ripple(x, y) {
    const r = pad.getBoundingClientRect(), el = document.createElement('div');
    el.className = 'ripple'; el.style.left = (x - r.left) + 'px'; el.style.top = (y - r.top) + 'px';
    pad.appendChild(el); setTimeout(() => el.remove(), 400);
  }
  pad.addEventListener('touchstart', e => {
    e.preventDefault(); pad.classList.add('used');
    const onStrip = strip && strip.contains(e.target);
    if (!g) {
      g = { t0: performance.now(), maxF: 0, moved: 0, drag: false, strip: !!onStrip };
      if (g.strip && strip) strip.classList.add('active');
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
    if (strip) strip.classList.remove('active');
    g = null;
  }
  pad.addEventListener('touchend', endTouch, { passive: false });
  pad.addEventListener('touchcancel', endTouch, { passive: false });
}
bindTrackpad($('#pad'), $('#scrollStrip'));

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
  if (typeof lpRenderMon === 'function') lpRenderMon();
}

function startScreen() {
  if (screenOn) return;
  screenOn = true; frames = 0;
  fpsT = setInterval(() => { $('#fps').textContent = $('#fpsT').textContent = frames + ' fps'; frames = 0; }, 1000);
  send({ t: 'screen_start', w: frameWidth(), q: 55, monitor: activeMonitor });
}
// Ask the PC for frames sized to how big the picture is drawn on the phone.
function frameWidth() {
  const r = shot.parentElement.getBoundingClientRect();
  const big = document.body.classList.contains('theater') || document.body.classList.contains('laptop');
  const longSide = big ? Math.max(r.width, r.height * 16 / 9) : r.width;
  return Math.max(480, Math.min(1920, Math.round(longSide * (window.devicePixelRatio || 1) * 1.1)));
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
  const cW = shot.clientWidth || shotWrap.clientWidth, iH = shot.clientHeight || cW * 0.5625;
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
      cx: (a.x + b.x) / 2 - rect.left - shot.offsetLeft,
      cy: (a.y + b.y) / 2 - rect.top - shot.offsetTop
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

// ---- full-screen ("theater") view ----
function fitShot() {
  if (!document.body.classList.contains('theater') && !document.body.classList.contains('laptop')) { shot.style.width = shot.style.height = ''; return; }
  const W = shotWrap.clientWidth, H = shotWrap.clientHeight;
  const ar = (shot.naturalWidth && shot.naturalHeight) ? shot.naturalWidth / shot.naturalHeight : 16 / 9;
  let w = W, h = W / ar;
  if (h > H) { h = H; w = H * ar; }
  shot.style.width = Math.round(w) + 'px'; shot.style.height = Math.round(h) + 'px';
}
let lastAr = 0;
shot.addEventListener('load', () => {
  const ar = shot.naturalWidth / shot.naturalHeight;
  if (Math.abs(ar - lastAr) > 0.001) { lastAr = ar; fitShot(); }
});
function resetZoom() { sz = 1; szX = 0; szY = 0; szApply(); }
function enterTheater() {
  document.body.classList.add('theater');
  resetZoom(); fitShot();
  const el = document.documentElement;  // Android/desktop: hide the browser bars too
  if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  if (screenOn) send({ t: 'screen_start', w: frameWidth(), q: 55, monitor: activeMonitor });
  buzz();
}
function exitTheater() {
  if (!document.body.classList.contains('theater')) return;
  document.body.classList.remove('theater');
  resetZoom(); fitShot();
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  if (screenOn) send({ t: 'screen_start', w: frameWidth(), q: 55, monitor: activeMonitor });
}
$('#expandBtn').addEventListener('click', enterTheater);
$('#collapseBtn').addEventListener('click', exitTheater);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) exitTheater(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') exitTheater(); });
window.addEventListener('resize', () => { fitShot(); szClamp(); szApply(); });
$('#theaterKb').addEventListener('click', () => { exitTheater(); showTab('keys'); $('#typeBox').focus(); });
function paintTapMode() {
  $('#theaterTap span').textContent = tapMode ? 'Tap = click' : 'Tap = move';
  $('#tapClick').classList.toggle('on', !!tapMode); $('#tapMove').classList.toggle('on', !tapMode);
}
$('#theaterTap').addEventListener('click', () => { tapMode = tapMode ? null : 'left'; paintTapMode(); buzz(8); });
$('#tapClick').addEventListener('click', paintTapMode); $('#tapMove').addEventListener('click', paintTapMode);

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

// ============================================================ laptop mode (iPhone Duo)
// Fold the Duo like a laptop: the PC screen fills the top half, a MacBook-style
// keyboard and trackpad fill the bottom half. Uses Safari's fold APIs when they're
// on (Device Posture + Viewport Segments); the laptop button always works too.
const lpEl = $('#laptop'), lpDisplay = $('#lpDisplay'), lpDeck = $('#lpDeck'), lpKbd = $('#lpKbd'), lpPad = $('#lpPad');
if (S.lpAuto === undefined) S.lpAuto = true;
if (S.lpSound === undefined) S.lpSound = true;
if (!S.lpFinish) S.lpFinish = 'sky';
let lpOn = false, lpManual = false, lpDismissed = false, lpHome = null;

// ---- fold detection
function foldState() {
  const segs = window.viewport && window.viewport.segments;
  if (segs && segs.length === 2) {
    const [a, b] = segs[0].y <= segs[1].y ? segs : [segs[1], segs[0]];
    if (Math.abs(a.x - b.x) < 4 && b.y >= a.y + a.height - 1) return { laptop: true, top: a, bottom: b };  // stacked = laptop pose
    return { laptop: false };                                                                              // side by side = book pose
  }
  const folded = navigator.devicePosture && navigator.devicePosture.type === 'folded';
  return { laptop: !!folded && innerHeight > innerWidth };
}
const foldApis = () => !!(navigator.devicePosture || (window.viewport && 'segments' in window.viewport));
function paintDetect() {
  const el = $('#lpDetect'); if (!el) return;
  el.innerHTML = foldApis()
    ? '<b class="ok">●</b> Fold detection is on. Fold your phone like a laptop and this mode opens by itself.'
    : '<b class="warn">●</b> To switch automatically, turn on fold detection in iPhone <b>Settings → Apps → Safari → Advanced → Feature Flags</b>: <b>Device Posture API</b> and <b>Viewport Segments API</b>. Until then, use the laptop button at the top of the app.';
}

// ---- layout: put the top half exactly above the fold, the deck below it
function layoutLaptop() {
  if (!lpOn) return;
  const f = foldState(), H = innerHeight;
  let topH = Math.round(H / 2), hinge = 0;
  if (f.top && f.bottom) { topH = Math.round(f.top.y + f.top.height); hinge = Math.max(0, Math.round(f.bottom.y - topH)); }
  lpEl.style.setProperty('--lp-top', topH + 'px');
  lpEl.style.setProperty('--lp-hinge', hinge + 'px');
  // size keys from the deck: as big as a MacBook's, but always leave room for the trackpad
  const deckH = H - topH - hinge, W = lpDeck.clientWidth || innerWidth;
  const kbW = W * 0.955, unit = kbW / 15.6;
  const fixed = 26 + 18 + parseFloat(getComputedStyle(lpDeck).paddingBottom || 0);
  let kh = Math.min(unit * 0.93, (deckH - fixed - 96) / 5.85);
  let showPad = true;
  if (kh < 22) { kh = Math.min(unit * 0.93, (deckH - fixed) / 5.85); showPad = false; }
  lpEl.style.setProperty('--kh', Math.max(16, kh).toFixed(1) + 'px');
  lpPad.style.display = showPad ? '' : 'none';
  if (showPad) {
    const left = deckH - fixed - kh * 5.85 - 10;
    const pH = Math.max(80, left), pW = Math.min(W * 0.6, pH * 1.8);
    lpPad.style.width = Math.round(pW) + 'px'; lpPad.style.height = Math.round(Math.min(pH, pW / 1.45)) + "px";
  }
  fitShot(); szClamp(); szApply();
}

function enterLaptop() {
  if (lpOn) { layoutLaptop(); return; }
  lpOn = true;
  exitTheater();
  lpHome = { parent: shotWrap.parentNode, next: shotWrap.nextSibling };
  lpDisplay.appendChild(shotWrap);                 // the live PC screen moves to the top half
  document.body.classList.add('laptop');
  document.body.dataset.finish = S.lpFinish;
  resetZoom(); layoutLaptop();
  if (!screenOn) startScreen(); else send({ t: 'screen_start', w: frameWidth(), q: 55, monitor: activeMonitor });
  lpRenderMon(); paintLpTap();
}
function exitLaptop() {
  if (!lpOn) return;
  lpOn = false;
  document.body.classList.remove('laptop');
  if (lpHome) lpHome.parent.insertBefore(shotWrap, lpHome.next);
  resetZoom(); fitShot();
  if (currentTab !== 'screen') stopScreen();
  else send({ t: 'screen_start', w: frameWidth(), q: 55, monitor: activeMonitor });
  lpReleaseMods();
}
function updateLaptop() {
  const f = foldState();
  if (!f.laptop) lpDismissed = false;              // unfolding re-arms automatic switching
  const want = lpManual || (S.lpAuto && f.laptop && !lpDismissed);
  if (want) enterLaptop(); else exitLaptop();
}
if (navigator.devicePosture) navigator.devicePosture.addEventListener('change', updateLaptop);
addEventListener('resize', () => { updateLaptop(); layoutLaptop(); });
addEventListener('orientationchange', () => setTimeout(() => { updateLaptop(); layoutLaptop(); }, 250));
$('#lpBtn').addEventListener('click', () => { lpManual = true; updateLaptop(); buzz(); });
$('#lpOpen').addEventListener('click', () => { lpManual = true; updateLaptop(); });
$('#lpExit').addEventListener('click', () => { lpManual = false; if (foldState().laptop) lpDismissed = true; updateLaptop(); });

// ---- status bar on the deck
function lpRenderMon() {
  const box = $('#lpMon'); box.innerHTML = '';
  if (monitors.length <= 1) return;
  monitors.forEach((m, i) => {
    const b = document.createElement('button'); b.className = 'lp-tool' + (i === activeMonitor ? ' on' : '');
    b.textContent = i === 0 ? 'Main' : 'Display ' + (i + 1);
    b.addEventListener('click', () => { const btn = $('#monitorSel').children[i]; if (btn) btn.click(); lpRenderMon(); });
    box.appendChild(b);
  });
}
function paintLpTap() { $('#lpTap').textContent = tapMode ? 'Tap = click' : 'Tap = move'; }
$('#lpTap').addEventListener('click', () => { tapMode = tapMode ? null : 'left'; paintLpTap(); if (typeof paintTapMode === 'function') paintTapMode(); });
function paintLpSound() { $('#lpSound').classList.toggle('off', !S.lpSound); $('#lpSoundSet').checked = S.lpSound; }
$('#lpSound').addEventListener('click', () => { S.lpSound = !S.lpSound; saveS(); paintLpSound(); });
$('#lpSoundSet').addEventListener('change', e => { S.lpSound = e.target.checked; saveS(); paintLpSound(); });
$('#lpAuto').checked = S.lpAuto;
$('#lpAuto').addEventListener('change', e => { S.lpAuto = e.target.checked; saveS(); updateLaptop(); });
function paintFinish() {
  document.body.dataset.finish = S.lpFinish;
  $$('.lp-swatch').forEach(b => b.classList.toggle('on', b.dataset.finish === S.lpFinish));
}
$$('.lp-swatch').forEach(b => b.addEventListener('click', () => { S.lpFinish = b.dataset.finish; saveS(); paintFinish(); }));

// ---- key click sound (Web Audio, generated, no files)
let actx = null, clickBuf = null;
function keyClick() {
  if (!S.lpSound) return;
  try {
    if (!actx) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      const n = Math.round(actx.sampleRate * 0.018); clickBuf = actx.createBuffer(1, n, actx.sampleRate);
      const d = clickBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 6);
    }
    if (actx.state === 'suspended') actx.resume();
    const src = actx.createBufferSource(), flt = actx.createBiquadFilter(), gain = actx.createGain();
    src.buffer = clickBuf; flt.type = 'bandpass'; flt.frequency.value = 2400; flt.Q.value = 0.9; gain.gain.value = 0.35;
    src.connect(flt).connect(gain).connect(actx.destination); src.start();
  } catch (e) {}
}

// ---- the keyboard
const I = {  // tiny function-row icons
  task: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="7" height="6" rx="1"/><rect x="14" y="5" width="7" height="6" rx="1"/><rect x="3" y="14" width="7" height="5" rx="1"/><rect x="14" y="14" width="7" height="5" rx="1"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  desk: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 20h8"/></svg>',
  snip: '<svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M11 6v12L3 12zM20 6v12l-8-6z" class="solid"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M3 6v12l8-6z" class="solid"/><path d="M15 6.5v11M19.5 6.5v11"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M4 6v12l8-6zM13 6v12l8-6z" class="solid"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/></svg>',
  vdn: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 10a3 3 0 0 1 0 4"/></svg>',
  vup: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
};
// fn-row: icon actions by default, real F1–F12 with fn held
const FN = [
  ['task', 'tab', ['win']], ['search', 's', ['win']], ['mic', 'h', ['win']], ['desk', 'd', ['win']],
  ['snip', 's', ['win', 'shift']], ['folder', 'e', ['win']], ['prev', 'prev'], ['play', 'playpause'],
  ['next', 'next'], ['mute', 'volume_mute'], ['vdn', 'volume_down'], ['vup', 'volume_up'],
];
const ch = (c, s) => ({ c, s });            // character key: unshifted, shifted
const ROWS = [
  [{ k: 'esc', w: 1.5, word: 'esc', al: 'l' }, ...FN.map((f, i) => ({ fn: i + 1, icon: f[0], act: f })), { k: 'lock', w: 1.5, icon: 'lock', hold: true }],
  ['`~', '1!', '2@', '3#', '4$', '5%', '6^', '7&', '8*', '9(', '0)', '-_', '=+'].map(p => ch(p[0], p[1])).concat([{ k: 'backspace', w: 2, word: 'delete', al: 'r', rep: true }]),
  [{ k: 'tab', w: 1.5, word: 'tab', al: 'l' }, ...'qwertyuiop'.split('').map(c => ch(c)), ch('[', '{'), ch(']', '}'), { c: '\\', s: '|', w: 1.5 }],
  [{ caps: true, w: 1.8, word: 'caps lock', al: 'l' }, ...'asdfghjkl'.split('').map(c => ch(c)), ch(';', ':'), ch("'", '"'), { k: 'enter', w: 2.2, word: 'return', al: 'r' }],
  [{ mod: 'shift', w: 2.35, word: 'shift', al: 'l' }, ...'zxcvbnm'.split('').map(c => ch(c)), ch(',', '<'), ch('.', '>'), ch('/', '?'), { mod: 'shift', w: 2.65, word: 'shift', al: 'r' }],
  [{ mod: 'fn', w: 1, word: 'fn', al: 'l' }, { mod: 'ctrl', w: 1, glyph: '⌃', word: 'control' }, { mod: 'alt', w: 1, glyph: '⌥', word: 'option' },
   { mod: 'cmd', w: 1.3, glyph: '⌘', word: 'command' }, { k: 'space', w: 5.4, c: ' ', rep: true }, { mod: 'cmd', w: 1.3, glyph: '⌘', word: 'command' },
   { mod: 'alt', w: 1, glyph: '⌥', word: 'option' }, { arrows: true, w: 3 }],
];
const lpm = { shift: 0, ctrl: 0, alt: 0, cmd: 0, fn: 0 }; let lpCaps = false; const lpLastTap = {};
function keyEl(def) {
  const b = document.createElement('button'); b.className = 'lk'; b.style.flexGrow = def.w || 1; b.style.flexBasis = 0;
  if (def.icon) { b.innerHTML = I[def.icon] + (def.fn ? `<small class="fnum">F${def.fn}</small>` : ''); b.classList.add('lk-fn'); }
  else if (def.glyph) { b.innerHTML = `<span class="g">${def.glyph}</span><small>${def.word}</small>`; b.classList.add('lk-mod'); }
  else if (def.word) { b.innerHTML = `<small class="w ${def.al || ''}">${def.word}</small>`; b.classList.add('lk-word'); }
  else if (def.c && def.s && !/[a-z]/.test(def.c)) b.innerHTML = `<span class="two"><i>${def.s.replace('<', '&lt;').replace('>', '&gt;')}</i><i>${def.c.replace('<', '&lt;')}</i></span>`;
  else if (def.c && def.c !== ' ') b.innerHTML = `<span class="g">${def.c.toUpperCase()}</span>`;
  if (def.caps) b.classList.add('lk-caps');
  if (def.mod) b.dataset.lmod = def.mod;
  return b;
}
function bindKey(b, def) {
  let rT, iT, holdT;
  const stop = () => { clearTimeout(rT); clearInterval(iT); clearTimeout(holdT); b.classList.remove('down'); };
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); b.classList.add('down'); keyClick();
    if (def.hold) {                       // lock needs a short hold so it never fires by accident
      b.classList.add('charging');
      holdT = setTimeout(() => { b.classList.remove('charging'); send({ t: 'power', a: 'lock' }); toast('PC locked'); }, 650);
      return;
    }
    lpFire(def);
    if (def.rep) rT = setTimeout(() => { iT = setInterval(() => lpFire(def, true), 55); }, 380);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => b.addEventListener(ev, () => { stop(); b.classList.remove('charging'); }));
  b.addEventListener('contextmenu', e => e.preventDefault());
}
function buildKeyboard() {
  lpKbd.innerHTML = '';
  ROWS.forEach((row, ri) => {
    const r = document.createElement('div'); r.className = 'lp-row' + (ri === 0 ? ' fnrow' : '');
    row.forEach(def => {
      if (def.arrows) {
        const box = document.createElement('div'); box.className = 'lp-arrows'; box.style.flexGrow = 3; box.style.flexBasis = 0;
        const mk = (k, lbl, cls) => { const d = { k, rep: true }; const b = keyEl({}); b.classList.add(cls); b.innerHTML = `<span class="g ar">${lbl}</span>`; bindKey(b, d); return b; };
        const mid = document.createElement('div'); mid.className = 'ud';
        mid.append(mk('up', '▲', 'half'), mk('down', '▼', 'half'));
        box.append(mk('left', '◀', 'lr'), mid, mk('right', '▶', 'lr'));
        r.appendChild(box); return;
      }
      const b = keyEl(def); bindKey(b, def); r.appendChild(b);
    });
    lpKbd.appendChild(r);
  });
}
function paintLpMods() {
  $$('#lpKbd [data-lmod]').forEach(b => { const s = lpm[b.dataset.lmod]; b.classList.toggle('on', s === 1); b.classList.toggle('locked', s === 2); });
  $$('#lpKbd .lk-caps').forEach(b => b.classList.toggle('on', lpCaps));
  lpKbd.classList.toggle('fn-on', !!lpm.fn);
}
function lpReleaseMods() { for (const m in lpm) lpm[m] = 0; paintLpMods(); }
function lpConsume() { for (const m in lpm) if (lpm[m] === 1) lpm[m] = 0; paintLpMods(); }
function lpFire(def, repeat) {
  if (def.mod) {                                   // tap = next key only, double-tap = locked
    const m = def.mod, now = Date.now();
    lpm[m] = lpm[m] === 1 && now - (lpLastTap[m] || 0) < 350 ? 2 : (lpm[m] ? 0 : 1);
    lpLastTap[m] = now; paintLpMods(); return;
  }
  if (def.caps) { lpCaps = !lpCaps; paintLpMods(); return; }
  const mods = [];
  if (lpm.ctrl || lpm.cmd) mods.push('ctrl');      // ⌘ acts as Ctrl, so Mac shortcuts (⌘C, ⌘V, ⌘Z…) just work
  if (lpm.alt) mods.push('alt');
  if (lpm.shift) mods.push('shift');
  // Mac habits translated to Windows
  if (lpm.cmd && !lpm.ctrl) {
    if (def.k === 'tab') { send({ t: 'key', k: 'tab', mods: ['alt'] }); return lpConsume(); }           // ⌘Tab  → switch apps
    if (def.c === 'q') { send({ t: 'key', k: 'f4', mods: ['alt'] }); return lpConsume(); }              // ⌘Q    → close app
    if (def.k === 'space') { send({ t: 'key', k: 'win', mods: [] }); return lpConsume(); }              // ⌘Space→ Start / search
    if (def.k === 'backspace') { send({ t: 'key', k: 'backspace', mods: ['ctrl'] }); if (!repeat) lpConsume(); return; }
  }
  if (def.fn) {                                    // function row
    if (lpm.fn) send({ t: 'key', k: 'f' + def.fn, mods });
    else send({ t: 'key', k: def.act[1], mods: def.act[2] || [] });
    return lpConsume();
  }
  let k = def.k;
  if (lpm.fn) k = { backspace: 'delete', up: 'pageup', down: 'pagedown', left: 'home', right: 'end' }[k] || k;
  if (def.c !== undefined && k !== 'space' || (k === 'space' && !mods.length)) {
    const c = def.c !== undefined ? def.c : ' ';
    if (lpm.ctrl || lpm.cmd || lpm.alt) send({ t: 'key', k: c === ' ' ? 'space' : c, mods });
    else {
      let out = c;
      const letter = /[a-z]/.test(c);
      if (lpm.shift) out = def.s || (letter ? c.toUpperCase() : c);
      if (letter && lpCaps) out = lpm.shift ? c : c.toUpperCase();
      send({ t: 'text', s: out });
    }
  } else if (k) send({ t: 'key', k, mods });
  if (!repeat) lpConsume();
}
buildKeyboard();
bindTrackpad(lpPad, null);
paintDetect(); paintLpSound(); paintFinish();
updateLaptop();

renderPcList();
// connect() is called after relay config loads (see top of file)
})();
