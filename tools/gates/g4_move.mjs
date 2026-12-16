// GERANIUM gate G4 — movement laws (SPEC §3.1, lands with P2).
//
//   node tools/gates/g4_move.mjs
//
// Pure Node (no browser): drives the game's own movement core
// (src/player/movement.js — the exact module the FPS controller runs) and
// recomputes every §4.1 law from src/constants.js:
//   [1] constants == the §4.1 published movement row (drift alarm); sprint > walk
//   [2] accel law: v(t) = min(MOVE_ACCEL·t, target) from rest, capped, on-axis
//   [3] coast law: v decays at MOVE_FRICTION, stops in target/friction ticks,
//       never reverses; coast distance matches the recomputed law
//   [4] sprint: simulated top speed = SPRINT > WALK
//   [5] jump apex = v₀²/2g within ±5 % (card) and ±1 tick (spec), clean landing
//   [6] no tunneling: swept solve holds at clamped and extreme speed on a
//       synthetic wall and on the real island; the discrete-stepping negative
//       half MUST tunnel — a toothless check fails the gate
//   [7] island-bounds containment over 10 000 simulated frames × 2 seeds
//   [8] keybinding smoke (D17): the §1.2 bound subset (P3: FPS movement +
//       Tab view toggle + KeyP time stop; P4: Digit1–0 palette (D54/D55) + KeyH
//       hammer; P7: KeyR reload + KeyQ weapon cycle + KeyF interact;
//       D25: F1 help overlay) via physical codes only
//   [9] module contract: movement.js/keys.js stay three-free; controller.js
//       wires through them (no second key map, no second movement law)
//   [10] D31 step-up law (owner: "player should 'autoclimb' 1 block tall
//        obstacles"): a 1 m ledge never stops a walking player — crossed with
//        jump input never set, before/after published; a 2 m wall still
//        blocks (the step never fires on it); the step never commits an
//        unsupported landing (D24 foot-support invariant on a void edge)
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1/G2/G3: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as K from '../../src/constants.js';
import { decodeIslandData } from '../../src/world/island.js';
import { createVoxelCollision } from '../../src/world/collision.js';
import { createMover, PLAYER_HALF } from '../../src/player/movement.js';
import { KEY_BINDINGS, createKeyState, applyKeyCode } from '../../src/player/keys.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DT = 1 / 60;

let failures = 0;
const fail = (msg) => { failures++; console.log(`  ✗ ${msg}`); };
const ok = (msg) => console.log(`  ✓ ${msg}`);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ---------------------------------------------------------------------------
// Fixtures: clean worlds for the law tests (the real island carries the
// containment + wall tests; laws need flat ground without terrain noise).
// ---------------------------------------------------------------------------

/** Flat 64×64 world: one solid floor row (top y=1), open sky. */
function flatWorld() {
  const grid = 64;
  return {
    grid,
    maxY: 8,
    matAt(x, y, z) {
      if (x < 0 || x >= grid || z < 0 || z >= grid || y < 0 || y >= 8) return 0;
      return y === 0 ? 1 : 0;
    },
    surfaceY(x, z) {
      return x >= 0 && x < grid && z >= 0 && z < grid ? 1 : 0;
    },
  };
}

/** Flat world + a 1-column, 5 m tall wall at x=32 (top y=6): the no-tunnel
 *  arena. A 1.8 m box can neither jump (apex 2.5 m, D24) nor auto-step (1 m) it. */
function wallWorld() {
  const grid = 64;
  return {
    grid,
    maxY: 8,
    matAt(x, y, z) {
      if (x < 0 || x >= grid || z < 0 || z >= grid || y < 0 || y >= 8) return 0;
      if (y === 0) return 1; // floor row, top y=1
      if (x === 32 && y <= 5) return 1; // wall column, rows 1..5 → top y=6
      return 0;
    },
    surfaceY(x, z) {
      if (x < 0 || x >= grid || z < 0 || z >= grid) return 0;
      return x === 32 ? 6 : 1;
    },
  };
}

/** Settled mover on a fixture at (x, z) with the given floor-surface height. */
function settledMover(world, x, z, surfY) {
  const mover = createMover(world, {
    pos: { x, y: surfY + PLAYER_HALF.y + 0.05, z },
  });
  if (!mover.settle()) fail(`fixture: mover never grounded at (${x},${z})`);
  return mover;
}

const IDLE = { wishX: 0, wishZ: 0, sprint: false, jump: false };

/** Run a fixed input script; record per-frame state. */
function runScript(mover, script) {
  const frames = [];
  for (const input of script) {
    mover.step(input, DT);
    const { pos, vel } = mover.state;
    frames.push({
      px: pos.x, py: pos.y, pz: pos.z,
      vx: vel.x, vy: vel.y, vz: vel.z,
      h: Math.hypot(vel.x, vel.z),
      grounded: mover.state.grounded,
    });
  }
  return frames;
}

// ---------------------------------------------------------------------------
// Load the committed island (the same file the game loads — D3/D7).
// ---------------------------------------------------------------------------
const island = decodeIslandData(
  JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')),
);

