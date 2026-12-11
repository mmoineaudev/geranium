// GERANIUM — P5 boot + view manager + build system + waves (SPEC §2.1,
// §2.3 P3/P4/P5, §1.5, §4.1/§4.2/§4.5).
//
// The page boots straight into the game's view model: the TD command view —
// a top-down rig over the island centre at max zoom (§1.10) — with Tab flying
// TD ↔ FPS over a 0.4 s interpolated camera flight (§2.3 P3; G5 gates the
// three-free core in view/manager.js, which is the exact code that runs).
//
// Controls (§1.2): TD — WASD/drag pan, wheel zoom clamped 30–120 m;
// FPS — pointer-lock mouse look (the lock rides the Tab keydown gesture);
// P — time stop (§1.10): the sim clock (view/sim-clock.js) freezes while
// camera, UI and the builder stay live; 1–7 arm tower ghosts, H toggles the
// hammer, LMB places/upgrades, RMB cancels (§1.5, P4); Enter rings the wave
// (§1.2: "ring the wave from anywhere" — P5 wires it to the wave director;
// the 60 s dusk → night flow of D12 lands with P7). G7 gates the three-free
// enemy core in enemies/ (corridor/types/waves/cottage + the skin adapter).
// The P1 overview boot camera and the P2 click-to-activate seam are replaced
// by the view manager.
//
// Budgets honoured (§3.3): DPR ≤ 1.5, Δt ≤ 0.1 s, ≤ 260 draws.

import * as THREE from 'three';
import {
  DPR_CAP,
  FRAME_DELTA_CAP_S,
  ISLAND_GRID,
  START_COINS,
  TOWERS,
  TOWER_ORDER,
} from './constants.js';
import { decodeIslandData } from './world/island.js';
import { meshAllChunks } from './world/chunk-mesher.js';
import { createPlayerController } from './player/controller.js';
import {
  createViewManager,
  tdMetersPerPixel,
  TD_ZOOM_MAX_M,
} from './view/manager.js';
import { createSimClock } from './view/sim-clock.js';
import { KEY_BINDINGS } from './player/keys.js';
import { createBuilder, silhouetteFor } from './build/place.js';
import { snapTile, tileCenter } from './build/ghost.js';
import { createCorridor } from './enemies/corridor.js';
import { createWaveDirector } from './enemies/waves.js';
import { createCottage } from './enemies/cottage.js';
import { createEnemySkin, createStructureWorld } from './enemies/skin.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd0e8); // day sky (§4.9 warm-day placeholder)

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  1200,
);
camera.rotation.order = 'YXZ'; // FPS convention; TD poses arrive as quaternions

// World state (declared before the view manager: its surfaceY closure reads
// `island` the moment the rig pose is computed).
let island = null;
let chunkMeshes = [];
// The THREE.Mesh objects built from the chunk data — the build-aim raycast
// targets (§1.5). chunkMeshes itself stays the raw meshing output (triCount
// bookkeeping), exactly as P1–P3 left it.
const terrainMeshes = [];
let player = null;
let readyFlag = false;
let meshMs = 0;
let builder = null; // §1.5 build system — created when the island is ready
// P5 wave sim (§2.3): the fixed corridor, the wave director, the cottage and
// the browser skin — all created when the island is ready.
let corridor = null;
let director = null;
let cottage = null;
let enemySkin = null;
let structWorld = null;

// View manager (§2.3 P3): boots on the TD command view, island-centred at
// max zoom. The pan target never leaves the island; altitude follows the
// terrain under the rig (§1.4).
const viewManager = createViewManager({
  surfaceY: (x, z) => (island ? island.surfaceY(x, z) : 0),
  bounds: { minX: 0, maxX: ISLAND_GRID, minZ: 0, maxZ: ISLAND_GRID },
  start: { x: ISLAND_GRID / 2, z: ISLAND_GRID / 2, zoom: TD_ZOOM_MAX_M },
});

