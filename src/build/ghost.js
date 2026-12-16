// GERANIUM — build ghost + placement legality (SPEC §1.5, §2.3 P4, D8/D13).
//
// Three-free: gate G6 runs this module in plain Node; main.js runs the exact
// same code in the browser. The ghost is the armed-tower preview (§1.5):
// palette slots 1–0 (§1.2 Digit1–Digit0), 1 m grid snap, green/red validity
// from the committed island masks, cost tooltip data.
//
// The legality law (D8/D55, §1.5, §4.3):
//   - path (road) tiles accept EXACTLY ONE buildable — the Barricade (D55;
//     committed meta.roadPlaceable, G3-checked; the catalog's `road` flags
//     must match it exactly — G6 diffs them). It is a TYPE exemption from
//     "ground only" — not an exemption from the one-structure-per-tile law
//     below (CR t_bac04472)
//   - ONE structure per tile, everywhere: a tile that already holds a placed
//     structure refuses ANY second placement (reason 'occupied'), road tiles
//     included — classifyTile checks 'overlap' BEFORE 'path' so the road
//     branch can never swallow the occupancy law (it used to: 'path' first
//     meant a second road tower silently overwrote the first in the registry)
//   - ground tiles: the committed buildable mask, and — re-checked here from
//     the height field so the ghost never trusts a single array — not water,
//     no prop instance, slope law maxdh ≤ 1 (the discrete form of §4.8
//     "slope ≤ 30°", island.json meta.slopeLaw), not already occupied
//   - the nine ground towers never sit on the road; the Barricade is the only
//     exception (no mazing, D8/D55)
//
// No tower cap (D13): nothing in this module counts towers against a limit.
// The economy (coins — build/place.js) is the only limit.

import {
  TOWERS,
  TOWER_ORDER,
  BUILD_SNAP_M,
  BUILD_SLOPE_MAX_STEP,
  HAMMER_MAX_LEVEL,
} from '../constants.js';

export { TOWERS, TOWER_ORDER };

/** Tile key for the placed-tower registry (and the overlap check). */
export const tileKey = (x, z) => `${x},${z}`;

/**
 * World point → 1 m tile: floor snap (§1.5 "snapped to the 1 m grid").
 * BUILD_SNAP_M = 1, so the tile is the integer cell the point falls in.
 */
export function snapTile(worldX, worldZ) {
  return {
    x: Math.floor(worldX / BUILD_SNAP_M),
    z: Math.floor(worldZ / BUILD_SNAP_M),
  };
}

/** Tile centre in world coords — the ghost/placement anchor. */
export function tileCenter(x, z) {
  return { x: x + BUILD_SNAP_M / 2, z: z + BUILD_SNAP_M / 2 };
}

// ---------------------------------------------------------------------------
// D31 barricade orientation law (owner ruling: "the barricade is often not
// facing the path : it should always be perpendicular to the path").
//
// On a path tile, placement snaps the Barricade yaw so its blocking axis —
// the model's local X (the 2.6 m wall of the B0 model, assets/tools/
// build_b0.py) — is PERPENDICULAR to the local path tangent: the barricade
// faces along the path and blocks enemies crossing it. The tangent is the
// committed corridor route data (island.path.centerline — the 1 m staircase
// the generator authored). Off-path placement behaviour is unchanged (yaw 0),
// and the Barricade is the only road type (D55).
// ---------------------------------------------------------------------------

const tangentCache = new WeakMap(); // island → Map(tileKey → tangent | null)

/**
 * Unit path tangent at tile (x, z) from the committed centerline: the nearest
 * centreline tile's central difference (clamped at the route ends; the window
 * widens past duplicate points). Memoized per island — the ghost aims every
 * frame, and the nearest-point scan is O(centreline) once per tile.
 * Null when the island carries no usable route data.
 */