// ---------------------------------------------------------------------------
// [1] constants.js == the §4.1 published movement row; sprint > walk.
//     A tuned constant without its §4.1 edit fails here (§2.4 discipline).
// ---------------------------------------------------------------------------
{
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const rowMatch = spec.match(/Movement[\s\S]{0,120}?<\/td><td>([^<]+)<\/td>/);
  if (!rowMatch) {
    fail('§4.1: movement row not found in SPEC.html');
  } else {
    const cell = rowMatch[1];
    const num = (re) => {
      const m = cell.match(re);
      return m ? parseFloat(m[1]) : null;
    };
    const published = {
      walk: num(/walk\s+([\d.]+)\s*m\/s/),
      sprint: num(/sprint\s+([\d.]+)\s*m\/s/),
      jump: num(/jump v₀\s+([\d.]+)\s*m\/s/),
      accel: num(/accel\s+([\d.]+)\s*m\/s²/),
      friction: num(/friction\s+([\d.]+)\s*m\/s²/),
      gravity: num(/gravity\s+([\d.]+)\s*m\/s²/),
    };
    const constants = {
      walk: K.WALK_SPEED_MPS,
      sprint: K.SPRINT_SPEED_MPS,
      jump: K.JUMP_VELOCITY_MPS,
      accel: K.MOVE_ACCEL_MPS2,
      friction: K.MOVE_FRICTION_MPS2,
      gravity: K.GRAVITY_MPS2,
    };
    let drift = 0;
    for (const key of Object.keys(published)) {
      if (published[key] === null) {
        fail(`§4.1 movement row: cannot parse "${key}" from "${cell}"`);
      } else if (published[key] !== constants[key]) {
        drift++;
        fail(`§4.1 drift: doc ${key}=${published[key]} but constants ${key}=${constants[key]}`);
      }
    }
    if (drift === 0) {
      ok(`§4.1 movement row == constants.js (walk ${constants.walk} · sprint ${constants.sprint} · v₀ ${constants.jump} · accel ${constants.accel} · friction ${constants.friction} · gravity ${constants.gravity})`);
    }
  }

  if (K.SPRINT_SPEED_MPS > K.WALK_SPEED_MPS) {
    ok(`sprint (${K.SPRINT_SPEED_MPS}) > walk (${K.WALK_SPEED_MPS})`);
  } else {
    fail(`sprint (${K.SPRINT_SPEED_MPS}) must exceed walk (${K.WALK_SPEED_MPS})`);
  }
  for (const [name, v] of Object.entries({
    walk: K.WALK_SPEED_MPS, sprint: K.SPRINT_SPEED_MPS, jump: K.JUMP_VELOCITY_MPS,
    accel: K.MOVE_ACCEL_MPS2, friction: K.MOVE_FRICTION_MPS2, gravity: K.GRAVITY_MPS2,
  })) {
    if (!Number.isFinite(v) || v <= 0) fail(`constant ${name} = ${v} (must be finite and > 0)`);
  }
}

// ---------------------------------------------------------------------------
// [2] Accel law: from rest, held input → v(t) = min(accel·t, target).
// ---------------------------------------------------------------------------
{
  const world = flatWorld();
  const mover = settledMover(world, 32.5, 32.5, 1);
  const script = Array.from({ length: 120 }, () => ({
    wishX: 1, wishZ: 0, sprint: false, jump: false,
  }));
  const frames = runScript(mover, script);

  let bad = 0;
  let firstBad = '';
  for (const n of [1, 2, 3, 5, 6, 7, 30, 60, 119]) {
    const want = Math.min(K.MOVE_ACCEL_MPS2 * n * DT, K.WALK_SPEED_MPS);
    const got = frames[n - 1].h;
    if (!near(got, want, 1e-9)) {
      bad++;
      if (!firstBad) firstBad = `tick ${n}: v=${got} want ${want}`;
    }
    if (Math.abs(frames[n - 1].vz) > 1e-12) {
      bad++;
      if (!firstBad) firstBad = `tick ${n}: lateral drift vz=${frames[n - 1].vz}`;
    }
  }
  // time-to-target: the first tick that reaches the walk cap
  const firstCap = frames.findIndex((f) => f.h >= K.WALK_SPEED_MPS - 1e-9) + 1;
  const wantCap = Math.ceil(K.WALK_SPEED_MPS / (K.MOVE_ACCEL_MPS2 * DT));
  if (firstCap !== wantCap) {
    bad++;
    if (!firstBad) firstBad = `cap reached at tick ${firstCap}, law says ${wantCap}`;
  }
  if (bad > 0) fail(`accel law broken: ${firstBad}${bad > 1 ? ` (+${bad - 1} more)` : ''}`);
  else ok(`accel law: v(t) = min(${K.MOVE_ACCEL_MPS2}·t, ${K.WALK_SPEED_MPS}) from rest, capped at tick ${wantCap}, zero lateral drift`);
}

// ---------------------------------------------------------------------------
// [3] Coast law: release input → v decays at friction, stops, never reverses;
//     coast distance matches the recomputed discrete law.
// ---------------------------------------------------------------------------
{
  const world = flatWorld();
  const mover = settledMover(world, 32.5, 32.5, 1);
  const hold = Array.from({ length: 6 }, () => ({
    wishX: 1, wishZ: 0, sprint: false, jump: false,
  }));
  const coast = Array.from({ length: 40 }, () => IDLE);
  const frames = runScript(mover, [...hold, ...coast]);
  const v0 = frames[hold.length - 1].h; // speed at the moment of release
  if (!near(v0, K.WALK_SPEED_MPS, 1e-9)) {
    fail(`coast setup: pre-release speed ${v0} != ${K.WALK_SPEED_MPS}`);
  } else {
    let bad = 0;
    let firstBad = '';
    let kStop = -1;
    let dist = 0;
    let prev = { x: frames[hold.length - 1].px, z: frames[hold.length - 1].pz };
    for (let k = 1; k <= coast.length; k++) {
      const f = frames[hold.length - 1 + k];
      const want = Math.max(0, v0 - K.MOVE_FRICTION_MPS2 * k * DT);
      if (!near(f.h, want, 1e-9)) {
        bad++;
        if (!firstBad) firstBad = `release tick ${k}: v=${f.h} want ${want}`;
      }
      if (f.vx < -1e-12) {
        bad++;
        if (!firstBad) firstBad = `release tick ${k}: velocity reversed (vx=${f.vx})`;
      }
      if (kStop < 0 && f.h < 1e-9) kStop = k;
      dist += Math.hypot(f.px - prev.x, f.pz - prev.z);
      prev = { x: f.px, z: f.pz };
    }
    const wantStop = Math.ceil(v0 / (K.MOVE_FRICTION_MPS2 * DT));
    if (kStop !== wantStop) {
      bad++;
      if (!firstBad) firstBad = `stopped at tick ${kStop}, law says ${wantStop}`;
    }
    // discrete law recomputed in closed form: Σ max(0, v₀ − f·k·dt)·dt
    let wantDist = 0;
    for (let k = 1; k <= coast.length; k++) {
      wantDist += Math.max(0, v0 - K.MOVE_FRICTION_MPS2 * k * DT) * DT;
    }
    if (!near(dist, wantDist, 1e-6)) {
      bad++;
      if (!firstBad) firstBad = `coast distance ${dist} != recomputed law ${wantDist}`;
    }
    if (bad > 0) fail(`coast law broken: ${firstBad}${bad > 1 ? ` (+${bad - 1} more)` : ''}`);
    else {
      const continuum = (v0 * v0) / (2 * K.MOVE_FRICTION_MPS2);
      ok(`coast law: stops in ${kStop} ticks (= v/f), never reverses, distance ${dist.toFixed(4)} m == recomputed law (continuum v²/2f = ${continuum.toFixed(4)} m)`);
    }
  }
}

