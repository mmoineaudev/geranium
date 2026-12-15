// GERANIUM — the island light + ground-cover scatter (SPEC §1.15, §1.4, §4.8;
// D35 light sources → v2.0 redraft D44/D46).
//
// v2.0 redraft (D42–D46): the D35 campfire scatter is RETIRED (D46 — "campfires
// should be replaced by lanterns"; zero current-state campfire references).
// The scatter now places:
//
//   Lanterns (D46) — the COMMITTED anchors from island.json meta.lanterns
//     (corridor lines flanking the road at the published regular interval +
//     the cottage-yard ring; the placement law is committed with the data and
//     published at the D42 layout gate). Prop geometry is the B5 batch —
//     until it lands, placeholders render: a dark-wood pole + an amber head
//     (§4.9 accent #ffb347), UNLIT (MeshBasicMaterial color = the glow — the
//     emissive-only law: zero Light objects, the G2 census stays 14).
//     Lantern tiles block building (like trees/campfire pits did).
//   Flower fields (D44) — the COMMITTED scatter from island.json
//     meta.flowerField (1 per 80 dry non-path land tiles outside the spawn
//     zone + landmark footprints; positions committed with the data).
//     Placeholder geometry until the B5 batch: a geranium-pink head (§4.9
//     #ff4fa3). Walkable decoration — never blocks building.
//   Glow flowers (D35, UNCHANGED law) — density 1 per 1 200 dry non-path land
//     tiles (the island's own seed is the run seed:
//     mulberry32(island.meta.seed ^ 0x9E3779B9) — D7 fixes the island for
//     every run, so the scatter is fixed too). Rejection over random tiles
//     (≤ 24 attempts per flower): dry non-path land, landmark yards clear,
//     the spawn zone clear (D45 — flowers do not grow in the lava field),
//     no tree tile, one flower per kind per tile; kind uniform over the
//     manifest-derived glow list; scale jitter 0.85–1.15 like the B2 kit.
//     The night lights — emissive-only, walkable.
//
// Grounded in the existing scattering code (src/world/props.js — same
// mulberry32 rejection sampling, same merge-per-material InstancedMesh
// rendering, same island-level-scenery law: built once in bootIsland, never
// rebuilt by restartRun, so G11's restart cycles see a flat geometry count by
// construction). The glow is EMISSIVE-ONLY: D44/D46 add ZERO lights (G2
// asserts the census: 1 hemi + 1 sun + the 12-light night pool, unchanged;
// §4.9/§1.15, G10 perf protection — real light pools are a separate card).

import * as THREE from 'three';
import { mergeGroupByMaterial } from '../assets/merge.js';
import { tileCenter } from '../build/ghost.js';

export const GLOWFLOWER_DENSITY_DIV = 1200; // 1 glow flower per 1 200 dry non-path land tiles (D35, unchanged)
const FLOWER_SEED_XOR = 0x9e3779b9; // mixed with island.meta.seed (the run seed)
const FLOWER_ATTEMPTS_PER = 24;
const V2FLOWER_SEED_XOR = 0x4f17a3d5; // the committed flower-field stream (D44)

const COTTAGE_CLEAR_R = 6; // same yard law as props.js (§4.1 yard)
const GATE_CLEAR_R = 4;

// Placeholder geometry (D44/D46 — the B5 batch replaces these models).
// Feet at y = 0 (foot-at-surface placement, props.js law).
const LANTERN_POLE_GEO = new THREE.BoxGeometry(0.14, 2.3, 0.14).translate(0, 1.15, 0);
const LANTERN_HEAD_GEO = new THREE.BoxGeometry(0.4, 0.4, 0.4).translate(0, 2.5, 0);
const LANTERN_POLE_MAT = new THREE.MeshLambertMaterial({ color: 0x4a3626 }); // dark wood
const LANTERN_HEAD_MAT = new THREE.MeshBasicMaterial({ color: 0xffb347 }); // amber §4.9 — unlit = the glow
const FLOWER_HEAD_GEO = new THREE.BoxGeometry(0.26, 0.22, 0.26).translate(0, 0.11, 0);
const FLOWER_HEAD_MAT = new THREE.MeshLambertMaterial({ color: 0xff4fa3 }); // geranium pink §4.9

