// GERANIUM shared gate probe — D38/D52 determinism (SPEC §1.10).
//
// The REAL wave core (committed island + corridor + director + cottage — the
// exact modules main.js runs) driven through the REAL sim clock in the EXACT
// main.js batch shape (the clock steps N× per frame, then the systems run N×).
// Scripted input is keyed on the UPDATE index — a fixed position in the step
// sequence, identical at any speed (the real game's input is event-driven and
// arrives between frames; the probe scripts at fixed positions in the update
// sequence — that is exactly what "same seed + same step sequence" means).
// Stack wave 2 at update 60, wave 3 at update 180, 10 damage on the field
// leader every 120 updates. Two runs at different speeds must land
// BYTE-IDENTICAL checkpoints — the frame grouping cannot leak into the sim.
//
// One probe law, two gates — G5 [12d] (x1 vs x3/x4/x5, the D52 amendment)
// and G7 [10] (x1 vs x3/x4) both run this module; there is no duplicated
// probe to drift. Extracted verbatim from G5 [12d] (D38) when D52 extended
// the law to every N.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decodeIslandData } from '../../../src/world/island.js';
import { createCorridor } from '../../../src/enemies/corridor.js';
import { createCottage } from '../../../src/enemies/cottage.js';
import { damageEnemy } from '../../../src/enemies/types.js';
import { createWaveDirector } from '../../../src/enemies/waves.js';
import { createSimClock } from '../../../src/view/sim-clock.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The fixed simulation step the gates use (the 60 Hz physics step). */
export const PROBE_DT = 1 / 60;

/** One fresh wave core on the committed island — the exact main.js shape. */
function makeStack() {
  const isl = decodeIslandData(
    JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')),
  );
  const corridor = createCorridor(isl);
  const world = {
    cottagePos: { x: corridor.end.x, z: corridor.end.z },
    barricadeAhead: () => null,
    damageBarricade: () => {},
    destroyBarricade: () => {},
    nearestTower: () => null,
    damageTower: () => {},
  };
  const cottage = createCottage();
  const leaks = [];
  const coins = [];
  let waveEnds = 0;
  const dir = createWaveDirector({
    corridor,
    world,
    onCoin: (n) => coins.push(n),
    onLeak: (e, dmg) => {
      leaks.push(dmg);
      cottage.applySiege(dmg);
    },
    onWaveEnd: () => waveEnds++,
  });
  return { dir, cottage, leaks, coins, waveEnds: () => waveEnds };
}

const enemySnap = (dir) =>
  dir.enemies.map((e) => ({
    type: e.type, boss: e.boss, bossId: e.bossId, wave: e.wave,
    hp: e.hp, maxHp: e.maxHp, speed: e.speed, slowPct: e.slowPct, slowT: e.slowT,
    freezeT: e.freezeT, burnT: e.burnT, burnDps: e.burnDps, speedMul: e.speedMul,
    dist: e.dist, lateral: e.lateral, x: e.x, z: e.z, dirX: e.dirX, dirZ: e.dirZ,
    state: e.state, stateT: e.stateT, dead: e.dead, leaked: e.leaked,
    detonated: e.detonated, generation: e.generation,
  }));

/**
 * Run the real wave core at the given sim speed for `total` fixed steps.
 * Returns { checkpoints, clock, stack, frames } — checkpoints are JSON
 * snapshots every `checkpointEvery` ticks (+ a final one).
 */
