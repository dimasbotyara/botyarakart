// BotyaraKart — main orchestration: screens, net, race loop.
import * as THREE from 'three';
import { KARTS, KART_BY_ID, NET, EMOTES, ITEMS } from './config.js';
import { AssetManager } from './assets.js';
import { Input } from './input.js';
import { Net } from './network.js';
import { TrackScene } from './track.js';
import { Kart, collideLocal } from './kart.js';
import { ItemsFX } from './items.js';
import { Hud, fmtTime } from './hud.js';
import { GameAudio } from './audio.js';

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ globals
let renderer, scene, camera;
let net = new Net();
let input = new Input();
let audio = new GameAudio();
let hud = new Hud();
let assets = new AssetManager();

let phase = 'boot';            // boot | menu | lobby | race
let myId = null, roomCode = null, isHost = false;
let selectedKart = localStorage.getItem('bk_kart') || 'kart-oobi';
let playerName = localStorage.getItem('bk_name') || '';
let lobbyState = { track: 'circuit', bots: 5, players: [] };
let trackJsonCache = new Map();

let trackScene = null;
let itemsFx = null;
let localKart = null;
let remotes = new Map();       // id -> {kart, buf:[], kartId}
let seenMissing = new Map();   // id -> ms when first missing from tick

let raceState = 'lobby';       // lobby | countdown | racing | results
let t0 = 0;
let pendingSpawn = false;
let myItem = -1;
let lastStateSend = 0;
let lastBeep = null;
let lastCountdownText = '';
let resultsShown = false;
let loadingRace = false;

const clock = new THREE.Clock();

// ------------------------------------------------------------------ boot
function initRenderer() {
  const canvas = $('game-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  scene = new THREE.Scene();
  scene.background = new THREE.Color('#87c8f0');
  camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 900);
  camera.position.set(0, 6, -12);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function showScreen(name) {
  for (const el of document.querySelectorAll('.screen')) el.classList.remove('active');
  if (name) $('screen-' + name).classList.add('active');
}

// ------------------------------------------------------------------ menu UI
function buildKartPicker() {
  const box = $('kart-picker');
  box.innerHTML = '';
  for (const k of KARTS) {
    const div = document.createElement('div');
    div.className = 'kart-card' + (k.id === selectedKart ? ' selected' : '');
    div.dataset.kart = k.id;
    const statBar = (v) => `<i class="${v >= 1 ? 'on' : ''}"></i><i class="${v >= 1.05 ? 'on' : ''}"></i>`;
    div.innerHTML = `
      <img src="/assets/3d/kenney_car-kit/Previews/${k.id}.png" alt="${k.name}">
      <div class="kname">${k.name}</div>
      <div class="kstats">${statBar(k.speed)}${statBar(k.accel)}</div>`;
    div.addEventListener('click', () => {
      selectedKart = k.id;
      localStorage.setItem('bk_kart', k.id);
      audio.ensure(); audio.uiSwitch();
      buildKartPicker();
    });
    box.appendChild(div);
  }
}

async function fetchTrack(id) {
  if (trackJsonCache.has(id)) return trackJsonCache.get(id);
  const r = await fetch(`/tracks/${id}.json`);
  const j = await r.json();
  trackJsonCache.set(id, j);
  return j;
}

function drawTrackThumb(canvas, data) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const pts = data.centerline;
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const [x, z] of pts) {
    minx = Math.min(minx, x); maxx = Math.max(maxx, x);
    minz = Math.min(minz, z); maxz = Math.max(maxz, z);
  }
  const pad = 16;
  const s = Math.min((W - pad * 2) / (maxx - minx), (H - pad * 2) / (maxz - minz));
  const ox = pad + ((W - pad * 2) - (maxx - minx) * s) / 2;
  const oz = pad + ((H - pad * 2) - (maxz - minz) * s) / 2;
  ctx.beginPath();
  pts.forEach(([x, z], i) => {
    const px = ox + (x - minx) * s, pz = oz + (z - minz) * s;
    i ? ctx.lineTo(px, pz) : ctx.moveTo(px, pz);
  });
  ctx.closePath();
  ctx.strokeStyle = '#8aa2d6';
  ctx.lineWidth = Math.max(6, data.width * s);
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = '#ffd23f';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.stroke();
  ctx.setLineDash([]);
}

