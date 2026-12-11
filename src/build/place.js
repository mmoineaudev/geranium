// GERANIUM — placement, hammer upgrades, coin ledger (SPEC §1.5, §2.3 P4,
// §4.3, D11/D13).
//
// Three-free: G6 gates the exact code main.js runs. The builder owns:
//   - the placed-tower registry (tile key → record with level + silhouette)
//   - the coin ledger: deduction on place/upgrade, credit for the economy
//     (P5+ bounties/dawn income land on `credit`); D11 — nothing here reads
//     the sim clock, so building works while time is stopped by construction
//   - hammer upgrades L1→L2→L3 with a silhouette-swap tag per level (§1.5:
//     "Every level changes the silhouette — the map reads your defence at a
//     glance from the TD view")
//
// No tower cap (D13): there is deliberately NO count limit anywhere in this
// module — the economy is the only limit. G6 proves it behaviourally (hundreds
// of funded placements all succeed) and by source scan.
//
// Destruction/rebuild (50 % of base cost, D14) lands with P8/G8; the
// TOWER_REBUILD_FRACTION constant already lives in constants.js. This module
// only spends coins.

import {
  TOWERS,
  HAMMER_MAX_LEVEL,
  TOWER_REBUILD_FRACTION,
  START_COINS,
} from '../constants.js';
import { checkPlacement, createGhostState, tileKey } from './ghost.js';

export { TOWER_REBUILD_FRACTION };

/**
 * Silhouette per level (§1.5: every level changes the silhouette). The tag
 * is the swap key the renderer keys on; w/h/d are the placeholder voxel
 * silhouette (authored models land with the render phase, §2.1 render/).
 * All three tags per tower are distinct — G6 asserts the swap.
 */
export const SILHOUETTES = Object.freeze({
  frost_spire: Object.freeze([
    Object.freeze({ tag: 'frost_spire_l1', w: 0.7, h: 1.6, d: 0.7 }),
    Object.freeze({ tag: 'frost_spire_l2', w: 0.8, h: 2.1, d: 0.8 }),
    Object.freeze({ tag: 'frost_spire_l3', w: 0.9, h: 2.7, d: 0.9 }),
  ]),
  bolt_turret: Object.freeze([
    Object.freeze({ tag: 'bolt_turret_l1', w: 0.9, h: 1.2, d: 0.9 }),
    Object.freeze({ tag: 'bolt_turret_l2', w: 1.0, h: 1.5, d: 1.0 }),
    Object.freeze({ tag: 'bolt_turret_l3', w: 1.1, h: 1.8, d: 1.1 }),
  ]),
  mortar: Object.freeze([
    Object.freeze({ tag: 'mortar_l1', w: 1.0, h: 0.8, d: 1.0 }),
    Object.freeze({ tag: 'mortar_l2', w: 1.1, h: 1.0, d: 1.1 }),
    Object.freeze({ tag: 'mortar_l3', w: 1.2, h: 1.2, d: 1.2 }),
  ]),
  arc_coil: Object.freeze([
    Object.freeze({ tag: 'arc_coil_l1', w: 0.6, h: 1.8, d: 0.6 }),
    Object.freeze({ tag: 'arc_coil_l2', w: 0.7, h: 2.2, d: 0.7 }),
    Object.freeze({ tag: 'arc_coil_l3', w: 0.8, h: 2.6, d: 0.8 }),
  ]),
  barricade: Object.freeze([
    Object.freeze({ tag: 'barricade_l1', w: 1.0, h: 0.8, d: 0.4 }),
    Object.freeze({ tag: 'barricade_l2', w: 1.0, h: 1.1, d: 0.5 }),
    Object.freeze({ tag: 'barricade_l3', w: 1.0, h: 1.4, d: 0.6 }),
  ]),
  amber_beacon: Object.freeze([
    Object.freeze({ tag: 'amber_beacon_l1', w: 0.5, h: 2.0, d: 0.5 }),
    Object.freeze({ tag: 'amber_beacon_l2', w: 0.6, h: 2.4, d: 0.6 }),
    Object.freeze({ tag: 'amber_beacon_l3', w: 0.7, h: 2.8, d: 0.7 }),
  ]),
  ember_vent: Object.freeze([
    Object.freeze({ tag: 'ember_vent_l1', w: 1.0, h: 0.25, d: 1.0 }),
    Object.freeze({ tag: 'ember_vent_l2', w: 1.0, h: 0.35, d: 1.0 }),
    Object.freeze({ tag: 'ember_vent_l3', w: 1.0, h: 0.5, d: 1.0 }),
  ]),
});

