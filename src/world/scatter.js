// GERANIUM — the island ground-cover + light scatter (SPEC §1.4, §1.15, §4.8;
// D35 light sources → v2.0 redraft D44/D46).
//
// v2.0 redraft (D42–D46): the D35 campfire scatter is RETIRED (D46 — "campfires
// should be replaced by lanterns"; zero current-state campfire references) and
// the B2 grass tufts are RETIRED (D44 — "grass is currently not looking that
// good"; flowers replace it). The scatter now places, from COMMITTED data:
//
//   Lanterns (D46) — the COMMITTED anchors from island.json meta.lanterns:
//     corridor line anchors (pairs flanking the road at the published 24 m
//     interval) as `prop_lantern`, the cottage-yard ring as
//     `prop_lantern_yard` (the > 9 m / ≤ 9 m split from the cottage centre is
//     the same boundary G2 [2b] asserts). B5 batch, owner-approved; emissive
//     glass only — ZERO Light objects (the emissive-only law, §1.15).
//     Lantern tiles block building (like the retired campfire pits did).
//   Flower field (D44) — the COMMITTED scatter from island.json
//     meta.flowerField (1 per 80 dry non-path land tiles outside the spawn zone
//     + landmark footprints), split uniformly over the four owner-approved B5
//     flower kinds (daisy / tulip / clover / allium). Walkable decoration —
//     never blocks building.
//   Glow flowers (D35, UNCHANGED law) — density 1 per 1 200 dry non-path land
//     tiles (the island's own seed is the run seed:
//     mulberry32(island.meta.seed ^ 0x9E3779B9) — D7 fixes the island for
//     every run, so the scatter is fixed too). Rejection over random tiles
//     (≤ 24 attempts per flower): dry non-path land, landmark yards clear,
//     the spawn zone clear (D45 — flowers do not grow in the lava field),
//     no tree tile, one flower per kind per tile; kind uniform over the
//     manifest-derived glow list; scale jitter 0.85–1.15 like the B2 kit.
//     The night lights — emissive-only, walkable. Flower Power (§1.16/D60)
//     consumes a glow flower's tile: run-scoped, regrown by a fresh run.
//
// Rendering: every kind draws through mergeGroupVertexColored() (assets/merge.js
// — at most 1 lit + 1 emissive InstancedMesh per kind, material colour baked into
// vertex colours per the §4.9 "vertex colours only" law). Four flower kinds +
// two lantern kinds therefore cost 10 draws, not the 26 a per-material merge
// would: the G2 [6] "≤ 1 draw call per visible chunk" budget holds.
//
// Same island-level-scenery law as props.js: built once in bootIsland, never
// rebuilt by restartRun, so G11's restart cycles see a flat geometry count by
// construction. The glow is EMISSIVE-ONLY: D44/D46 add ZERO lights (G2 asserts
// the census: 1 hemi + 1 sun + the 12-light night pool + the player lantern,
// §4.9/§1.15, G10 perf protection).

import * as THREE from 'three';
import { mergeGroupVertexColored } from '../assets/merge.js';
import { tileCenter } from '../build/ghost.js';

export const GLOWFLOWER_DENSITY_DIV = 1200; // 1 glow flower per 1 200 dry non-path land tiles (D35, unchanged)
const FLOWER_SEED_XOR = 0x9e3779b9; // mixed with island.meta.seed (the run seed)
const FLOWER_ATTEMPTS_PER = 24;
const V2FLOWER_SEED_XOR = 0x4f17a3d5; // the committed flower-field stream (D44)
const V2FLOWER_KIND_XOR = 0x1d2c6f41; // kind + yaw/scale stream (kept separate so
// the committed positions never shift when the kind list changes)

const COTTAGE_CLEAR_R = 6; // same yard law as props.js (§4.1 yard)
const GATE_CLEAR_R = 4;
export const LANTERN_YARD_R = 9; // anchors ≤ 9 m from the cottage centre are the yard ring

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

/** First defined value — the model id fallbacks (a missing B5 row is loud, not fatal). */
const pick = (a, b) => (a == null ? b : a);

/**
 * createScatter — lanterns + flower fields + glow flowers on the island.
 *
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {object} o.island the decoded island (meta.lanterns / meta.flowerField committed)
 * @param {{ template(id): THREE.Group|null }} o.modelLoader manifest loader
 * @param {string[]} o.glowFlowerKinds manifest-derived glow flower ids (D35)
 * @param {string[]} o.flowerFieldKinds owner-approved B5 flower ids (D44)
 * @param {string} o.lanternKind corridor lantern model id (D46, prop_lantern)
 * @param {string} [o.yardLanternKind] cottage-yard lantern model id (prop_lantern_yard)
 * @param {(x:number,z:number)=>boolean} [o.propAt] tree occupancy (props.js)
 */
