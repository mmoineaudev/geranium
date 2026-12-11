// GERANIUM — build ghost + placement legality (SPEC §1.5, §2.3 P4, D8/D13).
//
// Three-free: gate G6 runs this module in plain Node; main.js runs the exact
// same code in the browser. The ghost is the armed-tower preview (§1.5):
// palette slots 1–7 (§1.2 Digit1–7), 1 m grid snap, green/red validity from
// the committed island masks, cost tooltip data.
//
// The legality law (D8, §1.5, §4.3):
//   - path (road) tiles accept EXACTLY two buildables — the Barricade and the
//     Ember Vent (committed meta.roadPlaceable, G3-checked; the catalog's
//     `road` flags must match it exactly — G6 diffs them). The D8 pair is a
//     TYPE exemption from "ground only" — not an exemption from the
//     one-structure-per-tile law below (CR t_bac04472)
//   - ONE structure per tile, everywhere: a tile that already holds a placed
//     structure refuses ANY second placement (reason 'occupied'), road tiles
//     included — classifyTile checks 'overlap' BEFORE 'path' so the road
//     branch can never swallow the occupancy law (it used to: 'path' first
//     meant a second road tower silently overwrote the first in the registry)
//   - ground tiles: the committed buildable mask, and — re-checked here from
//     the height field so the ghost never trusts a single array — not water,
//     no prop instance, slope law maxdh ≤ 1 (the discrete form of §4.8
//     "slope ≤ 30°", island.json meta.slopeLaw), not already occupied
//   - the five ground towers never sit on the road; the D8 pair is the only
//     exception (no mazing, D8)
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
      // D8: the road accepts exactly Barricade + Ember Vent.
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
 * §1.2: keys 1–7 arm a ghost, H toggles hammer, right click cancels ghost /
 * cancels hammer. Pure state — the browser owns rendering, G6 owns the laws.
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
    /** Arm a palette tower (§1.2 Digit1–7). False for an unknown id. */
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