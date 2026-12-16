// GERANIUM — enemy + structure browser skin (SPEC §2.3 P5→P8, §4.5, §4.9).
//
// The ONLY module under src/enemies/ that imports three: the gates run the
// three-free core (corridor/types/waves/cottage) without this file. What
// lives here is pure presentation + the world adapter the types.js stepper
// queries.
//
// P8 (§2.3): the P5 placeholder boxes are gone — every enemy type and boss
// now renders its owner-approved B1 manifest model (enemy_*.glb /
// boss_*.glb), merged per material group (assets/merge.js) and drawn as ONE
// InstancedMesh per (type × material group): §4.9's perf law, "InstancedMesh
// per type", is what keeps the G10 ≤260 draw-call budget alive at wave 15.
// A type whose model failed to load falls back to its old placeholder pair
// (dark chassis + emissive trim) and logs loudly — §4.10/D16: missing
// assets never crash the game, and §4.9's readability law survives the
// fallback because the placeholder hues are the same warning hues.
//
// §4.9 enemy readability law (D20, binding): "dark chassis + emissive trim
// in warning hues (red/orange/violet family); never terrain-adjacent hues".
// The B1 models carry that law in their baked materials (owner-reviewed,
// t_0fd4c168 ruling); the fallback trims keep it as pure emissive bands.
// Bosses get the law's emissive core via their models' trim groups.
//
// Render rules that outlive the placeholders (§4.2 behaviour-linked):
//   - the Moth hovers (fly height), the Mole sinks while burrowed,
//   - Blob fragments render at 0.6 scale (generation > 0),
//   - Phantoms obey §4.5 night visibility + the §1.12 Scout's-Eyes shimmer
//     — they render as individual meshes (per-entity opacity is impossible
//     on a shared InstancedMesh material, and ≤4 phantoms ever walk).
//
//   - createStructureWorld: moved to src/towers/structures.js at P6 (the
//     world adapter the enemy core AND the tower combat core drive, gated
//     three-free by G8). Re-exported at the bottom of this file.

import * as THREE from 'three';
import { phantomVisible, phantomShimmers } from './types.js';
import { mergeGroupByMaterial } from '../assets/merge.js';
import { ENEMIES, BOSSES, BLOOM_THRESHOLD, ENEMY_EMISSIVE_DIM } from '../constants.js';

// Fallback placeholder visuals (§4.9 warning hues) — used only when a B1
// model is missing. fly = hover height, burrow = the Mole sinks underground.
export const ENEMY_VISUALS = Object.freeze({
  creepling: Object.freeze({ trim: 0xff4838, w: 0.5, h: 0.8, d: 0.5 }), // red
  skitter: Object.freeze({ trim: 0xffb347, w: 0.4, h: 0.5, d: 0.7 }), // amber
  boulder: Object.freeze({ trim: 0xff8a2a, w: 1.1, h: 1.2, d: 1.1 }), // orange
  moth: Object.freeze({ trim: 0xc86aff, w: 0.7, h: 0.4, d: 0.7, fly: 2.4 }), // violet
  mole: Object.freeze({ trim: 0xd84aff, w: 0.5, h: 0.5, d: 0.9, burrow: true }), // magenta
  carapace: Object.freeze({ trim: 0x8a5aff, w: 0.8, h: 0.8, d: 1.0 }), // blue-violet
  spore: Object.freeze({ trim: 0xff4fa3, w: 0.6, h: 0.9, d: 0.6 }), // geranium pink
  blob: Object.freeze({ trim: 0xffd84a, w: 0.7, h: 0.6, d: 0.7 }), // yellow
  sapper: Object.freeze({ trim: 0xff2a2a, w: 0.5, h: 0.7, d: 0.5 }), // pure red
  phantom: Object.freeze({ trim: 0xb04aff, w: 0.5, h: 0.9, d: 0.5, opacity: 0.55 }), // violet, spectral
});

