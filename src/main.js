// GERANIUM — P0 scaffold boot.
//
// Boots the renderer on the vendored three.js and draws a placeholder frame
// proving the whole pipeline works: static ES-module site, importmap, no-store
// dev server, WebGL context, lights, resize, capped frame loop. The island
// (P1), player (P2), views (P3) and waves (P5) replace the placeholders; this
// file becomes the view manager in P3 (§2.1).
//
// Budgets honoured from day one (§3.3): DPR ≤ 1.5, Δt ≤ 0.1 s.

import * as THREE from 'three';

const DPR_CAP = 1.5; // §3.3 — constants.js exports the contract once P0 step 2 lands
const DT_CAP_S = 0.1; // §3.3 — a stalled tab must not integrate a huge step

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd0e8); // placeholder sky

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  500,
);
camera.position.set(6, 5, 8);
camera.lookAt(0, 0.5, 0);

// Placeholder stand-ins so the boot frame reads as a world, not a void:
// grass-coloured ground (§4.9 grass family) and one geranium-pink marker.
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshLambertMaterial({ color: 0x7ddf64 }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const marker = new THREE.Mesh(
  new THREE.BoxGeometry(1, 2, 1),
  new THREE.MeshLambertMaterial({ color: 0xff4fa3 }),
);
marker.position.y = 1;
scene.add(marker);

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a5f3a, 0.9));
const sun = new THREE.DirectionalLight(0xfff2d9, 1.6);
sun.position.set(5, 10, 3);
scene.add(sun);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Read-only probe hook so browser gates can assert boot state (§ house rule:
// ship the debug hook from the first draft). Tests read; they never write.
window.GERANIUM = Object.freeze({ renderer, scene, camera, phase: 'P0-scaffold' });

const bootOverlay = document.getElementById('boot');
let lastMs = performance.now();
let frames = 0;
renderer.setAnimationLoop((nowMs) => {
  const dt = Math.min((nowMs - lastMs) / 1000, DT_CAP_S);
  lastMs = nowMs;
  marker.rotation.y += dt * 0.8; // one animated element: the boot frame lives
  renderer.render(scene, camera);
  if (++frames === 1 && bootOverlay) bootOverlay.remove();
});

console.log(`GERANIUM: boot OK — P0 scaffold (three r${THREE.REVISION})`);