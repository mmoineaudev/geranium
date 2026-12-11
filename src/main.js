// GERANIUM — P3 boot + view manager (SPEC §2.1, §2.3 P3, §1.10).
//
// The page boots straight into the game's view model: the TD command view —
// a top-down rig over the island centre at max zoom (§1.10) — with Tab flying
// TD ↔ FPS over a 0.4 s interpolated camera flight (§2.3 P3; G5 gates the
// three-free core in view/manager.js, which is the exact code that runs).
//
// Controls (§1.2): TD — WASD/drag pan, wheel zoom clamped 30–120 m;
// FPS — pointer-lock mouse look (the lock rides the Tab keydown gesture);
// P — time stop (§1.10): the sim clock (view/sim-clock.js) freezes while
// camera, UI and the builder stay live. The P1 overview boot camera and the
// P2 click-to-activate seam are replaced by the view manager.
//
// Budgets honoured (§3.3): DPR ≤ 1.5, Δt ≤ 0.1 s, ≤ 260 draws.

import * as THREE from 'three';
import { DPR_CAP, FRAME_DELTA_CAP_S, ISLAND_GRID } from './constants.js';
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
let player = null;
let readyFlag = false;
let meshMs = 0;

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
    }
    // The FPS controller — inert until the view manager puts us in FPS view
    // (P3: Tab; the P2 click-to-activate seam is gone).
    player = createPlayerController({
      camera,
      dom: renderer.domElement,
      island,
    });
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
// through the camera's own frustum (tdMetersPerPixel — G5-checked).
let dragging = false;
let lastX = 0;
let lastY = 0;
renderer.domElement.addEventListener('mousedown', (e) => {
  if (e.button === 0 && viewManager.mode === 'td') {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  }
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
  phase: 'P3',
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
};

// --- main loop ---------------------------------------------------------------
let lastMs = performance.now();
let frames = 0;
renderer.setAnimationLoop((nowMs) => {
  const dt = Math.min((nowMs - lastMs) / 1000, FRAME_DELTA_CAP_S);
  lastMs = nowMs;
  frames++;

  // The simulation clock: 0 while time is stopped (§1.10). The world systems
  // that consume this (enemies, towers, day/night) land with P5+; the camera,
  // UI and the builder stay on real dt — "pause freezes the world but not
  // the builder" (§2.3 P3 exit).
  simClock.step(dt);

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

  renderer.render(scene, camera);
  if (frames === 1) {
    const overlay = document.getElementById('boot');
    if (overlay && readyFlag) overlay.remove();
  }
});

console.log(`GERANIUM: boot OK — P3 views + time stop (three r${THREE.REVISION})`);