/** Silhouette descriptor { tag, w, h, d } for a tower at a level (1–3). */
export function silhouetteFor(towerId, level) {
  const list = SILHOUETTES[towerId];
  if (!list) return null;
  const lvl = Math.max(1, Math.min(HAMMER_MAX_LEVEL, level));
  return list[lvl - 1];
}

/**
 * Create the builder.
 * opts = {
 *   island:  decoded island (world/island.js) — required
 *   coins:   starting ledger (default START_COINS, §4.1)
 *   propAt:  optional (x, z) => boolean — prop instance occupancy; null in
 *            P4 (props scatter with the render phase), G6 drives a stub
 * }
 */
export function createBuilder(opts = {}) {
  const { island, coins: startCoins = START_COINS, propAt = null } = opts;
  if (!island) throw new Error('createBuilder: island required');
  const ghost = createGhostState();
  let coins = startCoins;
  let spent = 0; // ledger: total coins deducted (place + upgrade) — G6 audits
  const placed = new Map(); // tileKey → { towerId, level, x, z, y, silhouette }

  /** Legality of a tower at a tile against the live registry (green/red). */
  function validityAt(towerId, x, z) {
    return checkPlacement(island, towerId, x, z, { occupied: placed, propAt });
  }

  /**
   * Place a tower (§1.5 LMB). Atomic: any failure moves no coins and leaves
   * the registry untouched.
   * @returns {{ ok: true, towerId, x, z, y, level, cost, coins, spent,
   *             silhouette } | { ok: false, reason, cost? }}
   */
  function place(towerId, x, z) {
    const tower = TOWERS[towerId];
    if (!tower) return { ok: false, reason: 'unknown_tower' };
    const chk = validityAt(towerId, x, z);
    if (!chk.valid) {
      return { ok: false, reason: chk.reason, tileClass: chk.tileClass };
    }
    const cost = tower.costs[0]; // §4.3 L1 cost
    if (coins < cost) return { ok: false, reason: 'insufficient_coins', cost };
    coins -= cost;
    spent += cost;
    const y = island.surfaceY(x, z);
    const rec = {
      towerId,
      level: 1,
      x,
      z,
      y,
      silhouette: silhouetteFor(towerId, 1),
    };
    placed.set(tileKey(x, z), rec);
    return {
      ok: true,
      towerId,
      x,
      z,
      y,
      level: 1,
      cost,
      coins,
      spent,
      silhouette: rec.silhouette,
    };
  }

  /**
   * Hammer upgrade (§1.5: aim at a placed tower, LMB to upgrade).
   * Cost = the §4.3 incremental cost of the level being bought
   * (L1→L2 costs costs[1], L2→L3 costs costs[2]). Silhouette tag swaps.
   */
  function upgrade(x, z) {
    const rec = placed.get(tileKey(x, z));
    if (!rec) return { ok: false, reason: 'no_tower' };
    if (rec.level >= HAMMER_MAX_LEVEL) {
      return { ok: false, reason: 'max_level', level: rec.level };
    }
    const cost = TOWERS[rec.towerId].costs[rec.level];
    if (coins < cost) return { ok: false, reason: 'insufficient_coins', cost };
    coins -= cost;
    spent += cost;
    rec.level += 1;
    rec.silhouette = silhouetteFor(rec.towerId, rec.level); // silhouette swap
    return {
      ok: true,
      x,
      z,
      level: rec.level,
      cost,
      coins,
      spent,
      silhouette: rec.silhouette,
    };
  }

  /** Right click (§1.2): cancel ghost / cancel hammer — never moves coins. */
  function cancel() {
    const cancelled = ghost.cancel();
    return { ok: true, cancelled, coins };
  }

  /** The placed-tower record at a tile, or null. */
  function towerAt(x, z) {
    return placed.get(tileKey(x, z)) ?? null;
  }

  /** Economy feed (§1.11 — P5+ wave bounties, dawn income, rocks). */
  function credit(n) {
    if (!(n > 0)) return coins;
    coins += n;
    return coins;
  }

  return {
    ghost,
    arm: (towerId) => ghost.arm(towerId),
    toggleHammer: () => ghost.toggleHammer(),
    place,
    upgrade,
    cancel,
    towerAt,
    validityAt,
    credit,
    get coins() {
      return coins;
    },
    get spent() {
      return spent;
    },
    /** HUD tower count (§1.5: a count, never a count/cap — D13). */
    get towerCount() {
      return placed.size;
    },
    /** Live registry for the renderer (records mutate on upgrade). */
    placedRegistry: () => placed,
  };
}