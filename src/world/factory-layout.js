// GERANIUM — the D69 spawn-zone factory dressing LAYOUT (SPEC §4.8/D69, card V3-C).
//
// The owner-approved B6 asset set (9 rows, assets/MANIFEST.json batch B6,
// owner_review true — taste ruling "V3-B approved, please go on") dresses the
// D45 stone-and-lava field as the factory the owner asked for. This module is
// the COMMITTED layout: one placed instance per approved asset, in the spawn
// zone. It is shared by the renderer (src/world/factory.js) and the verifier
// (tools/presets …) so the thing the probe measures and the thing the game
// draws can never drift.
//
// Why a code constant and not meta in island.json: D67/D72 froze the map data
// (the D69 rider forbids touching it), and the dressing is SCENERY — it moves
// no mask, no voxel, no path tile. The D45 laws (971-tile mask, gate inside,
// unbuildable, sole spawn source, corridor exit) keep reading the same data.
//
// Placement laws — every one is asserted by
// tools/presets/v3c_spawn_exit_walkability.mjs:
//   · anchor tile ∈ spawn mask, dry solid ground (surfaceY > 0);
//   · anchor tile is NOT a corridor tile (the road stays the enemy route, D8);
//   · every PAD (the asset's rotated ground footprint) clears every corridor
//     tile by ≥ PAD_CLEARANCE_M — the exit keeps its full 3-tile width;
//   · terrain under each pad is flat within PAD_FLAT_M (foot-at-surface law:
//     nothing floats, nothing is buried);
//   · pads never overlap each other.
//
// Three-free plain ES module — importable in plain Node (the gates' law:
// island.js / corridor.js pattern), so the probe runs the exact table.

/** Minimum clearance between any structure pad and any corridor tile, in m. */
export const PAD_CLEARANCE_M = 0.5;

/** Maximum terrain relief allowed under one pad (foot-at-surface law), in m. */
export const PAD_FLAT_M = 1.6;

/**
 * The committed dressing table. Coordinates are TILE coords (window: the
 * structure's centre stands on that tile; world = tile + 0.5, the tileCenter
 * law). rotY is the model yaw — the B6 front is +Z at rotY 0 (B0 convention),
 * so rotY = -π/2 faces west.
 *
 * `role` documents the composition for reviewers; code never reads it.
 *
 * The composition reads gate-relative: the cave mouth is the D45 gate at
 * (8, 192); the road leaves the notch east and descends to the corridor exit
 * at (32, 201). Structures ring the notch on both ridge shoulders and follow
 * the road down the east apron — a works built around the spawn gate.
 */
export const FACTORY_LAYOUT = [
  // --- the mouth: the crest battery directly above the D45 gate cave ------
  // A tight cluster on the 17 m shelf that overhangs the cave mouth: the
  // stack, the ember vent, the slag heap and the pipe run that feeds them.
  { id: 'factory_chimney', x: 9, z: 186, rotY: 0, role: 'smokestack on the crest directly above the mouth' },
  { id: 'factory_vent', x: 5, z: 184, rotY: 0, role: 'lava vent at the stack’s foot' },
  { id: 'factory_slagpile', x: 11, z: 184, rotY: 0.4, role: 'slag heap beside the stack' },
  { id: 'factory_pipes', x: 8, z: 183, rotY: 0, role: 'pipe run along the crest' },
  { id: 'factory_scaffold', x: 5, z: 187, rotY: -0.6, role: 'maintenance scaffold on the west rim' },
  // --- the gatehouse shelf: the front door, facing the cave mouth ---------
  { id: 'factory_forgegate', x: 17, z: 187, rotY: -Math.PI / 2, role: 'gatehouse — faces the cave mouth from the north shelf' },
  { id: 'factory_pipes', x: 20, z: 186, rotY: 0, role: 'pipe run feeding the gatehouse' },
  // --- the south shoulder: the smelting line above the road --------------
  { id: 'factory_vat', x: 4, z: 196, rotY: Math.PI / 2, role: 'lava smelting vat on the south rim' },
  { id: 'factory_conveyor', x: 7, z: 197, rotY: -Math.PI / 2, role: 'incline feeding the road from the vat' },
  { id: 'factory_vent', x: 5, z: 199, rotY: 0, role: 'ember vent at the conveyor’s foot' },
  { id: 'factory_slagpile', x: 2, z: 199, rotY: 0.5, role: 'slag heap at the rim’s sea end' },
  { id: 'factory_scaffold', x: 5, z: 203, rotY: 0.2, role: 'second scaffold over the south yard' },
  { id: 'factory_tank', x: 9, z: 201, rotY: Math.PI / 2, role: 'storage tank by the south ramp' },
  // --- the descent: plant stacked along the road's south bank -------------
  { id: 'factory_vent', x: 12, z: 199, rotY: 0, role: 'ember vent on the descent’s first terrace' },
  { id: 'factory_slagpile', x: 13, z: 201, rotY: 0.3, role: 'slag heap below the vent' },
  { id: 'factory_tank', x: 11, z: 202, rotY: Math.PI / 2, role: 'storage tank on the south shelf' },
  { id: 'factory_scaffold', x: 17, z: 203, rotY: 0.1, role: 'scaffold over the descent' },
  { id: 'factory_pipes', x: 18, z: 205, rotY: 0, role: 'pipe run along the lower shelf' },
  { id: 'factory_conveyor', x: 20, z: 203, rotY: Math.PI / 2, role: 'conveyor dropping toward the apron' },
  { id: 'factory_vent', x: 23, z: 201, rotY: 0, role: 'ember vent at the apron’s foot' },
  { id: 'factory_slagpile', x: 23, z: 203, rotY: 0.3, role: 'slag heap on the lower apron' },
  // --- the east apron: plant following the road down to the exit ---------
  { id: 'factory_conveyor', x: 24, z: 188, rotY: Math.PI / 2, role: 'apron conveyor feeding the tank' },
  { id: 'factory_tank', x: 23, z: 192, rotY: Math.PI / 2, role: 'storage tank on the east apron' },
  { id: 'factory_pipes', x: 26, z: 191, rotY: 0, role: 'pipe run along the apron' },
  { id: 'factory_vent', x: 20, z: 200, rotY: 0, role: 'ember vent beside the descent' },
  { id: 'factory_slagpile', x: 30, z: 193, rotY: 0.4, role: 'slag pile at the corridor exit' },
];

