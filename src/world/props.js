// GERANIUM — the B2 prop kit on the island (SPEC §2.3 P8, §4.10, D19).
//
// v2.0 redraft (D44): the B2 ground-cover props are RETIRED — the grass tufts
// are gone from the island data (propZones now carry the three tree kinds only)
// and the B5 flower field replaces them as the ground-cover accent
// (world/scatter.js, 1 per 80 dry non-path tiles). Lineage: prop_grass_tuft +
// prop_flower stay in the manifest as retired rows, never requested at boot.
//
// data/island.json ships the committed propZones for the three tree kinds
// (620 instances). This module scatters them deterministically and
// draws them as ONE InstancedMesh per (kind × material group) — the same
// merge-per-material trick as the enemy skin (§4.9 perf law): the whole kit
// costs ≤ 10 draw calls no matter how many trees are on screen.
//
// Determinism is a contract, not a nicety: a fixed seed (PROPS_SEED) +
// file-order zones + rejection sampling produce the SAME layout on every
// boot and every restart. Props are island-level scenery — they are built
// once in bootIsland and never rebuilt by restartRun, so G11's restart
// cycles see a flat geometry count by construction.
//
// Occupancy (§1.5/D8): trees block building on their tile — the builder's
// propAt hook (reserved since P4) becomes the real predicate here. Any
// non-blocking kind the data might carry stays walkable decoration.
//
// Missing-model behaviour (§4.10/D16): a kind whose B2 row failed to load
// is skipped with a loud console.error — the rest of the kit still places.

import * as THREE from 'three';
import { mergeGroupByMaterial } from '../assets/merge.js';
import { tileCenter } from '../build/ghost.js';

const PROPS_SEED = 0x9E3779B9; // golden-ratio constant — fixed, documented
const ATTEMPTS_PER_INSTANCE = 24; // rejection-sampling budget per zone
const TREE_SPACING_CELLS = 1; // no two trees within this Chebyshev radius
const COTTAGE_CLEAR_R = 6; // tiles kept clear around the cottage (§4.1 yard)
const GATE_CLEAR_R = 4; // tiles kept clear around the gate arch

/** mulberry32 — tiny deterministic PRNG (same family as the sim's). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// D69: pads owned by the spawn-zone factory dressing (see clearPads above).
// `margin` is the PLACED FOOTPRINT radius, not a tolerance: a tree's canopy is
// up to 1.75 m wide (B2 dims × the 1.15 scale cap), so a small clearance would
// still let a tree crown poke through a wall. DECOR_MARGIN is the
// clearance for any non-blocking (walkable) kind the data might carry.
const CANOPY_MARGIN = 1.8;
const DECOR_MARGIN = 0.25;
function insidePad(x, z, pad, margin) {
  const cx = x + 0.5;
  const cz = z + 0.5;
  return (
    cx >= pad.x0 - margin &&
    cx <= pad.x1 + margin &&
    cz >= pad.z0 - margin &&
    cz <= pad.z1 + margin
  );
}
function hitsAnyPad(x, z, pads, margin) {
  for (const pad of pads) {
    if (insidePad(x, z, pad, margin)) return true;
  }
  return false;
}

// Kinds that block building on their tile; anything else is decoration.
const BLOCKING_KINDS = new Set(['prop_tree_pine', 'prop_tree_round', 'prop_tree_palm']);

/**
 * createProps — scatter + instanced render of the island prop kit.
 *
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {object} o.island the decoded island (masks, height field, zones)
 * @param {{ template(id): THREE.Group|null }} o.modelLoader B2 manifest loader
 * @param {Array<{x0,x1,z0,z1}>} [o.clearPads] ground rectangles kept prop-free
 *   (the D69 factory dressing pads, world/factory-layout.js). A tree inside a
 *   structure clips through it; rejecting those candidates consumes no extra
 *   randomness, so every other prop placement stays byte-identical.
 */
