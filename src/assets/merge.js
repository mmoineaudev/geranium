// GERANIUM — geometry merger for the instanced P8 skin + prop kit (§4.9/§4.10).
//
// The B1 enemy/boss and B2 prop GLBs each carry 2–5 primitives (albedo +
// emissive-trim material groups). Drawing them per-primitive burns a draw
// call per primitive per entity — 30 wave-15 enemies × 3 prims = 90 calls,
// which the G10 ≤260 budget cannot carry. The fix is the §4.9 perf law:
// "InstancedMesh per type" — merge every primitive that shares a material
// into ONE geometry, then draw it as a single InstancedMesh per (type ×
// material group). Two draws per enemy type regardless of count.
//
// This module is the merge step only: it turns a glbToGroup() Group into a
// list of { geometry, material } pairs ready for InstancedMesh. Browser
// side only (imports three); the three-free cores never touch it.

import * as THREE from 'three';

/**
 * Merge a THREE.Group's mesh children by material identity.
 *
 * Every child's model matrix is baked into a cloned geometry first (the
 * GLB converter bakes node TRS onto the mesh objects, not the geometries),
 * then geometries sharing a material are concatenated into one indexed
 * BufferGeometry. Attribute contract: position always; normal kept only
 * when EVERY geometry in the group carries one (mixed normal sets are
 * stripped — the voxel style is flat-shaded, §4.10, and flat shading works
 * from position alone); uv/color are dropped (the §4.10 contract forbids
 * texture maps anyway).
 *
 * @param {THREE.Group} group output of glbToGroup()
 * @returns {{ geometry: THREE.BufferGeometry, material: THREE.Material }[]}
 *   one entry per distinct material, in first-seen order
 */
export function mergeGroupByMaterial(group) {
  const byMat = new Map(); // material → { geos: [], hasNormal: boolean }
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!o.isMesh) return;
    o.updateMatrix();
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrix); // baked TRS — position + normal transformed
    let entry = byMat.get(o.material);
    if (!entry) {
      entry = { geos: [], allNormal: true };
      byMat.set(o.material, entry);
    }
    entry.geos.push(g);
    if (!g.getAttribute('normal')) entry.allNormal = false;
  });

  const out = [];
  for (const [material, { geos, allNormal }] of byMat) {
    let vertCount = 0;
    for (const g of geos) vertCount += g.getAttribute('position').count;
    const positions = new Float32Array(vertCount * 3);
    const normals = allNormal ? new Float32Array(vertCount * 3) : null;
    const indices = new Uint32Array(geos.reduce((a, g) => a + indexCount(g), 0));
    let vOff = 0;
    let iOff = 0;
    for (const g of geos) {
      const pos = g.getAttribute('position');
      positions.set(pos.array, vOff * 3);
      if (normals) normals.set(g.getAttribute('normal').array, vOff * 3);
      const n = indexCount(g);
      for (let i = 0; i < n; i++) {
        indices[iOff + i] = (g.index ? g.index.getX(i) : i) + vOff;
      }
      vOff += pos.count;
      iOff += n;
      g.dispose(); // clones only — the template geometry stays alive
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    if (normals) merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setIndex(new THREE.BufferAttribute(indices, 1));
    merged.computeBoundingSphere();
    out.push({ geometry: merged, material });
  }
  return out;
}

function indexCount(g) {
  return g.index ? g.index.count : g.getAttribute('position').count;
}