// ---------------------------------------------------------------------------
// [4] Sprint: simulated top speed = SPRINT, strictly above the walk cap.
// ---------------------------------------------------------------------------
{
  const world = flatWorld();
  const mover = settledMover(world, 32.5, 32.5, 1);
  const script = Array.from({ length: 200 }, () => ({
    wishX: 1, wishZ: 0, sprint: true, jump: false,
  }));
  const frames = runScript(mover, script);
  const top = Math.max(...frames.map((f) => f.h));
  const firstCap = frames.findIndex((f) => f.h >= K.SPRINT_SPEED_MPS - 1e-9) + 1;
  const wantCap = Math.ceil(K.SPRINT_SPEED_MPS / (K.MOVE_ACCEL_MPS2 * DT));
  if (!near(top, K.SPRINT_SPEED_MPS, 1e-9)) {
    fail(`sprint top speed ${top} != ${K.SPRINT_SPEED_MPS}`);
  } else if (top <= K.WALK_SPEED_MPS) {
    fail(`sprint top speed ${top} must exceed walk ${K.WALK_SPEED_MPS}`);
  } else if (firstCap !== wantCap) {
    fail(`sprint cap reached at tick ${firstCap}, law says ${wantCap}`);
  } else {
    ok(`sprint: top speed ${top} m/s (> walk ${K.WALK_SPEED_MPS}), capped at tick ${wantCap}`);
  }
}

// ---------------------------------------------------------------------------
// [5] Jump apex = v₀²/2g within ±5 % (card) and ±1 tick (spec §3.1), clean
//     landing, no penetration mid-flight. Fixture + real-island cross-check.
// ---------------------------------------------------------------------------
{
  const analytic = (K.JUMP_VELOCITY_MPS ** 2) / (2 * K.GRAVITY_MPS2);
  // the gate's own semi-implicit Euler recompute of the same law
  let ey = 0;
  let apexEuler = 0;
  for (let n = 1; n <= 120; n++) {
    ey += (K.JUMP_VELOCITY_MPS - n * K.GRAVITY_MPS2 * DT) * DT;
    if (ey > apexEuler) apexEuler = ey;
  }
  const tolPct = 0.05 * analytic;
  const tolTick = K.JUMP_VELOCITY_MPS * DT; // one tick of travel at launch speed

  const jumpScript = [
    { wishX: 0, wishZ: 0, sprint: false, jump: true },
    ...Array.from({ length: 119 }, () => IDLE),
  ];

  const checkJump = (label, mover, col) => {
    const y0 = mover.state.pos.y;
    let apex = -Infinity;
    let apexFrame = -1;
    let landFrame = -1;
    let landY = 0;
    let penetrated = 0;
    // step frame-by-frame: the penetration probe must run DURING the flight
    for (let i = 0; i < jumpScript.length; i++) {
      mover.step(jumpScript[i], DT);
      const s = mover.state;
      if (s.pos.y - y0 > apex) { apex = s.pos.y - y0; apexFrame = i; }
      if (col.overlapsSolid(s.pos, PLAYER_HALF)) penetrated++;
      if (landFrame < 0 && i > apexFrame && s.grounded) { landFrame = i; landY = s.pos.y; }
    }
    const bad = [];
    if (!near(apex, apexEuler, 1e-9)) bad.push(`apex ${apex} != Euler recompute ${apexEuler}`);
    if (Math.abs(apex - analytic) > tolPct) bad.push(`apex ${apex} outside ±5 % of v₀²/2g = ${analytic}`);
    if (Math.abs(apex - analytic) > tolTick) bad.push(`apex ${apex} outside ±1 tick (${tolTick}) of v₀²/2g`);
    if (landFrame < 0) bad.push('never landed');
    else if (!near(landY, y0, 0.01)) bad.push(`landed at y=${landY}, started at ${y0}`);
    if (penetrated > 0) bad.push(`${penetrated} frames inside a voxel`);
    if (bad.length > 0) fail(`${label}: ${bad.join('; ')}`);
    else {
      ok(`${label}: apex ${apex.toFixed(4)} m (v₀²/2g = ${analytic.toFixed(4)}, Δ = ${Math.abs(apex - analytic).toFixed(4)} ≤ 5 % & ≤ 1 tick), landed clean at tick ${landFrame}`);
    }
  };

  // flat fixture
  {
    const world = flatWorld();
    const mover = settledMover(world, 32.5, 32.5, 1);
    checkJump('jump (flat fixture)', mover, createVoxelCollision(world));
  }
  // real island: the cottage plateau (flat, G3-verified)
  {
    const c = island.meta.cottage;
    const mover = settledMover(
      island, c.x + 0.5, c.z + 0.5, island.surfaceY(c.x, c.z),
    );
    checkJump('jump (real island, cottage plateau)', mover, createVoxelCollision(island));
  }
}