// Simulation clock (§1.10 time stop): the render loop always runs, the
// simulation runs on this clock. P freezes it — the world systems that
// consume step() land with P5+; camera/UI/build stay on real dt.
const simClock = createSimClock();
const timeStopChip = document.getElementById('timestop');

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a5f3a, 0.9));
const sun = new THREE.DirectionalLight(0xfff2d9, 1.6);
sun.position.set(5, 10, 3);
sun.position.multiplyScalar(38); // far enough for the whole island
scene.add(sun);

// Water: one plane for pond + open sea, just under the y=1 column tops so it
// never z-fights with beach columns. §4.9 water #5cc8ff.
const waterY = 0.98;
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 900),
  new THREE.MeshLambertMaterial({ color: 0x5cc8ff }),
);
water.rotation.x = -Math.PI / 2;
water.position.set(192, waterY, 192);
water.userData.isWater = true;
scene.add(water);

// Shared terrain material: vertex colours carry palette + baked AO (§4.9 —
// no texture maps). One material, 144 geometries → ≤ 1 draw per chunk.
const terrainMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });

// --- build system visuals (§1.5, §2.3 P4) -----------------------------------
// The builder core (src/build/) is three-free and view-agnostic; this block
// is the browser skin: the ghost mesh, the placed-tower meshes (silhouette
// swap per level), the aim raycast (TD = cursor, FPS = crosshair) and the
// cost tooltip. Building works in both views and while time is stopped (D11)
// because the core never reads the sim clock — input events drive it.

/** Feel value: how far the FPS ghost reaches in front of the player (§1.5
 *  "in front of you"); TD aim is unbounded (the cursor owns the map). */
const FPS_BUILD_REACH_M = 12;

const TOWER_COLORS = {
  frost_spire: 0x9fd8ff,
  bolt_turret: 0xffd24a,
  mortar: 0xc98f5a,
  arc_coil: 0x7de8d8,
  barricade: 0xb07941,
  amber_beacon: 0xffb347,
  ember_vent: 0xff6a3d,
};

const unitBox = new THREE.BoxGeometry(1, 1, 1); // shared; meshes scale it
const ghostMat = new THREE.MeshBasicMaterial({
  color: 0x35d46a,
  transparent: true,
  opacity: 0.45,
  depthWrite: false,
});
const ghostMesh = new THREE.Mesh(unitBox, ghostMat);
ghostMesh.visible = false;
scene.add(ghostMesh);

const towerMeshes = new Map(); // tileKey → mesh (silhouette = scale + tag)
const raycaster = new THREE.Raycaster();
const CENTER_NDC = new THREE.Vector2(0, 0);
const mouseNdc = new THREE.Vector2(0, 0);

const buildHud = document.getElementById('buildhud');
const buildCoinsEl = document.getElementById('buildcoins');
const buildCountEl = document.getElementById('buildcount');
const buildTipEl = document.getElementById('buildtip');

let aimTile = null; // {x, z} | null — snapped tile under the aim
let aimValid = null; // {valid, reason} | null — ghost validity at aimTile
let aimTower = null; // placed record under the hammer aim, or null
let lastTip = '';
let tipLock = false;
let tipTimer = 0;

const REASON_TEXT = {
  road_restricted: 'road — Barricade / Ember Vent only (D8)',
  water: 'water',
  prop: 'prop in the way',
  slope: 'too steep (slope > 30°)',
  occupied: 'tile occupied',
  not_buildable: 'blocked ground',
  oob: 'off the island',
  insufficient_coins: 'not enough coins',
  no_tower: 'no tower there',
  max_level: 'max level (L3)',
};

function setTip(text) {
  if (tipLock) return;
  if (text === lastTip) return;
  lastTip = text;
  if (!text) {
    buildTipEl.hidden = true;
    return;
  }
  buildTipEl.hidden = false;
  buildTipEl.textContent = text;
}

/**
 * Release a flash-tip lock early (§1.5): build input (arm / hammer / cancel)
 * changes the build context, so a stale flash ('not enough coins', 'max
 * level') must not outlive it — the per-frame aim tip rewrites immediately.
 */
function releaseTipLock() {
  if (!tipLock) return;
  tipLock = false;
  clearTimeout(tipTimer);
  lastTip = '';
}

