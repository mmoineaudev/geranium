// GERANIUM — constants contract (SPEC.html §4.1, v1.0).
//
// §4.1: "Every number below is a frozen export of src/constants.js,
// importable in plain Node with zero three.js import. Gate G1 recomputes
// the §4.2 wave table from these constants and diffs it cell-by-cell —
// the document and the code cannot drift."
//
// Rules for this file:
//   - plain ES module: no imports at all (no three.js, no DOM, no Node APIs)
//   - every data export is frozen; laws are pure functions of n
//   - §4.2 table math runs on exact integers (roundDiv) so the published
//     rows recompute bit-exactly — half-up rounding at the .5 boundaries
//     (e.g. wave 18 boss HP 7 411.5 → 7 412); the float laws below mirror
//     the same §4.1 formulas for gameplay code.
//   - any value change lands in the same commit as the §4.1 spec edit
//     (§2.4 house rule). Amber = proposed provenance, revisable by ruling.

// --------------------------------------------------------------------------
// Island & world (§4.1, §4.8)
// --------------------------------------------------------------------------

export const ISLAND_GRID = 384; // §4.1: 384 × 384 voxels, 1 voxel = 1 m (D3)
export const VOXEL_SIZE_M = 1; // 1 voxel = 1 m (§4.8)
export const SEA_LEVEL_Y = 0; // §4.8: sea level y = 0
export const TERRAIN_MIN_Y = 1; // §4.8: terrain y ∈ [1, 24]
export const TERRAIN_MAX_Y = 24;
export const CHUNK_SIZE = 32; // §4.1: 32 × 32-voxel chunks → 144 chunks (G2)
export const CHUNKS_PER_AXIS = ISLAND_GRID / CHUNK_SIZE; // 12
export const CHUNK_COUNT = CHUNKS_PER_AXIS * CHUNKS_PER_AXIS; // 144
export const CORRIDOR_LENGTH_M = 320; // §4.1: ≈320 m gate→cottage (D8) <amber>
export const CORRIDOR_WIDTH_TILES = 3; // §4.8: corridor 3 tiles wide (D8)

// --------------------------------------------------------------------------
// Wave laws (§4.1, D18) — float forms, the §4.1 formulas as written
// --------------------------------------------------------------------------

export const WAVE_BASE_COUNT = 8; // C(n) = min(8 + 2(n−1), 60)
export const WAVE_COUNT_STEP = 2;
export const COUNT_CAP = 60; // caps at 60 on wave 27 (D18)
export const COUNT_CAP_WAVE = 27; // first wave reaching COUNT_CAP
export const HP_SLOPE = 0.3; // M(n) = 1 + 0.30(n−1), linear, uncapped (D18)
export const SIEGE_SLOPE = 0.12; // Dg(n) = 1 + 0.12(n−1) (D18)
export const SIEGE_CAP_PER_ENEMY = 40; // leak damage cap, per enemy (D18)
export const BOUNTY_SLOPE = 0.02; // Mb(n) = 1 + 0.02(n−1) (D18)
export const SPAWN_WINDOW_BASE_S = 20; // W(n) = min(20 + 2n, 80) s <amber>
export const SPAWN_WINDOW_PER_WAVE_S = 2;
export const SPAWN_WINDOW_CAP_S = 80;
export const UNLOCK_EVERY_WAVES = 2; // §4.2: one enemy type joins every 2 waves

export function waveCount(n) {
  return Math.min(WAVE_BASE_COUNT + WAVE_COUNT_STEP * (n - 1), COUNT_CAP);
}

export function hpMultiplier(n) {
  return 1 + HP_SLOPE * (n - 1);
}

export function siegeMultiplier(n) {
  return 1 + SIEGE_SLOPE * (n - 1);
}

export function bountyMultiplier(n) {
  return 1 + BOUNTY_SLOPE * (n - 1);
}

export function spawnWindow(n) {
  return Math.min(
    SPAWN_WINDOW_BASE_S + SPAWN_WINDOW_PER_WAVE_S * n,
    SPAWN_WINDOW_CAP_S,
  );
}

// --------------------------------------------------------------------------
// Boss cycle (§4.1, D4, D18/D19)
// --------------------------------------------------------------------------

export const BOSS_EVERY_WAVES = 3; // §4.1: every 3rd wave (D4)
export const BOSS_ORDER = Object.freeze([
  'warden',
  'brood_mother',
  'tunnel_king',
  'frost_revenant',
  'geranium',
]); // §4.6 order, repeating (mod 5)
export const BOSS_CYCLE_STEP = 0.35; // §4.1: 1 + 0.35⌊k/5⌋ on HP and bounty
export const BOSS_REGULAR_FRACTION = 0.5; // §4.1: boss waves carry ⌊C(n)/2⌋ regulars (D4)