// ---------------------------------------------------------------------------
// [6] No tunneling. Swept solve holds at clamped and extreme speed; the
//     discrete-stepping negative half MUST tunnel (spec §3.1: "the
//     discrete-stepping negative half must FAIL").
// ---------------------------------------------------------------------------
{
  const half = PLAYER_HALF;
  const faceX = 33; // east face of the wall column x=32 in wallWorld()
  const startX = 36.5;
  const surf = 1;

  const wallCheck = (label, mover, col) => {
    let bad = 0;
    let firstBad = '';
    let hits = 0;
    for (let f = 0; f < 40; f++) {
      const info = mover.step({ wishX: -1, wishZ: 0, sprint: true, jump: false }, K.FRAME_DELTA_CAP_S);
      if (info.hitX) hits++;
      const p = mover.state.pos;
      if (col.overlapsSolid(p, half)) {
        bad++;
        if (!firstBad) firstBad = `frame ${f}: inside a voxel (x=${p.x.toFixed(3)})`;
      }
      if (p.x - half.x < faceX - 0.01) {
        bad++;
        if (!firstBad) firstBad = `frame ${f}: past the wall face (west edge ${ (p.x - half.x).toFixed(3) } < ${faceX})`;
      }
    }
    if (hits === 0) {
      fail(`${label}: never hit the wall in 40 frames — the test never engaged`);
    } else if (bad > 0) {
      fail(`${label}: ${firstBad}${bad > 1 ? ` (+${bad - 1} more)` : ''}`);
    } else {
      ok(`${label}: blocked at the wall face for 40 frames, never penetrated`);
    }
  };

  // 6a. clamped speed: sprint 12 m/s × Δt cap 0.1 s = 1.2 m/frame, sustained
  //     (D37: was 6 m/s → 0.6 m/frame; the constant moved, the check did not)
  {
    const world = wallWorld();
    const mover = settledMover(world, startX, 32.5, surf);
    wallCheck('swept, clamped speed (1.2 m/frame × 40)', mover, createVoxelCollision(world));
  }

  // 6b. extreme single step: forced −2000 m/s × 0.1 s ≈ 200 m requested in
  //     one frame — far beyond any legal displacement; the solver must hold
  {
    const world = wallWorld();
    const mover = settledMover(world, startX, 32.5, surf);
    mover.state.vel.x = -2000; // test-only poke: the solver must never tunnel
    const info = mover.step(IDLE, K.FRAME_DELTA_CAP_S);
    const p = mover.state.pos;
    const col = createVoxelCollision(world);
    if (!info.hitX) fail('swept, extreme step: wall never engaged');
    else if (col.overlapsSolid(p, half)) fail(`swept, extreme step: ended inside a voxel (x=${p.x.toFixed(3)})`);
    else if (p.x - half.x < faceX - 0.01) fail(`swept, extreme step: ended past the face (x=${p.x.toFixed(3)})`);
    else ok(`swept, extreme step: ~200 m requested in one frame, stopped at x=${p.x.toFixed(3)} (face ${faceX})`);
  }

  // 6c. NEGATIVE CONTROLS — discrete stepping (pos += v·dt, no sweep) must
  //     tunnel. If either control survives, the no-tunneling check has no
  //     teeth and the gate fails.
  {
    const world = wallWorld();
    const col = createVoxelCollision(world);
    const y = surf + half.y + 0.001;
    // control 1: a 4 m single step lands INSIDE the wall column
    const p1 = { x: startX - 4, y, z: 32.5 };
    const inside = col.overlapsSolid(p1, half);
    // control 2: a 200 m step jumps clean over the whole island
    const p2 = { x: startX - 200, y, z: 32.5 };
    const over = p2.x - half.x < faceX;
    if (!inside || !over) {
      fail(`discrete-stepping negative control survived (inside-wall=${inside}, over-wall=${over}) — the no-tunneling check has no teeth`);
    } else {
      ok('discrete-stepping negative control: 4 m step lands inside the wall, 200 m step passes clean over it — the swept check has teeth');
    }
  }

  // 6d. real island: a ≥3 m step-up wall west of the corridor, approached from
  //     the east over a clean runway — the swept solve must stop the mover on
  //     the face and never tunnel it.
  //     D29: re-derived against the new first leg (8,192)→(36,202). The old
  //     wall (z=200, x=27, cliff-blend edge 8→5) is gone with the old route.
  //     The scan keys off surfaceY (the WALKABLE surface), not heightAt:
  //     heightAt sees the cave ceiling over the tunnel and would pick a portal
  //     the mover slides through. Each candidate must also have an overhang-free
  //     east runway (solid top ≤ surface + 2) so the approach is clean.
  //     Old→new published in the ok line.
  {
    const solidTopAt = (x, z) => {
      let t = -1;
      for (let y = 0; y <= 30; y++) if (island.isSolid(x, y, z)) t = y;
      return t;
    };
    let wallZ = -1;
    let wallX = -1;
    for (let z = 190; z <= 205 && wallX < 0; z++) {
      for (let x = 32; x > 2; x--) {
        if (island.surfaceY(x, z) - island.surfaceY(x + 1, z) < 3) continue;
        let clean = true;
        for (let o = 1; o <= 3; o++) {
          const xx = x + o;
          if (solidTopAt(xx, z) > island.surfaceY(xx, z) + 2) { clean = false; break; }
        }
        if (clean) { wallZ = z; wallX = x; break; }
      }
    }
    if (wallX < 0) {
      fail('real-island no-tunnel: no ≥3 m wall with a clean runway found west of the corridor');
    } else {
      const z = wallZ;
      const step = island.surfaceY(wallX, z) - island.surfaceY(wallX + 1, z);
      const faceReal = wallX + 1; // east face of the wall column
      const startXReal = wallX + 3.5; // three columns of runway
      const mover = settledMover(island, startXReal, z + 0.5, island.surfaceY(wallX + 3, z));
      const col = createVoxelCollision(island);
      let bad = 0;
      let firstBad = '';
      let hits = 0;
      let stepped = 0;
      for (let f = 0; f < 30; f++) {
        const info = mover.step({ wishX: -1, wishZ: 0, sprint: true, jump: false }, K.FRAME_DELTA_CAP_S);
        if (info.hitX) hits++;
        if (info.stepped) stepped++;
        const p = mover.state.pos;
        if (col.overlapsSolid(p, half)) {
          bad++;
          if (!firstBad) firstBad = `frame ${f}: inside a voxel`;
        }
        if (p.x - half.x < faceReal - 0.01) {
          bad++;
          if (!firstBad) firstBad = `frame ${f}: past the wall face (west edge ${(p.x - half.x).toFixed(3)} < ${faceReal})`;
        }
      }
      if (hits === 0) fail('real-island no-tunnel: wall never engaged');
      else if (bad > 0) fail(`real-island no-tunnel: ${firstBad}${bad > 1 ? ` (+${bad - 1} more)` : ''}`);
      else ok(`real-island no-tunnel: ${step} m wall at x=${wallX} (z=${z}, surface ${island.surfaceY(wallX, z)}→${island.surfaceY(wallX + 1, z)}) held for 30 frames (auto-step climbed ${stepped} edge(s) on the clean runway)`);
    }
  }
}

