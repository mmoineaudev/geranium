// GERANIUM — the wave director (SPEC §4.1 laws, §4.2 table, §2.3 P5).
//
// Three-free: runs headless in the gates (G7) against the exact same code the
// browser skin drives. Owns the spawn schedule, the field, and every coin /
// siege number the §4.1 laws produce:
//
//   C(n)  = min(8 + 2(n−1), 60)          wave count (cap at wave 27, D18)
//   M(n)  = 1 + 0.30(n−1)                HP scaling (applied at spawn)
//   Dg(n) = 1 + 0.12(n−1)                leak siege scaling, cap 40/enemy
//   Mb(n) = 1 + 0.02(n−1)                bounty scaling
//   boss  = every 3rd wave, k = ⌊n/3⌋−1, order mod 5, ×(1 + 0.35⌊k/5⌋) on
//           HP AND bounty; boss waves carry ⌊C(n)/2⌋ regulars (D4)
//
// The director never touches THREE and never mutates the builder ledger
// directly — bounties leave through onCoin(n) (the browser skin lands them on
// builder.credit(); the gates count them), leaks through onLeak(enemy, dmg).
//
// D32 — wave stacking (owner: "Player should be able to stak waves by
// pressing enter several times"): stackWave(n) rings wave n IMMEDIATELY on
// top of the running field — its schedule merges into one spawn queue offset
// from the current clock (spawn overlap is the point), the manual queue is
// UNLIMITED, and every enemy keeps its own wave number for the §4.1 scaling
// laws. The D26 serialization is untouched: startWave still refuses to run
// two waves headless (auto pacing = one wave per night, dusk_ended handoff),
// and the field-empty gate now means EVERY stacked wave clear — onWaveEnd
// (the dawn handoff) fires only when the last stacked wave resolves, so dawn
// waits for the whole stack (§4.2 invariant).

import {
  ENEMIES,
  BOSSES,
  SIEGE_CAP_PER_ENEMY,
  SEEDS_PER_WAVE,
  SEEDS_COIN_DIVISOR,
  waveCount,
  waveRegularCount,
  waveComposition,
  isBossWave,
  bossForWave,
  bossWaveHp,
  bountyMultiplier,
  siegeMultiplier,
  hpMultiplier,
  spawnWindow,
} from '../constants.js';
import { createEnemy, createBoss, stepEnemy, blobSplits } from './types.js';
import { createNavigator } from './pathfind.js';

/** Round half-up of num/den for positive integers (the table's rounding). */
function roundDiv(num, den) {
  return Math.floor((2 * num + den) / (2 * den));
}

/** M(n) × 100, Dg(n) × 100, Mb(n) × 100 as integers (exact table math). */
function mulNums(n) {
  return {
    hp: 100 + Math.round(0.3 * 100) * (n - 1),
    siege: 100 + Math.round(0.12 * 100) * (n - 1),
    bounty: 100 + Math.round(0.02 * 100) * (n - 1),
  };
}

/**
 * Bounty coins for one kill at wave n — exact, published arithmetic:
 * regulars: base × Mb(n); bosses: base × Mb(n) × (1 + 0.35⌊k/5⌋) (§4.6).
 * typeId: an enemy id, or { boss: 'warden' } for a boss.
 */
export function bountyCoins(typeId, wave, bossId = null) {
  const { bounty: mb } = mulNums(wave);
  if (bossId) {
    const b = bossForWave(wave);
    const cyc = 100 + Math.round(0.35 * 100) * Math.floor(b.cycleIndex / 5);
    return roundDiv(BOSSES[bossId].bounty * mb * cyc, 10000);
  }
  return roundDiv(ENEMIES[typeId].bounty * mb, 100);
}

/**
 * Cottage siege damage one leak deals at wave n — raw = base × Dg(n) rounded
 * half-up, then the D18 cap: min(raw, 40) PER ENEMY. Boss siege uses the same
 * law (wave-60 Geranium: 15 × 8.08 = 121.2 → 121 → capped 40).
 */
export function leakSiege(typeId, wave, bossId = null) {
  const { siege } = mulNums(wave);
  const base = bossId ? BOSSES[bossId].siege : ENEMIES[typeId].siege;
  return Math.min(roundDiv(base * siege, 100), SIEGE_CAP_PER_ENEMY);
}

/**
 * Dawn counting hook (§4.1, §1.11): Seeds = waves × 10 + coins // 100.
 * Pure — the meta layer calls it at dawn with the cleared-wave count and the
 * ledger balance; the director never stores Seeds itself.
 */
export function seedsAtDawn(wavesCleared, coins) {
  return wavesCleared * SEEDS_PER_WAVE + Math.floor(coins / SEEDS_COIN_DIVISOR);
}

