// GERANIUM — the 10 enemy types (SPEC §4.5, §2.3 P5).
//
// Three-free headless sim: one behaviour per §4.5 row, asserted by G7 (the
// gate runs this exact code, no renderer). §4.5 header: "Base stats at wave
// 1; HP × M(n), bounty × Mb(n), leak siege × Dg(n) cap 40." — the scaling
// laws live in constants.js; this module owns the per-type SIGNATURES:
//
//   creepling  the baseline: walks; chews 10 dps
//   skitter    climbs Barricades (1 s hop) — the Barricade takes nothing
//   boulder    smashes 40 dps; slow-immune beyond −30 %
//   moth       flies; ignores road & walls — dives nearest tower for 40 (D14)
//   mole       burrows under Barricades; burrows at 30 % road progress,
//              untargetable 6 s, resurfaces +25 %
//   carapace   walks; chews 12 dps; frontal armour −70 % in 120° front arc
//   spore      walks; chews 8 dps; heals 5 HP/s r4 (no stack); priority target
//   blob       walks; chews 10 dps; splits into 2 × 28 HP on death
//   sapper     leaves road; seeks nearest tower; detonates r1.5 for 80 tower
//              dmg; cottage only if no tower within 10 m
//   phantom    phases through Barricades; invisible in FPS at night outside
//              light (Beacon r8 / tower light r5); always visible in TD
//
// D68 (V3-E, amends D8): the table above describes the DEFAULT route — the
// committed centerline. When that road breaks on the LIVE voxel map (mined
// voxels per D65, altered elevation, river conditions) every GROUND type asks
// src/enemies/pathfind.js for the shortest walkable detour and rejoins the
// road at the first walkable corridor tile past the break (S8: no walkable
// route at all → it HOLDS at the nearest impassable edge, no wall-breaking in
// v3). Flyers (Moth) and underground units (Mole, in its burrow state) never
// consult the router — ruling (c).
//
// Boss entities (§4.6) are created here too, with the PUBLISHED §4.2 stats.
// The §4.6 mechanics (Warden smash, Brood Mother Moth release, Tunnel King
// burrow, Frost Revenant aura, Geranium petals/root-grab/bloom) are tower
// interactions and land with P6 combat — in P5 a boss marches the corridor
// with its published stats (G7 asserts spawn stats + leak siege).

import {
  ENEMIES,
  ENEMY_ORDER,
  BOSSES,
  hpMultiplier,
  bossWaveHp,
  SLOW_CAP,
  BOSS_MECHANICS,
} from '../constants.js';

// ---------------------------------------------------------------------------
// Behaviour table — the §4.5 signature numbers, frozen.
// Amber: diveRangeM is NOT published in §4.5 (only the 40-dmg dive itself
// is); 4 m is the gate's test geometry choice, revisable by ruling.
// ---------------------------------------------------------------------------

export const BEHAVIORS = Object.freeze({
  creepling: Object.freeze({ chewDps: 10 }),
  skitter: Object.freeze({ climbS: 1.0 }),
  boulder: Object.freeze({ smashDps: 40, slowImmuneFloor: -0.3 }),
  moth: Object.freeze({ diveDmg: 40, diveRangeM: 4.0, diveContactM: 1.0, cottageReachM: 1.5 }),
  mole: Object.freeze({
    burrowAtProgress: 0.3, // "burrows at 30 % road progress"
    burrowS: 6.0, // "untargetable 6 s"
    resurfaceSpeedMul: 1.25, // "resurfaces +25 %" — a standing speed modifier
  }),
  carapace: Object.freeze({
    chewDps: 12,
    frontArcCos: 0.5, // 120° arc centred on travel = ±60° → cos 60° = 0.5
    frontArmorMul: 0.3, // "−70 %" damage taken inside the arc
  }),
  spore: Object.freeze({ chewDps: 8, healHpPerS: 5, healRadiusM: 4 }),
  blob: Object.freeze({ chewDps: 10, splitCount: 2, splitHp: 28 }),
  sapper: Object.freeze({
    seekRadiusM: 10, // the only published tower-proximity radius (§4.5 cottage rule)
    detonateRadiusM: 1.5,
    detonateDmg: 80,
  }),
  phantom: Object.freeze({ beaconLightR: 8, towerLightR: 5 }),
});

