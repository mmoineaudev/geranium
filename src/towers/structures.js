// GERANIUM — the structure world: the builder registry dressed as the world
// the enemy core AND the tower combat core drive (SPEC §4.3, §4.6, §1.6, D14;
// P6). Extracted from enemies/skin.js at P6 so G8 gates the exact code
// main.js runs, three-free.
//
// One registry, three views:
//   - the enemy core (types.js) sees chew targets (barricadeAhead), dive /
//     detonate targets (nearestTower) and the cottage;
//   - the tower combat core (towers/combat.js) sees firing towers, Ember
//     cells, Beacon auras/lights/dawn income and boss-smash targets;
//   - the browser skin hides meshes through onStructureGone.
//
// P6 scope note (replaces P5's "registry stays" deferral): a structure whose
// HP hits 0 is destroyed for good — removed from the builder registry into
// the ruins map (rebuild voucher, D14: rebuild = 50 % of base cost) and its
// mesh hidden via gone(). sync() then drops the state on the next pass.

import { TOWERS } from '../constants.js';
import { damageEnemy } from '../enemies/types.js';

// Walls = the chew-blockers (P5 skin parity: exactly the Barricade; the
// Ember Vent is a field, not a wall — enemies walk over it and burn).
const WALL_IDS = new Set(['barricade']);

export function createStructureWorld({ island, corridor, builder, onStructureGone }) {
  const state = new Map(); // tileKey → structure state
  const gone = onStructureGone ?? (() => {});

  function sync() {
    const reg = builder.placedRegistry();
    // Structures removed from the registry (P6: destroyed towers move to the
    // builder's ruins map — the state dies with the removal).
    for (const key of [...state.keys()]) {
      if (!reg.has(key)) state.delete(key);
    }
    for (const [key, rec] of reg) {
      let s = state.get(key);
      const maxHp = TOWERS[rec.towerId].hp[rec.level - 1];
      if (!s) {
        const c = { x: rec.x + 0.5, z: rec.z + 0.5 };
        const proj = corridor.projectToCorridor(c.x, c.z);
        s = {
          key,
          rec,
          towerId: rec.towerId,
          level: rec.level,
          x: c.x,
          z: c.z,
          hp: maxHp,
          maxHp,
          arc: proj ? proj.dist : Infinity,
          lateral: proj ? proj.lateral : Infinity,
          broken: false,
          disabledT: 0, // root-grab (Geranium): >0 = cannot fire (§4.6)
        };
        state.set(key, s);
      } else if (s.level !== rec.level) {
        // Upgraded (§1.5): the record swapped — HP resets to the new level.
        s.level = rec.level;
        s.maxHp = maxHp;
        s.hp = maxHp;
        s.broken = false;
      }
      s.rec = rec; // upgrades mutate records in place; keep the link fresh
    }
  }

  function isWall(s) {
    return WALL_IDS.has(s.towerId);
  }

  /**
   * Destruction (§4.6 / D14): HP 0 → out of the registry (ruins voucher in
   * the builder), out of the live state on the next sync, mesh hidden. The
   * single choke point every damage path routes through.
   */
  function _break(s) {
    if (s.broken) return;
    s.hp = 0;
    s.broken = true;
    s.disabledT = 0;
    if (builder && builder.removeTower) builder.removeTower(s.rec.x, s.rec.z);
    gone(s.key);
  }

  return {
    sync,
    cottagePos: { x: island.meta.cottage.x + 0.5, z: island.meta.cottage.z + 0.5 },

    /** The standing Barricade blocking enemy e, or null (§4.5 stop-and-chew). */
    barricadeAhead(e) {
      const passed = e.passedBarricadeArc ?? -Infinity;
      for (const s of state.values()) {
        if (!isWall(s) || s.broken || s.hp <= 0) continue;
        if (s.arc < e.dist - 0.25 || s.arc > e.dist + 1.25) continue;
        if (s.arc < passed + 0.3) continue; // already hopped/climbed/passed it
        if (Math.abs(s.lateral - e.lateral) > 1.2) continue; // different lane
        return s;
      }
      return null;
    },

    /**
     * Chew damage on a Barricade. chewer/dt ride along for the L3 spiked
     * crown ("chewers take 4 dps", §4.3) — optional so P5-era stub worlds
     * keep working.
     */
    damageBarricade(s, dmg, chewer = null, dt = 0) {
      s.hp -= dmg;
      const spike = TOWERS.barricade.combat.spikeDps[s.level - 1];
      if (spike && chewer && dt > 0 && !chewer.dead) {
        damageEnemy(chewer, spike * dt); // spikes hurt the chewer, not the wall
      }
    },

    destroyBarricade(s) {
      _break(s);
    },

    /** Nearest standing TOWER (walls excluded) within maxDist, or null. */
    nearestTower(x, z, maxDist = Infinity) {
      let best = null;
      let bestD = maxDist;
      for (const s of state.values()) {
        if (isWall(s) || s.broken || s.hp <= 0) continue;
        const d = Math.hypot(s.x - x, s.z - z);
        if (d <= bestD) {
          bestD = d;
          best = s;
        }
      }
      return best;
    },

    damageTower(s, dmg) {
      if (s.broken || s.hp <= 0) return;
      s.hp -= dmg;
      if (s.hp <= 0) _break(s);
    },

    /**
     * Generic structure damage — Warden smash / Tunnel King slam / spore
     * cloud hit towers AND Barricades (§4.6 "towers/Barricades").
     */
    damageStructure(s, dmg) {
      if (s.broken || s.hp <= 0) return;
      s.hp -= dmg;
      if (s.hp <= 0) _break(s);
    },

    /** Every standing structure within r of (x, z), walls included. */
    structuresNear(x, z, r) {
      const out = [];
      for (const s of state.values()) {
        if (s.broken || s.hp <= 0) continue;
        if (Math.hypot(s.x - x, s.z - z) <= r) out.push(s);
      }
      return out;
    },

    /** Root-grab (Geranium §4.6): the tower cannot fire for sec seconds. */
    disable(s, sec) {
      if (s.broken || s.hp <= 0) return;
      s.disabledT = Math.max(s.disabledT, sec);
    },

    /**
     * Dawn (§1.3/§4.3): Barricades self-repair 25 % of max HP each dawn;
     * returns the total coins Beacons pay out (+8/+12/+16 by level). The
     * director's dawn hook (P7) calls both — G8 drives them directly.
     */
    dawn() {
      let income = 0;
      for (const s of state.values()) {
        if (s.broken || s.hp <= 0) continue;
        if (s.towerId === 'barricade') {
          const frac = TOWERS.barricade.combat.repairFrac;
          s.hp = Math.min(s.maxHp, s.hp + frac * s.maxHp);
        } else if (s.towerId === 'amber_beacon') {
          income += TOWERS.amber_beacon.combat.dawnCoins[s.level - 1];
        }
      }
      return income;
    },

    /**
     * Light sources for the Phantom rule (§4.5: revealed inside light —
     * Beacon r5/6/7; generic tower lights land with the P8 night pass).
     */
    lights() {
      const out = [];
      for (const s of state.values()) {
        if (s.broken || s.hp <= 0) continue;
        if (s.towerId === 'amber_beacon') {
          out.push({ x: s.x, z: s.z, r: TOWERS.amber_beacon.combat.lightR[s.level - 1] });
        }
      }
      return out;
    },

    /** Probe read: live structure states (browser gates assert HP/arc). */
    structures: () => [...state.values()],
  };
}