async function loadLobbyThumbs() {
  for (const id of ['circuit', 'city']) {
    try {
      const data = await fetchTrack(id);
      const card = document.querySelector(`.track-card[data-track="${id}"] .track-thumb`);
      if (card) drawTrackThumb(card, data);
    } catch (e) { console.warn(e); }
  }
}

// ------------------------------------------------------------------ lobby UI
function renderPlayerList() {
  const ul = $('player-list');
  ul.innerHTML = '';
  for (const p of lobbyState.players) {
    const li = document.createElement('li');
    if (p.id === myId) li.className = 'me';
    li.innerHTML = `
      ${p.host ? '<span class="host-star">⭐</span>' : '<span class="host-star"> </span>'}
      <img src="/assets/3d/kenney_car-kit/Previews/${p.kart}.png" alt="">
      <span>${escapeHtml(p.name)}${p.id === myId ? ' (ты)' : ''}</span>`;
    ul.appendChild(li);
  }
}

function updateLobbyUI() {
  $('room-code').textContent = roomCode || '----';
  const host = isHost;
  $('lobby-track-pick').style.display = host ? '' : 'none';
  $('lobby-bots').style.display = host ? '' : 'none';
  $('btn-start').style.display = host ? '' : 'none';
  $('lobby-wait').classList.toggle('hidden', host);
  $('inp-bots').value = lobbyState.bots;
  $('bots-count').textContent = lobbyState.bots;
  for (const c of document.querySelectorAll('.track-card')) {
    c.classList.toggle('selected', c.dataset.track === lobbyState.track);
  }
  renderPlayerList();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ------------------------------------------------------------------ connection
async function joinGame(room) {
  $('menu-error').textContent = '';
  $('lobby-error').textContent = '';
  try {
    if (!net.connected) await net.connect();
  } catch (e) {
    $('menu-error').textContent = 'Не удалось подключиться к серверу 😕';
    return;
  }
  audio.ensure();
  net.send({
    t: 'join',
    name: playerName || 'Гонщик',
    kart: selectedKart,
    room: room || null,
    track: lobbyState.track,
  });
}

function setupNetHandlers() {
  net.on('joined', (m) => {
    myId = m.you;
    roomCode = m.room;
    isHost = m.host;
    lobbyState.track = m.track;
    lobbyState.bots = m.bots;
    lobbyState.players = m.players;
    phase = 'lobby';
    showScreen('lobby');
    updateLobbyUI();
    // warm the cache: load both tracks' assets in background
    warmAssets();
  });

  net.on('player_join', (m) => {
    const known = lobbyState.players.some(p => p.id === m.p.id);
    if (!known) lobbyState.players.push(m.p);
    if (phase === 'lobby') {
      updateLobbyUI();
      toastLobby(`${m.p.name} вошёл(ла)`);
    }
  });

  net.on('player_leave', (m) => {
    lobbyState.players = lobbyState.players.filter(p => p.id !== m.id);
    if (phase === 'lobby') updateLobbyUI();
  });

  net.on('settings', (m) => {
    lobbyState.track = m.track;
    lobbyState.bots = m.bots;
    if (phase === 'lobby') updateLobbyUI();
  });

  net.on('countdown', async (m) => {
    t0 = m.t0;
    if (m.racers) lobbyState.players = m.racers.map(r => ({ ...r }));
    raceState = 'countdown';
    resultsShown = false;
    lastBeep = null;
    lastCountdownText = '';
    phase = 'race';
    await ensureRaceScene(m.track);
    pendingSpawn = true;
    showScreen(null);
    hud.show();
    $('screen-results').classList.remove('active');
    input.enabled = true;
  });

  net.on('tick', onTick);
  net.on('event', (m) => { if (m.ev) handleEvents(m.ev); });

  window.__ns = { corr: 0, corrLog: [], hits: 0, uses: 0 };
  net.on('correction', (m) => {
    window.__ns.corr++;
    if (window.__ns.corrLog.length < 20) window.__ns.corrLog.push([Date.now() % 100000, +m.x.toFixed(1), +m.z.toFixed(1)]);
    if (localKart) {
      localKart.x = m.x; localKart.z = m.z; localKart.h = m.h;
      localKart.vF *= 0.5; localKart.vL = 0;
    }
  });

  net.on('error', (m) => {
    if (phase === 'menu') $('menu-error').textContent = m.msg;
    else if (phase === 'lobby') $('lobby-error').textContent = m.msg;
    else hud.toast('⚠ ' + m.msg);
  });

  net.on('close', () => {
    if (phase !== 'boot') {
      backToMenu('Соединение потеряно');
    }
  });
}

function toastLobby(msg) {
  const el = $('lobby-error');
  el.style.color = '#58e07a';
  el.textContent = msg;
  setTimeout(() => { el.textContent = ''; el.style.color = ''; }, 2000);
}

// ------------------------------------------------------------------ assets warm
let warming = null;
async function warmAssets() {
  if (warming) return warming;
  warming = (async () => {
    try {
      const tracks = await Promise.all([fetchTrack('circuit'), fetchTrack('city')]);
      for (const t of tracks) await assets.preloadTrack(t);
    } catch (e) { console.warn('warm failed', e); }
  })();
  return warming;
}

// ------------------------------------------------------------------ race scene
async function ensureRaceScene(trackId) {
  const data = await fetchTrack(trackId);
  if (trackScene && trackScene.data.id === trackId) {
    // rematch on same track: reset
    itemsFx && itemsFx.clear();
    return;
  }
  loadingRace = true;
  showScreen('loading');
  $('loading-fill').style.width = '5%';
  $('loading-text').textContent = 'Загрузка трассы…';
  assets.onProgress = (done, total) => {
    $('loading-fill').style.width = (10 + (done / Math.max(1, total)) * 85) + '%';
    $('loading-text').textContent = `Загрузка ассетов ${done}/${total}`;
  };
  await assets.preloadTrack(data);
  assets.onProgress = null;

  // fresh scene
  disposeRaceScene();
  scene = new THREE.Scene();
  scene.background = new THREE.Color(data.sky || '#87c8f0');
  trackScene = new TrackScene(scene, data, assets);
  trackScene.build();
  itemsFx = new ItemsFX(scene, assets);

  // camera default
  camera.position.set(data.centerline[0][0], 8, data.centerline[0][1] - 14);
  $('loading-fill').style.width = '100%';
  loadingRace = false;
  showScreen(null);
  window.__dbg = { scene, camera, renderer, assets, trackScene,
    get localKart() { return localKart; },
    get remotes() { return [...remotes.values()].map(r => ({ id: r.id, x: r.kart.x, z: r.kart.z })); },
    get serverP() { return lastServerP; } };
}

function disposeRaceScene() {
  // wipe scene completely (rebuilt next time)
  for (const obj of [...scene.children]) {
    obj.traverse(o => {
      if (o.geometry) o.geometry.dispose?.();
    });
    scene.remove(obj);
  }
  remotes.forEach(r => { /* groups removed with scene */ });
  remotes.clear();
  localKart = null;
  trackScene = null;
  itemsFx = null;
}

function getRacerKart(id, kartId) {
  let r = remotes.get(id);
  if (!r) {
    const kart = new Kart(trackScene, kartId, assets, { isLocal: false });
    scene.add(kart.group);
    r = { kart, buf: [], kartId };
    remotes.set(id, r);
    addNameTag(id, kartId);
  }
  return r;
}

// ------------------------------------------------------------------ name tags
const nameTags = new Map();
function addNameTag(id, kartId) {
  const div = document.createElement('div');
  div.style.cssText = `position:absolute;transform:translate(-50%,-100%);font-family:'Kenney Future';
    font-size:14px;color:#fff;background:rgba(10,16,32,.75);padding:2px 8px;border-radius:8px;
    white-space:nowrap;pointer-events:none;z-index:9;`;
  $('hud').appendChild(div);
  nameTags.set(id, div);
}
function updateNameTags() {
  const v = new THREE.Vector3();
  for (const [id, r] of remotes) {
    let div = nameTags.get(id);
    if (!div) { addNameTag(id, r.kartId); div = nameTags.get(id); }
    const p = r.kart.group.position;
    v.set(p.x, p.y + 2.1, p.z).project(camera);
    if (v.z > 1) { div.style.display = 'none'; continue; }
    div.style.display = '';
    div.style.left = ((v.x * 0.5 + 0.5) * innerWidth) + 'px';
    div.style.top = ((-v.y * 0.5 + 0.5) * innerHeight) + 'px';
    const name = lobbyState.players.find(p2 => p2.id === id)?.name || r.name || 'Гонщик';
    if (div.textContent !== name) div.textContent = name;
  }
  // hide tags for missing
  for (const [id, div] of nameTags) {
    if (!remotes.has(id)) { div.remove(); nameTags.delete(id); }
  }
}
function clearNameTags() {
  for (const d of nameTags.values()) d.remove();
  nameTags.clear();
}

// ------------------------------------------------------------------ tick handling
function onTick(m) {
  const now = m.now;

  if (m.st === 'countdown' || m.st === 'racing' || m.st === 'results') {
    if (raceState === 'lobby' && m.st !== 'countdown') { /* late join guard */ }
    raceState = m.st;
  }

  if (m.ev) handleEvents(m.ev);

  // box states
  if (m.boxes && trackScene) {
    for (let i = 0; i < m.boxes.length && i < trackScene.boxes.length; i++) {
      trackScene.boxes[i].active = !!m.boxes[i];
    }
  }
  if (m.proj && itemsFx) itemsFx.sync(m.proj, 1 / 30);

  if (!m.p || !trackScene) return;

  // spawn placement on first tick after countdown starts
  if (pendingSpawn) {
    pendingSpawn = false;
    itemsFx && itemsFx.clear();
    remotes.forEach(r => { scene.remove(r.kart.group); });
    remotes.clear();
    clearNameTags();
    myItem = -1;
    hud.setItem(-1);
    hud.setLap(0, trackScene.data.laps);
    resultsShown = false;
    for (const row of m.p) {
      const [id, x, z, h] = row;
      if (id === myId) {
        if (!localKart) {
          localKart = new Kart(trackScene, selectedKart, assets, { isLocal: true });
          scene.add(localKart.group);
        }
        localKart.x = x; localKart.z = z; localKart.h = h;
        localKart.vF = localKart.vL = 0;
        localKart.spinT = 0; localKart.boostT = 0;
        localKart.setShield(false);
        localKart._syncHint();
        localKart._applyTransform(0.016);
      } else {
        const meta = lobbyState.players.find(p => p.id === id);
        getRacerKart(id, meta?.kart || 'kart-oobi');
      }
    }
    // camera behind local kart
    if (localKart) {
      const f = Math.sin(localKart.h), fz = Math.cos(localKart.h);
      camera.position.set(localKart.x - f * 7, 3.4, localKart.z - fz * 7);
    }
    return;
  }

  const renderT = performance.now() + (net.offset || 0) - NET.interpDelay;

  const liveIds = new Set();
  for (const row of m.p) {
    const [id, x, z, h, sp, flags, lap, cp, item, s] = row;
    liveIds.add(id);
    if (id === myId) {
      // own HUD state from server
      hud.setLap(Math.min(lap, trackScene.data.laps), trackScene.data.laps);
      if (item !== myItem) {
        myItem = item;
        hud.setItem(item);
      }
      hud.setShield(!!(flags & 8));
      if (localKart) localKart.shieldMesh.visible = !!(flags & 8);
      continue;
    }
    const r = getRacerKart(id, lobbyState.players.find(p => p.id === id)?.kart || 'kart-oobi');
    r.buf.push({ t: renderT, x, z, h, flags });
    if (r.buf.length > 30) r.buf.shift();
    r.sp = sp; r.lap = lap; r.flags = flags;
    if (s != null) r.s = s;
  }
  // prune racers that left
  for (const [id, r] of remotes) {
    if (!liveIds.has(id)) {
      if (!seenMissing.has(id)) seenMissing.set(id, performance.now());
      else if (performance.now() - seenMissing.get(id) > 2000) {
        scene.remove(r.kart.group);
        remotes.delete(id);
        seenMissing.delete(id);
      }
    } else seenMissing.delete(id);
  }

  // rank + minimap dots computed in frame loop using r.lap/s
  lastServerP = m.p;
}

let lastServerP = null;

// ------------------------------------------------------------------ events
function handleEvents(ev) {
  for (const e of ev) {
    const [type, a, b] = e;
    if (type === 'pickup') {
      if (a === myId) { audio.pickup(); hud.toast(`Предмет: ${ITEM_META_NAME(b)}`); }
    } else if (type === 'use') {
      const item = ITEMS[b];
      if (item === 'turbo' || item === 'rocket' || item === 'mini') audio.use();
      if (item === 'rocket' || item === 'mini') audio.fire();
      if (a === myId) {
        if (item === 'turbo' && localKart) { localKart.addBoost(2.4); audio.boost(); }
        if (item === 'shield' && localKart) localKart.setShield(true);
      }
      const pos = worldPosOf(a);
      if (pos && itemsFx && item !== 'banana') itemsFx.boom(pos[0], pos[1], 0xffa62b);
    } else if (type === 'hit') {
      audio.hit();
      const pos = worldPosOf(a);
      if (pos && itemsFx) itemsFx.boom(pos[0], pos[1], 0xff7a3c, true);
      if (a === myId && localKart) { window.__ns.hits++; localKart.hit(); }
      if (b === myId) hud.toast('Попадание! 🎯');
      if (a === myId) hud.toast('💥 В тебя попали!');
    } else if (type === 'shieldbreak') {
      audio.shieldBreak();
      if (a === myId && localKart) localKart.setShield(false);
      const pos = worldPosOf(a);
      if (pos && itemsFx) itemsFx.boom(pos[0], pos[1], 0x6cc7ff);
      if (a === myId) hud.toast('🛡 Щит сломан!');
    } else if (type === 'lap') {
      if (a === myId) {
        audio.lap();
        const total = trackScene?.data.laps || 3;
        hud.toast(b >= total ? 'Последний круг! 🔥' : `Круг ${b}/${total}!`);
      }
    } else if (type === 'finish') {
      if (a === myId) { audio.finish(); hud.toast('🏁 ФИНИШ!', 3000); }
    } else if (type === 'emote') {
      const pos = worldPosOf(a);
      if (pos && trackScene) {
        const kart = a === myId ? localKart : remotes.get(a)?.kart;
        const wp = new THREE.Vector3(kart ? kart.x : pos[0], 2.4, kart ? kart.z : pos[1]);
        hud.showEmote(wp, camera, EMOTES[b]);
      }
    } else if (type === 'results') {
      showResults(a);
    }
  }
}

function ITEM_META_NAME(idx) {
  return ['🚀 Ракета', '🍌 Банан', '⚡ Турбо', '🛡 Щит', '💥 Мини-ракеты'][idx] || '?';
}

function worldPosOf(id) {
  if (id === myId && localKart) return [localKart.x, localKart.z];
  const r = remotes.get(id);
  if (r) return [r.kart.x, r.kart.z];
  return null;
}

// ------------------------------------------------------------------ results
function showResults(rows) {
  if (resultsShown) return;
  resultsShown = true;
  raceState = 'results';
  hud.renderResults(rows, myId);
  $('btn-again').style.display = isHost ? '' : 'none';
  showScreen('results');
  audio.stopEngine();
}

// ------------------------------------------------------------------ frame loop
const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _camLook = new THREE.Vector3();
let camHeading = 0;
let camInit = false;

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, clock.getDelta());
  const now = performance.now();
  const serverNow = net.serverNow();

  if (phase === 'race' && trackScene) {
    // ---- countdown UI
    if (raceState === 'countdown') {
      const rem = t0 - serverNow;
      let txt = '';
      if (rem > 2600) txt = '3';
      else if (rem > 1600) txt = '2';
      else if (rem > 600) txt = '1';
      else if (rem > -900) txt = 'GO!';
      if (txt !== lastCountdownText) {
        lastCountdownText = txt;
        hud.setCountdown(txt, txt === 'GO!');
        if (txt === '3' || txt === '2' || txt === '1') audio.countdownBeep(false);
        if (txt === 'GO!') audio.countdownBeep(true);
      }
      if (rem <= -900) hud.setCountdown('');
    } else if (raceState === 'racing') {
      hud.setCountdown('');
    }

    const racing = raceState === 'racing' && serverNow >= t0;

    // ---- emote keys
    if (racing) {
      for (const i of input.takeEmotes()) net.send({ t: 'emote', i });
      if (input.consumePressed('KeyM')) audio.toggleMute();
      if (input.consumePressed('KeyR') && localKart) {
        localKart.respawn();
        net.send({ t: 'respawn' });
      }
      if (input.consumePressed('Space')) { window.__ns.uses++; net.send({ t: 'use' }); }
    }

    // ---- local physics
    if (localKart) {
      const wasDrift = localKart.drift;
      localKart.update(dt, {
        throttle: input.throttle,
        steer: input.steer,
        drift: input.drift,
      }, racing);

      // collisions with others (finished racers are ghosts — they park on the line)
      for (const [, r] of remotes) {
        if (!(r.flags & 16)) collideLocal(localKart, r.kart);
      }

      trackScene.collide(localKart, 0.65);
      localKart.group.position.set(localKart.x, 0, localKart.z);

      // off-track auto respawn
      const near = localKart._syncHint();
      if (near.dist > trackScene.half + 9 && racing) {
        localKart.respawn();
        net.send({ t: 'respawn' });
      }

      // send state
      if (racing && now - lastStateSend >= NET.stateInterval) {
        lastStateSend = now;
        net.send({
          t: 'state',
          x: +localKart.x.toFixed(3), z: +localKart.z.toFixed(3),
          h: +localKart.h.toFixed(4), sp: +localKart.vF.toFixed(2),
          d: localKart.drift,
        });
      }

      // camera chase
      updateCamera(dt, racing);

      // HUD numbers
      hud.setSpeed(Math.abs(localKart.vF));
      updateWrongWay();

      // engine sound
      audio.updateEngine(localKart.vF, Math.max(0, input.throttle), localKart.onGrass, racing && localKart.spinT <= 0);
    }

    // ---- remotes interpolation
    for (const [, r] of remotes) interpolateRemote(r, renderTime());

    // ---- fx + decor
    itemsFx && itemsFx.update(dt);
    trackScene.update(now / 1000);

    // ---- rank & minimap
    updateRank();
    hud.setClock(raceState === 'racing' ? serverNow - t0 : 0);
    hud.updateEmotes(camera);
    updateNameTags();

    renderer.render(scene, camera);
  } else {
    // menu/lobby: black-ish clear
    renderer.setClearColor('#10182b');
    renderer.clear();
  }

  input.endFrame();
}

