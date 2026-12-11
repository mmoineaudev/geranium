// GERANIUM — FPS player controller (SPEC §2.3 P2, §1.2).
//
// Browser module: pointer-lock mouse look, physical-key bindings (keys.js —
// AZERTY-safe, D17) and the three-free movement core (movement.js), the
// exact code path G4 gates.
//
// Activation model: the page boots on the P1 overview camera; the first
// click on the canvas activates the FPS view and requests pointer lock (a
// user gesture is required for lock). P3 (Tab) replaces this with the
// dual-view rig; until then one click = play.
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
 * @param {object} o { camera, dom, island }
 * @returns {{update(dt), respawn(), active, locked, state, yaw, pitch}}
 */
export function createPlayerController({ camera, dom, island }) {
  // Spawn: the cottage plateau — flat, headroom-verified by G3 — facing the
  // gate so the corridor is straight ahead.
  const c = island.meta.cottage;
  const gate = island.meta.gate;
  const sx = c.x + 0.5;
  const sz = c.z + 0.5;
  const spawn = {
    x: sx,
    y: island.surfaceY(c.x, c.z) + PLAYER_HALF.y + 0.05,
    z: sz,
  };
  const mover = createMover(island, { pos: spawn });
  mover.settle();

  const keys = createKeyState();
  // forward = (−sin yaw, −cos yaw) — the three.js YXZ camera convention
  let yaw = Math.atan2(-(gate.x - sx), -(gate.z - sz));
  let pitch = 0;
  let active = false;
  let locked = false;

  camera.rotation.order = 'YXZ';

  // --- activation: first click engages the FPS view + pointer lock ---------
  dom.addEventListener('click', () => {
    active = true;
    try {
      const p = dom.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {}); // denied: keys still drive
    } catch {
      /* pointer lock unavailable — movement still works */
    }
  });
  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === dom;
    if (!locked) clearKeys(); // Esc released the lock: no stuck keys
  });
  window.addEventListener('blur', clearKeys);

  // --- mouse look (only while pointer-locked) -------------------------------
  document.addEventListener('mousemove', (e) => {
    if (!active || !locked) return;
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

  /** Advance the player one frame; drives the camera once active. */
  function update(dt) {
    if (!active) return;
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
    respawn: () => mover.respawn(),
    get active() {
      return active;
    },
    get locked() {
      return locked;
    },
    get state() {
      return mover.state;
    },
    get yaw() {
      return yaw;
    },
    get pitch() {
      return pitch;
    },
  };
}