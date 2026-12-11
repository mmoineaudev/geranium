// GERANIUM — simulation clock (SPEC §1.10 time stop, §2.3 P3).
//
// Three-free. The render loop always runs; the simulation runs on this
// clock. Time stop (P) freezes it: step() returns 0 and the tick counter
// stops — G5 asserts the tick invariance across a 5 s stop window while
// the render loop keeps running.
//
// The world systems §1.10 freezes (enemies, projectiles, tower cooldowns,
// the day/night clock — all P5+) integrate on the dt step() returns; the
// camera, UI and build palette stay on real dt (§1.10: they stay live
// through the stop). The builder is not frozen either — P3 exit: "pause
// freezes the world but not the builder".

export function createSimClock() {
  let tick = 0;
  let simTime = 0;
  let stopped = false;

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
  };
}