// ---------------------------------------------------------------------------
// [7] Island-bounds containment: 10 000 simulated frames × 2 seeds of
//     chaotic input. The player never leaves the island grid, never ends up
//     inside a voxel, never falls out of the world, never grounds without a
//     land column under the foot AABB (D24 foot-support invariant; the body
//     centre may overhang void — a cliff-lip perch) — and actually roams.
// ---------------------------------------------------------------------------
{
  function mulberry32(seed) {
    let a = seed | 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function containmentRun(seed, totalFrames) {
    const rnd = mulberry32(seed);
    const c = island.meta.cottage;
    const mover = createMover(island, {
      pos: {
        x: c.x + 0.5,
        y: island.surfaceY(c.x, c.z) + PLAYER_HALF.y + 0.05,
        z: c.z + 0.5,
      },
    });
    mover.settle();
    const col = createVoxelCollision(island);
    const half = PLAYER_HALF;
    let angle = rnd() * Math.PI * 2;
    let pathLen = 0;
    let rescues = 0;
    let clamps = 0;
    let steps = 0;
    let supportViolations = 0;
    let staleFlagFrames = 0;
    let prevZeroSup = false;
    let maxSpeed = 0;
    let prev = { x: mover.state.pos.x, z: mover.state.pos.z };
    const problems = [];
    const note = (msg) => {
      if (problems.length < 5) problems.push(msg);
    };
    for (let f = 0; f < totalFrames; f++) {
      angle += (rnd() - 0.5) * 1.4;
      const sprint = rnd() < 0.5;
      const jump = mover.state.grounded && rnd() < 0.06;
      const dt = f % 101 === 100 ? K.FRAME_DELTA_CAP_S : DT; // legal Δt spikes
      const info = mover.step(
        { wishX: Math.cos(angle), wishZ: Math.sin(angle), sprint, jump },
        dt,
      );
      const p = mover.state.pos;
      const v = mover.state.vel;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
        note(`frame ${f}: non-finite position`);
      }
      if (p.x < half.x - 1e-9 || p.x > island.grid - half.x + 1e-9) {
        note(`frame ${f}: x=${p.x.toFixed(3)} outside the island grid`);
      }
      if (p.z < half.z - 1e-9 || p.z > island.grid - half.z + 1e-9) {
        note(`frame ${f}: z=${p.z.toFixed(3)} outside the island grid`);
      }
      if (p.y < K.SEA_LEVEL_Y - 2 || p.y > island.maxY + 13) {
        note(`frame ${f}: y=${p.y.toFixed(3)} outside the world column`);
      }
      if (col.overlapsSolid(p, half)) {
        note(`frame ${f}: inside a voxel at (${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)})`);
      }
      // D24 foot-support invariant: grounded → a land column (surfaceY > 0)
      // under the foot AABB; the body centre may overhang void (cliff-lip
      // perch). Zero land support while grounded = hard FAIL (water-walk).
      // Refinement (comment 44 B allows refining; the invariant remains):
      // the test runs on PHYSICAL grounding — the kernel's own support probe
      // at the final foot AABB. A stale info.grounded flag with zero
      // physical support is a same-frame slide-off TRANSITION (movement.js:135
      // sets grounded on the Y-sweep hitY regardless of the final X/Z-slide
      // position), not a stance: isolated occurrences are counted and
      // published, never failed. Any physically supported zero-land-support
      // frame — or a zero-support run longer than one frame — remains a hard
      // FAIL, so water-walking and any future solver change that lets the
      // player rest over the void still cannot pass.
      let zeroSupFrame = false;
      if (info.grounded) {
        const cols = [
          [Math.floor(p.x - PLAYER_HALF.x), Math.floor(p.z - PLAYER_HALF.z)],
          [Math.floor(p.x + PLAYER_HALF.x), Math.floor(p.z - PLAYER_HALF.z)],
          [Math.floor(p.x - PLAYER_HALF.x), Math.floor(p.z + PLAYER_HALF.z)],
          [Math.floor(p.x + PLAYER_HALF.x), Math.floor(p.z + PLAYER_HALF.z)],
        ];
        if (!cols.some(([cx, cz]) => island.surfaceY(cx, cz) > 0)) {
          zeroSupFrame = true;
          if (col.grounded(p, half)) {
            supportViolations++;
            note(`frame ${f}: grounded over the sea/void — no land support under the foot AABB`);
          } else if (prevZeroSup) {
            supportViolations++;
            note(`frame ${f}: grounded over the sea/void — sustained zero-support run (> 1 frame, physically unsupported)`);
          } else {
            staleFlagFrames++;
          }
        }
      }
      prevZeroSup = zeroSupFrame;
      pathLen += Math.hypot(p.x - prev.x, p.z - prev.z);
      prev = { x: p.x, z: p.z };
      if (info.rescued) rescues++;
      if (info.clamped) clamps++;
      if (info.stepped) steps++;
      maxSpeed = Math.max(maxSpeed, Math.hypot(v.x, v.z));
    }
    return { problems, supportViolations, staleFlagFrames, pathLen, rescues, clamps, steps, maxSpeed, final: mover.state.pos };
  }

  const FRAMES = 10_000;
  for (const seed of [1337, 424242]) {
    const r = containmentRun(seed, FRAMES);
    if (r.problems.length > 0) {
      fail(`containment seed ${seed}: ${r.problems.join(' | ')}`);
    } else if (r.pathLen < 50) {
      fail(`containment seed ${seed}: player only roamed ${r.pathLen.toFixed(1)} m — the sim never exercised movement`);
    } else {
      ok(`containment seed ${seed}: ${FRAMES} frames, ${r.pathLen.toFixed(0)} m roamed, ${r.rescues} fall rescues, ${r.clamps} grid clamps, ${r.steps} auto-steps, max speed ${r.maxSpeed.toFixed(2)} m/s — never left the island; D24 foot-support invariant: ${r.supportViolations} violations; ${r.staleFlagFrames} isolated stale-flag transition frame(s) over the void (physically unsupported, self-corrected next frame — not stances)`);
    }
  }
}

