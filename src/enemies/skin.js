// GERANIUM — enemy + structure browser skin (SPEC §2.3 P5, §4.5, §4.9).
//
// The ONLY module under src/enemies/ that imports three: the gates run the
// three-free core (corridor/types/waves/cottage) without this file. What
// lives here is pure presentation + the world adapter the types.js stepper
// queries:
//
//   - placeholder meshes for the 10 enemy types and the 5 bosses. The real
//     .glb meshes swap in at P8 (B1 manifest); until then every entity is a
//     dark chassis box + an emissive trim band standing on island.surfaceY,
//     facing its travel direction.
//
//   §4.9 enemy readability law (D20, binding): "dark chassis + emissive trim
//   in warning hues (red/orange/violet family); never terrain-adjacent hues".
//   The first placeholder draft broke it — a bright-green creepling rendered
//   pixel-identical to the grass under the day lights (caught by pixel
//   evidence in the P5 browser smoke, 2026-12-11). Every placeholder hue
//   below is a warning hue, nothing sits in the grass/road/rock families, and
//   the trims are pure emissive (black base + emissive colour) so they read
//   at full strength at any light angle. Bosses get the law's emissive core:
//   the same band, larger. Unique silhouettes + real materials land with P8.
//
//   - createStructureWorld: moved to src/towers/structures.js at P6 (the
//     world adapter the enemy core AND the tower combat core drive, gated
//     three-free by G8). Re-exported at the bottom of this file. Destruction
//     semantics landed with P6 (D14): 0 HP → builder ruins map (rebuild
//     voucher) + mesh hidden.

import * as THREE from 'three';
import { phantomVisible, phantomShimmers } from './types.js';

// §4.9 warning-hue trims — one distinct hue per type, red/orange/violet
// families + the §4.9 accents (amber light #ffb347, geranium pink #ff4fa3).
// fly = hover height, burrow = the Mole sinks into the column underground.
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

// §4.6 bosses — dark chassis, emissive core band in the boss's signature hue.
export const BOSS_VISUALS = Object.freeze({
  warden: Object.freeze({ core: 0x4affd8, w: 1.0, h: 1.4, d: 1.0, scale: 2.2 }),
  brood_mother: Object.freeze({ core: 0xff4fa3, w: 1.0, h: 1.2, d: 1.0, scale: 2.0 }),
  tunnel_king: Object.freeze({ core: 0xffb347, w: 1.0, h: 1.3, d: 1.0, scale: 2.4 }),
  frost_revenant: Object.freeze({ core: 0x9fd8ff, w: 1.0, h: 1.4, d: 1.0, scale: 2.2 }),
  geranium: Object.freeze({ core: 0xff4f6a, w: 1.0, h: 1.5, d: 1.0, scale: 3.0 }),
});

const CHASSIS_COLOR = 0x262a33; // §4.9 "dark chassis" — every type shares it
const TRIM_H_FRAC = 0.3; // trim band height as a fraction of the chassis
const BOSS_CORE_FRAC = 0.45; // the boss core band is larger (§4.9 emissive core)
const PHANTOM_FAINT_OPACITY = 0.16; // Scout's Eyes shimmer (§1.12) — a whisper

const skinBox = new THREE.BoxGeometry(1, 1, 1);

/**
 * createEnemySkin — the placeholder mesh pool. sync(director, viewMode)
 * creates/updates/removes one chassis + trim pair per live entity; call it
 * once per frame after director.update().
 */