/** Enemy ids in unlock order (the §4.2 round-robin distribution order). */
export const ENEMY_TYPES = Object.freeze([...ENEMY_ORDER]);

// Types that walk the road and are stopped by a Barricade (§4.3: "ground
// enemies stop & chew"). Skitter climbs, Mole/Phantom pass, Moth flies,
// Sapper leaves the road — none of those stop.
const WALKER_BLOCKERS = new Set(['creepling', 'boulder', 'carapace', 'spore', 'blob']);

// D68 (V3-E): which units consult the reroute router when the ground route
// breaks. Every GROUND type — the walkers, the Skitter, the Phantom (its
// phasing is a §4.5 Barricade law; terrain still binds it) and the Sapper's
// road run. UNAFFECTED by ruling: Moth (flies over everything) and Mole (its
// burrow state passes under everything), both handled by their own steppers.
const REROUTABLE = new Set([
  'creepling', 'boulder', 'carapace', 'spore', 'blob', 'skitter', 'phantom', 'sapper',
]);

let nextUid = 1;

// ---------------------------------------------------------------------------
// Entity factories
// ---------------------------------------------------------------------------

// D59 (Red Sky legendary, §4.12): the run-scoped mob-HP multiplier. ONE
// chokepoint at EVERY creation path — director spawns, Blob splits (the
// published flat 28 scales too) and boss summons (combat.js creates through
// createEnemy) — so the whole field doubles from one law. Default 1 = the
// published stats, byte-identical; bounties and the wave table are untouched
// (D59: "pure difficulty, a self-imposed challenge relic"). startRun resets
// it — run-scoped, never leaks across runs (G13 [13g]).
let enemyHpMul = 1;
export function setEnemyHpMul(m) {
  enemyHpMul = Number.isFinite(m) && m > 0 ? m : 1;
}
export function getEnemyHpMul() {
  return enemyHpMul;
}

/**
 * Create one enemy entity at wave `wave` (stats × M(n), §4.5).
 * opts: { dist, lateral, hpOverride (Blob fragments: the published flat 28),
 *         generation }
 */
export function createEnemy(typeId, wave, opts = {}) {
  const base = ENEMIES[typeId];
  if (!base) throw new Error(`createEnemy: unknown enemy type "${typeId}"`);
  if (!Number.isInteger(wave) || wave < 1) {
    throw new Error(`createEnemy: bad wave ${wave}`);
  }
  const m = hpMultiplier(wave); // M(n) = 1 + 0.30(n−1), §4.1
  const hp = (opts.hpOverride ?? base.hp * m) * enemyHpMul; // D59: the run-scoped Red Sky multiplier
  return {
    uid: nextUid++,
    type: typeId,
    boss: false,
    bossId: null,
    wave,
    hp,
    maxHp: hp,
    baseBounty: base.bounty, // paid × Mb(n) at the kill (director)
    baseSiege: base.siege, // leak = siege × Dg(n), cap 40/enemy (director)
    speed: base.speed, // m/s on the road (§4.5)
    slowPct: 0, // applied slows (Frost chill lands with P6 combat)
    slowT: 0, // slow remaining seconds (0 = until cleared)
    freezeT: 0, // Frost L3 freeze: >0 = frozen solid, no move/chew/attack
    burnT: 0, // Fire Cannon burn remaining seconds (towers/combat.js ticks it)
    burnDps: 0, // …and the dps the burn REPLACES on each refresh (no stack)
    burnFlameT: 0, // cadence of the burn_flame tells (BURN VISIBILITY law)
    frostHits: 0, // Frost L3 "5th hit freezes" — per-target counter
    speedMul: 1, // Mole resurface burst / Geranium bloom (§4.6)
    dist: opts.dist ?? 0, // arc length along the corridor
    lateral: opts.lateral ?? 0, // cosmetic spread inside the 3-tile road
    x: 0,
    z: 0,
    dirX: 1,
    dirZ: 0,
    state: 'walk', // walk | chew | climb | burrow (| fly/dive/seek: Moth/Sapper)
    stateT: 0,
    targetable: true,
    dead: false,
    leaked: false,
    detonated: false,
    hasBurrowed: false,
    climbTargetArc: null,
    passedBarricadeArc: null,
    chewTarget: null,
    diveTarget: null,
    seekTarget: null,
    divedTowers: new Set(),
    generation: opts.generation ?? 0, // Blob fragments: 1
    // D68 (V3-E): the reroute state, null on the committed centerline.
    //   route — { kind:'detour'|'goal', start, tiles, i, cost, targetDist }
    //   hold  — { generation, revision, atIndex } (S8 sealed fallback)
    route: null,
    hold: null,
  };
}