export function pathTangentAt(island, x, z) {
  const cl = island && island.path && island.path.centerline;
  if (!Array.isArray(cl) || cl.length < 2) return null;
  let cache = tangentCache.get(island);
  if (!cache) {
    cache = new Map();
    tangentCache.set(island, cache);
  }
  const key = tileKey(x, z);
  if (cache.has(key)) return cache.get(key);
  // Nearest centreline tile (ties → first, deterministic).
  let best = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < cl.length; i++) {
    const dx = cl[i][0] - x;
    const dz = cl[i][1] - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  // Central difference, clamped at the ends; widen past duplicate points.
  let tangent = null;
  for (let w = 1; w <= 4 && !tangent; w++) {
    const i0 = Math.max(0, best - w);
    const i1 = Math.min(cl.length - 1, best + w);
    const vx = cl[i1][0] - cl[i0][0];
    const vz = cl[i1][1] - cl[i0][1];
    const len = Math.hypot(vx, vz);
    if (len > 1e-9) tangent = { x: vx / len, z: vz / len };
  }
  cache.set(key, tangent);
  return tangent;
}

/**
 * D31 snapped yaw (radians) for a Barricade at tile (x, z): the blocking axis
 * (model local +X) perpendicular to the local path tangent, so the barricade
 * faces along the path. Under the renderer's Y-up rotation convention,
 * rotation.y = θ maps local +X to (cos θ, 0, −sin θ); the perpendicular law
 * cos θ·tx − sin θ·tz = 0 gives θ = atan2(tx, tz). Off-path tiles (and
 * islands without route data) return 0 — placement behaviour unchanged.
 */
export function barricadeYawAt(island, x, z) {
  if (!island || !island.isPath(x, z)) return 0;
  const t = pathTangentAt(island, x, z);
  if (!t) return 0;
  return Math.atan2(t.x, t.z);
}

/**
 * Discrete slope law — the committed slopeLaw "maxdh<=1" (island.json meta):
 * the integer-column discretization of §4.8 "slope ≤ 30°". A 1 m step is the
 * maximum climb; a 2 m+ face between adjacent columns is a cliff and no
 * tower stands there. Same law tools/gen-island.mjs baked into the buildable
 * mask; re-checked from the height field at build time.
 */
export function tileSlopeOk(island, x, z) {
  if (x < 0 || z < 0 || x >= island.grid || z >= island.grid) return false;
  const h = island.heightAt(x, z);
  if (h < 1) return false; // sea / pond bowl: no ground to stand on
  const neigh = [
    [x + 1, z],
    [x - 1, z],
    [x, z + 1],
    [x, z - 1],
  ];
  for (const [nx, nz] of neigh) {
    if (nx < 0 || nz < 0 || nx >= island.grid || nz >= island.grid) return false;
    if (Math.abs(island.heightAt(nx, nz) - h) > BUILD_SLOPE_MAX_STEP) return false;
  }
  return true;
}

/**
 * Tile class for the G6 legality matrix (§2.3 P4: path / buildable / water /
 * prop / slope / overlap). Priority order matters: a tile is classified by
 * the first law it hits, so every matrix cell is unambiguous.
 *
 * 'overlap' is checked right after 'oob' and BEFORE 'path' (CR t_bac04472):
 * the one-structure-per-tile law is universal, so an occupied road tile is
 * an overlap tile like any other — the road branch must never swallow the
 * occupancy law and let a second structure overwrite the first. Terrain
 * classes (path/water/prop/slope) only classify tiles that are NOT already
 * occupied.
 *
 * ctx = { occupied?: Map|Set with .has(tileKey), propAt?: (x, z) => boolean }
 * — `occupied` is the builder's placed-tower registry; `propAt` is the prop
 * instance query (props scatter at runtime from the committed propZones; P4
 * passes null until the prop system lands, G6 drives it with a stub).
 */
export function classifyTile(island, x, z, ctx = {}) {
  if (x < 0 || z < 0 || x >= island.grid || z >= island.grid) return 'oob';
  if (ctx.occupied && ctx.occupied.has(tileKey(x, z))) return 'overlap';
  if (island.isPath(x, z)) return 'path';
  if (island.isWater(x, z)) return 'water';
  if (ctx.propAt && ctx.propAt(x, z)) return 'prop';
  if (!tileSlopeOk(island, x, z)) return 'slope';
  if (!island.isBuildable(x, z)) return 'blocked'; // landmark footprint etc.
  return 'buildable';
}

