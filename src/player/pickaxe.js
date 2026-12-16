// GERANIUM — the pickaxe cluster core (SPEC D64/D65/D66, cards V3-D).
//
// Three-free plain module, Node-importable like world/island.js and
// world/collision.js: the browser path (main.js) and the gates/probes drive
// the EXACT same code. It owns the three D64–D66 mechanics:
//
//   D64 TREE FELLING — five pickaxe hits fell a tree: the tree leaves its
//       tile (freeing the D8 build-block through props.propAt) and the
//       player is credited TREE_FELL_COINS (50) EXACTLY ONCE per tree,
//       session-scoped (the felled set lives with the island-level prop kit,
//       so a run restart mid-session keeps the tree gone and cannot pay
//       twice). The surviving trees are solid ground obstacles: the tree
//       occupancy this module exposes is what the D68 reroute (V3-E) reads.
//
//   D65 VOXEL MINING — three hits break one 1 m ground cube on the live voxel
//       map, and the broken cube becomes ONE building cube in the inventory.
//       S2 (flagged default, in force): every land voxel above the water line
//       is mineable, PATH TILES INCLUDED — the owner OOB ruling bars BUILDING
//       on the path, mining is a distinct act. S3: water / riverbed voxels
//       (a water-mask column, or y < VOXEL_MIN_MINEABLE_Y) are unmineable.
//       RUNTIME ONLY: the edits mutate the DECODED island in memory; the
//       committed data/island.json is never rewritten (a probe hashes it).
//
//   D66 BUILDING CUBES — RMB with the pickaxe in FPS view places one aimed
//       cube from the inventory: 1 m grid snap, legal only off the path, out
//       of the water and the D45 spawn zone, off prop/tower tiles, ALWAYS
//       supported (stacking allowed — stairs and shortcuts are the point);
//       mining a placed cube returns it to the inventory.
//
// The aim is a deterministic voxel DDA (Amanatides–Woo) over the live map, so
// the target law is identical in Node and in the browser — no three.js
// raycast, no RNG, no frame-rate dependence.

import {
  TREE_FELL_HITS,
  TREE_FELL_COINS,
  VOXEL_BREAK_HITS,
  CUBE_MINE_HITS,
  CUBE_SIZE_M,
  CUBE_MAX_PLACED,
  CUBE_MAT_ID,
  PICKAXE_REACH_M,
  VOXEL_MIN_MINEABLE_Y,
} from '../constants.js';

export { CUBE_SIZE_M, CUBE_MAX_PLACED, CUBE_MAT_ID };

/** Tile key shared with build/ghost.js (one registry-key law). */
const tileKey = (x, z) => `${x},${z}`;
/** Cell key for the cube registry (3D — stacking needs the y). */
const cellKey = (x, y, z) => `${x},${y},${z}`;

// ---------------------------------------------------------------------------
// D66 — the building-cube registry. One instance per run SESSION (main.js
// creates it at boot and the run restarts reuse it: "changes in the map are
// persisting for the game session"), three-free so the collision wrapper, the
// renderer, the gates and the probes all read one store.
// ---------------------------------------------------------------------------
export function createCubeStore({ capacity = CUBE_MAX_PLACED } = {}) {
  const cells = new Map(); // cellKey → { x, y, z }
  let version = 0; // bump on any change — the D68 flow field invalidates on it
  return {
    get size() {
      return cells.size;
    },
    get capacity() {
      return capacity;
    },
    /** Live-map version counter (D68 hook: cached routes invalidate here). */
    get version() {
      return version;
    },
    has(x, y, z) {
      return cells.has(cellKey(x, y, z));
    },
    at(x, y, z) {
      return cells.get(cellKey(x, y, z)) ?? null;
    },
    /** Topmost cube in a column, or null (stacking reads down). */
    topAt(x, z) {
      let top = null;
      for (const c of cells.values()) {
        if (c.x === x && c.z === z && (top === null || c.y > top.y)) top = c;
      }
      return top;
    },
    /** Is this column blocked by a cube at all? (D68 ground obstacle read.) */
    blocks(x, z) {
      for (const c of cells.values()) if (c.x === x && c.z === z) return true;
      return false;
    },
    add(x, y, z) {
      if (cells.size >= capacity) return { ok: false, reason: 'full' };
      if (cells.has(cellKey(x, y, z))) return { ok: false, reason: 'occupied' };
      const rec = { x, y, z };
      cells.set(cellKey(x, y, z), rec);
      version++;
      return { ok: true, cube: rec };
    },
    remove(x, y, z) {
      const k = cellKey(x, y, z);
      const rec = cells.get(k);
      if (!rec) return { ok: false, reason: 'no_cube' };
      cells.delete(k);
      version++;
      return { ok: true, cube: rec };
    },
    /** Deterministic snapshot (renderer instance sync + probes). */
    list() {
      return [...cells.values()].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
    },
    clear() {
      cells.clear();
      version++;
    },
  };
}