/** The B6 manifest ids the layout expects — one instance per approved row. */
export const FACTORY_IDS = FACTORY_LAYOUT.map((e) => e.id);

/** Tile centre (world m) — the ghost.js tileCenter law (BUILD_SNAP_M = 1). */
function tileCenter(x, z) {
  return { x: x + 0.5, z: z + 0.5 };
}

/**
 * World AABB of a placement's ground pad: the asset's manifest footprint
 * (x by z) rotated by rotY about the model origin, as a conservative
 * axis-aligned hull.
 *
 * @param {{ x: number, z: number, rotY: number }} entry tile coords + yaw
 * @param {number[]} dims manifest dims_m [x, y, z]
 */
export function padFor(entry, dims) {
  if (!Array.isArray(dims) || dims.length < 3) throw new Error(`layout: ${entry.id} has no manifest dims_m`);
  const c = tileCenter(entry.x, entry.z);
  const hx = dims[0] / 2;
  const hz = dims[2] / 2;
  const cos = Math.abs(Math.cos(entry.rotY));
  const sin = Math.abs(Math.sin(entry.rotY));
  const ex = hx * cos + hz * sin;
  const ez = hx * sin + hz * cos;
  return { x0: c.x - ex, x1: c.x + ex, z0: c.z - ez, z1: c.z + ez, cx: c.x, cz: c.z };
}

/** Ground relief under a pad (tile-granular; lo/hi are walker surfaces). */
export function padRelief(island, pad) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let z = Math.floor(pad.z0); z <= Math.ceil(pad.z1) - 1; z++) {
    for (let x = Math.floor(pad.x0); x <= Math.ceil(pad.x1) - 1; x++) {
      const y = island.surfaceY(x, z);
      if (y <= 0) continue;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  }
  return { lo, hi, relief: hi >= lo ? hi - lo : Infinity };
}

/**
 * Resolve the committed table against a decoded island + manifest dims.
 *
 * @param {object} island decoded island (world/island.js)
 * @param {Record<string, number[]>} dimsById manifest dims_m per B6 id
 * @returns {{ id, role, x, y, z, rotY, pad }[]} world centre + foot height
 */
export function resolveFactoryPlacements(island, dimsById) {
  return FACTORY_LAYOUT.map((entry) => {
    const dims = dimsById[entry.id];
    if (!dims) throw new Error(`layout: ${entry.id} has no manifest dims_m`);
    const c = tileCenter(entry.x, entry.z);
    return {
      id: entry.id,
      role: entry.role,
      x: c.x,
      y: island.surfaceY(entry.x, entry.z),
      z: c.z,
      rotY: entry.rotY,
      pad: padFor(entry, dims),
    };
  });
}
