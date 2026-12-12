// GERANIUM — player movement core (SPEC §2.3 P2; laws in §4.1).
//
// Three-free plain module, Node-importable like world/collision.js: the
// browser FPS controller (player/controller.js) and the G4 gate drive the
// exact same code path — the laws G4 asserts are the laws the game runs.
//
// Laws (§4.1 amber rows; G4 recomputes them from constants.js):
//   [accel]   grounded + input held: accelerate along the wish direction at
//             MOVE_ACCEL_MPS2, speed capped at the walk/sprint target
//   [coast]   grounded + no input: decelerate at MOVE_FRICTION_MPS2 along
//             the current velocity, clamped at 0 — it never reverses
//   [air]     airborne: no horizontal control; momentum is kept (§4.1 is
//             silent on air control, so P2 keeps it simple and honest)
//   [jump]    grounded + jump input: vel.y = JUMP_VELOCITY_MPS
//             (apex = v₀²/2g under GRAVITY_MPS2)
//   [gravity] vel.y -= GRAVITY_MPS2 · dt every frame (semi-implicit Euler)
//   [solve]   displacement goes through world/collision.js moveAndSlide —
//             substepped sweep, never a discrete teleport (no tunneling)
//   [bounds]  hard clamp to the island grid (x/z ∈ [half, grid − half]) plus
//             a fall rescue to the last safe grounded position. P2 has no
//             swimming: the sea/pond void is out of bounds (§2.3 "hard
//             island-bounds containment").
//
// One mechanic beyond §4.1: the D31 auto-step (owner ruling: "player should
// 'autoclimb' 1 block tall obstacles"). The island's slopeLaw is maxdh ≤ 1
// (§4.8), so ~20 % of path edges are 1 m voxel steps; without the step, "the
// island is roamable on foot" (P2 exit) would mean jumping every tile. D24
// had left the step's all-or-nothing forward probe as-is (it raised the jump
// apex instead); D31 lifts that exclusion — the step is now the classic voxel
// step (lift ≤ STEP_UP_M → headroom → retry the blocked axes → foot support)
// and a 1-block ledge no longer stops the player. The step is a position
// correction only — horizontal velocity is untouched, so every §4.1 law above
// still holds. Geometry taller than STEP_UP_M still blocks (the lifted foot
// row sits above every ≤ 1 m voxel, so anything taller stays in the way):
// 2 m structures still require the jump (apex 2.5 m, D24).
//
// Conventions (collision.js): position = AABB centre, y up, 1 voxel = 1 m.

import {
  WALK_SPEED_MPS,
  SPRINT_SPEED_MPS,
  JUMP_VELOCITY_MPS,
  MOVE_ACCEL_MPS2,
  MOVE_FRICTION_MPS2,
  GRAVITY_MPS2,
  SEA_LEVEL_Y,
} from '../constants.js';
import { createVoxelCollision } from '../world/collision.js';

/** Player AABB half-extents: 0.8 m wide, 1.8 m tall — the box G3 tests. */
export const PLAYER_HALF = Object.freeze({ x: 0.4, y: 0.9, z: 0.4 });

const STEP_UP_M = 1.0; // D31 auto-step height: one voxel (slopeLaw maxdh ≤ 1)
const STEP_LIFT_EPS = 0.05; // drop-search slack above the step top
const RESCUE_DROP_M = 1.0; // centre this far below sea level → fall rescue
const CEILING_MARGIN_M = 12; // hard ceiling above terrain max (insurance)

/**
 * @param {object} island  decoded island (decodeIslandData) or a flat fixture
 * @param {object} opts    { half?, pos } — pos = initial AABB centre (required)
 */
