// GERANIUM — the tower combat core (SPEC §4.3, §4.9, §1.6, §4.6, D14, D20;
// P6). Three-free: G8 gates the exact code main.js runs.
//
// What lives here:
//   - the TEN tower behaviours with their §4.3 stats — targeting, firing,
//     the Special-column mechanics (chill/freeze, traverse, splash/min-range,
//     chain, aura, spikes; D54's rail-gun charge-tell hitscan, fire-cannon
//     persistent+VISIBLE burn, doom-cannon single target, dart-thrower
//     piercing). D55: the Ember Vent and its road burn field are GONE — the
//     Fire Cannon carries the burn role now, as a per-target status instead
//     of a ground cell;
//   - every shot as an EVENT carrying a §4.9 visual descriptor (D20: ≥1
//     visible mesh per shot — the browser FX pool consumes these, G8 counts
//     them; a tower that deals damage without emitting a visible event fails
//     the gate);
//   - the §4.6 boss ↔ tower mechanics (Warden smash, Brood dive-bomb + Moth
//     release, Tunnel King burrow/slam, Frost Revenant aura, Geranium
//     petals/root-grab/summons/spore/bloom) — boss MARCH stays in
//     enemies/types.js; everything a boss does to structures lives here.
//
// Call order per frame (main.js + G8 agree):
//   structures.sync() → combat.update(dt, enemies) → director.update(dt)
// Kills resolved by the director land on the same tick (damageEnemy flags
// e.dead; the director reaps).
//
// Interpretations (amber, G8-asserted as written):
//   - Frost freeze: per-target hit counter, every 5th hit at L3 freezes 0.8 s.
//   - Fire Cannon burn (§4.3, D54): a per-enemy status. It ticks after the
//     target leaves the tower's range ("persistent"), a new hit REFRESHES the
//     timer and REPLACES the dps ("refresh-only, no stack"), and every burning
//     target emits burn_flame at the published cadence so fx.js can draw the
//     flames ON the target (owner law: "the burn effect should be visible").
//   - Rail Gun charge (§4.3, D54): the visible charge tell sits INSIDE the
//     published 1/rate cycle (chargeS + cooldown = 1/rate), so the tell never
//     changes the cadence; the aim locks at charge start and tracks while
//     charging. A target that dies mid-charge fizzles the discharge.
//   - Dart Thrower pierce (§4.3, D54): every enemy inside the dart corridor
//     (pierceM either side of the tower→target line) takes FULL damage,
//     nearest-first, capped at pierce[level] — no falloff.
//   - Mortar splash ignores facing (no fromPos → Carapace arc not applied).
//   - Warden smash / TK slam hit ALL standing structures in radius (§4.6
//     "towers/Barricades"); Brood bombs the nearest non-wall tower.
//   - Summons (and the Geranium root-grab) only fire while a standing
//     structure is within BOSS_MECHANICS.summonTowerRadiusM — trash summoned
//     into an empty field has no play purpose.

import {
  TOWERS,
  BOSS_MECHANICS,
  CHILL_S,
  SLOW_CAP,
} from '../constants.js';
import { damageEnemy, applySlow, createEnemy } from '../enemies/types.js';

/**
 * §4.9 visual vocabulary — one descriptor per event kind. `meshes` is the
 * number of visible meshes the shot demands in the scene graph (D20, G8);
 * lifeS is the published visibility window (§4.9: tracer 0.15 s, shell arc
 * 1.2 s); -1 = persistent field (cell/dome), driven from the registry.
 */
export const SHOT_VISUALS = Object.freeze({
  bolt_tracer: Object.freeze({ kind: 'tracer', meshes: 1, lifeS: 0.15 }),
  frost_pulse: Object.freeze({ kind: 'pulse', meshes: 1, lifeS: 0.4 }),
  mortar_shell: Object.freeze({ kind: 'shell', meshes: 2, lifeS: 1.2 }), // shell + smoke trail
  mortar_impact: Object.freeze({ kind: 'blast', meshes: 1, lifeS: 0.3 }),
  arc_chain: Object.freeze({ kind: 'chain', meshes: 1, lifeS: 0.2 }),
  // D54 (§4.3 v2 rows) — the four new towers' §4.9 vocabulary.
  rail_charge: Object.freeze({ kind: 'charge', meshes: 1, lifeS: 0.55 }), // the visible charge tell
  rail_shot: Object.freeze({ kind: 'beam', meshes: 2, lifeS: 0.22 }), // hitscan beam + muzzle flash
  fire_shell: Object.freeze({ kind: 'fireshell', meshes: 2, lifeS: 0.45 }), // burning shell
  fire_impact: Object.freeze({ kind: 'blast', meshes: 1, lifeS: 0.3 }),
  burn_flame: Object.freeze({ kind: 'burnflame', meshes: 2, lifeS: 0.3 }), // flame + spark ON the target
  doom_shot: Object.freeze({ kind: 'slug', meshes: 1, lifeS: 0.3 }),
  dart_shot: Object.freeze({ kind: 'dart', meshes: 1, lifeS: 0.18 }),
  warden_smash: Object.freeze({ kind: 'shock', meshes: 1, lifeS: 0.4 }),
  tk_slam: Object.freeze({ kind: 'shock', meshes: 1, lifeS: 0.5 }),
  brood_bomb: Object.freeze({ kind: 'blast', meshes: 1, lifeS: 0.3 }),
  geranium_grab: Object.freeze({ kind: 'roots', meshes: 1, lifeS: 0.6 }),
});

