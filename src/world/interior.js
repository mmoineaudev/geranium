// GERANIUM — the enterable cottage interior (SPEC §1.15, D35).
//
// Owner test remarks (2026-12-12): "the inside of the house should be
// decorated". The B3 cottage_interior kit (owner-approved, 1152 tris, class
// `interior`) is the decorated room; this module turns it into a place the
// player can stand in:
//
//   - an interior WORLD (the same shape the movement core expects: grid /
//     maxY / matAt / surfaceY) so the existing mover + voxel collision gate
//     the interior with the exact §4.1 laws — no second physics path;
//   - an interior SCENE with ZERO lights: the kit's Lambert materials are
//     converted to MeshBasicMaterial at full author brightness (base +
//     emissive clamped), so the emissive _e materials (amber lamp strip, ice
//     accent, glass door) read as the room's light sources. §4.9/§1.15 law:
//     the glow is EMISSIVE-ONLY — D35 adds no PointLight anywhere (G2 asserts
//     the light census is unchanged: 1 hemi + 1 sun + the 12-light pool).
//   - the door geometry, measured off the GLBs (never guessed): the exterior
//     door panel is the flat cottage_wood slab on the cottage's +Z facade,
//     local x ∈ [-1.06, 1.06], z = 4.11 (the tiny steel_dark "knob" at
//     x = 2.3 is the porch-post lantern, not the door); the interior kit's
//     glass door sits on the -Z wall at local x ∈ [-0.30, 0.70].
//
// Entry/exit is F-in-door-zone (the one interact binding, §1.2): entering
// swaps the active player controller to a second one bound to the interior
// world (the mover accepts any island-shaped object — movement.js), exiting
// swaps back and resumes the exterior position in place (the player never
// moved while inside). The shop panel is DOM over the run ledger, so it stays
// reachable BOTH at the door and inside — the door zone takes F precedence
// (published choice, D35).
//
// Interior layout (measured, 1 m voxels — the whole island is 1 m voxels):
//   - 12 × 12 grid, maxY 6; floor = solid row y = 0 everywhere (top y = 1);
//   - wall ring = solid tiles x ∈ {1, 10} (z 2..9) ∪ z ∈ {2, 9} (x 1..10),
//     rows y = 1..3 (top y = 4 — above the 2.5 m jump apex, feet 1.0 + 2.5 =
//     3.5 < 4: the room cannot be jumped out of);
//   - the kit sits at offset (6, 1, 6): its floor top (local y = 0, planks
//     [-0.12, 0]) lands exactly on the voxel floor top (y = 1), its wall
//     inner faces (local ±4.20 / ±3.20, 0.20 m slabs) land 0.2 m inside the
//     wall tiles — the 0.8 m player box keeps a uniform 0.2 m standoff from
//     every wall face (voxel-vs-0.2 m-wall precision limit, published);
//   - walkable band: centre x ∈ [2.4, 9.6], z ∈ [3.4, 8.6] (7.2 × 5.2 m).

import * as THREE from 'three';
import { tileCenter } from '../build/ghost.js';
import { INTERIOR_DIM } from '../constants.js';

export const INTERIOR_GRID = 12;
export const INTERIOR_MAX_Y = 6;
export const KIT_OFFSET = Object.freeze({ x: 6, y: 1, z: 6 });

// Measured off cottage.glb: the door panel (flat cottage_wood slab, +Z
// facade) at local z = 4.11, centred x = 0; the shell face is z = 4.22.
export const DOOR_PANEL_LOCAL_Z = 4.11;
export const DOOR_ZONE_HALF_W_M = 1.6; // exterior trigger half-width (door is 2.12 m wide)
export const DOOR_ZONE_DEPTH_M = 2.3; // exterior trigger depth out from the door face

// Measured off cottage_interior.glb: the glass door on the -Z wall, local
// x ∈ [-0.30, 0.70] → world x centre 6.2 at kit offset 6; wall inner face
// local z = -3.20 → world z = 2.8 at kit offset 6.
export const INNER_DOOR_X = 6.2;
export const INNER_DOOR_ZONE = Object.freeze({ minX: 5.0, maxX: 7.4, minZ: 3.0, maxZ: 4.9 });
export const ENTER_SPAWN = Object.freeze({ x: INNER_DOOR_X, y: 1.95, z: 3.6 });
export const ENTER_YAW = Math.PI; // forward = (−sin yaw, −cos yaw) → +Z: into the room, away from the door

