// GERANIUM — the cottage (SPEC §4.1, §2.3 P5).
//
// Three-free. The cottage is the leak target: every enemy that reaches the
// end of the fixed corridor deals its siege damage here (§4.1 law, D18 cap
// 40/enemy applied by the wave director before it arrives). §4.1: no
// base-game repair — HP only ever goes down within a run; reset() exists for
// restarts and the gates, never for gameplay.

import { COTTAGE_HP } from '../constants.js';

export function createCottage(opts = {}) {
  const maxHp = opts.hp ?? COTTAGE_HP;
  let hp = maxHp;
  let leaks = 0;
  let siegeTaken = 0;

  return {
    get hp() {
      return hp;
    },
    get maxHp() {
      return maxHp;
    },
    get destroyed() {
      return hp <= 0;
    },
    get leaks() {
      return leaks;
    },
    get siegeTaken() {
      return siegeTaken;
    },
    /**
     * Apply one leak's siege damage (already capped per-enemy by the
     * director). Returns the damage actually absorbed.
     */
    applySiege(dmg) {
      if (!(dmg > 0) || hp <= 0) return 0;
      const applied = Math.min(dmg, hp);
      hp -= applied;
      siegeTaken += applied;
      leaks++;
      return applied;
    },
    reset(newHp = maxHp) {
      hp = newHp;
      leaks = 0;
      siegeTaken = 0;
    },
    /**
     * Dawn self-repair (meta upgrade Deep Roots, §1.12 — the ONE repair path
     * §4.1 "no base-game repair" allows: a meta capability, not a base rule).
     * Capped at max HP; returns the HP actually restored.
     */
    repair(n) {
      if (!(n > 0) || hp <= 0) return 0;
      const applied = Math.min(n, maxHp - hp);
      hp += applied;
      return applied;
    },
  };
}