/**
 * Shot kinds that must each carry ≥1 visible mesh (D20 / G8) — the shot that
 * DEALS the damage. Tells and status effects (rail_charge, burn_flame) carry
 * descriptors too and are asserted separately by G8's new-tower block.
 */
export const SHOT_KINDS = Object.freeze([
  'bolt_tracer', 'frost_pulse', 'mortar_shell', 'arc_chain',
  'rail_shot', 'fire_shell', 'doom_shot', 'dart_shot',
]);

/** Status/tell kinds: visible, but not shot-per-cadence events (D54). */
export const TELL_KINDS = Object.freeze(['rail_charge', 'burn_flame', 'fire_impact', 'mortar_impact']);

const FLYER = 'moth'; // the only flyer (§4.5) — Mortar cannot touch it

/**
 * D36 (§4.9) — the bolt turret's published rig geometry. The committed models
 * (tower_bolt_l1/l2/l3.glb) are single-node exports with the barrel baked
 * into the base primitive — read-only rig inspection found NO pitchable
 * group. Decoded from the GLBs (metre-scaled, foot at origin, barrel toward
 * +z): the barrel axis height (pivotY), the elevation trunnion along +z
 * (pivotZ) and the muzzle tip along +z (tipZ). The mesh layer pitches its
 * head sub-group around the SAME trunnion, and this module terminates the
 * tracer on the barrel tip — one law, two readers (G8 [11] re-derives both).
 */
export const BOLT_RIG = Object.freeze({
  1: Object.freeze({ pivotY: 0.9, pivotZ: 0.55, tipZ: 1.63 }),
  2: Object.freeze({ pivotY: 1.0, pivotZ: 0.55, tipZ: 1.83 }),
  3: Object.freeze({ pivotY: 0.95, pivotZ: 0.6, tipZ: 1.88 }),
});

/** D36 — the mortar's tube mouth per level (the shell's launch point; the
 *  mortar mesh does not track yaw, so the offset is a fixed +z). */
const MORTAR_MUZZLE = Object.freeze({
  1: Object.freeze({ y: 1.99, z: 0.71 }),
  2: Object.freeze({ y: 2.31, z: 0.99 }),
  3: Object.freeze({ y: 2.7, z: 1.25 }),
});

/** D36 — the arc coil's discharge height: the §4.9 chain's published visual
 *  height, kept from the old fx estimate and now exact (tile top + this). */
const ARC_MUZZLE_Y = 1.1;

/**
 * D54 (V2-H) — muzzle geometry for the four v2 towers, read from the
 * owner-approved B4 GLBs (assets/models/tower_*_l{1,2,3}.glb, foot at
 * origin, metre-scaled, barrel/gap toward +z):
 *   railgun   bbox crown y 1.18/1.54/1.75, barrel tip z 1.70/1.85/1.85
 *   doom      bbox crown y 1.34/1.43/1.87, muzzle z   1.64/1.80/1.91
 *   firecannon carries a real `muzzle_anchor` NODE — its translation is used
 *              verbatim (0,0.80,1.52) / (0,0.90,1.71) / (0,1.00,1.93)
 *   dart      a low pad (bbox height 0.30) — darts leave just above the deck
 * The shot events terminate on the target's rendered body centre (D36 law),
 * so only the launch point needs a model-derived number.
 */
const RAIL_MUZZLE = Object.freeze({
  1: Object.freeze({ y: 1.0, z: 1.4 }),
  2: Object.freeze({ y: 1.3, z: 1.55 }),
  3: Object.freeze({ y: 1.5, z: 1.55 }),
});
const DOOM_MUZZLE = Object.freeze({
  1: Object.freeze({ y: 1.05, z: 1.5 }),
  2: Object.freeze({ y: 1.15, z: 1.65 }),
  3: Object.freeze({ y: 1.6, z: 1.75 }),
});
const FIRE_MUZZLE = Object.freeze({
  1: Object.freeze({ y: 0.8, z: 1.52 }),
  2: Object.freeze({ y: 0.9, z: 1.71 }),
  3: Object.freeze({ y: 1.0, z: 1.93 }),
});
const DART_MUZZLE_Y = 0.55;

function normalizeAngle(a) {
  const TAU = Math.PI * 2;
  return ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
}

