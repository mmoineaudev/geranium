// GERANIUM — view manager core (SPEC §1.10, §2.3 P3).
//
// Three-free: this module is the exact code path G5 gates in plain Node and
// the code path main.js runs in the browser (the P2 movement.js pattern).
// Poses go in and out as plain numbers — {x,y,z} positions and [x,y,z,w]
// quaternions — the browser wires them to THREE objects.
//
// Two views (§1.10):
//   TD  — a high top-down rig over a pan target. Wheel zoom clamped to
//         30–120 m (§1.10/§1.2), WASD pan + grab-the-map drag pan (§1.2).
//   FPS — the player's shoulders; the browser supplies the live pose every
//         frame from the player controller.
//
// Tab flies TD ↔ FPS over VIEW_TRANSITION_S = 0.4 s ± 0.05 (§1.10, G5):
// position lerp + orientation slerp, smoothstepped. A mid-flight Tab reverses
// from the current interpolated pose. update() always consumes REAL dt —
// time stop (§1.10) freezes the simulation clock, never the camera: the
// flight completes while the sim is stopped (G5 asserts exactly this).

/** §1.10/§2.3 P3: Tab transition duration in seconds (spec: 0.4 s ± 0.05). */
export const VIEW_TRANSITION_S = 0.4;
/** §1.10: wheel zoom range, metres — camera altitude above the pan target. */
export const TD_ZOOM_MIN_M = 30;
export const TD_ZOOM_MAX_M = 120;
/** Feel value (not a spec law): metres of altitude per wheel notch. */
export const TD_WHEEL_STEP_M = 10;
/** Feel value (not a spec law): TD pan speed = this × zoom, metres/second.
 *  Scaling with zoom keeps the pan feel constant across the whole range. */
export const TD_PAN_SPEED_K = 0.5;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------------------
// Small three-free quaternion math — the only implementations that exist
// (G5 drives these directly; nothing re-implements them).
// ---------------------------------------------------------------------------

/** Axis-angle quaternion [x, y, z, w]. */
export function quatFromAxisAngle(ax, ay, az, angleRad) {
  const h = angleRad / 2;
  const s = Math.sin(h);
  return [ax * s, ay * s, az * s, Math.cos(h)];
}

/** Rotate vector v = {x,y,z} by quaternion q = [x,y,z,w]. */
export function quatRotate(q, v) {
  const [qx, qy, qz, qw] = q;
  // t = 2 (q × v);  v' = v + w t + q × t
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx),
  };
}

/** Shortest-arc slerp between quaternions a and b; returns a new [x,y,z,w]. */
export function quatSlerp(a, b, t) {
  let [ax, ay, az, aw] = a;
  let [bx, by, bz, bw] = b;
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw;
    dot = -dot;
  }
  if (dot > 0.9995) {
    // nearly parallel: lerp + renormalise is numerically stable
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    const z = az + (bz - az) * t;
    const w = aw + (bw - aw) * t;
    const n = Math.hypot(x, y, z, w) || 1;
    return [x / n, y / n, z / n, w / n];
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta);
  if (Math.abs(sinTheta) < 1e-12) return [...a]; // parallel — hold
  const s0 = Math.sin((1 - t) * theta) / sinTheta;
  const s1 = Math.sin(t * theta) / sinTheta;
  return [ax * s0 + bx * s1, ay * s0 + by * s1, az * s0 + bz * s1, aw * s0 + bw * s1];
}

/** TD rig orientation: straight down (nadir), north up. rotX(−90°) maps the
 *  camera's −Z forward onto world −Y; screen-up lands on world −Z, which is
 *  what makes W pan toward −Z (§1.2). */
const TD_NADIR_QUAT = quatFromAxisAngle(1, 0, 0, -Math.PI / 2);

/** Smoothstep 0→1 — the flight eases in and out instead of snapping. */
export function smoothstep01(t) {
  return t * t * (3 - 2 * t);
}

/** Ground metres per viewport pixel for a nadir TD camera — drag pan
 *  converts pixels to world units with this (the browser supplies it). */
export function tdMetersPerPixel(zoomM, fovDeg, viewportHeightPx) {
  const groundHeight = 2 * zoomM * Math.tan((fovDeg / 2) * (Math.PI / 180));
  return groundHeight / viewportHeightPx;
}

// ---------------------------------------------------------------------------
// The view manager
// ---------------------------------------------------------------------------

/**
 * @param {object} o
 *   surfaceY(x, z)      ground height under the rig — receives integer tile
 *                       coordinates (the manager floors the pan target; the
 *                       island loader is tile-indexed, like collision.js)
 *   bounds              {minX, maxX, minZ, maxZ} — pan target clamp
 *   start               {x, z, zoom} — initial rig state
 * @returns the view manager (mode/zoom/target/getPose/toggleView/
 *   setFpsPose/pan/dragPan/wheel/update)
 */