export function isBossWave(n) {
  return n % BOSS_EVERY_WAVES === 0;
}

/** k = ⌊n/3⌋ − 1 for boss waves, else null (§4.1 boss cadence). */
export function bossCycleIndex(n) {
  if (!isBossWave(n)) return null;
  return Math.floor(n / BOSS_EVERY_WAVES) - 1;
}

/** Cycle multiplier for boss-cycle index k: 1 + 0.35⌊k/5⌋ (§4.1). */
export function bossCycleMultiplier(k) {
  return 1 + BOSS_CYCLE_STEP * Math.floor(k / BOSS_ORDER.length);
}

/** { name, cycle (c1, c2, …), cycleIndex } for boss waves, else null. */
export function bossForWave(n) {
  const k = bossCycleIndex(n);
  if (k === null) return null;
  return Object.freeze({
    name: BOSS_ORDER[k % BOSS_ORDER.length],
    cycle: Math.floor(k / BOSS_ORDER.length) + 1,
    cycleIndex: k,
  });
}

// --------------------------------------------------------------------------
// Catalogs — base stats at wave 1 (§4.5 enemies, §4.6 bosses)
// --------------------------------------------------------------------------

export const ENEMIES = Object.freeze({
  creepling: Object.freeze({ unlock: 1, hp: 30, bounty: 4, siege: 5, speed: 2.2 }),
  skitter: Object.freeze({ unlock: 3, hp: 18, bounty: 5, siege: 3, speed: 3.4 }),
  boulder: Object.freeze({ unlock: 5, hp: 140, bounty: 12, siege: 20, speed: 1.4 }),
  moth: Object.freeze({ unlock: 7, hp: 26, bounty: 8, siege: 6, speed: 2.8 }),
  mole: Object.freeze({ unlock: 9, hp: 45, bounty: 9, siege: 8, speed: 2.0 }),
  carapace: Object.freeze({ unlock: 11, hp: 80, bounty: 14, siege: 12, speed: 1.6 }),
  spore: Object.freeze({ unlock: 13, hp: 40, bounty: 12, siege: 7, speed: 1.8 }),
  blob: Object.freeze({ unlock: 15, hp: 55, bounty: 6, siege: 6, speed: 2.0 }),
  sapper: Object.freeze({ unlock: 17, hp: 25, bounty: 10, siege: 15, speed: 3.8 }),
  phantom: Object.freeze({ unlock: 19, hp: 35, bounty: 11, siege: 8, speed: 2.4 }),
});

/** Enemy ids in unlock order — the round-robin distribution order (§4.2). */
export const ENEMY_ORDER = Object.freeze(Object.keys(ENEMIES));

export const BOSSES = Object.freeze({
  warden: Object.freeze({ hp: 900, bounty: 90, siege: 20, speed: 1.2 }),
  brood_mother: Object.freeze({ hp: 700, bounty: 80, siege: 12, speed: 2.0 }),
  tunnel_king: Object.freeze({ hp: 800, bounty: 85, siege: 15, speed: 1.8 }),
  frost_revenant: Object.freeze({ hp: 750, bounty: 85, siege: 12, speed: 1.6 }),
  geranium: Object.freeze({ hp: 1400, bounty: 150, siege: 15, speed: 1.0 }),
});

// --------------------------------------------------------------------------
// Wave-table math (§4.2) — exact integer evaluation of the §4.1 laws
// --------------------------------------------------------------------------

/** Round half-up of num/den for positive integers (the published table's
 * rounding: 7 411.5 → 7 412). Exact: numerators here stay far below 2^53. */
function roundDiv(num, den) {
  return Math.floor((2 * num + den) / (2 * den));
}

/** M(n) × 100 as an integer. */
function hpMulNum(n) {
  return 100 + Math.round(HP_SLOPE * 100) * (n - 1);
}

/** Dg(n) × 100 as an integer. */
function siegeMulNum(n) {
  return 100 + Math.round(SIEGE_SLOPE * 100) * (n - 1);
}

/** Boss-cycle multiplier × 100 for cycle index k, as an integer. */
function cycleMulNum(k) {
  return 100 + Math.round(BOSS_CYCLE_STEP * 100) * Math.floor(k / BOSS_ORDER.length);
}

/** Regulars in wave n: ⌊C(n)/2⌋ on boss waves, else C(n) (§4.1, D4). */
export function waveRegularCount(n) {
  const c = waveCount(n);
  return isBossWave(n) ? Math.floor(c * BOSS_REGULAR_FRACTION) : c;
}