// ---------------------------------------------------------------------------
// [8] Keybinding smoke (D17): the §1.2 FPS subset, physical codes only.
// ---------------------------------------------------------------------------
{
  const want = {
    KeyW: 'forward',
    KeyA: 'left',
    KeyS: 'back',
    KeyD: 'right',
    ShiftLeft: 'sprint',
    ShiftRight: 'sprint',
    Space: 'jump',
    Tab: 'toggleView', // P3 (§1.2): switch FPS ↔ TD view
    KeyP: 'toggleTimeStop', // P3 (§1.2): time stop (§1.10)
    KeyV: 'cycleSpeed', // D38/D52 (§1.2): sim speed — x1 → x2 → x3 → x4 → x5 → x1 (§1.10)
    Digit1: 'arm1', // P4 (§1.2): arm tower ghost for palette slots 1–0 (§1.5, D54/D55)
    Digit2: 'arm2',
    Digit3: 'arm3',
    Digit4: 'arm4',
    Digit5: 'arm5',
    Digit6: 'arm6',
    Digit7: 'arm7',
    Digit8: 'arm8', // D54/D55: ten palette slots — 8, 9 and 0 take slots 8/9/10
    Digit9: 'arm9',
    Digit0: 'arm10',
    KeyH: 'hammer', // P4 (§1.2): hammer mode — upgrade placed towers (§1.5)
    Enter: 'callWave', // P5 (§1.2): ring the wave from anywhere (D12 dusk flow = P7)
    KeyR: 'reload', // P7 (§1.2): reload — draws from the reserve (D15)
    KeyQ: 'cycleWeapon', // P7 (§1.2): Q / wheel cycle owned weapons
    KeyF: 'interact', // P7 (§1.2): F interact — cottage shop / mine rock (§4.7)
    Escape: 'pause', // P8 (§1.2): pause menu — resume, homestead, quit run
    F1: 'toggleHelp', // D25 (§1.2): help overlay — toggle; sim frozen while open
  };
  const got = { ...KEY_BINDINGS };
  const keysGot = Object.keys(got).sort();
  const keysWant = Object.keys(want).sort();
  if (JSON.stringify(keysGot) !== JSON.stringify(keysWant)) {
    fail(`KEY_BINDINGS codes ${JSON.stringify(keysGot)} != §1.2 bound subset ${JSON.stringify(keysWant)}`);
  } else {
    let mismatch = 0;
    for (const code of keysWant) {
      if (got[code] !== want[code]) mismatch++;
    }
    if (mismatch > 0) fail(`${mismatch} binding(s) point at the wrong action`);
    else ok(`§1.2 bindings exact: WASD + both Shifts + Space + Tab + KeyP + KeyV + Digit1–0 + KeyH + Enter + KeyR/Q/F + Escape + F1 (${keysWant.length} codes → ${new Set(Object.values(want)).size} actions)`);
  }

  // AZERTY safety (D17): the MOVEMENT cluster must be bound by physical
  // position (KeyW/KeyA/KeyS/KeyD → forward/left/back/right), never by a
  // layout-shifted label position. P7 notes: KeyQ is bound for weapon
  // cycling (§1.2) — a non-movement action — so the trap tests the movement
  // actions, not the whole map; a movement action on KeyZ/KeyQ still fails.
  const MOVE_ACTIONS = ['forward', 'left', 'back', 'right', 'sprint', 'jump'];
  const trap = MOVE_ACTIONS.filter((a) =>
    ['KeyZ', 'KeyQ'].some((code) => KEY_BINDINGS[code] === a));
  if (trap.length > 0) {
    fail(`AZERTY trap: movement action(s) ${trap.join(', ')} bound to KeyZ/KeyQ — movement must use the physical WASD positions`);
  } else {
    ok('AZERTY-safe: movement bound to physical WASD positions only (event.code; KeyQ weapon-cycle is a non-movement §1.2 binding)');
  }

  // state machine: toggling, unbound codes ignored
  const st = createKeyState();
  if (Object.values(st).some(Boolean)) fail('createKeyState is not all-false');
  const bound = applyKeyCode(st, 'KeyW', true);
  if (!bound || st.forward !== true) fail('KeyW down did not set forward');
  const unbound = applyKeyCode(st, 'ArrowUp', true);
  const unbound2 = applyKeyCode(st, 'Home', true); // P3 binds Tab + KeyP; probe a code still unbound
  const release = applyKeyCode(st, 'KeyW', false);
  if (unbound || unbound2) fail('unbound code reported as bound');
  if (st.left !== false || st.right !== false) fail('unbound code touched the state');
  if (!release || st.forward !== false) fail('KeyW up did not clear forward');
  // Known simple-map behaviour (documented): releasing either Shift clears
  // sprint even while the other is still held — P2 keeps one flat map; a
  // held-set refinement lands with P3 if it ever matters.
  applyKeyCode(st, 'ShiftLeft', true);
  applyKeyCode(st, 'ShiftRight', true);
  applyKeyCode(st, 'ShiftLeft', false);
  if (st.sprint !== false) fail('Shift release did not clear sprint');
  ok('key state machine: toggles correctly, unbound codes never touch the state');
}

