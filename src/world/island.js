// GERANIUM — island data loader (SPEC §2.1 world/, §4.8).
//
// Decodes the committed data/island.json into queryable arrays. The island is
// committed data (D3/D7): runs load this file, they never regenerate it.
//
// v2.0 redraft (D42–D46): the committed data carries the feature-aware
// layout — masks.spawn (the D45 stone-and-lava field, unbuildable) plus the
// committed lantern anchors (D46) and flower-field scatter (D44) in meta.
//
// Plain ES module, zero three.js import — importable in plain Node so the
// gates (G2/G3) run the exact same decode path the game uses.
//
// RLE format (committed by tools/gen-island.mjs):
//   voxel rows are visited y-major / z-minor; each row is a run along x.
//   mask rows are visited z-major; each row is a run along x.
//   A run packs as  mat * 512 + len  (mat ≤ 31, len ≤ 384).
//   voxels: dims [384, 24, 384] — flat index [y][z][x] = (y*grid+z)*grid+x.
//   masks:  dims [384, 384] — flat index [z][x] = z*grid+x.
//
// Surface semantics:
//   heightAt(x,z)    = column top (highest solid row + 1) — the raw column.
//   surfaceY(x,z)    = the surface a grounded walker stands on: the first
//                      solid row scanned from the bottom with 2 rows of air
//                      above it, +1. Identical to the column top everywhere
//                      except inside the gate cave carve, where it is the
//                      tunnel floor (the cliff top above it is unreachable —
//                      steep flanks — so the tunnel floor is the walkable one).

const SURF_HEADROOM = 2; // air rows required above a standable surface

/** Decode one RLE payload (packed mat*512+len runs) into a flat array. */
export function decodeRleRuns(runs, totalCells) {
  const out = new Uint8Array(totalCells);
  let cell = 0;
  for (let i = 0; i < runs.length; i++) {
    const packed = runs[i];
    const mat = (packed / 512) | 0;
    const len = packed % 512;
    if (cell + len > totalCells) {
      throw new Error(`island RLE overflow at run ${i}: cell ${cell}+${len} > ${totalCells}`);
    }
    out.fill(mat, cell, cell + len);
    cell += len;
  }
  if (cell !== totalCells) {
    throw new Error(`island RLE incomplete: decoded ${cell} of ${totalCells} cells`);
  }
  return out;
}

/**
 * Walker surface at (x, z): the first solid row from the bottom with enough
 * headroom above it, +1 (world y of the standable top). 0 when the column is
 * void (sea / pond bowl). Pure function of the voxel grid — the gates use it
 * to cross-check the committed surfaces mask.
 *
 * D34: rows above the array top count as open sky. The old bound-break made
 * the headroom law emergently cap the walker surface at maxY − 2 (22 m — the
 * hill peak), contradicting §4.8's published terrain law y ∈ [1,24] on the
 * 24 m mountain: standable columns read as void (SURF mask lie, bullets
 * punching through the crown via rayHitTerrain). Counting the sky keeps the
 * surface law aligned with the terrain law; nothing else moves.
 */
export function computeSurfaceY(voxels, grid, maxY, x, z) {
  if (x < 0 || x >= grid || z < 0 || z >= grid) return 0;
  const vIdx = (y) => (y * grid + z) * grid + x;
  for (let y = 0; y < maxY; y++) {
    if (voxels[vIdx(y)] === 0) continue;
    let headroom = 0;
    for (let k = 1; k <= SURF_HEADROOM; k++) {
      if (y + k >= maxY) {
        headroom++; // open sky above the array top
        continue;
      }
      if (voxels[vIdx(y + k)] !== 0) break;
      headroom++;
    }
    if (headroom === SURF_HEADROOM) return y + 1;
  }
  return 0;
}

/** Column top (highest solid row + 1), 0 when void. */
export function computeColumnTop(voxels, grid, maxY, x, z) {
  if (x < 0 || x >= grid || z < 0 || z >= grid) return 0;
  const vIdx = (y) => (y * grid + z) * grid + x;
  for (let y = maxY - 1; y >= 0; y--) {
    if (voxels[vIdx(y)] !== 0) return y + 1;
  }
  return 0;
}

/**
 * Decode data/island.json (plain object) into the island query API.
 * Throws on schema mismatch or RLE corruption — the file is committed data;
 * a bad decode must never pass silently.
 */
