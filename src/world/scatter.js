// GERANIUM — the D35 light-source scatter: campfires + glow flowers
// (SPEC §1.15; owner test remarks 2026-12-12: "the map is missing ... a few
// light sources (luminescent flowers, campfires)").
//
// Grounded in the existing scattering code (src/world/props.js — same
// mulberry32 rejection sampling, same merge-per-material InstancedMesh
// rendering, same island-level-scenery law: built once in bootIsland, never
// rebuilt by restartRun, so G11's restart cycles see a flat geometry count by
// construction). The glow is EMISSIVE-ONLY: every B3 light-source model ships
// baked _e materials (ember/amber/violet/pink emissive groups) and the loader
// maps them to Lambert emissive — D35 adds ZERO lights (G2 asserts the census:
// 1 hemi + 1 sun + the 12-light night pool, unchanged; §4.9/§1.15, G10 perf
// protection — real light pools are a separate card with soak evidence).
//
// Published placement rules (D35, asserted by G2 [7]):
//   Campfires — 6 × prop_campfire_pit (the stone-pit model: 3.4 m, the POI
//     read at TD zoom; the small prop_campfire variant is NOT scattered —
//     draw-call budget, §4.9). Fixed seeds, arc anchors along the corridor
//     centreline at s = lengthM × (i + 0.5)/6 (~192 m apart). Each attempt
//     samples a window around its anchor: ±6 m ALONG the corridor axis ×
//     2.5–9 m lateral (seeded), sides alternate left/right; if the primary
//     side's window is unsuitable everywhere (anchor 3 runs through a broad
//     path plaza on this island), the campfire falls back to the opposite
//     side (same budget, same PRNG stream). ≤ 120 attempts per side, then
//     rejection: dry non-path land, footprint 2×2
//     tiles flat within 1 m (the §4.8 slope law), ≥ 6 m Chebyshev from the
//     cottage yard / ≥ 4 m from the gate (props.js clear law), ≥ 40 m from
//     every other campfire, no tree tile (builder propAt). Placed at the
//     footprint's lowest surface (grounded on the low side).
//   Glow flowers — density 1 per 1 200 dry non-path land tiles (the island's
//     own seed is the run seed: mulberry32(island.meta.seed ^ 0x9E3779B9) —
//     D7 fixes the island for every run, so the scatter is fixed too, exactly
//     like PROPS_SEED). Rejection over random tiles (≤ 24 attempts per
//     flower): dry non-path land, landmark yards clear, no tree tile, one
//     flower per kind per tile; kind uniform over the manifest-derived glow
//     list; scale jitter 0.85–1.15 like the B2 kit. Walkable decoration —
//     never blocks building (campfires DO block their tile via propAt).

import * as THREE from 'three';
import { mergeGroupByMaterial } from '../assets/merge.js';
import { tileCenter } from '../build/ghost.js';

const CAMPFIRES_SEED = 0x51ed5ca7; // fixed, documented — the campfire layout is a contract
export const CAMPFIRES_N = 6; // published count (card target ~4–8)
export const CAMPFIRE_KIND = 'prop_campfire_pit';
const CAMPFIRE_OFFSET_MIN_M = 2.5; // the dry strips beside the path start ~1.4 m
// off the centreline on this island; 2.5 keeps a visual margin while staying
// reachable (measured, D35).
const CAMPFIRE_OFFSET_MAX_M = 9.0; // wide band: anchor 3 runs through a broad
// path plaza where nothing legal sits within ~5 m of the centreline — the
// sampler needs the room (published rule, D35).
const CAMPFIRE_ALONG_M = 6.0; // ±6 m slide ALONG the corridor per attempt — a
// pure perpendicular ray threads the plaza's wet gaps; the legal 2×2 pockets
// sit 1–4 m along the axis as well (measured, D35).
const CAMPFIRE_SPACING_M = 40;
const CAMPFIRE_ATTEMPTS = 120;

export const FLOWER_DENSITY_DIV = 1200; // 1 flower per 1 200 dry non-path land tiles
const FLOWER_SEED_XOR = 0x9e3779b9; // mixed with island.meta.seed (the run seed)
const FLOWER_ATTEMPTS_PER = 24;

const COTTAGE_CLEAR_R = 6; // same yard law as props.js (§4.1 yard)
const GATE_CLEAR_R = 4;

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
 * createScatter — campfires + glow flowers on the island.
 *
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {object} o.island the decoded island
 * @param {{ template(id): THREE.Group|null }} o.modelLoader manifest loader
 * @param {object} o.corridor createCorridor(island) — the centreline anchors
 * @param {string[]} o.flowerKinds manifest-derived glow flower ids
 * @param {(x:number,z:number)=>boolean} [o.propAt] tree occupancy (props.js)
 */