export function createViewManager(opts = {}) {
  const surfaceY = opts.surfaceY ?? (() => 0);
  const bounds = opts.bounds ?? null;
  const start = opts.start ?? { x: 192, z: 192, zoom: TD_ZOOM_MAX_M };

  let mode = 'td'; // 'td' | 'fps' | 'transition'
  let trans = null; // { to: 'td'|'fps', t: 0..1, from: {pos, quat} }
  const rig = {
    x: start.x,
    z: start.z,
    zoom: clamp(start.zoom, TD_ZOOM_MIN_M, TD_ZOOM_MAX_M),
  };

  // The live FPS pose, supplied by the browser every frame (player
  // controller eye). Flights to FPS target this, so the flight lands on the
  // player's actual shoulders even while they are moving.
  let fpsPose = null;

  // The authoritative camera pose for this frame (fresh copy per getPose()).
  let cur = tdPose();

  function clampTarget() {
    if (!bounds) return;
    rig.x = clamp(rig.x, bounds.minX, bounds.maxX);
    rig.z = clamp(rig.z, bounds.minZ, bounds.maxZ);
  }

  function tdPose() {
    return {
      // The rig altitude queries the voxel column under the camera: the
      // island loader is tile-indexed (integer coordinates only — the same
      // convention collision.js follows), so floor the pan target first.
      // A fractional query here once produced a NaN camera altitude that
      // rendered empty sky (caught by the P3 browser smoke; the G5 fixture
      // now mimics the loader's integer-only contract).
      pos: {
        x: rig.x,
        y: surfaceY(Math.floor(rig.x), Math.floor(rig.z)) + rig.zoom,
        z: rig.z,
      },
      quat: TD_NADIR_QUAT,
    };
  }

  function lerpPose(from, to, e) {
    return {
      pos: {
        x: from.pos.x + (to.pos.x - from.pos.x) * e,
        y: from.pos.y + (to.pos.y - from.pos.y) * e,
        z: from.pos.z + (to.pos.z - from.pos.z) * e,
      },
      quat: quatSlerp(from.quat, to.quat, e),
    };
  }

  return {
    get mode() {
      return mode;
    },
    get transitionTo() {
      return trans ? trans.to : null;
    },
    get zoom() {
      return rig.zoom;
    },
    get target() {
      return { x: rig.x, z: rig.z };
    },

    /** The pose the renderer should apply this frame (a fresh copy). */
    getPose() {
      return { pos: { ...cur.pos }, quat: [...cur.quat] };
    },

    /** Tab (§1.2/§1.10): fly to the other view. Mid-flight: reverse. */
    toggleView() {
      const to =
        mode === 'transition'
          ? trans.to === 'td'
            ? 'fps'
            : 'td'
          : mode === 'td'
            ? 'fps'
            : 'td';
      trans = { to, t: 0, from: { pos: { ...cur.pos }, quat: [...cur.quat] } };
      mode = 'transition';
    },

    /** Browser → core: the live FPS pose (numbers only; copied, not kept). */
    setFpsPose(pos, quat) {
      fpsPose = {
        pos: { x: pos.x, y: pos.y, z: pos.z },
        quat: [quat[0], quat[1], quat[2], quat[3]],
      };
      if (mode === 'fps') {
        cur = { pos: { ...fpsPose.pos }, quat: [...fpsPose.quat] };
      }
    },

    /** TD pan (§1.2 WASD): forward = up-screen = world −Z. TD mode only —
     *  during a flight the transition owns the camera. */
    pan(forward, strafe, dt) {
      if (mode !== 'td' || !(dt > 0)) return;
      const speed = TD_PAN_SPEED_K * rig.zoom;
      rig.z -= forward * speed * dt; // W → −Z (up-screen)
      rig.x += strafe * speed * dt; //  D → +X (right-screen)
      clampTarget();
    },

    /** TD drag pan (§1.2): grab-the-map — the content follows the cursor,
     *  so the rig target moves against it. */
    dragPan(dxPx, dyPx, metersPerPx) {
      if (mode !== 'td') return;
      rig.x -= dxPx * metersPerPx;
      rig.z -= dyPx * metersPerPx;
      clampTarget();
    },

    /** Wheel zoom (§1.10): notches = deltaY/100; scroll-up zooms in
     *  (altitude down). Clamped to [TD_ZOOM_MIN_M, TD_ZOOM_MAX_M] — G5
     *  holds both ends under abuse. */
    wheel(notches) {
      rig.zoom = clamp(
        rig.zoom + notches * TD_WHEEL_STEP_M,
        TD_ZOOM_MIN_M,
        TD_ZOOM_MAX_M,
      );
    },

    /** Advance one frame with REAL dt — the camera stays live through time
     *  stop (§1.10); the simulation clock is a separate object (sim-clock). */
    update(realDt) {
      if (mode === 'transition') {
        trans.t += realDt / VIEW_TRANSITION_S;
        const e = smoothstep01(Math.min(trans.t, 1));
        const to =
          trans.to === 'td'
            ? tdPose()
            : fpsPose
              ? { pos: { ...fpsPose.pos }, quat: [...fpsPose.quat] }
              : null;
        if (!to) {
          // FPS pose never supplied (browser bug): hold the flight in place
          // rather than fly to a phantom pose.
          trans.t = Math.min(trans.t, 0.999);
          return;
        }
        cur = lerpPose(trans.from, to, e);
        if (trans.t >= 1) {
          mode = trans.to;
          trans = null;
          cur = { pos: { ...to.pos }, quat: [...to.quat] };
        }
      } else if (mode === 'td') {
        cur = tdPose();
      }
      // 'fps': the browser drives the camera from the controller;
      // setFpsPose keeps cur current for the next flight.
    },
  };
}