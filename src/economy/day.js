// GERANIUM — the day loop (SPEC §1.3, §4.7, D12/D21; P7).
//
// Three-free: G9 gates the exact code main.js runs. Owns the run's clock
// beyond the wave:
//   DAY   — free roam; forage 10 coin stashes (60–480, D39 ×10), mine 8 rocks (18–48,
//           ONE payout per rock per day, §4.7), grab 3–5 buff pickups
//   DUSK  — bell/Enter (§1.2/D12) starts the 60 s window; uncollected buffs
//           fade at its start; the collected "until dusk" buffs end with it
//   NIGHT — the wave (the director owns the field; day.js only watches for
//           the clear → dawn handoff)
//   DAWN  — bounties + Beacon income counted (the skin credits the Beacon
//           side through the builder ledger), pickups and rocks repopulate,
//           the next day begins; War Bloom ("one night") ends here
//
// Determinism (D7) + daily re-randomization (D30, owner order): placement
// and values come from a mulberry32 stream seeded by the day number — so
// POSITIONS change every dawn (loot appears randomly each day) while the
// same day always re-lays out the same island (same day+seed → same layout;
// the D7 "identical map" law extended to pickups). G9 [7] asserts both laws:
// independent cycles agree day-for-day, and consecutive days differ.
//
// Coins: every stash/rock payout lands on the builder ledger through
// credit(kind) — G9 replays the log for conservation. Gold Tooth (§4.7,
// "+25 % coins earned next day") multiplies the NEXT day's foraging
// earnings (<amber>: foraging only — night bounties flow through the
// director, G9 asserts the multiplier on the foraging stream it owns).
//
// D53 (idle auto-trigger — §1.3, §4.1): DAY_LENGTH_S STAYS 240 (owner
// correction); a SEPARATE IDLE_TRIGGER_S = 120 s timer accumulates during
// the DAY phase only and resets on any wave activity (noteWaveActivity /
// every bell ring / every dawn). When it fires the cycle ends on its own:
// idle_triggered → the NORMAL dusk window runs in full (no skip on
// auto-trigger — the owner ruling) → dusk_ended → the wave. The idle timer
// is the FLOOR of the day; the bell (F / Enter / HUD button, D12/D51) is
// the CEILING. G7 [9] gates the timer law, the reset law and the
// dusk-then-wave composition.

import {
  DUSK_LENGTH_S,
  IDLE_TRIGGER_S,
  STASH_COUNT,
  STASH_COIN_MIN,
  STASH_COIN_MAX,
  ROCK_COUNT,
  ROCK_PAYOUT_MIN,
  ROCK_PAYOUT_MAX,
  BUFF_PICKUP_MIN,
  BUFF_PICKUP_MAX,
  BUFFS,
  BUFF_ORDER,
  PICKUP_COLLECT_R,
  ROCK_MINE_R,
} from '../constants.js';

/** mulberry32 — the deterministic PRNG (same seed → same island layout). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic day seed — stable across runs, distinct per day. */
export function daySeed(day) {
  return (0x9e3779b9 ^ Math.imul(day, 0x85ebca6b)) >>> 0;
}

/**
 * Create the day cycle.
 * opts:
 *   island  — decoded island (placement legality: dry land, spacing)
 *   builder — coin ledger (stash/rock credits land here; D15/G9)
 *   onEvent(ev) — dusk_started | dusk_ended | dawn | stash | rock | buff |
 *                 buff_faded | buff_expired | day_started
 */
