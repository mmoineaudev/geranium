// GERANIUM — the pickup mesh skin (SPEC §4.7, §2.3 P7, §4.10/D16/D19).
//
// Browser module: mirrors the day cycle's pickup state into the scene. The
// meshes are the B2 manifest models (coin stash, rock prop, the five buff
// pickups) — resolved through the model loader, so unapproved rows are
// refused loudly, never silently substituted. Registry-driven diff-sync, the
// same pattern as the tower meshes: meshes are a pure function of the day
// cycle's state, so API-driven collection/mining/fading lands on screen
// through one source of truth (the P6 render-sync lesson).
//
// Buff pickups bob + spin (they fade at dusk — the mesh simply leaves the
// scene when the day cycle says so; the fade animation is P8 polish).

import * as THREE from 'three';
import { tileCenter } from '../build/ghost.js';
import { BUFF_ORDER } from '../constants.js';

/** Manifest model id per pickup kind — derived from the ids, never file lists. */
export function pickupModelId(p) {
  if (p.kind === 'buff') return `pickup_buff_${p.buffId}`;
  if (p.kind === 'stash') return 'pickup_coin_stash';
  if (p.kind === 'rock') return 'prop_rock';
  return null;
}

/**
 * @param {object} o { scene, island, modelLoader }
 */
export function createPickupMeshes({ scene, island, modelLoader }) {
  const meshes = new Map(); // pickup id → mesh
  let clock = 0;

  function build(p, modelId) {
    const template = modelLoader ? modelLoader.template(modelId) : null;
    if (!template) {
      console.error(`[P7] no loaded model for ${modelId} — pickup ${p.kind} invisible`);
      return null;
    }
    const m = template.clone(true); // shares geometry + materials
    m.userData.isPickup = true;
    m.userData.modelId = modelId;
    m.userData.pickupId = p.id;
    const c = tileCenter(p.x, p.z);
    m.position.set(c.x, island.surfaceY(p.x, p.z), c.z);
    scene.add(m);
    return m;
  }

  function sync(dayCycle, dt = 0) {
    clock += dt;
    const pickups = dayCycle.pickups();
    const alive = new Set();
    for (const p of pickups) {
      if (p.state !== 'fresh') continue; // collected / mined / faded
      alive.add(p.id);
      let m = meshes.get(p.id);
      const modelId = pickupModelId(p);
      if (!m || m.userData.modelId !== modelId) {
        if (m) {
          scene.remove(m);
          meshes.delete(p.id);
        }
        m = build(p, modelId);
        if (!m) continue;
        meshes.set(p.id, m);
      }
      if (p.kind === 'buff') {
        // Bob + spin so buffs read as pickups (§4.9 readability).
        const c = tileCenter(p.x, p.z);
        m.position.y = island.surfaceY(p.x, p.z) + 0.25 + Math.sin(clock * 2.4 + p.id) * 0.08;
        m.rotation.y = clock * 1.2 + p.id;
      }
    }
    for (const [id, m] of meshes) {
      if (!alive.has(id)) {
        scene.remove(m);
        meshes.delete(id);
      }
    }
  }

  function meshCount() {
    return meshes.size;
  }

  /**
   * Tear down for a run restart (P8 §2.3): every pickup mesh leaves the
   * scene. Clones share the template geometry + materials — nothing to
   * dispose, G11-stable.
   */
  function destroy() {
    for (const m of meshes.values()) scene.remove(m);
    meshes.clear();
  }

  return { sync, meshCount, destroy, BUFF_ORDER };
}