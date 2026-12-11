// GERANIUM — P1 boot: the committed island renders from the boot camera.
//
// Replaces the P0 placeholder world: fetches data/island.json (committed,
// never regenerated at runtime — D3/D7), decodes it with the three-free
// island.js loader, greedy-meshes the 144 chunks (chunk-mesher.js, also
// three-free) and draws them — one draw call per visible chunk (§4.9). The
// pond + open sea render as one water plane at y ≈ 1 (§4.9 water #5cc8ff);
// the water *mask* stays a committed gameplay mask, not render geometry.
//
// P2 adds the FPS player controller (player/controller.js): the page still
// boots on the overview camera; the first click activates the FPS view
// (pointer lock) and the island becomes roamable on foot. P3 (TD/FPS views,
// time stop) and P5+ (waves) build on this; this file becomes the view
// manager in P3 (§2.1).
//
// Budgets honoured (§3.3): DPR ≤ 1.5, Δt ≤ 0.1 s, ≤ 260 draws.

import * as THREE from 'three';
import { DPR_CAP, FRAME_DELTA_CAP_S } from './constants.js';
import { decodeIslandData } from './world/island.js';
import { meshAllChunks } from './world/chunk-mesher.js';
import { createPlayerController } from './player/controller.js';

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
// Boot camera: whole-island overview from the south (§1.4 "whole map" feel).
// P3 replaces this with the TD rig + Tab transition.
camera.position.set(192, 290, 532);
camera.lookAt(192, 0, 180);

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

let island = null;
let chunkMeshes = [];
let player = null;
let readyFlag = false;
let meshMs = 0;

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
    // P2: the FPS controller — inert until the first click activates it
    // (pointer lock needs a user gesture); the overview camera holds until then.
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

// Read-only probe hook so browser gates can assert boot state (§ house rule:
// ship the debug hook from the first draft). Tests read; they never write.
window.GERANIUM = {
  renderer,
  scene,
  camera,
  phase: 'P2-player',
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
};

let lastMs = performance.now();
let frames = 0;
renderer.setAnimationLoop((nowMs) => {
  const dt = Math.min((nowMs - lastMs) / 1000, FRAME_DELTA_CAP_S);
  lastMs = nowMs;
  if (player) player.update(dt); // P2: the player controller consumes Δt
  renderer.render(scene, camera);
  if (++frames === 1) {
    const overlay = document.getElementById('boot');
    if (overlay && readyFlag) overlay.remove();
  }
});

console.log(`GERANIUM: boot OK — P1 island (three r${THREE.REVISION})`);