/**
 * Round-robin composition across unlocked types (§4.2): each unlocked type
 * gets ⌊R/T⌋; the R mod T remainder goes to the earliest-unlocked types.
 * Returns a frozen { enemyId: count } in unlock order.
 */
export function waveComposition(n) {
  const unlocked = ENEMY_ORDER.filter((t) => ENEMIES[t].unlock <= n);
  const total = waveRegularCount(n);
  const counts = {};
  const base = Math.floor(total / unlocked.length);
  let rem = total % unlocked.length;
  for (const t of unlocked) {
    counts[t] = base + (rem-- > 0 ? 1 : 0);
  }
  return Object.freeze(counts);
}

/** Scaled boss HP for wave n (exact), 0 on non-boss waves (§4.2, §4.6). */
export function bossWaveHp(n) {
  const b = bossForWave(n);
  if (!b) return 0;
  return roundDiv(BOSSES[b.name].hp * hpMulNum(n) * cycleMulNum(b.cycleIndex), 10000);
}

/** EHP = Σ(regular HP × M(n)) + boss HP (§4.2), exact half-up rounding. */
export function waveEHP(n) {
  let baseHp = 0;
  const comp = waveComposition(n);
  for (const [t, c] of Object.entries(comp)) baseHp += c * ENEMIES[t].hp;
  let ehp = roundDiv(baseHp * hpMulNum(n), 100);
  if (isBossWave(n)) ehp += bossWaveHp(n);
  return ehp;
}

/** Creepling leak damage for wave n: base siege 5 × Dg(n), cap 40 (§4.2). */
export function leakDamage(n) {
  return Math.min(
    roundDiv(ENEMIES.creepling.siege * siegeMulNum(n), 100),
    SIEGE_CAP_PER_ENEMY,
  );
}

/** One published §4.2 row, ready to diff against the document. */
export function waveRow(n) {
  const boss = bossForWave(n);
  const comp = waveComposition(n);
  const composition = Object.freeze(
    Object.fromEntries(
      ENEMY_ORDER.filter((t) => comp[t] > 0).map((t) => [t, comp[t]]),
    ),
  );
  return Object.freeze({
    n,
    phase: isBossWave(n) ? 'BOSS' : '',
    regulars: waveRegularCount(n),
    composition,
    boss: boss ? boss.name : null,
    bossCycle: boss ? boss.cycle : null,
    bossHp: boss ? bossWaveHp(n) : null,
    ehp: waveEHP(n),
    leak: leakDamage(n),
  });
}

// --------------------------------------------------------------------------
// Economy (§4.1, §4.7, §1.11)
// --------------------------------------------------------------------------

export const DAY_LENGTH_S = 240; // §4.1: day ≈ 4 min, or until bell/Enter (D12)
export const DUSK_LENGTH_S = 60; // §4.1: dusk window (D12) <amber>
export const COTTAGE_HP = 100; // §4.1: no base-game repair <amber>
export const START_COINS = 50; // §4.1 <amber>
export const ONE_TIME_ROCK_PAYOUT = 90; // §4.1 note: "+≈90 one-time rock payout" <amber>
export const DAY_INCOME_MIN = 90; // §4.1: 90–160 coins typical sweep (G9 band)
export const DAY_INCOME_MAX = 160;
export const SEEDS_PER_WAVE = 10; // §4.1: waves × 10 + coins // 100 <amber>
export const SEEDS_COIN_DIVISOR = 100;
export const TOWER_REBUILD_FRACTION = 0.5; // §4.1: 50 % of base cost (D14) <amber>
export const CLEAR_T_S = 75; // §4.1: wave EHP must die within this
export const COVERAGE = 0.35; // §4.1: share of placed DPS effectively engaged
export const BOLT_L1_DPS = 44; // §4.1 baseline: Bolt Turret L1
export const BOLT_L1_COST = 120;
export const DPS_PER_COIN = BOLT_L1_DPS / BOLT_L1_COST; // §4.1: ≈ 0.367
export const RATIO_BAND_MIN = 1.2; // §4.1: coverage-folded availDPS/reqDPS band
export const RATIO_BAND_MAX = 6.0;
// §4.7 daily pickups (adopted counts, D21)
export const STASH_COUNT = 10;
export const STASH_COIN_MIN = 5;
export const STASH_COIN_MAX = 40;
export const ROCK_COUNT = 8;
export const ROCK_PAYOUT_MIN = 15;
export const ROCK_PAYOUT_MAX = 40;
export const BUFF_PICKUP_MIN = 3;
export const BUFF_PICKUP_MAX = 5;
export const BEACON_DAWN_INCOME = 8; // §1.6/§1.11: +8 coins at every dawn

