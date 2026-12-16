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
export const TERRAIN_MIN_Y = 1; // §4.8: terrain y ∈ [1, 32] (v3 D67 relief band)
// V3-A (D67 "more relief, more variation in elevation"): the terrain ceiling
// rises 24 → 32 m. The §4.8 law line still publishes [1, 24] — the worker's
// proposed ceiling rides the owner render gate (D67 (a): "the worker proposes
// the new ceiling"); this constant + the committed island carry the proposal.
export const TERRAIN_MAX_Y = 32;
export const CHUNK_SIZE = 32; // §4.1: 32 × 32-voxel chunks → 144 chunks (G2)
export const CHUNKS_PER_AXIS = ISLAND_GRID / CHUNK_SIZE; // 12
export const CHUNK_COUNT = CHUNKS_PER_AXIS * CHUNKS_PER_AXIS; // 144
// §4.1 Corridor row (D72 as built): ≈813 m gate→cottage full-penetration
// route, sinuosity 2.612× straight — V3-A v3 rework (D67/D72): 813.1 m
// authored / 881.1 m staircase walk, 30 waypoints, turn law v3 as built
// 8 sharp (74–89°) + 11 moderate (32–66°) = 19 counted turns, coverage
// 27.2 %, as-built relief bands 24/19/13/6 m + 32 m terrain ceiling.
// Supersedes the V2-A 752.1 m geometry (D29's 1063 m before it); the D26/D29
// floors stand. G2 pins |meta.corridorLengthM − this| ≤ 10 % (813.1 vs 813).
export const CORRIDOR_LENGTH_M = 813;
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

// D30 (owner order 2026-12-12): every coin income source ×1.2, rounded to
// the nearest integer at source. Mb(n) slope and all costs UNCHANGED — coins
// only. Old → new: 4→5 5→6 12→14 8→10 9→11 14→17 12→14 6→7 10→12 11→13.
export const ENEMIES = Object.freeze({
  creepling: Object.freeze({ unlock: 1, hp: 30, bounty: 5, siege: 5, speed: 2.2 }),
  skitter: Object.freeze({ unlock: 3, hp: 18, bounty: 6, siege: 3, speed: 3.4 }),
  boulder: Object.freeze({ unlock: 5, hp: 140, bounty: 14, siege: 20, speed: 1.4 }),
  moth: Object.freeze({ unlock: 7, hp: 26, bounty: 10, siege: 6, speed: 2.8 }),
  mole: Object.freeze({ unlock: 9, hp: 45, bounty: 11, siege: 8, speed: 2.0 }),
  carapace: Object.freeze({ unlock: 11, hp: 80, bounty: 17, siege: 12, speed: 1.6 }),
  spore: Object.freeze({ unlock: 13, hp: 40, bounty: 14, siege: 7, speed: 1.8 }),
  blob: Object.freeze({ unlock: 15, hp: 55, bounty: 7, siege: 6, speed: 2.0 }),
  sapper: Object.freeze({ unlock: 17, hp: 25, bounty: 12, siege: 15, speed: 3.8 }),
  phantom: Object.freeze({ unlock: 19, hp: 35, bounty: 13, siege: 8, speed: 2.4 }),
});

/** Enemy ids in unlock order — the round-robin distribution order (§4.2). */
export const ENEMY_ORDER = Object.freeze(Object.keys(ENEMIES));