/**
 * Create a boss entity with the PUBLISHED §4.2 stats: HP is the exact
 * integer of the wave table (bossWaveHp: base × M(n) × cycle factor,
 * half-up); bounty × Mb(n) × cycle factor and the leak siege are paid by the
 * director at kill/leak time (§4.6).
 */
export function createBoss(bossId, wave, opts = {}) {
  const base = BOSSES[bossId];
  if (!base) throw new Error(`createBoss: unknown boss "${bossId}"`);
  if (!Number.isInteger(wave) || wave < 1) {
    throw new Error(`createBoss: bad wave ${wave}`);
  }
  const hp = bossWaveHp(wave) * enemyHpMul; // published, exact integer × the D59 run-scoped multiplier
  return {
    uid: nextUid++,
    type: 'boss',
    boss: true,
    bossId,
    wave,
    hp,
    maxHp: hp,
    baseBounty: base.bounty,
    baseSiege: base.siege,
    speed: base.speed,
    slowPct: 0,
    slowT: 0,
    freezeT: 0,
    burnT: 0,
    burnDps: 0,
    burnFlameT: 0,
    frostHits: 0,
    speedMul: 1, // Geranium bloom sets 1.5 (§4.6); P5: Mole burst
    dist: opts.dist ?? 0,
    lateral: 0,
    x: 0,
    z: 0,
    dirX: 1,
    dirZ: 0,
    state: 'walk',
    stateT: 0,
    targetable: true,
    dead: false,
    leaked: false,
    detonated: false,
    hasBurrowed: false,
    climbTargetArc: null,
    passedBarricadeArc: null,
    chewTarget: null,
    diveTarget: null,
    seekTarget: null,
    divedTowers: new Set(),
    generation: 0,
    route: null, // D68 reroute state (see createEnemy)
    hold: null,
  };
}

// ---------------------------------------------------------------------------
// Speed laws
// ---------------------------------------------------------------------------

/** Current ground speed: base × (1 + slow) × burst multiplier. */
export function effectiveSpeed(e) {
  return e.speed * (1 + e.slowPct) * e.speedMul;
}

/**
 * Apply a slow effect (negative pct, e.g. Frost −0.40). §4.5 slow law:
 * the most recently applied slow wins — slows REPLACE, they do not stack —
 * capped at −70 % (SLOW_CAP, the "stack cap" of §4.3 Frost); Boulder is
 * "slow-immune beyond −30 %" — deeper slows clamp to the −30 % floor.
 * Frost Revenant is immune (§4.6). durS > 0 arms a decay timer (Frost
 * chill, CHILL_S); stepEnemy clears the slow when it expires. durS 0 =
 * persistent (no timer).
 */
