// GERANIUM — chunk mesher (SPEC §2.1 world/, §4.8, §4.9; phase P1 step 2).
//
// 32×32-voxel columns → 144 chunks (CHUNK_COUNT). Greedy meshing: coplanar,
// same-material, same-AO-signature face cells merge into rectangles, so one
// chunk = one BufferGeometry = one draw call (§4.9 budget: ≤ 1 draw/chunk,
// 144 max, ≤ 260 total). Vertex colours from the §4.9 palette, no texture
// maps. AO baked per vertex (3-occupancy classic, no flip).
//
// Pure computation — ZERO three.js import (house rule, same as constants.js /
// island.js): the gates mesh all 144 chunks in plain Node and assert winding,
// AO range, greedy efficiency and colour bounds; main.js wraps the arrays in
// three.js geometry. Deterministic: the only "randomness" is an integer hash
// of world coordinates (vertex-colour jitter), never Math.random.
//
// Materials (committed by tools/gen-island.mjs):
//   0 air · 1 stone · 2 dirt · 3 grass · 4 road · 5 sand · 6 lava (v2 D45 —
//   the spawn-zone field theme)
// §4.9 palette: grass #7ddf64 family · road #c89b6a · rock #9aa7b8 ·
// sand #e8d8a0 · water #5cc8ff · lava #ff6a2a (spawn-zone theme). Dirt is
// not an enumerated terrain colour — it renders as the road (dirt) family
// darkened: the subsurface of the road.
//
// Coordinate law: voxel (x, y, z) occupies the world cube [x,x+1)×[y,y+1)×
// [z,z+1). Chunks are 32×32 columns (x, z); y runs the full 0..23. Neighbour
// sampling reads the GLOBAL voxel array → no seams at chunk borders, AO is
// consistent across borders; greedy rectangles are clipped to the chunk →
// no face is ever emitted twice.

import { CHUNK_SIZE, TERRAIN_MAX_Y } from '../constants.js';

export const MAT = Object.freeze({
  AIR: 0, STONE: 1, DIRT: 2, GRASS: 3, ROAD: 4, SAND: 5, LAVA: 6,
});

export const PALETTE = Object.freeze({
  1: 0x9aa7b8, // rock / stone
  2: 0xa07c54, // dirt = road family darkened (subsurface)
  3: 0x7ddf64, // grass
  4: 0xc89b6a, // road
  5: 0xe8d8a0, // sand
  6: 0xff6a2a, // lava (v2 D45 — the spawn-zone field theme; hot orange, §4.9
  //   "bright and saturated"; a flat vertex colour placeholder until the B6
  //   spawn-zone field assets land — visual only, solid, no damage law)
});

const AO_LEVELS = Object.freeze([1.0, 0.8, 0.66, 0.54]); // 0..3 occluders

// Face tables, per (axis, sign). verts = the 4 corner offsets relative to the
// voxel min corner, ordered so triangles (0,1,2)+(0,2,3) wind CCW seen from
// OUTSIDE (outward normal s·ê). Each table entry was derived by hand:
// (c1−c0)×(c2−c0) == (c2−c0)×(c3−c0) == s·ê. corners = per-corner tangent
// offsets (du along t1, dv along t2) in the SAME vertex order, for AO sampling.
const FACES = Object.freeze({
  '0,1': { // +X
    t1: 1, t2: 2,
    verts: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
    corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
  },
  '0,-1': { // -X
    t1: 1, t2: 2,
    verts: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    corners: [[0, 0], [0, 1], [1, 1], [1, 0]],
  },
  '1,1': { // +Y (top)
    t1: 0, t2: 2,
    verts: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    corners: [[0, 0], [0, 1], [1, 1], [1, 0]],
  },
  '1,-1': { // -Y — island underside: never drawn (the water plane covers it)
    t1: 0, t2: 2,
    verts: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
  },
  '2,1': { // +Z
    t1: 0, t2: 1,
    verts: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
  },
  '2,-1': { // -Z
    t1: 0, t2: 1,
    verts: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    corners: [[0, 0], [0, 1], [1, 1], [1, 0]],
  },
});
const FACE_LIST = Object.freeze(
  ['0,1', '0,-1', '1,1', '1,-1', '2,1', '2,-1'].map((key) => {
    const [a, s] = key.split(',');
    return { axis: Number(a), sign: Number(s), table: FACES[key] };
  }),
);