/** Transient tooltip (placement/upgrade feedback), then the aim tip returns. */
function flashTip(text) {
  tipLock = true;
  lastTip = text;
  buildTipEl.hidden = false;
  buildTipEl.textContent = text;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    tipLock = false;
    lastTip = '';
  }, 1400);
}

function updateBuildHud() {
  if (!builder) return;
  buildHud.hidden = false;
  buildCoinsEl.textContent = `${builder.coins} coins`;
  // §1.5/D13: a tower count, never a count/cap.
  const n = builder.towerCount;
  buildCountEl.textContent = `${n} tower${n === 1 ? '' : 's'}`;
}

// --- P5 wave HUD (§4.1/§4.2) -------------------------------------------------
// Top-right chip: wave state + field count, cottage HP, dawn Seeds. Written
// only when the text changes (the loop calls it every frame).
const waveHud = document.getElementById('wavehud');
const waveInfoEl = document.getElementById('waveinfo');
const cottageHpEl = document.getElementById('cottagehp');
const seedsEl = document.getElementById('seedshud');
let lastWaveHud = '';

function updateWaveHud() {
  if (!director || !cottage || !waveHud) return;
  waveHud.hidden = false;
  let waveText;
  if (director.wave === 0) waveText = 'Enter — ring the wave';
  else if (director.phase === 'running') {
    waveText = `Wave ${director.wave} — ${director.enemies.length + director.queue.length} left`;
  } else waveText = `Wave ${director.wave} cleared`;
  const cotText = cottage.destroyed
    ? 'Cottage destroyed'
    : `Cottage ${cottage.hp}`;
  const seedText = `Seeds ${director.seedsAtDawn()}`;
  const sig = `${waveText}|${cotText}|${seedText}`;
  if (sig === lastWaveHud) return;
  lastWaveHud = sig;
  waveInfoEl.textContent = waveText;
  cottageHpEl.textContent = cotText;
  seedsEl.textContent = seedText;
}

/** One mesh per placed tower; scale = the level's silhouette (§1.5). */
function syncTowerMeshes() {
  const reg = builder.placedRegistry();
  for (const [k, m] of towerMeshes) {
    if (!reg.has(k)) {
      scene.remove(m);
      towerMeshes.delete(k);
    }
  }
  for (const [k, rec] of reg) {
    let m = towerMeshes.get(k);
    if (!m) {
      m = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ color: TOWER_COLORS[rec.towerId] ?? 0xcccccc }));
      m.userData.isTower = true; // probe/gate counting (the ghost mesh shares unitBox)
      towerMeshes.set(k, m);
      scene.add(m);
    }
    const sil = silhouetteFor(rec.towerId, rec.level);
    m.scale.set(sil.w, sil.h, sil.d); // silhouette swap on every level
    const c = tileCenter(rec.x, rec.z);
    m.position.set(c.x, rec.y + sil.h / 2, c.z);
  }
}

/**
 * Per-frame aim: raycast the active view (TD = cursor, FPS = crosshair) at
 * the terrain + placed towers, snap to the 1 m grid, drive the ghost mesh,
 * its green/red validity and the cost tooltip. View-agnostic core below.
 */