function renderTime() {
  return performance.now() + (net.offset || 0) - NET.interpDelay;
}

function interpolateRemote(r, t) {
  const buf = r.buf;
  if (!buf.length) return;
  if (buf.length === 1 || t <= buf[0].t) {
    const s = buf[0];
    r.kart.setRemote(s.x, s.z, s.h, s.flags || 0);
    return;
  }
  const last = buf[buf.length - 1];
  if (t >= last.t) {
    r.kart.setRemote(last.x, last.z, last.h, last.flags || 0);
    return;
  }
  let i = buf.length - 1;
  while (i > 0 && buf[i - 1].t > t) i--;
  const a = buf[Math.max(0, i - 1)], b = buf[i];
  const f = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
  const x = a.x + (b.x - a.x) * f;
  const z = a.z + (b.z - a.z) * f;
  let dh = b.h - a.h;
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  r.kart.setRemote(x, z, a.h + dh * f, b.flags || 0);
}

function updateCamera(dt, racing) {
  const k = localKart;
  const boost = k.boostT > 0;
  const speedFrac = Math.min(1, Math.abs(k.vF) / 18);
  const dist = 6.2 + speedFrac * 1.6 + (boost ? 1.2 : 0);
  const height = 2.6 + speedFrac * 0.8;
  if (!camInit) camHeading = k.h;
  // Follow the shortest arc and ignore the rapid spin-out rotation.
  if (k.spinT <= 0) {
    const delta = Math.atan2(Math.sin(k.h - camHeading), Math.cos(k.h - camHeading));
    camHeading += delta * (1 - Math.exp(-dt * 4));
  }
  const fX = Math.sin(camHeading), fZ = Math.cos(camHeading);
  // slight drift offset
  const rX = -fZ, rZ = fX;
  const slide = Math.max(-1.4, Math.min(1.4, k.vL * 0.12));
  _camPos.set(
    k.x - fX * dist + rX * slide,
    height,
    k.z - fZ * dist + rZ * slide,
  );
  _camTarget.set(k.x + fX * 4.5, 1.1, k.z + fZ * 4.5);

  if (!camInit) { camera.position.copy(_camPos); _camLook.copy(_camTarget); camInit = true; }
  const lerp = 1 - Math.exp(-dt * 7);
  camera.position.lerp(_camPos, lerp);
  _camLook.lerp(_camTarget, 1 - Math.exp(-dt * 6));
  camera.lookAt(_camLook);
  const targetFov = 70 + speedFrac * 12 + (boost ? 8 : 0);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
  camera.updateProjectionMatrix();
}