// D30: boss bounties ×1.2 (90→108 80→96 85→102 85→102 150→180); HP/siege/speed unchanged.
export const BOSSES = Object.freeze({
  warden: Object.freeze({ hp: 900, bounty: 108, siege: 20, speed: 1.2 }),
  brood_mother: Object.freeze({ hp: 700, bounty: 96, siege: 12, speed: 2.0 }),
  tunnel_king: Object.freeze({ hp: 800, bounty: 102, siege: 15, speed: 1.8 }),
  frost_revenant: Object.freeze({ hp: 750, bounty: 102, siege: 12, speed: 1.6 }),
  geranium: Object.freeze({ hp: 1400, bounty: 180, siege: 15, speed: 1.0 }),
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

export const DAY_LENGTH_S = 240; // §4.1: day ≈ 4 min, or until bell/Enter (D12); D53: STAYS 240 (owner: "let's keep 240")
export const IDLE_TRIGGER_S = 120; // §4.1/D53: the SEPARATE idle auto-trigger — 120 s with no wave activity during the DAY phase ends the cycle on its own (the normal 60 s dusk still runs; the bell stays the ceiling, the idle timer the floor)
export const DUSK_LENGTH_S = 60; // §4.1: dusk window (D12) <amber>
export const COTTAGE_HP = 100; // §4.1: no base-game repair <amber>
export const START_COINS = 200; // §4.1 <amber> — NOT income: the starting grant, D40: 50 → 200 (owner: "approve the start at 200 coin"; ×4)
export const ONE_TIME_ROCK_PAYOUT = 108; // §4.1 note: "+≈108 one-time rock payout" (D30: 90 ×1.2) <amber>
export const DAY_INCOME_MIN = 599; // §4.1: 599–1066 coins typical sweep (D39 re-derivation: stash ×10; D30: 108–192; G9 band)
export const DAY_INCOME_MAX = 1066; // D39 re-derivation (was 192, D30: 160 ×1.2)
export const SEEDS_PER_WAVE = 10; // §4.1: waves × 10 + coins // 100 <amber>
export const SEEDS_COIN_DIVISOR = 100;
export const TOWER_REBUILD_FRACTION = 0.5; // §4.1: 50 % of base cost (D14) <amber>
export const CLEAR_T_S = 75; // §4.1: wave EHP must die within this
export const COVERAGE = 0.35; // §4.1: share of placed DPS effectively engaged
export const BOLT_L1_DPS = 44; // §4.1 baseline: Bolt Turret L1
export const BOLT_L1_COST = 120;
export const DPS_PER_COIN = BOLT_L1_DPS / BOLT_L1_COST; // §4.1: ≈ 0.367
export const RATIO_BAND_MIN = 1.2; // §4.1: coverage-folded availDPS/reqDPS band
export const RATIO_BAND_MAX = 6.8; // D30: 6.0 → 6.8 — cumCoins ×1.2 scales every ratio (owner order)
// §4.7 daily pickups (adopted counts, D21; D30 values ×1.2, integer-rounded; D39: stashes ×10)
export const STASH_COUNT = 10;
export const STASH_COIN_MIN = 60; // D39: 6 → 60 (owner order: chest money ×10; D30: 5 → 6)
export const STASH_COIN_MAX = 480; // D39: 48 → 480 (owner order: chest money ×10; D30: 40 → 48)
export const ROCK_COUNT = 8;
export const ROCK_PAYOUT_MIN = 18; // D30: 15 → 18
export const ROCK_PAYOUT_MAX = 48; // D30: 40 → 48
export const BUFF_PICKUP_MIN = 3;
export const BUFF_PICKUP_MAX = 5;
export const BEACON_DAWN_INCOME = 10; // §1.6/§1.11: +10 coins at every dawn (D30: 8 ×1.2 = 9.6 → 10)

// --------------------------------------------------------------------------
// Weapon kit (§4.4 catalog, §1.7, D10/D15 — added at P7; G8 diffs the table
// cell-by-cell against §4.4 parsed live from SPEC.html, doc↔code drift alarm)
//
// Upgrade law (§4.4/§1.11, D57): "+50 % damage per level (L2, L3), cottage
// only" — additive on base: L2 ×1.50, L3 ×2.00 (was +25 %/level at D21;
// owner: "multiply by 2 the damage improvement per weapon upgrade"). Base
// damage UNCHANGED pending the owner's re-test. Pip has no upgrade row (§4.4 "—").
// Ammo (D15; D56): reload draws from the reserve; resupply at the cottage
// costs coins per round (§4.4 "Ammo ¢/rnd") — D56 halved the per-round
// prices, rounded half-up to integers: Chatter 1 · Thumper 2 · Longlook 3 ·
// Geranium 13 (the cheapest price cannot halve under the integer rule);
// the reserve cap bounds the sink.
// Pip's reserve is infinite (§1.7) — reserveCap Infinity, no resupply cost.
// --------------------------------------------------------------------------

// --------------------------------------------------------------------------
// D64/D65/D66 (V3-D) — the pickaxe cluster's laws. Every number a flagged
// default (S1/S2/S3/S4) depends on lives here, so the owner's veto is a
// one-line constant change and every reader (weapons core, pickaxe core,
// gates, probes, HUD) agrees.
// --------------------------------------------------------------------------

/** S1 (flagged default): melee damage per swing on an enemy in reach.
 *  Owner veto of S1 ⇒ 0 (a pure tool, zero enemy damage) — nothing else moves. */
export const PICKAXE_DMG = 14;
/** Swings per second (one swing = one hit on the aimed world target). */
export const PICKAXE_RATE = 1.2;
/** Swing reach: the melee/enemy hit radius AND the mining reach (m). */
export const PICKAXE_REACH_M = 2.6;

/** D64: five pickaxe hits fell a tree; the player is credited +50 coins once. */
export const TREE_FELL_HITS = 5;
export const TREE_FELL_COINS = 50;

/** D65: three pickaxe hits break one 1 m ground cube; the cube is stored. */
export const VOXEL_BREAK_HITS = 3;
/** D66: mining a PLACED cube returns it to the inventory (same 3-hit law). */
export const CUBE_MINE_HITS = 3;

/** D66: placed building cubes — 1 m grid snap, purple, self-lit (S4). */
export const CUBE_SIZE_M = 1;
export const CUBE_HEX = 0xb026ff; // §4.9 accent family — the geranium violet
export const CUBE_EMISSIVE_MUL = 1.55; // > 1 on the HDR target → bloom halo, still ZERO PointLights (S4)
export const CUBE_MAX_PLACED = 512; // instanced-mesh capacity (one draw call, G10)
/** D66: the cube's player-collision material id (never a terrain material). */
export const CUBE_MAT_ID = 8;

/** S2/S3 (flagged defaults): every land voxel above water is mineable —
 *  path tiles INCLUDED (the OOB ruling bars BUILDING on the path, not mining);
 *  water / riverbed voxels are unmineable. */
export const VOXEL_MIN_MINEABLE_Y = 1; // y < 1 = sea/riverbed (below the water line)

// D64 (V3-D): the pickaxe is the SIXTH owned-weapon slot — a TOOL, not a
// purchased firearm: no purchase price, no ammo, owned from the first frame
// ("player should have a pickaxe as additional weapon"). It keeps the sixth
// position in the Q cycle so the D33 six-weapon grip-axis law (G5 [9]) covers
// it with the five guns. The §4.4 catalog row and the "five weapons" count
// references land with the S1 ruling; until then the tool's numbers live in
// the PICKAXE_* block above (owner veto of S1 = one line: PICKAXE_DMG = 0).
export const WEAPON_ORDER = Object.freeze(['pip', 'chatter', 'thumper', 'longlook', 'geranium', 'pickaxe']);

/** Weapons the shop never quotes (D64: the pickaxe is not for sale). */
export const TOOL_WEAPONS = Object.freeze(['pickaxe']);

/** §4.1 weapon-upgrade law: +50 % damage per level, additive (L2, L3) — D57. */
export const UPG_DMG_PER_LEVEL = 0.5;

/**
 * §4.4 weapon catalog. Dmg cells carry the published shapes:
 *   "12" single projectile · "8×9 pellets" = 8 pellets × 9 dmg (Thumper) ·
 *   "60 (×2 HS = 120)" + pierce/headshot (Longlook) ·
 *   "120 + 60 splash r3" (Geranium). upgCosts = the §4.4 "Upg L2 / L3" column
 *   (incremental cottage costs); null/[] = no upgrades (Pip).
 */
export const WEAPONS = Object.freeze({
  pip: Object.freeze({
    name: 'Pip', price: 0, // starter — "always in the pocket" (§1.7)
    dmg: 12, pellets: 1, rate: 3.5, dps: 42,
    mag: 12, reserveCap: Infinity, reloadS: 1.2,
    ammoCPerRound: null, upgCosts: null, // §4.4: "—" both columns
    spreadDeg: 0, // "accurate" (§1.7) — no cone
  }),
  chatter: Object.freeze({
    name: 'Chatter', price: 150,
    dmg: 7, pellets: 1, rate: 11, dps: 77,
    mag: 30, reserveCap: 150, reloadS: 1.8,
    ammoCPerRound: 1, upgCosts: Object.freeze([200, 350]),
    spreadDeg: 6, // "Chatter spread cone 6°" (§4.4 note)
  }),
  thumper: Object.freeze({
    name: 'Thumper', price: 220,
    dmg: 9, pellets: 8, rate: 1.1, dps: 79, // "8×9 pellets"; 79 = point-blank, all pellets (§4.4 *)
    mag: 6, reserveCap: 48, reloadS: 2.4,
    ammoCPerRound: 2, upgCosts: Object.freeze([280, 450]), // D56: 4 halved
    spreadDeg: 10, // "the spread cone (10°)" (§4.4 note)
    knockbackM: 4, // §1.7: "4 m knockback — can shove enemies off ledges"
  }),
  longlook: Object.freeze({
    name: 'Longlook', price: 300,
    dmg: 60, pellets: 1, rate: 0.8, dps: 48,
    mag: 5, reserveCap: 30, reloadS: 2.0,
    ammoCPerRound: 3, upgCosts: Object.freeze([380, 600]), // D56: 6 halved
    spreadDeg: 0, // marksman rifle — no cone
    headshotMul: 2, // "×2 headshot (120)" (§1.7)
    pierce: 2, // "pierces 2 bodies" — <amber> read: first body + 2 pierces = 3 max hits
    scopeX: 4, // "4× scope" (§4.4 note) — camera fov ÷ 4 while aimed
  }),
  geranium: Object.freeze({
    name: 'Geranium', price: 500,
    dmg: 120, pellets: 1, rate: 0.5, dps: 60,
    mag: 1, reserveCap: 12, reloadS: 3.0,
    ammoCPerRound: 13, upgCosts: Object.freeze([600, 900]), // D56: 25 halved → 12.5 → 13 half-up
    spreadDeg: 0,
    splashDmg: 60, splashR: 3, // "120 direct + 60 splash r3" (§4.4)
    selfKnockR: 3, // "inside 3 m your own blast knocks you back" (§4.4 note)
    selfKnockM: 2.5, // <amber> shove distance (D10: a shove, never damage)
  }),
  // D64 (V3-D): the pickaxe — the sixth owned slot, a TOOL (tool: true). No
  // price, no ammo (mag/reserve ∞: nothing to buy, nothing to reload — R is a
  // no-op), no upgrades (§4.4 "—" columns). One swing = one melee hit on the
  // aimed world target (tree / ground voxel / placed cube — player/pickaxe.js)
  // and — S1 flagged default — PICKAXE_DMG melee damage on an enemy in reach.
  // dps is the published S1 shape (dmg × rate) so the §4.4 DPS law covers the
  // melee path exactly like the guns (G8 [10b], reach 2.6 m at point-blank).
  pickaxe: Object.freeze({
    name: 'Pickaxe', price: 0, // D64: no purchase price — owned from frame 1
    dmg: PICKAXE_DMG, pellets: 1, rate: PICKAXE_RATE, dps: PICKAXE_DMG * PICKAXE_RATE, // S1 shape (dmg × rate)
    mag: Infinity, reserveCap: Infinity, reloadS: 0,
    ammoCPerRound: null, upgCosts: null, // §4.4 "—" both columns
    spreadDeg: 0,
    reachM: PICKAXE_REACH_M, // melee reach (S1): swings only land inside this
    tool: true, // D64: not a firearm (shop skips it, no scope, no knockback)
  }),
});

/**
 * §4.4/§4.1 hitbox + targeting laws (amber — the spec publishes no hitbox
 * sizes; G8 asserts them as written):
 *   regulars r 0.5 m / h 1.6 m, bosses r 1.3 m / h 2.8 m; the headshot band is
 *   the top 30 % of the hitbox (the §4.9 trim band — weak point made visible);
 *   effective range 100 m (island-scale, unpublished).
 */
export const WEAPON_HITBOX = Object.freeze({
  regularR: 0.5, regularH: 1.6,
  bossR: 1.3, bossH: 2.8,
  headBandFrac: 0.3,
  rangeM: 100,
});

/**
 * §4.7 buff table (adopted counts D21; D13 removed the concept's "+1 tower"
 * buff — G6 scans for it, G9 diffs the five rows against §4.7). `until` is
 * the published duration: 'dusk' (ends when dusk starts), 'nextDay' (Gold
 * Tooth — earnings on the following day), 'oneNight' (War Bloom — through the
 * coming night, ends at dawn), 'instant' (Extra Magazine).
 */
export const BUFFS = Object.freeze({
  swift_roots: Object.freeze({ name: 'Swift Roots', effect: 'move', mul: 1.10, until: 'dusk' }),
  fast_hands: Object.freeze({ name: 'Fast Hands', effect: 'reload', mul: 1.15, until: 'dusk' }),
  gold_tooth: Object.freeze({ name: 'Gold Tooth', effect: 'coins', mul: 1.25, until: 'nextDay' }),
  extra_magazine: Object.freeze({ name: 'Extra Magazine', effect: 'reserve', until: 'instant' }),
  war_bloom: Object.freeze({ name: 'War Bloom', effect: 'towerDmg', mul: 1.15, radiusM: 4, until: 'oneNight' }),
});

export const BUFF_ORDER = Object.freeze(Object.keys(BUFFS));

/**
 * §4.7 pickup interaction laws (amber — radii unpublished): stashes/buffs are
 * foraged by walking over them; rocks are mined with F (§4.7 "F to mine");
 * the cottage shop opens with F (§1.2 "F interact — cottage shop").
 */
export const PICKUP_COLLECT_R = 1.5;
export const ROCK_MINE_R = 2.5;
export const SHOP_INTERACT_R = 7;

/**
 * War Bloom center (amber): §4.7 "towers within 4 tiles +15 % damage" names no
 * center — the cottage is the only fixed landmark the night converges on, so
 * the aura radiates from it. G9 asserts the law as written here.
 */
export const WAR_BLOOM_CENTER = 'cottage';

// --------------------------------------------------------------------------
// Tower kit (§4.3 catalog, §1.5/§1.6 palette — added at P4; G6 diffs the
// table cell-by-cell against §4.3, doc↔code drift alarm, G1/G5 style)
//
// D13: NO tower cap exists — the economy is the only limit. No cap field may
// ever be exported here or enforced in src/build/; G6 scans for one.
// --------------------------------------------------------------------------

/**
 * Palette slots 1–10 = §1.6 play order = keys 1–0 (§1.2, D54/D55: ten slots —
 * the Ember Vent is REMOVED, the four v2 towers appended at 7–10).
 */
export const TOWER_ORDER = Object.freeze([
  'frost_spire',
  'bolt_turret',
  'mortar',
  'arc_coil',
  'barricade',
  'amber_beacon',
  'railgun',
  'firecannon',
  'doomcannon',
  'dartthrower',
]);

/**
 * §4.10 / D16: towerId → the B0 manifest model family. The manifest row id
 * is `tower_<family>_l<level>` (assets/MANIFEST.json, owned by the blender
 * profile); the loader resolves it read-only through the manifest — never a
 * hardcoded file list (§2.2). G12 validates every referenced artifact.
 */
export const TOWER_MODEL_FAMILY = Object.freeze({
  frost_spire: 'frost',
  bolt_turret: 'bolt',
  mortar: 'mortar',
  arc_coil: 'arc',
  barricade: 'barricade',
  amber_beacon: 'beacon',
  railgun: 'railgun',
  firecannon: 'firecannon',
  doomcannon: 'doomcannon',
  dartthrower: 'dartthrower',
});

/**
 * §4.3 tower catalog: per-level costs, HP and combat stats.
 * costs[0] = placement (L1); costs[1]/costs[2] = the incremental hammer cost
 * of upgrading L1→L2 / L2→L3 (§4.3: ≈1.7× base at L2, ≈2.8× base at L3).
 * road: true = placeable on road tiles (D55: exactly ONE — the Barricade;
 * the Ember Vent is removed, its burn role taken by the Fire Cannon —
 * meta.roadPlaceable, G3/G6-checked). hp per level (D14: all towers
 * have HP; rebuild = TOWER_REBUILD_FRACTION × base cost — P6/G8).
 * combat = the §4.3 Dmg/Rate/Range columns + the Special-column mechanics,
 * per level (null = the level has no such special). G8 diffs this against
 * §4.3 parsed live from SPEC.html (doc↔code drift alarm, G6/G7 style).
 */
export const TOWERS = Object.freeze({
  frost_spire: Object.freeze({
    slot: 1, name: 'Frost Spire', road: false,
    costs: Object.freeze([60, 100, 170]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: Object.freeze([6, 10, 16]),            // §4.3 Dmg
      rate: Object.freeze([1.0, 1.1, 1.2]),       // §4.3 Rate (shots/s)
      range: Object.freeze([7, 8, 9]),            // §4.3 Range (m)
      aoeR: 2,                                    // "AoE r2" — pulse hits all within 2 m of impact
      chill: Object.freeze([-0.40, -0.45, -0.50]),// "chill −40/−45/−50 % speed" (§4.5 slow law)
      freezeHits: Object.freeze([null, null, 5]), // L3: "5th hit freezes"
      freezeS: Object.freeze([null, null, 0.8]),  // "…0.8 s"
    }),
  }),
  bolt_turret: Object.freeze({
    slot: 2, name: 'Bolt Turret', road: false,
    costs: Object.freeze([120, 200, 340]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: Object.freeze([22, 34, 52]),
      rate: Object.freeze([2.0, 2.2, 2.4]),
      range: Object.freeze([14, 16, 18]),
      traverseDps: 90,        // "traverse 90°/s" — degrees per second on aim
      aimTolRad: 0.175,       // <amber> fire window ±10° (not published)
      tracerS: 0.15,          // §4.9 "visible tracer line 0.15 s"
    }),
  }),
  mortar: Object.freeze({
    slot: 3, name: 'Mortar', road: false,
    costs: Object.freeze([160, 260, 440]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: Object.freeze([30, 48, 75]),
      rate: Object.freeze([0.5, 0.55, 0.6]),
      range: Object.freeze([22, 24, 26]),
      splashR: Object.freeze([2.5, 2.5, 3]),  // "splash r2.5" / L3 "splash r3"
      minRange: 5,                             // "min range 5 m"
      arcS: 1.2,                               // "1.2 s shell arc"
      noFlyers: true,                          // "cannot hit flyers" (Moth)
    }),
  }),
  arc_coil: Object.freeze({
    slot: 4, name: 'Arc Coil', road: false,
    costs: Object.freeze([100, 170, 290]),
    hp: Object.freeze([110, 165, 240]),
    combat: Object.freeze({
      dmg: Object.freeze([12, 18, 26]),
      rate: Object.freeze([1.5, 1.6, 1.7]),
      range: Object.freeze([8, 8, 9]),
      chains: Object.freeze([4, 5, 6]),        // "chains 4/5/6 targets"
      jumpFalloff: 0.15,                       // "−15 %/jump"
      jumpM: 3.5,                              // <amber> chain jump radius (not published)
    }),
  }),
  barricade: Object.freeze({
    slot: 5, name: 'Barricade', road: true,
    costs: Object.freeze([25, 40, 65]),
    hp: Object.freeze([200, 350, 550]),
    combat: Object.freeze({
      dmg: null, rate: null, range: null,      // no attack — a chew-blocker
      repairFrac: 0.25,                        // "self-repairs 25 % max HP each dawn"
      spikeDps: Object.freeze([null, null, 4]),// L3 "spiked crown: chewers take 4 dps"
      climbOver: 'skitter',                    // "Skitters climb over" (types.js climb)
    }),
  }),
  amber_beacon: Object.freeze({
    slot: 6, name: 'Amber Beacon', road: false,
    costs: Object.freeze([90, 150, 250]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: null, rate: null,
      range: Object.freeze([6, 7, 8]),         // "aura 6/7/8 m"
      auraPct: Object.freeze([0.15, 0.20, 0.25]), // "+15/+20/+25 % tower damage"
      auraCap: 0.30,                           // "(stacks to +30 %)"
      dawnCoins: Object.freeze([10, 14, 19]), // "+10/+14/+19 coins/dawn" (D30: 8/12/16 ×1.2 → 10/14/19)
      revealR: Object.freeze([8, 9, 10]),      // "reveals Phantoms r8/9/10"
      lightR: Object.freeze([5, 6, 7]),        // "light r5/6/7"
    }),
  }),
  railgun: Object.freeze({
    slot: 7, name: 'Rail Gun', road: false,
    costs: Object.freeze([220, 340, 560]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: Object.freeze([80, 120, 180]),         // §4.3 Dmg
      rate: Object.freeze([0.35, 0.40, 0.45]),    // §4.3 Rate (shots/s)
      range: Object.freeze([30, 34, 38]),         // §4.3 Range (m) — the map's longest arm
      chargeS: 0.55, // <amber> the visible charge tell; it sits INSIDE the published 1/rate cycle
      beamS: 0.22,   // <amber> the hitscan beam's visual life (§4.9)
      hitscan: true, // §4.3 "single-target hitscan"
    }),
  }),
  firecannon: Object.freeze({
    slot: 8, name: 'Fire Cannon', road: false,
    costs: Object.freeze([110, 180, 300]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: Object.freeze([10, 15, 22]),           // §4.3 Dmg = IMPACT damage
      // §4.3's Dmg column for this tower is "10 + 6/s burn" (L2 "15 + 9/s
      // burn", L3 "22 + 13/s burn"): the second term is the burn dps cells.
      burnDps: Object.freeze([6, 9, 13]),
      rate: Object.freeze([0.8, 0.9, 1.0]),
      range: Object.freeze([6, 7, 8]),            // §4.3 short-range burn
      // §4.3 "burn 4/5/6 s persistent (ticks after exit), refresh-only, no
      // stack" — the burn is a per-enemy status: a second hit REFRESHES the
      // timer and REPLACES the dps, it never adds (G8 asserts both).
      burnS: Object.freeze([4, 5, 6]),
      shellS: 0.35, // <amber> the lobbed shell's flight (the §4.3 arc is a visual)
      // BURN VISIBILITY (owner law 2026-12-14: "the burn effect should be
      // visible"): the combat core emits a burn_flame event per burning
      // target at this cadence; fx.js renders the flames ON the target.
      flameIntervalS: 0.15,
    }),
  }),
  doomcannon: Object.freeze({
    slot: 9, name: 'Doom Cannon', road: false,
    costs: Object.freeze([260, 400, 650]),
    hp: Object.freeze([150, 250, 400]),
    combat: Object.freeze({
      dmg: Object.freeze([300, 450, 700]),        // §4.3 Dmg — the boss deleter
      rate: Object.freeze([0.15, 0.18, 0.20]),
      range: Object.freeze([26, 28, 30]),
      singleTarget: true, // §4.3 "single target, huge hit, very slow"
    }),
  }),
  dartthrower: Object.freeze({
    slot: 10, name: 'Dart Thrower', road: false,
    costs: Object.freeze([90, 150, 260]),
    hp: Object.freeze([110, 165, 240]),
    combat: Object.freeze({
      dmg: Object.freeze([10, 15, 22]),           // §4.3 Dmg (full damage per pierced enemy)
      rate: Object.freeze([1.4, 1.5, 1.6]),
      range: Object.freeze([12, 13, 14]),
      pierce: Object.freeze([3, 4, 5]),           // §4.3 "full-dmg cap 3/4/5"
      pierceM: 0.9, // <amber> the "lined-up" corridor radius around the dart line
    }),
  }),
});