// §4.6 bosses — the fallback chassis/core pair. The B1 boss models are
// metre-scaled (dims_m 4.5–6.4 m), so the instanced path draws them at
// scale 1; `scale` here only feeds the 1 m placeholder box.
export const BOSS_VISUALS = Object.freeze({
  warden: Object.freeze({ core: 0x4affd8, w: 1.0, h: 1.4, d: 1.0, scale: 2.2 }),
  brood_mother: Object.freeze({ core: 0xff4fa3, w: 1.0, h: 1.2, d: 1.0, scale: 2.0 }),
  tunnel_king: Object.freeze({ core: 0xffb347, w: 1.0, h: 1.3, d: 1.0, scale: 2.4 }),
  frost_revenant: Object.freeze({ core: 0x9fd8ff, w: 1.0, h: 1.4, d: 1.0, scale: 2.2 }),
  geranium: Object.freeze({ core: 0xff4f6a, w: 1.0, h: 1.5, d: 1.0, scale: 3.0 }),
});

const CHASSIS_COLOR = 0x262a33; // §4.9 "dark chassis" — every type shares it
const TRIM_H_FRAC = 0.3; // fallback trim band height fraction
const BOSS_CORE_FRAC = 0.45; // the boss core band is larger (§4.9)
const PHANTOM_FAINT_OPACITY = 0.16; // Scout's Eyes shimmer (§1.12) — a whisper
const PHANTOM_OPACITY = 0.55; // §4.5 spectral baseline
const BURLY_SINK_FRAC = 0.25; // the burrowed Mole sinks this fraction of its height
const BLOB_SPLIT_SCALE = 0.6; // §4.2 Blob fragments (generation > 0)
const INSTANCE_CAP = 96; // §4.2 wave tables cap live enemies far below this;
// the cap is 3× headroom — an overflow entity is skipped (never crashes).

// Merged template cache: modelId → { groups, height }. Module-level and
// never disposed: the merged geometries are shared by every skin instance
// across every run restart, which is exactly what keeps G11's geometry
// count flat over three restart cycles.
const mergedCache = new Map();

const skinBox = new THREE.BoxGeometry(1, 1, 1); // fallback placeholder box

// Per-frame scratch (§3.3: zero steady-state allocations in the render loop).
const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scl = new THREE.Vector3();

/** modelId for an enemy type / boss id (B1 manifest ids). */
export function enemyModelId(type) {
  return `enemy_${type}`;
}
export function bossModelId(bossId) {
  return `boss_${bossId.replace(/_/g, '')}`; // brood_mother → boss_broodmother
}

// D70c (owner: "some enemies … way too bright, making them hard to look at,
// they should emit a dimmer light"): the enumerated blow-out carriers are the
// EMISSIVE trims whose luminance sits over the bloom threshold — they bloom
// into a glare (measured at boot: the orange trim family #ff8a1e at 1.19,
// the boss cores up to 3.93, threshold 0.78). Every merged material over the
// threshold gets its emissive scaled by ENEMY_EMISSIVE_DIM (−40 %, the
// ruling's ~30–50 % band); under-threshold trims stay authored. The §4.9
// warning hues and the dark-chassis law are untouched — hue and readability
// survive, only the blow-out goes. Integration-side conversion on a CLONE:
// the template materials (modelLoader's) are never mutated (§4.10), and the
// merge cache is built once per modelId per page load — the conversion is
// idempotent by construction (a dimmed material is under the threshold).
function dimOverbrightEmissive(material) {
  if (!material || !material.emissive) return material;
  const e = material.emissive;
  const k = material.emissiveIntensity != null ? material.emissiveIntensity : 1;
  const lum = 0.2126 * e.r + 0.7152 * e.g + 0.0722 * e.b; // the bloom pass's coefficients
  if (lum * k <= BLOOM_THRESHOLD) return material; // under the threshold: authored
  const m = material.clone();
  m.emissive.multiplyScalar(ENEMY_EMISSIVE_DIM);
  return m;
}

