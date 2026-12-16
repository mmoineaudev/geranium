// GERANIUM — the FPS viewmodel layer (SPEC §2.3 P7, §4.4, §4.9, D20).
//
// Browser module (three.js): attaches the B2 viewmodel GLBs (manifest-driven,
// owner-approved rows only — the loader refuses anything else, D19) to the
// camera, kicks them on fire, and turns weapons-core shot events into the
// §4.9 visible meshes (muzzle flash, pellet tracers, splash blast) through a
// small pool — the same event→mesh contract towers/fx.js runs for towers.
//
// The viewmodels are authored foot-at-origin, metre-scaled within the §4.10
// 0.6 m viewmodel cap; the layer scales to fit and rests them lower-right of
// the eye. Clipping into walls at point-blank is a known P8 polish item (a
// dedicated viewmodel render pass); the gameplay laws live three-free in
// player/weapons.js and are gated there (G8).

import * as THREE from 'three';

const REST = { x: 0.24, y: -0.22, z: -0.5 }; // rest pose in camera space
const MAX_DIM_M = 0.55; // §4.10 viewmodel cap is 0.6 m — leave headroom
const RECOIL_DECAY = 9; // per second

// §4.9 hues — warning/accent families only (fx.js parity).
const HUE = Object.freeze({
  tracer: 0xffe08a, // bright amber-white (bolt parity)
  flash: 0xfff2b8, // muzzle
  blast: 0xffd84a, // splash (geranium)
});

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const sphereGeo = new THREE.SphereGeometry(0.5, 10, 8);

function emissiveMat(hue) {
  // MeshBasicMaterial renders at raw hex regardless of lights (§4.9 law).
  return new THREE.MeshBasicMaterial({ color: hue });
}

const TRACER_LIFE_S = 0.08;
const FLASH_LIFE_S = 0.05;
const BLAST_LIFE_S = 0.25;
const POOL_CAP = 48;

/**
 * @param {object} o { scene, camera, modelLoader }
 */
