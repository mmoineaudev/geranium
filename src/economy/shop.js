// GERANIUM — the cottage shop (SPEC §1.11, §4.4, D15; P7).
//
// Three-free: G9 gates the exact code main.js runs. The shop is the third
// coin sink after towers and upgrades (§1.11):
//   buy      — weapon purchase at the §4.4 price (Pip is the free starter)
//   upgrade  — the §4.4 "Upg L2 / L3" column (+50 % dmg per level — D57,
//              cottage only; Pip has no upgrade row — §4.4 "—")
//   resupply — paid ammo (D15): per-round prices × rounds, NEVER past the
//              reserve cap (the cap bounds the sink); Pip's reserve is
//              infinite and costs nothing (§1.7)
//
// Every coin movement lands on the builder ledger through debit()/credit() —
// atomic: a failed purchase moves nothing. G9 replays the ledger over 20
// simulated days and asserts conservation + the caps.

import { WEAPONS } from '../constants.js';

export function createShop({ builder, weapons }) {
  if (!builder || !weapons) throw new Error('createShop: builder + weapons required');

  /** Buy a weapon (§4.4 price). Pip (price 0) needs no ledger entry. */
  function buy(weaponId) {
    const w = WEAPONS[weaponId];
    if (!w) return { ok: false, reason: 'unknown_weapon' };
    if (weapons.owned.has(weaponId)) return { ok: false, reason: 'already_owned' };
    if (w.price > 0) {
      if (!builder.debit(w.price, 'debit:weapon')) {
        return { ok: false, reason: 'insufficient_coins', cost: w.price };
      }
    }
    weapons.own(weaponId);
    return { ok: true, weaponId, cost: w.price, coins: builder.coins };
  }

  /** Upgrade to the next level — the §4.4 incremental cost of that level. */
  function upgrade(weaponId) {
    const w = WEAPONS[weaponId];
    if (!w) return { ok: false, reason: 'unknown_weapon' };
    if (!weapons.owned.has(weaponId)) return { ok: false, reason: 'not_owned' };
    if (!w.upgCosts || w.upgCosts.length === 0) {
      return { ok: false, reason: 'no_upgrades' }; // Pip — §4.4 "—"
    }
    const s = weapons.stateOf(weaponId);
    if (s.level >= 3) return { ok: false, reason: 'max_level', level: s.level };
    const cost = w.upgCosts[s.level - 1];
    if (!builder.debit(cost, 'debit:upgrade_weapon')) {
      return { ok: false, reason: 'insufficient_coins', cost };
    }
    const next = s.level + 1; // capture BEFORE setLevel mutates the live state
    weapons.setLevel(weaponId, next);
    return { ok: true, weaponId, cost, level: next, coins: builder.coins };
  }

  /**
   * Paid resupply (D15). Fills the RESERVE (not the magazine) toward the cap;
   * `qty` caps the purchase, the reserve cap always wins — resupply can never
   * exceed it. Cost = rounds × the §4.4 per-round price.
   */
  function resupply(weaponId, qty = null) {
    const w = WEAPONS[weaponId];
    if (!w) return { ok: false, reason: 'unknown_weapon' };
    if (!weapons.owned.has(weaponId)) return { ok: false, reason: 'not_owned' };
    if (w.reserveCap === Infinity) {
      return { ok: false, reason: 'infinite_reserve' }; // Pip — nothing to buy
    }
    const s = weapons.stateOf(weaponId);
    const room = w.reserveCap - s.reserve;
    if (room <= 0) return { ok: false, reason: 'reserve_full', reserve: s.reserve };
    if (qty != null && !(Number.isInteger(qty) && qty > 0)) {
      return { ok: false, reason: 'bad_qty' };
    }
    const rounds = qty == null ? room : Math.min(qty, room); // cap always wins
    const cost = rounds * w.ammoCPerRound;
    if (!builder.debit(cost, 'debit:resupply')) {
      return { ok: false, reason: 'insufficient_coins', cost, rounds };
    }
    const added = weapons.addReserve(weaponId, rounds);
    return {
      ok: true,
      weaponId,
      rounds: added,
      cost,
      reserve: weapons.stateOf(weaponId).reserve,
      coins: builder.coins,
    };
  }

  /** UI quote sheet — everything the shop panel renders, derived from §4.4. */
  function quotes() {
    // D64 (V3-D): TOOLS are never for sale — the pickaxe is owned from the
    // first frame with no purchase price, no ammo and no upgrades, so it has
    // no row in the cottage shop (§4.4 stays the five firearms).
    return Object.entries(WEAPONS)
      .filter(([, w]) => !w.tool)
      .map(([id, w]) => {
        const s = weapons.stateOf(id);
        const owned = weapons.owned.has(id);
        const room = w.reserveCap === Infinity ? 0 : w.reserveCap - s.reserve;
        return {
          id,
          name: w.name,
          owned,
          level: s.level,
          mag: s.mag,
          reserve: s.reserve,
          reserveCap: w.reserveCap,
          buyCost: owned ? null : w.price,
          upgCost: owned && w.upgCosts && s.level < 3 ? w.upgCosts[s.level - 1] : null,
          resupplyCost: owned && room > 0 && w.ammoCPerRound != null
            ? room * w.ammoCPerRound
            : null,
          resupplyRounds: room,
        };
      });
  }

  return { buy, upgrade, resupply, quotes };
}