// --------------------------------------------------------------------------
// §4.6 boss ↔ tower mechanics (P6). Bosses march per types.js; everything a
// boss does TO structures/towers lives in src/towers/combat.js, driven from
// the same combat core. Numbers verbatim from §4.6; amber = not published.
// --------------------------------------------------------------------------

export const BOSS_MECHANICS = Object.freeze({
  warden: Object.freeze({
    smashDmg: 200, smashR: 2, smashPeriodS: 3,   // "smash 200 dmg to towers/Barricades within 2 m every 3 s"
    spawnPeriodS: 10, spawnCount: 2, spawnType: 'boulder', // "spawns 2 Boulders every 10 s"
  }),
  brood_mother: Object.freeze({
    bombDmg: 60, bombR: 12, bombPeriodS: 6,      // <amber> dive-bomb range/cadence (only the 60 dmg is published)
    mothPeriodS: 12, mothCount: 3, mothType: 'moth', // "releases 3 Moths / 12 s"
  }),
  tunnel_king: Object.freeze({
    slamDmg: 100, slamR: 5, slamPeriodS: 6,      // "slam 100 tower dmg r5 / 6 s"
    burrowPeriodS: 12, burrowS: 3,               // <amber> cadence ("burrows" — no period published)
    resurfaceR: 6,                               // <amber> "resurfaces inside your last tower cluster"
  }),
  frost_revenant: Object.freeze({
    slowImmune: true,                            // "immune to slows"
    rateMul: 0.7, rateR: 8,                      // "chill aura −30 % tower fire rate r8"
  }),
  geranium: Object.freeze({
    petalTowerMul: 0.15,                         // "petals = weak points: towers 15 %"
    petalFpsMul: 1.0,                            // "FPS 100 %" (P7 weapon side; the fraction lives here)
    rootGrabS: 6.0, rootGrabCdS: 8.0,            // "root-grab disables 1 tower 6 s / 8 s"
    summonPeriodS: 12, summonCount: 3, summonType: 'creepling', // "summons 3 Creplings / 12 s"
    sporeDps: 5, sporeR: 3, sporePeriodS: 5, sporeS: 5,         // "spore cloud 5 dps r3 / 5 s"
    bloomHpFrac: 0.5, bloomSpeedMul: 1.5,        // "blooms at ≤ 50 % HP (speed +50 %)"
  }),
  /** <amber> summons only happen while a tower stands within this radius —
   *  trash summoned into an empty field serves no purpose and would desync
   *  the wave director's field counts for no play value. G8 asserts it. */
  summonTowerRadiusM: 12,
});