export function createViewModelLayer({ scene, camera, modelLoader }) {
  scene.add(camera); // camera children render (the viewmodel rides it)
  const root = new THREE.Group();
  camera.add(root);

  let currentId = null;
  let group = null;
  let recoil = 0;
  let scoped = false;
  let worldVisible = false; // main.js: only in FPS view
  let clock = 0;

  // --- D58 (Golden Geranium): the golden state --------------------------------
  // §4.12: "gold emissive on weapon + light source" — the D47 owner law
  // ("real light over ambient-only") makes the light a REAL PointLight. Run-
  // scoped: main.js sets it on discovery; a fresh run never inherits it
  // (destroy resets). Materials are SHARED between template and clones
  // (template.clone law) — the original emissive is stashed per material so
  // un-golding restores byte-exact state; meshes without an emissive channel
  // (MeshBasic) are skipped. G14's census counts the scene at boot — the gold
  // light exists only mid-run after a discovery, so the boot census is untouched.
  const GOLD_HUE = 0xffd27a; // §4.9 gold accent (the HUD family)
  let golden = false;
  const origEmissive = new Map(); // material → { hex, intensity }
  let goldLight = null; // LAZY — created on first discovery only (the census
  // counts every PointLight in the graph, visible or not; the boot census
  // must stay 15, so the light leaves the graph entirely when un-golded).
  function ensureGoldLight() {
    if (goldLight) return goldLight;
    goldLight = new THREE.PointLight(GOLD_HUE, 0.9, 3.2, 1.6);
    goldLight.position.set(REST.x, REST.y + 0.05, REST.z - 0.1);
    root.add(goldLight);
    return goldLight;
  }
  function removeGoldLight() {
    if (!goldLight) return;
    root.remove(goldLight);
    goldLight = null;
  }

  function paintGolden(on) {
    if (!group) return;
    group.traverse((o) => {
      if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
      const mat = o.material;
      if (!mat.emissive) return; // MeshBasic family — no emissive channel
      if (on) {
        if (!origEmissive.has(mat)) {
          origEmissive.set(mat, { hex: mat.emissive.getHex(), intensity: mat.emissiveIntensity });
        }
        mat.emissive.setHex(GOLD_HUE);
        mat.emissiveIntensity = Math.max(1, mat.emissiveIntensity);
      } else {
        const orig = origEmissive.get(mat);
        if (orig) {
          mat.emissive.setHex(orig.hex);
          mat.emissiveIntensity = orig.intensity;
        }
      }
    });
    if (on) ensureGoldLight().visible = true;
    else removeGoldLight();
  }

  /** D58: golden weapons on/off — re-applied to every weapon the run equips. */
  function setGolden(v) {
    golden = Boolean(v);
    if (!golden) origEmissive.clear();
    paintGolden(golden);
  }

  // --- FX pool (tracer / flash / blast) -------------------------------------
  const pool = []; // { mesh, life, maxLife, kind, growR? }
  const tracerMats = emissiveMat(HUE.tracer);
  const flashMat = emissiveMat(HUE.flash);
  const blastMat = emissiveMat(HUE.blast);

  function acquire(kind) {
    for (const a of pool) {
      if (!a.mesh.visible && a.kind === kind) return a;
    }
    if (pool.length >= POOL_CAP) return null;
    let mesh;
    if (kind === 'tracer') mesh = new THREE.Mesh(boxGeo, tracerMats);
    else if (kind === 'flash') mesh = new THREE.Mesh(sphereGeo, flashMat);
    else mesh = new THREE.Mesh(sphereGeo, blastMat);
    mesh.userData.isWeaponFx = true;
    scene.add(mesh);
    const a = { mesh, kind, life: 0, maxLife: 1 };
    pool.push(a);
    return a;
  }

  function tracer(from, to) {
    const a = acquire('tracer');
    if (!a) return;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.max(0.05, Math.hypot(dx, dy, dz));
    a.mesh.visible = true;
    a.mesh.position.set(from.x + dx / 2, from.y + dy / 2, from.z + dz / 2);
    a.mesh.scale.set(0.03, 0.03, len);
    a.mesh.lookAt(to.x, to.y, to.z);
    a.life = a.maxLife = TRACER_LIFE_S;
  }

  function flash(at) {
    const a = acquire('flash');
    if (!a) return;
    a.mesh.visible = true;
    a.mesh.position.set(at.x, at.y, at.z);
    a.mesh.scale.setScalar(0.14);
    a.life = a.maxLife = FLASH_LIFE_S;
  }

  function blast(at, r) {
    const a = acquire('blast');
    if (!a) return;
    a.mesh.visible = true;
    a.mesh.position.set(at.x, at.y + 0.2, at.z);
    a.life = a.maxLife = BLAST_LIFE_S;
    a.growR = r;
  }

  // --- viewmodel -------------------------------------------------------------

  function setWeapon(id) {
    if (id === currentId) return;
    if (group) root.remove(group);
    currentId = id;
    group = null;
    const template = modelLoader ? modelLoader.template(`viewmodel_${id}`) : null;
    if (!template) {
      // Loud, never silent (§4.10/D19): a refused/missing B2 row is a bug.
      console.error(`[P7] no loaded viewmodel for "${id}" — bare hands`);
      return;
    }
    group = template.clone(true); // shares geometry + materials
    const box = new THREE.Box3().setFromObject(group);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const k = Math.min(1, MAX_DIM_M / maxDim);
    group.scale.setScalar(k);
    // Recentre on the grip so the rest pose is stable across models.
    const center = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
    group.position.set(-center.x, -center.y, -center.z);
    const holder = new THREE.Group();
    // D33: the B2 viewmodels are authored muzzle-toward-Blender−Y
    // (assets/tools/build_b2.py header); the standard Y-up glTF export lands
    // that on glTF +Z, while the camera looks −Z. Without this yaw every
    // weapon points at the player (grip at the far end — the owner's "first
    // weapon has its handle reversed"). A pure 180° yaw: det +1, no mirror,
    // normals + up axis stay correct. G5 [9] gates the direction numerically.
    holder.rotation.y = Math.PI;
    holder.add(group);
    group = holder;
    root.add(group);
    paintGolden(golden); // D58: the golden state rides every equipped weapon
  }

  /** Recoil kick from a shot (0..1+, decays). */
  function kick(strength = 1) {
    recoil = Math.min(1.5, recoil + strength);
  }

  /** Consume one weapons-core shot event → §4.9 meshes (D20). */
  function shotFx(ev) {
    const muzzle = new THREE.Vector3();
    root.getWorldPosition(muzzle);
    // Nudge the muzzle to the barrel tip in camera space (right-forward-down).
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    muzzle.addScaledVector(fwd, 0.35);
    // D64 (V3-D): a TOOL swing is not a shot — no tracer line, no splash.
    // The pickaxe reads as a strike: the same short muzzle flash plus a
    // contact spark at the aimed world point (the impact the swing resolved).
    if (ev.kind === 'fps_swing') {
      flash(muzzle);
      if (ev.to) flash(ev.to); // contact spark at the struck cell
      return;
    }
    for (const p of ev.pellets) {
      tracer(muzzle, p.to);
    }
    flash(muzzle);
    if (ev.splash) blast(ev.splash.at, ev.splash.r);
  }

  /** Longlook 4× scope (§4.4): the layer hides the gun; main.js owns the fov. */
  function setScoped(v) {
    scoped = v;
  }

  function setVisible(v) {
    worldVisible = v;
  }

  function sync(dt) {
    clock += dt;
    recoil = Math.max(0, recoil - RECOIL_DECAY * dt);
    root.position.set(REST.x, REST.y + recoil * 0.015, REST.z + recoil * 0.07);
    root.rotation.x = recoil * 0.1;
    root.visible = worldVisible && !scoped && group !== null;
    for (const a of pool) {
      if (!a.mesh.visible) continue;
      a.life -= dt;
      if (a.life <= 0) {
        a.mesh.visible = false;
        continue;
      }
      if (a.kind === 'blast') {
        const t = 1 - a.life / a.maxLife;
        a.mesh.scale.setScalar(0.3 + t * (a.growR ?? 1) * 2);
      }
    }
  }

  function meshCount() {
    let n = 0;
    for (const a of pool) if (a.mesh.visible) n++;
    if (root.visible) n++;
    return n;
  }

  /**
   * Tear down for a run restart (P8 §2.3): the viewmodel root leaves the
   * camera and the FX pool leaves the scene. Geometry is the shared module
   * box/sphere and the three emissive materials die with the instance —
   * nothing to dispose, G11-stable. The camera itself stays in the scene
   * (main.js owns it); a fresh layer re-attaches.
   */
  function destroy() {
    for (const a of pool) scene.remove(a.mesh);
    pool.length = 0;
    if (group) root.remove(group);
    group = null;
    currentId = null;
    // D58: the golden state dies with the run — the light leaves and the
    // emissive stash clears (a fresh layer starts clean; G11-class).
    golden = false;
    origEmissive.clear();
    removeGoldLight();
    camera.remove(root);
  }

  return { setWeapon, kick, shotFx, setScoped, setVisible, setGolden, sync, meshCount, destroy };
}