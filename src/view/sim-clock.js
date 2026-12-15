// GERANIUM — simulation clock (SPEC §1.10 time stop, §2.3 P3; D38 speed).
//
// Three-free. The render loop always runs; the simulation runs on this
// clock. Time stop (P) freezes it: step() returns 0 and the tick counter
// stops — G5 asserts the tick invariance across a 5 s stop window while
// the render loop keeps running.
//
// D38/D52 (sim speed — §1.2 V row, §1.10): the clock also carries the speed
// multiplier (x1 → x2 → x3 → x4 → x5 → x1, cycleSpeed; D52 extends D38's
// three-step cycle). The loop runs `speed` fixed steps per render frame —
// FIXED-TICK SUBSTEPS, never a multiplied dt: every step is one
// step(realDt) call, so the 60/120 tick laws, determinism (same seed + same
// step sequence at ANY N) and every tick-counting gate stay valid. Time stop
// keeps precedence: while stopped, step() returns 0 at ANY multiplier, so
// the loop takes 0 steps and the frozen world can never integrate. D52: the
// HUD speed button cycles the same law in both views, and switching TD → FPS
// resets the multiplier to x1 (resetSpeed — the owner ruling).
//
// The world systems §1.10 freezes (enemies, projectiles, tower cooldowns,
// the day/night clock — all P5+) integrate on the dt step() returns; the
// camera, UI and build palette stay on real dt (§1.10: they stay live
// through the stop). The builder is not frozen either — P3 exit: "pause
// freezes the world but not the builder".

/** D38/D52: the sim-speed cycle — x1 → x2 → x3 → x4 → x5 → x1 (§1.2 V row,
 *  §1.10; D52 amends D38's three-step cycle). The substep law is N-agnostic:
 *  determinism holds at EVERY N (G5 [12d], G7 [10]). x1 is the clean default:
 *  the HUD chip shows nothing at x1; switching TD → FPS resets to x1 (D52). */
export const SIM_SPEEDS = Object.freeze([1, 2, 3, 4, 5]);

export function createSimClock() {
  let tick = 0;
  let simTime = 0;
  let stopped = false;
  let speedIdx = 0; // index into SIM_SPEEDS — D38

  return {
    get tick() {
      return tick;
    },
    get simTime() {
      return simTime;
    },
    get stopped() {
      return stopped;
    },
    /** D38/D52: the active simulation multiplier (1 | 2 | 3 | 4 | 5). */
    get speed() {
      return SIM_SPEEDS[speedIdx];
    },

    /** Advance the simulation one frame; returns the effective dt — 0 while
     *  time is stopped, so a frozen world can never integrate. */
    step(realDt) {
      if (stopped || !(realDt > 0)) return 0;
      tick++;
      simTime += realDt;
      return realDt;
    },

    stop() {
      stopped = true;
    },
    start() {
      stopped = false;
    },
    /** P (§1.2/§1.10): toggle time stop; returns the new stopped state. */
    toggle() {
      stopped = !stopped;
      return stopped;
    },
    /** D38/D52 (§1.2 V row): advance the speed cycle
     *  x1 → x2 → x3 → x4 → x5 → x1; returns the new speed. The freeze keeps
     *  precedence — while stopped, step() returns 0 at any multiplier. */
    cycleSpeed() {
      speedIdx = (speedIdx + 1) % SIM_SPEEDS.length;
      return SIM_SPEEDS[speedIdx];
    },
    /** D52 (§1.2 V row — owner ruling): reset the multiplier to x1. The
     *  TD → FPS view switch runs this; the cycle law itself is untouched. */
    resetSpeed() {
      speedIdx = 0;
      return SIM_SPEEDS[0];
    },
  };
}