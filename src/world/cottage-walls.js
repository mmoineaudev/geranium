// GERANIUM — the cottage shell as collision (SPEC §1.15, D43).
//
// Owner feedback (2026-12-14, D43): the player clips through the house — the
// cottage landmark is a GLB prop with NO collision at all, so nothing ever
// stopped a walker. This module is the fix's collision half, kept THREE-FREE
// on the house law (movement.js / collision.js / island.js pattern — G5 [1]
// asserts the core stays plain-Node importable): a pure world wrapper the
// movement core consumes unchanged. The scene half (the interior world, the
// door zone, the F trigger) lives in interior.js.
//
// The wrapper rides the SAME shape law as the interior world
// (interior.js createInteriorWorld): grid/maxY/surfaceY proxy the island,
// matAt adds the shell volume on top of the voxel grid. No second physics
// path, no kernel change, no data change: the chunk mesher reads the RAW
// island, so the walls are collision-only (never drawn), and the interior
// controller keeps its own world untouched.
//
// The shell box is MEASURED off cottage.glb (the rock-shell primitive — the
// house's solid mass; bbox straight from the GLB position accessors, never
// guessed): local x ∈ [-4.8, 4.8], y ∈ [0, 5.8], z ∈ [-3.8, 4.22] — the
// foot-at-origin metre frame the door panel lives in (interior.js
// DOOR_PANEL_LOCAL_Z = 4.11 sits 0.11 m proud of the shell face). The box
// turns with the landmark's doorYaw, exactly like the door panel + entry
// zone. The shell is a CLOSED ring: there is no walk-through gap — the door
// admits through the F trigger, never through the geometry (D43: the door is
// the ONLY way in/out).

export const COTTAGE_SHELL = Object.freeze({
  hx: 4.8, // local half-width (x ∈ [-4.8, 4.8])
  zMin: -3.8,
  zMax: 4.22, // the shell face
  yTop: 5.8, // local height above the foot — rows sy..sy+5 block (6 m:
  //          neither the 2.44 m jump apex nor the 1.0 m D31 auto-step
  //          clears it; the interior's "cannot jump out" law holds outside)
});

/**
 * withCottageWalls(island) — the island world + the cottage shell as solid
 * cells. A cell is solid when its unit cube intersects the rotated shell box
 * (exact cell-vs-OBB separating-axis test in the door frame — no sampling,
 * no fat voxels: the cell half-extent along an OBB axis is
 * 0.5·(|axis.x| + |axis.z|)). Walls block at voxel precision — the published
 * standoff is the shell face plus at most one cell projection (≤ 0.71 m at
 * any yaw); the door zone + porch stay standable OUTSIDE the shell (the zone
 * starts at the door panel, 0.11 m proud of the shell face — G5 [10c]/[10j]
 * prove the real key path: the walk-up stops at the wall, F enters).
 */
export function withCottageWalls(island) {
  const cot = island.meta.cottage;
  const cc = { x: cot.x + 0.5, z: cot.z + 0.5 }; // tile centre — the same
  // foot-of-the-landmark frame the door zone + shell box share
  const sy = island.surfaceY(cot.x, cot.z);
  const yaw = Number.isFinite(cot.doorYaw) ? cot.doorYaw : 0;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const { hx, zMin, zMax, yTop } = COTTAGE_SHELL;
  const hz = (zMax - zMin) / 2; // 4.01
  const lcz = (zMax + zMin) / 2; // 0.21 — the box centre in local z
  // World centre of the shell box (local (0, lcz) rotated into the frame —
  // the same R mapping +Z to (sin, cos) as the door zone in interior.js):
  const bcx = cc.x + lcz * sinY;
  const bcz = cc.z + lcz * cosY;
  // OBB axes: local +x → (cos, -sin), local +z → (sin, cos).
  const ux = cosY, uz = -sinY;
  const vx = sinY, vz = cosY;
  // Box extents per SAT axis; the unit cell's extent along any direction is
  // 0.5·(|dir.x| + |dir.z|) (an axis-aligned cube's support).
  const boxU = hx;
  const boxV = hz;
  const boxX = hx * Math.abs(ux) + hz * Math.abs(vx);
  const boxZ = hx * Math.abs(uz) + hz * Math.abs(vz);
  const cellUV = 0.5 * (Math.abs(ux) + Math.abs(uz)); // == the v-axis extent too
  const yRowTop = sy + Math.ceil(yTop) - 1; // rows sy..yRowTop intersect [sy, sy+yTop)

  /** Solid? The unit cell [x,x+1)×[z,z+1) at row y intersects the shell. */
  function wallSolid(x, y, z) {
    if (y < sy || y > yRowTop) return false;
    const dx = x + 0.5 - bcx;
    const dz = z + 0.5 - bcz;
    // Separating-axis test against the four axes (u, v, world x, world z):
    if (Math.abs(dx * ux + dz * uz) > boxU + cellUV) return false;
    if (Math.abs(dx * vx + dz * vz) > boxV + cellUV) return false;
    if (Math.abs(dx) > boxX + 0.5) return false;
    if (Math.abs(dz) > boxZ + 0.5) return false;
    return true;
  }

  // Everything but matAt proxies the island (the mover reads matAt +
  // surfaceY + grid/maxY; Object.create forwards any future reader too —
  // the island's own methods close over their arrays, never `this`).
  const world = Object.create(island);
  world.matAt = (x, y, z) => {
    const m = island.matAt(x, y, z);
    if (m !== 0) return m;
    return wallSolid(x, y, z) ? 1 : 0; // a wall cell reads solid, material 1
  };
  world.isSolid = (x, y, z) => world.matAt(x, y, z) !== 0;
  return world;
}