/**
 * D66 + D8: the island world PLUS the placed cubes as solid cells, for the
 * gameplay collision/aim path. Same wrapper law as world/cottage-walls.js
 * (Object.create proxy, matAt adds the extra volume, the chunk mesher still
 * reads the RAW island so cubes are never terrain geometry). Material
 * CUBE_MAT_ID is a runtime-only id — no committed material carries it.
 */
export function withBuildingCubes(world, cubes) {
  if (!cubes) return world;
  const out = Object.create(world);
  out.matAt = (x, y, z) => {
    const m = world.matAt(x, y, z);
    if (m !== 0) return m;
    return cubes.has(x, y, z) ? CUBE_MAT_ID : 0;
  };
  out.isSolid = (x, y, z) => out.matAt(x, y, z) !== 0;
  return out;
}

// ---------------------------------------------------------------------------
// D66 — cube placement legality (extends the G6 matrix). Priority order is
// fixed so every matrix cell is unambiguous, and the owner's OOB ruling is
// the first terrain law: the PATH IS NOT BUILDABLE.
//
// ctx = {
//   propAt?: (x, z) => boolean,     — tree/prop occupancy (props.js)
//   towerAt?: (x, z) => record|null — placed-tower registry (build/place.js)
//   cubes?: cubeStore               — the placed-cube store (stacking)
// }
// ---------------------------------------------------------------------------
export function classifyCubeCell(island, x, y, z, ctx = {}) {
  if (x < 0 || z < 0 || x >= island.grid || z >= island.grid) return 'oob';
  if (y < 0 || y >= island.maxY) return 'oob';
  if (ctx.cubes && ctx.cubes.has(x, y, z)) return 'overlap';
  if (island.isPath(x, z)) return 'path'; // owner OOB: the path is not buildable
  if (island.isWater(x, z)) return 'water';
  if (island.isSpawnZone && island.isSpawnZone(x, z)) return 'spawn'; // D45
  if (ctx.propAt && ctx.propAt(x, z)) return 'prop';
  if (ctx.towerAt && ctx.towerAt(x, z)) return 'tower';
  // Support law: a cube floats nowhere — it rests on terrain or on another
  // cube (stacking is the point: stairs and shortcuts).
  const supported = (ctx.cubes && ctx.cubes.has(x, y - 1, z)) || island.matAt(x, y - 1, z) !== 0;
  if (!supported) return 'floating';
  return 'placeable';
}

/**
 * May a building cube occupy cell (x, y, z)? Returns
 * { valid, reason, cellClass } — reason is null when valid.
 */
export function checkCubePlacement(island, x, y, z, ctx = {}) {
  const cellClass = classifyCubeCell(island, x, y, z, ctx);
  switch (cellClass) {
    case 'placeable':
      return { valid: true, reason: null, cellClass };
    case 'overlap':
      return { valid: false, reason: 'occupied', cellClass };
    case 'path':
      return { valid: false, reason: 'path_not_buildable', cellClass };
    case 'water':
      return { valid: false, reason: 'water', cellClass };
    case 'spawn':
      return { valid: false, reason: 'spawn_zone', cellClass };
    case 'prop':
      return { valid: false, reason: 'prop', cellClass };
    case 'tower':
      return { valid: false, reason: 'tower', cellClass };
    case 'floating':
      return { valid: false, reason: 'floating', cellClass };
    default:
      return { valid: false, reason: 'oob', cellClass };
  }
}