/**
 * Build the spawn schedule for wave n:
 *   [{ t, typeId } | { t, boss: id }] — boss leads at t = 0, regulars spread
 * across the §4.1 spawn window W(n) = min(20 + 2n, 80) s, interleaved
 * round-robin over unlocked types (deterministic — no RNG anywhere).
 */
export function waveSchedule(n) {
  const window = spawnWindow(n);
  const queue = [];
  if (isBossWave(n)) {
    const b = bossForWave(n);
    queue.push({ t: 0, boss: b.name });
  }
  const comp = waveComposition(n);
  const types = Object.keys(comp).filter((t) => comp[t] > 0); // unlock order
  const regulars = types.reduce((a, x) => a + comp[x], 0);
  // Regulars spread evenly across the spawn window W(n), round-robin over
  // the unlocked types (deterministic — no RNG anywhere).
  const times = [];
  for (let i = 0; i < regulars; i++) times.push((i * window) / regulars);
  const remaining = { ...comp };
  let idx = 0;
  let left = regulars;
  while (left > 0) {
    for (const type of types) {
      if (remaining[type] <= 0 || left === 0) continue;
      remaining[type]--;
      left--;
      queue.push({ t: times[idx++], typeId: type });
    }
  }
  return queue;
}

/**
 * Create the director.
 * opts:
 *   corridor   — src/enemies/corridor.js corridor (fixed path, D8)
 *   world      — adapter: { barricadeAhead, damageBarricade, destroyBarricade,
 *                  nearestTower, damageTower, cottagePos } (same contract the
 *                  types.js stepper expects)
 *   onWaveStart(n), onWaveEnd(n), onCoin(coins, enemy), onLeak(enemy, dmg),
 *   onSpawn(enemy) — all optional callbacks; the gates count, the skin paints.
 */
