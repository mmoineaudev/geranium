// GERANIUM — the D45 spawn-zone dressing for SPEC D69 ("the spawn zone is a
// factory, not just lava rock" — V3-C integration of the owner-approved B6
// asset set).
//
// The committed layout table lives in ./factory-layout.js (three-free, shared
// with the walkability probe) — this module is the renderer, on the props.js
// pattern (§4.9/§4.10):
//
//   - one manifest-driven load per approved B6 row (modelLoader.template),
//   - foot-at-surface placement (props.js law: y = surfaceY of the anchor),
//   - merged by PALETTE SIGNATURE into a handful of static meshes so the
//     whole dressing costs a handful of draw calls — the factory must not
//     disturb the G2 [6] ≤ 1-draw-per-visible-chunk law (§3.1);
//   - island-level scenery: built once in bootIsland, never rebuilt by
//     restartRun (the G11 restart law — geometry count stays flat).
//
// D45 laws that must survive (G13 / the V3-C probe assert them):
//   - the spawn mask / walkability are untouched (no voxel or mask writes);
//   - the gate tile stays the only spawn origin, and the corridor exit from
//     the cave mouth to the first corridor tile stays walkable and 3 tiles
//     wide — every pad clears the road (layout table + probe);
//   - the production FX (lightning flash + smoke column, src/world/spawnfx.js)
//     are untouched: the dressing adds NO trigger, NO audio, NO Light object.
//
// Emissive law (§4.9/D35): the B6 assets carry emissive MATERIALS only
// (lava_e / amber_e in the palette). The dressing therefore adds ZERO real
// lights — the G14 census (≤ 13 night lights) is untouched; the accents glow
// through the D61 bloom pass exactly like the B5 lanterns and the D70d
// projectile emission.

import * as THREE from 'three';
import { resolveFactoryPlacements } from './factory-layout.js';

const DRAW_KEY_EMISSIVE = (mat) => {
  const e = mat.emissive;
  const on = e && (e.r > 0 || e.g > 0 || e.b > 0);
  return on ? `e:${e.getHexString()}:${(mat.emissiveIntensity ?? 1).toFixed(2)}` : 'plain';
};

/**
 * Merge a list of { geometry, color } into ONE indexed BufferGeometry whose
 * vertices carry their source material colour (the vertex-colour trick the
 * terrain already uses, §4.9). Returns null when the list is empty.
 */
function mergeColored(parts) {
  if (!parts.length) return null;
  let vertCount = 0;
  let indexCount = 0;
  for (const p of parts) {
    vertCount += p.geometry.getAttribute('position').count;
    indexCount += p.geometry.index ? p.geometry.index.count : p.geometry.getAttribute('position').count;
  }
  const pos = new Float32Array(vertCount * 3);
  const nrm = new Float32Array(vertCount * 3);
  const col = new Float32Array(vertCount * 3);
  const idx = new Uint32Array(indexCount);
  let vOff = 0;
  let iOff = 0;
  for (const { geometry, color } of parts) {
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    pos.set(p.array.subarray(0, p.count * 3), vOff * 3);
    if (n) nrm.set(n.array.subarray(0, n.count * 3), vOff * 3);
    for (let i = 0; i < p.count; i++) {
      col[(vOff + i) * 3] = color.r;
      col[(vOff + i) * 3 + 1] = color.g;
      col[(vOff + i) * 3 + 2] = color.b;
    }
    const g = geometry.index;
    if (g) {
      for (let i = 0; i < g.count; i++) idx[iOff + i] = vOff + g.array[i];
      iOff += g.count;
    } else {
      for (let i = 0; i < p.count; i++) idx[iOff + i] = vOff + i;
      iOff += p.count;
    }
    vOff += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/**
 * createFactoryDressing — the D69 spawn-zone factory set.
 *
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {object} o.island decoded island (masks + surfaceY)
 * @param {{ template(id): THREE.Group|null }} o.modelLoader manifest loader
 * @param {Record<string, number[]>} o.dims manifest dims_m per B6 id
 * @returns {{ placements, meshes, drawCalls, destroy }}
 */
export function createFactoryDressing({ scene, island, modelLoader, dims }) {
  if (!scene || !island) throw new Error('createFactoryDressing: scene + island required');
  const placements = resolveFactoryPlacements(island, dims);

  // --- billboard-free static merge: one bucket per material signature ----
  const buckets = new Map(); // draw key → { parts, material }
  const missing = [];

  for (const p of placements) {
    const template = modelLoader ? modelLoader.template(p.id) : null;
    if (!template) {
      // Loud, never silent (§4.10/D16): an approved structure that cannot
      // render is a bug — the rest of the set still places.
      missing.push(p.id);
      console.error(`[D69] factory asset ${p.id} has no loaded model — skipped`);
      continue;
    }
    const inst = template.clone(true);
    inst.position.set(p.x, p.y, p.z);
    inst.rotation.y = p.rotY;
    inst.updateMatrixWorld(true);
    inst.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld); // bake the placement into world space
      const mat = o.material;
      const key = DRAW_KEY_EMISSIVE(mat);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          parts: [],
          material:
            key === 'plain'
              ? new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true })
              : new THREE.MeshLambertMaterial({
                  color: mat.color?.clone() ?? new THREE.Color(0xffffff),
                  emissive: mat.emissive?.clone() ?? new THREE.Color(0x000000),
                  emissiveIntensity: mat.emissiveIntensity ?? 1,
                  flatShading: true,
                  side: mat.side ?? THREE.FrontSide,
                }),
        };
        buckets.set(key, bucket);
      }
      bucket.parts.push({ geometry: geo, color: mat.color ?? new THREE.Color(0xffffff) });
    });
  }

  const meshes = [];
  for (const [key, { parts, material }] of buckets) {
    const geometry = mergeColored(parts);
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.isFactory = true;
    mesh.userData.factoryDrawKey = key;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    meshes.push(mesh);
  }

  return {
    placements,
    meshes,
    get drawCalls() {
      return meshes.length;
    },
    get missing() {
      return missing.slice();
    },
    /** Island-level scenery — built once, survives restarts (props.js law). */
    destroy() {
      /* no-op by design — the dressing outlives runs (§4.11) */
    },
  };
}