function updateBuildAim() {
  if (!builder || !island) return;
  if (!builder.ghost.engaged) {
    aimTile = null;
    aimValid = null;
    aimTower = null;
    ghostMesh.visible = false;
    setTip(null);
    return;
  }
  const targets = terrainMeshes.concat([...towerMeshes.values()]);
  if (viewManager.mode === 'fps') {
    raycaster.setFromCamera(CENTER_NDC, camera);
    raycaster.far = FPS_BUILD_REACH_M;
  } else {
    raycaster.setFromCamera(mouseNdc, camera);
    raycaster.far = Infinity;
  }
  const hits = raycaster.intersectObjects(targets, false);
  if (hits.length === 0) {
    aimTile = null;
    aimValid = null;
    aimTower = null;
    ghostMesh.visible = false;
    setTip(builder.ghost.hammer ? 'Hammer — aim at a tower' : null);
    return;
  }
  const p = hits[0].point;
  const t = snapTile(p.x, p.z);
  aimTile = t;
  if (builder.ghost.hammer) {
    aimTower = builder.towerAt(t.x, t.z);
    aimValid = null;
    ghostMesh.visible = false;
    const rec = aimTower;
    if (!rec) setTip('Hammer — aim at a tower');
    else if (rec.level >= 3) setTip(`${TOWERS[rec.towerId].name} L3 — max level`);
    else {
      const cost = TOWERS[rec.towerId].costs[rec.level];
      setTip(`${TOWERS[rec.towerId].name} L${rec.level} → L${rec.level + 1} — ${cost} coins`);
    }
    return;
  }
  // Ghost armed: green/red validity + cost tooltip (§1.5).
  const v = builder.validityAt(builder.ghost.armed, t.x, t.z);
  aimValid = v;
  aimTower = null;
  const sil = silhouetteFor(builder.ghost.armed, 1);
  ghostMesh.visible = true;
  ghostMesh.scale.set(sil.w, sil.h, sil.d);
  const c = tileCenter(t.x, t.z);
  ghostMesh.position.set(c.x, island.surfaceY(t.x, t.z) + sil.h / 2, c.z);
  ghostMat.color.setHex(v.valid ? 0x35d46a : 0xe84a4a);
  const name = TOWERS[builder.ghost.armed].name;
  setTip(v.valid ? `${name} — ${TOWERS[builder.ghost.armed].costs[0]} coins` : `${name} — blocked: ${REASON_TEXT[v.reason] ?? v.reason}`);
}

/** LMB while build mode is engaged: place (ghost) or upgrade (hammer). */
function doBuildAction() {
  if (!builder || !aimTile) return;
  if (builder.ghost.hammer) {
    if (!aimTower) return;
    const r = builder.upgrade(aimTower.x, aimTower.z);
    if (r.ok) {
      syncTowerMeshes();
      updateBuildHud();
      flashTip(`L${r.level} — ${r.cost} coins`);
    } else {
      flashTip(REASON_TEXT[r.reason] ?? r.reason);
    }
    return;
  }
  if (builder.ghost.armed) {
    const r = builder.place(builder.ghost.armed, aimTile.x, aimTile.z);
    if (r.ok) {
      syncTowerMeshes();
      updateBuildHud();
      flashTip(`${TOWERS[r.towerId].name} placed — ${r.cost} coins`);
    } else {
      flashTip(REASON_TEXT[r.reason] ?? r.reason);
    }
  }
}

/**
 * Placeholder landmark meshes (P5): the two committed landmarks
 * (island.landmarks) — the gate arch the corridor starts at and the cottage
 * it ends at. The real prop .glb meshes swap in at P8 (B1 manifest); until
 * then boxes mark the ends of the fight.
 */
function addLandmarkMeshes() {
  const gate = island.meta.gate;
  const cot = island.meta.cottage;
  const gc = tileCenter(gate.x, gate.z);
  const gateMesh = new THREE.Mesh(
    unitBox,
    new THREE.MeshLambertMaterial({ color: 0x8a6a4a }),
  );
  gateMesh.scale.set(3, 4, 1);
  gateMesh.position.set(gc.x, island.surfaceY(gate.x, gate.z) + 2, gc.z);
  gateMesh.userData.isLandmark = true;
  scene.add(gateMesh);

  const cc = tileCenter(cot.x, cot.z);
  const cotBase = new THREE.Mesh(
    unitBox,
    new THREE.MeshLambertMaterial({ color: 0xe8d8b8 }),
  );
  cotBase.scale.set(4, 2.5, 4);
  cotBase.position.set(cc.x, island.surfaceY(cot.x, cot.z) + 1.25, cc.z);
  cotBase.userData.isLandmark = true;
  scene.add(cotBase);
  const cotRoof = new THREE.Mesh(
    unitBox,
    new THREE.MeshLambertMaterial({ color: 0xff4fa3 }), // geranium pink (§4.9)
  );
  cotRoof.scale.set(4.6, 1.2, 4.6);
  cotRoof.position.set(cc.x, island.surfaceY(cot.x, cot.z) + 3.1, cc.z);
  cotRoof.userData.isLandmark = true;
  scene.add(cotRoof);
}