export function createMover(island, { half = PLAYER_HALF, pos } = {}) {
  if (!pos) throw new Error('createMover: initial pos is required');
  const col = createVoxelCollision(island);
  // §4.7 Swift Roots: "+10 % move speed" — a multiplier on the walk/sprint
  // targets, default 1 (every §4.1 law above holds unchanged at 1; G4 asserts
  // the default path).
  let speedMul = 1;
  const state = {
    pos: { x: pos.x, y: pos.y, z: pos.z },
    vel: { x: 0, y: 0, z: 0 },
    grounded: false,
    lastSafe: { x: pos.x, y: pos.y, z: pos.z },
    spawn: { x: pos.x, y: pos.y, z: pos.z },
  };

  /** Restore the last safe grounded position (fall rescue / debug respawn). */
  function respawn() {
    const s = state.lastSafe;
    state.pos.x = s.x;
    state.pos.y = s.y;
    state.pos.z = s.z;
    state.vel.x = 0;
    state.vel.y = 0;
    state.vel.z = 0;
    state.grounded = false;
  }

  /**
   * Advance one frame.
   * @param {object} input { wishX, wishZ (world-space wish dir, any
   *   magnitude), sprint, jump }
   * @param {number} dt    seconds (main.js caps Δt at FRAME_DELTA_CAP_S)
   * @returns {{grounded: boolean, hitX: boolean, hitY: boolean,
   *            hitZ: boolean, stepped: boolean, clamped: boolean,
   *            rescued: boolean}}
   */
  function step(input, dt) {
    const { pos, vel } = state;
    let clamped = false;
    let rescued = false;
    let stepped = false;

    // --- horizontal law (§4.1) --------------------------------------------
    const wishLen = Math.hypot(input.wishX, input.wishZ);
    if (state.grounded) {
      if (wishLen > 1e-6) {
        const target = (input.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS) * speedMul;
        vel.x += (input.wishX / wishLen) * MOVE_ACCEL_MPS2 * dt;
        vel.z += (input.wishZ / wishLen) * MOVE_ACCEL_MPS2 * dt;
        const sp = Math.hypot(vel.x, vel.z);
        if (sp > target) {
          const k = target / sp;
          vel.x *= k;
          vel.z *= k;
        }
      } else {
        // coast: friction along the current velocity, clamped at 0
        const sp = Math.hypot(vel.x, vel.z);
        if (sp > 1e-9) {
          const drop = Math.min(sp, MOVE_FRICTION_MPS2 * dt);
          const k = (sp - drop) / sp;
          vel.x *= k;
          vel.z *= k;
        }
      }
    }

    // --- jump + gravity -----------------------------------------------------
    if (input.jump && state.grounded) {
      vel.y = JUMP_VELOCITY_MPS;
      state.grounded = false;
    }
    vel.y -= GRAVITY_MPS2 * dt;

    // --- integrate through the substepped sweep (no tunneling) --------------
    const disp = { x: vel.x * dt, y: vel.y * dt, z: vel.z * dt };
    const r = col.moveAndSlide(pos, half, disp);
    pos.x = r.pos.x;
    pos.y = r.pos.y;
    pos.z = r.pos.z;
    if (r.hitY) {
      if (vel.y < 0) state.grounded = true; // landed
      vel.y = 0; // floor or ceiling: kill vertical motion
    } else {
      state.grounded = r.grounded && vel.y <= 0;
    }
    // blocked axes lose their velocity component (standard slide behaviour:
    // a wall must not store phantom velocity for later frames)
    if (r.hitX) vel.x = 0;
    if (r.hitZ) vel.z = 0;

    // --- D31 auto-step (classic voxel step; position correction only) -------
    // When the sweep is horizontally blocked while grounded:
    //   [lift]   rise exactly STEP_UP_M (1.0 m — the D31 cap; D24's
    //            all-or-nothing-probe exclusion is lifted here). The solver's
    //            EPS contact skin (feet rest at surface + EPS) is the
    //            clearance, so a 1 m voxel top is cleared by the same margin
    //            a resting box uses. A ceiling within reach blocks the lift
    //            (headroom) and cancels the step.
    //   [retry]  re-sweep ONLY the axes the main sweep blocked, at the lifted
    //            height (the slid axes keep their main-sweep motion — no
    //            double-application). Geometry taller than STEP_UP_M still
    //            overlaps the lifted foot row, so it blocks here and the step
    //            is rejected: 2 m structures still require the jump.
    //   [land]   drop onto the new surface and REQUIRE foot support (the D24
    //            invariant): a step into the void is rejected, never committed.
    if (
      state.grounded &&
      (r.hitX || r.hitZ) &&
      Math.hypot(disp.x, disp.z) > 1e-9
    ) {
      const up = col.moveAndSlide(pos, half, { x: 0, y: STEP_UP_M, z: 0 });
      if (!up.hitY && !col.overlapsSolid(up.pos, half)) {
        const fwd = col.moveAndSlide(up.pos, half, {
          x: r.hitX ? disp.x : 0,
          y: 0,
          z: r.hitZ ? disp.z : 0,
        });
        const retryFree = (!r.hitX || !fwd.hitX) && (!r.hitZ || !fwd.hitZ);
        if (retryFree && !col.overlapsSolid(fwd.pos, half)) {
          const down = col.moveAndSlide(fwd.pos, half, {
            x: 0,
            y: -(STEP_UP_M + STEP_LIFT_EPS + 0.5),
            z: 0,
          });
          if (down.grounded) {
            pos.x = down.pos.x;
            pos.y = down.pos.y;
            pos.z = down.pos.z;
            state.grounded = true;
            stepped = true;
          }
        }
      }
    }

    // --- hard containment (§2.3 P2) ------------------------------------------
    const loX = half.x;
    const hiX = island.grid - half.x;
    const loZ = half.z;
    const hiZ = island.grid - half.z;
    if (pos.x < loX) { pos.x = loX; vel.x = 0; clamped = true; }
    else if (pos.x > hiX) { pos.x = hiX; vel.x = 0; clamped = true; }
    if (pos.z < loZ) { pos.z = loZ; vel.z = 0; clamped = true; }
    else if (pos.z > hiZ) { pos.z = hiZ; vel.z = 0; clamped = true; }
    const ceilY = island.maxY + CEILING_MARGIN_M;
    if (pos.y > ceilY) {
      pos.y = ceilY;
      if (vel.y > 0) vel.y = 0;
      clamped = true;
    }
    if (pos.y < SEA_LEVEL_Y - RESCUE_DROP_M) {
      respawn();
      rescued = true;
    }

    // --- remember the last safe grounded spot (dry land only) ----------------
    if (state.grounded && island.surfaceY(Math.floor(pos.x), Math.floor(pos.z)) > 0) {
      state.lastSafe.x = pos.x;
      state.lastSafe.y = pos.y;
      state.lastSafe.z = pos.z;
    }

    return {
      grounded: state.grounded,
      hitX: r.hitX,
      hitY: r.hitY,
      hitZ: r.hitZ,
      stepped,
      clamped,
      rescued,
    };
  }

  /** Drop onto the surface with zero input until grounded (spawn settling). */
  function settle(maxFrames = 600) {
    const idle = { wishX: 0, wishZ: 0, sprint: false, jump: false };
    for (let i = 0; i < maxFrames && !state.grounded; i++) {
      step(idle, 1 / 60);
    }
    return state.grounded;
  }

  /**
   * §4.7 Swift Roots hook: multiplier on the walk/sprint targets (1 = the
   * published §4.1 laws untouched — G4 asserts the default path).
   */
  function setSpeedMul(m) {
    speedMul = m > 0 ? m : 1;
  }

  /**
   * D10 shove (Geranium self-knockback): a horizontal displacement that goes
   * through the SAME substepped sweep as every other displacement (the §4.1
   * [solve] law — never a discrete teleport, no tunneling). Velocity is not
   * touched: the shove is an external position correction, like the auto-step.
   */
  function shove(dx, dz) {
    if (!(Math.abs(dx) > 1e-9 || Math.abs(dz) > 1e-9)) return false;
    const r = col.moveAndSlide(state.pos, half, { x: dx, y: 0, z: dz });
    state.pos.x = r.pos.x;
    state.pos.y = r.pos.y;
    state.pos.z = r.pos.z;
    return true;
  }

  return { state, half, step, settle, respawn, setSpeedMul, shove };
}