// ---------------------------------------------------------------------------
// The voxel DDA (Amanatides–Woo). Walks the grid from `origin` along `dir`
// up to `reach` metres and returns the FIRST occupied cell plus the empty cell
// the ray came from (the cube placement anchor — the ghost's cell).
// ---------------------------------------------------------------------------
function ddaWalk(island, cubes, origin, dir, reach, opts) {
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const dx = dir.x / len;
  const dy = dir.y / len;
  const dz = dir.z / len;
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);
  // Distance to the first boundary on each axis.
  const bx = stepX > 0 ? x + 1 - origin.x : origin.x - x;
  const by = stepY > 0 ? y + 1 - origin.y : origin.y - y;
  const bz = stepZ > 0 ? z + 1 - origin.z : origin.z - z;
  let tMaxX = stepX === 0 ? Infinity : bx * tDeltaX;
  let tMaxY = stepY === 0 ? Infinity : by * tDeltaY;
  let tMaxZ = stepZ === 0 ? Infinity : bz * tDeltaZ;

  const firstCell = { x, y, z };
  let prev = null; // the last empty cell the ray passed through
  let t = 0;
  const faceNormals = {
    axis: null,
    sign: 0,
  };
  // Bound the walk: reach metres + a couple of cells of slack.
  const maxSteps = Math.ceil(reach * 3) + 4;
  for (let i = 0; i < maxSteps; i++) {
    // Occupancy of the current cell — the deterministic target law.
    const hit = probeCell(island, cubes, x, y, z, opts);
    if (hit) {
      return {
        hit: { ...hit, cell: { x, y, z } },
        place: prev, // the empty cell the ray entered from (ghost anchor)
        t,
        axis: faceNormals.axis,
        sign: faceNormals.sign,
      };
    }
    prev = { x, y, z };
    // Advance.
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      faceNormals.axis = 'x';
      faceNormals.sign = -stepX;
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      faceNormals.axis = 'y';
      faceNormals.sign = -stepY;
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      faceNormals.axis = 'z';
      faceNormals.sign = -stepZ;
    }
    if (t > reach) break;
  }
  return { hit: null, place: prev, t: reach, axis: null, sign: 0 };
}

/**
 * One cell's target class, in the law's fixed priority:
 *   cube (placed) → tree (D64: the prop occupies its column from the ground
 *   up) → terrain voxel.
 */
function probeCell(island, cubes, x, y, z, opts) {
  if (cubes && cubes.has(x, y, z)) return { kind: 'cube' };
  const propAt = opts && opts.propAt;
  if (propAt && propAt(x, z)) {
    // A tree stands ON its tile: its trunk/canopy occupies the cells from the
    // walker surface up. Below the surface it is the ground, not the tree.
    const surf = island.surfaceY(x, z);
    if (y >= surf - 1) return { kind: 'tree' };
  }
  if (island.matAt(x, y, z) !== 0) return { kind: 'voxel' };
  return null;
}

/**
 * Create the pickaxe core.
 *
 * opts = {
 *   island,       — decoded island (world/island.js) — REQUIRED
 *   cubes,        — cube store (createCubeStore) — REQUIRED for D66
 *   propAt,       — (x, z) => boolean tree occupancy (props.js) — optional
 *   towerAt,      — (x, z) => record|null placed towers — optional
 *   fellTree,     — (x, z) => {ok, kind} — props.js instance removal — optional
 *   removeVoxel,  — (x, y, z) => boolean — island.js runtime edit — optional
 *   credit,       — (n, kind) => void — the coin ledger (build/place.js) — optional
 *   onTerrainChange, — (tileX, tileZ) => void — remesh/rebuild hook — optional
 *   reachM,       — swing reach (default PICKAXE_REACH_M)
 * }
 */