async function bootIsland() {
  const bootOverlay = document.getElementById('boot');
  try {
    const res = await fetch('data/island.json');
    if (!res.ok) throw new Error(`island.json fetch failed: HTTP ${res.status}`);
    const json = await res.json();
    island = decodeIslandData(json);

    const t0 = performance.now();
    chunkMeshes = meshAllChunks(island);
    meshMs = Math.round(performance.now() - t0);
    terrainMeshes.length = 0;
    for (const chunk of chunkMeshes) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(chunk.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(chunk.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(chunk.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(chunk.indices, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, terrainMaterial);
      mesh.userData.isChunkMesh = true;
      mesh.userData.chunk = [chunk.cx, chunk.cz];
      scene.add(mesh);
      terrainMeshes.push(mesh); // build-aim raycast targets (§1.5)
    }
    // The FPS controller — inert until the view manager puts us in FPS view
    // (P3: Tab; the P2 click-to-activate seam is gone).
    player = createPlayerController({
      camera,
      dom: renderer.domElement,
      island,
    });
    // The build system (§1.5, P4): coin ledger on START_COINS; building
    // works in both views and while time is stopped (D11) — the core never
    // reads the sim clock. Props block tiles once the prop system lands
    // (propAt hook); P4 ships without prop instances.
    builder = createBuilder({ island, coins: START_COINS });
    updateBuildHud();
    // The P5 wave sim (§2.3): the fixed corridor over the committed centerline
    // (D8), the wave director on the §4.1 laws, the cottage as the leak
    // target, and the structure world adapter over the builder registry.
    // Bounties land on builder.credit() — the coin-credit integration point
    // P4 reserved (§1.11).
    corridor = createCorridor(island);
    cottage = createCottage();
    structWorld = createStructureWorld({
      island,
      corridor,
      builder,
      onStructureGone: (key) => {
        const m = towerMeshes.get(key);
        if (m) m.visible = false; // destroyed: hidden; registry stays (P6)
      },
    });
    director = createWaveDirector({
      corridor,
      world: structWorld,
      onCoin: (n) => {
        builder.credit(n); // §1.11 economy feed (P4 hook)
        updateBuildHud();
      },
      onLeak: (_e, _dmg) => {
        cottage.applySiege(_dmg);
        updateWaveHud();
      },
      onWaveEnd: () => updateWaveHud(),
    });
    enemySkin = createEnemySkin({ scene, island });
    addLandmarkMeshes();
    updateWaveHud();
    readyFlag = true;
    if (bootOverlay) bootOverlay.remove();
    console.log(
      `GERANIUM: island ready — ${chunkMeshes.length} chunks, ` +
        `${chunkMeshes.reduce((a, c) => a + c.triCount, 0).toLocaleString()} tris, ` +
        `meshed in ${meshMs} ms`,
    );
  } catch (err) {
    readyFlag = false;
    if (bootOverlay) {
      bootOverlay.textContent = `GERANIUM — island failed to load: ${err.message}`;
    }
    console.error('GERANIUM: island boot failed', err);
  }
}
bootIsland();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- input (§1.2) -----------------------------------------------------------

// Tab: view toggle, edge-triggered through the one physical-code map. The
// controller's own listener preventDefaults the bound code so focus never
// steals it; pointer lock wants a user gesture, so the request rides this
// keydown when the flight heads to FPS (mouse look live mid-flight, §1.10).
// P: time stop (§1.10) — the sim clock freezes, camera/UI/build stay live.
// 1–7 / H: build palette + hammer (§1.2/§1.5, P4) — the builder is live in
// both views and through time stop (D11); it never reads the sim clock.
window.addEventListener('keydown', (e) => {
  const action = KEY_BINDINGS[e.code];
  if (action === undefined) return;
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  if (action === 'toggleView') {
    e.preventDefault();
    viewManager.toggleView();
    if (!player) return;
    if (viewManager.mode === 'transition' && viewManager.transitionTo === 'fps') {
      player.setEnabled(true);
    } else {
      player.setEnabled(false);
    }
  } else if (action === 'toggleTimeStop') {
    e.preventDefault();
    simClock.toggle();
    if (timeStopChip) timeStopChip.hidden = !simClock.stopped;
  } else if (/^arm[1-7]$/.test(action)) {
    e.preventDefault();
    if (builder) {
      releaseTipLock();
      builder.arm(TOWER_ORDER[Number(action.slice(3)) - 1]);
      updateBuildHud();
    }
  } else if (action === 'hammer') {
    e.preventDefault();
    if (builder) {
      releaseTipLock();
      builder.toggleHammer();
      updateBuildHud();
    }
  } else if (action === 'callWave') {
    // §1.2: Enter rings the wave from anywhere. P5: the director starts the
    // next wave immediately; the 60 s dusk → night flow of D12 lands with P7.
    e.preventDefault();
    if (director && director.phase === 'idle' && !cottage.destroyed) {
      director.startWave(director.wave + 1);
      updateWaveHud();
    }
  }
});

// Wheel: TD zoom, clamped 30–120 m inside the manager (§1.10). In FPS view
// the wheel belongs to weapon cycling (§1.2, P6+), so TD only.
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    if (viewManager.mode !== 'td') return;
    e.preventDefault();
    viewManager.wheel(e.deltaY / 100);
  },
  { passive: false },
);