export function runWaveCoreAtSpeed(speed, opts = {}) {
  const TOTAL = opts.total ?? 21600;
  const DT = opts.dt ?? PROBE_DT;
  const CHECK_EVERY = opts.checkpointEvery ?? 3600;
  const clock = createSimClock();
  for (let i = 0; i < 16 && clock.speed !== speed; i++) clock.cycleSpeed();
  if (clock.speed !== speed) throw new Error(`speed ${speed} not on the SIM_SPEEDS cycle`);
  const stack = makeStack();
  stack.dir.startWave(1);
  const checkpoints = [];
  let updates = 0; // position in the step sequence — identical in both runs
  let stacked2 = false;
  let stacked3 = false;
  let lastDmgBucket = -1;
  let frames = 0;
  while (clock.tick < TOTAL) {
    // The EXACT main.js D38 batch: the clock steps N× per frame, then the
    // systems run N× with the fixed dt.
    let simSteps = 0;
    for (let s = 0; s < clock.speed; s++) {
      const stepped = clock.step(DT);
      if (stepped === 0) break;
      simSteps++;
    }
    const passes = simSteps > 0 ? simSteps : 1;
    const passDt = simSteps > 0 ? DT : 0;
    for (let p = 0; p < passes; p++) {
      // Scripted input keyed on the update index — the same position in
      // the step sequence at any speed (see the section header).
      if (updates >= 60 && !stacked2) {
        stacked2 = true;
        stack.dir.stackWave(2);
      }
      if (updates >= 180 && !stacked3) {
        stacked3 = true;
        stack.dir.stackWave(3);
      }
      const bucket = Math.floor(updates / 120);
      if (bucket > lastDmgBucket) {
        lastDmgBucket = bucket;
        const e = stack.dir.enemies.find((q) => !q.dead && !q.leaked);
        if (e) damageEnemy(e, 10);
      }
      stack.dir.update(passDt);
      updates++;
    }
    frames++;
    if (clock.tick % CHECK_EVERY === 0) {
      checkpoints.push(JSON.stringify({
        tick: clock.tick,
        simTime: clock.simTime,
        phase: stack.dir.phase,
        wave: stack.dir.wave,
        cleared: stack.dir.cleared,
        ledger: stack.dir.coinLedger,
        cottageHp: stack.cottage.hp,
        leaks: stack.leaks,
        coins: stack.coins,
        waveEnds: stack.waveEnds(),
        enemies: enemySnap(stack.dir),
      }));
    }
  }
  checkpoints.push(JSON.stringify({
    tick: clock.tick,
    simTime: clock.simTime,
    phase: stack.dir.phase,
    wave: stack.dir.wave,
    cleared: stack.dir.cleared,
    ledger: stack.dir.coinLedger,
    cottageHp: stack.cottage.hp,
    leaks: stack.leaks,
    coins: stack.coins,
    waveEnds: stack.waveEnds(),
    enemies: enemySnap(stack.dir),
  }));
  return { checkpoints, clock, stack, frames };
}

/**
 * Compare two runs for the determinism law. Returns a verdict object:
 *   { ok, reason, total, countA, countB, firstDiff, framesA, framesB }
 * reason === null when ok; otherwise the first broken law (gates format it
 * in their own house style).
 */
export function compareDeterminism(runA, runB) {
  const TOTAL = runA.clock.tick;
  if (runA.clock.tick !== runB.clock.tick) {
    return {
      ok: false, reason: 'tick', total: TOTAL,
      countA: runA.checkpoints.length, countB: runB.checkpoints.length,
      firstDiff: -1, framesA: runA.frames, framesB: runB.frames,
    };
  }
  if (runA.clock.simTime !== runB.clock.simTime) {
    return {
      ok: false, reason: 'simTime', total: TOTAL,
      countA: runA.checkpoints.length, countB: runB.checkpoints.length,
      firstDiff: -1, framesA: runA.frames, framesB: runB.frames,
    };
  }
  if (runA.checkpoints.length !== runB.checkpoints.length) {
    return {
      ok: false, reason: 'count', total: TOTAL,
      countA: runA.checkpoints.length, countB: runB.checkpoints.length,
      firstDiff: -1, framesA: runA.frames, framesB: runB.frames,
    };
  }
  for (let i = 0; i < runA.checkpoints.length; i++) {
    if (runA.checkpoints[i] !== runB.checkpoints[i]) {
      return {
        ok: false, reason: 'checkpoint', total: TOTAL,
        countA: runA.checkpoints.length, countB: runB.checkpoints.length,
        firstDiff: i, framesA: runA.frames, framesB: runB.frames,
      };
    }
  }
  return {
    ok: true, reason: null, total: TOTAL,
    countA: runA.checkpoints.length, countB: runB.checkpoints.length,
    firstDiff: -1, framesA: runA.frames, framesB: runB.frames,
  };
}