export function createScatter({ scene, island, modelLoader, corridor, flowerKinds, propAt }) {
  const cot = island.meta.cottage;
  const gate = island.meta.gate;
  const nearLandmark = (x, z) =>
    Math.max(Math.abs(x - cot.x), Math.abs(z - cot.z)) <= COTTAGE_CLEAR_R ||
    Math.max(Math.abs(x - gate.x), Math.abs(z - gate.z)) <= GATE_CLEAR_R;

  const placements = []; // { kind, x, z, y, rotY, scale }
  const byKind = new Map();
  const fireCells = new Set(); // campfire tiles — the builder blocks them

  // --- campfires: fixed seeds along the corridor ----------------------------
  const rndC = mulberry32(CAMPFIRES_SEED);
  const fires = [];
  if (corridor && corridor.lengthM > 0) {
    for (let i = 0; i < CAMPFIRES_N; i++) {
      const s = (corridor.lengthM * (i + 0.5)) / CAMPFIRES_N;
      const anchor = corridor.positionAt(s);
      const a = corridor.positionAt(Math.max(0, s - 0.5));
      const b = corridor.positionAt(Math.min(corridor.lengthM, s + 0.5));
      const tl = Math.hypot(b.x - a.x, b.z - a.z);
      if (tl < 1e-6) continue; // degenerate tangent — skip (never on this island)
      const txg = (b.x - a.x) / tl; // corridor tangent (unit)
      const tzg = (b.z - a.z) / tl;
      // left-hand perpendicular (−tz, tx); sides alternate along the run.
      // If the primary side's band is unsuitable everywhere (anchor 3 on this
      // island runs through a broad path plaza — every sample wet), the
      // campfire falls back to the opposite side (same attempt budget, same
      // PRNG stream — still deterministic; published rule, D35).
      const px = -tzg;
      const pz = txg;
      const side = i % 2 === 0 ? 1 : -1;
      let placed = false;
      for (const sd of [side, -side]) {
        if (placed) break;
        for (let att = 0; att < CAMPFIRE_ATTEMPTS && !placed; att++) {
          const along = (rndC() * 2 - 1) * CAMPFIRE_ALONG_M;
          const d = CAMPFIRE_OFFSET_MIN_M + rndC() * (CAMPFIRE_OFFSET_MAX_M - CAMPFIRE_OFFSET_MIN_M);
          const wx = anchor.x + txg * along + px * sd * d;
          const wz = anchor.z + tzg * along + pz * sd * d;
          const tx = Math.floor(wx);
          const tz = Math.floor(wz);
          if (tx < 1 || tz < 1 || tx > island.grid - 3 || tz > island.grid - 3) continue;
          // 2×2 footprint: dry, off-path, no tree, flat within 1 m
          let yMin = Infinity;
          let yMax = -Infinity;
          let ok = true;
          for (const [fx, fz] of [[tx, tz], [tx + 1, tz], [tx, tz + 1], [tx + 1, tz + 1]]) {
            if (island.isPath(fx, fz) || island.isWater(fx, fz) || island.heightAt(fx, fz) <= 0) { ok = false; break; }
            if (propAt && propAt(fx, fz)) { ok = false; break; }
            const y = island.surfaceY(fx, fz);
            yMin = Math.min(yMin, y);
            yMax = Math.max(yMax, y);
          }
          if (!ok || yMax - yMin > 1) continue;
          if (nearLandmark(tx, tz) || nearLandmark(tx + 1, tz + 1)) continue;
          const c = tileCenter(tx, tz);
          let tooClose = false;
          for (const f of fires) {
            if (Math.hypot(c.x - f.x, c.z - f.z) < CAMPFIRE_SPACING_M) { tooClose = true; break; }
          }
          if (tooClose) continue;
          fires.push({ x: c.x, z: c.z });
          fireCells.add(`${tx},${tz}`);
          fireCells.add(`${tx + 1},${tz}`);
          fireCells.add(`${tx},${tz + 1}`);
          fireCells.add(`${tx + 1},${tz + 1}`);
          placements.push({ kind: CAMPFIRE_KIND, x: c.x, z: c.z, y: yMin, rotY: rndC() * Math.PI * 2, scale: 1 });
          byKind.set(CAMPFIRE_KIND, (byKind.get(CAMPFIRE_KIND) ?? 0) + 1);
          placed = true;
        }
      }
      if (!placed) console.error(`[D35] campfire ${i}/${CAMPFIRES_N} found no legal spot — skipped`);
    }
  } else {
    console.error('[D35] no corridor for the campfire scatter — campfires skipped');
  }

  // --- glow flowers: seeded density off the island's own seed ---------------
  let dryLand = 0;
  for (let x = 0; x < island.grid; x++) {
    for (let z = 0; z < island.grid; z++) {
      if (!island.isPath(x, z) && !island.isWater(x, z) && island.heightAt(x, z) > 0) dryLand++;
    }
  }
  const kinds = (flowerKinds ?? []).filter((k) => (modelLoader ? modelLoader.template(k) : null));
  const skippedKinds = (flowerKinds ?? []).filter((k) => !kinds.includes(k));
  for (const k of skippedKinds) console.error(`[D35] glow flower ${k} has no loaded model — skipped`);

  const targetFlowers = Math.floor(dryLand / FLOWER_DENSITY_DIV);
  const rndF = mulberry32(((island.meta.seed ?? 0) ^ FLOWER_SEED_XOR) >>> 0);
  const taken = new Map(); // kind → Set("x,z")
  let flowers = 0;
  const attempts = targetFlowers * FLOWER_ATTEMPTS_PER;
  for (let a = 0; a < attempts && flowers < targetFlowers && kinds.length > 0; a++) {
    const tx = Math.floor(rndF() * island.grid);
    const tz = Math.floor(rndF() * island.grid);
    if (island.isPath(tx, tz) || island.isWater(tx, tz) || island.heightAt(tx, tz) <= 0) continue;
    if (nearLandmark(tx, tz)) continue;
    if (propAt && propAt(tx, tz)) continue; // no flowers under the canopy
    const kind = kinds[Math.floor(rndF() * kinds.length)];
    const key = `${tx},${tz}`;
    if (!taken.has(kind)) taken.set(kind, new Set());
    const tk = taken.get(kind);
    if (tk.has(key)) continue;
    tk.add(key);
    const c = tileCenter(tx, tz);
    placements.push({
      kind,
      x: c.x,
      z: c.z,
      y: island.surfaceY(tx, tz),
      rotY: rndF() * Math.PI * 2,
      scale: 0.85 + rndF() * 0.3,
    });
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    flowers++;
  }

  // --- instanced render: one InstancedMesh per kind × material group --------
  const meshes = [];
  const _m4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _scl = new THREE.Vector3();
  for (const kind of byKind.keys()) {
    const template = modelLoader ? modelLoader.template(kind) : null;
    if (!template) continue; // already logged above
    const groups = mergeGroupByMaterial(template);
    let minY = Infinity;
    for (const { geometry } of groups) {
      geometry.computeBoundingBox();
      minY = Math.min(minY, geometry.boundingBox.min.y);
    }
    const list = placements.filter((p) => p.kind === kind);
    groups.forEach(({ geometry, material }, gi) => {
      const im = new THREE.InstancedMesh(geometry, material, list.length);
      im.userData.isScatter = true; // census hooks (G2) — never a Light
      im.userData.scatterKind = kind;
      im.userData.scatterGroup = gi;
      list.forEach((p, i) => {
        _pos.set(p.x, p.y - minY, p.z); // foot-at-surface, origin-proof (props.js law)
        _euler.set(0, p.rotY, 0);
        _quat.setFromEuler(_euler);
        _scl.setScalar(p.scale);
        _m4.compose(_pos, _quat, _scl);
        im.setMatrixAt(i, _m4);
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere(); // instance-aware → frustum culling works
      im.castShadow = false; // decoration + emissive-only: never a shadow caster (G10)
      im.receiveShadow = false;
      scene.add(im);
      meshes.push(im);
    });
  }

  /** §1.5 occupancy: campfires block their tiles (flowers stay walkable). */
  function propAtScatter(x, z) {
    return fireCells.has(`${x},${z}`);
  }

  return {
    propAt: propAtScatter,
    campfires: fires.length,
    flowers,
    dryLandTiles: dryLand,
    targetFlowers,
    byKind: () => Object.fromEntries(byKind),
    get meshCount() {
      return meshes.length;
    },
    /** Island-level scenery: built once, survives restarts (props.js law). */
    destroy() {
      /* no-op by design — the scatter outlives runs (§4.11) */
    },
  };
}