export function createDayCycle({ island, builder, onEvent = null, duskLengthS = DUSK_LENGTH_S }) {
  if (!island) throw new Error('createDayCycle: island required');
  if (!builder) throw new Error('createDayCycle: builder required');
  // Bell Ringer (§1.12): the dusk window is 60 s base, 75/90 s upgraded —
  // the length is fixed when the run's cycle is built.
  const duskS = Number.isFinite(duskLengthS) && duskLengthS > 0 ? duskLengthS : DUSK_LENGTH_S;
  const emit = (ev) => {
    if (onEvent) onEvent(ev);
  };

  let day = 1;
  let phase = 'day'; // day | dusk | night
  let duskT = 0;
  let idleT = 0; // D53: the idle auto-trigger accumulator (day phase only)
  let nextId = 1;

  // §4.7 daily pickups — repopulated at every dawn.
  let stashes = [];
  let rocks = [];
  let buffs = [];

  // Active buff state (§4.7 durations).
  const active = {
    swift_roots: false,
    fast_hands: false,
    gold_tooth_day: 0, // the day number the ×1.25 applies to (0 = off)
    war_bloom: false,
  };

  // Per-day foraging income (G9 band): base = published values, earned =
  // after the Gold Tooth multiplier. Reset at every dawn.
  let forageBaseToday = 0;
  let forageEarnedToday = 0;

  function goldToothActive() {
    return active.gold_tooth_day === day;
  }

  /** One pickup value roll in [min, max], integer. */
  function roll(rng, min, max) {
    return min + Math.floor(rng() * (max - min + 1));
  }

  /** Lay out one day's pickups on dry land, ≥ 8 m apart, deterministic. */
  function generateDay(d) {
    const rng = mulberry32(daySeed(d));
    const grid = island.grid;
    const cot = island.meta.cottage;
    const spots = [];
    function findSpot() {
      for (let tries = 0; tries < 60; tries++) {
        const x = 8 + Math.floor(rng() * (grid - 16));
        const z = 8 + Math.floor(rng() * (grid - 16));
        if (island.isWater(x, z)) continue;
        if (island.surfaceY(x, z) < 1) continue; // dry land only
        if (Math.hypot(x - cot.x, z - cot.z) < 6) continue; // keep the shop clear
        let ok = true;
        for (const s of spots) {
          if (Math.hypot(x - s.x, z - s.z) < 8) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const spot = { x, z };
        spots.push(spot);
        return spot;
      }
      return { x: 8 + Math.floor(rng() * (grid - 16)), z: 8 + Math.floor(rng() * (grid - 16)) };
    }

    stashes = [];
    for (let i = 0; i < STASH_COUNT; i++) {
      const p = findSpot();
      stashes.push({
        id: nextId++, kind: 'stash', x: p.x, z: p.z,
        value: roll(rng, STASH_COIN_MIN, STASH_COIN_MAX),
        state: 'fresh',
      });
    }
    rocks = [];
    for (let i = 0; i < ROCK_COUNT; i++) {
      const p = findSpot();
      rocks.push({
        id: nextId++, kind: 'rock', x: p.x, z: p.z,
        value: roll(rng, ROCK_PAYOUT_MIN, ROCK_PAYOUT_MAX),
        state: 'fresh', // one payout per rock per day (§4.7)
      });
    }
    // Buffs: 3–5 pickups, types drawn without replacement from the five (§4.7).
    const count = roll(rng, BUFF_PICKUP_MIN, BUFF_PICKUP_MAX);
    const order = [...BUFF_ORDER];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    buffs = [];
    for (let i = 0; i < count; i++) {
      const p = findSpot();
      buffs.push({
        id: nextId++, kind: 'buff', x: p.x, z: p.z,
        buffId: order[i],
        state: 'fresh',
      });
    }
  }

  generateDay(day);

  function allPickups() {
    return [...stashes, ...rocks, ...buffs];
  }

  /** §4.7 forage law: stash/buff coins, Gold Tooth ×1.25 on the next day. */
  function payout(base) {
    const mul = goldToothActive() ? BUFFS.gold_tooth.mul : 1;
    return Math.round(base * mul);
  }

  function collectStash(p) {
    if (p.state !== 'fresh') return { ok: false, reason: 'gone' };
    p.state = 'collected';
    const coins = payout(p.value);
    forageBaseToday += p.value;
    forageEarnedToday += coins;
    builder.credit(coins, 'stash');
    emit({ kind: 'stash', pickup: p, coins });
    return { ok: true, coins };
  }

  function collectBuff(p) {
    if (p.state !== 'fresh') return { ok: false, reason: 'gone' };
    p.state = 'collected';
    const b = BUFFS[p.buffId];
    if (b.effect === 'coins') active.gold_tooth_day = day + 1; // "next day"
    else if (b.effect === 'towerDmg') active.war_bloom = true; // "one night"
    else active[p.buffId] = true; // move / reload / instant handled by the skin
    emit({ kind: 'buff', pickup: p, buffId: p.buffId });
    return { ok: true, buffId: p.buffId };
  }

  /** F to mine (§4.7) — one payout per rock per day; distance-checked. */
  function mine(rockId, playerPos) {
    const p = rocks.find((r) => r.id === rockId);
    if (!p) return { ok: false, reason: 'no_rock' };
    if (p.state !== 'fresh') return { ok: false, reason: 'already_mined' };
    if (playerPos && Math.hypot(playerPos.x - p.x, playerPos.z - p.z) > ROCK_MINE_R) {
      return { ok: false, reason: 'too_far' };
    }
    p.state = 'mined';
    const coins = payout(p.value);
    forageBaseToday += p.value;
    forageEarnedToday += coins;
    builder.credit(coins, 'rock');
    emit({ kind: 'rock', pickup: p, coins });
    return { ok: true, coins };
  }

  /** Bell/Enter (§1.2/D12): day → the dusk window. Uncollected buffs fade.
   *  Any bell ring is wave activity — it resets the D53 idle timer. */
  function ringBell() {
    if (phase !== 'day') return { ok: false, reason: 'not_day', phase };
    phase = 'dusk';
    duskT = duskS;
    idleT = 0; // D53: wave activity — the idle accumulator restarts from zero
    let faded = 0;
    for (const p of buffs) {
      if (p.state === 'fresh') {
        p.state = 'faded'; // "uncollected buffs fade" (§1.3)
        faded++;
        emit({ kind: 'buff_faded', pickup: p });
      }
    }
    // The collected "until dusk" buffs end when dusk starts (§4.7 durations).
    for (const id of ['swift_roots', 'fast_hands']) {
      if (active[id]) {
        active[id] = false;
        emit({ kind: 'buff_expired', buffId: id });
      }
    }
    emit({ kind: 'dusk_started', day, faded });
    return { ok: true, duskS, faded };
  }

  /** Advance the loop by dt sim-seconds; playerPos drives the forage radius.
   *  D53: during the DAY phase the idle auto-trigger accumulates — at
   *  IDLE_TRIGGER_S it ends the cycle on its own (idle_triggered → ringBell,
   *  so the NORMAL dusk window runs in full; the countdown itself starts on
   *  the NEXT tick, so duskT reads exactly duskS at the trigger). */
  function update(dt, playerPos) {
    if (!(dt > 0)) return phase;
    if (phase === 'day') {
      idleT += dt;
      if (idleT >= IDLE_TRIGGER_S) {
        idleT = 0;
        emit({ kind: 'idle_triggered', day });
        ringBell(); // D53: no dusk skip on auto-trigger — the normal window runs
        return phase;
      }
    }
    if (phase === 'dusk') {
      duskT -= dt;
      if (duskT <= 0) {
        duskT = 0;
        phase = 'night';
        emit({ kind: 'dusk_ended', day }); // the skin starts the wave here
      }
    }
    if (phase === 'night' || !playerPos) return phase;
    // Forage: walk over stashes and buffs (§1.3 "forage coin stashes").
    for (const p of stashes) {
      if (p.state === 'fresh' && Math.hypot(playerPos.x - p.x, playerPos.z - p.z) <= PICKUP_COLLECT_R) {
        collectStash(p);
      }
    }
    for (const p of buffs) {
      if (p.state === 'fresh' && Math.hypot(playerPos.x - p.x, playerPos.z - p.z) <= PICKUP_COLLECT_R) {
        collectBuff(p);
      }
    }
    return phase;
  }

  /**
   * Dawn (§1.3): the wave is over — War Bloom ends ("one night"), Gold Tooth
   * expires once its day has passed, pickups and rocks repopulate, the day
   * counter advances. `beaconIncome` is what the skin counted from the
   * Beacons (it credits the ledger itself — day.js never touches structures).
   */
  function dawn(beaconIncome = 0) {
    if (phase !== 'night') return { ok: false, reason: 'not_night', phase };
    phase = 'day';
    idleT = 0; // D53: every dawn restarts the idle accumulator — a fresh day
    if (active.war_bloom) {
      active.war_bloom = false;
      emit({ kind: 'buff_expired', buffId: 'war_bloom' });
    }
    day += 1;
    if (active.gold_tooth_day && active.gold_tooth_day < day) {
      active.gold_tooth_day = 0; // its day has passed (§4.7 "next day")
      emit({ kind: 'buff_expired', buffId: 'gold_tooth' });
    }
    forageBaseToday = 0;
    forageEarnedToday = 0;
    generateDay(day);
    emit({ kind: 'dawn', day, beaconIncome });
    emit({ kind: 'day_started', day });
    return { ok: true, day };
  }

  /** D53 (§4.1): ANY wave activity resets the idle accumulator — the timer
   *  is the floor of an UNTOUCHED day; a player or the director touching the
   *  wave system restarts the 120 s. The skin calls this from the wave
   *  entry points (stack rings, auto wave starts); bell rings and dawns
   *  reset it internally. */
  function noteWaveActivity() {
    idleT = 0;
  }

  /** D51 (§1.3 — "Skip sunset"): end the remaining dusk IMMEDIATELY,
   *  independently of the wave call. The dusk_ended handoff fires exactly
   *  as it does when the window runs out (the skin's guard keeps the auto
   *  serialization — one wave per night), so a wave rung early during the
   *  dusk is never rung twice. Outside the dusk window this is a no-op. */
  function skipDusk() {
    if (phase !== 'dusk') return { ok: false, reason: 'not_dusk', phase };
    duskT = 0;
    phase = 'night';
    emit({ kind: 'dusk_ended', day }); // the skin starts the wave here
    return { ok: true, day };
  }

  return {
    update,
    ringBell,
    mine,
    dawn,
    noteWaveActivity,
    skipDusk,
    /** Renderer/HUD read: every pickup of the current day with its state. */
    pickups: allPickups,
    /** G9 band read: foraging income so far this day (base / after Gold Tooth). */
    get forageBaseToday() {
      return forageBaseToday;
    },
    get forageEarnedToday() {
      return forageEarnedToday;
    },
    get day() {
      return day;
    },
    get phase() {
      return phase;
    },
    get duskT() {
      return duskT;
    },
    /** D53 read (gates/probes): the idle auto-trigger accumulator — sim
     *  seconds accumulated in the current day's idle window. */
    get idleT() {
      return idleT;
    },
    /** The dusk window this cycle runs (§1.12 Bell Ringer: 60/75/90 s). */
    get duskLengthS() {
      return duskS;
    },
    get activeBuffs() {
      return { ...active, goldToothActive: goldToothActive() };
    },
  };
}