export function createWaveDirector(opts) {
  const { corridor, world } = opts;
  if (!corridor) throw new Error('createWaveDirector: corridor required');
  if (!world) throw new Error('createWaveDirector: world adapter required');
  // D68 (V3-E): the ground reroute router. Built from the corridor's own
  // live island (createCorridor attaches it), so every caller — main.js and
  // the gates — gets one navigator with no second wiring point. The walk grid
  // inside is lazy: nothing is built until the first query, and it is rebuilt
  // only when island.revision moves (a mined voxel).
  let nav = opts.nav ?? null;
  if (nav === null) {
    const island = opts.island ?? corridor.island ?? null;
    if (island) nav = createNavigator({ island, corridor });
  }
  const on = (name) => (typeof opts[name] === 'function' ? opts[name] : () => {});
  const onWaveStart = on('onWaveStart');
  const onWaveEnd = on('onWaveEnd');
  const onCoin = on('onCoin');
  const onLeak = on('onLeak');
  const onSpawn = on('onSpawn');

  let wave = 0; // base wave of the current/last night (0 = none yet)
  let phase = 'idle'; // idle | running
  let queue = []; // merged spawn entries { t, wave, typeId | boss } (D32)
  let clock = 0;
  const enemies = [];
  let cleared = 0; // waves fully resolved (dawn counting)
  let coinLedger = 0; // bounties paid out this run (dawn Seeds hook)
  // D32 stacking ledger: every wave rung this night (base + stacked) carries
  // its pending (unspawned) and live (on-field) counts. A wave resolves when
  // both hit zero — each resolved wave counts once toward the dawn hook, and
  // the night ends only when the last one resolves (dawn waits, §4.2).
  const waveState = new Map(); // n -> { pending, live }
  let highestWave = 0; // highest wave number rung this run (stacking target)

  function liveDelta(n, delta) {
    const st = waveState.get(n);
    if (st) st.live += delta;
  }

  /**
   * Ring wave n's schedule into the field queue: every entry is stamped with
   * its wave and offset from `offsetT` (a stacked wave rings IMMEDIATELY —
   * offsetT = the current clock; a fresh night rings from 0), then merged
   * sorted by t (stable: equal times keep the earlier-rung wave's entries
   * first). Returns the spawn count.
   */
  function ringSchedule(n, offsetT) {
    const sched = waveSchedule(n);
    for (const entry of sched) {
      queue.push({ ...entry, wave: n, t: offsetT + entry.t });
    }
    queue.sort((a, b) => a.t - b.t);
    waveState.set(n, { pending: sched.length, live: 0 });
    if (n > highestWave) highestWave = n;
    return sched.length;
  }

  function startWave(n) {
    if (!Number.isInteger(n) || n < 1) throw new Error(`startWave: bad wave ${n}`);
    if (phase === 'running') throw new Error(`startWave: wave ${wave} still running`);
    wave = n;
    phase = 'running';
    clock = 0;
    queue = [];
    waveState.clear();
    const spawns = ringSchedule(n, 0);
    onWaveStart(n);
    return { wave: n, spawns };
  }

  /**
   * D32 — the manual stack queue (UNLIMITED): ring wave n IMMEDIATELY on top
   * of the running field (its spawns overlap everything still walking). With
   * an empty field — the dusk early-ring — this is a plain start of wave n.
   * Auto serialization is untouched: startWave still refuses to overlap
   * waves; stacking is a player action only.
   */
  function stackWave(n) {
    if (!Number.isInteger(n) || n < 1) throw new Error(`stackWave: bad wave ${n}`);
    if (phase !== 'running') return startWave(n);
    if (waveState.has(n)) throw new Error(`stackWave: wave ${n} already stacking`);
    const spawns = ringSchedule(n, clock);
    onWaveStart(n);
    return { wave: n, spawns, stacked: waveState.size - 1 };
  }

  function spawnEntry(entry) {
    let e;
    if (entry.boss) {
      e = createBoss(entry.boss, entry.wave);
    } else {
      e = createEnemy(entry.typeId, entry.wave);
      e.dist = 0;
    }
    // D32: the spawn ledger — this wave's pending count drops, its live count
    // rises (blob fragments book through resolve() instead).
    const st = waveState.get(entry.wave);
    if (st) {
      st.pending--;
      st.live++;
    }
    const p = corridor.positionAt(0);
    e.x = p.x;
    e.z = p.z;
    e.dirX = p.dirX;
    e.dirZ = p.dirZ;
    enemies.push(e);
    onSpawn(e);
    return e;
  }

  /** Resolve terminal states: kills pay bounty, leaks siege the cottage. */
  function resolve() {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.leaked) {
        const dmg = leakSiege(e.type, e.wave, e.bossId);
        onLeak(e, dmg);
        enemies.splice(i, 1);
        liveDelta(e.wave, -1);
        continue;
      }
      if (e.dead) {
        if (e.detonated) {
          // Sapper suicide: no bounty (it died attacking a tower).
          enemies.splice(i, 1);
          liveDelta(e.wave, -1);
          continue;
        }
        const coins = e.boss
          ? bountyCoins(null, e.wave, e.bossId)
          : bountyCoins(e.type, e.wave);
        coinLedger += coins;
        onCoin(coins, e);
        enemies.splice(i, 1);
        liveDelta(e.wave, -1);
        if (e.type === 'blob' && e.generation === 0) {
          for (const frag of blobSplits(e)) {
            const p = corridor.positionAt(frag.dist);
            frag.x = p.x;
            frag.z = p.z;
            enemies.push(frag);
            onSpawn(frag);
            liveDelta(frag.wave, 1); // fragments carry the parent's wave (D32)
          }
        }
      }
    }
  }

  /** Advance the field by dt sim-seconds. Returns true while a wave runs. */
  function update(dt) {
    if (phase !== 'running' || !(dt > 0)) return phase === 'running';
    clock += dt;
    while (queue.length > 0 && queue[0].t <= clock) {
      spawnEntry(queue.shift());
    }
    const ctx = { corridor, world, enemies, nav };
    for (const e of enemies) stepEnemy(e, dt, ctx);
    resolve();
    // D32: stacked waves resolve individually — every wave rung counts once
    // toward the dawn Seeds hook even while other waves still walk the field.
    for (const [n, st] of waveState) {
      if (st.pending === 0 && st.live === 0) {
        waveState.delete(n);
        cleared++;
      }
    }
    // §4.2 handoff invariant (D26 field-empty gate, unchanged): the night
    // ends — and dawn waits — only when EVERY stacked wave is clear.
    if (waveState.size === 0) {
      phase = 'idle';
      onWaveEnd(wave);
      return false;
    }
    return true;
  }

  return {
    startWave,
    stackWave,
    update,
    get wave() {
      return wave;
    },
    get phase() {
      return phase;
    },
    get enemies() {
      return enemies;
    },
    get queue() {
      return queue;
    },
    get clock() {
      return clock;
    },
    get cleared() {
      return cleared;
    },
    /** D68 router (probes read its cache stats; null when the corridor has no island). */
    get nav() {
      return nav;
    },
    get coinLedger() {
      return coinLedger;
    },
    /** D32: waves stacked on top of the base one (the HUD's stack count). */
    get stackCount() {
      return phase === 'running' ? waveState.size - 1 : 0;
    },
    /** D32: the wave numbers ringing right now, ascending (idle → empty). */
    get activeWaves() {
      return phase === 'running' ? [...waveState.keys()].sort((a, b) => a - b) : [];
    },
    /** D32: highest wave number rung this run. */
    get highestWave() {
      return highestWave;
    },
    /** D32: the next wave number to ring — the stacking target. */
    get nextWave() {
      return highestWave + 1;
    },
    /** Dawn counting hook over the run's ledger (§4.1): waves×10 + coins//100. */
    seedsAtDawn() {
      return seedsAtDawn(cleared, coinLedger);
    },
  };
}