export function createEnemySkin({ scene, island, lightsProvider = null }) {
  const pool = new Map(); // entity uid → { chassis, trim }
  const matCache = new Map(); // material key → material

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
    const live = new Set();
    for (const e of director.enemies) {
      live.add(e.uid);
      const vis = e.boss ? BOSS_VISUALS[e.bossId] : ENEMY_VISUALS[e.type];
      const hue = e.boss ? vis.core : vis.trim;
      const scale = e.boss ? vis.scale : e.generation > 0 ? 0.6 : 1; // Blob fragments
      let pair = pool.get(e.uid);
      if (!pair) {
        const chassis = new THREE.Mesh(
          skinBox,
          chassisMat(e.type === 'phantom' ? 'phantom' : e.boss ? 'boss' : 'chassis', vis.opacity),
        );
        chassis.userData.isEnemy = true; // probe/gate counting (chassis only)
        chassis.userData.enemyType = e.boss ? `boss:${e.bossId}` : e.type;
        const trim = new THREE.Mesh(skinBox, trimMat(hue));
        trim.userData.isEnemyTrim = true;
        scene.add(chassis);
        scene.add(trim);
        pair = {
          chassis,
          trim,
          matKey: e.type === 'phantom' ? 'phantom' : e.boss ? 'boss' : 'chassis',
        };
        pool.set(e.uid, pair);
      }
      // Phantom visibility (§4.5): TD always; the FPS-night rule is a pure
      // function of lights — P6 feeds it the Beacon lights (structures.js
      // lights()). Scout's Eyes (§1.12) adds the faint shimmer: an unlit
      // phantom the base rule hides reads as a spectral whisper instead of
      // vanishing — visible-but-faint, never fully invisible while upgraded.
      let visible = true;
      let faint = false;
      if (e.type === 'phantom') {
        const lights = lightsProvider ? lightsProvider() : [];
        visible = phantomVisible(e, { viewMode, isNight, lights });
        faint = !visible && phantomShimmers(e, { viewMode, isNight, lights, scout });
        if (faint) visible = true;
        const wantKey = faint ? 'phantomFaint' : 'phantom';
        if (pair.matKey !== wantKey) {
          pair.matKey = wantKey;
          pair.chassis.material = chassisMat(
            wantKey,
            wantKey === 'phantomFaint' ? PHANTOM_FAINT_OPACITY : vis.opacity,
          );
        }
      }
      pair.chassis.visible = visible;
      pair.trim.visible = visible;
      // The island loader is tile-indexed (integer coordinates only — the
      // same contract collision.js and the TD rig follow); a fractional
      // query returns undefined and NaNs the mesh altitude (the P3 camera
      // bug's twin — caught here by pixel evidence, not by mesh counts).
      const surfY = island.surfaceY(Math.floor(e.x), Math.floor(e.z));
      const w = vis.w * scale;
      const h = vis.h * scale;
      const d = vis.d * scale;
      let y = surfY + h / 2;
      if (vis.fly) y = surfY + vis.fly + h / 2;
      const burrowed = e.state === 'burrow' && vis.burrow;
      if (burrowed) y = surfY - h * 0.25; // mostly sunk — the dig reads through
      const rotY = Math.atan2(e.dirX, e.dirZ); // face the travel direction
      const { chassis, trim } = pair;
      chassis.scale.set(w, h, d);
      chassis.position.set(e.x, y, e.z);
      chassis.rotation.y = rotY;
      // Emissive band on top: the regular trim, or the boss's larger core.
      const th = h * (e.boss ? BOSS_CORE_FRAC : TRIM_H_FRAC);
      const tw = e.boss ? w * 0.75 : w * 0.7;
      const td = e.boss ? d * 0.75 : d * 0.7;
      trim.scale.set(tw, th, td);
      trim.position.set(e.x, y + h / 2 - th / 2 + 0.01, e.z);
      trim.rotation.y = rotY;
    }
    for (const [uid, pair] of pool) {
      if (!live.has(uid)) {
        scene.remove(pair.chassis);
        scene.remove(pair.trim);
        pool.delete(uid);
      }
    }
  }

  return {
    sync,
    /**
     * Tear down for a run restart (P8 §2.3): every chassis/trim leaves the
     * scene and the pools clear. Geometry is the shared module box and the
     * materials die with the instance — nothing to dispose, G11-stable.
     */
    destroy() {
      for (const [, pair] of pool) {
        scene.remove(pair.chassis);
        scene.remove(pair.trim);
      }
      pool.clear();
      matCache.clear();
    },
    get meshCount() {
      return pool.size; // one entry per entity (chassis + trim pair)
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
