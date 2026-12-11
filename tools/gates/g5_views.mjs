// GERANIUM gate G5 — views + time stop (SPEC §3.1, lands with P3).
//
//   node tools/gates/g5_views.mjs
//
// Pure Node (no browser): drives the game's own view core
// (src/view/manager.js — the exact module main.js runs) and recomputes the
// §1.10 published laws:
//   [1] contract: the view core stays three-free; the published §1.10 values
//       (0.4 s transition, 30–120 m zoom) and the §1.2 Tab binding match the
//       code — doc↔code drift alarm, G4 style
//   [2] TD rig: nadir boot pose (altitude = surfaceY + zoom), WASD pan
//       directions + zoom-proportional speed, island-bounds clamp, grab-the-map
//       drag pan, the m/px helper, pan locked out mid-flight
//   [3] zoom clamps hold EXACTLY at both ends (30 m / 120 m) under abuse
//   [4] Tab flight TD→FPS: completes in 0.4 s ± 0.05 at 60 fps; the flight
//       really interpolates — the mid-pose sits strictly between the ends in
//       position AND orientation (a snapping camera fails this); lands exact
//   [5] Tab flight FPS→TD + mid-flight reversal + the bounds hold at 30 fps
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1–G4: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createViewManager,
  VIEW_TRANSITION_S,
  TD_ZOOM_MIN_M,
  TD_ZOOM_MAX_M,
  TD_WHEEL_STEP_M,
  TD_PAN_SPEED_K,
  quatFromAxisAngle,
  quatRotate,
  tdMetersPerPixel,
} from '../../src/view/manager.js';
import { KEY_BINDINGS, createKeyState, applyKeyCode } from '../../src/player/keys.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DT = 1 / 60;

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const dist3 = (a, b) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const quatClose = (a, b, tol = 1e-9) =>
  a.every((c, i) => near(c, b[i], tol));

/** §1.10 fixture pose: a 45°-yawed FPS camera — never the nadir, so a
 *  position-only lerp still has to slerp the orientation. */
const FIXTURE_FPS_POS = { x: 100, y: 50, z: 300 };
const FIXTURE_FPS_QUAT = quatFromAxisAngle(0, 1, 0, Math.PI / 4);

function newManager(over = {}) {
  return createViewManager({
    surfaceY: () => 3, // flat fixture ground at y=3, altitude = 3 + zoom
    bounds: { minX: 0, maxX: 384, minZ: 0, maxZ: 384 }, // like the real island
    start: { x: 192, z: 192, zoom: 75 },
    ...over,
  });
}