/** §4.5 slow law (types.js applySlow) — P6 tower chill feeds it. */
export const SLOW_CAP = 0.70;                    // strongest slow wins, cap −70 %
export const CHILL_S = 2.0;                      // <amber> frost chill duration (refreshes on hit)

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
// Meta — Seeds, the homestead catalog, localStorage (§1.11, §1.12, §4.11,
// D6/D21; added at P8. G9 diffs the catalog against §1.12 parsed live from
// SPEC.html — doc↔code drift alarm, the G6/G8 style.)
//
// Seeds are the meta currency: earned at run end = waves×10 + coins//100
// (§1.11/§1.12 — the formula lives in economy/meta.js, single implementation).
// The catalog is the ADOPTED baseline (D21, §5.4 O4): capabilities and
// conveniences, not stat sticks; linear costs; hard level caps (D6). Any
// change lands as a numbered ruling — the gate fails on drift.
// --------------------------------------------------------------------------

export const META_STORAGE_KEY = 'geranium.meta.v1'; // §4.11 key
export const META_SCHEMA_VERSION = 1; // §4.11 "schema": 1

/**
 * §4.11 upgrade state keys — the persisted shape:
 * { schema, seeds, upgrades: {purse, roots, hands, thumb, bell, scout},
 *   best: {wave, coins}, runs }
 */
