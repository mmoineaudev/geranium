// GERANIUM — the legendary collectibles core (SPEC §1.16, §4.12, D45/D58–D60).
//
// Three-free: G13 gates this exact code headless against the committed
// island.json. One module owns every collectible law:
//
//   PLACEMENT (D58): FIVE legendaries exist per run, at seeded-random spots
//     on dry non-path land OUTSIDE the spawn zone, no duplicates — the run
//     seed is the authority. The roll is pure: same runSeed → byte-identical
//     spots (the D7 determinism culture — mulberry32 rejection sampling, the
//     scatter.js family). Refinements ride the scatter law: landmark yards
//     clear, no tree/lantern tiles when the caller supplies propAt.
//
//   SCOPING (D58, owner ruling): effects are RUN-SCOPED — a fresh run
//     re-rolls the five spots (a new runSeed derived from the banked run
//     counter, runSeedFor) and clears every effect. The run state below is
//     created per run and thrown away with it; nothing here persists.
//
//   DISCOVERY (§1.2 "pickup collect is automatic on touch", D58): the run
//     state finds a spot within LEGENDARY_DISCOVER_R of the player; finding
//     one PAUSES the sim (the skin opens the popup through the menu-freeze
//     path) and shows name + effect + confirm. The HUD chip reads n/5.
//
//   EFFECTS (D58–D60, names + texts adopted verbatim from §1.16):
//     Twin Moon       — waves come by 2: every call rings 2 waves (composes
//                       with the D32 stacking law; pays twice naturally, no
//                       extra modifier — D59). The ring law lives in the
//                       skin (main.js ringWaveOrStack + the dusk_ended
//                       auto-ring); this module owns the flag.
//     Midas Stash     — all money gains ×1.2 on every credit (bounties,
//                       stashes, rocks, Beacon dawn). The multiplier lands
//                       on builder.credit() — the one chokepoint every credit
//                       passes — integer-rounded at source (D30 precedent);
//                       the G9 ledger conservation holds (the log records the
//                       ACTUAL credited amount).
//     Golden Geranium — golden weapons: ×2 damage (multiplicative with the
//                       D57 upgrade law) + gold emissive and a real gold
//                       light on the viewmodel (§4.12 "light source"; the
//                       D47 owner law "real light over ambient-only"). The
//                       multiplier lands on weaponCore.setDamageMul().
//     Red Sky         — mob HP ×2, BOUNTIES UNCHANGED (D59: "pure
//                       difficulty, a self-imposed challenge relic"); the
//                       wave table is untouched. The multiplier lands on
//                       types.setEnemyHpMul() — the one chokepoint at every
//                       enemy creation (director spawns, Blob splits, boss
//                       summons), so the whole field doubles from one law.
//     Flower Power    — F-interact on a glow flower converts it into ONE
//                       RANDOM off-road tower type at HALF the money needed
//                       (D60 owner ruling verbatim). Pool = the non-road
//                       tower types, uniform (DATA-DRIVEN from TOWERS — the
//                       roster completes to the published nine when the
//                       D54/D55 tower card lands); cost = 50 % of the drawn
//                       tower's L1 cost; the flower tile is consumed (run-
//                       scoped — a fresh run regrows it); the converted tower
//                       levels/repairs normally (it IS a normal tower).
//
//   SPAWN-ZONE FX (D45): lightning flash + smoke column each time the zone
//     produces a mob — VISUAL ONLY, ZERO audio nodes (owner: "visual only:
//     lightning flash + smoke, no sound"). The FX law constants below mirror
//     island.json meta.spawnZone.fx (G13 diffs them); the render module is
//     world/spawnfx.js and the trigger law is a zone check in the skin.

import { TOWERS } from '../constants.js';
import { tileCenter } from '../build/ghost.js';

// ---------------------------------------------------------------------------
// The five legendaries — names + effect texts VERBATIM from §1.16 (D58–D60).
// ---------------------------------------------------------------------------

export const LEGENDARY_COUNT = 5; // D58: five per run, no more, no fewer

export const LEGENDARIES = Object.freeze({
  twin_moon: Object.freeze({
    name: 'Twin Moon',
    effect: 'Waves come by 2 — every wave call rings 2 waves instead of 1.',
  }),
  midas_stash: Object.freeze({
    name: 'Midas Stash',
    effect: 'All money gains +20 %.',
  }),
  golden_geranium: Object.freeze({
    name: 'Golden Geranium',
    effect: 'Golden weapons — they emit gold light — and double the damage output.',
  }),
  red_sky: Object.freeze({
    name: 'Red Sky',
    effect: "Doubles the mobs’ HP (bounties unchanged — a self-imposed challenge, D59).",
  }),
  flower_power: Object.freeze({
    name: 'Flower Power',
    effect:
      'Ability to change flowers into turrets: F-interact on a glow flower converts it into one random off-road tower at half the money needed (D60).',
  }),
});

