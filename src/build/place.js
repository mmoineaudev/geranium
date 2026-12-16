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
// Destruction/rebuild (D14, P6/G8): a destroyed tower leaves `placed` for the
// `ruins` map — a rebuild voucher on the tile. Rebuilding the SAME type costs
// TOWER_REBUILD_FRACTION (50 %) of the base cost (§4.3); a different type on
// the ruin tile pays full price and consumes the voucher. The ledger stays
// conserved: every deduction still lands on `spent`.

import {
  TOWERS,
  HAMMER_MAX_LEVEL,
  TOWER_REBUILD_FRACTION,
  START_COINS,
} from '../constants.js';
import { barricadeYawAt, checkPlacement, createGhostState, tileKey } from './ghost.js';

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
  // D54 (V2-H) — the four B4 towers. Heights follow the shipped models'
  // bounding boxes (railgun 0.85×0.85 → 1.75 tall, fire cannon 1.35 wide with
  // its anchor, doom cannon broadest at L3, dart thrower a low 0.3 deck);
  // these silhouettes only ever render as the fallback box when a model is
  // missing (the manifest templates take over otherwise).
  railgun: Object.freeze([
    Object.freeze({ tag: 'railgun_l1', w: 1.0, h: 1.2, d: 1.0 }),
    Object.freeze({ tag: 'railgun_l2', w: 1.1, h: 1.55, d: 1.1 }),
    Object.freeze({ tag: 'railgun_l3', w: 1.2, h: 1.75, d: 1.2 }),
  ]),
  firecannon: Object.freeze([
    Object.freeze({ tag: 'firecannon_l1', w: 1.0, h: 1.45, d: 1.0 }),
    Object.freeze({ tag: 'firecannon_l2', w: 1.05, h: 1.6, d: 1.05 }),
    Object.freeze({ tag: 'firecannon_l3', w: 1.1, h: 1.75, d: 1.1 }),
  ]),
  doomcannon: Object.freeze([
    Object.freeze({ tag: 'doomcannon_l1', w: 1.0, h: 1.35, d: 1.0 }),
    Object.freeze({ tag: 'doomcannon_l2', w: 1.1, h: 1.45, d: 1.1 }),
    Object.freeze({ tag: 'doomcannon_l3', w: 1.15, h: 1.9, d: 1.15 }),
  ]),
  dartthrower: Object.freeze([
    Object.freeze({ tag: 'dartthrower_l1', w: 0.9, h: 0.3, d: 0.9 }),
    Object.freeze({ tag: 'dartthrower_l2', w: 0.95, h: 0.32, d: 0.95 }),
    Object.freeze({ tag: 'dartthrower_l3', w: 1.0, h: 0.34, d: 1.0 }),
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
 *   coins:   starting ledger (default START_COINS, §4.1; the meta purse
 *            upgrade raises it — §1.12, main.js passes startingCoins)
 *   propAt:  optional (x, z) => boolean — prop instance occupancy; null in
 *            P4 (props scatter with the render phase), G6 drives a stub
 *   costMul: optional tower-cost multiplier (default 1 — the base catalog;
 *            the Green Thumb meta upgrade lands it at 0.95/0.90, §1.12)
 *   creditMul: optional coin-credit multiplier (default 1 — byte-identical;
 *            the Midas Stash legendary lands it at 1.2, D58/§4.12: ×1.2 on
 *            EVERY credit — bounties, stashes, rocks, Beacon dawn — integer-
 *            rounded at source per the D30 precedent. The ledger log records
 *            the ACTUAL credited amount, so the G9 conservation replay holds.)
 * }
 */
export function createBuilder(opts = {}) {
  const {
    island,
    coins: startCoins = START_COINS,
    propAt = null,
    costMul = 1,
    creditMul = 1,
  } = opts;
  if (!island) throw new Error('createBuilder: island required');
  const mul = Number.isFinite(costMul) && costMul > 0 ? costMul : 1;
  let creditMulV = Number.isFinite(creditMul) && creditMul > 0 ? creditMul : 1;
  // §1.12 Green Thumb: every tower price reads through the multiplier once,
  // here — place/upgrade/rebuild/tooltips all agree, the ledger stays
  // conserved on the ACTUAL cost (G6/G9 replay what was deducted).
  const priced = (c) => Math.round(c * mul);
  const ghost = createGhostState();
  let coins = startCoins;
  let spent = 0; // ledger: total coins deducted (place + upgrade + rebuild + shop) — G6/G9 audit
  let earned = 0; // ledger: total coins credited (bounties, foraging, dawn income) — G9 audit
  // Replayable transaction log (G9 conservation: start + Σ credits − Σ debits
  // == coins after EVERY op). Kinds: debit:place | debit:upgrade |
  // debit:rebuild | debit:weapon | debit:upgrade_weapon | debit:resupply |
  // credit:<source> (bounties, stashes, rocks, dawn, …).
  const ledgerLog = [];
  const placed = new Map(); // tileKey → { towerId, level, x, z, y, silhouette }
  const ruins = new Map(); // tileKey → { towerId, x, z, y, level } — rebuild vouchers (D14)

  /** Legality of a tower at a tile against the live registry (green/red). */
  function validityAt(towerId, x, z) {
    return checkPlacement(island, towerId, x, z, { occupied: placed, propAt });
  }

  /**
   * Place a tower (§1.5 LMB). Atomic: any failure moves no coins and leaves
   * the registry untouched.
   * opts (optional): { costOverride, ledgerKind } — the Flower Power
   * conversion (D60) places a drawn off-road tower at 50 % of its L1 cost:
   * costOverride replaces the computed price entirely (the ruin discount and
   * the Green Thumb path stay untouched for normal placements), ledgerKind
   * tags the debit for the G9 audit ('debit:flower').
   * @returns {{ ok: true, towerId, x, z, y, level, cost, coins, spent,
   *             silhouette } | { ok: false, reason, cost? }}
   */
  function place(towerId, x, z, opts = {}) {
    const tower = TOWERS[towerId];
    if (!tower) return { ok: false, reason: 'unknown_tower' };
    const chk = validityAt(towerId, x, z);
    if (!chk.valid) {
      return { ok: false, reason: chk.reason, tileClass: chk.tileClass };
    }
    const key = tileKey(x, z);
    const ruin = ruins.get(key);
    // §4.3/D14: rebuilding the SAME type on its ruin = 50 % of the base cost;
    // a different type pays full price and still consumes the voucher. The
    // Green Thumb multiplier (§1.12) reads through both paths.
    let cost = priced(tower.costs[0]);
    const rebuilt = Boolean(ruin) && ruin.towerId === towerId;
    if (rebuilt) cost = Math.round(cost * TOWER_REBUILD_FRACTION);
    // D60 (Flower Power): the conversion price overrides the catalog price.
    const override = opts.costOverride;
    if (Number.isFinite(override) && override > 0) cost = Math.round(override);
    if (coins < cost) return { ok: false, reason: 'insufficient_coins', cost };
    coins -= cost;
    spent += cost;
    const kind = opts.ledgerKind ?? (rebuilt ? 'debit:rebuild' : 'debit:place');
    ledgerLog.push({ kind, amount: cost });
    if (ruin) ruins.delete(key); // consumed by the rebuild
    const y = island.surfaceY(x, z);
    const rec = {
      towerId,
      level: 1,
      x,
      z,
      y,
      silhouette: silhouetteFor(towerId, 1),
    };
    // D31: a Barricade on a path tile snaps its blocking axis perpendicular
    // to the local path tangent (ghost.js law — faces along the path); every
    // other tower keeps the authored orientation (no yaw field).
    if (towerId === 'barricade') rec.yaw = barricadeYawAt(island, x, z);
    placed.set(key, rec);
    return {
      ok: true,
      towerId,
      x,
      z,
      y,
      level: 1,
      cost,
      rebuilt,
      coins,
      spent,
      silhouette: rec.silhouette,
    };
  }

  /**
   * Structure destruction (D14, P6): the registry entry moves to the ruins
   * map — the tile becomes a rebuild voucher, not an empty plot. Called by
   * the structure world when a structure's HP hits 0.
   */
  function removeTower(x, z) {
    const key = tileKey(x, z);
    const rec = placed.get(key);
    if (!rec) return { ok: false, reason: 'no_tower' };
    placed.delete(key);
    ruins.set(key, {
      towerId: rec.towerId,
      x: rec.x,
      z: rec.z,
      y: rec.y,
      level: rec.level,
    });
    return { ok: true, towerId: rec.towerId, x: rec.x, z: rec.z };
  }

  /** Effective placement cost at a tile (rebuild discount when a ruin matches). */
  function placeCost(towerId, x, z) {
    const tower = TOWERS[towerId];
    if (!tower) return null;
    const ruin = ruins.get(tileKey(x, z));
    if (ruin && ruin.towerId === towerId) {
      return Math.round(priced(tower.costs[0]) * TOWER_REBUILD_FRACTION);
    }
    return priced(tower.costs[0]);
  }

  /** The ruin (rebuild voucher) on a tile, or null. */
  function ruinAt(x, z) {
    return ruins.get(tileKey(x, z)) ?? null;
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
    const cost = priced(TOWERS[rec.towerId].costs[rec.level]);
    if (coins < cost) return { ok: false, reason: 'insufficient_coins', cost };
    coins -= cost;
    spent += cost;
    ledgerLog.push({ kind: 'debit:upgrade', amount: cost });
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

  /** Economy feed (§1.11 — P5+ wave bounties, dawn income, rocks, stashes).
   *  `kind` tags the transaction for the G9 conservation replay.
   *  D58 (Midas Stash): the run-scoped credit multiplier lands HERE — the one
   *  chokepoint every credit passes (bounties, stashes, rocks, Beacon dawn) —
   *  integer-rounded at source (D30 precedent). Default 1 is byte-identical;
   *  the log + `earned` carry the ACTUAL credited amount, so the G9 ledger
   *  conservation (start + Σ credits − Σ debits == coins) holds under the
   *  multiplier (G13 [13e]). */
  function credit(n, kind = 'credit') {
    if (!(n > 0)) return coins;
    const amt = creditMulV === 1 ? n : Math.round(n * creditMulV);
    coins += amt;
    earned += amt;
    ledgerLog.push({ kind, amount: amt });
    return coins;
  }

  /**
   * D58 (Midas Stash): set the run-scoped credit multiplier on discovery
   * (1.2); a fresh run builds a fresh builder at the default 1 — run-scoped
   * by construction, never leaks across runs (G13 [13c]).
   */
  function setCreditMul(m) {
    creditMulV = Number.isFinite(m) && m > 0 ? m : 1;
  }

  /**
   * Shop spend (D15, P7): deduct `n` for a `kind`-tagged debit. Atomic —
   * insufficient funds move nothing and return false. The third sink after
   * towers and upgrades (§1.11).
   */
  function debit(n, kind = 'debit') {
    if (!(n > 0)) return false;
    if (coins < n) return false;
    coins -= n;
    spent += n;
    ledgerLog.push({ kind, amount: n });
    return true;
  }

  return {
    ghost,
    arm: (towerId) => ghost.arm(towerId),
    toggleHammer: () => ghost.toggleHammer(),
    place,
    upgrade,
    removeTower,
    placeCost,
    ruinAt,
    cancel,
    towerAt,
    validityAt,
    credit,
    setCreditMul,
    debit,
    get coins() {
      return coins;
    },
    get spent() {
      return spent;
    },
    /** Total credits this run — the conservation invariant's other side. */
    get earned() {
      return earned;
    },
    /** Live transaction log (G9 replays it; never mutate from game code). */
    ledgerLog: () => ledgerLog,
    /** HUD tower count (§1.5: a count, never a count/cap — D13). */
    get towerCount() {
      return placed.size;
    },
    /** Live registry for the renderer (records mutate on upgrade). */
    placedRegistry: () => placed,
    /** Ruin vouchers for the renderer/HUD (D14 rebuild tiles). */
    ruinsRegistry: () => ruins,
  };
}