/** Deterministic 0..1 hash of a world position — colour jitter only. */
function jitterHash(x, y, z) {
  let h = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear-space RGB of a palette hex (vertex colours are linear in three). */
export function paletteLinear(hex) {
  return [
    srgbToLinear(((hex >> 16) & 255) / 255),
    srgbToLinear(((hex >> 8) & 255) / 255),
    srgbToLinear((hex & 255) / 255),
  ];
}

/**
 * World coords of slice cell (i, j) at slice coordinate `along`.
 * `along` runs the face axis (x/z slices iterate the chunk's 32-wide band,
 * y slices the full height). Tangent index i (axis t1) / j (axis t2) map to
 * world coords: tangent axis 0 → x0+i, axis 2 → z0+j, axis 1 (y) → index.
 */
function sliceVoxel(axis, t1, t2, i, j, along, x0, z0) {
  const v = [0, 0, 0];
  v[axis] = along;
  v[t1] = t1 === 0 ? x0 + i : t1 === 2 ? z0 + i : i;
  v[t2] = t2 === 0 ? x0 + j : t2 === 2 ? z0 + j : j;
  return v;
}

/**
 * Greedy-mesh one 32×32 chunk column (cx, cz).
 * Returns { positions, normals, colors, indices, quads, triCount } as plain
 * typed arrays in world space (the mesh object sits at the origin).
 */
export function meshChunk(island, cx, cz) {
  const grid = island.grid;
  const maxY = island.maxY;
  const x0 = cx * CHUNK_SIZE;
  const z0 = cz * CHUNK_SIZE;
  const x1 = Math.min(grid, x0 + CHUNK_SIZE);
  const z1 = Math.min(grid, z0 + CHUNK_SIZE);

  const matAt = (x, y, z) =>
    x >= 0 && x < grid && y >= 0 && y < maxY && z >= 0 && z < grid
      ? island.matAt(x, y, z)
      : MAT.AIR;

  // AO occupancy around one face corner: the voxel in front of the face,
  // shifted ±1 along each tangent by the corner's (du, dv). `spec` carries
  // the real face geometry (axis, sign, t1, t2) — NOT the FACE_LIST wrapper,
  // whose t1/t2 are undefined (a silent-zero-AO bug once shipped here).
  const aoCorner = (vox, spec, du, dv) => {
    const { axis, sign, t1, t2 } = spec;
    const n = [vox[0], vox[1], vox[2]];
    n[axis] += sign;
    const d1 = du === 0 ? -1 : 1;
    const d2 = dv === 0 ? -1 : 1;
    const o1 = matAt(
      n[0] + (t1 === 0 ? d1 : 0), n[1] + (t1 === 1 ? d1 : 0), n[2] + (t1 === 2 ? d1 : 0),
    ) !== 0 ? 1 : 0;
    const o2 = matAt(
      n[0] + (t2 === 0 ? d2 : 0), n[1] + (t2 === 1 ? d2 : 0), n[2] + (t2 === 2 ? d2 : 0),
    ) !== 0 ? 1 : 0;
    if (o1 && o2) return o1 + o2; // corner hidden behind both sides
    const o3 = matAt(
      n[0] + (t1 === 0 ? d1 : 0) + (t2 === 0 ? d2 : 0),
      n[1] + (t1 === 1 ? d1 : 0) + (t2 === 1 ? d2 : 0),
      n[2] + (t1 === 2 ? d1 : 0) + (t2 === 2 ? d2 : 0),
    ) !== 0 ? 1 : 0;
    return o1 + o2 + o3;
  };

  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  let quads = 0;

  for (const face of FACE_LIST) {
    const { axis, sign, table } = face;
    const { t1, t2, corners } = table; // verts[] kept in the table as winding docs
    if (axis === 1 && sign === -1) continue; // island underside
    const spec = { axis, sign, t1, t2 };

    // Slice grid dims: tangent axis 1 (y) spans the full height, else 32.
    const nu = t1 === 1 ? maxY : CHUNK_SIZE;
    const nv = t2 === 1 ? maxY : CHUNK_SIZE;
    const faceMask = new Uint8Array(nu * nv);
    const sigMask = new Int32Array(nu * nv);
    const visMask = new Uint8Array(nu * nv);

    const alongMin = axis === 1 ? 0 : axis === 0 ? x0 : z0;
    const alongMax = axis === 1 ? maxY : axis === 0 ? x1 : z1;
    for (let along = alongMin; along < alongMax; along++) {
      faceMask.fill(0);
      sigMask.fill(-1);
      visMask.fill(0);

      // Pass 1: mark exposed face cells + their AO signatures.
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const vox = sliceVoxel(axis, t1, t2, i, j, along, x0, z0);
          const m = matAt(vox[0], vox[1], vox[2]);
          if (m === MAT.AIR) continue;
          const nb = [vox[0], vox[1], vox[2]];
          nb[axis] += sign;
          if (matAt(nb[0], nb[1], nb[2]) !== MAT.AIR) continue; // hidden face
          let sig = 0;
          for (let c = 0; c < 4; c++) {
            sig |= aoCorner(vox, spec, corners[c][0], corners[c][1]) << (c * 2);
          }
          faceMask[j * nu + i] = 1;
          sigMask[j * nu + i] = sig;
        }
      }

      // Pass 2: greedy-merge rectangles of equal (material, signature).
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const cell = j * nu + i;
          if (!faceMask[cell] || visMask[cell]) continue;
          const base = sliceVoxel(axis, t1, t2, i, j, along, x0, z0);
          const m = matAt(base[0], base[1], base[2]);
          const sig = sigMask[cell];

          let w = 1;
          while (i + w < nu) {
            const c2 = j * nu + (i + w);
            if (!faceMask[c2] || visMask[c2] || sigMask[c2] !== sig) break;
            const v2 = sliceVoxel(axis, t1, t2, i + w, j, along, x0, z0);
            if (matAt(v2[0], v2[1], v2[2]) !== m) break;
            w++;
          }
          let h = 1;
          grow: while (j + h < nv) {
            for (let k = 0; k < w; k++) {
              const c2 = (j + h) * nu + (i + k);
              if (!faceMask[c2] || visMask[c2] || sigMask[c2] !== sig) break grow;
              const v2 = sliceVoxel(axis, t1, t2, i + k, j + h, along, x0, z0);
              if (matAt(v2[0], v2[1], v2[2]) !== m) break grow;
            }
            h++;
          }
          for (let dj = 0; dj < h; dj++) {
            for (let di = 0; di < w; di++) visMask[(j + dj) * nu + (i + di)] = 1;
          }

          // Emit the merged quad (world space, outward normal, baked AO).
          // Corner c sits at the rectangle corner: unit offset on the face
          // axis, tangent offsets scaled by the merged extent (w along t1,
          // h along t2). Emitting unit-cube offsets here once shrank every
          // merged rectangle to its base corner — holes everywhere, invisible
          // to a winding check (the quads were valid, just tiny).
          const nrm = [0, 0, 0];
          nrm[axis] = sign;
          const col = paletteLinear(PALETTE[m] ?? PALETTE[MAT.STONE]);
          const vStart = positions.length / 3;
          for (let c = 0; c < 4; c++) {
            const p = [base[0], base[1], base[2]];
            p[axis] += sign > 0 ? 1 : 0;
            if (t1 === 0) p[0] += corners[c][0] * w;
            else if (t1 === 1) p[1] += corners[c][0] * w;
            else p[2] += corners[c][0] * w;
            if (t2 === 0) p[0] += corners[c][1] * h;
            else if (t2 === 1) p[1] += corners[c][1] * h;
            else p[2] += corners[c][1] * h;
            positions.push(p[0], p[1], p[2]);
            normals.push(nrm[0], nrm[1], nrm[2]);
            const ao = AO_LEVELS[(sig >> (c * 2)) & 3];
            const jit = 0.96 + 0.08 * jitterHash(p[0], p[1], p[2]);
            // Clamp to the committed [0,1] colour law (G2 [4]): the jitter can
            // peak at 1.04, and saturated palette channels (e.g. the lava
            // 0xff red, linear 1.0) would overflow — the clamp only ever
            // touches channels at the ceiling, so the look is unchanged.
            colors.push(
              Math.min(col[0] * ao * jit, 1),
              Math.min(col[1] * ao * jit, 1),
              Math.min(col[2] * ao * jit, 1),
            );
          }
          indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          quads++;
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    quads,
    triCount: indices.length / 3,
  };
}

/** Mesh every chunk of the island: grid/32 per axis → 144 entries. */
export function meshAllChunks(island) {
  const per = Math.round(island.grid / CHUNK_SIZE); // 12
  const out = [];
  for (let cz = 0; cz < per; cz++) {
    for (let cx = 0; cx < per; cx++) {
      out.push({ cx, cz, ...meshChunk(island, cx, cz) });
    }
  }
  return out;
}