export const META_ORDER = Object.freeze(['purse', 'roots', 'hands', 'thumb', 'bell', 'scout']);

/**
 * §1.12 adopted catalog (D21). perLevel/costs are the published cells —
 * base starting coins 200 (D40); purse adds on top, L3 effective start 500:
 *   purse  +100 starting coins/level        cap 3   150 / 300 / 450
 *   roots  cottage self-repairs +5 HP/dawn  cap 2   250 / 500
 *   hands  placement 25 % / 50 % faster     cap 2   250 / 500
 *   thumb  towers cost 5 % / 10 % less      cap 2   300 / 600
 *   bell   dusk 60 s → 75 s / 90 s          cap 2   200 / 400
 *   scout  Phantoms shimmer faintly unlit   cap 1   400
 * costs[level] = the Seeds price of buying THAT level (linear, §1.12).
 */
export const META_UPGRADES = Object.freeze({
  purse: Object.freeze({
    name: 'Homestead Purse', effect: 'startCoins', perLevel: 100,
    cap: 3, costs: Object.freeze([150, 300, 450]),
    text: '+100 starting coins',
  }),
  roots: Object.freeze({
    name: 'Deep Roots', effect: 'dawnRegen', perLevel: 5,
    cap: 2, costs: Object.freeze([250, 500]),
    text: 'cottage self-repairs +5 HP at every dawn',
  }),
  hands: Object.freeze({
    name: 'Quick Hands', effect: 'buildSpeed', perLevel: 0.25,
    cap: 2, costs: Object.freeze([250, 500]),
    text: 'build & upgrade placement 25 % / 50 % faster',
  }),
  thumb: Object.freeze({
    name: 'Green Thumb', effect: 'towerCost', perLevel: 0.05,
    cap: 2, costs: Object.freeze([300, 600]),
    text: 'towers cost 5 % / 10 % less',
  }),
  bell: Object.freeze({
    name: 'Bell Ringer', effect: 'duskExtend', perLevel: 15,
    cap: 2, costs: Object.freeze([200, 400]),
    text: 'dusk window 60 s → 75 s / 90 s',
  }),
  scout: Object.freeze({
    name: "Scout's Eyes", effect: 'phantomShimmer', perLevel: 1,
    cap: 1, costs: Object.freeze([400]),
    text: 'Phantoms shimmer faintly even unlit',
  }),
});