function updateWrongWay() {
  if (!localKart || raceState !== 'racing') { hud.setWrongWay(false); return; }
  const n = localKart._syncHint();
  const t = trackScene.tangentAt(n.s);
  const fx = Math.sin(localKart.h), fz = Math.cos(localKart.h);
  const dot = fx * t[0] + fz * t[1];
  const wrong = dot < -0.55 && Math.abs(localKart.vF) > 4;
  hud.setWrongWay(wrong);
}

function updateRank() {
  if (!lastServerP || !trackScene) return;
  const L = trackScene.L;
  const rows = [];
  for (const r of lastServerP) {
    const [id, x, z, h, sp, flags, lap, cp, item, s] = r;
    const finished = !!(flags & 16);
    const prog = lap * L + (s || 0);
    rows.push({ id, finished, prog, lap });
  }
  const me = rows.find(r => r.id === myId);
  if (!me) return;
  let rank = 1;
  for (const r of rows) {
    if (r.id === me.id) continue;
    if (r.finished && !me.finished) rank++;
    else if (r.finished === me.finished && r.prog > me.prog) rank++;
  }
  hud.setPosition(rank, rows.length);
  hud.setItem(myItem);
  // minimap dots
  const dots = lastServerP.map(r => {
    const meta = lobbyState.players.find(p => p.id === r[0]);
    const k = meta ? KART_BY_ID[meta.kart] : null;
    return { id: r[0], x: r[1], z: r[2], color: k ? '#' + k.color.toString(16).padStart(6, '0') : '#ff5a3c' };
  });
  hud.drawMinimap(trackScene.data, dots, myId);
}