// ---------------------------------------------------------------------------
// [1] Contract: three-free core + the §1.10/§1.2 published values.
// ---------------------------------------------------------------------------
{
  const src = readFileSync(join(ROOT, 'src/view/manager.js'), 'utf8');
  if (/from\s+['"]three|import\s+['"]three/.test(src)) {
    fail('src/view/manager.js imports three — it must stay Node-importable (G5 runs it in plain Node)');
  } else {
    ok('view/manager.js is three-free (plain-Node importable, like movement.js)');
  }

  // §1.10 published values — the doc and the code cannot drift.
  if (VIEW_TRANSITION_S !== 0.4) {
    fail(`VIEW_TRANSITION_S = ${VIEW_TRANSITION_S} ≠ 0.4 s (§1.10/§2.3 P3)`);
  } else {
    ok('Tab transition constant = 0.4 s (§1.10: 0.4 s ± 0.05 — G5 measures the bounds below)');
  }
  if (TD_ZOOM_MIN_M !== 30 || TD_ZOOM_MAX_M !== 120) {
    fail(`zoom clamps ${TD_ZOOM_MIN_M}–${TD_ZOOM_MAX_M} ≠ 30–120 m (§1.10/§1.2)`);
  } else {
    ok('TD wheel zoom clamps 30–120 m (§1.10/§1.2)');
  }

  // §1.2: Tab switches views — physical code only (D17), one map (keys.js).
  if (KEY_BINDINGS.Tab !== 'toggleView') {
    fail(`KEY_BINDINGS.Tab = ${KEY_BINDINGS.Tab} ≠ 'toggleView' (§1.2)`);
  } else {
    ok('§1.2: Tab → toggleView bound through the one physical-code map (D17)');
  }
  const st = createKeyState();
  if (st.toggleView !== false) fail('createKeyState().toggleView is not false');
  if (applyKeyCode(st, 'Tab', true) !== true || st.toggleView !== true) {
    fail('applyKeyCode(Tab) did not set toggleView');
  } else {
    ok('key state machine carries the view toggle (held-state; edges fire in main.js)');
  }
}

// ---------------------------------------------------------------------------
// [2] TD rig: nadir pose, WASD pan, bounds, drag pan, m/px helper.
// ---------------------------------------------------------------------------
{
  const m = newManager();

  // Boot pose: nadir over the target, altitude = surfaceY + zoom.
  const p0 = m.getPose();
  const fwd = quatRotate(p0.quat, { x: 0, y: 0, z: -1 });
  if (!near(fwd.x, 0, 1e-9) || !near(fwd.y, -1, 1e-9) || !near(fwd.z, 0, 1e-9)) {
    fail(`boot pose is not nadir: forward = (${fwd.x.toFixed(3)}, ${fwd.y.toFixed(3)}, ${fwd.z.toFixed(3)})`);
  } else if (
    !near(p0.pos.x, 192, 1e-9) ||
    !near(p0.pos.z, 192, 1e-9) ||
    !near(p0.pos.y, 3 + 75, 1e-9)
  ) {
    fail(`boot pose != surfaceY + zoom over target: (${p0.pos.x}, ${p0.pos.y}, ${p0.pos.z})`);
  } else {
    ok('TD boot pose: nadir (forward = −Y), altitude = surfaceY + zoom over the pan target');
  }

  // WASD pan (§1.2): W = up-screen = −Z, D = right = +X; speed ∝ zoom.
  m.pan(1, 0, 1); // 1 s forward at zoom 75 → 37.5 m
  const t1 = m.target;
  if (!near(t1.z, 192 - TD_PAN_SPEED_K * 75, 1e-9) || !near(t1.x, 192, 1e-9)) {
    fail(`W pan: target (${t1.x.toFixed(2)}, ${t1.z.toFixed(2)}) != (192, 154.50)`);
  } else {
    ok(`WASD pan: W moved the target −Z ${(192 - t1.z).toFixed(1)} m in 1 s at zoom 75 (speed = ${TD_PAN_SPEED_K} × zoom)`);
  }
  m.pan(0, 1, 1); // D → +X
  const t2 = m.target;
  if (!near(t2.x, t1.x + TD_PAN_SPEED_K * 75, 1e-9)) {
    fail(`D pan: x ${t2.x.toFixed(2)} != ${(t1.x + TD_PAN_SPEED_K * 75).toFixed(2)}`);
  } else {
    ok('D pan moves the target +X (right-screen)');
  }
  m.pan(-1, 0, 1);
  m.pan(0, -1, 1);
  const t3 = m.target;
  if (!near(t3.x, 192, 1e-9) || !near(t3.z, 192, 1e-9)) {
    fail(`S/A pan did not return the target to start: (${t3.x.toFixed(2)}, ${t3.z.toFixed(2)})`);
  }

  // Pan speed scales with zoom (constant feel across the range): the
  // zoom-120 displacement must be 120/75 × the zoom-75 one.
  const mZoom = newManager({ start: { x: 192, z: 192, zoom: 120 } });
  mZoom.pan(1, 0, 1);
  const wantZoomPan = (120 / 75) * (192 - t1.z);
  if (!near(192 - mZoom.target.z, wantZoomPan, 1e-9)) {
    fail(`pan speed does not scale with zoom: ${(192 - mZoom.target.z).toFixed(2)} m != ${wantZoomPan.toFixed(2)} m (120/75 × the zoom-75 displacement)`);
  } else {
    ok(`pan speed scales with zoom (zoom 120: ${(192 - mZoom.target.z).toFixed(1)} m/s = 120/75 × the zoom-75 speed)`);
  }

  // Bounds clamp: hammer into the far corner, stay inside [0, 384]².
  const mB = newManager();
  for (let i = 0; i < 100; i++) mB.pan(1, 1, 0.5);
  const tb = mB.target;
  if (tb.x > 384 || tb.z > 384 || tb.x < 0 || tb.z < 0) {
    fail(`pan escaped the island bounds: (${tb.x.toFixed(1)}, ${tb.z.toFixed(1)})`);
  } else {
    ok(`pan clamped to the island bounds (hammered to (${tb.x.toFixed(1)}, ${tb.z.toFixed(1)}), stayed in [0, 384]²)`);
  }

  // Drag pan (§1.2): grab-the-map — content follows the cursor, so the rig
  // target moves against it (dx>0 → −X, dy>0 → −Z).
  const mD = newManager();
  mD.dragPan(100, 60, 0.5); // 100 px right, 60 px down at 0.5 m/px
  const td = mD.target;
  if (!near(td.x, 192 - 50, 1e-9) || !near(td.z, 192 - 30, 1e-9)) {
    fail(`drag pan: target (${td.x.toFixed(2)}, ${td.z.toFixed(2)}) != (142, 162)`);
  } else {
    ok('drag pan: the map follows the cursor (dx>0 → target −X, dy>0 → target −Z)');
  }

  // Pan is TD-only: mid-flight the transition owns the camera.
  const mF = newManager();
  mF.toggleView();
  const before = mF.target;
  mF.pan(1, 0, 1);
  mF.dragPan(500, 500, 1);
  const after = mF.target;
  if (before.x !== after.x || before.z !== after.z) {
    fail('pan/drag moved the rig mid-transition — the flight must own the camera');
  } else {
    ok('pan/drag ignored mid-transition (the flight owns the camera)');
  }

  // The drag scale helper: ground metres per pixel at zoom/fov/viewport.
  const mpp = tdMetersPerPixel(120, 60, 800);
  const want = (2 * 120 * Math.tan(Math.PI / 6)) / 800;
  if (!near(mpp, want, 1e-12)) {
    fail(`tdMetersPerPixel(120, 60, 800) = ${mpp} != ${want}`);
  } else {
    ok(`drag scale helper: ${mpp.toFixed(4)} m/px at zoom 120, fov 60°, 800 px tall`);
  }
}

// ---------------------------------------------------------------------------
// [3] Zoom clamps: exactly 30 m and 120 m, at both ends, under abuse.
// ---------------------------------------------------------------------------
{
  const m = newManager(); // zoom 75
  m.wheel(-1); // one notch "up" = zoom in = altitude down
  if (!near(m.zoom, 75 - TD_WHEEL_STEP_M, 1e-12)) {
    fail(`wheel notch: zoom ${m.zoom} != ${75 - TD_WHEEL_STEP_M}`);
  }
  m.wheel(1);
  if (!near(m.zoom, 75, 1e-12)) fail('wheel did not return the zoom to 75');

  for (let i = 0; i < 100; i++) m.wheel(-1); // 100 notches of zoom-in abuse
  if (m.zoom !== TD_ZOOM_MIN_M) {
    fail(`zoom-in abuse: zoom ${m.zoom} != ${TD_ZOOM_MIN_M} — the near clamp leaked`);
  }
  for (let i = 0; i < 200; i++) m.wheel(1); // …then zoom-out abuse
  if (m.zoom !== TD_ZOOM_MAX_M) {
    fail(`zoom-out abuse: zoom ${m.zoom} != ${TD_ZOOM_MAX_M} — the far clamp leaked`);
  }
  for (let i = 0; i < 50; i++) {
    m.wheel(-1);
    m.wheel(1);
  }
  if (m.zoom !== TD_ZOOM_MAX_M) fail('clamp did not hold at the far end after mixed abuse');
  ok(`zoom clamps hold EXACTLY at both ends: ${TD_ZOOM_MIN_M} m and ${TD_ZOOM_MAX_M} m under 350 notches of abuse`);
}

// ---------------------------------------------------------------------------
// [4] Tab flight TD→FPS: 0.4 s ± 0.05 at 60 fps, real interpolation, exact
//     landing. A snapping camera fails the mid-flight check (that is the
//     gate's teeth — the same role G4's discrete-stepping negative half plays).
// ---------------------------------------------------------------------------
{
  const m = newManager();
  m.setFpsPose(FIXTURE_FPS_POS, FIXTURE_FPS_QUAT);
  const from = m.getPose(); // the TD boot pose
  m.toggleView();
  if (m.mode !== 'transition' || m.transitionTo !== 'fps') {
    fail(`toggleView did not start the TD→FPS flight (mode=${m.mode}, to=${m.transitionTo})`);
  }

  const targetFrames = Math.round(VIEW_TRANSITION_S / DT); // 24
  let n = 0;
  let mid = null;
  while (m.mode === 'transition' && n < 120) {
    m.update(DT);
    n++;
    if (n === Math.floor(targetFrames / 2)) mid = m.getPose(); // t = 0.5
  }
  const elapsed = n * DT;
  if (m.mode !== 'fps') {
    fail(`TD→FPS flight never landed (mode=${m.mode} after ${n} frames)`);
  } else if (elapsed < 0.35 || elapsed > 0.45) {
    fail(`TD→FPS flight took ${elapsed.toFixed(3)} s — outside 0.4 s ± 0.05 (§1.10)`);
  } else {
    ok(`TD→FPS flight: ${n} frames @ 60 fps = ${elapsed.toFixed(3)} s ∈ [0.35, 0.45] (§1.10: 0.4 s ± 0.05)`);
  }

  if (!mid) {
    fail('never sampled the mid-flight pose');
  } else {
    const span = dist3(from.pos, FIXTURE_FPS_POS);
    const dFrom = dist3(mid.pos, from.pos);
    const dTo = dist3(mid.pos, FIXTURE_FPS_POS);
    if (dFrom < 0.05 * span || dTo < 0.05 * span) {
      fail(
        `mid-flight pose sits on an endpoint (dFrom=${dFrom.toFixed(2)}, dTo=${dTo.toFixed(2)}, span=${span.toFixed(2)}) — the camera snapped, it did not fly`,
      );
    } else if (quatClose(mid.quat, from.quat) || quatClose(mid.quat, FIXTURE_FPS_QUAT)) {
      fail('mid-flight orientation equals an endpoint — the orientation snapped instead of slerping');
    } else {
      ok(
        `the flight interpolates: mid pose strictly between the ends ` +
          `(${dFrom.toFixed(1)} m from start, ${dTo.toFixed(1)} m from target; orientation slerped)`,
      );
    }
  }

  const end = m.getPose();
  if (
    !near(end.pos.x, FIXTURE_FPS_POS.x, 1e-9) ||
    !near(end.pos.y, FIXTURE_FPS_POS.y, 1e-9) ||
    !near(end.pos.z, FIXTURE_FPS_POS.z, 1e-9) ||
    !quatClose(end.quat, FIXTURE_FPS_QUAT, 1e-9)
  ) {
    fail(`landing pose != FPS pose: (${end.pos.x}, ${end.pos.y}, ${end.pos.z})`);
  } else {
    ok('lands exactly on the FPS pose — continuity into the controller-driven camera');
  }
}

// ---------------------------------------------------------------------------
// [5] FPS→TD flight, mid-flight reversal, and the bounds at 30 fps.
// ---------------------------------------------------------------------------
{
  // FPS → TD: land back exactly on the rig pose.
  const m = newManager();
  m.setFpsPose(FIXTURE_FPS_POS, FIXTURE_FPS_QUAT);
  m.toggleView();
  let guard = 0;
  while (m.mode === 'transition' && guard++ < 120) m.update(DT);
  if (m.mode !== 'fps') {
    fail('TD→FPS did not land — cannot test the return flight');
  } else {
    m.toggleView();
    let n = 0;
    while (m.mode === 'transition' && n < 120) {
      m.update(DT);
      n++;
    }
    const elapsed = n * DT;
    const end = m.getPose();
    const fwd = quatRotate(end.quat, { x: 0, y: 0, z: -1 });
    if (m.mode !== 'td') {
      fail('FPS→TD flight never landed');
    } else if (elapsed < 0.35 || elapsed > 0.45) {
      fail(`FPS→TD flight took ${elapsed.toFixed(3)} s — outside 0.4 s ± 0.05`);
    } else if (!near(fwd.y, -1, 1e-6) || !near(end.pos.y, 3 + 75, 1e-6)) {
      fail('FPS→TD landed off the TD rig pose (not nadir at surfaceY + zoom)');
    } else {
      ok(`FPS→TD flight: ${elapsed.toFixed(3)} s, lands exactly on the TD rig (nadir, surfaceY + zoom)`);
    }
  }

  // Mid-flight reversal: Tab at t=0.5 re-flies from the current pose.
  const m2 = newManager();
  m2.setFpsPose(FIXTURE_FPS_POS, FIXTURE_FPS_QUAT);
  m2.toggleView(); // → fps
  for (let i = 0; i < 12; i++) m2.update(DT); // halfway (t = 0.5)
  const midPose = m2.getPose();
  m2.toggleView(); // reverse → td
  if (m2.mode !== 'transition' || m2.transitionTo !== 'td') {
    fail('mid-flight Tab did not reverse the flight');
  } else {
    let n2 = 0;
    while (m2.mode === 'transition' && n2 < 120) {
      m2.update(DT);
      n2++;
    }
    const el2 = n2 * DT;
    if (m2.mode !== 'td' || el2 < 0.35 || el2 > 0.45) {
      fail(`reversed flight: mode=${m2.mode}, ${el2.toFixed(3)} s — outside bounds`);
    } else {
      const landed = m2.getPose();
      const fwd = quatRotate(landed.quat, { x: 0, y: 0, z: -1 });
      if (!near(fwd.y, -1, 1e-6)) {
        fail('reversed flight landed off the TD rig pose');
      } else {
        ok(
          `mid-flight reversal: Tab at t=0.5 re-flies from the interpolated pose ` +
            `(${midPose.pos.y.toFixed(1)} m up) and lands in TD in ${el2.toFixed(3)} s`,
        );
      }
    }
  }

  // The bounds hold at 30 fps too (a 0.1 s stall frame would still land
  // within 0.4 + dt — the spec band assumes sane frame rates; 30 fps is the
  // honest lower bound to prove).
  const m3 = newManager();
  m3.setFpsPose(FIXTURE_FPS_POS, FIXTURE_FPS_QUAT);
  m3.toggleView();
  const DT30 = 1 / 30;
  let n3 = 0;
  while (m3.mode === 'transition' && n3 < 60) {
    m3.update(DT30);
    n3++;
  }
  const el3 = n3 * DT30;
  if (m3.mode !== 'fps' || el3 < 0.35 || el3 > 0.45) {
    fail(`30 fps flight: ${el3.toFixed(3)} s / mode ${m3.mode} — outside bounds`);
  } else {
    ok(`the transition holds its bounds at 30 fps too: ${el3.toFixed(3)} s ∈ [0.35, 0.45]`);
  }
}

if (failures > 0) {
  console.error(`\nG5 VIEWS: RED — ${failures} failure(s) above`);
  process.exit(1);
}
console.log(
  '\nG5 VIEWS: GREEN — Tab flight 0.4 s ± 0.05 both directions (60 + 30 fps, mid-flight reversal, exact landings), zoom clamps hold exactly at 30 m and 120 m, TD rig pans/clamps per §1.2, §1.10 constants match the doc.',
);
process.exit(0);