// Perf budgets (§4.1, §3.3 — G10)
// --------------------------------------------------------------------------

export const P99_FRAME_BUDGET_MS = 16.7; // p99 ≤ 16.7 ms @1080p on the target iGPU
export const DRAW_CALL_BUDGET = 260;
// D47 (V2-E, measured): the night-light census is the 12-light pool PLUS the
// player lantern PointLight — 13 dynamic lights at the structural max. The
// spec proposed 16 pending the census; the measured number wins (§4.1:
// "budget = measured census"). G14 proves 13 through the real APIs (12
// beacons placed + the lantern); G10 asserts ≤ this budget every run.
export const NIGHT_LIGHT_BUDGET = 13;
export const DPR_CAP = 1.5;
export const FRAME_DELTA_CAP_S = 0.1; // a stalled tab must not integrate a huge step

// --------------------------------------------------------------------------
// Night lighting + bloom (D47/D48/D61 — V2-E; G14 pins these values)
// The palette floors (moon/hemi) live in src/render/atmosphere.js with the
// rest of the day-cycle palette; these are the new frozen numbers.
// --------------------------------------------------------------------------

// Player lantern (D47): a REAL PointLight carried by the player at night
// (owner: shadowed items "appear to black"; most gameplay is at night).
// Amber per D20 (§4.9). Counts against NIGHT_LIGHT_BUDGET (§4.9).
export const LANTERN_COLOR = 0xffb347;
export const LANTERN_INTENSITY = 2.6; // full-night intensity (scales with the night factor)
export const LANTERN_DISTANCE = 17; // m — the readable ground radius around the player
export const LANTERN_DECAY = 1.65; // physical-ish falloff, between the pool's 1.6 and 2
export const LANTERN_HEIGHT = 1.6; // m above the player's feet (hand height)