export function createPickaxe(opts = {}) {
  const {
    island,
    cubes,
    propAt = null,
    towerAt = null,
    fellTree = null,
    removeVoxel = null,
    credit = null,
    onTerrainChange = null,
    reachM = PICKAXE_REACH_M,
  } = opts;
  if (!island) throw new Error('createPickaxe: island required');

  const treeHits = new Map(); // tileKey → hits landed on that tree
  const voxelHits = new Map(); // cellKey → hits landed on that ground voxel
  const cubeHits = new Map(); // cellKey → hits landed on that placed cube
  let inventory = 0; // D65/D66: building cubes in the player's pocket
  let clock = 0;
  const events = []; // { kind, ... } — the FX/HUD log (probes read it)

  function emit(ev) {
    events.push({ t: clock, ...ev });
    if (events.length > 256) events.shift();
    return ev;
  }

  /** Resolve what the swing would hit RIGHT NOW (ghost/tip/probe read). */
  function aim({ origin, dir, reach = reachM }) {
    const res = ddaWalk(island, cubes, origin, dir, reach, { propAt });
    if (!res.hit) return { target: null, place: res.place, reach };
    const c = res.hit.cell;
    return {
      target: {
        kind: res.hit.kind,
        x: c.x,
        y: c.y,
        z: c.z,
        point: {
          x: origin.x + (dir.x / (Math.hypot(dir.x, dir.y, dir.z) || 1)) * res.t,
          y: origin.y + (dir.y / (Math.hypot(dir.x, dir.y, dir.z) || 1)) * res.t,
          z: origin.z + (dir.z / (Math.hypot(dir.x, dir.y, dir.z) || 1)) * res.t,
        },
      },
      // D66: the cube anchor is the empty cell the ray entered from.
      place: res.place,
      reach,
    };
  }

  /** S2/S3: is this ground voxel mineable? */
  function mineable(x, y, z) {
    if (y < VOXEL_MIN_MINEABLE_Y) return { ok: false, reason: 'water' }; // S3 riverbed/sea
    if (island.isWater(x, z)) return { ok: false, reason: 'water' }; // S3 river/pond column
    if (island.matAt(x, y, z) === 0) return { ok: false, reason: 'air' };
    return { ok: true, reason: null };
  }

  /**
   * One pickaxe swing at the live aim. Applies exactly ONE hit to the first
   * target on the ray. Returns a descriptor the HUD/FX/probes read:
   * { ok, kind, hits, need, broke, fell, credit, tile, point }.
   */
  function swing({ origin, dir, reach = reachM }) {
    clock += 1; // swing counter — the FX log's time base (no sim clock)
    const a = aim({ origin, dir, reach });
    if (!a.target) {
      emit({ kind: 'swing', target: 'air' });
      return { ok: true, kind: 'air', hits: 0, need: 0 };
    }
    const t = a.target;
    if (t.kind === 'tree') {
      const key = tileKey(t.x, t.z);
      const hits = (treeHits.get(key) ?? 0) + 1;
      treeHits.set(key, hits);
      if (hits < TREE_FELL_HITS) {
        emit({ kind: 'swing', target: 'tree', hits, need: TREE_FELL_HITS, tile: [t.x, t.z] });
        return { ok: true, kind: 'tree', hits, need: TREE_FELL_HITS, tile: [t.x, t.z], point: t.point };
      }
      treeHits.delete(key);
      // D64: the tree leaves its tile (frees the D8 build-block) and pays
      // TREE_FELL_HITS — exactly once per tree, session-scoped: felling is
      // the prop kit's authoritative removal, so a repeat swing on the same
      // tile finds no tree and can never pay twice.
      const fell = fellTree ? fellTree(t.x, t.z) : { ok: false, reason: 'no_sink' };
      if (!fell.ok) {
        emit({ kind: 'swing', target: 'tree', hits, need: TREE_FELL_HITS, fell: false, tile: [t.x, t.z] });
        return { ok: false, kind: 'tree', reason: fell.reason ?? 'not_felled', hits, need: TREE_FELL_HITS };
      }
      if (credit) credit(TREE_FELL_COINS, 'credit:tree');
      emit({ kind: 'fell', tile: [t.x, t.z], credit: TREE_FELL_COINS });
      return {
        ok: true,
        kind: 'tree',
        hits,
        need: TREE_FELL_HITS,
        fell: true,
        credit: TREE_FELL_COINS,
        tile: [t.x, t.z],
        point: t.point,
      };
    }
    if (t.kind === 'voxel') {
      const mine = mineable(t.x, t.y, t.z);
      if (!mine.ok) {
        emit({ kind: 'swing', target: 'voxel', refused: mine.reason });
        return { ok: false, kind: 'voxel', reason: mine.reason, hits: 0, need: VOXEL_BREAK_HITS };
      }
      const key = cellKey(t.x, t.y, t.z);
      const hits = (voxelHits.get(key) ?? 0) + 1;
      voxelHits.set(key, hits);
      if (hits < VOXEL_BREAK_HITS) {
        emit({ kind: 'swing', target: 'voxel', hits, need: VOXEL_BREAK_HITS, cell: [t.x, t.y, t.z] });
        return { ok: true, kind: 'voxel', hits, need: VOXEL_BREAK_HITS, cell: [t.x, t.y, t.z], point: t.point };
      }
      voxelHits.delete(key);
      const removed = removeVoxel ? removeVoxel(t.x, t.y, t.z) : false;
      if (!removed) {
        emit({ kind: 'swing', target: 'voxel', refused: 'no_sink' });
        return { ok: false, kind: 'voxel', reason: 'no_sink', hits, need: VOXEL_BREAK_HITS };
      }
      inventory += 1; // D65: the broken cube IS the building cube
      if (onTerrainChange) onTerrainChange(t.x, t.z);
      emit({ kind: 'voxel_broken', cell: [t.x, t.y, t.z], inventory });
      return {
        ok: true,
        kind: 'voxel',
        broke: true,
        hits,
        need: VOXEL_BREAK_HITS,
        cell: [t.x, t.y, t.z],
        inventory,
        point: t.point,
      };
    }
    // Placed cube (D66): mining it returns it to the inventory.
    const key = cellKey(t.x, t.y, t.z);
    const hits = (cubeHits.get(key) ?? 0) + 1;
    cubeHits.set(key, hits);
    if (hits < CUBE_MINE_HITS) {
      emit({ kind: 'swing', target: 'cube', hits, need: CUBE_MINE_HITS, cell: [t.x, t.y, t.z] });
      return { ok: true, kind: 'cube', hits, need: CUBE_MINE_HITS, cell: [t.x, t.y, t.z], point: t.point };
    }
    cubeHits.delete(key);
    const gone = cubes ? cubes.remove(t.x, t.y, t.z) : { ok: false };
    if (!gone.ok) {
      emit({ kind: 'swing', target: 'cube', refused: 'no_cube' });
      return { ok: false, kind: 'cube', reason: 'no_cube', hits, need: CUBE_MINE_HITS };
    }
    inventory += 1;
    if (onTerrainChange) onTerrainChange(t.x, t.z);
    emit({ kind: 'cube_mined', cell: [t.x, t.y, t.z], inventory });
    return {
      ok: true,
      kind: 'cube',
      broke: true,
      hits,
      need: CUBE_MINE_HITS,
      cell: [t.x, t.y, t.z],
      inventory,
      point: t.point,
    };
  }

  /** Legality of a cube at a cell (G6 matrix + the ghost's red/green). */
  function validityAt(x, y, z) {
    return checkCubePlacement(island, x, y, z, { propAt, towerAt, cubes });
  }

  /**
   * D66 RMB placement: one aimed cube from the inventory, 1 m grid snap.
   * Atomic — a refusal consumes nothing.
   */
  function placeCube(x, y, z) {
    if (inventory <= 0) return { ok: false, reason: 'empty_inventory' };
    const chk = validityAt(x, y, z);
    if (!chk.valid) return { ok: false, reason: chk.reason, cellClass: chk.cellClass };
    const res = cubes ? cubes.add(x, y, z) : { ok: false, reason: 'no_store' };
    if (!res.ok) return { ok: false, reason: res.reason };
    inventory -= 1;
    if (onTerrainChange) onTerrainChange(x, z);
    emit({ kind: 'cube_placed', cell: [x, y, z], inventory });
    return { ok: true, x, y, z, inventory, placed: cubes.size };
  }

  return {
    aim,
    swing,
    validityAt,
    placeCube,
    classify: (x, y, z) => classifyCubeCell(island, x, y, z, { propAt, towerAt, cubes }),
    mineable,
    get inventory() {
      return inventory;
    },
    /** Probe/harness hook: grant cubes (the D65 mining path credits normally). */
    addInventory(n) {
      inventory = Math.max(0, inventory + n);
      return inventory;
    },
    get treesHit() {
      return new Map(treeHits);
    },
    get voxelsHit() {
      return new Map(voxelHits);
    },
    get cubesHit() {
      return new Map(cubeHits);
    },
    events: () => events,
    reset() {
      treeHits.clear();
      voxelHits.clear();
      cubeHits.clear();
      inventory = 0;
      events.length = 0;
    },
  };
}