/** mulberry32 — same tiny deterministic PRNG family as props.js. */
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

/**
 * createScatter — lanterns + flower fields + glow flowers on the island.
 *
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {object} o.island the decoded island (meta.lanterns / meta.flowerField committed)
 * @param {{ template(id): THREE.Group|null }} o.modelLoader manifest loader
 * @param {string[]} o.flowerKinds manifest-derived glow flower ids
 * @param {(x:number,z:number)=>boolean} [o.propAt] tree occupancy (props.js)
 */
export function createScatter({ scene, island, modelLoader, flowerKinds, propAt }) {
  const cot = island.meta.cottage;
  const gate = island.meta.gate;
  const nearLandmark = (x, z) =>
    Math.max(Math.abs(x - cot.x), Math.abs(z - cot.z)) <= COTTAGE_CLEAR_R ||
    Math.max(Math.abs(x - gate.x), Math.abs(z - gate.z)) <= GATE_CLEAR_R;

  const placements = []; // { kind, x, z, y, rotY, scale }
  const byKind = new Map();
  const lanternCells = new Set(); // lantern tiles — the builder blocks them

  const addPlacement = (kind, x, z, rotY, scale) => {
    placements.push({ kind, x, z, y: island.surfaceY(x, z), rotY, scale });
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  };

  // --- lanterns (D46): the committed anchors, as-is -------------------------
  const lanterns = island.meta.lanterns;
  let lanternCount = 0;
  if (lanterns && Array.isArray(lanterns.anchors)) {
    for (const a of lanterns.anchors) {
      addPlacement('lantern', a.x, a.z, 0, 1);
      lanternCells.add(`${a.x},${a.z}`);
      lanternCount++;
    }
  } else {
    console.error('[D46] island.json carries no committed lantern anchors — lanterns skipped');
  }

  // --- flower fields (D44): the committed scatter, as-is ---------------------
  const field = island.meta.flowerField;
  let flowerCount = 0;
  if (field && Array.isArray(field.positions)) {
    const rndV = mulberry32(((island.meta.seed ?? 0) ^ V2FLOWER_SEED_XOR) >>> 0);
    for (const [x, z] of field.positions) {
      addPlacement('flower_field', x, z, rndV() * Math.PI * 2, 0.85 + rndV() * 0.3);
      flowerCount++;
    }
  } else {
    console.error('[D44] island.json carries no committed flower field — flower fields skipped');
  }

  // --- glow flowers (D35, unchanged density law; spawn-zone-clear refinement)
  let dryLand = 0;
  for (let x = 0; x < island.grid; x++) {
    for (let z = 0; z < island.grid; z++) {
      if (!island.isPath(x, z) && !island.isWater(x, z) && island.heightAt(x, z) > 0) dryLand++;
    }
  }
  const kinds = (flowerKinds ?? []).filter((k) => (modelLoader ? modelLoader.template(k) : null));
  const skippedKinds = (flowerKinds ?? []).filter((k) => !kinds.includes(k));
  for (const k of skippedKinds) console.error(`[D35] glow flower ${k} has no loaded model — skipped`);

  const targetGlowFlowers = Math.floor(dryLand / GLOWFLOWER_DENSITY_DIV);
  const rndF = mulberry32(((island.meta.seed ?? 0) ^ FLOWER_SEED_XOR) >>> 0);
  const taken = new Map(); // kind → Set("x,z")
  let glowFlowers = 0;
  // D60 (Flower Power): the glow-flower records — tile coords + the instance
  // wiring (filled in the render pass below) so the conversion can CONSUME a
  // flower tile (zero-scale its instances) and a fresh run can REGROW them
  // (run-scoped consumption — the scatter outlives runs, the flowers come back).
  const glowRecords = []; // { kind, tileX, tileZ, x, z, y, rotY, scale, index, meshes[], consumed }
  const attempts = targetGlowFlowers * FLOWER_ATTEMPTS_PER;
  for (let a = 0; a < attempts && glowFlowers < targetGlowFlowers && kinds.length > 0; a++) {
    const tx = Math.floor(rndF() * island.grid);
    const tz = Math.floor(rndF() * island.grid);
    if (island.isPath(tx, tz) || island.isWater(tx, tz) || island.heightAt(tx, tz) <= 0) continue;
    if (island.isSpawnZone && island.isSpawnZone(tx, tz)) continue; // D45: not in the lava field
    if (nearLandmark(tx, tz)) continue;
    if (propAt && propAt(tx, tz)) continue; // no flowers under the canopy
    const kind = kinds[Math.floor(rndF() * kinds.length)];
    const key = `${tx},${tz}`;
    if (!taken.has(kind)) taken.set(kind, new Set());
    const tk = taken.get(kind);
    if (tk.has(key)) continue;
    tk.add(key);
    const c = tileCenter(tx, tz);
    const rec = {
      kind,
      tileX: tx,
      tileZ: tz,
      x: c.x,
      z: c.z,
      y: island.surfaceY(tx, tz),
      rotY: rndF() * Math.PI * 2,
      scale: 0.85 + rndF() * 0.3,
      index: -1, // the instance index within the kind's lists (render pass)
      meshes: [], // the InstancedMeshes of the kind (one per material group)
      consumed: false, // D60: the Flower Power conversion eats the tile
    };
    placements.push({
      kind,
      x: rec.x,
      z: rec.z,
      y: rec.y,
      rotY: rec.rotY,
      scale: rec.scale,
      rec,
    });
    glowRecords.push(rec);
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    glowFlowers++;
  }

  // --- instanced render ------------------------------------------------------
  // Placeholder kinds: one InstancedMesh per geometry (lantern pole, lantern
  // head, flower head) — the committed anchors/positions drive the instances.
  // Model kinds (glow flowers): one InstancedMesh per kind × material group
  // (the B3 merge-per-material trick, unchanged).
  const meshes = [];
  const _m4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scl = new THREE.Vector3();

  const emitInstances = (list, geometry, material, kindTag, shadows = false) => {
    if (list.length === 0) return;
    const im = new THREE.InstancedMesh(geometry, material, list.length);
    im.userData.isScatter = true; // census hooks (G2) — never a Light
    im.userData.scatterKind = kindTag;
    list.forEach((p, i) => {
      _pos.set(p.x, p.y, p.z); // foot-at-surface (geometry pre-translated to y=0)
      _euler.set(0, p.rotY, 0);
      _quat.setFromEuler(_euler);
      _scl.setScalar(p.scale);
      _m4.compose(_pos, _quat, _scl);
      im.setMatrixAt(i, _m4);
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere(); // instance-aware → frustum culling works
    im.castShadow = shadows; // decoration + emissive-only: never a shadow caster (G10)
    im.receiveShadow = false;
    scene.add(im);
    meshes.push(im);
  };

  const lanternPlacements = placements.filter((p) => p.kind === 'lantern');
  emitInstances(lanternPlacements, LANTERN_POLE_GEO, LANTERN_POLE_MAT, 'lantern_pole');
  emitInstances(lanternPlacements, LANTERN_HEAD_GEO, LANTERN_HEAD_MAT, 'lantern_head');
  const flowerPlacements = placements.filter((p) => p.kind === 'flower_field');
  emitInstances(flowerPlacements, FLOWER_HEAD_GEO, FLOWER_HEAD_MAT, 'flower_field');

  for (const kind of kinds) {
    const template = modelLoader.template(kind);
    if (!template) continue;
    const groups = mergeGroupByMaterial(template);
    let minY = Infinity;
    for (const { geometry } of groups) {
      geometry.computeBoundingBox();
      minY = Math.min(minY, geometry.boundingBox.min.y);
    }
    const list = placements.filter((p) => p.kind === kind);
    // D60: wire the glow-flower records to their instances — every material
    // group of a kind iterates the SAME list, so record j sits at instance
    // index j in every group's InstancedMesh.
    const recs = list.map((p) => p.rec).filter(Boolean);
    groups.forEach(({ geometry, material }, gi) => {
      const im = new THREE.InstancedMesh(geometry, material, list.length);
      im.userData.isScatter = true;
      im.userData.scatterKind = kind;
      im.userData.scatterGroup = gi;
      list.forEach((p, i) => {
        _pos.set(p.x, p.y - minY, p.z); // foot-at-surface, origin-proof (props.js law)
        _euler.set(0, p.rotY, 0);
        _quat.setFromEuler(_euler);
        _scl.setScalar(p.scale);
        _m4.compose(_pos, _quat, _scl);
        im.setMatrixAt(i, _m4);
        // D60: stash the exact base pose (the group's minY fold included) so
        // consume/regrow restore it byte-exactly.
        if (p.rec && !p.rec.base) {
          p.rec.base = { x: p.x, y: p.y - minY, z: p.z, rotY: p.rotY, scale: p.scale };
        }
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere(); // instance-aware → frustum culling works
      im.castShadow = false;
      im.receiveShadow = false;
      scene.add(im);
      meshes.push(im);
      // Every glow placement carries a rec (the glow loop is the only producer
      // of model-kind placements), so recs[j] sits at list position j = the
      // instance index just written above.
      recs.forEach((r, j) => {
        r.index = j;
        r.meshes.push(im);
      });
    });
  }

  /** §1.5 occupancy: lanterns block their tiles (flowers stay walkable). */
  function propAtScatter(x, z) {
    return lanternCells.has(`${x},${z}`);
  }

  // --- D60 (Flower Power): consume / regrow the glow flowers -----------------
  // Consume zero-scales every instance of the flower on a tile (the converted
  // tile pays for its turret — §4.12/D60 "the flower tile is consumed").
  // Consumption is RUN-SCOPED: startRun calls regrowGlowFlowers(), so a fresh
  // run regrows the field (the scatter outlives runs — the G11 geometry-count
  // law holds: no mesh is added or removed, only instance matrices change).
  function setInstance(rec, scale) {
    if (!rec || rec.index < 0 || !rec.base) return;
    _pos.set(rec.base.x, rec.base.y, rec.base.z);
    _euler.set(0, rec.base.rotY, 0);
    _quat.setFromEuler(_euler);
    _scl.setScalar(scale);
    _m4.compose(_pos, _quat, _scl);
    for (const im of rec.meshes) {
      im.setMatrixAt(rec.index, _m4);
      im.instanceMatrix.needsUpdate = true;
    }
  }

  /** Consume the glow flower on a tile → the record, or null (nothing there). */
  function consumeGlowFlowerAt(x, z) {
    const rec = glowRecords.find((r) => !r.consumed && r.tileX === x && r.tileZ === z);
    if (!rec || rec.index < 0) return null;
    setInstance(rec, 0); // zero scale → degenerate triangles → invisible
    rec.consumed = true;
    return rec;
  }

  /** Regrow every consumed glow flower (a fresh run — D58 scoping). */
  function regrowGlowFlowers() {
    let regrown = 0;
    for (const rec of glowRecords) {
      if (!rec.consumed) continue;
      setInstance(rec, rec.base ? rec.base.scale : rec.scale);
      rec.consumed = false;
      regrown++;
    }
    return regrown;
  }

  return {
    propAt: propAtScatter,
    lanterns: lanternCount,
    flowers: flowerCount, // the committed D44 flower field
    glowFlowers,
    dryLandTiles: dryLand,
    targetGlowFlowers,
    byKind: () => Object.fromEntries(byKind),
    /** D60: the glow-flower records — tile coords + consumed state (targeting). */
    glowFlowerRecords: () => glowRecords,
    consumeGlowFlowerAt,
    regrowGlowFlowers,
    get meshCount() {
      return meshes.length;
    },
    /** Island-level scenery: built once, survives restarts (props.js law). */
    destroy() {
      /* no-op by design — the scatter outlives runs (§4.11) */
    },
  };
}