// --------------------------------------------------------------------------
// Tower kit (§4.3 catalog, §1.5/§1.6 palette — added at P4; G6 diffs the
// table cell-by-cell against §4.3, doc↔code drift alarm, G1/G5 style)
//
// D13: NO tower cap exists — the economy is the only limit. No cap field may
// ever be exported here or enforced in src/build/; G6 scans for one.
// --------------------------------------------------------------------------

/** Palette slots 1–7 = §1.6 play order = keys 1–7 (§1.2). */
export const TOWER_ORDER = Object.freeze([
  'frost_spire',
  'bolt_turret',
  'mortar',
  'arc_coil',
  'barricade',
  'amber_beacon',
  'ember_vent',
]);

/**
 * §4.3 tower catalog: per-level costs and HP.
 * costs[0] = placement (L1); costs[1]/costs[2] = the incremental hammer cost
 * of upgrading L1→L2 / L2→L3 (§4.3: ≈1.7× base at L2, ≈2.8× base at L3).
 * road: true = one of the D8 pair placeable on road tiles (exactly these
 * two — meta.roadPlaceable, G3/G6-checked). hp per level (D14: all towers
 * have HP; rebuild = TOWER_REBUILD_FRACTION × base cost, lands with P8).
 */
export const TOWERS = Object.freeze({
  frost_spire: Object.freeze({
    slot: 1, name: 'Frost Spire', road: false,
    costs: Object.freeze([60, 100, 170]),
    hp: Object.freeze([150, 250, 400]),
  }),
  bolt_turret: Object.freeze({
    slot: 2, name: 'Bolt Turret', road: false,
    costs: Object.freeze([120, 200, 340]),
    hp: Object.freeze([150, 250, 400]),
  }),
  mortar: Object.freeze({
    slot: 3, name: 'Mortar', road: false,
    costs: Object.freeze([160, 260, 440]),
    hp: Object.freeze([150, 250, 400]),
  }),
  arc_coil: Object.freeze({
    slot: 4, name: 'Arc Coil', road: false,
    costs: Object.freeze([100, 170, 290]),
    hp: Object.freeze([110, 165, 240]),
  }),
  barricade: Object.freeze({
    slot: 5, name: 'Barricade', road: true,
    costs: Object.freeze([25, 40, 65]),
    hp: Object.freeze([200, 350, 550]),
  }),
  amber_beacon: Object.freeze({
    slot: 6, name: 'Amber Beacon', road: false,
    costs: Object.freeze([90, 150, 250]),
    hp: Object.freeze([150, 250, 400]),
  }),
  ember_vent: Object.freeze({
    slot: 7, name: 'Ember Vent', road: true,
    costs: Object.freeze([70, 120, 200]),
    hp: Object.freeze([80, 120, 180]),
  }),
});

export const HAMMER_MAX_LEVEL = 3; // §1.5: hammer upgrades L1→L2→L3
export const BUILD_SNAP_M = 1; // §1.5: ghost snaps to the 1 m grid
/**
 * Build slope law — the committed slopeLaw "maxdh<=1" (island.json meta),
 * the integer-column discretization of §4.8 "slope ≤ 30°": a 1 m step is the
 * maximum climb, a 2 m+ face between adjacent columns is a cliff (same law
 * tools/gen-island.mjs baked into the buildable mask; the builder re-checks
 * it from the height field so the ghost never trusts a single array).
 */
export const BUILD_SLOPE_MAX_STEP = 1;

// --------------------------------------------------------------------------
// Perf budgets (§4.1, §3.3 — G10)
// --------------------------------------------------------------------------

export const P99_FRAME_BUDGET_MS = 16.7; // p99 ≤ 16.7 ms @1080p on the target iGPU
export const DRAW_CALL_BUDGET = 260;
export const NIGHT_LIGHT_BUDGET = 12;
export const DPR_CAP = 1.5;
export const FRAME_DELTA_CAP_S = 0.1; // a stalled tab must not integrate a huge step

// --------------------------------------------------------------------------
// Movement — FPS controller (§4.1, added at P0; G4 asserts these laws)
// Amber-proposed values; revisable by future ruling.
// --------------------------------------------------------------------------

export const WALK_SPEED_MPS = 4.0; // walk speed <amber>
export const SPRINT_SPEED_MPS = 6.0; // sprint speed (Shift) <amber>
export const JUMP_VELOCITY_MPS = 5.0; // jump v₀; apex = v₀²/2g (G4) <amber>
export const MOVE_ACCEL_MPS2 = 40; // acceleration while input is held <amber>
export const MOVE_FRICTION_MPS2 = 12; // coast deceleration with no input <amber>
export const GRAVITY_MPS2 = 9.8; // jump/fall gravity; apex = v₀²/2g (G4) <amber> — added at P2 (§4.1 updated in the same commit)