// Bloom post stack (D61): EffectComposer + UnrealBloomPass on the emissive
// materials + light sources, measured against the G10 budgets with the
// AUTO-DISABLE law on budget break — BLOOM_ENABLED is the shipped default;
// G10 measures the stack every run, publishes the delta, and a budget break
// flips this flag (the published delta rides the gate output + the card).
export const BLOOM_ENABLED = true;
export const BLOOM_STRENGTH = 0.85; // glow intensity — tuned on the night screenshots (V2-E)
export const BLOOM_RADIUS = 0.5; // glow spread
export const BLOOM_THRESHOLD = 0.78; // luminance above which emissives glow (night-safe: the sky stays under it)
export const BLOOM_MSAA_SAMPLES = 4; // the composer's multisampled target — MSAA survives the post chain (D61 AA verify)

// --------------------------------------------------------------------------
// D70 (owner in-test findings batch, 2026-12-15) — brightness/readability +
// exit-binding laws. Parameterized here so the gates and future rulings read
// the published numbers, not magic values in the render layer.
// --------------------------------------------------------------------------

// D70b — the cottage interior read. The interior scene carries ZERO lights
// (§1.15) — its brightness is the kit's author colors folded to full
// (Lambert → Basic at base + emissive, interior.js toBasic) + the bloom pass
// on the over-threshold ones. INTERIOR_DIM scales EVERY converted interior
// color: the room dims to comfortable without touching a single outdoor
// value (D48 night readability intact — the dim never leaves the interior
// scene). 0.6 = −40 %: the cream walls (0.83 lum) and the lamp/glass
// accents (0.93–0.95) drop under the bloom threshold; the kit keeps its
// identity (Basic materials stay fully visible at any brightness).
export const INTERIOR_DIM = 0.6;

