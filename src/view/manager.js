// GERANIUM — view manager core (SPEC §1.10, §2.3 P3).
//
// Three-free: this module is the exact code path G5 gates in plain Node and
// the code path main.js runs in the browser (the P2 movement.js pattern).
// Poses go in and out as plain numbers — {x,y,z} positions and [x,y,z,w]
// quaternions — the browser wires them to THREE objects.
//
// Two views (§1.10):
//   TD  — an orbitable rig over a pan target (D49): RMB drag orbits — free
//         azimuth 360°, elevation clamped 20–85°; wheel zoom clamped to
//         30–120 m (§1.10/§1.2), WASD pan + grab-the-map drag pan (§1.2),
//         both screen-relative under the orbit angle. Boots nadir — the P3
//         published pose G5 [2] asserts.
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
/** §1.10: wheel zoom range, metres — camera distance from the pan target. */
export const TD_ZOOM_MIN_M = 30;
export const TD_ZOOM_MAX_M = 120;
/** Feel value (not a spec law): metres of altitude per wheel notch. */
export const TD_WHEEL_STEP_M = 10;
/** Feel value (not a spec law): TD pan speed = this × zoom, metres/second.
 *  Scaling with zoom keeps the pan feel constant across the whole range. */
export const TD_PAN_SPEED_K = 0.5;

// --- D49 orbit (§1.2 Mouse row, §1.10 TD view) ------------------------------
// RMB drag orbits the rig: free azimuth 360°, elevation clamped 20°–85°
// (never fully horizontal). The BOOT pose stays nadir — the P3 published
// law G5 [2] asserts (altitude = surfaceY + zoom, forward = −Y exactly);
// the clamp governs USER-DRIVEN elevation, so the first orbit input brings
// it inside [20°, 85°] and every value after that holds there.
/** §1.10/D49: user-orbit elevation clamp, degrees. */
export const TD_ELEV_MIN_DEG = 20;
export const TD_ELEV_MAX_DEG = 85;
export const TD_ELEV_MIN_RAD = (TD_ELEV_MIN_DEG * Math.PI) / 180;
export const TD_ELEV_MAX_RAD = (TD_ELEV_MAX_DEG * Math.PI) / 180;
/** Feel values (not spec laws): orbit sensitivity, radians per pixel of
 *  RMB drag — ≈ 2π per 1256 px, about one screen-width of swing. */
export const TD_ORBIT_AZ_SENS = 0.005;
export const TD_ORBIT_EL_SENS = 0.005;

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** Wrap an angle into [0, 2π) — azimuth is free 360°, never clamped. */
const wrapTau = (a) => ((a % TAU) + TAU) % TAU;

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

/** Quaternion from an orthonormal basis given as COLUMNS (the three.js
 *  camera convention: X = right, Y = up, Z = back = −forward). Standard
 *  trace-based conversion; at the nadir basis (r=(1,0,0), u=(0,0,−1),
 *  b=(0,1,0)) it yields rotX(−90°) = [−√½, 0, 0, √½] exactly — the P3 boot
 *  orientation (forward −Y, screen-up −Z) — so the boot pose and the orbit
 *  pose come from ONE formula. */
export function quatFromBasis(rx, ry, rz, ux, uy, uz, bx, by, bz) {
  // Columns: M = [ r | u | b ]  →  M00=rx M10=ry M20=rz / M01=ux ... (rows)
  const m00 = rx, m10 = ry, m20 = rz;
  const m01 = ux, m11 = uy, m21 = uz;
  const m02 = bx, m12 = by, m22 = bz;
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2; // s = 4w
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2; // s = 4x
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2; // s = 4y
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2; // s = 4z
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const n = Math.hypot(x, y, z, w) || 1;
  return [x / n, y / n, z / n, w / n];
}

/** D49 orbit basis at (az, el): the camera sits `dist` metres from the
 *  target along d = (cos el·sin az, sin el, cos el·cos az) and looks back
 *  at it. Columns are the camera's right/up/back axes. At (0, 90°) this is
 *  the nadir basis → rotX(−90°), the P3 boot orientation (G5 [2]). */
export function tdOrbitQuat(azRad, elRad) {
  const ce = Math.cos(elRad);
  const se = Math.sin(elRad);
  const ca = Math.cos(azRad);
  const sa = Math.sin(azRad);
  return quatFromBasis(
    ca, 0, -sa, // right   = horizontal ⟂ look
    -se * sa, ce, -se * ca, // up      = world-up projected ⟂ look
    ce * sa, se, ce * ca, // back    = −forward = orbit direction d
  );
}