function mergedFor(modelId, template) {
  let entry = mergedCache.get(modelId);
  if (!entry) {
    const groups = mergeGroupByMaterial(template).map(({ geometry, material }) => ({
      geometry,
      material: dimOverbrightEmissive(material), // D70c: clone + dim, templates untouched
    }));
    // Foot offset + height from the merged bounds: models are metre-scaled
    // exports whose origin may not sit at the feet — the instance y places
    // bbox.min.y exactly on the surface whatever the origin convention.
    let minY = Infinity;
    let maxY = -Infinity;
    for (const { geometry } of groups) {
      geometry.computeBoundingBox();
      minY = Math.min(minY, geometry.boundingBox.min.y);
      maxY = Math.max(maxY, geometry.boundingBox.max.y);
    }
    entry = { groups, minY, height: maxY - minY };
    mergedCache.set(modelId, entry);
  }
  return entry;
}

/**
 * createEnemySkin — the P8 instanced skin. sync(director, viewMode, opts)
 * updates every live entity once per frame after director.update().
 *
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {object} o.island the decoded island (surfaceY queries)
 * @param {() => Array} [o.lightsProvider] night-light field for §4.5 phantoms
 * @param {{ template(id): THREE.Group|null }} [o.modelLoader] B1 manifest
 *   templates; without it every type renders the placeholder fallback.
 */