export function createScatter({
  scene,
  island,
  modelLoader,
  glowFlowerKinds,
  flowerFieldKinds,
  lanternKind,
  yardLanternKind,
  propAt,
}) {
  const cot = island.meta.cottage;
  const gate = island.meta.gate;
  const nearLandmark = (x, z) =>
    Math.max(Math.abs(x - cot.x), Math.abs(z - cot.z)) <= COTTAGE_CLEAR_R ||
    Math.max(Math.abs(x - gate.x), Math.abs(z - gate.z)) <= GATE_CLEAR_R;

  const placements = []; // { kind, x, z, y, rotY, scale, rec? }
  const byKind = new Map();
  const lanternCells = new Set(); // lantern tiles — the builder blocks them
  const flowerByKind = new Map(); // D44 census: the per-kind flower split

  const addPlacement = (kind, x, z, rotY, scale, rec = null) => {
    placements.push({ kind, x, z, y: island.surfaceY(x, z), rotY, scale, rec });
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
  };

  // --- lanterns (D46): the committed anchors, as-is -------------------------
  // The two B5 silhouettes: the tall corridor post, the small yard lamp. The
  // yard ring is the set within COTTAGE_LANTERN_RADIUS of the cottage (the
  // generator's committed classification, asserted by G2 [2b]).
  const lanterns = island.meta.lanterns;
  const corridorKind = pick(lanternKind, 'lantern');
  let corridorCount = 0;
  let yardCount = 0;
  if (lanterns && Array.isArray(lanterns.anchors)) {
    for (const a of lanterns.anchors) {
      const yard = Math.hypot(a.x - cot.x, a.z - cot.z) <= LANTERN_YARD_R;
      const kind = yard ? pick(yardLanternKind, corridorKind) : corridorKind;
      addPlacement(kind, a.x, a.z, 0, 1);
      lanternCells.add(`${a.x},${a.z}`);
      if (yard) yardCount++;
      else corridorCount++;
    }
  } else {
    console.error('[D46] island.json carries no committed lantern anchors — lanterns skipped');
  }
  const lanternCount = corridorCount + yardCount;

  // --- flower fields (D44): the committed scatter, as-is ---------------------
  const field = island.meta.flowerField;
  const fieldKinds = (flowerFieldKinds ?? []).filter((k) => (modelLoader ? modelLoader.template(k) : null));
  for (const k of (flowerFieldKinds ?? []).filter((k) => !fieldKinds.includes(k))) {
    console.error(`[D44] flower field kind ${k} has no loaded model — not scattered`);
  }
  let flowerCount = 0;
  if (field && Array.isArray(field.positions)) {
    if (fieldKinds.length === 0) {
      console.error('[D44] no flower-field kind loaded — the committed flower field cannot render');
    }
    const rndV = mulberry32(((island.meta.seed ?? 0) ^ V2FLOWER_SEED_XOR) >>> 0);
    const rndK = mulberry32(((island.meta.seed ?? 0) ^ V2FLOWER_KIND_XOR) >>> 0);
    for (const [x, z] of field.positions) {
      const kind = fieldKinds[Math.floor(rndK() * fieldKinds.length)];
      const rotY = rndV() * Math.PI * 2;
      const scale = 0.85 + rndV() * 0.3;
      if (kind) {
        addPlacement(kind, x, z, rotY, scale);
        flowerByKind.set(kind, (flowerByKind.get(kind) ?? 0) + 1);
        flowerCount++;
      }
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
  const kinds = (glowFlowerKinds ?? []).filter((k) => (modelLoader ? modelLoader.template(k) : null));
  const skippedKinds = (glowFlowerKinds ?? []).filter((k) => !kinds.includes(k));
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
      meshes: [], // the InstancedMeshes of the kind (lit + emissive)
      consumed: false, // D60: the Flower Power conversion eats the tile
    };
    addPlacement(kind, c.x, c.z, rec.rotY, rec.scale, rec);
    glowRecords.push(rec);
    glowFlowers++;
  }

  // --- instanced render ------------------------------------------------------
  // One kind = at most two InstancedMeshes (lit + emissive, merge.js
  // mergeGroupVertexColored): the B5 flower/lantern materials are baked into
  // vertex colours, so 4 flower kinds + 2 lantern kinds cost 10 draws.
  const meshes = [];
  const _m4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scl = new THREE.Vector3();

  const renderKinds = [...new Set(placements.map((p) => p.kind))];
  for (const kind of renderKinds) {
    const template = modelLoader ? modelLoader.template(kind) : null;
    if (!template) {
      console.error(`[D44/D46] scatter kind ${kind} has no loaded model — ${byKind.get(kind)} instances skipped`);
      continue;
    }
    const groups = mergeGroupVertexColored(template);
    let minY = Infinity;
    for (const { geometry } of groups) {
      geometry.computeBoundingBox();
      minY = Math.min(minY, geometry.boundingBox.min.y);
    }
    const list = placements.filter((p) => p.kind === kind);
    // D60: wire the glow-flower records to their instances — every mesh of a
    // kind iterates the SAME list, so record j sits at instance index j.
    const recs = list.map((p) => p.rec).filter(Boolean);
    groups.forEach(({ geometry, material, colorClass }, gi) => {
      const im = new THREE.InstancedMesh(geometry, material, list.length);
      im.userData.isScatter = true; // census hooks (G2) — never a Light
      im.userData.scatterKind = kind;
      im.userData.scatterGroup = gi;
      im.userData.scatterClass = colorClass; // 'lit' | 'emissive' (vertex-coloured)
      list.forEach((p, i) => {
        _pos.set(p.x, p.y - minY, p.z); // foot-at-surface, origin-proof
        _euler.set(0, p.rotY, 0);
        _quat.setFromEuler(_euler);
        _scl.setScalar(p.scale);
        _m4.compose(_pos, _quat, _scl);
        im.setMatrixAt(i, _m4);
        // D60: stash the exact base pose (the minY fold included) so
        // consume/regrow restore it byte-exactly.
        if (p.rec && !p.rec.base) {
          p.rec.base = { x: p.x, y: p.y - minY, z: p.z, rotY: p.rotY, scale: p.scale };
        }
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere(); // instance-aware → frustum culling works
      im.castShadow = false; // decoration + emissive-only: never a shadow caster (G10)
      im.receiveShadow = false;
      scene.add(im);
      meshes.push(im);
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
    corridorLanterns: corridorCount,
    yardLanterns: yardCount,
    lanternKind: corridorKind,
    yardLanternKind: pick(yardLanternKind, corridorKind),
    flowers: flowerCount, // the committed D44 flower field
    flowerByKind: () => Object.fromEntries(flowerByKind),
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
