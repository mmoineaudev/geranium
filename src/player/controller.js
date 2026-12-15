// GERANIUM — FPS player controller (SPEC §2.3 P2, §1.2; P3 view seam).
//
// Browser module: pointer-lock mouse look, physical-key bindings (keys.js —
// AZERTY-safe, D17) and the three-free movement core (movement.js), the
// exact code path G4 gates.
//
// P3 activation model (§1.10): the view manager owns the camera and decides
// which view is live — the page boots on the TD rig, Tab flies to the
// player's shoulders. main.js calls setEnabled(true/false) on those
// transitions; while enabled in FPS view the controller simulates the player
// and drives the camera, and getEyePose() reports the same pose to the view
// manager so flights land on the live shoulders. The P2 click-to-activate
// seam is gone: a click only (re-)requests pointer lock while FPS is enabled.
//
// Nothing here touches the §4.1 laws — speeds, accel, friction, gravity and
// the jump apex live in constants.js and are asserted by G4.

import * as THREE from 'three';
import { createMover, PLAYER_HALF } from './movement.js';
import { createKeyState, applyKeyCode } from './keys.js';

const MOUSE_SENSITIVITY = 0.0022; // rad per px — feel value, not a §4.1 law
const PITCH_LIMIT = Math.PI / 2 - 0.02; // just short of straight up/down
const EYE_HEIGHT_M = 1.62; // eye above the feet (cosmetic; box is 1.8 m tall)

/**
 * @param {object} o { camera, dom, island, spawn?, yaw?, canRequestLock? }
 *   spawn/yaw (optional, D35): explicit initial centre + facing — the cottage
 *   interior binds a second controller to the interior world with its own
 *   door spawn (world/interior.js). Defaults = the published cottage-plateau
 *   spawn facing the gate; the island path is untouched when both are absent.
 *   canRequestLock (optional, V2-F): predicate gating the click-to-regain
 *   path — main.js passes `() => !shopOpen` so a canvas click never steals
 *   the mouse back from an open shop panel.
 * @returns {{update(dt), setEnabled(v), getEyePose(), respawn(),
 *            active, locked, state, keyState, yaw, pitch}}
 */
export function createPlayerController({ camera, dom, island, spawn: spawnOverride = null, yaw: yawOverride = null, canRequestLock = null }) {
  // Spawn: the cottage plateau — flat, headroom-verified by G3 — facing the
  // gate so the corridor is straight ahead. (D35: an explicit spawn/yaw
  // override replaces both — the interior controller spawns at the door.)
  let sx;
  let sz;
  let gate = null;
  let spawn;
  if (spawnOverride) {
    sx = spawnOverride.x;
    sz = spawnOverride.z;
    spawn = { x: spawnOverride.x, y: spawnOverride.y, z: spawnOverride.z };
  } else {
    const c = island.meta.cottage;
    gate = island.meta.gate;
    sx = c.x + 0.5;
    sz = c.z + 0.5;
    spawn = {
      x: sx,
      y: island.surfaceY(c.x, c.z) + PLAYER_HALF.y + 0.05,
      z: sz,
    };
  }
  const mover = createMover(island, { pos: spawn });
  mover.settle();

  const keys = createKeyState();
  // forward = (−sin yaw, −cos yaw) — the three.js YXZ camera convention
  let yaw = yawOverride != null ? yawOverride : gate ? Math.atan2(-(gate.x - sx), -(gate.z - sz)) : 0;
  let pitch = 0;
  let enabled = false; // P3: the view manager enables this in FPS view
  let locked = false;

  camera.rotation.order = 'YXZ';

  function requestLock() {
    try {
      const p = dom.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {}); // denied: keys still drive
    } catch {
      /* pointer lock unavailable — movement still works */
    }
  }

  // --- activation (P3): the view manager calls setEnabled on Tab flights. ---
  // setEnabled(true) happens inside the Tab keydown handler, so the pointer
  // lock request carries the user gesture. A click re-requests the lock
  // whenever it was lost (Esc) while FPS view is enabled.
  function setEnabled(v) {
    if (enabled === v) return;
    enabled = v;
    if (v) {
      requestLock();
    } else {
      clearKeys();
      try {
        if (document.pointerLockElement === dom) document.exitPointerLock();
      } catch {
        /* lock already gone */
      }
    }
  }

  dom.addEventListener('click', () => {
    if (!enabled) return; // TD view: the click belongs to drag-pan/build (P4+)
    // V2-F: never regain the lock while a UI panel owns the mouse — the open
    // shop releases it (main.js toggleShop) and a canvas click outside the
    // panel must not steal it back mid-purchase.
    if (canRequestLock && !canRequestLock()) return;
    requestLock();
  });
  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === dom;
    if (!locked) clearKeys(); // Esc released the lock: no stuck keys
  });
  window.addEventListener('blur', clearKeys);

  // --- mouse look (only while pointer-locked) -------------------------------
  document.addEventListener('mousemove', (e) => {
    if (!enabled || !locked) return;
    yaw -= e.movementX * MOUSE_SENSITIVITY;
    pitch -= e.movementY * MOUSE_SENSITIVITY;
    pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
  });

  // --- physical keys (§1.2, D17): event.code only ----------------------------
  function clearKeys() {
    for (const k of Object.keys(keys)) keys[k] = false;
  }
  window.addEventListener('keydown', (e) => {
    if (applyKeyCode(keys, e.code, true)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    if (applyKeyCode(keys, e.code, false)) e.preventDefault();
  });

  /** The eye pose the FPS camera would show right now — reported to the
   *  view manager every frame so TD→FPS flights target the live shoulders
   *  (numbers only; the core stays three-free). */
  function getEyePose() {
    const p = mover.state.pos;
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(pitch, yaw, 0, 'YXZ'),
    );
    return {
      pos: { x: p.x, y: p.y - PLAYER_HALF.y + EYE_HEIGHT_M, z: p.z },
      quat: [q.x, q.y, q.z, q.w],
    };
  }

  /** Advance the player one frame; drives the camera while FPS-enabled. */
  function update(dt) {
    if (!enabled) return;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fwd = (keys.forward ? 1 : 0) - (keys.back ? 1 : 0);
    const strafe = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    mover.step(
      {
        wishX: fx * fwd + rx * strafe,
        wishZ: fz * fwd + rz * strafe,
        sprint: keys.sprint,
        jump: keys.jump,
      },
      dt,
    );
    const p = mover.state.pos;
    camera.position.set(p.x, p.y - PLAYER_HALF.y + EYE_HEIGHT_M, p.z);
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  }

  return {
    update,
    setEnabled,
    getEyePose,
    respawn: () => mover.respawn(),
    /** P7 movement hooks (§4.7 Swift Roots / D10 Geranium shove). */
    setSpeedMul: (m) => mover.setSpeedMul(m),
    shove: (dx, dz) => mover.shove(dx, dz),
    get active() {
      return enabled; // P3: "active" == the view manager put us in FPS view
    },
    get locked() {
      return locked;
    },
    get state() {
      return mover.state;
    },
    get keyState() {
      return keys; // main.js reads the held WASD for TD pan (§1.2)
    },
    get yaw() {
      return yaw;
    },
    get pitch() {
      return pitch;
    },
  };
}