export function createProps({ scene, island, modelLoader, clearPads = null }) {
  const rnd = mulberry32(PROPS_SEED);
  const zones = island.propZones ?? [];
  const cot = island.meta.cottage;
  const gate = island.meta.gate;

  const occupied = new Map(); // kind → Set("x,z")
  const treeCells = new Set(); // "x,z" of every placed tree (spacing + propAt)
  const byKind = new Map(); // kind → placement count
  const placements = []; // { kind, x, z, y, rotY, scale }
  // D64 (V3-D): the per-kind placement index of every tree, so a fell can
  // zero exactly that instance across every material group of its kind.
  const treeIndex = new Map(); // "x,z" → { kind, index }

  const nearLandmark = (x, z) =>
    Math.max(Math.abs(x - cot.x), Math.abs(z - cot.z)) <= COTTAGE_CLEAR_R ||
    Math.max(Math.abs(x - gate.x), Math.abs(z - gate.z)) <= GATE_CLEAR_R;
  const treeNear = (x, z) => {
    for (let dx = -TREE_SPACING_CELLS; dx <= TREE_SPACING_CELLS; dx++) {
      for (let dz = -TREE_SPACING_CELLS; dz <= TREE_SPACING_CELLS; dz++) {
        if (treeCells.has(`${x + dx},${z + dz}`)) return true;
      }
    }
    return false;
  };

  // --- scatter (deterministic: fixed seed, file-order zones) ----------------
  for (const zone of zones) {
    const kind = zone.kind;
    if (!occupied.has(kind)) occupied.set(kind, new Set());
    const taken = occupied.get(kind);
    let placed = 0;
    const attempts = zone.count * ATTEMPTS_PER_INSTANCE;
    for (let a = 0; a < attempts && placed < zone.count; a++) {
      const x = zone.x0 + Math.floor(rnd() * (zone.x1 - zone.x0 + 1));
      const z = zone.z0 + Math.floor(rnd() * (zone.z1 - zone.z0 + 1));
      const key = `${x},${z}`;
      if (taken.has(key)) continue;
      if (island.isPath(x, z) || island.isWater(x, z)) continue; // never on the road/sea
      if (island.heightAt(x, z) <= 0) continue; // sea void
      if (nearLandmark(x, z)) continue; // keep the yard + gate clear
      const blocking = BLOCKING_KINDS.has(kind);
      if (clearPads && hitsAnyPad(x, z, clearPads, blocking ? CANOPY_MARGIN : DECOR_MARGIN)) continue; // D69 factory floor
      if (blocking && treeNear(x, z)) continue; // trees breathe
      taken.add(key);
      if (blocking) treeCells.add(key);
      const c = tileCenter(x, z);
      const perKind = byKind.get(kind) ?? 0;
      if (blocking) treeIndex.set(key, { kind, index: perKind });
      placements.push({
        kind,
        x: c.x,
        z: c.z,
        y: island.surfaceY(x, z), // walker surface — same field enemies stand on
        rotY: rnd() * Math.PI * 2,
        scale: 0.85 + rnd() * 0.3, // organic jitter around the manifest dims
      });
      placed++;
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    }
  }

  // --- instanced render (one InstancedMesh per kind × material group) ------
  const meshes = [];
  const _m4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scl = new THREE.Vector3();

  for (const kind of byKind.keys()) {
    const template = modelLoader ? modelLoader.template(kind) : null;
    if (!template) {
      console.error(`[P8] prop ${kind} has no loaded model — ${byKind.get(kind)} instances skipped`);
      continue;
    }
    const groups = mergeGroupByMaterial(template);
    let minY = Infinity;
    for (const { geometry } of groups) {
      geometry.computeBoundingBox();
      minY = Math.min(minY, geometry.boundingBox.min.y);
    }
    const list = placements.filter((p) => p.kind === kind);
    const blocking = BLOCKING_KINDS.has(kind);
    groups.forEach(({ geometry, material }, gi) => {
      const im = new THREE.InstancedMesh(geometry, material, list.length);
      im.userData.isProp = true;
      im.userData.propKind = kind;
      im.userData.propGroup = gi;
      list.forEach((p, i) => {
        _pos.set(p.x, p.y - minY, p.z); // foot-at-surface, origin-proof
        _euler.set(0, p.rotY, 0);
        _quat.setFromEuler(_euler);
        _scl.setScalar(p.scale);
        _m4.compose(_pos, _quat, _scl);
        im.setMatrixAt(i, _m4);
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere(); // instance-aware → frustum culling works
      im.castShadow = blocking; // trees cast; walkable decoration never (G10 budget)
      im.receiveShadow = false;
      scene.add(im);
      meshes.push(im);
    });
  }

  /** §1.5 occupancy: true when a tree occupies the tile (builder propAt). */
  function propAt(x, z) {
    return treeCells.has(`${x},${z}`);
  }

  // -------------------------------------------------------------------------
  // D64 (V3-C/V3-D): TREE FELLING. The pickaxe core calls this on the fifth
  // hit. The tree leaves the world by zeroing its instance in every material
  // group of its kind (instanced meshes are never rebuilt per fell — one
  // write, one draw call, G10 untouched) and clears its tile from the
  // occupancy set, so the D8 build-block frees IMMEDIATELY (props.propAt is
  // the builder's propAt) and the D68 reroute (V3-E) sees the tree gone.
  // Session-scoped by construction: props are island-level and never rebuilt
  // by a run restart, and the removed cell can never be felled again (no
  // tree record left) — so the +50 credit also cannot repeat.
  // -------------------------------------------------------------------------
  const felledTiles = new Set(); // "x,z" — probe/diagnostic read
  const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  function fellTree(x, z) {
    const key = `${x},${z}`;
    const rec = treeIndex.get(key);
    if (!rec) return { ok: false, reason: 'no_tree' };
    for (const im of meshes) {
      if (im.userData.propKind !== rec.kind) continue;
      im.setMatrixAt(rec.index, zeroMatrix);
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    }
    treeIndex.delete(key);
    treeCells.delete(key); // §1.5/D8: the tile is free for building again
    felledTiles.add(key);
    return { ok: true, kind: rec.kind, index: rec.index, meshes: writtenCount(meshes, rec.kind) };
  }

  /** How many instanced meshes carry this kind (diagnostic, not a law). */
  function writtenCount(list, kind) {
    let n = 0;
    for (const im of list) if (im.userData.propKind === kind) n++;
    return n;
  }

  return {
    propAt,
    fellTree,
    /** Live tree occupancy set (D68 ground-obstacle read; do not mutate). */
    treeTiles: () => treeCells,
    /** Felled-tile log (D64 probes: one entry per felled tree, session-scoped). */
    felledTiles: () => felledTiles,
    get treesRemaining() {
      return treeCells.size;
    },
    get total() {
      return placements.length;
    },
    byKind: () => Object.fromEntries(byKind),
    get meshCount() {
      return meshes.length;
    },
    /** Island-level scenery: built once, survives restarts. Nothing to tear down. */
    destroy() {
      /* no-op by design — props outlive runs (§4.11) */
    },
  };
}