export function createTowerCombat({ structures, onEvent = null, onSummon = null, dmgMulAt = null, targetYOf = null }) {
  let clock = 0; // sim seconds since core creation — event timestamps
  const towerState = new Map(); // structure key → { cd, aim, pitch }
  const bossState = new Map(); // boss uid → timer bag
  const shells = []; // mortar shells in flight { t, flightS, ... }
  const fireShells = []; // D54: fire-cannon shells in flight { target, burn payload }
  const pending = []; // events awaiting drainEvents()

  /**
   * D36 (§4.9 shot-endpoint law): the target's rendered body-centre y. The
   * browser wires the enemy skin's placement law (skin.js renderYOf — one
   * law, two readers: the mesh draws the enemy at this y, the shot ends on
   * it); the gates wire their own fixtures. Without a provider the event
   * degrades to level flight at the tower's tile top — a published,
   * deterministic degenerate that no shipped call site reaches.
   */
  const shotTo = (s, e) => ({
    x: e.x,
    y: targetYOf ? targetYOf(e) : (s.rec ? s.rec.y : 0),
    z: e.z,
  });

  /** D36: the bolt barrel tip in world space — trunnion + reach along the
   *  aimed (yaw) and elevated (pitch) axis. BOLT_RIG is the published law. */
  function boltMuzzle(s, aim, pitch) {
    const rig = BOLT_RIG[s.level] ?? BOLT_RIG[1];
    const reach = rig.tipZ - rig.pivotZ;
    const cy = Math.cos(aim);
    const sy = Math.sin(aim);
    const cp = Math.cos(pitch);
    return {
      x: s.x + cy * (rig.pivotZ + cp * reach),
      y: (s.rec ? s.rec.y : 0) + rig.pivotY + Math.sin(pitch) * reach,
      z: s.z + sy * (rig.pivotZ + cp * reach),
    };
  }

  /** D36: the mortar tube mouth (the shell's launch point). */
  function mortarMuzzle(s) {
    const m = MORTAR_MUZZLE[s.level] ?? MORTAR_MUZZLE[1];
    return { x: s.x, y: (s.rec ? s.rec.y : 0) + m.y, z: s.z + m.z };
  }

  /** D36: the arc coil's discharge point (tile top + this). */
  function arcMuzzle(s) {
    return { x: s.x, y: (s.rec ? s.rec.y : 0) + ARC_MUZZLE_Y, z: s.z };
  }

  /** D54 (§4.9): the v2 towers' launch points, tile top + the B4 geometry. */
  const towerMuzzle = (s, table, fallback) => {
    const m = table[s.level] ?? table[1] ?? fallback;
    return { x: s.x, y: (s.rec ? s.rec.y : 0) + m.y, z: s.z + (m.z ?? 0) };
  };
  const railMuzzle = (s) => towerMuzzle(s, RAIL_MUZZLE, RAIL_MUZZLE[1]);
  const fireMuzzle = (s) => towerMuzzle(s, FIRE_MUZZLE, FIRE_MUZZLE[1]);
  const doomMuzzle = (s) => towerMuzzle(s, DOOM_MUZZLE, DOOM_MUZZLE[1]);
  const dartMuzzle = (s) => ({ x: s.x, y: (s.rec ? s.rec.y : 0) + DART_MUZZLE_Y, z: s.z });

  /** The target's rendered body centre on its own (no structure context) —
   *  the burn flames anchor here (D36 law, same provider the shots use). */
  const bodyAt = (e) => ({ x: e.x, y: targetYOf ? targetYOf(e) : 0, z: e.z });

  /**
   * P7 external damage multiplier hook (§4.7 War Bloom: "towers within 4
   * tiles +15 % damage" for one night — the day cycle supplies it through
   * main.js). Default null → multiplier 1 everywhere (G8 measures the bare
   * §4.3 DPS through this exact path).
   */
  const shotMul = (x, z) => (dmgMulAt ? dmgMulAt(x, z) : 1);

  function emit(ev) {
    ev.t = clock;
    pending.push(ev);
    if (onEvent) onEvent(ev);
  }

  function drainEvents() {
    const out = pending.slice();
    pending.length = 0;
    return out;
  }

  // ------------------------------------------------------------------
  // Aura / rate laws
  // ------------------------------------------------------------------

  /** Beacon damage aura on the tower at (x, z): summed, capped +30 % (§4.3). */
  function auraBonus(x, z) {
    const c = TOWERS.amber_beacon.combat;
    let bonus = 0;
    for (const s of structures.structures()) {
      if (s.broken || s.hp <= 0 || s.towerId !== 'amber_beacon') continue;
      const lvl = s.level - 1;
      if (Math.hypot(s.x - x, s.z - z) <= c.range[lvl]) bonus += c.auraPct[lvl];
    }
    return Math.min(bonus, c.auraCap);
  }

  /** Frost Revenant chill aura: −30 % tower fire rate within 8 m (§4.6). */
  function rateMulAt(x, z, enemies) {
    const m = BOSS_MECHANICS.frost_revenant;
    for (const e of enemies) {
      if (e.dead || e.bossId !== 'frost_revenant') continue;
      if (Math.hypot(e.x - x, e.z - z) <= m.rateR) return m.rateMul;
    }
    return 1;
  }

  // ------------------------------------------------------------------
  // Targeting
  // ------------------------------------------------------------------

  function usable(e) {
    return !e.dead && e.targetable;
  }

  function nearestTarget(x, z, r, enemies, { groundOnly = false, minR = 0 } = {}) {
    let best = null;
    let bestD = r;
    for (const e of enemies) {
      if (!usable(e)) continue;
      if (groundOnly && e.type === FLYER) continue;
      const d = Math.hypot(e.x - x, e.z - z);
      if (d < minR || d > bestD) continue;
      bestD = d;
      best = e;
    }
    return best;
  }

  function nearestFrom(src, r, enemies, exclude) {
    let best = null;
    let bestD = r;
    for (const e of enemies) {
      if (!usable(e) || exclude.has(e.uid)) continue;
      const d = Math.hypot(e.x - src.x, e.z - src.z);
      if (d > bestD) continue;
      bestD = d;
      best = e;
    }
    return best;
  }

  // ------------------------------------------------------------------
  // The firing behaviours (§4.3 Special column)
  // ------------------------------------------------------------------

  /** Frost Spire: AoE pulse around the target, chill (§4.5 slow law), L3 freeze. */
  function fireFrost(s, st, enemies) {
    const c = TOWERS.frost_spire.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!target) return false;
    st.cd = 1 / c.rate[lvl];
    const dmg = c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z);
    for (const e of enemies) {
      if (!usable(e)) continue;
      if (Math.hypot(e.x - target.x, e.z - target.z) > c.aoeR) continue;
      damageEnemy(e, dmg, { x: s.x, z: s.z }, 'tower');
      if (!e.dead) applySlow(e, c.chill[lvl], CHILL_S);
      const fh = c.freezeHits[lvl]; // L3: "5th hit freezes 0.8 s" (per target)
      if (fh) {
        e.frostHits = (e.frostHits ?? 0) + 1;
        if (e.frostHits % fh === 0) e.freezeT = Math.max(e.freezeT ?? 0, c.freezeS[lvl]);
      }
    }
    emit({
      kind: 'frost_pulse', visual: SHOT_VISUALS.frost_pulse,
      towerId: s.towerId, level: s.level, key: s.key,
      // D36 (§4.9): the ring centres on the target's rendered body centre —
      // `from` stays the tower's tile (the pulse is target-centred, not a
      // directed shot; fx never reads it).
      from: { x: s.x, z: s.z }, to: shotTo(s, target), aoeR: c.aoeR,
    });
    return true;
  }

  /** Bolt Turret: single target, traverse 90°/s, visible tracer (§4.9).
   *  The barrel tracks EVERY tick — traverse is continuous, not gated by the
   *  fire cadence (§4.3 "traverse 90°/s"); fireBolt only checks alignment.
   *  D36 (§4.9): the aim also gains PITCH toward the target's rendered body
   *  centre — instant tracking (published choice: the §4.3 traverse law is
   *  the mechanic and stays 90°/s; pitch is aim fidelity, it must not lag
   *  the target). The yaw law, the aligned-gate and every fire number are
   *  untouched. */
  function trackBolt(s, st, enemies, dt) {
    const c = TOWERS.bolt_turret.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!target) {
      st.pitch = 0; // no target: rest position
      return null;
    }
    const want = Math.atan2(target.z - s.z, target.x - s.x);
    if (st.aim === null) st.aim = want; // first acquisition: no traverse debt
    const maxTurn = ((c.traverseDps * Math.PI) / 180) * dt;
    const err = normalizeAngle(want - st.aim);
    if (Math.abs(err) > maxTurn) st.aim += Math.sign(err) * maxTurn; // still swinging
    else st.aim = want;
    const rig = BOLT_RIG[s.level] ?? BOLT_RIG[1];
    const pivotY = (s.rec ? s.rec.y : 0) + rig.pivotY;
    const horiz = Math.hypot(target.x - s.x, target.z - s.z);
    st.pitch = horiz > 1e-9 ? Math.atan2(shotTo(s, target).y - pivotY, horiz) : 0;
    return { target, aligned: Math.abs(normalizeAngle(want - st.aim)) <= 1e-9 };
  }

  function fireBolt(s, st, enemies, aim) {
    const c = TOWERS.bolt_turret.combat;
    const lvl = s.level - 1;
    if (!aim || !aim.aligned) return false; // barrel still swinging — no shot
    const target = aim.target;
    st.cd = 1 / c.rate[lvl];
    const dmg = c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z);
    damageEnemy(target, dmg, { x: s.x, z: s.z }, 'tower'); // Carapace front arc applies
    emit({
      kind: 'bolt_tracer', visual: SHOT_VISUALS.bolt_tracer,
      towerId: s.towerId, level: s.level, key: s.key,
      // D36 (§4.9): 3D endpoints — from the muzzle (barrel tip, elevation-
      // aware) to the target's rendered body centre. Hitscan damage above is
      // unchanged; the endpoints are the visible-projectile law.
      from: boltMuzzle(s, st.aim, st.pitch),
      to: shotTo(s, target),
      lifeS: c.tracerS,
    });
    return true;
  }

  /** Mortar: arcing shell, splash, min range, cannot hit flyers (§4.3). */
  function fireMortar(s, st, enemies) {
    const c = TOWERS.mortar.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies, {
      groundOnly: c.noFlyers, minR: c.minRange,
    });
    if (!target) return false;
    st.cd = 1 / c.rate[lvl];
    shells.push({
      t: 0, flightS: c.arcS,
      from: { x: s.x, z: s.z }, to: { x: target.x, z: target.z },
      dmg: c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z),
      splashR: c.splashR[lvl],
      towerId: s.towerId, level: s.level, key: s.key,
    });
    emit({
      kind: 'mortar_shell', visual: SHOT_VISUALS.mortar_shell,
      towerId: s.towerId, level: s.level, key: s.key,
      // D36 (§4.9): the arc spans muzzle → target position in 3D. The shell
      // SIM state above stays 2D (splash is a horizontal-radius law — the
      // gameplay is untouched; "cannot hit flyers" still holds).
      from: mortarMuzzle(s),
      to: shotTo(s, target),
      flightS: c.arcS,
    });
    return true;
  }

  /** Arc Coil: chains 4/5/6 targets, −15 %/jump (§4.3). */
  function fireArc(s, st, enemies) {
    const c = TOWERS.arc_coil.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!target) return false;
    st.cd = 1 / c.rate[lvl];
    const base = c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z);
    const hit = new Set([target.uid]);
    // D36 (§4.9): segments span the endpoints' actual rendered y — coil
    // discharge → target body centre → next body centre → ...
    const segs = [{ from: arcMuzzle(s), to: shotTo(s, target) }];
    damageEnemy(target, base, { x: s.x, z: s.z }, 'tower');
    let cur = target;
    for (let i = 1; i < c.chains[lvl]; i++) {
      const next = nearestFrom(cur, c.jumpM, enemies, hit);
      if (!next) break;
      hit.add(next.uid);
      segs.push({ from: shotTo(s, cur), to: shotTo(s, next) });
      damageEnemy(next, base * Math.pow(1 - c.jumpFalloff, i), { x: cur.x, z: cur.z }, 'tower');
      cur = next;
    }
    emit({
      kind: 'arc_chain', visual: SHOT_VISUALS.arc_chain,
      towerId: s.towerId, level: s.level, key: s.key,
      segs, targets: hit.size,
    });
    return true;
  }

  // ------------------------------------------------------------------
  // D54 v2 towers — Rail Gun / Fire Cannon / Doom Cannon / Dart Thrower
  // ------------------------------------------------------------------

  /**
   * Rail Gun (D54, §4.3): single-target charge-then-hitscan. The visible
   * charge is `chargeS` long and sits INSIDE the 1/rate cadence, so the
   * published rate is preserved exactly (charge + remainder = 1/rate).
   * Level-controlled by the same rate aura as every other tower.
   */
  function stepRail(s, st, enemies, dt, fireMul) {
    const c = TOWERS.railgun.combat;
    const lvl = s.level - 1;
    if (st.charge > 0) {
      // Charging: the aim tracks the locked target; the tell is on screen
      // (fx draws the growing glow at the muzzle).
      if (st.chargeTarget) st.aim = Math.atan2(st.chargeTarget.z - s.z, st.chargeTarget.x - s.x);
      st.charge -= dt * fireMul;
      if (st.charge > 1e-6) return;
      st.charge = 0;
      st.cd = Math.max(0, 1 / c.rate[lvl] - c.chargeS);
      const t = st.chargeTarget;
      st.chargeTarget = null;
      if (!t || t.dead || !t.targetable) return; // fizzle: the target left the field
      const dmg = c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z);
      damageEnemy(t, dmg, { x: s.x, z: s.z }, 'tower');
      emit({
        kind: 'rail_shot', visual: SHOT_VISUALS.rail_shot,
        towerId: s.towerId, level: s.level, key: s.key,
        from: railMuzzle(s), to: shotTo(s, t), lifeS: c.beamS,
      });
      return;
    }
    st.cd = Math.max(0, (st.cd ?? 0) - dt * fireMul);
    if (st.cd > 1e-6) return;
    const t = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!t) {
      st.cd = 0; // idle-ready: no target
      return;
    }
    st.chargeTarget = t;
    st.charge = c.chargeS;
    st.aim = Math.atan2(t.z - s.z, t.x - s.x);
    emit({
      kind: 'rail_charge', visual: SHOT_VISUALS.rail_charge,
      towerId: s.towerId, level: s.level, key: s.key,
      from: railMuzzle(s), to: shotTo(s, t), chargeS: c.chargeS,
    });
  }

  /** Fire Cannon (D54, §4.3): lobbed burning shell. Impact damage + a burn
   *  status that persists after the target leaves range, refreshes on the
   *  next hit and never stacks. Flames are drawn by stepBurns(). */
  function fireFire(s, st, enemies) {
    const c = TOWERS.firecannon.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!target) return false;
    st.cd = 1 / c.rate[lvl];
    const aura = 1 + auraBonus(s.x, s.z);
    const mul = shotMul(s.x, s.z);
    const from = fireMuzzle(s);
    fireShells.push({
      t: 0, flightS: c.shellS, target, from, to: shotTo(s, target),
      dmg: c.dmg[lvl] * aura * mul,
      burnDps: c.burnDps[lvl] * aura * mul, // refresh-REPLACES, never adds
      burnS: c.burnS[lvl],
      towerId: s.towerId, level: s.level, key: s.key,
    });
    emit({
      kind: 'fire_shell', visual: SHOT_VISUALS.fire_shell,
      towerId: s.towerId, level: s.level, key: s.key,
      from, to: shotTo(s, target), flightS: c.shellS,
    });
    return true;
  }

  /** Doom Cannon (D54, §4.3): one target, one enormous hit, very slow. */
  function fireDoom(s, st, enemies) {
    const c = TOWERS.doomcannon.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!target) return false;
    st.cd = 1 / c.rate[lvl];
    const dmg = c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z);
    damageEnemy(target, dmg, { x: s.x, z: s.z }, 'tower');
    emit({
      kind: 'doom_shot', visual: SHOT_VISUALS.doom_shot,
      towerId: s.towerId, level: s.level, key: s.key,
      from: doomMuzzle(s), to: shotTo(s, target),
    });
    return true;
  }

  /** Dart Thrower (D54, §4.3): piercing darts — FULL damage to every enemy
   *  lined up along the tower→target line, nearest-first, capped at
   *  pierce[level] (3/4/5). No falloff. */
  function fireDart(s, st, enemies) {
    const c = TOWERS.dartthrower.combat;
    const lvl = s.level - 1;
    const target = nearestTarget(s.x, s.z, c.range[lvl], enemies);
    if (!target) return false;
    const len = Math.hypot(target.x - s.x, target.z - s.z) || 1e-9;
    const ux = (target.x - s.x) / len;
    const uz = (target.z - s.z) / len;
    const cap = c.pierce[lvl];
    const lined = [];
    for (const e of enemies) {
      if (!usable(e)) continue;
      const dx = e.x - s.x;
      const dz = e.z - s.z;
      const along = dx * ux + dz * uz; // distance down the dart line
      if (along <= 0 || along > c.range[lvl]) continue;
      const lateral = Math.abs(dx * uz - dz * ux); // offset from the line
      if (lateral > c.pierceM) continue;
      lined.push({ e, along });
    }
    if (!lined.length) return false;
    lined.sort((a, b) => a.along - b.along);
    const pierced = lined.slice(0, cap);
    st.cd = 1 / c.rate[lvl];
    const dmg = c.dmg[lvl] * (1 + auraBonus(s.x, s.z)) * shotMul(s.x, s.z);
    const from = dartMuzzle(s);
    const segs = [];
    for (const { e } of pierced) {
      segs.push({ from, to: shotTo(s, e) });
      damageEnemy(e, dmg, { x: s.x, z: s.z }, 'tower'); // full damage, every pierced enemy
    }
    emit({
      kind: 'dart_shot', visual: SHOT_VISUALS.dart_shot,
      towerId: s.towerId, level: s.level, key: s.key,
      segs, hits: pierced.length, cap,
    });
    return true;
  }

  /** §4.3 burn law (D54/D55): persistent, refresh-only, no stack, VISIBLE.
   *  The status is per enemy — it keeps ticking wherever the target walks,
   *  and each burning target emits burn_flame at the published cadence so
   *  the flames are drawn ON it (owner law 2026-12-14). */
  function stepBurns(dt, enemies) {
    const c = TOWERS.firecannon.combat;
    for (const e of enemies) {
      if (e.dead) continue;
      if (!(e.burnT > 1e-6)) {
        if (e.burnT !== 0) { e.burnT = 0; e.burnDps = 0; }
        continue;
      }
      e.burnT -= dt;
      damageEnemy(e, e.burnDps * dt); // ground fire: no facing, no source pos
      if (e.dead) {
        e.burnT = 0;
        e.burnDps = 0;
        continue;
      }
      e.burnFlameT = (e.burnFlameT ?? 0) - dt;
      if (e.burnFlameT <= 1e-6) {
        e.burnFlameT = c.flameIntervalS;
        emit({
          kind: 'burn_flame', visual: SHOT_VISUALS.burn_flame,
          enemy: e.uid, at: bodyAt(e), sec: Math.max(e.burnT, 0),
        });
      }
      if (e.burnT <= 1e-6) {
        e.burnT = 0;
        e.burnDps = 0;
      }
    }
  }

  // ------------------------------------------------------------------
  // §4.6 boss ↔ tower mechanics
  // ------------------------------------------------------------------

  function bossTimers(b) {
    let bs = bossState.get(b.uid);
    if (!bs) {
      bs = {
        smashT: 0, spawnT: 0, bombT: 0, mothT: 0, slamT: 0,
        burrowT: 0, burrowedS: 0, grabT: 0, summonT: 0, sporeT: 0, cloudT: 0,
        bloomed: false,
      };
      const W = BOSS_MECHANICS.warden;
      const B = BOSS_MECHANICS.brood_mother;
      const K = BOSS_MECHANICS.tunnel_king;
      const G = BOSS_MECHANICS.geranium;
      bs.smashT = W.smashPeriodS;
      bs.spawnT = W.spawnPeriodS;
      bs.bombT = B.bombPeriodS;
      bs.mothT = B.mothPeriodS;
      bs.slamT = K.slamPeriodS;
      bs.burrowT = K.burrowPeriodS;
      bs.grabT = G.rootGrabCdS;
      bs.summonT = G.summonPeriodS;
      bs.sporeT = G.sporePeriodS;
      bossState.set(b.uid, bs);
    }
    return bs;
  }

  /** Summons land at the boss's corridor position; the director reaps them. */
  function summon(b, enemies, type, count) {
    for (let i = 0; i < count; i++) {
      const e = createEnemy(type, b.wave, {
        dist: Math.max(0, b.dist - 0.5 - i * 0.4),
        lateral: b.lateral + (i - (count - 1) / 2) * 0.5,
      });
      enemies.push(e);
      if (onSummon) onSummon(e, b);
    }
  }

  function structurePresent(b) {
    return structures.structuresNear(b.x, b.z, BOSS_MECHANICS.summonTowerRadiusM).length > 0;
  }

  function stepBossMechanics(b, dt, enemies) {
    const bs = bossTimers(b);

    if (b.bossId === 'warden') {
      const W = BOSS_MECHANICS.warden;
      bs.smashT -= dt;
      if (bs.smashT <= 0) {
        bs.smashT += W.smashPeriodS;
        const near = structures.structuresNear(b.x, b.z, W.smashR);
        if (near.length) {
          for (const s of near) structures.damageStructure(s, W.smashDmg);
          emit({
            kind: 'warden_smash', visual: SHOT_VISUALS.warden_smash,
            at: { x: b.x, z: b.z }, r: W.smashR, hits: near.length,
          });
        }
      }
      bs.spawnT -= dt;
      if (bs.spawnT <= 0) {
        bs.spawnT += W.spawnPeriodS;
        if (structurePresent(b)) summon(b, enemies, W.spawnType, W.spawnCount);
      }
    }

    if (b.bossId === 'brood_mother') {
      const B = BOSS_MECHANICS.brood_mother;
      bs.bombT -= dt;
      if (bs.bombT <= 0) {
        bs.bombT += B.bombPeriodS;
        const t = structures.nearestTower(b.x, b.z, B.bombR);
        if (t) {
          structures.damageTower(t, B.bombDmg);
          emit({
            kind: 'brood_bomb', visual: SHOT_VISUALS.brood_bomb,
            at: { x: t.x, z: t.z }, tower: t.key,
          });
        }
      }
      bs.mothT -= dt;
      if (bs.mothT <= 0) {
        bs.mothT += B.mothPeriodS;
        if (structurePresent(b)) summon(b, enemies, B.mothType, B.mothCount);
      }
    }

    if (b.bossId === 'tunnel_king') {
      const K = BOSS_MECHANICS.tunnel_king;
      if (bs.burrowedS > 0) {
        // Burrowed: untargetable, marching underground; resurface at the end.
        bs.burrowedS -= dt;
        b.targetable = false;
        if (bs.burrowedS <= 0) {
          b.targetable = true;
          // "resurfaces inside your last tower cluster": snap onto the
          // nearest standing tower's corridor arc (amber radius).
          const t = structures.nearestTower(b.x, b.z, K.resurfaceR);
          if (t) {
            b.dist = Math.max(0, t.arc + 0.5);
            b.lateral = t.lateral;
          }
        }
      } else {
        bs.burrowT -= dt;
        if (bs.burrowT <= 0) {
          bs.burrowT += K.burrowPeriodS;
          bs.burrowedS = K.burrowS;
        }
        bs.slamT -= dt;
        if (bs.slamT <= 0) {
          bs.slamT += K.slamPeriodS;
          const near = structures.structuresNear(b.x, b.z, K.slamR);
          if (near.length) {
            for (const s of near) structures.damageStructure(s, K.slamDmg);
            emit({
              kind: 'tk_slam', visual: SHOT_VISUALS.tk_slam,
              at: { x: b.x, z: b.z }, r: K.slamR, hits: near.length,
            });
          }
        }
      }
    }

    if (b.bossId === 'geranium') {
      const G = BOSS_MECHANICS.geranium;
      // Bloom: "at ≤ 50 % HP (speed +50 %)" — speedMul rides effectiveSpeed.
      if (!bs.bloomed && b.hp <= b.maxHp * G.bloomHpFrac) {
        bs.bloomed = true;
        b.speedMul = G.bloomSpeedMul;
      }
      // Root-grab: disables 1 tower 6 s / 8 s (§4.6; range amber = summon radius).
      bs.grabT -= dt;
      if (bs.grabT <= 0) {
        bs.grabT += G.rootGrabCdS;
        const t = structures.nearestTower(b.x, b.z, BOSS_MECHANICS.summonTowerRadiusM);
        if (t) {
          structures.disable(t, G.rootGrabS);
          emit({
            kind: 'geranium_grab', visual: SHOT_VISUALS.geranium_grab,
            at: { x: t.x, z: t.z }, tower: t.key, sec: G.rootGrabS,
          });
        }
      }
      // Summons: 3 Creplings / 12 s.
      bs.summonT -= dt;
      if (bs.summonT <= 0) {
        bs.summonT += G.summonPeriodS;
        if (structurePresent(b)) summon(b, enemies, G.summonType, G.summonCount);
      }
      // Spore cloud: 5 dps r3 — a 5 s cloud every 5 s around the boss.
      bs.sporeT -= dt;
      if (bs.sporeT <= 0) {
        bs.sporeT += G.sporePeriodS;
        bs.cloudT = G.sporeS;
      }
      if (bs.cloudT > 0) {
        bs.cloudT -= dt;
        for (const s of structures.structuresNear(b.x, b.z, G.sporeR)) {
          structures.damageStructure(s, G.sporeDps * dt);
        }
      }
    }
    // frost_revenant: slow immunity lives in types.js applySlow; the fire-rate
    // aura is applied per tower in rateMulAt() above.
  }

  // ------------------------------------------------------------------
  // The update loop
  // ------------------------------------------------------------------

  function update(dt, enemies) {
    if (!(dt > 0)) return;
    clock += dt;
    const live = structures.structures();
    const liveKeys = new Set();

    for (const s of live) {
      liveKeys.add(s.key);
      if (s.broken || s.hp <= 0) continue;
      const c = TOWERS[s.towerId].combat;
      if (c.rate == null) continue; // Barricade / Beacon: no shots
      let st = towerState.get(s.key);
      if (!st) {
        st = { cd: 0, aim: null, pitch: 0, charge: 0, chargeTarget: null };
        towerState.set(s.key, st);
      }
      if (s.disabledT > 0) {
        s.disabledT -= dt; // root-grabbed: silent, no fire, no charge banking
        continue;
      }
      const fireMul = rateMulAt(s.x, s.z, enemies);
      // D54: the Rail Gun runs its own two-phase cycle (charge → discharge).
      if (s.towerId === 'railgun') {
        stepRail(s, st, enemies, dt, fireMul);
        continue;
      }
      // Bolt traverse runs every tick, even while the cooldown recovers.
      const boltAim = s.towerId === 'bolt_turret' ? trackBolt(s, st, enemies, dt) : null;
      st.cd -= dt * fireMul;
      // 1e-6 s epsilon: a fixed-step cooldown can land +5e-17 above zero
      // after n×dt ticks (float residue); without it the turret silently
      // skips a whole tick of fire (G8 D20 shot-count caught this).
      if (st.cd > 1e-6) continue;
      let fired = false;
      if (s.towerId === 'frost_spire') fired = fireFrost(s, st, enemies);
      else if (s.towerId === 'bolt_turret') fired = fireBolt(s, st, enemies, boltAim);
      else if (s.towerId === 'mortar') fired = fireMortar(s, st, enemies);
      else if (s.towerId === 'arc_coil') fired = fireArc(s, st, enemies);
      else if (s.towerId === 'firecannon') fired = fireFire(s, st, enemies);
      else if (s.towerId === 'doomcannon') fired = fireDoom(s, st, enemies);
      else if (s.towerId === 'dartthrower') fired = fireDart(s, st, enemies);
      if (!fired) st.cd = 0; // idle-ready: no target (or still traversing)
    }

    // Mortar shells in flight resolve on their 1.2 s arc (§4.3).
    for (let i = shells.length - 1; i >= 0; i--) {
      const sh = shells[i];
      sh.t += dt;
      if (sh.t < sh.flightS) continue;
      shells.splice(i, 1);
      for (const e of enemies) {
        if (!usable(e) || e.type === FLYER) continue; // "cannot hit flyers"
        if (Math.hypot(e.x - sh.to.x, e.z - sh.to.z) > sh.splashR) continue;
        damageEnemy(e, sh.dmg); // splash ignores facing (no fromPos)
      }
      emit({
        kind: 'mortar_impact', visual: SHOT_VISUALS.mortar_impact,
        towerId: sh.towerId, level: sh.level, key: sh.key,
        at: { x: sh.to.x, z: sh.to.z }, r: sh.splashR,
      });
    }

    stepBurns(dt, enemies); // D54/D55: the Fire Cannon's persistent burn + flames

    // D54: fire-cannon shells resolve on their (short) lob — impact damage,
    // then the burn REFRESHES on the locked target (never stacks).
    for (let i = fireShells.length - 1; i >= 0; i--) {
      const sh = fireShells[i];
      sh.t += dt;
      if (sh.t < sh.flightS) continue;
      fireShells.splice(i, 1);
      emit({
        kind: 'fire_impact', visual: SHOT_VISUALS.fire_impact,
        towerId: sh.towerId, level: sh.level, key: sh.key,
        at: { x: sh.to.x, z: sh.to.z }, r: 1.2,
      });
      const t = sh.target;
      if (!t || t.dead || !t.targetable) continue; // the target left the field mid-flight
      damageEnemy(t, sh.dmg, { x: sh.from.x, z: sh.from.z }, 'tower');
      if (t.dead) continue;
      t.burnT = sh.burnS; // refresh the timer…
      t.burnDps = sh.burnDps; // …and REPLACE the dps (no stack)
      t.burnFlameT = 0; // flames start on the next burn tick
      emit({
        kind: 'burn_flame', visual: SHOT_VISUALS.burn_flame,
        enemy: t.uid, at: bodyAt(t), sec: sh.burnS,
      });
    }

    for (const e of enemies) {
      if (!e.dead && e.boss) stepBossMechanics(e, dt, enemies);
    }

    // Prune runtime state of structures that left the registry (destroyed).
    for (const key of [...towerState.keys()]) {
      if (!liveKeys.has(key)) towerState.delete(key);
    }
  }

  return {
    update,
    drainEvents,
    /** Probe read (G8/browser): shells currently in flight. */
    shellsInFlight: () => shells.length,
    /**
     * Probe read (browser mesh layer): the tower's current barrel yaw
     * (radians, atan2(dz,dx) convention; null = no target acquired yet).
     * The mesh layer turns it into rotation.y = π/2 − aim for the models
     * whose barrel points +z (bolt turret, mortar — §4.3 traverse made
     * visible).
     */
    aimOf: (key) => towerState.get(key)?.aim ?? null,
    /**
     * Probe read (browser mesh layer, D36 §4.9): the bolt barrel's current
     * PITCH in radians — + = the target sits above the trunnion, 0 = rest /
     * no target. The mesh layer turns it into head.rotation.x = −pitch (the
     * models' barrels point +z; three's +rotation.x tips +z down).
     */
    pitchOf: (key) => towerState.get(key)?.pitch ?? 0,
    /** Probe read: the sim clock of the core. */
    get clock() {
      return clock;
    },
  };
}