// ---------------------------------------------------------------------------
// [9] Module contract: movement.js/keys.js stay three-free (Node-importable,
//     like world/), and controller.js wires through them — one key map, one
//     movement law, no second implementation.
// ---------------------------------------------------------------------------
{
  for (const rel of ['src/player/movement.js', 'src/player/keys.js']) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    if (/from\s+['"]three|import\s+['"]three/.test(src)) {
      fail(`${rel} imports three — it must stay Node-importable (G4 runs it in plain Node)`);
    }
  }
  ok('movement.js + keys.js are three-free (plain-Node importable)');

  const ctrl = readFileSync(join(ROOT, 'src/player/controller.js'), 'utf8');
  const wires =
    /from '\.\/movement\.js'/.test(ctrl) && /from '\.\/keys\.js'/.test(ctrl);
  if (!wires) {
    fail('controller.js must import movement.js and keys.js (no second key map / movement law)');
  } else {
    ok('controller.js wires through movement.js + keys.js');
  }
}

// ---------------------------------------------------------------------------
// [10] D31 step-up law. Owner ruling lifts D24's exclusion: a 1-block ledge
//      must never stop the player. The step is a position correction only —
//      [2]–[4] re-verify the §4.1 laws on clean fixtures.
// ---------------------------------------------------------------------------
{
  /** Flat 64×64 world + solid rows filling [x0..x1]×[z0..z1] up to top y. */
  function ledgeWorld(x0, x1, top, z0 = 0, z1 = 63) {
    const grid = 64;
    return {
      grid,
      maxY: 8,
      matAt(x, y, z) {
        if (x < 0 || x >= grid || z < 0 || z >= grid || y < 0 || y >= 8) return 0;
        if (y === 0) return 1; // floor row, top y=1
        if (x >= x0 && x <= x1 && z >= z0 && z <= z1 && y >= 1 && y < top) return 1;
        return 0;
      },
      surfaceY(x, z) {
        if (x < 0 || x >= grid || z < 0 || z >= grid) return 0;
        return x >= x0 && x <= x1 && z >= z0 && z <= z1 ? top : 1;
      },
    };
  }

  /** Walk `frames` frames in the (wx, wz) direction — jump input NEVER set.
   *  Returns { crossedAt, steps, insideFrames, noSupportFrames, before,
   *  after, maxX }. A frame counts as "crossed" when the predicate says so. */
  function walk(world, startX, startZ, surfY, wx, wz, frames, crossed) {
    const col = createVoxelCollision(world);
    const mover = createMover(world, {
      pos: { x: startX, y: surfY + PLAYER_HALF.y + 0.05, z: startZ },
    });
    if (!mover.settle()) fail('step fixture: mover never grounded at spawn');
    const before = { ...mover.state.pos };
    const len = Math.hypot(wx, wz) || 1;
    let steps = 0;
    let crossedAt = null;
    let insideFrames = 0;
    let noSupportFrames = 0; // hard: physically grounded over void / sustained run
    let staleFlagFrames = 0; // isolated slide-off transitions ([7]'s refinement)
    let prevZeroSup = false;
    let maxX = startX;
    for (let f = 0; f < frames; f++) {
      const info = mover.step({ wishX: wx / len, wishZ: wz / len, sprint: false, jump: false }, DT);
      if (info.stepped) steps++;
      const p = mover.state.pos;
      maxX = Math.max(maxX, p.x);
      if (col.overlapsSolid(p, PLAYER_HALF)) insideFrames++;
      // D24 foot-support invariant ([7]'s refinement): zero land support
      // under the foot AABB while grounded. The kernel's own probe at the
      // final position decides: physically grounded over the void — or a
      // zero-support run longer than one frame — is a hard FAIL; an
      // isolated stale-flag slide-off transition (the Y-sweep hitY sets
      // grounded regardless of the final X/Z-slide position) is counted
      // and published, never failed.
      let zeroSup = false;
      if (info.grounded) {
        const cx0 = Math.floor(p.x - PLAYER_HALF.x);
        const cx1 = Math.floor(p.x + PLAYER_HALF.x);
        const cz0 = Math.floor(p.z - PLAYER_HALF.z);
        const cz1 = Math.floor(p.z + PLAYER_HALF.z);
        let supported = false;
        for (const cx of [cx0, cx1]) {
          for (const cz of [cz0, cz1]) {
            if (world.surfaceY(cx, cz) > 0) supported = true;
          }
        }
        if (!supported) {
          zeroSup = true;
          if (col.grounded(p, PLAYER_HALF) || prevZeroSup) noSupportFrames++;
          else staleFlagFrames++;
        }
      }
      prevZeroSup = zeroSup;
      if (crossedAt === null && crossed(p, f)) crossedAt = f;
    }
    return {
      crossedAt,
      steps,
      insideFrames,
      noSupportFrames,
      staleFlagFrames,
      before,
      after: { ...mover.state.pos },
      maxX,
    };
  }

  // (a) 1-block column wall across the whole z lane (rows y=1, top y=2):
  //     the owner's "1 block tall obstacle". Cross it with no jump input.
  {
    const world = ledgeWorld(32, 32, 2);
    const r = walk(world, 28.5, 32.5, 1, 1, 0, 240, (p) => p.x > 33);
    if (r.crossedAt === null) {
      fail(`step-up (a): the player never crossed a 1-block ledge (x pinned at ${r.after.x.toFixed(2)} against the face at x=32)`);
    } else if (r.steps < 1) {
      fail('step-up (a): crossed without a single auto-step — the ledge was not stepped');
    } else if (r.insideFrames > 0) {
      fail(`step-up (a): ${r.insideFrames} frame(s) inside a voxel`);
    } else {
      ok(
        `step-up (a) 1-block ledge: crossed at frame ${r.crossedAt} (steps=${r.steps}, jump never pressed); ` +
          `before (${r.before.x.toFixed(2)},${r.before.y.toFixed(2)},${r.before.z.toFixed(2)}) → after (${r.after.x.toFixed(2)},${r.after.y.toFixed(2)},${r.after.z.toFixed(2)})`,
      );
    }
  }

  // (b) Full terrace +1 m (the island's real edge case — slopeLaw maxdh ≤ 1):
  //     climb and stay up there.
  {
    const world = ledgeWorld(32, 63, 2);
    const r = walk(world, 28.5, 32.5, 1, 1, 0, 240, (p) => p.x > 34 && p.y > 2.5);
    if (r.crossedAt === null) {
      fail(`step-up (b): the player never climbed the +1 m terrace (x pinned at ${r.after.x.toFixed(2)})`);
    } else if (r.steps < 1 || r.insideFrames > 0) {
      fail(`step-up (b): steps=${r.steps}, inside-voxel frames=${r.insideFrames}`);
    } else {
      ok(
        `step-up (b) +1 m terrace: climbed at frame ${r.crossedAt} (steps=${r.steps}); ` +
          `before (${r.before.x.toFixed(2)},${r.before.y.toFixed(2)},${r.before.z.toFixed(2)}) → after (${r.after.x.toFixed(2)},${r.after.y.toFixed(2)},${r.after.z.toFixed(2)}) — standing on the terrace`,
      );
    }
  }

  // (c) A 2 m wall (rows y=1..2, top y=3) still blocks: the step must not
  //     fire on it at all — nothing taller than 1 m is ever lifted over.
  {
    const world = ledgeWorld(32, 32, 3);
    const r = walk(world, 28.5, 32.5, 1, 1, 0, 240, (p) => p.x > 32.5);
    if (r.crossedAt !== null) {
      fail(`step-up (c): the player got over a 2 m wall (crossed at frame ${r.crossedAt}) — the step lifted taller than 1 m`);
    } else if (r.steps !== 0) {
      fail(`step-up (c): ${r.steps} step(s) fired against a 2 m wall — the step must not fire on anything taller than 1 m`);
    } else if (r.after.x > 32 - PLAYER_HALF.x + 0.02) {
      fail(`step-up (c): the player penetrated the wall face (x=${r.after.x.toFixed(2)})`);
    } else {
      ok(
        `step-up (c) 2 m wall: still blocked — steps=0, x pinned at ${r.after.x.toFixed(2)} against the face at x=32 (2 m structures still require the jump, apex 2.5 m)`,
      );
    }
  }

  // (d) Diagonal approach onto a 1×1 column (corner clip): the classic voxel
  //     step handles the diagonal too.
  {
    const world = ledgeWorld(32, 32, 2, 32, 32); // a lone 1×1 column at (32,32)
    const r = walk(world, 28.5, 28.5, 1, 1, 1, 300, (p) => p.x > 33.5 && p.z > 33.5);
    if (r.crossedAt === null) {
      fail(`step-up (d): the player never crossed a 1-block column on a diagonal approach (x=${r.after.x.toFixed(2)}, z=${r.after.z.toFixed(2)})`);
    } else if (r.steps < 1 || r.insideFrames > 0) {
      fail(`step-up (d): steps=${r.steps}, inside-voxel frames=${r.insideFrames}`);
    } else {
      ok(
        `step-up (d) diagonal 1×1 column: crossed at frame ${r.crossedAt} (steps=${r.steps}); ` +
          `before (${r.before.x.toFixed(2)},${r.before.y.toFixed(2)},${r.before.z.toFixed(2)}) → after (${r.after.x.toFixed(2)},${r.after.y.toFixed(2)},${r.after.z.toFixed(2)})`,
      );
    }
  }

  // (e) Void-edge negative: floor ends at x=32 with a floating 1 m block on
  //     the cliff edge and void beyond. The step may perch the player on the
  //     block (D24 cliff-lip refinement) but must NEVER commit a landing
  //     without foot support, and the mover must never end up inside a voxel.
  {
    const grid = 64;
    const voidWorld = {
      grid,
      maxY: 8,
      matAt(x, y, z) {
        if (x < 0 || x >= grid || z < 0 || z >= grid || y < 0 || y >= 8) return 0;
        if (y === 0 && x < 32) return 1; // floor only up to the cliff
        if (x === 32 && y === 1) return 1; // the floating 1 m block (top y=2)
        return 0;
      },
      surfaceY(x, z) {
        if (x < 0 || x >= grid || z < 0 || z >= grid) return 0;
        if (x < 32) return 1;
        if (x === 32) return 2;
        return 0; // void
      },
    };
    const r = walk(voidWorld, 28.5, 32.5, 1, 1, 0, 360, () => false);
    if (r.insideFrames > 0) {
      fail(`step-up (e): ${r.insideFrames} frame(s) inside a voxel on the void edge`);
    } else if (r.noSupportFrames > 0) {
      fail(`step-up (e): ${r.noSupportFrames} hard support violation(s) — physically grounded over the void or a sustained zero-support run`);
    } else if (r.steps < 1) {
      fail('step-up (e): the step never engaged at the cliff edge (steps=0) — the fixture is inert');
    } else {
      ok(
        `step-up (e) void edge: 360 frames against a cliff-edge 1 m block — 0 inside-voxel frames, 0 physically unsupported grounded frames ` +
          `(steps=${r.steps}, ${r.staleFlagFrames} isolated stale-flag slide-off transition(s) — [7]'s documented refinement; the step perches on the block, walks off fall to the rescue law)`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
if (failures > 0) {
  console.log(`\nG4 MOVE: RED — ${failures} failure(s).`);
  process.exit(1);
}
console.log(
  '\nG4 MOVE: GREEN — §4.1 accel/coast laws recomputed from constants.js and matched tick-by-tick, sprint > walk, jump apex = v₀²/2g within ±5 % & ±1 tick, swept solve never tunnels (discrete-stepping negative half proven to), 10 000-frame containment holds on the real island, D31 step-up crosses 1 m ledges with no jump input while 2 m walls still block and unsupported landings stay rejected, D17 keybindings physical-only.',
);
process.exit(0);