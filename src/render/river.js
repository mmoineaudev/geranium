// src/render/river.js — V3-A river ribbon (D67 (b), SPEC §4.8).
//
// The island's water is two different things:
//   - the SEA + POND: one flat plane at sea level (main.js) — those bodies are
//     level by law (§4.8 water level 1 m);
//   - the RIVER: a descending channel from the mountain flank to the sea, so it
//     CANNOT ride the flat plane. It is drawn as one committed ribbon whose
//     per-sample heights are the generator's DERIVED water surface
//     (meta.river.points = [x, z, y] every 2 m).
//
// ONE mesh, one draw call, zero lights (§4.9 / S9 census law): MeshLambert with
// the §4.9 water colour #5cc8ff, slightly translucent so the carved gravel bed
// shows through the shallows. Width comes from meta.river.widthM; the ribbon
// edge is the committed water mask edge (the water is exactly as wide as the
// channel the masks declare).
//
// three-only (browser). Pure function of the committed data — no RNG, no clock.

import * as THREE from 'three';

/** Water colour — §4.9 palette, the same #5cc8ff the sea plane uses. */
const WATER_COLOR = 0x5cc8ff;

/**
 * Build the river ribbon mesh from the committed river meta.
 * @param {{points: number[][], widthM: number}} river meta.river
 * @returns {THREE.Mesh} mesh with userData.isRiver = true
 */
export function buildRiverMesh(river) {
  const pts = Array.isArray(river?.points) ? river.points : [];
  const halfW = Math.max(0.5, (river?.widthM ?? 4) / 2);
  const positions = [];
  const normals = [];
  const indices = [];

  if (pts.length >= 2) {
    // left/right offsets per sample, perpendicular in the XZ plane
    const verts = [];
    for (let i = 0; i < pts.length; i++) {
      const [x, z, y] = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let dx = next[0] - prev[0];
      let dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      // left-hand perpendicular
      const px = -dz;
      const pz = dx;
      verts.push([x + px * halfW, y, z + pz * halfW], [x - px * halfW, y, z - pz * halfW]);
    }
    for (const v of verts) {
      positions.push(v[0], v[1], v[2]);
      normals.push(0, 1, 0);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = i * 2;
      const b = i * 2 + 1;
      const c = (i + 1) * 2;
      const d = (i + 1) * 2 + 1;
      // outward winding: the ribbon faces +Y
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  geom.computeBoundingSphere();

  const mat = new THREE.MeshLambertMaterial({
    color: WATER_COLOR,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'river';
  mesh.userData.isRiver = true;
  mesh.userData.samples = pts.length;
  mesh.userData.widthM = halfW * 2;
  return mesh;
}