export function createEnemySkin({ scene, island, lightsProvider = null, modelLoader = null }) {
  // --- per-kind instanced meshes (B1 models) -------------------------------
  // key → { groups, minY, height, meshes: [InstancedMesh], writes }
  const instanced = new Map();
  const fallbackPool = new Map(); // uid → { chassis, trim, matKey } (no model)
  const phantomPool = new Map(); // uid → { meshes: [Mesh], matKey }
  const matCache = new Map(); // fallback material key → material
  let lastLive = 0;

  function kindKey(e) {
    return e.boss ? `boss:${e.bossId}` : e.type;
  }

  function buildInstanced(key, modelId) {
    const template = modelLoader ? modelLoader.template(modelId) : null;
    if (!template) return null;
    const merged = mergedFor(modelId, template);
    const meshes = merged.groups.map(({ geometry, material }) => {
      const im = new THREE.InstancedMesh(geometry, material, INSTANCE_CAP);
      im.count = 0;
      im.visible = false;
      im.frustumCulled = false; // instances span the island; bounds are per-geometry
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.userData.isEnemy = true; // probe/gate counting (type-level tag)
      im.userData.enemyType = key;
      im.userData.instanced = true;
      scene.add(im);
      return im;
    });
    const rec = { ...merged, meshes, writes: 0 };
    instanced.set(key, rec);
    return rec;
  }

  // Eager build for every catalogued type + boss (models load at boot).
  for (const type of Object.keys(ENEMIES)) {
    if (type !== 'phantom') buildInstanced(type, enemyModelId(type));
  }
  buildInstanced('phantom', enemyModelId('phantom')); // geometry cache; drawn per-entity
  for (const bossId of Object.keys(BOSSES)) buildInstanced(`boss:${bossId}`, bossModelId(bossId));

  // ---------------------------------------------------------------- warm-up
  // §3.3 heap contract (G10 soak, 2026-12-16): a type's geometry upload, its
  // VAO binding state and its SHADOW (MeshDepthMaterial) program variant are
  // all created the first time that type is DRAWN — and the wave spawns its
  // roster one type at a time, so on the wave-15 soak those first-draw costs
  // arrived inside the graded window as step growth (measured: +4 geometries
  // and +0.06…0.13 MB live heap per new type, 0.6 MB total). They are one-time
  // page costs, so they belong to boot: `warm()` draws ONE instance of every
  // catalogued type (and one of each phantom material variant) for the next
  // few frames, `unwarm()` puts the skin back to its empty state. The visible
  // side effect is nothing (the warm instance is hidden at the run origin for
  // <3 frames before the player sees a settled scene) and the real win is that
  // a new enemy type no longer hitches the frame it first appears.
  const warmM = new THREE.Matrix4(); // identity at the island origin, scaled to nothing
  let warmNodes = [];
  function warm() {
    warmM.compose(_pos.set(0, 0, 0), _quat.identity(), _scl.setScalar(0.0001));
    for (const [key, rec] of instanced) {
      if (key === 'phantom') continue;
      for (const mesh of rec.meshes) {
        mesh.setMatrixAt(0, warmM);
        mesh.count = 1;
        mesh.visible = true;
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
    // Phantom draws per-entity meshes (one per material group per variant):
    // materialise one of each variant so its program + geometry upload land here.
    if (warmNodes.length === 0) {
      const rec = instanced.get('phantom');
      if (rec) {
        for (const [matKey, opacity] of [['phantom', PHANTOM_OPACITY], ['phantomFaint', PHANTOM_FAINT_OPACITY]]) {
          const mats = phantomMaterials(matKey, opacity);
          rec.groups.forEach(({ geometry }, gi) => {
            const mesh = new THREE.Mesh(geometry, mats[gi]);
            mesh.position.set(0, 0, 0);
            mesh.scale.setScalar(0.0001);
            scene.add(mesh);
            warmNodes.push(mesh);
          });
        }
      }
    }
  }
  function unwarm() {
    for (const rec of instanced.values()) {
      for (const mesh of rec.meshes) { mesh.count = 0; mesh.visible = false; }
    }
    for (const mesh of warmNodes) scene.remove(mesh);
    warmNodes = [];
  }

  // Phantom material variants: the §4.5 spectral baseline + the §1.12 faint
  // shimmer. Cloned from the template materials so the shared instanced/
  // fallback materials stay opaque.
  const phantomMats = new Map(); // matKey → [material per merged group]
  function phantomMaterials(matKey, opacity) {
    let set = phantomMats.get(matKey);
    if (!set) {
      const rec = instanced.get('phantom');
      set = rec.groups.map(({ material }) => {
        const m = material.clone();
        m.transparent = true;
        m.opacity = opacity;
        m.depthWrite = false; // spectral: never occlude what's behind it
        return m;
      });
      phantomMats.set(matKey, set);
    }
    return set;
  }

  function chassisMat(key, opacity) {
    let m = matCache.get(key);
    if (!m) {
      m = new THREE.MeshLambertMaterial({
        color: CHASSIS_COLOR,
        transparent: opacity !== undefined,
        opacity: opacity ?? 1,
      });
      matCache.set(key, m);
    }
    return m;
  }

  // Pure emissive band: black base + emissive hue → renders at full hue
  // strength regardless of the light angle (§4.9 readability at TD zoom).
  function trimMat(hue) {
    let m = matCache.get(`trim:${hue}`);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color: 0x000000, emissive: hue });
      matCache.set(`trim:${hue}`, m);
    }
    return m;
  }

  function sync(director, viewMode = 'td', opts = {}) {
    // P8 (§1.12): the night + Scout's Eyes context — main.js feeds it from
    // the day cycle and the persisted meta state. Defaults keep the P5/P6
    // call sites (and the G7 browser smoke) behaviour-identical.
    const { isNight = false, scout = false } = opts;
    for (const rec of instanced.values()) rec.writes = 0;
    const live = new Set();
    let liveCount = 0;

    for (const e of director.enemies) {
      live.add(e.uid);
      liveCount++;
      const key = kindKey(e);
      const rec = instanced.get(key);
      const vis = e.boss ? BOSS_VISUALS[e.bossId] : ENEMY_VISUALS[e.type];
      const scale = e.boss ? 1 : e.generation > 0 ? BLOB_SPLIT_SCALE : 1; // GLB metre-scale
      // The island loader is tile-indexed (integer coordinates only — the
      // same contract collision.js and the TD rig follow); a fractional
      // query returns undefined and NaNs the mesh altitude (the P3 camera
      // bug's twin — caught here by pixel evidence, not by mesh counts).
      const surfY = island.surfaceY(Math.floor(e.x), Math.floor(e.z));

      // --- Phantom: §4.5 visibility + §1.12 shimmer, individual meshes ----
      if (e.type === 'phantom') {
        const lights = lightsProvider ? lightsProvider() : [];
        let visible = phantomVisible(e, { viewMode, isNight, lights });
        let faint = false;
        if (!visible && rec) {
          faint = phantomShimmers(e, { viewMode, isNight, lights, scout });
          if (faint) visible = true;
        }
        const matKey = faint ? 'phantomFaint' : 'phantom';
        let pm = phantomPool.get(e.uid);
        if (!pm && rec) {
          const opacity = faint ? PHANTOM_FAINT_OPACITY : PHANTOM_OPACITY;
          const mats = phantomMaterials(matKey, opacity);
          const meshes = rec.groups.map(({ geometry }, gi) => {
            const mesh = new THREE.Mesh(geometry, mats[gi]);
            mesh.userData.isEnemy = true;
            mesh.userData.enemyType = 'phantom';
            mesh.visible = visible;
            scene.add(mesh);
            return mesh;
          });
          pm = { meshes, matKey };
          phantomPool.set(e.uid, pm);
        }
        if (pm) {
          if (pm.matKey !== matKey) {
            // state flip (lit ↔ unlit × scout): swap the shared material set
            pm.matKey = matKey;
            const mats = phantomMaterials(matKey, matKey === 'phantomFaint' ? PHANTOM_FAINT_OPACITY : PHANTOM_OPACITY);
            pm.meshes.forEach((mesh, gi) => { mesh.material = mats[gi]; });
          }
          const y = surfY - rec.minY + (vis?.fly ?? 0);
          const rotY = Math.atan2(e.dirX, e.dirZ);
          for (const mesh of pm.meshes) {
            mesh.visible = visible;
            mesh.position.set(e.x, y, e.z);
            mesh.rotation.set(0, rotY, 0);
            mesh.scale.setScalar(scale);
          }
        }
        continue;
      }

      // --- Instanced path (every B1 type with a loaded model) --------------
      if (rec && rec.writes < INSTANCE_CAP) {
        const i = rec.writes++;
        let y = surfY - rec.minY; // foot-at-surface whatever the model origin
        if (vis?.fly) y = surfY + vis.fly;
        if (e.state === 'burrow' && vis?.burrow) y = surfY - rec.height * BURLY_SINK_FRAC;
        _pos.set(e.x, y, e.z);
        _euler.set(0, Math.atan2(e.dirX, e.dirZ), 0);
        _quat.setFromEuler(_euler);
        _scl.setScalar(scale);
        _m4.compose(_pos, _quat, _scl);
        for (const mesh of rec.meshes) mesh.setMatrixAt(i, _m4);
        continue;
      }

      // --- Fallback placeholder (model missing — loud, never silent) -------
      const hue = e.boss ? vis.core : vis.trim;
      let pair = fallbackPool.get(e.uid);
      if (!pair) {
        const chassis = new THREE.Mesh(skinBox, chassisMat(e.type === 'phantom' ? 'phantom' : e.boss ? 'boss' : 'chassis', vis.opacity));
        chassis.userData.isEnemy = true; // probe/gate counting (chassis only)
        chassis.userData.enemyType = e.boss ? `boss:${e.bossId}` : e.type;
        const trim = new THREE.Mesh(skinBox, trimMat(hue));
        trim.userData.isEnemyTrim = true;
        scene.add(chassis);
        scene.add(trim);
        pair = { chassis, trim, matKey: e.boss ? 'boss' : 'chassis' };
        fallbackPool.set(e.uid, pair);
      }
      pair.chassis.visible = true;
      pair.trim.visible = true;
      const w = vis.w * scale;
      const h = vis.h * scale;
      const d = vis.d * scale;
      let y = surfY + h / 2;
      if (vis.fly) y = surfY + vis.fly + h / 2;
      if (e.state === 'burrow' && vis.burrow) y = surfY - h * 0.25;
      const rotY = Math.atan2(e.dirX, e.dirZ);
      pair.chassis.scale.set(w, h, d);
      pair.chassis.position.set(e.x, y, e.z);
      pair.chassis.rotation.y = rotY;
      const th = h * (e.boss ? BOSS_CORE_FRAC : TRIM_H_FRAC);
      const tw = e.boss ? w * 0.75 : w * 0.7;
      const td = e.boss ? d * 0.75 : d * 0.7;
      pair.trim.scale.set(tw, th, td);
      pair.trim.position.set(e.x, y + h / 2 - th / 2 + 0.01, e.z);
      pair.trim.rotation.y = rotY;
    }

    // Commit the instance counts; an empty type draws nothing.
    for (const rec of instanced.values()) {
      if (rec.meshes.length === 0 || rec === instanced.get('phantom')) continue;
      for (const mesh of rec.meshes) {
        mesh.count = rec.writes;
        mesh.visible = rec.writes > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
    // Retire dead entities.
    for (const [uid, pair] of fallbackPool) {
      if (!live.has(uid)) {
        scene.remove(pair.chassis);
        scene.remove(pair.trim);
        fallbackPool.delete(uid);
      }
    }
    for (const [uid, pm] of phantomPool) {
      if (!live.has(uid)) {
        for (const mesh of pm.meshes) scene.remove(mesh);
        phantomPool.delete(uid);
      }
    }
    lastLive = liveCount;
  }

  /**
   * D36 (§4.9 shot-endpoint law): the enemy's rendered BODY-CENTRE y —
   * exactly where the mesh layer draws it. One law, two readers: sync()
   * places the instances by the origin rules below, and the combat core
   * reads this (injected as targetYOf in main.js) to terminate tracers,
   * shells and chains on the enemy instead of a terrain estimate.
   *   instanced: origin = ground foot-at-surface / Moth hover / burrow
   *   sink (the sync() laws); body centre = origin + (minY + height/2)×scale.
   *   fallback (model missing): the chassis position IS the body centre.
   */
  function renderYOf(e) {
    const vis = e.boss ? BOSS_VISUALS[e.bossId] : ENEMY_VISUALS[e.type];
    const scale = e.boss ? 1 : e.generation > 0 ? BLOB_SPLIT_SCALE : 1;
    const surfY = island.surfaceY(Math.floor(e.x), Math.floor(e.z));
    const rec = instanced.get(kindKey(e));
    if (rec) {
      let y = surfY - rec.minY; // foot-at-surface whatever the model origin
      if (vis?.fly) y = surfY + vis.fly;
      if (e.state === 'burrow' && vis?.burrow) y = surfY - rec.height * BURLY_SINK_FRAC;
      return y + (rec.minY + rec.height / 2) * scale;
    }
    const h = vis.h * scale;
    let y = surfY + h / 2;
    if (vis.fly) y = surfY + vis.fly + h / 2;
    if (e.state === 'burrow' && vis.burrow) y = surfY - h * 0.25;
    return y;
  }

  return {
    sync,
    renderYOf,
    // §3.3 G10 soak: one-time first-draw costs (geometry upload, VAO binding
    // state, shadow depth-program variants) are warmed at boot instead of on
    // the frame a new type first appears.
    warm,
    unwarm,
    /**
     * Tear down for a run restart (P8 §2.3): every instanced/phantom/
     * fallback mesh leaves the scene and the pools clear. The merged
     * geometries live in the module-level cache shared across runs — not
     * disposed here (that is what keeps G11's geometry count flat); the
     * per-skin fallback materials are disposed with the instance.
     */
    destroy() {
      for (const rec of instanced.values()) {
        for (const mesh of rec.meshes) scene.remove(mesh);
      }
      for (const [, pair] of fallbackPool) {
        scene.remove(pair.chassis);
        scene.remove(pair.trim);
      }
      for (const [, pm] of phantomPool) {
        for (const mesh of pm.meshes) scene.remove(mesh);
      }
      for (const m of matCache.values()) m.dispose();
      instanced.clear();
      fallbackPool.clear();
      phantomPool.clear();
      matCache.clear();
    },
    get meshCount() {
      return lastLive; // one entry per live entity
    },
    /** Instanced meshes currently drawn (probe/gate introspection). */
    instancedIds() {
      return [...instanced.entries()]
        .filter(([k, r]) => k !== 'phantom' && r.writes > 0)
        .map(([k]) => k);
    },
  };
}


// ---------------------------------------------------------------------------
// createStructureWorld moved to src/towers/structures.js at P6: the world
// adapter is now shared by the enemy core, the tower combat core (G8 gates it
// three-free) and this skin. Re-exported here so existing import paths keep
// working. Destruction semantics landed with P6 (D14): a structure at 0 HP
// leaves the builder registry for the ruins map (rebuild voucher).
// ---------------------------------------------------------------------------
export { createStructureWorld } from '../towers/structures.js';