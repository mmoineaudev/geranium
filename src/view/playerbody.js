// GERANIUM — the player body in TD view (SPEC §1.10, D50).
//
//   The owner's report: "the player is not visible in TD mode, it should have
//   a body." D50 rules it: a visible procedural low-poly figure standing at
//   the player's map position, lantern in hand (boss proposal; owner reviews
//   at acceptance).
//
// Browser module (uses three — the three-free law covers view/manager.js +
// view/sim-clock.js only, G5 [1]). Everything is built from boxes: ~12 meshes,
// no asset loads, no textures — the figure reads at TD distance and costs one
// draw call per box. The lantern is an EMISSIVE mesh only: the player's real
// night light is the D47 PointLight in atmosphere.js (it counts against the
// §4.9 light census — this module must never add a light, G14).
//
// Convention: the figure faces −Z at rotation.y = 0, matching the controller's
// yaw law (forward = (−sin yaw, −cos yaw), controller.js) — R_y(yaw) maps the
// body's −Z front onto the player's facing exactly. Origin sits at the FEET.

import * as THREE from 'three';
import { PLAYER_HALF } from '../player/movement.js';

/** Palette (feel values — D50 leaves the look to the acceptance review). */
const C_JACKET = 0x3f7d4e; // geranium green
const C_JACKET_EMISSIVE = 0x14301d; // night readability floor (D47/D48 nights)
const C_PANTS = 0x4a4458;
const C_SKIN = 0xe8b98a;
const C_HAT = 0x2e5d3a;
const C_METAL = 0x2a2e33;
const C_LANTERN_GLASS = 0xffb454; // matches the D47 LANTERN_COLOR family

function box(w, h, d, mat, x, y, z, rx = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  if (rx !== 0) m.rotation.x = rx;
  return m;
}

/**
 * @returns {{group: THREE.Group, update(pos, yaw), setVisible(v),
 *            get visible(), meshCount, dispose()}}
 */
export function createPlayerBody() {
  const group = new THREE.Group();
  group.name = 'playerBody';

  const matJacket = new THREE.MeshStandardMaterial({
    color: C_JACKET,
    emissive: C_JACKET_EMISSIVE,
    emissiveIntensity: 0.5,
    roughness: 0.9,
  });
  const matPants = new THREE.MeshStandardMaterial({ color: C_PANTS, roughness: 0.95 });
  const matSkin = new THREE.MeshStandardMaterial({ color: C_SKIN, roughness: 0.8 });
  const matHat = new THREE.MeshStandardMaterial({
    color: C_HAT,
    emissive: C_HAT,
    emissiveIntensity: 0.18,
    roughness: 0.9,
  });
  const matMetal = new THREE.MeshStandardMaterial({ color: C_METAL, roughness: 0.6, metalness: 0.4 });
  // The lantern glass glows on its own — emissive, never a light (G14 law).
  const matGlass = new THREE.MeshStandardMaterial({
    color: 0x3a2a18,
    emissive: C_LANTERN_GLASS,
    emissiveIntensity: 1.6,
    roughness: 0.4,
  });

  // Legs + torso + head — the figure stands ~1.77 m, the player box is 1.8 m
  // tall (PLAYER_HALF.y × 2) and the eye sits at 1.62 m (controller.js).
  group.add(box(0.16, 0.8, 0.18, matPants, -0.12, 0.4, 0));
  group.add(box(0.16, 0.8, 0.18, matPants, 0.12, 0.4, 0));
  group.add(box(0.44, 0.16, 0.26, matPants, 0, 0.86, 0)); // hips
  group.add(box(0.48, 0.6, 0.28, matJacket, 0, 1.22, 0)); // torso
  group.add(box(0.13, 0.55, 0.15, matJacket, -0.315, 1.2, 0, 0.06)); // left arm
  // Right arm bent forward — the lantern hand.
  group.add(box(0.13, 0.5, 0.15, matJacket, 0.315, 1.22, 0.12, -0.85));
  group.add(box(0.26, 0.28, 0.26, matSkin, 0, 1.66, 0)); // head
  group.add(box(0.32, 0.09, 0.32, matHat, 0, 1.82, 0)); // hat brim
  group.add(box(0.24, 0.12, 0.24, matHat, 0, 1.9, 0)); // hat crown

  // Lantern at the right hand (~1.05 m above the feet, forward of the body):
  // cap + glowing glass + base. The D47 PointLight rides at the player's
  // position independently — the mesh is the visible half of the same idea.
  const lantern = new THREE.Group();
  lantern.position.set(0.36, 1.02, 0.34);
  lantern.add(box(0.12, 0.03, 0.12, matMetal, 0, 0.09, 0)); // cap
  lantern.add(box(0.09, 0.12, 0.09, matGlass, 0, 0.015, 0)); // glass
  lantern.add(box(0.11, 0.025, 0.11, matMetal, 0, -0.06, 0)); // base
  group.add(lantern);

  let meshes = 0;
  group.traverse((o) => {
    if (o.isMesh) meshes++;
  });

  /** Place the figure at the player's feet, facing the player's yaw. */
  function update(pos, yaw) {
    group.position.set(pos.x, pos.y - PLAYER_HALF.y, pos.z);
    group.rotation.y = yaw;
  }

  function setVisible(v) {
    group.visible = Boolean(v);
  }

  function dispose() {
    group.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    for (const m of [matJacket, matPants, matSkin, matHat, matMetal, matGlass]) m.dispose();
    group.removeFromParent();
  }

  return {
    group,
    update,
    setVisible,
    get visible() {
      return group.visible;
    },
    meshCount: meshes,
    dispose,
  };
}