export function applySlow(e, pct, durS = 0) {
  if (e.bossId === 'frost_revenant') return; // §4.6: immune to slows
  let p = pct;
  if (e.type === 'boulder') {
    p = Math.max(p, BEHAVIORS.boulder.slowImmuneFloor);
  }
  p = Math.max(p, -SLOW_CAP); // cap −70 % ("stack cap", §4.3 Frost)
  // Replace semantics (P5 law, G7-asserted): the latest slow wins; slows do
  // not accumulate — the −70 % stack cap is enforced by the clamp above.
  e.slowPct = p;
  if (durS > 0) e.slowT = Math.max(e.slowT, durS);
}

// ---------------------------------------------------------------------------
// Damage law
// ---------------------------------------------------------------------------

/**
 * Apply `dmg` to an enemy; returns the damage ACTUALLY applied. §4.5
 * Carapace: "frontal armour −70 % in 120° front arc" — an attack whose
 * origin lies within ±60° of the travel direction (cos ≥ 0.5) takes 30 %.
 * `fromPos` = { x, z } world origin of the attack (tower muzzle, FPS shot).
 */
export function damageEnemy(e, dmg, fromPos = null, sourceKind = null) {
  if (e.dead) return 0;
  let applied = dmg;
  // Geranium petals are weak points (§4.6): towers deal 15 %, FPS fire 100 %.
  // sourceKind 'tower' | 'fps' — P7 weapons pass 'fps'; towers pass 'tower'.
  if (e.bossId === 'geranium') {
    if (sourceKind === 'tower') applied *= BOSS_MECHANICS.geranium.petalTowerMul;
    else if (sourceKind === 'fps') applied *= BOSS_MECHANICS.geranium.petalFpsMul;
  }
  if (e.type === 'carapace' && fromPos) {
    const dx = fromPos.x - e.x;
    const dz = fromPos.z - e.z;
    const d = Math.hypot(dx, dz);
    if (d > 0) {
      const dot = (dx / d) * e.dirX + (dz / d) * e.dirZ;
      if (dot >= BEHAVIORS.carapace.frontArcCos) {
        applied = dmg * BEHAVIORS.carapace.frontArmorMul;
      }
    }
  }
  e.hp -= applied;
  if (e.hp <= 0) {
    e.hp = 0;
    e.dead = true;
  }
  return applied;
}

// ---------------------------------------------------------------------------
// Spore aura (§4.5: "heals 5 HP/s r4 (no stack)")
// ---------------------------------------------------------------------------

/**
 * One heal pass over the field: every wounded enemy inside ANY Spore's r4
 * heals 5 HP/s — but no more, however many Spores cover it ("no stack").
 * Spores heal themselves too (their own r4 contains them). Returns the set
 * of healed enemies (G7 asserts the non-stacking rate).
 */
export function sporeHealPass(enemies, dt) {
  const inRange = new Set();
  const r2 = BEHAVIORS.spore.healRadiusM * BEHAVIORS.spore.healRadiusM;
  for (const s of enemies) {
    if (s.dead || s.type !== 'spore') continue;
    for (const e of enemies) {
      if (e.dead || e.hp >= e.maxHp) continue;
      const dx = s.x - e.x;
      const dz = s.z - e.z;
      if (dx * dx + dz * dz <= r2) inRange.add(e);
    }
  }
  const heal = BEHAVIORS.spore.healHpPerS * dt;
  for (const e of inRange) {
    e.hp = Math.min(e.maxHp, e.hp + heal);
  }
  return inRange;
}

// ---------------------------------------------------------------------------
// Blob split (§4.5: "splits into 2 × 28 HP on death")
// ---------------------------------------------------------------------------

/**
 * The two fragment entities of a dead Blob: the published signature is flat
 * 28 HP each (no further wave scaling — the signature column is the law),
 * spawned at the parent's corridor progress.
 */