// ------------------------------------------------------------------ actions
function backToMenu(reason = '') {
  phase = 'menu';
  raceState = 'lobby';
  hud.hide();
  clearNameTags();
  const old = net;
  old.handlers = {};          // prevent re-entrant close handler
  // tell the server we left and let IT close the socket first: if the client
  // tears down immediately, the server's automatic close-frame reply can
  // interleave with an in-flight tick and corrupt the stream
  // ("Invalid frame header").
  try { old.send({ t: 'leave' }); } catch {}
  setTimeout(() => { try { old.close(); } catch {} }, 500);
  net = new Net();
  setupNetHandlers();
  disposeRaceScene();
  localKart = null;
  lastServerP = null;
  resultsShown = false;
  camInit = false;
  showScreen('menu');
  if (reason) $('menu-error').textContent = reason;
}

function bindUI() {
  $('inp-name').value = playerName;
  $('inp-name').addEventListener('change', () => {
    playerName = $('inp-name').value.trim().slice(0, 14);
    localStorage.setItem('bk_name', playerName);
  });

  $('btn-create').addEventListener('click', () => {
    playerName = $('inp-name').value.trim().slice(0, 14) || 'Гонщик';
    localStorage.setItem('bk_name', playerName);
    audio.ensure(); audio.uiClick();
    joinGame(null);
  });

  $('btn-join').addEventListener('click', () => {
    playerName = $('inp-name').value.trim().slice(0, 14) || 'Гонщик';
    localStorage.setItem('bk_name', playerName);
    const code = $('inp-room').value.trim().toUpperCase();
    if (code.length < 4) { $('menu-error').textContent = 'Введи 4-буквенный код'; return; }
    audio.ensure(); audio.uiClick();
    joinGame(code);
  });
  $('inp-room').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });

  $('room-code').addEventListener('click', () => {
    if (!roomCode) return;
    navigator.clipboard?.writeText(roomCode);
    toastLobby('Код скопирован! 📋');
    audio.uiSwitch();
  });

  for (const c of document.querySelectorAll('.track-card')) {
    c.addEventListener('click', () => {
      if (!isHost) return;
      audio.ensure(); audio.uiSwitch();
      net.send({ t: 'settings', track: c.dataset.track, bots: +$('inp-bots').value });
    });
  }

  $('inp-bots').addEventListener('input', () => {
    $('bots-count').textContent = $('inp-bots').value;
  });
  $('inp-bots').addEventListener('change', () => {
    if (!isHost) return;
    net.send({ t: 'settings', track: lobbyState.track, bots: +$('inp-bots').value });
    audio.uiSwitch();
  });

  $('btn-start').addEventListener('click', () => {
    audio.uiClick();
    net.send({ t: 'start' });
  });
  $('btn-again').addEventListener('click', () => {
    audio.uiClick();
    $('screen-results').classList.remove('active');
    net.send({ t: 'start' });
  });

  const leave = () => { audio.uiClick(); backToMenu(); };
  $('btn-leave').addEventListener('click', leave);
  $('btn-leave2').addEventListener('click', leave);

  // click anywhere resumes audio ctx
  window.addEventListener('pointerdown', () => audio.ensure(), { once: true });
}

// ------------------------------------------------------------------ main
async function main() {
  initRenderer();
  buildKartPicker();
  bindUI();
  setupNetHandlers();
  showScreen('loading');
  $('loading-text').textContent = 'Загрузка меню…';

  // load fonts + thumbs
  try {
    if (document.fonts?.ready) await document.fonts.ready;
  } catch {}
  await loadLobbyThumbs().catch(() => {});

  phase = 'menu';
  showScreen('menu');
  requestAnimationFrame(frame);
}

main();