// Drag: grab-the-map pan in TD view (§1.2). Pixels convert to ground metres
// through the camera's own frustum (tdMetersPerPixel — G5-checked). While
// build mode is engaged (§1.5), LMB is the build action instead — the ghost
// never drags the map; RMB cancels ghost/hammer (§1.2).
let dragging = false;
let lastX = 0;
let lastY = 0;
renderer.domElement.addEventListener('mousedown', (e) => {
  if (e.button === 0) {
    if (builder && builder.ghost.engaged) {
      doBuildAction();
      return;
    }
    if (viewManager.mode === 'td') {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    }
  } else if (e.button === 2) {
    if (builder && builder.ghost.engaged) {
      releaseTipLock();
      builder.cancel();
      updateBuildHud();
    }
  }
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

// Cursor NDC for the TD build aim (§1.5: the ghost follows the cursor).
renderer.domElement.addEventListener('mousemove', (e) => {
  const r = renderer.domElement.getBoundingClientRect();
  mouseNdc.set(
    ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1,
    -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1,
  );
});
window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const mpp = tdMetersPerPixel(
    viewManager.zoom,
    camera.fov,
    renderer.domElement.clientHeight || 1,
  );
  viewManager.dragPan(e.clientX - lastX, e.clientY - lastY, mpp);
  lastX = e.clientX;
  lastY = e.clientY;
});
window.addEventListener('mouseup', () => {
  dragging = false;
});
window.addEventListener('blur', () => {
  dragging = false;
});