/**
 * The D8 legality check: may `towerId` stand on tile (x, z)?
 * Returns { valid, reason, tileClass } — reason is null when valid.
 * Reasons: 'road_restricted' (ground tower on the road), 'water', 'prop',
 * 'slope', 'occupied', 'not_buildable' (mask says no), 'oob', 'unknown_tower'.
 */
export function checkPlacement(island, towerId, x, z, ctx = {}) {
  const tower = TOWERS[towerId];
  if (!tower) {
    return { valid: false, reason: 'unknown_tower', tileClass: 'oob' };
  }
  const tileClass = classifyTile(island, x, z, ctx);
  switch (tileClass) {
    case 'buildable':
      return { valid: true, reason: null, tileClass };
    case 'path':
      // D55: the road accepts exactly ONE type — the Barricade.
      return tower.road
        ? { valid: true, reason: null, tileClass }
        : { valid: false, reason: 'road_restricted', tileClass };
    case 'water':
      return { valid: false, reason: 'water', tileClass };
    case 'prop':
      return { valid: false, reason: 'prop', tileClass };
    case 'slope':
      return { valid: false, reason: 'slope', tileClass };
    case 'overlap':
      return { valid: false, reason: 'occupied', tileClass };
    default: // 'oob' | 'blocked'
      return {
        valid: false,
        reason: tileClass === 'oob' ? 'oob' : 'not_buildable',
        tileClass,
      };
  }
}

/**
 * Ghost state machine: which palette slot is armed, or hammer mode.
 * §1.2: keys 1–0 arm a ghost (ten slots, D54/D55), H toggles hammer, right
 * click cancels ghost / cancels hammer. Pure state — the browser owns rendering, G6 owns the laws.
 */
export function createGhostState() {
  let armed = null; // towerId | null
  let hammer = false;
  return {
    get armed() {
      return armed;
    },
    get hammer() {
      return hammer;
    },
    /** true while anything is armed (ghost or hammer) — build mode is on. */
    get engaged() {
      return armed !== null || hammer;
    },
    /** Arm a palette tower (§1.2 Digit1–0). False for an unknown id. */
    arm(towerId) {
      if (!TOWERS[towerId]) return false;
      armed = towerId;
      hammer = false; // arming a ghost cancels hammer mode
      return true;
    },
    /** H (§1.2): toggle hammer mode; disarms any ghost. */
    toggleHammer() {
      hammer = !hammer;
      if (hammer) armed = null;
      return hammer;
    },
    /** Right click (§1.2): cancel ghost / cancel hammer. Coin-neutral. */
    cancel() {
      const wasEngaged = armed !== null || hammer;
      armed = null;
      hammer = false;
      return wasEngaged;
    },
  };
}

// ---------------------------------------------------------------------------
// Cost tooltip data (§1.5: "cost shown on the ghost tooltip"; §1.2: the
// hammer shows the upgrade cost). Plain strings — the browser renders them.
// ---------------------------------------------------------------------------

/** Tooltip for an armed ghost: name + placement cost. */
export function armTooltip(towerId) {
  const t = TOWERS[towerId];
  if (!t) return '';
  return `${t.name} — ${t.costs[0]} coins · LMB place · RMB cancel`;
}

/**
 * Tooltip for hammer mode. `tower` is the aimed placed-tower record
 * ({ towerId, level }) or null when nothing is aimed.
 */
export function hammerTooltip(tower) {
  if (!tower) return 'Hammer — aim at a tower · LMB upgrade · RMB cancel';
  const t = TOWERS[tower.towerId];
  if (!t) return '';
  if (tower.level >= HAMMER_MAX_LEVEL) {
    return `${t.name} L${tower.level} — max level`;
  }
  return `${t.name} L${tower.level} → L${tower.level + 1} — ${t.costs[tower.level]} coins`;
}