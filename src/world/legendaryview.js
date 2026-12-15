// GERANIUM — the legendary markers (SPEC §1.16, D58).
//
// Browser module (three.js). The five per-run spots render as floating gold
// gems over a subtle light beam — EMISSIVE-ONLY (MeshBasic, §4.9 law): zero
// Light objects, the G2/G14 light census is untouched; the D61 bloom pass
// makes the gold read at a distance (the beam is the findability carrier —
// "hidden at seeded-random spots" is exploration, not hide-and-seek).
//
// Run-level system: created by startRun with the run's rolled spots, torn
// down by destroyRun (G11-stable — the meshes leave the scene, a fresh run
// re-creates them from the NEW spots; the old five never survive). A
// discovered spot zero-scales its instances (the gem is found — §1.2 touch
// law); the chip reads n/5 from the run state (main.js).
//
// The census tag isLegendaryMarker is DELIBERATELY not isScatter — G2's
// scatter census counts the committed island scatter only; the markers are
// run loot, not island data.

import * as THREE from 'three';

const GEM_GEO = new THREE.OctahedronGeometry(0.42);
const GEM_MAT = new THREE.MeshBasicMaterial({ color: 0xffd27a }); // §4.9 gold
const BEAM_GEO = new THREE.CylinderGeometry(0.09, 0.16, 5.5, 6, 1, true);
const BEAM_MAT = new THREE.MeshBasicMaterial({
  color: 0xffd27a,
  transparent: true,
  opacity: 0.28,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const FLOAT_H = 1.25; // the gem hovers above the surface
const BOB_AMP = 0.16;
const BOB_HZ = 1.4;
const SPIN_HZ = 0.9;

/**
 * createLegendaryView — the marker layer for one run's five spots.
 * opts: { scene, spots } — spots from rollLegendarySpots (world x/z + surface y).
 */
export function createLegendaryView({ scene, spots }) {
  if (!scene || !Array.isArray(spots)) throw new Error('createLegendaryView: scene + spots required');
  const n = spots.length;
  const gems = new THREE.InstancedMesh(GEM_GEO, GEM_MAT, n);
  const beams = new THREE.InstancedMesh(BEAM_GEO, BEAM_MAT, n);
  gems.userData.isLegendaryMarker = true; // census tag — NOT isScatter (G2 law)
  beams.userData.isLegendaryMarker = true;
  gems.castShadow = false;
  gems.receiveShadow = false;
  beams.castShadow = false;
  beams.receiveShadow = false;
  gems.frustumCulled = false; // 5 instances — culling never pays for itself
  beams.frustumCulled = false;
  scene.add(gems);
  scene.add(beams);

  const found = new Set(); // spot indexes zero-scaled (discovered)
  const _m4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scl = new THREE.Vector3();
  let clock = 0;

  function write(i, gemScale) {
    const s = spots[i];
    const hidden = found.has(i) || gemScale === 0;
    _pos.set(s.x, s.y + FLOAT_H, s.z);
    _euler.set(0, clock * Math.PI * 2 * SPIN_HZ + i, 0);
    _quat.setFromEuler(_euler);
    _scl.setScalar(hidden ? 0 : gemScale);
    _m4.compose(_pos, _quat, _scl);
    gems.setMatrixAt(i, _m4);
    // The beam stands from the surface up through the gem's float band.
    _pos.set(s.x, s.y + 2.75, s.z);
    _euler.set(0, 0, 0);
    _quat.setFromEuler(_euler);
    _scl.setScalar(hidden ? 0 : 1);
    _m4.compose(_pos, _quat, _scl);
    beams.setMatrixAt(i, _m4);
  }

  function sync(dt) {
    clock += dt; // real time — the markers are render dressing (D25 law: render stays live)
    const bob = Math.sin(clock * Math.PI * 2 * BOB_HZ) * BOB_AMP;
    for (let i = 0; i < n; i++) write(i, 1 + bob * 0.25);
    gems.instanceMatrix.needsUpdate = true;
    beams.instanceMatrix.needsUpdate = true;
  }

  /** Mark a spot discovered — its gem + beam vanish (the chip carries the count). */
  function markFound(index) {
    found.add(index);
    write(index, 0);
    gems.instanceMatrix.needsUpdate = true;
    beams.instanceMatrix.needsUpdate = true;
  }

  function destroy() {
    // G11-class restart law: the instance buffers leave with the mesh
    // (InstancedMesh.dispose); the geometry + material are module-shared
    // singletons — the next run's markers reuse them.
    gems.dispose();
    beams.dispose();
    scene.remove(gems);
    scene.remove(beams);
  }

  // Initial pose (sync would paint it on the first frame anyway).
  sync(0);
  return { sync, markFound, destroy, meshCount: () => 2, gemMesh: gems }; // gemMesh: D71's aim-ray target
}