/** The five ids in the catalog order (the shuffle stream assigns them to spots). */
export const LEGENDARY_ORDER = Object.freeze(Object.keys(LEGENDARIES));

/** §1.2 "pickup collect is automatic on touch" — the discovery radius (PICKUP_COLLECT_R law). */
export const LEGENDARY_DISCOVER_R = 1.5;

// --- placement stream + refinements -----------------------------------------

const LEGENDARY_SEED_XOR = 0x51ed270b; // the dedicated collectible stream (D58)
const SPOT_ATTEMPTS_PER = 400; // rejection budget per legendary (≈110 k dry tiles — ample)
const COTTAGE_CLEAR_R = 6; // the scatter.js yard law (§4.1 yard)
const GATE_CLEAR_R = 4;

/** mulberry32 — the same tiny deterministic PRNG family as scatter.js/props.js. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The run seed (D58: "the seed is the run's seed"). Derived from the island's
 * own seed + the BANKED run counter (§1.12 meta runs) — deterministic per run
 * index (same seed → same five spots, the G13 law) and DIFFERENT per run
 * (a fresh run re-rolls the five spots, owner ruling). No wall-clock input:
 * the D7 determinism culture stays intact.
 */
export function runSeedFor(islandSeed, runs) {
  return ((islandSeed >>> 0) ^ Math.imul((runs | 0) + 1, 0x9e3779b1)) >>> 0;
}

/**
 * rollLegendarySpots — the D58 placement law, pure.
 *
 * Five spots on dry non-path land OUTSIDE the spawn zone, no duplicate tiles,
 * seeded by runSeed (mulberry32 rejection sampling — same seed → identical
 * spots). Refinements (the scatter.js law): landmark yards clear; when the
 * caller supplies propAt, tree/lantern tiles are rejected too (a legendary
 * never hides under a canopy). The five ids are Fisher–Yates shuffled on the
 * same stream and assigned in draw order — each legendary exactly once.
 *
 * @param {object} island the decoded island (world/island.js)
 * @param {number} runSeed the run's seed (runSeedFor)
 * @param {(x:number,z:number)=>boolean} [propAt] optional occupancy refinement
 * @returns {Array<{id:string, tileX:number, tileZ:number, x:number, z:number, y:number}>}
 */
export function rollLegendarySpots(island, runSeed, propAt = null) {
  const rnd = mulberry32((runSeed >>> 0) ^ LEGENDARY_SEED_XOR);
  const cot = island.meta.cottage;
  const gate = island.meta.gate;
  const nearLandmark = (x, z) =>
    Math.max(Math.abs(x - cot.x), Math.abs(z - cot.z)) <= COTTAGE_CLEAR_R ||
    Math.max(Math.abs(x - gate.x), Math.abs(z - gate.z)) <= GATE_CLEAR_R;

  // The id assignment: Fisher–Yates over the catalog order, same stream.
  const ids = [...LEGENDARY_ORDER];
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }

  const spots = [];
  const takenTiles = new Set();
  for (const id of ids) {
    let placedSpot = null;
    for (let a = 0; a < SPOT_ATTEMPTS_PER && !placedSpot; a++) {
      const tx = Math.floor(rnd() * island.grid);
      const tz = Math.floor(rnd() * island.grid);
      // §4.12: dry non-path land, outside the spawn zone (D45).
      if (island.isPath(tx, tz) || island.isWater(tx, tz) || island.heightAt(tx, tz) <= 0) continue;
      if (island.isSpawnZone && island.isSpawnZone(tx, tz)) continue;
      if (nearLandmark(tx, tz)) continue;
      if (propAt && propAt(tx, tz)) continue; // refinement: no canopy/lantern tiles
      const key = `${tx},${tz}`;
      if (takenTiles.has(key)) continue; // no duplicates (D58)
      takenTiles.add(key);
      const c = tileCenter(tx, tz);
      placedSpot = {
        id,
        tileX: tx,
        tileZ: tz,
        x: c.x,
        z: c.z,
        y: island.surfaceY(tx, tz),
      };
    }
    if (!placedSpot) {
      // Loud, never silent (§4.10 law): the island cannot host five legal
      // spots — a data regression, not a silent skip.
      throw new Error(`rollLegendarySpots: no legal spot for ${id} within the attempt budget`);
    }
    spots.push(placedSpot);
  }
  return spots;
}

// ---------------------------------------------------------------------------
// Effect constants (D58–D60 published laws) + conversion helpers (D60).
// ---------------------------------------------------------------------------

/** Midas Stash: ×1.2 on every credit, integer-rounded at source (D30 precedent). */
export const MIDAS_CREDIT_MUL = 1.2;

/** Red Sky: mob HP ×2 (D59 — bounties UNCHANGED, wave table untouched). */
export const RED_SKY_HP_MUL = 2;