// Read-only probe hook so browser gates can assert boot/view state (§ house
// rule: ship the debug hook from the first draft). Tests read; never write.
window.GERANIUM = {
  renderer,
  scene,
  camera,
  phase: 'P5',
  get ready() {
    return readyFlag;
  },
  get island() {
    return island;
  },
  get chunkMeshes() {
    return chunkMeshes;
  },
  get meshMs() {
    return meshMs;
  },
  get player() {
    return player;
  },
  get view() {
    return viewManager;
  },
  get viewMode() {
    return viewManager.mode;
  },
  get zoom() {
    return viewManager.zoom;
  },
  get renderFrames() {
    return frames;
  },
  get simTick() {
    return simClock.tick;
  },
  get simTime() {
    return simClock.simTime;
  },
  get timeStopped() {
    return simClock.stopped;
  },
  // P4 build system probes (read-only; browser gates assert these).
  get builder() {
    return builder;
  },
  get buildArmed() {
    return builder ? builder.ghost.armed : null;
  },
  get buildHammer() {
    return builder ? builder.ghost.hammer : false;
  },
  get buildCoins() {
    return builder ? builder.coins : null;
  },
  get buildCount() {
    return builder ? builder.towerCount : 0;
  },
  get aimTile() {
    return aimTile;
  },
  get aimValid() {
    return aimValid ? aimValid.valid : null;
  },
  get aimReason() {
    return aimValid ? aimValid.reason : null;
  },
  get aimTowerTile() {
    return aimTower ? [aimTower.x, aimTower.z] : null;
  },
  get ghostMesh() {
    return ghostMesh;
  },
  // P5 wave-sim probes (read-only; browser gates assert these).
  get director() {
    return director;
  },
  get corridor() {
    return corridor;
  },
  get wave() {
    return director ? director.wave : 0;
  },
  get wavePhase() {
    return director ? director.phase : 'idle';
  },
  get enemiesAlive() {
    return director ? director.enemies.length : 0;
  },
  get enemySnapshot() {
    return director
      ? director.enemies.map((e) => ({
          uid: e.uid,
          type: e.boss ? `boss:${e.bossId}` : e.type,
          x: e.x,
          z: e.z,
          dist: e.dist,
          hp: e.hp,
          state: e.state,
        }))
      : [];
  },
  get enemyMeshCount() {
    return enemySkin ? enemySkin.meshCount : 0;
  },
  get cottageHp() {
    return cottage ? cottage.hp : null;
  },
  get cottageDestroyed() {
    return cottage ? cottage.destroyed : null;
  },
  get seeds() {
    return director ? director.seedsAtDawn() : 0;
  },
  get structures() {
    return structWorld ? structWorld.structures() : [];
  },
};

// --- main loop ---------------------------------------------------------------
let lastMs = performance.now();
let frames = 0;
renderer.setAnimationLoop((nowMs) => {
  const dt = Math.min((nowMs - lastMs) / 1000, FRAME_DELTA_CAP_S);
  lastMs = nowMs;
  frames++;

  // The simulation clock: 0 while time is stopped (§1.10). The P5 wave sim
  // consumes this — the field freezes through the stop while camera/UI/build
  // stay on real dt ("pause freezes the world but not the builder").
  const simDt = simClock.step(dt);

  // TD pan from the held WASD keys (§1.2: WASD pans in TD view).
  if (viewManager.mode === 'td' && player) {
    const k = player.keyState;
    const fwd = (k.forward ? 1 : 0) - (k.back ? 1 : 0);
    const strafe = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    if (fwd !== 0 || strafe !== 0) viewManager.pan(fwd, strafe, dt);
  }

  // The camera flight runs on real time — §1.10: the camera stays live
  // through time stop (the sim clock lands with the time-stop step).
  viewManager.update(dt);
  const mode = viewManager.mode;

  // The builder drives the camera in FPS view; the view manager owns it in
  // TD + transitions. The player simulates only in FPS view (in TD, WASD
  // belongs to the camera — §1.2).
  if (player && mode === 'fps') player.update(dt);
  if (player) {
    const eye = player.getEyePose();
    viewManager.setFpsPose(eye.pos, eye.quat); // flights target live shoulders
  }
  if (mode !== 'fps') {
    const pose = viewManager.getPose();
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.quaternion.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
  }

  // Build aim runs on real time in every view (§1.5/§1.10): the ghost, its
  // green/red validity and the cost tooltip follow the active camera —
  // TD cursor or FPS crosshair — through time stop included (D11).
  updateBuildAim();

  // The P5 wave sim (§2.3): structures sync from the builder registry, the
  // director integrates the field on the sim clock (frozen = 0 dt), then the
  // skin mirrors entity state into placeholder meshes.
  if (director) {
    structWorld.sync();
    director.update(simDt);
    enemySkin.sync(director, viewManager.mode);
    updateWaveHud();
  }

  renderer.render(scene, camera);
  if (frames === 1) {
    const overlay = document.getElementById('boot');
    if (overlay && readyFlag) overlay.remove();
  }
});

console.log(`GERANIUM: boot OK — P5 views + time stop + build + waves (three r${THREE.REVISION})`);