// Interior sky: the room is open-top (the kit's frame beams the sky), so the
// backdrop reads as evening — the emissive lamps carry the room.
const INTERIOR_BG = 0x252a3a;

/**
 * The interior collision world — the exact island shape the movement core
 * consumes (createMover/createVoxelCollision read grid/maxY/matAt/surfaceY;
 * surfaceY > 0 also keeps the mover's dry-land lastSafe rule honest).
 */
export function createInteriorWorld() {
  const grid = INTERIOR_GRID;
  const maxY = INTERIOR_MAX_Y;

  function matAt(x, y, z) {
    if (y < 0 || y >= maxY) return 0;
    if (y === 0) return 1; // floor slab, whole grid
    if (y >= 1 && y <= 3) {
      // wall ring: west/east columns x ∈ {1, 10} over z 2..9, south/north
      // rows z ∈ {2, 9} over x 1..10 — a closed ring, corners included.
      const wx = (x === 1 || x === 10) && z >= 2 && z <= 9;
      const wz = (z === 2 || z === 9) && x >= 1 && x <= 10;
      if (wx || wz) return 2;
    }
    return 0;
  }

  // Walker surface: the floor top (row 0 top = y 1) everywhere — the walls
  // never hold a surface (the ring blocks the body, not the column query).
  function surfaceY() {
    return 1;
  }

  return {
    grid,
    maxY,
    matAt,
    surfaceY,
    isPath: () => false,
    isWater: () => false,
    heightAt: () => 1,
  };
}

/**
 * Lambert → Basic at full author brightness, then the D70b dim: the
 * zero-light interior (emissive-only ruling). The emissive contribution
 * folds into the base colour (clamped), so _e materials render as the
 * room's glowing accents.
 *
 * D70b (owner: "the inside of the house … way too bright … they should
 * emit a dimmer light"): the folded colors sit at 0.83–0.95 luminance —
 * over the bloom threshold — and the post chain blew them out. Every
 * converted color is scaled by INTERIOR_DIM (constants.js): the room dims
 * to comfortable, the accents still read as the room's light sources
 * (Basic materials stay fully visible at any brightness), and NOT ONE
 * outdoor value changes (D48 night readability intact — the dim never
 * leaves this scene).
 *
 * DoubleSide is load-bearing: the B3 kit is authored as an outward-facing
 * dollhouse (every material FrontSide, measured side=0) — from inside the
 * room the outward faces rasterise away and the frame is background only
 * (measured, D35). A walkable interior needs both faces; this is an
 * integration-side conversion — the asset files stay untouched (§4.10).
 */
function toBasic(mat) {
  if (!mat || !mat.isMeshLambertMaterial) return mat; // anything unexpected passes through
  const c = mat.color.clone();
  const e = mat.emissive;
  if (e) {
    const k = mat.emissiveIntensity != null ? mat.emissiveIntensity : 1;
    c.r = Math.min(1, c.r + e.r * k);
    c.g = Math.min(1, c.g + e.g * k);
    c.b = Math.min(1, c.b + e.b * k);
  }
  c.multiplyScalar(INTERIOR_DIM); // D70b: the interior read dims, uniformly
  return new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
}

/**
 * createInterior — the interior world + scene + door geometry.
 *
 * @param {object} o
 * @param {object} o.island the decoded island (cottage tile + surface)
 * @param {{ template(id): THREE.Group|null }} o.modelLoader manifest loader
 */