/** The ground-plane basis the pan follows (screen-relative, §1.10/D49):
 *  forward = up-screen = the ground projection of the camera's look,
 *  right = screen-right. At az = 0 this is (−Z, +X) — the P3 pan law
 *  exactly (G5 [2]). One convention, three readers: WASD pan, drag pan and
 *  the G5 orbit block. */
export function tdPanBasis(azRad) {
  const sa = Math.sin(azRad);
  const ca = Math.cos(azRad);
  return { fx: -sa, fz: -ca, rx: ca, rz: -sa };
}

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
 * @returns the view manager (mode/zoom/target/azimuth/elevation/getPose/
 *   toggleView/setFpsPose/pan/dragPan/orbitBy/wheel/update)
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
    // D49 orbit state. Boot stays NADIR (el = 90°, az = 0) — the P3
    // published pose G5 [2] asserts; user-driven elevation is clamped into
    // [20°, 85°] by orbitBy() from the first input onward.
    az: 0,
    el: Math.PI / 2,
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
    // D49: the camera sits `zoom` metres from the pan target along the
    // orbit direction (az, el) and looks back at the target's ground point.
    // At the boot pose (az 0, el 90°) this collapses to the P3 nadir law
    // exactly: pos = (rig.x, surfaceY + zoom, rig.z), quat = rotX(−90°).
    // The rig altitude queries the voxel column under the TARGET: the
    // island loader is tile-indexed (integer coordinates only — the same
    // convention collision.js follows), so floor the pan target first.
    // A fractional query here once produced a NaN camera altitude that
    // rendered empty sky (caught by the P3 browser smoke; the G5 fixture
    // now mimics the loader's integer-only contract).
    const sy = surfaceY(Math.floor(rig.x), Math.floor(rig.z));
    const ce = Math.cos(rig.el);
    const se = Math.sin(rig.el);
    const sa = Math.sin(rig.az);
    const ca = Math.cos(rig.az);
    return {
      pos: {
        x: rig.x + rig.zoom * ce * sa,
        y: sy + rig.zoom * se,
        z: rig.z + rig.zoom * ce * ca,
      },
      quat: tdOrbitQuat(rig.az, rig.el),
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
    /** D49: the live orbit angles (radians) — azimuth free 360° (wrapped
     *  into [0, 2π)), elevation clamped by orbitBy(). */
    get azimuth() {
      return rig.az;
    },
    get elevation() {
      return rig.el;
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

    /** D49 (§1.2 Mouse row): RMB drag orbits the rig. Azimuth is free 360°
     *  (wrapped, never clamped); elevation is clamped to [20°, 85°] — the
     *  camera never goes fully horizontal. TD mode only: during a flight the
     *  transition owns the camera (same rule as pan). */
    orbitBy(dAzRad, dElRad) {
      if (mode !== 'td') return;
      rig.az = wrapTau(rig.az + dAzRad);
      rig.el = clamp(rig.el + dElRad, TD_ELEV_MIN_RAD, TD_ELEV_MAX_RAD);
    },

    /** TD pan (§1.2 WASD): screen-relative under D49 orbit — forward =
     *  up-screen = the ground projection of the camera's look, strafe =
     *  screen-right (tdPanBasis — one convention with dragPan). At az = 0
     *  this is the P3 law exactly: W → −Z, D → +X, speed ∝ zoom. TD mode
     *  only — during a flight the transition owns the camera. */
    pan(forward, strafe, dt) {
      if (mode !== 'td' || !(dt > 0)) return;
      const speed = TD_PAN_SPEED_K * rig.zoom;
      const { fx, fz, rx, rz } = tdPanBasis(rig.az);
      rig.x += (fx * forward + rx * strafe) * speed * dt;
      rig.z += (fz * forward + rz * strafe) * speed * dt;
      clampTarget();
    },

    /** TD drag pan (§1.2): grab-the-map — the content follows the cursor,
     *  so the rig target moves against it. Under D49 orbit the motion
     *  follows the screen basis; vertical screen motion maps to the ground
     *  through the look elevation — at elevation e the ground plane is
     *  foreshortened by sin(e), so a pixel of vertical drag covers
     *  mpp/sin(e) ground metres along screen-forward. At the nadir boot
     *  (sin = 1) and az = 0 this is the P3 law exactly (G5 [2]). */
    dragPan(dxPx, dyPx, metersPerPx) {
      if (mode !== 'td') return;
      const { fx, fz, rx, rz } = tdPanBasis(rig.az);
      const k = metersPerPx / Math.max(0.2, Math.sin(rig.el));
      rig.x += -dxPx * metersPerPx * rx + dyPx * k * fx;
      rig.z += -dxPx * metersPerPx * rz + dyPx * k * fz;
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