export function blobSplits(e) {
  const beh = BEHAVIORS.blob;
  const out = [];
  for (let i = 0; i < beh.splitCount; i++) {
    out.push(
      createEnemy('blob', e.wave, {
        dist: e.dist,
        lateral: e.lateral + (i === 0 ? -0.4 : 0.4),
        hpOverride: beh.splitHp,
        generation: e.generation + 1,
      }),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Phantom visibility (§4.5 light rule)
// ---------------------------------------------------------------------------

/**
 * §4.5 Phantom: "invisible in FPS at night outside light (Beacon r8 / tower
 * light r5); always visible in TD". Night itself lands with P7 (D12); the
 * rule is a pure function of (view, night, lights) today — `lights` is a
 * list of { x, z, r } (Amber Beacon r8, any tower light r5).
 */
export function phantomVisible(e, { viewMode = 'td', isNight = false, lights = [] } = {}) {
  if (!e.boss && e.type !== 'phantom') return true;
  if (viewMode === 'td') return true; // always visible in TD
  if (!isNight) return true; // day: the rule is a night rule
  for (const L of lights) {
    const dx = e.x - L.x;
    const dz = e.z - L.z;
    if (dx * dx + dz * dz <= L.r * L.r) return true;
  }
  return false;
}

/**
 * Scout's Eyes (§1.12 meta upgrade, cap 1): "Phantoms shimmer faintly even
 * unlit" — an unlit phantom in FPS at night reads as a faint spectral
 * outline instead of being fully invisible. A capability, not a stat stick:
 * inside Beacon light the phantom is FULLY visible and shootable as usual
 * (§4.5), and the shimmer only ever applies where the base rule hides it.
 * True = the skin renders the phantom faint (low opacity), not hidden.
 */
export function phantomShimmers(e, { viewMode = 'td', isNight = false, lights = [], scout = false } = {}) {
  if (!scout || e.boss || e.type !== 'phantom') return false;
  if (viewMode !== 'fps' || !isNight) return false; // TD sees them; day is no rule
  for (const L of lights) {
    const dx = e.x - L.x;
    const dz = e.z - L.z;
    if (dx * dx + dz * dz <= L.r * L.r) return false; // lit: no shimmer needed
  }
  return true;
}

// ---------------------------------------------------------------------------
// Per-type stepping
// ---------------------------------------------------------------------------

/** World position of a corridor-locked entity (centreline + lateral). */
function updateWorldPos(e, corridor) {
  const p = corridor.positionAt(e.dist);
  const nx = -p.dirZ;
  const nz = p.dirX;
  e.x = p.x + nx * e.lateral;
  e.z = p.z + nz * e.lateral;
  e.dirX = p.dirX;
  e.dirZ = p.dirZ;
}

function checkLeak(e, corridor) {
  if (e.dist >= corridor.lengthM) {
    e.dist = corridor.lengthM;
    e.leaked = true;
  }
}

function chewDpsOf(e) {
  const beh = BEHAVIORS[e.type];
  return beh.smashDps ?? beh.chewDps ?? 0;
}

/** Ground walkers: Creepling, Boulder, Carapace, Spore, Blob, Mole, Skitter, Phantom. */
function stepWalker(e, dt, ctx) {
  const { corridor, world } = ctx;
  const beh = BEHAVIORS[e.type];

  // Mole burrow trigger: 30 % of the road walk (§4.5 signature).
  if (
    e.type === 'mole' &&
    !e.hasBurrowed &&
    e.state === 'walk' &&
    e.dist >= corridor.lengthM * beh.burrowAtProgress
  ) {
    e.state = 'burrow';
    e.stateT = 0;
    e.targetable = false; // "untargetable 6 s"
    e.hasBurrowed = true;
  }

  if (e.state === 'burrow') {
    // Underground: untargetable, passes UNDER Barricades, zero interaction.
    e.stateT += dt;
    e.dist += effectiveSpeed(e) * dt;
    if (e.stateT >= beh.burrowS) {
      e.state = 'walk';
      e.targetable = true;
      e.speedMul = beh.resurfaceSpeedMul; // "resurfaces +25 %"
    }
    updateWorldPos(e, corridor);
    checkLeak(e, corridor);
    return;
  }

  if (e.state === 'climb') {
    // Skitter hop over a Barricade: 1 s, the Barricade takes nothing.
    e.stateT += dt;
    e.dist += effectiveSpeed(e) * dt;
    if (e.stateT >= beh.climbS) {
      e.state = 'walk';
      e.passedBarricadeArc = e.climbTargetArc; // never re-trigger on it
      e.climbTargetArc = null;
    }
    updateWorldPos(e, corridor);
    checkLeak(e, corridor);
    return;
  }

  if (e.state === 'chew') {
    // Blocked by a Barricade: chew/smash it at the §4.5 dps until it breaks.
    const b = e.chewTarget;
    if (!b || b.hp <= 0 || b.broken) {
      e.state = 'walk';
      e.chewTarget = null;
    } else {
      world.damageBarricade(b, chewDpsOf(e) * dt, e, dt); // chewer+dt ride for the L3 spiked crown (§4.3)
      if (b.hp <= 0) {
        world.destroyBarricade(b);
        e.state = 'walk';
        e.chewTarget = null;
        e.passedBarricadeArc = b.arc;
      }
    }
    updateWorldPos(e, corridor);
    return; // chewing: no forward progress
  }

  // state === 'walk'
  // D68 (V3-E): the committed centerline is the DEFAULT — unless the route
  // ahead is broken on the live voxel map, in which case the router (a cached
  // walk grid invalidated by island.revision + A* to the rejoin tile) owns the
  // frame. With nothing obstructed this branch is one Set lookup and the
  // trace below is byte-identical to the pre-D68 walk.
  if (ctx.nav && REROUTABLE.has(e.type) && ctx.nav.drive(e, dt, ctx, effectiveSpeed(e))) {
    checkLeak(e, corridor);
    return;
  }

  e.dist += effectiveSpeed(e) * dt;
  updateWorldPos(e, corridor);

  const b = world.barricadeAhead(e, corridor);
  if (b) {
    if (e.type === 'skitter') {
      e.state = 'climb';
      e.stateT = 0;
      e.climbTargetArc = b.arc;
    } else if (e.type === 'mole' || e.type === 'phantom') {
      // Signature: burrows under / phases through — never stops, never chews.
    } else if (WALKER_BLOCKERS.has(e.type)) {
      e.state = 'chew';
      e.chewTarget = b;
    }
  }
  checkLeak(e, corridor);
}

/** Moth: free flight, straight gate→cottage, ignoring road & walls (§4.5). */
function stepMoth(e, dt, ctx) {
  const { world } = ctx;
  const beh = BEHAVIORS.moth;

  if (e.state === 'dive') {
    const t = e.diveTarget;
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (d <= beh.diveContactM) {
      world.damageTower(t, beh.diveDmg); // "dives nearest tower for 40"
      e.divedTowers.add(t.key); // one dive per tower, ever
      e.state = 'fly';
      e.diveTarget = null;
    } else {
      const s = effectiveSpeed(e) * dt;
      e.x += (dx / d) * s;
      e.z += (dz / d) * s;
      e.dirX = dx / d;
      e.dirZ = dz / d;
    }
    return;
  }

  // Fly state: dive check first (nearest tower within dive range), then the
  // straight run to the cottage. The road is irrelevant to a flyer.
  const tower = world.nearestTower(e.x, e.z, beh.diveRangeM);
  if (tower && !e.divedTowers.has(tower.key)) {
    e.state = 'dive';
    e.diveTarget = tower;
    return;
  }
  const goal = world.cottagePos;
  const dx = goal.x - e.x;
  const dz = goal.z - e.z;
  const d = Math.hypot(dx, dz);
  if (d <= beh.cottageReachM) {
    e.leaked = true; // reaches the cottage → siege leak (§4.5 siege 6)
    return;
  }
  const s = effectiveSpeed(e) * dt;
  e.x += (dx / d) * s;
  e.z += (dz / d) * s;
  e.dirX = dx / d;
  e.dirZ = dz / d;
}

/** Sapper: road-run until a structure is within 10 m, then off-road seek +
 *  detonation; with no tower within 10 m it beelines the cottage (§4.5). */
function stepSapper(e, dt, ctx) {
  const { corridor, world } = ctx;
  const beh = BEHAVIORS.sapper;

  if (e.state === 'seek') {
    const t = e.seekTarget;
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (d <= beh.detonateRadiusM) {
      // Detonate: r1.5, 80 tower dmg. Suicide — no bounty, no cottage leak.
      world.damageTower(t, beh.detonateDmg);
      e.detonated = true;
      e.dead = true;
      return;
    }
    const s = effectiveSpeed(e) * dt;
    e.x += (dx / d) * s;
    e.z += (dz / d) * s;
    e.dirX = dx / d;
    e.dirZ = dz / d;
    return;
  }

  // Walk the road, scanning for the nearest structure within the seek radius.
  // D68: the road run reroutes like every other ground unit (the off-road
  // 'seek' above is the Sapper's own signature and stays straight-line).
  if (ctx.nav && ctx.nav.drive(e, dt, ctx, effectiveSpeed(e))) {
    checkLeak(e, corridor);
    return;
  }
  e.dist += effectiveSpeed(e) * dt;
  updateWorldPos(e, corridor);
  const tower = world.nearestTower(e.x, e.z, beh.seekRadiusM);
  if (tower) {
    e.state = 'seek';
    e.seekTarget = tower;
    return;
  }
  checkLeak(e, corridor); // no tower within 10 m → cottage siege at the end
}

/** Boss: P5 marches the fixed corridor with its published stats. The §4.6
 *  mechanics are tower interactions (P6); a boss stalled by a Barricade
 *  would freeze the wave-end law, so in P5 bosses pass Barricades. */
function stepBoss(e, dt, ctx) {
  const { corridor } = ctx;
  // D68 (V3-E): bosses are ground units too — a blocked road detours them.
  if (ctx.nav && ctx.nav.drive(e, dt, ctx, effectiveSpeed(e))) {
    checkLeak(e, corridor);
    return;
  }
  e.dist += effectiveSpeed(e) * dt;
  updateWorldPos(e, corridor);
  checkLeak(e, corridor);
}

/**
 * Advance one enemy by dt seconds. ctx = { corridor, world, enemies }:
 *   world.barricadeAhead(e, corridor) → blocking Barricade | null
 *   world.damageBarricade(b, dmg) / world.destroyBarricade(b)
 *   world.nearestTower(x, z, maxDist) → { key, x, z, rec } | null
 *   world.damageTower(target, dmg)
 *   world.cottagePos → { x, z }
 * Terminal flags for the director: e.dead (killed/detonated), e.leaked.
 */
export function stepEnemy(e, dt, ctx) {
  if (e.dead || !(dt > 0)) return;
  // Frost L3 freeze (§4.3): frozen solid — no move, no chew, no attack.
  // The burn keeps ticking (towers/combat.js); the slow timer decays here.
  if (e.freezeT > 0) {
    e.freezeT -= dt;
    if (e.freezeT <= 0) e.freezeT = 0;
    return;
  }
  if (e.slowT > 0) {
    e.slowT -= dt;
    if (e.slowT <= 0) {
      e.slowT = 0;
      e.slowPct = 0; // chill expired (§4.5 slow law)
    }
  }
  if (e.boss) return stepBoss(e, dt, ctx);
  if (e.type === 'moth') return stepMoth(e, dt, ctx);
  if (e.type === 'sapper') return stepSapper(e, dt, ctx);
  return stepWalker(e, dt, ctx);
}