// GERANIUM — voxel AABB collision kernel (SPEC §2.1 world/, §4.1).
//
// Three-free plain module: the P2 player controller and the G3 gate drive the
// exact same code path. The solver is a per-axis swept move with substeps
// (never a discrete teleport): every substep is ≤ SUBSTEP voxels and checked
// for voxel overlap, so a box can never tunnel through a 1-voxel wall no
// matter how large the requested displacement is (G4's no-tunneling law).
//
// Conventions (SPEC §4.1 / §4.8):
//   - 1 voxel = 1 m; voxel row y occupies the cube [y, y+1) on every axis.
//   - Position is the AABB centre; `half` is the per-axis half-extent.
//   - y is up; the walker surface at (x, z) is island.surfaceY(x, z).

const SUBSTEP = 0.4; // max voxels per collision substep (< 0.5: a 1-voxel wall cannot be skipped)
const EPS = 1e-3; // contact push-back so resting boxes never graze into overlap
const GROUND_TOL = 0.01; // grounded probe depth (>> EPS, << 1 voxel)

/**
 * @param {object} island  decoded island (decodeIslandData)
 * @returns {{
 *   overlapsSolid(pos, half): boolean,
 *   grounded(pos, half): boolean,
 *   moveAndSlide(pos, half, disp): {pos, grounded, hitX, hitY, hitZ},
 *   restY(x, z, half): number,
 * }}
 */
export function createVoxelCollision(island) {
  const { matAt, surfaceY } = island;

  /** Any solid voxel overlapping the AABB? (strict inequalities: a box
   *  resting exactly on a surface is NOT overlapping.) */
  function overlapsSolid(pos, half) {
    const minX = Math.floor(pos.x - half.x + EPS);
    const maxX = Math.floor(pos.x + half.x - EPS);
    const minY = Math.floor(pos.y - half.y + EPS);
    const maxY = Math.floor(pos.y + half.y - EPS);
    const minZ = Math.floor(pos.z - half.z + EPS);
    const maxZ = Math.floor(pos.z + half.z - EPS);
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (matAt(x, y, z) !== 0) return true;
        }
      }
    }
    return false;
  }

  /** Standing on something? Solid directly under the foot slab. The probe
   *  row sits GROUND_TOL below the feet so a box resting EPS above the
   *  surface (the solver's contact push-back) still counts as grounded. */
  function grounded(pos, half) {
    const y = Math.floor(pos.y - half.y - GROUND_TOL);
    const minX = Math.floor(pos.x - half.x + EPS);
    const maxX = Math.floor(pos.x + half.x - EPS);
    const minZ = Math.floor(pos.z - half.z + EPS);
    const maxZ = Math.floor(pos.z + half.z - EPS);
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        if (matAt(x, y, z) !== 0) return true;
      }
    }
    return false;
  }

  /**
   * Sweep one axis by `delta` in substeps, clamping to voxel contact on
   * overlap. Mutates nothing; returns the new centre + per-axis hit flags.
   */
  function moveAndSlide(pos, half, disp) {
    const out = { x: pos.x, y: pos.y, z: pos.z };
    const hit = { hitX: false, hitY: false, hitZ: false };

    const sweepAxis = (axis, delta) => {
      if (delta === 0) return;
      const dir = Math.sign(delta);
      let remaining = Math.abs(delta);
      while (remaining > 0) {
        const step = Math.min(SUBSTEP, remaining);
        remaining -= step;
        const before = { ...out };
        out[axis] += dir * step;
        if (!overlapsSolid(out, half)) continue;
        // Overlap at the penetrated position: snap to the contact face of
        // the blocking voxel. Probe from the PENETRATED position — probing
        // after backing out once snapped every landing a full voxel high
        // (the box then oscillated: snap-up, fall, snap-up, forever).
        const lo = axis === 'x' ? half.x : axis === 'y' ? half.y : half.z;
        let contact;
        if (dir > 0) {
          // moving up: the head entered row floor(head); keep it below.
          contact = Math.floor(out[axis] + lo) - lo - EPS;
        } else {
          // moving down: the feet entered row floor(feet); stand on its top.
          contact = Math.floor(out[axis] - lo) + 1 + lo + EPS;
        }
        out[axis] = contact;
        // If even the snapped position overlaps (rare: entering from a side),
        // keep the backed-out position — never penetrate.
        if (overlapsSolid(out, half)) out[axis] = before[axis];
        hit[axis === 'x' ? 'hitX' : axis === 'y' ? 'hitY' : 'hitZ'] = true;
        return; // blocked: drop the rest of this axis's displacement (slide)
      }
    };

    // Y first (grounding), then X/Z slides along the resolved floor plane.
    sweepAxis('y', disp.y ?? 0);
    sweepAxis('x', disp.x ?? 0);
    sweepAxis('z', disp.z ?? 0);

    return { pos: out, grounded: grounded(out, half), ...hit };
  }

  /** Centre-y at which a box of this half-extent rests on the walker
   *  surface at (x, z). 0 surface → 0 (void/sea: no rest). */
  function restY(x, z, half) {
    const s = surfaceY(Math.floor(x), Math.floor(z));
    return s > 0 ? s + half.y : 0;
  }

  return { overlapsSolid, grounded, moveAndSlide, restY };
}