export function decodeIslandData(json) {
  if (!json || json.schema !== 1) {
    throw new Error(`island.json: unsupported schema ${json && json.schema} (want 1)`);
  }
  const grid = json.meta.grid;
  const maxY = json.meta.terrainMaxY;
  if (json.voxels.dims[0] !== grid || json.voxels.dims[1] !== maxY || json.voxels.dims[2] !== grid) {
    throw new Error('island.json: voxel dims disagree with meta');
  }

  const voxels = decodeRleRuns(json.voxels.runs, grid * maxY * grid);
  const maskCells = grid * grid;
  const pathMask = decodeRleRuns(json.masks.path, maskCells);
  const waterMask = decodeRleRuns(json.masks.water, maskCells);
  const buildableMask = decodeRleRuns(json.masks.buildable, maskCells);
  // v2 redraft (D45): the committed stone-and-lava spawn field. Required —
  // a missing mask is a bad decode and must never pass silently.
  if (!json.masks.spawn) {
    throw new Error('island.json: masks.spawn missing (D45 spawn-zone law)');
  }
  const spawnMask = decodeRleRuns(json.masks.spawn, maskCells);
  const surfaceMask = json.masks.surfaces
    ? decodeRleRuns(json.masks.surfaces, maskCells)
    : null;

  const vIdx = (y, z, x) => (y * grid + z) * grid + x;
  const mIdx = (z, x) => z * grid + x;
  const inBounds = (x, z) => x >= 0 && x < grid && z >= 0 && z < grid;
  let revision = 0; // D65: bumped by every runtime voxel edit (live-map version)

  const island = {
    schema: json.schema,
    meta: json.meta,
    grid,
    maxY,
    voxels,
    path: json.path,
    landmarks: json.landmarks,
    propZones: json.propZones,

    /** Material id at voxel (x, y, z); 0 (air) out of bounds. */
    matAt(x, y, z) {
      if (!inBounds(x, z) || y < 0 || y >= maxY) return 0;
      return voxels[vIdx(y, z, x)];
    },
    isSolid(x, y, z) {
      return island.matAt(x, y, z) !== 0;
    },
    /** Column top (raw height field), 0 for sea / pond void. */
    heightAt(x, z) {
      return columnTopCache(x, z);
    },
    /** Walker surface (tunnel floor inside the cave carve, else column top). */
    surfaceY(x, z) {
      if (!inBounds(x, z)) return 0;
      if (surfaceMask) return surfaceMask[mIdx(z, x)];
      return computeSurfaceY(voxels, grid, maxY, x, z);
    },
    /** Independent voxel recompute of the surface (gate cross-check). */
    surfaceYFromVoxels(x, z) {
      return computeSurfaceY(voxels, grid, maxY, x, z);
    },
    isPath(x, z) {
      return inBounds(x, z) && pathMask[mIdx(z, x)] === 1;
    },
    isWater(x, z) {
      return inBounds(x, z) && waterMask[mIdx(z, x)] === 1;
    },
    isBuildable(x, z) {
      return inBounds(x, z) && buildableMask[mIdx(z, x)] === 1;
    },
    /** D45: inside the committed stone-and-lava spawn field (unbuildable). */
    isSpawnZone(x, z) {
      return inBounds(x, z) && spawnMask[mIdx(z, x)] === 1;
    },
    /** Raw mask access for gates (1/0). */
    maskAt(kind, x, z) {
      const m =
        kind === 'path' ? pathMask
        : kind === 'water' ? waterMask
        : kind === 'spawn' ? spawnMask
        : buildableMask;
      return inBounds(x, z) ? m[mIdx(z, x)] : 0;
    },
    /**
     * D65 (V3-D) — runtime ground edit: break ONE 1 m voxel of the decoded
     * island in memory. The committed data/island.json is never rewritten
     * (the file is loaded once at boot; a fresh boot is pristine by
     * construction). The column-top cache and the surfaces mask follow the
     * edit, so every reader (collision, aim, meshing, pathing) sees the same
     * live map. Returns true when a solid voxel was actually removed.
     */
    removeVoxel(x, y, z) {
      if (!inBounds(x, z) || y < 0 || y >= maxY) return false;
      const idx = vIdx(y, z, x);
      if (voxels[idx] === 0) return false;
      voxels[idx] = 0;
      // Column top cache: this column changed.
      topCache.delete(z * grid + x);
      // Walker surface follows the voxels (tunnel floors re-derive correctly:
      // the helper is the same one the decoder uses).
      if (surfaceMask) surfaceMask[mIdx(z, x)] = computeSurfaceY(voxels, grid, maxY, x, z);
      revision++;
      return true;
    },
    /** Live-map revision counter (bumped by every runtime voxel edit). */
    get revision() {
      return revision;
    },
  };

  // heightAt via the surfaces mask would be wrong (mask = walker surface);
  // column tops are derived from voxels, cached per call-site usage.
  const topCache = new Map();
  function columnTopCache(x, z) {
    const key = z * grid + x;
    let v = topCache.get(key);
    if (v === undefined) {
      v = computeColumnTop(voxels, grid, maxY, x, z);
      topCache.set(key, v);
    }
    return v;
  }

  return island;
}

/** Load + decode from a fetched/ read text payload. */
export function loadIslandText(text) {
  return decodeIslandData(JSON.parse(text));
}