/** Golden Geranium: weapon damage ×2 (multiplicative with the D57 law). */
export const GOLDEN_DMG_MUL = 2;

/** Flower Power (D60): cost = 50 % of the drawn tower's L1 cost. */
export const CONVERSION_COST_FRACTION = 0.5;

/**
 * The Flower Power pool (D60): the OFF-ROAD tower types, uniform. DATA-DRIVEN
 * from TOWERS — §4.12 "the nine non-road towers": the roster completes to the
 * published nine when the D54/D55 tower card lands (Ember Vent out, four in);
 * today it is the non-road subset of the committed catalog. G13 asserts the
 * pool equals the non-road set exactly and the uniform/cost laws over it.
 */
export function offRoadTowerPool() {
  return Object.keys(TOWERS).filter((id) => !TOWERS[id].road);
}

/** D60: ONE uniformly-random off-road tower type from the pool. */
export function drawConversionTower(rnd, pool = offRoadTowerPool()) {
  return pool[Math.floor(rnd() * pool.length)];
}

/**
 * D60: the conversion cost — 50 % of the drawn tower's L1 cost, through the
 * same priced() path the builder runs (the Green Thumb costMul reads first,
 * then the half), integer half-up (the D30 rounding precedent). Every pool
 * L1 cost is even at mul 1, so the default conversion is exact.
 */
export function conversionCost(towerId, costMul = 1) {
  const l1 = TOWERS[towerId].costs[0];
  return Math.round(Math.round(l1 * costMul) * CONVERSION_COST_FRACTION);
}

// --- the spawn-zone FX law (D45) ---------------------------------------------

/**
 * The committed FX law — mirrors island.json meta.spawnZone.fx (G13 diffs the
 * two): lightning flash + smoke column per mob production, VISUAL ONLY.
 * ZERO audio nodes — the owner ruling verbatim: "visual only: lightning
 * flash + smoke, no sound". The render module (world/spawnfx.js) must stay
 * free of every audio API; G13 source-scans it.
 */
export const SPAWN_FX_LAW = Object.freeze({
  flash: 'lightning',
  smoke: 'column',
  perEvent: 'mob production',
  audio: 'none',
});

// ---------------------------------------------------------------------------
// The run state (D58 scoping) — created per run, discarded with the run.
// ---------------------------------------------------------------------------

/**
 * createLegendaryRun — the run-scoped collectible state.
 *
 * Spots roll from the run seed (rollLegendarySpots); every effect starts
 * OFF. discover(x, z) claims the nearest unclaimed spot within
 * LEGENDARY_DISCOVER_R (the §1.2 touch law) and flips its effect flag; a
 * spot is never discovered twice. A FRESH run is a fresh createLegendaryRun
 * with a new runSeed — new spots, every effect cleared (owner ruling: the
 * effects are run-scoped exploration loot, not meta).
 *
 * The conversion stream (D60 "one random off-road tower") rides the SAME run
 * seed through a dedicated stream — deterministic per run, uniform over the
 * pool (G13 [13h]).
 */
export function createLegendaryRun({ island, runSeed, propAt = null }) {
  const spots = rollLegendarySpots(island, runSeed, propAt);
  const convRnd = mulberry32((runSeed >>> 0) ^ 0x2f6e5b31); // the conversion stream
  const found = new Map(); // id → spot
  const effects = {
    twinMoon: false,
    midasStash: false,
    goldenGeranium: false,
    redSky: false,
    flowerPower: false,
  };

  /** §1.2 touch law: claim a spot within reach of (x, z); null when none. */
  function discover(x, z) {
    let best = null;
    let bestD = LEGENDARY_DISCOVER_R;
    for (const s of spots) {
      if (found.has(s.id)) continue;
      const d = Math.hypot(x - s.x, z - s.z);
      if (d <= bestD) {
        bestD = d;
        best = s;
      }
    }
    if (!best) return null;
    found.set(best.id, best);
    switch (best.id) {
      case 'twin_moon':
        effects.twinMoon = true;
        break;
      case 'midas_stash':
        effects.midasStash = true;
        break;
      case 'golden_geranium':
        effects.goldenGeranium = true;
        break;
      case 'red_sky':
        effects.redSky = true;
        break;
      case 'flower_power':
        effects.flowerPower = true;
        break;
      default:
        throw new Error(`createLegendaryRun: unknown legendary ${best.id}`);
    }
    return { id: best.id, ...LEGENDARIES[best.id], spot: best };
  }

  return {
    runSeed,
    spots,
    found,
    effects,
    /** The §1.13 HUD chip: n/5 legendaries found this run. */
    get foundCount() {
      return found.size;
    },
    get chipText() {
      return `${found.size}/${LEGENDARY_COUNT}`;
    },
    discover,
    /** D60: the uniform conversion draw (the run's own stream). */
    drawTower(pool = offRoadTowerPool()) {
      return drawConversionTower(convRnd, pool);
    },
  };
}