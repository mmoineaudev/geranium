// GERANIUM — the spawn-zone production FX (SPEC §4.12, D45).
//
// Browser module (three.js). The gate field flashes with LIGHTNING and breathes
// a SMOKE COLUMN each time it produces a mob — VISUAL ONLY, ZERO audio nodes
// (owner ruling verbatim: "visual only: lightning flash + smoke, no sound").
// This module must never import or touch an audio API — G13 [13i] source-
// scans it for every audio surface (AudioContext, createGain, createOscillator,
// .play(, atmosphere imports) and diffs the FX law against island.json
// meta.spawnZone.fx (flash: lightning, smoke: column, perEvent: mob production,
// audio: none).
//
// The trigger law lives in the skin (main.js): the director's onSpawn checks
// island.isSpawnZone at the production point and calls trigger() — the zone is
// the only source (G3), so the FX fire exactly on zone production. Blob
// fragments and boss summons spawn mid-corridor (outside the zone) and never
// trigger it.
//
// Pooled + recycled: the pool never refuses — under extreme stacked-wave load
// the oldest live FX recycles, so EVERY production gets its flash + column
// (§4.12 "each time the zone produces a mob"). Emissive-only materials
// (MeshBasic — §4.9 law): zero Light objects, the G2/G14 light census is
// untouched; the D61 bloom pass makes the additive flash pop.

import * as THREE from 'three';
import { tileCenter } from '../build/ghost.js';

const FLASH_LIFE_S = 0.22; // the lightning strike reads in ~1/5 s
const SMOKE_LIFE_S = 1.7; // the column breathes up and fades
const FLASH_POOL = 8;
const SMOKE_POOL = 12;

const FLASH_COLOR = 0xeaf6ff; // lightning white-blue (§4.9 accent family)
const FLASH_CORE = 0xfff2b8; // the strike's hot core
const SMOKE_COLOR = 0x9a8f85; // ash grey — the lava field's smoke

// Module-level SHARED geometry — built once, reused across every run's pool
// (the legendaryview law; destroy() never disposes them). The MATERIALS stay
// per-pool-object: the flash/smoke fade animates opacity independently per
// pooled FX, and destroy() disposes every material it created (the G11-class
// restart law — no GPU/JS residue across restart cycles).
const BOLT_SEG_GEO = new THREE.BoxGeometry(0.14, 1.5, 0.14);
const CORE_GEO = new THREE.SphereGeometry(0.55, 10, 8);
const SMOKE_PUFF_GEO = new THREE.CylinderGeometry(0.5, 0.34, 1.1, 8, 1, true);

/** The pooled FX objects — flash (bolt + core) and smoke (rising column). */
function buildFlash() {
  const g = new THREE.Group();
  const boltMat = new THREE.MeshBasicMaterial({
    color: FLASH_COLOR,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  // A jagged strike: three thin slabs offset along the fall.
  const s1 = new THREE.Mesh(BOLT_SEG_GEO, boltMat);
  s1.position.set(0, 3.4, 0);
  const s2 = new THREE.Mesh(BOLT_SEG_GEO, boltMat);
  s2.position.set(0.22, 2.1, 0.1);
  s2.rotation.z = -0.24;
  const s3 = new THREE.Mesh(BOLT_SEG_GEO, boltMat);
  s3.position.set(-0.12, 0.9, -0.08);
  s3.rotation.z = 0.3;
  const coreMat = new THREE.MeshBasicMaterial({
    color: FLASH_CORE,
    transparent: true,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const core = new THREE.Mesh(CORE_GEO, coreMat);
  core.position.set(0, 0.4, 0);
  g.add(s1, s2, s3, core);
  g.userData.mats = [boltMat, coreMat];
  return g;
}

function buildSmoke() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: SMOKE_COLOR,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  // Three puffs stacked into a column; they rise, widen and fade together.
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(SMOKE_PUFF_GEO, mat);
    m.position.set((i - 1) * 0.14, 0.6 + i * 0.95, (i % 2) * 0.16 - 0.08);
    m.userData.rise = 1 + i * 0.22; // the upper puffs climb a touch faster
    g.add(m);
  }
  g.userData.mat = mat;
  return g;
}

/**
 * createSpawnFx — the D45 production FX layer.
 * opts: { scene, island }
 *   trigger(x, y, z) — one lightning flash + one smoke column at the point.
 *   update(dt)       — advance the lives (SIM seconds — frozen = no advance,
 *                      the D38 law: a tracer's visual life scales with sim time).
 *   destroy()        — every pooled mesh leaves the scene (G11-stable).
 */
export function createSpawnFx({ scene, island }) {
  if (!scene || !island) throw new Error('createSpawnFx: scene + island required');
  const flashes = [];
  const smokes = [];
  for (let i = 0; i < FLASH_POOL; i++) {
    const g = buildFlash();
    g.visible = false;
    scene.add(g);
    flashes.push({ obj: g, life: 0 });
  }
  for (let i = 0; i < SMOKE_POOL; i++) {
    const g = buildSmoke();
    g.visible = false;
    scene.add(g);
    smokes.push({ obj: g, life: 0 });
  }

  /** Oldest-live-first recycle — the pool never refuses a production. */
  function grab(pool) {
    let best = pool[0];
    for (const a of pool) {
      if (a.life <= 0) return a;
      if (a.life < best.life) best = a;
    }
    return best;
  }

  function trigger(x, y, z) {
    const f = grab(flashes);
    f.obj.visible = true;
    f.obj.position.set(x, y, z);
    f.obj.scale.setScalar(1);
    f.life = FLASH_LIFE_S;
    const s = grab(smokes);
    s.obj.visible = true;
    s.obj.position.set(x, y, z);
    s.obj.scale.setScalar(1);
    s.life = SMOKE_LIFE_S;
  }

  function update(dt) {
    if (!(dt > 0)) return;
    for (const f of flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      const t = Math.max(0, f.life / FLASH_LIFE_S);
      for (const m of f.obj.userData.mats) m.opacity = t; // the strike snaps out
      if (f.life <= 0) f.obj.visible = false;
    }
    for (const s of smokes) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const t = Math.max(0, s.life / SMOKE_LIFE_S);
      s.obj.userData.mat.opacity = 0.5 * t;
      s.obj.scale.setScalar(1 + (1 - t) * 1.6); // the column widens as it dies
      for (const puff of s.obj.children) {
        puff.position.y += dt * puff.userData.rise * 1.4; // it climbs
      }
      if (s.life <= 0) {
        s.obj.visible = false;
        for (const puff of s.obj.children) puff.position.y = 0.6 + s.obj.children.indexOf(puff) * 0.95;
      }
    }
  }

  function destroy() {
    // G11-class restart law: every pooled mesh leaves the scene AND every
    // material this pool created is disposed (the geometry is module-shared —
    // it survives for the next run's pool).
    for (const f of flashes) {
      scene.remove(f.obj);
      for (const m of f.obj.userData.mats) m.dispose();
    }
    for (const s of smokes) {
      scene.remove(s.obj);
      s.obj.userData.mat.dispose();
    }
    flashes.length = 0;
    smokes.length = 0;
  }

  return { trigger, update, destroy };
}

/**
 * The committed FX anchor — the gate (cave mouth): the zone's production
 * point (§1.4 "a cave mouth ... emitting a lightning flash + smoke column
 * whenever it produces a mob"). World position of island.meta.gate.
 */
export function spawnFxAnchor(island) {
  const gate = island.meta.gate;
  const c = tileCenter(gate.x, gate.z);
  return { x: c.x, y: island.surfaceY(gate.x, gate.z), z: c.z };
}