// D70c — too-bright enemies. The enumerated outliers are the EMISSIVE trims
// over the bloom threshold (BLOOM_THRESHOLD): they bloom into a blow-out
// ("way too bright, making them hard to look at" — owner). ENEMY_EMISSIVE_DIM
// scales the emissive of EVERY enemy/boss material whose emissive luminance
// sits over the threshold — the blow-out carriers — by −40 % (the ruling's
// ~30–50 % band). Under-threshold trims stay authored; the §4.9 warning hues
// and the dark-chassis law are untouched (hues preserved, only intensity).
export const ENEMY_EMISSIVE_DIM = 0.6;

// D70d — projectile emission. "Projectiles, especially the mortar, should
// emit a little more light" — the shot meshes are MeshBasic (color = raw
// emission) on a HalfFloat composer target, so a material color ABOVE 1 is
// real HDR emission the bloom pass picks up (luminance > BLOOM_THRESHOLD);
// ZERO new real lights (S9: a per-shot PointLight would blow the G14 census
// — emissive + the shell's decay trail instead). The shell also drops a
// fading emissive trail along its arc (the "decay trails" of the ruling).
export const PROJECTILE_EMISSION = Object.freeze({
  tracer: 1.2, // 0xffe08a sits at ~0.76 lum — a hair over the threshold glows
  shell: 2.2, // the Mortar shell: 0xff8a2a ~0.40 lum × 2.2 = ~0.88 → bloom ✓
  trail: 1.3, // the decay-trail puffs glow softly under the shell
});
export const MORTAR_TRAIL = Object.freeze({
  intervalS: 0.05, // one puff per 50 ms of flight (~24 puffs over 1.2 s)
  lifeS: 0.35, // each puff decays over 0.35 s (the "decay trail")
  cap: 24, // pooled puff cap — the §4.9 draw budget stays bounded
});

// D71 — the collectible tooltip aim reach (FPS centre-ray). The gem is the
// aim target; TD hover is unbounded (the cursor reaches anywhere on screen).
export const LEGENDARY_AIM_REACH_M = 40;

// --------------------------------------------------------------------------
// Movement — FPS controller (§4.1, added at P0; G4 asserts these laws)
// Amber-proposed values; revisable by future ruling.
// --------------------------------------------------------------------------

export const WALK_SPEED_MPS = 4.0; // walk speed <amber>
export const SPRINT_SPEED_MPS = 12.0; // sprint speed (Shift; D37: doubled 6.0 → 12.0) <amber>
export const JUMP_VELOCITY_MPS = 7.0; // jump v₀; apex = v₀²/2g = 2.5 m (G4; D24) <amber>
export const MOVE_ACCEL_MPS2 = 40; // acceleration while input is held <amber>
export const MOVE_FRICTION_MPS2 = 12; // coast deceleration with no input <amber>
export const GRAVITY_MPS2 = 9.8; // jump/fall gravity; apex = v₀²/2g (G4) <amber> — added at P2 (§4.1 updated in the same commit)