export function createInterior({ island, modelLoader }) {
  const world = createInteriorWorld();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(INTERIOR_BG);

  // The kit: one clone, materials converted, zero lights, no shadow casts.
  let kitMeshes = 0;
  const template = modelLoader ? modelLoader.template('cottage_interior') : null;
  if (template) {
    const kit = template.clone(true); // shares geometry + material refs
    kit.traverse((o) => {
      if (!o.isMesh) return;
      kitMeshes++;
      o.castShadow = false;
      o.receiveShadow = false;
      if (Array.isArray(o.material)) o.material = o.material.map(toBasic);
      else o.material = toBasic(o.material);
    });
    kit.position.set(KIT_OFFSET.x, KIT_OFFSET.y, KIT_OFFSET.z);
    scene.add(kit);
  } else {
    // Loud, never silent (§4.10/D16 law): a refused/missing row is a bug.
    console.error('[D35] no loaded model for cottage_interior — the cottage cannot be entered');
  }

  // --- door geometry (measured, placed off the live island) ----------------
  // v2 redraft (D43): the cottage door faces the arriving path — the
  // committed meta.cottage.doorYaw turns the door panel AND the entry zone
  // with the landmark mesh. The zone is an oriented rectangle in the door's
  // local frame (half-width × depth, +local z = out from the door face);
  // containment rotates the query point into that frame. The exposed
  // minX/maxX/minZ/maxZ stay the rotated rectangle's AABB (census-compatible)
  // and cx/cz are its centre — 1.15 m out from the door face, where the
  // player stands to enter (G5 [10c] places there).
  const cot = island.meta.cottage;
  const cc = tileCenter(cot.x, cot.z);
  const sy = island.surfaceY(cot.x, cot.z);
  const doorYaw = Number.isFinite(cot.doorYaw) ? cot.doorYaw : 0;
  const cosY = Math.cos(doorYaw);
  const sinY = Math.sin(doorYaw);
  // World = centre + R(yaw)·local, R mapping +Z to (sin yaw, cos yaw):
  //   wx = cx + lx·cos + lz·sin · wz = cz − lx·sin + lz·cos
  const toWorld = (lx, lz) => ({
    x: cc.x + lx * cosY + lz * sinY,
    z: cc.z - lx * sinY + lz * cosY,
  });
  const dw = toWorld(0, DOOR_PANEL_LOCAL_Z);
  const exteriorDoor = { x: dw.x, y: sy, z: dw.z, yaw: doorYaw };
  const zoneCorners = [
    toWorld(-DOOR_ZONE_HALF_W_M, DOOR_PANEL_LOCAL_Z),
    toWorld(DOOR_ZONE_HALF_W_M, DOOR_PANEL_LOCAL_Z),
    toWorld(DOOR_ZONE_HALF_W_M, DOOR_PANEL_LOCAL_Z + DOOR_ZONE_DEPTH_M),
    toWorld(-DOOR_ZONE_HALF_W_M, DOOR_PANEL_LOCAL_Z + DOOR_ZONE_DEPTH_M),
  ];
  const zx = zoneCorners.map((c) => c.x);
  const zz = zoneCorners.map((c) => c.z);
  const exteriorZone = {
    minX: Math.min(...zx),
    maxX: Math.max(...zx),
    minZ: Math.min(...zz),
    maxZ: Math.max(...zz),
    cx: (Math.min(...zx) + Math.max(...zx)) / 2,
    cz: (Math.min(...zz) + Math.max(...zz)) / 2,
    yaw: doorYaw,
  };

  const inExteriorDoorZone = (p) => {
    // Inverse rotation into the door's local frame: local = R(−yaw)·(p−centre)
    const dx = p.x - cc.x;
    const dz = p.z - cc.z;
    const lx = dx * cosY - dz * sinY;
    const lz = dx * sinY + dz * cosY;
    return (
      lx >= -DOOR_ZONE_HALF_W_M &&
      lx <= DOOR_ZONE_HALF_W_M &&
      lz >= DOOR_PANEL_LOCAL_Z &&
      lz <= DOOR_PANEL_LOCAL_Z + DOOR_ZONE_DEPTH_M
    );
  };
  const inInnerDoorZone = (p) =>
    p.x >= INNER_DOOR_ZONE.minX && p.x <= INNER_DOOR_ZONE.maxX &&
    p.z >= INNER_DOOR_ZONE.minZ && p.z <= INNER_DOOR_ZONE.maxZ;

  /** Light census of the interior scene — D35 asserts it stays 0 (§1.15). */
  function lightCount() {
    let n = 0;
    scene.traverse((o) => {
      if (o.isLight) n++;
    });
    return n;
  }

  return {
    world,
    scene,
    kitMeshes,
    exteriorDoor,
    exteriorDoorZone: exteriorZone,
    innerDoorZone: INNER_DOOR_ZONE,
    enterSpawn: ENTER_SPAWN,
    enterYaw: ENTER_YAW,
    inExteriorDoorZone,
    inInnerDoorZone,
    lightCount,
  };
}