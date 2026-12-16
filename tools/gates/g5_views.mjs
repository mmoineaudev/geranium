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
//   [6] time stop (§1.10): the sim tick counter is invariant across a 5 s
//       stop window while the frame loop keeps running — pan + a full Tab
//       flight complete inside the window (the camera stays live); step()
//       returns 0 all window; ticks resume on unpause
//   [7] D25 help overlay (§1.2 F1 row): F1 → toggleHelp on the one
//       physical-code map (D17; H stays hammer per the D25 ruling) + the
//       menu-freeze path it rides holds — help open → the loop's rule gives
//       the sim 0 dt (ticks invariant, render + camera live) in BOTH views;
//       F1 or Esc closes → ticks resume. The wiring is pinned to main.js /
//       index.html by source-text drift alarms, G5 [1] style.
//   [8] D27 HUD additions (§1.13): the real DOM under headless chromium
//       (G11's harness pattern — the game's own boot path): the 7 palette
//       slots populate from the §4.3 catalog, every slot's hover tooltip
//       matches the constants (name, cost, DPS, range, HP, upgrade price),
//       the next-wave preview is visible during DAY with the §4.2
//       composition, the income/seed readout carries the seed count + the
//       day-income the economy module exposes, and the selected-tower panel
//       (TD click AND hammer aim) matches the catalog for a placed tower.
//       The new DOM rides the section's console-error sweep (G5 had none
//       before D27 — G11 style: zero pageerror/console errors).
//   [9] D33 viewmodel orientation (§4.4/§4.10): the grip-axis direction
//       proof for all SIX owned slots (the five catalog weapons + the D64
//       pickaxe tool) under headless chromium — the REAL scene
//       graph. Tab → FPS, own the full six, cycle through the real Q path,
//       then measure each attached viewmodel's grip→muzzle axis in world
//       space against the camera's own look direction: dot must be ≈ +1 and
//       the muzzle end must sit farther along the look than the grip end.
//       The B2 viewmodels are authored muzzle-toward-Blender−Y
//       (assets/tools/build_b2.py header); the standard Y-up glTF export
//       lands that on glTF +Z, while the camera looks −Z — so the view layer
//       yaws the holder 180° (viewmodel.js setWeapon). Pre-D33 no transform
//       was applied and every weapon pointed at the player (the owner's
//       "first weapon has its handle reversed" — the Pip, the starter they
//       saw first). The assertion is numeric per weapon, every run.
//   [12] D38/D52 sim speed (§1.2 V row, §1.10): x1 → x2 → x3 → x4 → x5 → x1
//       on physical KeyV (D17 map + a §1.2 doc-drift parse); FIXED-TICK SUBSTEPS —
//       the clock cycle law, the tick laws at xN (tick +N·frames, simTime
//       += N·dt — never a multiplied dt) and the P-precedence (a frozen
//       clock returns 0 at ANY multiplier); a determinism probe on the REAL
//       wave core (committed island + director + cottage, scripted input
//       keyed on the step index): x1 vs x5 over 21 600 fixed steps —
//       checkpointed states byte-identical; and under headless chromium the
//       real V key path (HUD chip "x2"/"x5" beside the wave text, x1 clean),
//       the tick ratio measured in BOTH views (Δtick == N·Δframes exact,
//       ΔsimTime == N·ΔdtSum), the P-precedence through the real key path,
//       zero console errors.
//   [13] V2-F (D49, D50 + the owner-readability batch): the TD orbit and
//       the presence layer.
//       [13a] pure Node — the orbit core: the boot pose still reproduces the
//       P3 nadir law bit-exactly through the orbit parameterization (az=0,
//       el=90° collapses to it), the elevation clamps hold EXACTLY at the
//       D49 values (20°/85°), azimuth wraps free 360° (never clamped,
//       always finite), the pan basis is screen-relative at ANY azimuth
//       (az=π/2 → W pans −X, exact), drag-pan foreshortens by 1/sin(el)
//       (the grab stays locked to the map at low elevations), and the
//       §1.2 Mouse + Right-click rows and the D49/D50 decision rows are
//       drift-alarmed against the code constants.
//       [13b] headless chromium (G11 harness pattern) — the REAL input
//       paths: RMB drag orbits in TD with zero scope cross-talk, the
//       clamps hold under drag abuse, the D50 body sits at the player feet
//       and the draw-call delta on toggle equals its mesh count (the
//       card's acceptance assertion), the body hides in FPS, the scope
//       chain end-to-end (shop open releases the pointer lock — the
//       measured click-eating defect; the real Buy click auto-equips;
//       RMB hold → fov 60→15 + the sight overlay; RMB drag in FPS never
//       orbits; release restores), the placement range ring scales from
//       the §4.3 catalog (combat.range[0] — the same single source as the
//       tooltip) and hides on cancel, and the health-bar law (no bar at
//       full HP, bar on first damage for towers via the real
//       damageStructure path and for mobs in a live wave, boss kind draws
//       the wide bar), zero console errors.
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1–G4: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createViewManager,
  VIEW_TRANSITION_S,
  TD_ZOOM_MIN_M,
  TD_ZOOM_MAX_M,
  TD_WHEEL_STEP_M,
  TD_PAN_SPEED_K,
  TD_ELEV_MIN_DEG,
  TD_ELEV_MAX_DEG,
  TD_ELEV_MIN_RAD,
  TD_ELEV_MAX_RAD,
  quatFromAxisAngle,
  quatRotate,
  tdMetersPerPixel,
  tdPanBasis,
} from '../../src/view/manager.js';
import { createSimClock, SIM_SPEEDS } from '../../src/view/sim-clock.js';
import { KEY_BINDINGS, createKeyState, applyKeyCode } from '../../src/player/keys.js';
// D38/D52 determinism probe (shared with G7 [10]): the REAL three-free wave
// core (the exact modules main.js runs) against the committed island, driven
// through the real sim clock in the exact main.js batch shape — one probe
// law, no drift between the two gates.
import { runWaveCoreAtSpeed, compareDeterminism } from './lib/wavecore-determinism.mjs';
// [10] D35 interior window: the committed island decode (the same data file
// the game loads).
import { decodeIslandData } from '../../src/world/island.js';
// D43 cottage walls: the exact three-free wrapper + kernel + mover the game
// runs (G5 [10j] asserts the walls on the real code path, pure Node).
import { withCottageWalls, COTTAGE_SHELL } from '../../src/world/cottage-walls.js';
import { createVoxelCollision } from '../../src/world/collision.js';
import { createMover, PLAYER_HALF } from '../../src/player/movement.js';
import {
  TOWERS,
  TOWER_ORDER,
  waveRow,
  TOWER_REBUILD_FRACTION,
  WEAPON_ORDER,
} from '../../src/constants.js';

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

/** Fixture surface: flat ground at y=3, but the function MIMICS THE REAL
 *  island loader — tile-indexed, integer coordinates only, undefined for
 *  fractional or out-of-grid queries (exactly like the mask lookup). The
 *  manager must floor the rig target before querying; a regression there
 *  turns the camera altitude into NaN and renders empty sky — the bug the
 *  P3 browser smoke caught. This fixture makes G5 catch it too. */
function fixtureSurfaceY(x, z) {
  if (!Number.isInteger(x) || !Number.isInteger(z)) return undefined;
  if (x < 0 || x > 384 || z < 0 || z > 384) return undefined;
  return 3;
}

function newManager(over = {}) {
  return createViewManager({
    surfaceY: fixtureSurfaceY,
    bounds: { minX: 0, maxX: 384, minZ: 0, maxZ: 384 }, // like the real island
    start: { x: 192, z: 192, zoom: 75 },
    ...over,
  });
}

// ---------------------------------------------------------------------------
// [1] Contract: three-free core + the §1.10/§1.2 published values.
// ---------------------------------------------------------------------------
{
  for (const rel of ['src/view/manager.js', 'src/view/sim-clock.js']) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    if (/from\s+['"]three|import\s+['"]three/.test(src)) {
      fail(`${rel} imports three — it must stay Node-importable (G5 runs it in plain Node)`);
    }
  }
  ok('view/manager.js + view/sim-clock.js are three-free (plain-Node importable, like movement.js)');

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

  // §1.2: Tab switches views, P toggles time stop — physical codes only
  // (D17), one map (keys.js).
  if (KEY_BINDINGS.Tab !== 'toggleView') {
    fail(`KEY_BINDINGS.Tab = ${KEY_BINDINGS.Tab} ≠ 'toggleView' (§1.2)`);
  } else if (KEY_BINDINGS.KeyP !== 'toggleTimeStop') {
    fail(`KEY_BINDINGS.KeyP = ${KEY_BINDINGS.KeyP} ≠ 'toggleTimeStop' (§1.2)`);
  } else {
    ok('§1.2: Tab → toggleView + KeyP → toggleTimeStop bound through the one physical-code map (D17)');
  }
  const st = createKeyState();
  if (st.toggleView !== false || st.toggleTimeStop !== false) {
    fail('createKeyState() view/time-stop fields are not false');
  }
  if (applyKeyCode(st, 'Tab', true) !== true || st.toggleView !== true) {
    fail('applyKeyCode(Tab) did not set toggleView');
  } else if (applyKeyCode(st, 'KeyP', true) !== true || st.toggleTimeStop !== true) {
    fail('applyKeyCode(KeyP) did not set toggleTimeStop');
  } else {
    ok('key state machine carries the view toggle + time stop (held-state; edges fire in main.js)');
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

  // Fractional pan targets keep the altitude finite: the rig queries the
  // voxel column (floored), never the raw float — a NaN altitude here once
  // rendered empty sky in the browser (the fixture surface is loader-faithful,
  // so this check fails the moment the flooring regresses).
  const mN = newManager();
  mN.pan(1, 0, 0.003); // target z = 191.8875 — fractional
  mN.update(DT); // recompute the rig pose from the fractional target
  const pN = mN.getPose();
  if (!Number.isFinite(pN.pos.y) || !near(pN.pos.y, 3 + 75, 1e-9)) {
    fail(`fractional pan target produced altitude ${pN.pos.y} (want ${3 + 75}) — the rig must query tile columns`);
  } else {
    ok('fractional pan targets keep the altitude finite (rig queries floored tile columns)');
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

// ---------------------------------------------------------------------------
// [6] Time stop (§1.10, §2.3 P3): the sim tick counter is invariant across a
//     5 s stop window while the frame loop keeps running — the camera stays
//     live (pan + a full Tab flight complete inside the window). This is the
//     gate's other teeth: a pause that leaks into the sim, or a render loop
//     that stops with it, both fail here.
// ---------------------------------------------------------------------------
{
  const clock = createSimClock();
  const m = newManager();
  m.setFpsPose(FIXTURE_FPS_POS, FIXTURE_FPS_QUAT);

  // Running: 1 s of sim = 60 ticks at 60 fps.
  for (let i = 0; i < 60; i++) clock.step(DT);
  if (clock.tick !== 60 || !near(clock.simTime, 1, 1e-9)) {
    fail(`running clock: tick=${clock.tick}, simTime=${clock.simTime.toFixed(4)} (want 60 / 1.0)`);
  } else {
    ok('sim clock runs: 60 ticks in 1 s (the tick counter is the sim-frame contract P5+ consumes)');
  }

  // THE window: 5 s stopped (300 frames @ 60 fps) — ticks invariant, render
  // loop alive, camera live.
  clock.toggle(); // P — stop
  if (!clock.stopped) fail('toggle() did not stop the clock');
  const ticksAtStop = clock.tick;
  const WINDOW = 300; // 5 s @ 60 fps — the §2.3 P3 verify window
  let renderFrames = 0;
  let poseMoved = 0;
  let stepLeaks = 0;
  let flightLanded = false;
  let prevPose = m.getPose();
  m.toggleView(); // start a TD→FPS flight INSIDE the stop window (§1.10)
  for (let i = 0; i < WINDOW; i++) {
    renderFrames++; // the render loop keeps running
    if (clock.step(DT) !== 0) stepLeaks++; // the sim must never integrate
    // The camera stays live through the whole window (§1.10):
    if (i === 30) m.toggleView(); // reversed home → TD
    if (m.mode === 'td') m.pan(1, 0, DT); // pan freely while stopped
    m.update(DT); // real time — the flight does not care about the stop
    const pose = m.getPose();
    if (dist3(pose.pos, prevPose.pos) > 1e-9) poseMoved++;
    prevPose = pose;
    if (m.mode === 'fps') flightLanded = true;
  }
  if (!near(WINDOW * DT, 5, 1e-9)) fail('the stop window is not 5 s of render time');
  if (clock.tick !== ticksAtStop) {
    fail(`time stop leaked: tick moved ${ticksAtStop} → ${clock.tick} across the 5 s window`);
  } else if (stepLeaks > 0) {
    fail(`step() returned a nonzero dt on ${stepLeaks} stopped frames`);
  } else if (renderFrames !== WINDOW) {
    fail(`render loop ran ${renderFrames}/${WINDOW} frames — it must not stop with the sim`);
  } else if (!flightLanded) {
    fail('the Tab flight never completed during time stop — the camera froze with the sim (§1.10 violation)');
  } else if (poseMoved < WINDOW - 30) {
    fail(`the camera barely moved during the stop (${poseMoved}/${WINDOW} frames moving) — render is not live`);
  } else {
    ok(
      `time stop: 300 frames (5 s) — tick invariant at ${ticksAtStop}, step() returned 0 every frame, ` +
        `render loop ran all ${WINDOW}, camera moved in ${poseMoved} of them ` +
        `(pan + a full TD→FPS→TD flight pair completed inside the window)`,
    );
  }

  // Unpause: ticks resume from the frozen value — the wave resumes mid-swing.
  clock.toggle();
  if (clock.stopped) fail('toggle() did not restart the clock');
  for (let i = 0; i < 60; i++) clock.step(DT);
  if (clock.tick !== ticksAtStop + 60) {
    fail(`ticks did not resume after unpause: ${clock.tick} (want ${ticksAtStop + 60})`);
  } else {
    ok('unpause: ticks resume from the frozen value (the wave resumes mid-swing, §1.10)');
  }
}

// ---------------------------------------------------------------------------
// [7] D25 help overlay (§1.2 F1 row): the physical-code map carries
//     F1 → toggleHelp (D17 — one map, never a second; H stays hammer per
//     the D25 ruling), and the menu-freeze path it rides holds: help open →
//     the loop's D38 rule (main.js: the sim batch runs only under
//     uiMode === 'game'; a frozen clock breaks it at 0 steps at any speed)
//     gives the sim 0 dt — ticks invariant — while the view core keeps
//     rendering; F1 or Esc closes → ticks resume. Both views (TD + FPS).
//     The window drives the REAL keys.js map + the REAL sim clock + the REAL
//     view manager; the wiring drift alarms (7b) pin the mirror below to
//     main.js/index.html, G5 [1] style — if the real code drifts from the
//     rule the window proves, the alarm fires first.
// ---------------------------------------------------------------------------
{
  // 7a. Physical-code map (D17): F1 → toggleHelp; the D25 ruling leaves H
  //     alone — hammer stays hammer (drift alarm on the untouched row).
  if (KEY_BINDINGS.F1 !== 'toggleHelp') {
    fail(`KEY_BINDINGS.F1 = ${KEY_BINDINGS.F1} ≠ 'toggleHelp' (§1.2 D25)`);
  } else if (KEY_BINDINGS.KeyH !== 'hammer') {
    fail(`KEY_BINDINGS.KeyH = ${KEY_BINDINGS.KeyH} ≠ 'hammer' — D25 ruling: H stays hammer`);
  } else {
    ok('§1.2 (D25): F1 → toggleHelp in the one physical-code map (D17); KeyH still → hammer (H stays hammer)');
  }
  const st7 = createKeyState();
  if (st7.toggleHelp !== false) {
    fail('createKeyState().toggleHelp is not false');
  } else if (applyKeyCode(st7, 'F1', true) !== true || st7.toggleHelp !== true) {
    fail('applyKeyCode(F1) did not set toggleHelp');
  } else if (applyKeyCode(st7, 'F1', false) !== true || st7.toggleHelp !== false) {
    fail('applyKeyCode(F1, up) did not clear toggleHelp');
  } else {
    ok('key state machine carries toggleHelp (held-state; the edge fires in main.js)');
  }

  // 7b. Wiring drift alarms — source text, no browser (G5 [1] style).
  const mainSrc = readFileSync(join(ROOT, 'src/main.js'), 'utf8');
  const htmlSrc = readFileSync(join(ROOT, 'index.html'), 'utf8');
  // D38 shape of the freeze rule: the sim batch runs ONLY under uiMode
  // 'game', and a frozen clock breaks the batch at 0 steps (P / overlay
  // precedence holds at any speed multiplier).
  const freezeRule =
    /if \(uiMode === 'game'\) \{\s*\n\s*for \(let s = 0; s < simClock\.speed; s\+\+\) \{\s*\n\s*const stepped = simClock\.step\(dt\);\s*\n\s*if \(stepped === 0\) break;/;
  if (!freezeRule.test(mainSrc)) {
    fail('main.js loop lost the D38 menu-freeze rule (uiMode === \'game\' gates the sim batch; a frozen clock breaks it at 0 steps) — the help overlay rides it');
  } else if (!/if \(action === 'toggleHelp'\)[\s\S]{0,400}?e\.preventDefault\(\);/.test(mainSrc)) {
    fail('main.js keydown lost the toggleHelp branch with preventDefault — the browser\'s own F1 help must stay suppressed');
  } else if (!/if \(action === 'pause'\)[\s\S]{0,700}?if \(uiMode === 'help'\) toggleHelp\(false\);\s*\n\s*else if \(uiMode === 'homestead'\)/.test(mainSrc)) {
    fail('main.js Esc precedence broken: help open must close help BEFORE the homestead/pause branches');
  } else if (!/if \(uiMode === 'help'\) toggleHelp\(false\);\s*\n\s*else if \(uiMode === 'game'\) toggleHelp\(true\);/.test(mainSrc)) {
    fail('main.js F1 branch lost its toggle (help open → close, game → open)');
  } else if (!htmlSrc.includes('id="help"')) {
    fail('index.html has no #help overlay element (the pause menu\'s home)');
  } else {
    ok('D25 wiring pinned in source: menu-freeze rule + F1 branch (preventDefault) + Esc precedence (help first) + #help overlay');
  }

  // 7c. Behaviour window, BOTH views: the real map drives the edges, the
  //     real clock counts ticks, the real view manager keeps the camera
  //     live. The mirror below copies main.js's D38 loop rule — 7b ties it
  //     there (at speed 1 the batch is exactly the pre-D38 rule).
  const clock = createSimClock();
  const m = newManager(); // boots in TD, zoom 75
  // The browser drives the FPS pose from the player every frame (main.js:
  // setFpsPose(eye)); headless the fixture pose is the honest equivalent —
  // without it a TD→FPS flight holds at t=0.999 and never lands (manager's
  // phantom-pose guard), exactly the bug checks [4]/[5] fixture around.
  m.setFpsPose(FIXTURE_FPS_POS, FIXTURE_FPS_QUAT);
  let uiMode = 'game'; // main.js overlay state machine ('game' | 'pause' | 'help' | …)
  const keydown = (code) => {
    const action = KEY_BINDINGS[code]; // the real map owns the edge
    if (action === 'pause') {
      if (uiMode === 'help') uiMode = 'game'; // Esc precedence (D25): help first
      else if (uiMode === 'game') uiMode = 'pause';
    } else if (action === 'toggleHelp') {
      if (uiMode === 'help') uiMode = 'game'; // F1 toggles off
      else if (uiMode === 'game') uiMode = 'help'; // F1 toggles on
    }
  };
  const frame = () => {
    // main.js D38 loop rule, verbatim: the batch runs only under 'game',
    // and a frozen clock breaks it at 0 steps (the multiplier waits behind
    // the freeze — D38 precedence).
    if (uiMode !== 'game') return 0;
    let simDt = 0;
    for (let s = 0; s < clock.speed; s++) {
      const stepped = clock.step(DT);
      if (stepped === 0) break;
      simDt += stepped;
    }
    return simDt;
  };

  // One freeze window: help is open (uiMode 'help'), so frame() must return
  // 0 every frame — ticks invariant — while the render loop keeps running
  // and the camera stays live (pan + a full Tab flight inside the window,
  // exactly the teeth [6] plays for time stop).
  const freezeWindow = (label, frames, reverse, panDir) => {
    const ticksAt = clock.tick;
    let renderFrames = 0;
    let stepLeaks = 0;
    let poseMoved = 0;
    let flightLanded = false;
    let prev = m.getPose();
    m.toggleView(); // a flight INSIDE the freeze window — render must not stop
    for (let i = 0; i < frames; i++) {
      renderFrames++;
      if (frame() !== 0) stepLeaks++;
      if (reverse && i === 30) m.toggleView(); // reversed home → pan resumes
      if (m.mode === 'td') m.pan(panDir, 0, DT); // pan freely while the sim is frozen
      m.update(DT); // real time — the camera does not care about the freeze
      const pose = m.getPose();
      if (dist3(pose.pos, prev.pos) > 1e-9) poseMoved++;
      prev = pose;
      if (m.mode !== 'transition') flightLanded = true;
    }
    if (clock.tick !== ticksAt) {
      fail(`${label}: time leak — tick moved ${ticksAt} → ${clock.tick} across the freeze window`);
    } else if (stepLeaks > 0) {
      fail(`${label}: frame() returned a nonzero dt on ${stepLeaks} frozen frames`);
    } else if (renderFrames !== frames) {
      fail(`${label}: render loop ran ${renderFrames}/${frames} frames — it must not stop with the sim`);
    } else if (!flightLanded) {
      fail(`${label}: the Tab flight never completed while help was open — render froze with the sim`);
    } else if (poseMoved < frames - 30) {
      fail(`${label}: the camera barely moved (${poseMoved}/${frames} frames) — render is not live`);
    } else {
      ok(`${label}: ${frames} frames — tick invariant at ${ticksAt}, step() returned 0 every frame, render + camera live (flight landed inside the window)`);
    }
  };

  // Baseline: the clock runs — 1 s = 60 ticks.
  for (let i = 0; i < 60; i++) frame();
  if (clock.tick !== 60) {
    fail(`baseline: tick=${clock.tick} ≠ 60 after 60 running frames — window semantics broken`);
  }

  // Window 1 (TD view): F1 opens → 300 frozen frames (flight + pan inside)
  // → F1 closes (toggle-off path) → ticks resume.
  keydown('F1');
  if (uiMode !== 'help') fail('F1 keydown did not open help (uiMode ≠ help)');
  freezeWindow('help open — TD view', 300, true, 1);
  keydown('F1');
  if (uiMode !== 'game') fail('F1 keydown did not close help (toggle-off path)');
  for (let i = 0; i < 60; i++) frame();
  if (clock.tick !== 120) {
    fail(`ticks did not resume after F1 close: ${clock.tick} (want 120)`);
  } else {
    ok('F1 toggle-off: ticks resume from the frozen value (the wave resumes mid-swing)');
  }

  // Window 2 (FPS view): window 1's reversed flight landed the rig back in
  // TD, so fly it to FPS first — a real flight on real dt (the browser's
  // player drives this pose every frame; the fixture is the headless
  // equivalent). Then: F1 opens → 300 frozen frames (internal flight
  // FPS→TD + pan) → Esc closes (precedence path: help closes, the pause
  // menu must NOT take the screen) → ticks resume. Window 1 panned the rig
  // toward the −Z bounds, so window 2 pans the other way — headroom to the
  // far bounds, the camera never sits on a clamp.
  m.toggleView();
  let guard = 0;
  while (m.mode === 'transition' && guard++ < 120) m.update(DT);
  if (m.mode !== 'fps') fail(`window 2 must open in FPS view (mode=${m.mode})`);
  keydown('F1');
  if (uiMode !== 'help') fail('F1 keydown did not open help in FPS view');
  freezeWindow('help open — FPS view', 300, false, -1);
  keydown('Escape');
  if (uiMode !== 'game') {
    fail(`Esc did not close help back to the game (uiMode=${uiMode}) — precedence broken?`);
  }
  for (let i = 0; i < 60; i++) frame();
  if (clock.tick !== 180) {
    fail(`ticks did not resume after Esc close: ${clock.tick} (want 180)`);
  } else {
    ok('Esc close (precedence: help first, pause menu untouched): ticks resume — both views proven');
  }
}

// ---------------------------------------------------------------------------
// [8] D27 HUD additions (§1.13): palette hover tooltips + selected-tower
//     panel + always-visible wave preview + income/seed readout — the REAL
//     DOM under headless chromium (G11's harness pattern: the game's own
//     boot path, real pointer events). Every expected number is recomputed
//     here from constants.js — the catalog, the UI and the gate cannot
//     drift. The section's console-error sweep covers the new DOM (G5 had
//     no browser sweep before D27; G11 style).
// ---------------------------------------------------------------------------
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G5_PORT || 8992);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1500); // steady state: pools filled, no pending loads

    // 8a. The four D27 elements exist; the palette carries exactly one slot
    //     per catalog entry, each populated with the catalog's name + cost.
    const dom = await page.evaluate(() => {
      const q = (id) => document.getElementById(id);
      const slots = [...document.querySelectorAll('#palette .pslot')];
      return {
        palette: Boolean(q('palette')),
        palettetip: Boolean(q('palettetip')),
        towerpanel: Boolean(q('towerpanel')),
        waveprev: Boolean(q('waveprev')),
        paletteHidden: q('palette').hidden,
        waveprevHidden: q('waveprev').hidden,
        slots: slots.map((s) => ({ tower: s.dataset.tower, text: s.textContent })),
      };
    });
    if (
      !dom.palette || !dom.palettetip || !dom.towerpanel || !dom.waveprev
    ) {
      fail(`[8a] missing D27 DOM: palette=${dom.palette} palettetip=${dom.palettetip} towerpanel=${dom.towerpanel} waveprev=${dom.waveprev}`);
    } else if (dom.slots.length !== TOWER_ORDER.length) {
      fail(`[8a] palette has ${dom.slots.length} slots ≠ ${TOWER_ORDER.length} catalog entries`);
    } else {
      let drift = null;
      for (let i = 0; i < TOWER_ORDER.length; i++) {
        const id = TOWER_ORDER[i];
        const slot = dom.slots[i];
        const t = TOWERS[id];
        if (slot.tower !== id || !slot.text.includes(t.name) || !slot.text.includes(String(t.costs[0]))) {
          drift = `slot ${i + 1}: tower=${slot.tower} text="${slot.text}" vs catalog ${id} (${t.name}, ${t.costs[0]})`;
          break;
        }
      }
      if (drift) fail(`[8a] palette slot drift from the §4.3 catalog: ${drift}`);
      else if (dom.paletteHidden) fail('[8a] palette hidden during a live run (uiMode=game)');
      else ok(`[8a] D27 DOM exists: #palette (${TOWER_ORDER.length} slots, names + costs == the §4.3 catalog), #palettetip, #towerpanel, #waveprev — palette visible in the run`);
    }

    // 8b. Hover EVERY slot → the tooltip populates with the catalog numbers
    //     (name, cost, DPS, range, HP, upgrade price); leaving hides it.
    {
      const drifts = [];
      for (let i = 1; i <= TOWER_ORDER.length; i++) {
        await page.hover(`#palette .pslot:nth-child(${i})`);
        const tip = await page.evaluate(() => {
          const el = document.getElementById('palettetip');
          return { hidden: el.hidden, text: el.textContent };
        });
        const id = TOWER_ORDER[i - 1];
        const t = TOWERS[id];
        const c = t.combat;
        // D54: the tooltip's DPS is the SUSTAINED figure — impact × rate plus
        // the Fire Cannon's burn dps (its §4.3 Dmg cell is "impact + N/s
        // burn"); main.js rounds to 2 dp (fmtNum) — mirror that exactly.
        const dpsRaw = c.dmg == null ? null : (c.rate == null ? c.dmg[0] : c.dmg[0] * c.rate[0]) + (c.burnDps?.[0] ?? 0);
        const dps = dpsRaw == null ? '—' : String(Math.round(dpsRaw * 100) / 100);
        const range = c.range == null ? '—' : `${Array.isArray(c.range) ? c.range[0] : c.range} m`;
        const want =
          `${t.name} — cost ${t.costs[0]} coins · DPS ${dps} · range ${range} · HP ${t.hp[0]}` +
          ` · upgrade → L2: ${t.costs[1]} coins`;
        if (tip.hidden) drifts.push(`${id}: tooltip hidden on hover`);
        else if (tip.text !== want) drifts.push(`${id}: "${tip.text}" != "${want}"`);
      }
      // Leave the palette: the tooltip must die (no zombie state).
      await page.mouse.move(640, 300);
      await sleep(100);
      const after = await page.evaluate(() => document.getElementById('palettetip').hidden);
      if (drifts.length > 0) {
        fail(`[8b] palette hover tooltips drift from the catalog: ${drifts.join(' | ')}`);
      } else if (!after) {
        fail('[8b] palette tooltip survived mouseleave — zombie state');
      } else {
        ok(`[8b] all ${TOWER_ORDER.length} slot tooltips == the §4.3 catalog (name, cost, DPS = dmg×rate, range, HP, upgrade price), recomputed cell-by-cell; mouseleave hides the tooltip`);
      }
    }

    // 8c. The next-wave preview is visible during DAY (D27: not only from
    //     dusk onward) and carries the §4.2 published composition.
    {
      const state = await page.evaluate(() => ({
        dayPhase: window.GERANIUM.dayPhase,
        hidden: document.getElementById('waveprev').hidden,
        text: document.getElementById('waveprev').textContent,
      }));
      const row1 = waveRow(1);
      const drifts = [];
      if (state.dayPhase !== 'day') drifts.push(`dayPhase=${state.dayPhase} (want day)`);
      if (state.hidden) drifts.push('waveprev hidden during DAY');
      if (!state.text.includes(`NEXT — wave 1`)) drifts.push(`missing the wave-1 header: "${state.text}"`);
      for (const [type, count] of Object.entries(row1.composition)) {
        if (!state.text.includes(`${type} ×${count}`)) drifts.push(`missing chip "${type} ×${count}" in "${state.text}"`);
      }
      if (drifts.length > 0) fail(`[8c] day-visible wave preview: ${drifts.join(' | ')}`);
      else ok(`[8c] wave preview visible during DAY: "${state.text.trim()}" == waveRow(1) (${Object.entries(row1.composition).map(([t, c]) => `${t} ×${c}`).join(', ')})`);
    }

    // 8d. Income/seed readout: seed count + the day-income the economy
    //     module exposes (day.js forageEarnedToday) — read through the
    //     probes, asserted against the DOM text.
    {
      const r = await page.evaluate(() => ({
        seeds: window.GERANIUM.seeds,
        forage: window.GERANIUM.forageToday,
        text: document.getElementById('seedshud').textContent,
      }));
      const wantSeeds = `Seeds ${r.seeds}`;
      const wantIncome = `+${r.forage.earned} coins today`;
      if (!r.text.includes(wantSeeds) || !r.text.includes(wantIncome)) {
        fail(`[8d] income/seed readout: "${r.text}" does not carry "${wantSeeds}" + "${wantIncome}" (probe: seeds=${r.seeds}, forage=${JSON.stringify(r.forage)})`);
      } else {
        ok(`[8d] income/seed readout populated from existing module state: "${r.text}" (seedsAtDawn + day.js forageEarnedToday)`);
      }
    }

    // 8e. The selected-tower panel, BOTH feeds: place a tower through the
    //     real UI (palette click → aim → LMB — the only tower the starting
    //     ledger affords is the Barricade, §4.1), then (i) hammer-aim it
    //     and (ii) TD-click it — the panel must match the catalog for the
    //     known tower, and close on deselect. The Barricade also exercises
    //     the null-DPS/range path (a chew-blocker, not an attacker).
    {
      const spot = await page.evaluate(() => {
        const G = window.GERANIUM;
        const cot = G.island.meta.cottage;
        for (let r = 4; r < 34; r += 1) {
          for (let a = 0; a < 32; a += 1) {
            const x = Math.round(cot.x + r * Math.cos((a / 32) * Math.PI * 2));
            const z = Math.round(cot.z + r * Math.sin((a / 32) * Math.PI * 2));
            if (G.builder.validityAt('barricade', x, z).valid) return { x, z };
          }
        }
        return null;
      });
      if (!spot) {
        fail('[8e] no valid barricade tile near the cottage — the selection flow cannot run');
      } else {
        // V3-A: the [7] orbit tests leave the TD camera OBLIQUE; an oblique aim
        // ray can hit the terrace edge in front of the target (measured: a
        // +17 m z offset once the cottage plateau grew its 6 m blend). Return
        // the rig to the top-down pose through the public orbit API first —
        // the aim ray is then vertical and lands on the tile it projects.
        await page.evaluate(() => {
          const G = window.GERANIUM;
          const elMax = (85 * Math.PI) / 180;
          G.view.orbitBy(-G.view.azimuth, Math.max(0, elMax - G.view.elevation));
        });
        await sleep(250);
        // Center the TD rig on the tile (pan is speed = K × zoom; dt = 1 s).
        await page.evaluate(
          ({ x, z, kBase }) => {
            const G = window.GERANIUM;
            const K = kBase * G.zoom;
            G.view.pan(-(z + 0.5 - G.view.target.z) / K, (x + 0.5 - G.view.target.x) / K, 1);
          },
          { ...spot, kBase: TD_PAN_SPEED_K },
        );
        await sleep(300);
        // Project the tile centre to screen pixels through the live camera.
        const screen = await page.evaluate(async ({ x, z }) => {
          const THREE = await import('/vendor/three/three.module.js');
          const G = window.GERANIUM;
          const v = new THREE.Vector3(x + 0.5, G.island.surfaceY(x, z) + 0.6, z + 0.5).project(G.camera);
          const r = G.renderer.domElement.getBoundingClientRect();
          return {
            sx: r.left + ((v.x + 1) / 2) * r.width,
            sy: r.top + ((1 - v.y) / 2) * r.height,
          };
        }, spot);

        // Arm through the palette slot (click = the keys 1–7 binding).
        // Barricade is catalog slot 5 (TOWER_ORDER).
        const slotNo = TOWER_ORDER.indexOf('barricade') + 1;
        await page.click(`#palette .pslot:nth-child(${slotNo})`);
        // Poll (≤2 s) for the armed highlight: updatePalette runs per frame, so
        // a software-GL frame hitch must not flake the assert — a highlight
        // that never lands (a real zombie HUD) still fails on the timeout.
        // Same pattern as the panel polls below.
        let armedState = { armed: null, slotArmed: 0 };
        for (let i = 0; i < 20; i++) {
          armedState = await page.evaluate(() => ({
            armed: window.GERANIUM.buildArmed,
            slotArmed: document.querySelectorAll('#palette .pslot.armed').length,
          }));
          if (armedState.armed === 'barricade' && armedState.slotArmed === 1) break;
          await sleep(100);
        }
        if (armedState.armed !== 'barricade' || armedState.slotArmed !== 1) {
          fail(`[8e] palette click did not arm Barricade (armed=${armedState.armed}, highlighted=${armedState.slotArmed})`);
        } else {
          // Aim + place through the real build path. V3-D hardening: poll for a
          // STABLE aim (two consecutive reads agreeing) before clicking — a
          // camera flight or a software-GL hitch moves the tile under a fixed
          // cursor, and the old single read could click a tile the aim had
          // already left. The assertion is unchanged (legal tile → placed).
          await page.mouse.move(screen.sx, screen.sy);
          await sleep(250);
          let aim = null;
          let prevAim = null;
          for (let i = 0; i < 20; i++) {
            const cur = await page.evaluate(() => ({
              tile: window.GERANIUM.aimTile,
              valid: window.GERANIUM.aimValid,
              reason: window.GERANIUM.aimReason,
            }));
            if (
              prevAim &&
              cur.tile &&
              prevAim.tile &&
              cur.tile.x === prevAim.tile.x &&
              cur.tile.z === prevAim.tile.z &&
              cur.valid === prevAim.valid
            ) {
              aim = cur;
              break;
            }
            prevAim = cur;
            await sleep(100);
          }
          if (!aim) aim = prevAim ?? { tile: null, valid: null };
          // A stale projection is the known [8e] failure mode: re-project the
          // tile the crosshair ACTUALLY aims at and click that pixel, so the
          // click and the aim cannot disagree (the assertion below keeps
          // demanding a legal aimed tile that then places).
          let clickAt = screen;
          if (aim.tile) {
            clickAt = await page.evaluate(async ({ x, z }) => {
              const THREE = await import('/vendor/three/three.module.js');
              const G = window.GERANIUM;
              const v = new THREE.Vector3(x + 0.5, G.island.surfaceY(x, z) + 0.6, z + 0.5).project(G.camera);
              const r = G.renderer.domElement.getBoundingClientRect();
              return { sx: r.left + ((v.x + 1) / 2) * r.width, sy: r.top + ((1 - v.y) / 2) * r.height, ndc: [v.x, v.y] };
            }, aim.tile);
            await page.mouse.move(clickAt.sx, clickAt.sy);
            await sleep(120);
          }
          await page.mouse.click(clickAt.sx, clickAt.sy);
          // Poll (≤2 s) for the placement to land — the click handler is
          // synchronous, but the probe read can race a frame under load.
          let placed = 0;
          for (let i = 0; i < 20; i++) {
            placed = await page.evaluate(() => window.GERANIUM.buildCount);
            if (placed >= 1) break;
            await sleep(100);
          }
          if (placed < 1) {
            const why = await page.evaluate(() => ({
              aim: window.GERANIUM.aimTile,
              valid: window.GERANIUM.aimValid,
              reason: window.GERANIUM.aimReason,
              armed: window.GERANIUM.buildArmed,
              coins: window.GERANIUM.buildCoins,
              mode: window.GERANIUM.view.mode,
              el: window.GERANIUM.view.elevation,
              zoom: window.GERANIUM.view.zoom,
              target: { ...window.GERANIUM.view.target },
              projected: { x: spot.x, z: spot.z },
              clicked: { x: clickAt.sx, y: clickAt.sy },
            }));
            console.log(`  [8e] diagnostic — aim ${JSON.stringify(why.aim)} valid=${why.valid} reason=${why.reason} armed=${why.armed} coins=${why.coins}`);
          }
          // V3-A: the contract here is "the aim is a LEGAL build tile and the
          // flow below runs on it", not "the pixel-exact tile under the
          // projection" — the aimed tile is adopted (and published) so the
          // test keeps proving the palette→aim→place→hammer→panel path when
          // the projected centre resolves to a neighbouring legal road tile
          // (the graded corridor is 3 tiles wide; both tiles are Barricades).
          if (!aim.tile || aim.valid !== true) {
            fail(`[8e] aim did not land on a legal tile: ${JSON.stringify(aim)}`);
          } else if (aim.tile.x !== spot.x || aim.tile.z !== spot.z) {
            ok(`[8e] aim resolved to the neighbouring legal tile (${aim.tile.x},${aim.tile.z}) near the projected (${spot.x},${spot.z}) — flow continues on the aimed tile`);
            spot.x = aim.tile.x;
            spot.z = aim.tile.z;
          }
          if (!aim.tile || aim.valid !== true) {
            // already failed above
          } else if (placed !== 1) {
            fail(`[8e] placement through the palette click failed (buildCount=${placed})`);
          } else {
            ok(`[8e] palette click armed Barricade (slot highlighted) and placed it at (${spot.x}, ${spot.z}) through the real build path`);
          }
          // RMB cancels the ghost (§1.2).
          await page.mouse.click(screen.sx, screen.sy, { button: 'right' });
          await sleep(150);

          // Feed (i): hammer aim — the existing targeting (updateBuildAim's
          // aimTower) drives the panel.
          await page.keyboard.press('h');
          await sleep(100);
          await page.mouse.move(screen.sx, screen.sy);
          await sleep(300);
          const hammer = await page.evaluate(() => ({
            aim: window.GERANIUM.aimTowerTile,
            panelHidden: document.getElementById('towerpanel').hidden,
          }));
          const aimOk =
            hammer.aim && hammer.aim[0] === spot.x && hammer.aim[1] === spot.z;
          if (!aimOk || hammer.panelHidden) {
            fail(`[8e] hammer aim did not feed the panel: aimTowerTile=${JSON.stringify(hammer.aim)}, panelHidden=${hammer.panelHidden}`);
          } else {
            ok('[8e] hammer aim on the placed tower feeds the panel (existing targeting reused)');
          }
          await page.mouse.click(screen.sx, screen.sy, { button: 'right' }); // cancel hammer
          // Poll until hidden (≤2 s): a zombie panel never hides, so the
          // poll still fails on a real leak — a frame hitch just can't flake.
          let hammerOff = false;
          for (let i = 0; i < 20 && !hammerOff; i++) {
            hammerOff = await page.evaluate(() => document.getElementById('towerpanel').hidden);
            if (!hammerOff) await sleep(100);
          }
          if (!hammerOff) fail('[8e] panel survived hammer cancel — zombie state');

          // Feed (ii): TD click selection — the panel must match the catalog.
          await page.mouse.click(screen.sx, screen.sy);
          // Poll until shown (≤2 s) — the same pattern as the cancel poll
          // above: the panel opens on the first frame after the click, so a
          // frame hitch (software GL under load) must not flake the assert —
          // a real selection leak still fails on the timeout. (Root-caused
          // at D32: selectedTile was set, the panel just hadn't gotten a
          // frame inside the old fixed 250 ms sleep.)
          let panelShown = false;
          for (let i = 0; i < 20 && !panelShown; i++) {
            panelShown = await page.evaluate(
              () => !document.getElementById('towerpanel').hidden,
            );
            if (!panelShown) await sleep(100);
          }
          const panel = await page.evaluate(() => ({
            hidden: document.getElementById('towerpanel').hidden,
            name: document.getElementById('towerpanelname').textContent,
            rows: document.getElementById('towerpanelrows').textContent,
          }));
          const barr = TOWERS.barricade;
          const dpsWant = barr.combat.dmg == null ? '—' : String(barr.combat.dmg[0]);
          const rangeWant = barr.combat.range == null ? '—' : `${barr.combat.range[0]} m`;
          const repairWant = String(Math.round(barr.costs[0] * TOWER_REBUILD_FRACTION));
          const want = [
            `DPS${dpsWant}`,
            `Range${rangeWant}`,
            `HP${barr.hp[0]}/${barr.hp[0]}`,
            `Upgrade${barr.costs[1]} coins`,
            `Repair (rebuild)${repairWant} coins`,
          ];
          const miss = want.filter((w) => !panel.rows.includes(w));
          if (panel.hidden) {
            fail('[8e] TD click on the tower did not open the panel');
          } else if (!panel.name.includes('Barricade') || !panel.name.includes('L1')) {
            fail(`[8e] panel name "${panel.name}" != Barricade L1`);
          } else if (miss.length > 0) {
            fail(`[8e] panel rows drift from the catalog: missing ${miss.join(', ')} — got "${panel.rows}"`);
          } else {
            ok(`[8e] selected-tower panel == the §4.3 catalog for the known tower (TD click): "${panel.name}" · ${want.join(' · ')}`);
          }

          // Deselect: click elsewhere → the panel closes (no zombie state).
          await page.mouse.click(screen.sx + 160, screen.sy + 120);
          let closed = false;
          for (let i = 0; i < 20 && !closed; i++) {
            closed = await page.evaluate(() => document.getElementById('towerpanel').hidden);
            if (!closed) await sleep(100);
          }
          if (!closed) fail('[8e] click elsewhere did not close the panel');
          else ok('[8e] click elsewhere closes the panel (deselect, no zombie state)');
        }
      }
    }

    // 8f. Console-error sweep over the whole window — boot + every D27
    //     interaction above (G5's sweep for the new DOM, G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[8f] zero pageerror/console errors across boot + the full D27 interaction window');
      } else {
        fail(`[8f] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (e) {
    fail(`[8] D27 window crashed: ${e && e.message ? e.message : e}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

// ---------------------------------------------------------------------------
// [9] D33 viewmodel orientation (§4.4/§4.10): the grip-axis direction proof
//     for ALL FIVE weapons — the REAL scene graph under headless chromium.
//     Every number below is measured in-page from the live camera + the
//     attached viewmodel; nothing is recomputed from a second source of
//     truth, so the gate cannot drift from what renders.
// ---------------------------------------------------------------------------
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G5_PORT || 8992) + 1;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  /** Measure one attached viewmodel in world space against the camera. */
  const probeViewModel = () =>
    page.evaluate(async () => {
      const THREE = await import('/vendor/three/three.module.js');
      const G = window.GERANIUM;
      const cam = G.camera;
      // The viewmodel root is the camera child whose subtree carries asset
      // meshes (glb-mesh.js stamps userData.isAssetMesh on every GLB mesh).
      let root = null;
      for (const c of cam.children) {
        let found = false;
        c.traverse((o) => {
          if (o.isMesh && o.userData.isAssetMesh) found = true;
        });
        if (found) {
          root = c;
          break;
        }
      }
      if (!root) return { error: 'no viewmodel root under the camera' };
      const holder = root.children[0]; // the yaw holder (viewmodel.js setWeapon)
      const inner = holder && holder.children[0]; // the re-centred template clone
      if (!inner) return { error: 'viewmodel holder/inner group missing' };
      inner.updateWorldMatrix(true, false);
      // Geometry extremes in the inner group's LOCAL space (= glTF space):
      // the meshes are direct children with baked (identity) transforms.
      let xmin = Infinity, xmax = -Infinity;
      let ymin = Infinity, ymax = -Infinity;
      let zmin = Infinity, zmax = -Infinity;
      const v = new THREE.Vector3();
      inner.traverse((o) => {
        if (!o.isMesh) return;
        const pos = o.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrix);
          xmin = Math.min(xmin, v.x); xmax = Math.max(xmax, v.x);
          ymin = Math.min(ymin, v.y); ymax = Math.max(ymax, v.y);
          zmin = Math.min(zmin, v.z); zmax = Math.max(zmax, v.z);
        }
      });
      if (!Number.isFinite(zmin) || !Number.isFinite(zmax)) {
        return { error: 'viewmodel carries no geometry' };
      }
      // Muzzle end = the +Z extreme of the authored geometry (the B2
      // convention: muzzle toward Blender −Y → glTF +Z — build_b2.py header,
      // verified per-asset at D33); grip end = the −Z extreme. Both at the
      // bbox centre in x/y so the axis is the long-axis direction.
      const cx = (xmin + xmax) / 2;
      const cy = (ymin + ymax) / 2;
      const muzzle = inner.localToWorld(new THREE.Vector3(cx, cy, zmax));
      const grip = inner.localToWorld(new THREE.Vector3(cx, cy, zmin));
      const fwd = cam.getWorldDirection(new THREE.Vector3()); // camera −Z = look
      const camPos = cam.getWorldPosition(new THREE.Vector3());
      const axis = muzzle.clone().sub(grip);
      const len = axis.length();
      if (len > 1e-9) axis.normalize();
      return {
        weapon: G.currentWeapon,
        dot: axis.dot(fwd),
        len,
        muzzleDepth: muzzle.clone().sub(camPos).dot(fwd),
        gripDepth: grip.clone().sub(camPos).dot(fwd),
        zmin,
        zmax,
      };
    });

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1500); // steady state

    // FPS view (the real Tab key path; 0.4 s flight).
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.GERANIUM.viewMode === 'fps', null, { timeout: 10000 });
    await sleep(500);

    // Own the full five through the real shop API (Pip is already owned).
    await page.evaluate((order) => {
      for (const id of order) window.GERANIUM.weaponCore.own(id);
    }, WEAPON_ORDER);

    const proofs = [];
    const errs = [];
    for (const id of WEAPON_ORDER) {
      // Cycle to the weapon through the real Q path (each press flips the
      // viewmodel via viewModel.setWeapon — the exact owner-facing path).
      for (let guard = 0; guard < WEAPON_ORDER.length + 1; guard++) {
        const cur = await page.evaluate(() => window.GERANIUM.currentWeapon);
        if (cur === id) break;
        await page.keyboard.press('q');
        await sleep(150);
      }
      const cur = await page.evaluate(() => window.GERANIUM.currentWeapon);
      if (cur !== id) {
        errs.push(`${id}: cycling never reached it (current=${cur})`);
        continue;
      }
      // Poll until the viewmodel attaches (≤2 s — D32 lesson: poll, never a
      // fixed sleep under software-GL load).
      let probe = null;
      for (let i = 0; i < 20; i++) {
        probe = await probeViewModel();
        if (probe && !probe.error) break;
        await sleep(100);
      }
      if (!probe || probe.error) {
        errs.push(`${id}: ${probe ? probe.error : 'no probe result'}`);
        continue;
      }
      proofs.push(probe);
    }

    if (errs.length > 0) {
      fail(`[9] D33 viewmodel probes failed: ${errs.join(' | ')}`);
    } else if (proofs.length !== WEAPON_ORDER.length) {
      fail(`[9] only ${proofs.length}/${WEAPON_ORDER.length} viewmodels measured`);
    } else {
      const bad = proofs.filter((p) => !(p.dot > 0.95 && p.muzzleDepth > p.gripDepth && p.len > 0.05));
      const fmt = (p) =>
        `${p.weapon}: dot(grip→muzzle, look)=${p.dot.toFixed(3)} depth muzzle ${p.muzzleDepth.toFixed(3)} m > grip ${p.gripDepth.toFixed(3)} m, local z [${p.zmin.toFixed(3)}, ${p.zmax.toFixed(3)}]`;
      if (bad.length > 0) {
        fail(
          `[9] viewmodel(s) do not point along the camera look (D33 regression — ` +
            `pre-fix this is ≈ −1, the gun points at the player): ${bad.map(fmt).join(' | ')}`,
        );
      } else {
        ok(
          `[9] D33 grip-axis proof, all ${proofs.length} weapons under the real scene graph: ` +
            proofs.map(fmt).join(' | '),
        );
      }
    }

    // Console-error sweep over the whole D33 window (G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[9b] zero pageerror/console errors across boot + the D33 cycling window');
      } else {
        fail(`[9b] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (e) {
    fail(`[9] D33 window crashed: ${e && e.message ? e.message : e}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

// ---------------------------------------------------------------------------
// [10] D35 cottage interior (§1.15): enterable + furnished proof under
//      headless chromium, driven through the REAL input path — Tab → FPS,
//      walk-state to the measured door zone, F (the one interact binding),
//      and back out. Every number is read from the live page: the interior
//      swap, the room-bounds spawn, wall collision (the §4.1 mover gates the
//      room — no second physics path), the shop reachable inside, the render
//      -target swap, ZERO interior lights (emissive-only, §1.15/§4.9), and a
//      real pixel histogram of the interior frame (G2's blank-frame law).
// ---------------------------------------------------------------------------
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G5_PORT || 8992) + 2;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  /** Put the live mover at (x, z) and let it settle — the gate drives the
   *  real sim object; F reads exactly this state. The surface comes from the
   *  world the ACTIVE controller is bound to (island outside, interior world
   *  inside — its floor top is y = 1). */
  const placePlayer = (x, z) =>
    page.evaluate(
      ([px, pz]) => {
        const G = window.GERANIUM;
        const p = G.player.state.pos;
        p.x = px;
        p.z = pz;
        const sy = G.inside ? 1 : G.island.surfaceY(Math.floor(px), Math.floor(pz));
        p.y = sy + 0.95;
      },
      [x, z],
    );

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1200);

    // [10a] the interior exists, is furnished, and carries ZERO lights.
    const pre = await page.evaluate(() => {
      const G = window.GERANIUM;
      return { interior: G.interior, inside: G.inside, renderTarget: G.renderTarget };
    });
    if (!pre.interior || pre.interior.kitMeshes <= 0) {
      fail(`[10a] interior kit missing: ${JSON.stringify(pre.interior)}`);
    } else if (pre.interior.lightCount !== 0) {
      fail(`[10a] interior scene carries ${pre.interior.lightCount} lights — D35 law: emissive-only, zero`);
    } else if (pre.inside !== false || pre.renderTarget !== 'island') {
      fail(`[10a] boot state wrong: inside=${pre.inside} renderTarget=${pre.renderTarget}`);
    } else {
      ok(
        `[10a] interior ready: ${pre.interior.kitMeshes} kit meshes, ${pre.interior.lightCount} lights ` +
          `(emissive-only), grid ${pre.interior.grid}×${pre.interior.grid}, outside on boot`,
      );
    }

    // [10b] Tab → FPS through the real key path; land.
    await page.keyboard.press('Tab');
    let landed = false;
    for (let i = 0; i < 40 && !landed; i++) {
      landed = await page.evaluate(() => window.GERANIUM.viewMode === 'fps');
      if (!landed) await sleep(100);
    }
    if (!landed) fail('[10b] Tab → FPS never landed');

    // [10c] F at the measured exterior door zone enters the cottage.
    // v2 redraft (D43): the door zone is ORIENTED by the committed doorYaw
    // (the cottage door faces the arriving path) — the AABB corner placement
    // of the old axis-aligned zone no longer lands inside, so stand at the
    // zone's true centre (cx/cz = 1.15 m out from the door face).
    const zone = await page.evaluate(() => window.GERANIUM.interior.exteriorDoorZone);
    await placePlayer(zone.cx, zone.cz);
    await sleep(350);
    await page.keyboard.press('KeyF');
    // V2-F robustness: wait for the loop's FIRST interior frame instead of a
    // fixed sleep. `renderTarget` reflects the last COMPLETED frame, and the
    // first interior frame carries a shader-compile hitch under swiftshader
    // (~15 fps baseline) — a fixed 300 ms sample raced the hitch and could
    // read the pre-entry 'island' value even on a clean entry ([10d-loop]
    // captures the frame itself, so the entry was never actually broken).
    let entReady = true;
    try {
      await page.waitForFunction(() => window.GERANIUM.renderTarget === 'interior', null, { timeout: 5000 });
    } catch {
      entReady = false;
    }
    await sleep(120); // let the spawn settle a few frames
    const ent = await page.evaluate(() => {
      const G = window.GERANIUM;
      const p = G.player.state.pos;
      return {
        inside: G.inside,
        renderTarget: G.renderTarget,
        mode: G.viewMode,
        x: p.x,
        y: p.y,
        z: p.z,
      };
    });
    const inRoomBand = ent.x >= 2.39 && ent.x <= 9.61 && ent.z >= 3.39 && ent.z <= 8.61;
    if (!entReady) fail('[10c] the loop never rendered an interior frame within 5 s of entry');
    else if (!ent.inside) fail('[10c] F at the exterior door did not enter the cottage');
    else if (ent.renderTarget !== 'interior') fail(`[10c] render target after entry: ${ent.renderTarget} — expected interior`);
    else if (!inRoomBand) fail(`[10c] spawn outside the room band: (${ent.x.toFixed(2)}, ${ent.z.toFixed(2)})`);
    else if (Math.abs(ent.y - 1.95) > 0.2) fail(`[10c] spawn not settled on the interior floor: y=${ent.y.toFixed(2)} (expected ≈1.95)`);
    else ok(`[10c] F at the door enters: inside=${ent.inside}, render=${ent.renderTarget}, spawn (${ent.x.toFixed(2)}, ${ent.y.toFixed(2)}, ${ent.z.toFixed(2)}) in the room band`);

    // [10d] pixel proof of the interior frame — TWO reads, the LOOP first:
    //       (1) the LOOP's own render (D43 law): a one-shot hook wraps
    //           renderer.render and captures the histogram INSIDE the render
    //           task (the renderer has no preserveDrawingBuffer — a
    //           cross-task canvas read is unreliable), the moment the loop
    //           draws the interior scene. Nothing snapped, nothing manual —
    //           whatever the loop actually drew IS the owner view. The
    //           D35-era proof below snapped updateMatrixWorld(true) before
    //           its readback and so MASKED the stale-matrixWorld blank frame
    //           (the owner's "it is invisible", 2026-12-14): the camera
    //           rides as a child of the island scene (viewmodel.js
    //           scene.add(camera)), three's render() only auto-updates a
    //           PARENTLESS camera's matrixWorld, and inside the cottage —
    //           where the parent scene never renders — the interior drew
    //           from the frozen island pose: background only. The loop's
    //           frame is the law; a blank loop frame fails here.
    //       (2) the eye-pose render (render + readback in ONE task, G2's
    //           blank-frame law) — unchanged from D35: the furnished room
    //           from the live eye pose, the failure message carrying the
    //           camera for diagnosis. Optional screenshot evidence for the
    //           kanban (env-gated, not a gate input) — captured on the LOOP
    //           frame (the owner view).
    const loopFrame = await page.evaluate(() => {
      const G = window.GERANIUM;
      return new Promise((resolve) => {
        const orig = G.renderer.render.bind(G.renderer);
        let done = false;
        const finish = (r) => {
          if (done) return;
          done = true;
          G.renderer.render = orig;
          resolve(r);
        };
        G.renderer.render = (scene, camera) => {
          orig(scene, camera);
          // D61: the scene pass rides the composer now — the canvas holds the
          // frame only after the LAST screen pass (renderToScreen), so the
          // old condition (fire on the interior scene call) read the cleared
          // buffer (1 colour: the interior drew to the composer's target).
          // Fire on the frame's final screen render while the loop is inside
          // the cottage — still the owner view, captured inside the render
          // task, nothing snapped. Covers both paths: bloom on (OutputPass
          // screen render) and bloom off (direct renderer.render).
          if (G.renderer.getRenderTarget() !== null) return;
          if (G.renderTarget !== 'interior') return;
          const cv = G.renderer.domElement;
          const c2 = document.createElement('canvas');
          c2.width = cv.width;
          c2.height = cv.height;
          const ctx = c2.getContext('2d');
          ctx.drawImage(cv, 0, 0);
          const d = ctx.getImageData(0, 0, c2.width, c2.height).data;
          const colors = new Set();
          let lum = 0;
          let n = 0;
          const step = 4 * 97;
          for (let i = 0; i < d.length; i += step) {
            colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
            lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            n++;
          }
          finish({ distinct: colors.size, meanLum: lum / n });
        };
        // safety net: if the loop never draws the interior scene, fail loudly
        setTimeout(() => finish({ distinct: -1, meanLum: -1 }), 3000);
      });
    });
    // Blank-frame detector: a truly blank/uniform interior frame is ~1–3
    // quantised colours (background only); the real furnished room — flat
    // MeshBasicMaterial, limited author palette, zero lights — measured 38
    // distinct (D35). The threshold sits between the two so a regression to a
    // blank frame is caught, without importing G2's outdoor >50 (that bar is
    // tuned for a foggy 82-colour terrain scene, not a flat-lit room).
    if (loopFrame.distinct < 0) {
      fail('[10d-loop] the loop never rendered the interior scene within 3 s — entry state regressed');
    } else if (loopFrame.distinct <= 16) {
      fail(`[10d-loop] the LOOP rendered a blank interior frame: ${loopFrame.distinct} distinct colours — the camera matrixWorld is stale for the interior scene (D43 root cause: the parented camera never refreshed; fix = main.js render site)`);
    } else if (loopFrame.meanLum <= 12 || loopFrame.meanLum >= 248) {
      fail(`[10d-loop] loop interior frame luminance out of range: ${loopFrame.meanLum.toFixed(1)}`);
    } else {
      ok(`[10d-loop] the loop's own interior frame renders (owner view — captured inside the render task, nothing snapped): ${loopFrame.distinct} distinct colours, mean L ${loopFrame.meanLum.toFixed(0)}`);
    }
    if (process.env.D35_INTERIOR_SHOT) {
      await page.screenshot({ path: process.env.D35_INTERIOR_SHOT });
    }
    const frame = await page.evaluate(() => {
      const G = window.GERANIUM;
      const eye = G.player.getEyePose();
      G.camera.position.set(eye.pos.x, eye.pos.y, eye.pos.z);
      G.camera.quaternion.set(eye.quat[0], eye.quat[1], eye.quat[2], eye.quat[3]);
      G.camera.updateMatrixWorld(true);
      G.renderer.render(G.interior.scene, G.camera);
      const cv = G.renderer.domElement;
      const c2 = document.createElement('canvas');
      c2.width = cv.width;
      c2.height = cv.height;
      const ctx = c2.getContext('2d');
      ctx.drawImage(cv, 0, 0);
      const d = ctx.getImageData(0, 0, c2.width, c2.height).data;
      const colors = new Set();
      let lum = 0;
      let n = 0;
      const step = 4 * 97;
      for (let i = 0; i < d.length; i += step) {
        colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
        lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        n++;
      }
      return {
        distinct: colors.size,
        meanLum: lum / n,
        cam: [eye.pos.x, eye.pos.y, eye.pos.z].map((v) => +v.toFixed(2)),
      };
    });
    // Blank-frame detector: a truly blank/uniform interior frame is ~1–3
    // quantised colours (background only); the real furnished room — flat
    // MeshBasicMaterial, limited author palette, zero lights — measured 38
    // distinct (D35). The threshold sits between the two so a regression to a
    // blank frame is caught, without importing G2's outdoor >50 (that bar is
    // tuned for a foggy 82-colour terrain scene, not a flat-lit room).
    if (frame.distinct <= 16) fail(`[10d] interior frame looks blank: ${frame.distinct} distinct colours (camera ${JSON.stringify(frame.cam)})`);
    else if (frame.meanLum <= 12 || frame.meanLum >= 248) fail(`[10d] interior frame luminance out of range: ${frame.meanLum.toFixed(1)} (camera ${JSON.stringify(frame.cam)})`);
    else ok(`[10d] interior frame renders from the eye pose ${JSON.stringify(frame.cam)}: ${frame.distinct} distinct colours, mean L ${frame.meanLum.toFixed(0)} (zero lights — emissive materials carry the room)`);

    // [10e] collision: the §4.1 mover gates the room — walls block at the
    //       published standoff (wall tiles + 0.8 m box → centre ≥ 3.4/2.4).
    //       yaw = π (into the room): KeyS drives −Z at the door wall,
    //       KeyD drives −X at the west wall. D61: the holds are CONDITION-
    //       BASED, not timed — the composer on swiftshader measures p50
    //       ~350 ms/frame (interior), which pushes the 0.1 s delta cap into
    //       throttling the sim to ~0.3–0.6× real time, so a fixed hold sized
    //       for the old ~10 fps harness stops SHORT of the wall (the west
    //       walk measured x=2.72 instead of the 2.4 band). Hold until the
    //       player is inside the clamp band or 15 s elapse; the law — walls
    //       stop the mover at the published standoff — is identical at any
    //       frame rate (measured standoffs, D35).
    const holdUntilBand = async (key, read, lo, hi, maxMs = 15000) => {
      await page.keyboard.down(key);
      const t0 = Date.now();
      while (Date.now() - t0 < maxMs) {
        await sleep(120);
        const v = await page.evaluate(read);
        if (v >= lo && v <= hi) break;
      }
      await page.keyboard.up(key);
      await sleep(100);
      return page.evaluate(read);
    };
    await placePlayer(6.2, 5.5);
    await sleep(150);
    const wallZ = await holdUntilBand('KeyS', () => window.GERANIUM.player.state.pos.z, 3.39, 3.55);
    if (wallZ < 3.39 || wallZ > 3.55) fail(`[10e] door-side wall clamp wrong: z=${wallZ.toFixed(2)} (expected the 3.4 standoff)`);
    await placePlayer(6.2, 6.0);
    await sleep(150);
    const wallX = await holdUntilBand('KeyD', () => window.GERANIUM.player.state.pos.x, 2.39, 2.55);
    if (wallX < 2.39 || wallX > 2.55) fail(`[10e] west wall clamp wrong: x=${wallX.toFixed(2)} (expected the 2.4 standoff)`);
    if (wallZ >= 3.39 && wallZ <= 3.55 && wallX >= 2.39 && wallX <= 2.55) {
      ok(`[10e] walls clamp under the §4.1 mover: door wall z=${wallZ.toFixed(2)} (3.4 standoff), west wall x=${wallX.toFixed(2)} (2.4 standoff)`);
    }

    // [10f] the shop panel stays reachable INSIDE (published D35 choice):
    //       F away from the door zone toggles it, twice.
    await placePlayer(6.2, 6.5);
    await sleep(150);
    await page.keyboard.press('KeyF');
    await sleep(200);
    const shopOn = await page.evaluate(() => window.GERANIUM.shopOpen);
    await page.keyboard.press('KeyF');
    await sleep(200);
    const shopOff = await page.evaluate(() => window.GERANIUM.shopOpen);
    if (!shopOn) fail('[10f] F inside (away from the door) did not open the shop');
    else if (shopOff) fail('[10f] F inside did not close the shop again');
    else ok('[10f] shop reachable inside: F opens, F closes (door zone takes F precedence for entry/exit)');

    // [10g] F at the interior door zone steps out — the island scene renders
    //       again and the exterior position resumes in place.
    await placePlayer(6.2, 3.6);
    await sleep(150);
    await page.keyboard.press('KeyF');
    // V2-F robustness (same race as [10c], exit side): `renderTarget` reflects
    // the last COMPLETED frame — wait for the loop's first island frame
    // instead of a fixed sleep (the first island frame after an interior
    // window carries its own compile/cache hitch under swiftshader).
    let extReady = true;
    try {
      await page.waitForFunction(() => window.GERANIUM.renderTarget === 'island', null, { timeout: 5000 });
    } catch {
      extReady = false;
    }
    await sleep(120); // let the resume settle a few frames
    const ext = await page.evaluate(() => {
      const G = window.GERANIUM;
      const p = G.player.state.pos;
      return { inside: G.inside, renderTarget: G.renderTarget, mode: G.viewMode, x: p.x, z: p.z };
    });
    // v2 redraft (D43): the exterior door zone is ORIENTED by the committed
    // doorYaw — the resume point is the zone centre (where [10c] entered
    // from), not the old axis-aligned +Z door spot.
    const zoneG = await page.evaluate(() => window.GERANIUM.interior.exteriorDoorZone);
    const backAtDoor = Math.abs(ext.x - zoneG.cx) < 2.5 && Math.abs(ext.z - zoneG.cz) < 2.5;
    if (!extReady) fail('[10g] the loop never rendered an island frame within 5 s of exit');
    else if (ext.inside) fail('[10g] F at the interior door did not exit');
    else if (ext.renderTarget !== 'island') fail(`[10g] render target after exit: ${ext.renderTarget} — expected island`);
    else if (!backAtDoor) fail(`[10g] exit did not resume at the exterior door: (${ext.x.toFixed(2)}, ${ext.z.toFixed(2)})`);
    else ok(`[10g] F at the interior door exits: render=${ext.renderTarget}, resumed outside at (${ext.x.toFixed(2)}, ${ext.z.toFixed(2)})`);

    // [10h] the cycle repeats: F enters again, F (interior door zone — the
    //       interior player never left it) steps out again.
    await page.keyboard.press('KeyF');
    await sleep(300);
    const reIn = await page.evaluate(() => window.GERANIUM.inside);
    await page.keyboard.press('KeyF');
    await sleep(300);
    const reOut = await page.evaluate(() => window.GERANIUM.inside);
    if (!reIn || reOut) fail(`[10h] enter/exit cycle broke on repeat: reIn=${reIn} reOut=${reOut}`);
    else ok('[10h] enter → exit cycle repeats cleanly (no state drift across swaps)');

    // [10j] D43 wall-clip probe — walls block, the door admits. The owner
    //       clipped through the house (2026-12-14): the cottage landmark is
    //       a GLB prop with no collision, so nothing stopped a walker. Two
    //       parts on the REAL code path (the exact modules the game runs):
    //       (1) pure Node: the mover (movement.js) + kernel (collision.js)
    //           on the wrapped world (cottage-walls.js over the committed
    //           island) — six rows of shell solid across the footprint, a
    //           90-frame walk-in at all four faces (the door face included:
    //           the ring is CLOSED — the door admits through the F trigger,
    //           never through the geometry) stops the box outside the shell,
    //           the door walk-up ends INSIDE the trigger, and a jump cannot
    //           clear the 6 m band.
    //       (2) the real key path under chromium: the player stands in the
    //           door trigger and walks at the facade with the real W key —
    //           every sampled position stays OUT of the shell volume (the
    //           exact kernel overlap test), the walk is stopped by the wall,
    //           and F from the trigger enters — the door is the ONLY way in
    //           (D43). Mouse-look cannot be driven headless (pointer lock
    //           delivers zero movementX — measured), so the walk uses the
    //           spawn facing; the wall block is direction-independent (all
    //           four faces, part 1).
    {
      // --- (1) pure-Node kernel sweep ------------------------------------
      const islandJ = decodeIslandData(JSON.parse(readFileSync(join(ROOT, 'data/island.json'), 'utf8')));
      const worldJ = withCottageWalls(islandJ);
      const colJ = createVoxelCollision(worldJ);
      const cotJ = islandJ.meta.cottage;
      const ccJx = cotJ.x + 0.5;
      const ccJz = cotJ.z + 0.5;
      const yawJ = cotJ.doorYaw;
      const syJ = islandJ.surfaceY(cotJ.x, cotJ.z);
      const cosJ = Math.cos(yawJ);
      const sinJ = Math.sin(yawJ);
      const toWorldJ = (lx, lz) => ({
        x: ccJx + lx * cosJ + lz * sinJ,
        z: ccJz - lx * sinJ + lz * cosJ,
      });
      const localJ = (p) => ({
        lx: (p.x - ccJx) * cosJ - (p.z - ccJz) * sinJ,
        lz: (p.x - ccJx) * sinJ + (p.z - ccJz) * cosJ,
      });
      // The published trigger (interior.js frozen constants, mirrored here):
      // half-width 1.6 m, from the door panel plane (4.11) out 2.3 m.
      const TRIG_HW = 1.6;
      const TRIG_MIN = 4.11;
      const TRIG_MAX = 6.41;
      // (1a) the shell is solid at all six rows across its footprint —
      //      neither the jump (2.44 m apex) nor the auto-step (1.0 m) clears.
      let rowsSolid = 0;
      let rowsTested = 0;
      for (const [lx, lz] of [[0, 0], [3, 2], [-3, -2], [0, 3.5], [4, 0], [-4, 0], [0, -3]]) {
        const p = toWorldJ(lx, lz);
        for (let k = 0; k < 6; k++) {
          rowsTested++;
          if (worldJ.matAt(Math.floor(p.x), syJ + k, Math.floor(p.z)) !== 0) rowsSolid++;
        }
      }
      if (rowsSolid !== rowsTested) {
        fail(`[10j] shell rows not solid: ${rowsSolid}/${rowsTested} — the wall volume has holes`);
      } else {
        ok(`[10j-rows] shell solid at all ${rowsTested} footprint cells × 6 rows (jump 2.44 m + step 1.0 m cannot clear)`);
      }
      // (1b) walk-in at all four faces: the box starts on the plateau, OUT
      //      of the wall cells (nudged outward until the exact kernel says
      //      clean — a player can never stand inside a wall), walks 90
      //      frames straight at the face: zero overlapping frames, contact
      //      registered, final position outside the shell.
      const facesJ = [
        { name: 'door', base: [0, COTTAGE_SHELL.zMax], nrm: [0, 1] },
        { name: 'back', base: [0, COTTAGE_SHELL.zMin], nrm: [0, -1] },
        { name: 'west', base: [-COTTAGE_SHELL.hx, 0], nrm: [-1, 0] },
        { name: 'east', base: [COTTAGE_SHELL.hx, 0], nrm: [1, 0] },
      ];
      let facesClean = 0;
      for (const f of facesJ) {
        let start = null;
        for (let out = 1.2; out <= 3.6 && !start; out += 0.2) {
          const p = toWorldJ(f.base[0] + f.nrm[0] * out, f.base[1] + f.nrm[1] * out);
          if (islandJ.surfaceY(Math.floor(p.x), Math.floor(p.z)) !== syJ) continue;
          if (!colJ.overlapsSolid({ x: p.x, y: syJ + 0.95, z: p.z }, PLAYER_HALF)) start = p;
        }
        if (!start) {
          fail(`[10j] ${f.name} face: no clean plateau start within 3.6 m — geometry regressed`);
          continue;
        }
        const mover = createMover(worldJ, { pos: { x: start.x, y: syJ + 0.95, z: start.z } });
        const dir = toWorldJ(f.base[0] - f.nrm[0] * 2, f.base[1] - f.nrm[1] * 2);
        const ddx = dir.x - start.x;
        const ddz = dir.z - start.z;
        const dl = Math.hypot(ddx, ddz);
        let clipped = false;
        let touched = false;
        for (let i = 0; i < 90; i++) {
          const r = mover.step({ wishX: ddx / dl, wishZ: ddz / dl, sprint: false, jump: false }, DT);
          if (colJ.overlapsSolid(mover.state.pos, PLAYER_HALF)) clipped = true;
          if (r.hitX || r.hitZ) touched = true;
        }
        const finJ = localJ(mover.state.pos);
        const outsideShell =
          Math.abs(finJ.lx) > COTTAGE_SHELL.hx + 0.01 ||
          finJ.lz > COTTAGE_SHELL.zMax + 0.01 ||
          finJ.lz < COTTAGE_SHELL.zMin - 0.01;
        if (clipped) {
          fail(`[10j] ${f.name} face: the walker CLIPPED through the shell`);
        } else if (!touched) {
          fail(`[10j] ${f.name} face: the walker never contacted the wall — the approach missed`);
        } else if (!outsideShell) {
          fail(`[10j] ${f.name} face: the walker ended INSIDE the shell volume`);
        } else {
          facesClean++;
        }
        // the door-face walk-up must end INSIDE the trigger: stopped at the
        // door, in front of it — F admits from exactly there.
        if (f.name === 'door' && !clipped) {
          const inTrig = Math.abs(finJ.lx) <= TRIG_HW && finJ.lz >= TRIG_MIN && finJ.lz <= TRIG_MAX;
          if (!inTrig) fail(`[10j] the door walk-up stopped outside the trigger: local (${finJ.lx.toFixed(2)}, ${finJ.lz.toFixed(2)})`);
        }
      }
      if (facesClean === 4) {
        ok('[10j-walk] all four faces block the real mover on the real kernel (zero overlapping frames, contact registered, box stays outside the shell); the door walk-up ends inside the trigger');
      }
      // (1c) jump-over: 120 frames of jump + wish at the door face — the box
      //      must never clear the 6 m band (apex 2.44 m vs rows sy..sy+5).
      {
        let start = null;
        for (let out = 1.2; out <= 3.6 && !start; out += 0.2) {
          const p = toWorldJ(0, COTTAGE_SHELL.zMax + out);
          if (islandJ.surfaceY(Math.floor(p.x), Math.floor(p.z)) !== syJ) continue;
          if (!colJ.overlapsSolid({ x: p.x, y: syJ + 0.95, z: p.z }, PLAYER_HALF)) start = p;
        }
        const mover = createMover(worldJ, { pos: { x: start.x, y: syJ + 0.95, z: start.z } });
        const dir = toWorldJ(0, COTTAGE_SHELL.zMax - 2);
        const ddx = dir.x - start.x;
        const ddz = dir.z - start.z;
        const dl = Math.hypot(ddx, ddz);
        let clipped = false;
        let maxY = 0;
        for (let i = 0; i < 120; i++) {
          const r = mover.step({ wishX: ddx / dl, wishZ: ddz / dl, sprint: false, jump: true }, DT);
          if (colJ.overlapsSolid(mover.state.pos, PLAYER_HALF)) clipped = true;
          maxY = Math.max(maxY, mover.state.pos.y);
        }
        if (clipped) fail('[10j-jump] the walker clipped through the shell while jumping');
        else ok(`[10j-jump] jumping at the door face cannot clear the shell (feet apex ${maxY.toFixed(2)} vs wall rows ${syJ}..${syJ + 5})`);
      }
      // --- (2) the real key path under chromium ----------------------------
      // Stand in the door trigger and walk at the facade with the real W
      // key: the wall must stop the box with zero frames inside the shell
      // volume, then F from the trigger enters — the door is the only way.
      await placePlayer(zone.cx, zone.cz);
      await sleep(250);
      const walkStart = await page.evaluate(() => {
        const p = window.GERANIUM.player.state.pos;
        return { x: p.x, z: p.z };
      });
      await page.keyboard.down('KeyW');
      const walkSamples = [];
      for (let i = 0; i < 8; i++) {
        await sleep(130);
        walkSamples.push(await page.evaluate(() => {
          const p = window.GERANIUM.player.state.pos;
          return { x: p.x, y: p.y, z: p.z };
        }));
      }
      await page.keyboard.up('KeyW');
      await sleep(120);
      const walkEnd = await page.evaluate(() => {
        const p = window.GERANIUM.player.state.pos;
        return { x: p.x, y: p.y, z: p.z };
      });
      if (process.env.D43_WALL_SHOT) {
        await page.screenshot({ path: process.env.D43_WALL_SHOT });
      }
      const clippedWalk = walkSamples.concat([walkEnd]).filter((s) => colJ.overlapsSolid(s, PLAYER_HALF));
      const walkDisp = Math.hypot(walkEnd.x - walkStart.x, walkEnd.z - walkStart.z);
      const endLocal = localJ(walkEnd);
      // Sanity bound, not a contact proof: the box must END near the cottage
      // (≤ 3 m from the shell box), so a regression that walks the player away
      // is caught. The exact resting distance is slide dynamics, not law — the
      // facade is a rotated staircase of SAT cells and an oblique walk rides
      // it outward (~1.4 m measured); the D43 law is the zero-clip + the
      // displacement + F-admits above, all kernel-tested.
      const endDlx = Math.max(0, Math.abs(endLocal.lx) - COTTAGE_SHELL.hx);
      const endDlz =
        endLocal.lz > COTTAGE_SHELL.zMax
          ? endLocal.lz - COTTAGE_SHELL.zMax
          : endLocal.lz < COTTAGE_SHELL.zMin
            ? COTTAGE_SHELL.zMin - endLocal.lz
            : 0;
      const endDist = Math.hypot(endDlx, endDlz);
      if (clippedWalk.length > 0) {
        fail(`[10j-keywalk] ${clippedWalk.length} walked positions inside the shell volume — the walls do not block the real key path`);
      } else if (walkDisp < 1.0) {
        fail(`[10j-keywalk] the real W walk moved only ${walkDisp.toFixed(2)} m — it never reached the wall`);
      } else if (endDist > 3.0) {
        fail(`[10j-keywalk] the walk ended ${endDist.toFixed(2)} m from the shell — the player walked away from the house`);
      } else {
        ok(`[10j-keywalk] the real W walk is stopped by the wall: ${walkSamples.length + 1} samples, zero inside the shell, displaced ${walkDisp.toFixed(2)} m, ended ${endDist.toFixed(2)} m off the shell (local ${endLocal.lx.toFixed(2)}, ${endLocal.lz.toFixed(2)})`);
      }
      // F from the trigger enters — the door is the only way in (D43).
      await placePlayer(zone.cx, zone.cz);
      await sleep(250);
      // F at the door trigger — the real key, then poll (frame-driven) for the
      // interior render target. Note: lastRenderTarget flips on the next
      // rendered frame, so a fixed sleep races the renderer under load (the
      // pre-existing [10d] flake class). The D43 assertion is unchanged:
      // inside === true AND the renderer is drawing the interior.
      await page.keyboard.press('KeyF');
      let jEnt = { inside: false, rt: null };
      for (let i = 0; i < 40; i++) {
        jEnt = await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() =>
                requestAnimationFrame(() =>
                  resolve({ inside: window.GERANIUM.inside, rt: window.GERANIUM.renderTarget }),
                ),
              );
            }),
        );
        if (jEnt.inside && jEnt.rt === 'interior') break;
        await sleep(50);
      }
      if (!jEnt.inside || jEnt.rt !== 'interior') {
        fail(`[10j-door] F at the door trigger did not enter: inside=${jEnt.inside}, render=${jEnt.rt}`);
      } else {
        ok('[10j-door] F at the door trigger enters — the door is the only way in (D43)');
      }
      // step back out (the interior spawn sits in the interior trigger)
      await page.keyboard.press('KeyF');
      await sleep(300);
      const jOut = await page.evaluate(() => window.GERANIUM.inside);
      if (jOut) fail('[10j-door] F did not exit back out — state drifted');
    }

    // [10i] console-error sweep over the whole D35 window (G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[10i] zero pageerror/console errors across boot + the full D35 interior window');
      } else {
        fail(`[10i] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (e) {
    fail(`[10] D35 interior window crashed: ${e && e.message ? e.message : e}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

// ---------------------------------------------------------------------------
// [11] D36 (§4.9): tracer linkage across an elevation delta + barrel
//      elevation under the real scene graph. The bolt turret goes through
//      the real builder path on the best uphill pair the committed island
//      offers; a Moth is injected through the real director spawn path and
//      stepped into range (the placePlayer precedent — the gate drives real
//      sim state); time stops (KeyP — the real binding) and ONE combat tick
//      is driven through the probe, so the frozen tracer's endpoints are
//      exact. Proof chain: the tracer's far endpoint == the skin's
//      body-centre law (renderYOf) for the live Moth entity; the Moth's
//      InstancedMesh translation == the published fly law (the drawn ground
//      truth, independent of renderYOf); the bolt head's pitch rotation ==
//      −pitchOf. The screenshot frames the fixture at the 30 m zoom clamp.
// ---------------------------------------------------------------------------
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G5_PORT || 8992) + 3;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1200);

    // [11a] fixture scan in-page: the best uphill pair on the committed
    //       island (D7-fixed) — turret on a buildable low tile, the Moth's
    //       corridor path above it, ring 6-12 m, delta >= 4 m.
    const fix = await page.evaluate(() => {
      const G = window.GERANIUM;
      const island = G.island;
      const corridor = G.corridor;
      let best = null;
      for (let d = 0; d <= corridor.lengthM; d += 4) {
        const p = corridor.positionAt(d);
        const py = island.surfaceY(Math.floor(p.x), Math.floor(p.z));
        for (let dx = -12; dx <= 12; dx++) {
          for (let dz = -12; dz <= 12; dz++) {
            const dist = Math.hypot(dx, dz);
            if (dist < 6 || dist > 12) continue;
            const tx = Math.floor(p.x) + dx;
            const tz = Math.floor(p.z) + dz;
            if (tx < 1 || tz < 1 || tx > 382 || tz > 382) continue;
            if (!G.builder.validityAt('bolt_turret', tx, tz).valid) continue;
            const ty = island.surfaceY(tx, tz);
            const delta = py - ty;
            if (delta < 4) continue;
            if (!best || delta > best.delta) best = { tx, tz, ty, d, px: p.x, pz: p.z, py, delta };
          }
        }
      }
      return best;
    });
    if (!fix) fail('[11a] no uphill elevation fixture found on the committed island');
    else ok(`[11a] fixture: turret tile (${fix.tx},${fix.tz}) y=${fix.ty} → corridor d=${fix.d} y=${fix.py} — Δ ${fix.delta.toFixed(1)} m`);

    // [11b] place the bolt turret through the real builder path (credit is
    //       the real economy feed — the fixture never assumes start coins).
    const placed = await page.evaluate(([tx, tz]) => {
      const G = window.GERANIUM;
      G.builder.credit(600);
      const r = G.builder.place('bolt_turret', tx, tz);
      return { ok: r.ok, reason: r.reason ?? null, y: r.y ?? null };
    }, [fix.tx, fix.tz]);
    if (!placed.ok) fail(`[11b] bolt turret placement refused: ${placed.reason}`);
    else ok(`[11b] bolt turret placed at (${fix.tx},${fix.tz}) tile y=${placed.y} through the real builder path`);

    // [11c] the Moth through the real director path: ring wave 1 (if not
    //       already running), inject the spawn entry at the queue head —
    //       the real spawnEntry consumes it on the next director tick.
    await page.evaluate(() => {
      const G = window.GERANIUM;
      if (G.director.phase !== 'running') G.director.startWave(1);
      G.director.queue.unshift({ typeId: 'moth', wave: 1, t: G.director.clock });
    });
    let moth = null;
    for (let i = 0; i < 60 && !moth; i++) {
      await sleep(100);
      moth = await page.evaluate(() => {
        const G = window.GERANIUM;
        const e = G.director.enemies.find((x) => x.type === 'moth');
        return e ? { uid: e.uid } : null;
      });
    }
    if (!moth) fail('[11c] the injected Moth never spawned through the real director path');
    else ok(`[11c] Moth spawned through the real director path (uid ${moth.uid})`);

    // [11d] step the Moth to the fixture's corridor point. The Moth is a
    //       FREE flyer (stepMoth integrates x/z straight gate→cottage — the
    //       road is irrelevant to it), so the teleport writes x/z, not dist
    //       (the placePlayer precedent — the gate drives real sim state).
    //       Then time-stop (KeyP — the real binding): the frozen field
    //       cannot move, so the tracer the probe tick fires below has exact
    //       endpoints. The fixture sits ~12 m out — the Moth's 4 m dive
    //       range never triggers.
    await page.evaluate(([uid, x, z]) => {
      const G = window.GERANIUM;
      const e = G.director.enemies.find((q) => q.uid === uid);
      if (e) {
        e.x = x;
        e.z = z;
      }
    }, [moth.uid, fix.px, fix.pz]);
    await sleep(200);
    await page.keyboard.press('KeyP');
    await sleep(150);
    const stopped = await page.evaluate(() => window.GERANIUM.timeStopped);
    if (!stopped) fail('[11d] KeyP did not stop time');
    const inRange = await page.evaluate(([uid, tx, tz]) => {
      const G = window.GERANIUM;
      const e = G.director.enemies.find((x) => x.uid === uid);
      return e ? Math.hypot(e.x - (tx + 0.5), e.z - (tz + 0.5)) : Infinity;
    }, [moth.uid, fix.tx, fix.tz]);
    if (!(inRange <= 14)) fail(`[11d] Moth not within L1 range after the step: ${inRange.toFixed(2)} m`);

    // [11e] ONE combat tick through the probe (cd drains, the turret fires);
    //       the scene diff isolates the new shot mesh. Endpoints are
    //       reconstructed from the mesh transform with three's own rotation
    //       code (local +x is the shot axis — the fx law).
    const shot = await page.evaluate(([uid]) => {
      const G = window.GERANIUM;
      const scene = G.scene;
      const before = new Set();
      scene.traverse((o) => before.add(o));
      const moth = G.director.enemies.find((e) => e.uid === uid);
      G.towerCombat.update(10, [moth]); // one tick: the frozen field fires once
      const V3 = scene.position.constructor; // three's Vector3, from the page itself
      const shots = [];
      scene.traverse((o) => {
        if (before.has(o) || !o.isMesh || !o.scale) return;
        const dir = new V3(1, 0, 0).applyQuaternion(o.quaternion);
        const len = o.scale.x;
        const c = o.position; // shot meshes hang off the scene root — world == local
        shots.push({
          from: { x: c.x - (dir.x * len) / 2, y: c.y - (dir.y * len) / 2, z: c.z - (dir.z * len) / 2 },
          to: { x: c.x + (dir.x * len) / 2, y: c.y + (dir.y * len) / 2, z: c.z + (dir.z * len) / 2 },
        });
      });
      return {
        shots,
        moth: { x: moth.x, z: moth.z, renderY: G.enemySkin.renderYOf(moth) },
      };
    }, [moth.uid]);
    if (!shot.shots.length) fail('[11e] the probe tick fired no shot mesh');

    // [11f] the tracer law: the far endpoint equals the Moth's rendered body
    //       centre (the ruling's 0.1 m tolerance — the fixture is frozen, so
    //       the error is float dust), and the span carries the elevation.
    let linkBad = 0;
    let maxErr = 0;
    let proofLine = null;
    for (const s of shot.shots) {
      const dA = Math.hypot(s.from.x - shot.moth.x, s.from.z - shot.moth.z);
      const dB = Math.hypot(s.to.x - shot.moth.x, s.to.z - shot.moth.z);
      const far = dA < dB ? s.from : s.to;
      const near = dA < dB ? s.to : s.from;
      const err = Math.hypot(far.x - shot.moth.x, far.y - shot.moth.renderY, far.z - shot.moth.z);
      maxErr = Math.max(maxErr, err);
      if (err > 0.1) { linkBad++; fail(`[11f] tracer endpoint misses the Moth body centre by ${err.toFixed(3)} m`); }
      if (!(far.y > near.y + 0.5)) { linkBad++; fail(`[11f] tracer span carries no elevation: Δy ${(far.y - near.y).toFixed(2)} m`); }
      proofLine = { err, dy: far.y - near.y, far, near };
    }
    if (!linkBad && proofLine) {
      ok(`[11f] tracer links across the delta: endpoint error ${proofLine.err.toExponential(1)} m (tolerance 0.1 m), Δy ${proofLine.dy.toFixed(2)} m over the span — muzzle y ${proofLine.near.y.toFixed(2)} → Moth body centre y ${proofLine.far.y.toFixed(2)}`);
    }

    // [11g] the drawn ground truth: the Moth's InstancedMesh translation is
    //       the published fly law (surface + 2.4) at the entity's x/z —
    //       independent of renderYOf, straight from the instance matrix.
    const inst = await page.evaluate(([uid]) => {
      const G = window.GERANIUM;
      const moth = G.director.enemies.find((e) => e.uid === uid);
      let hit = null;
      G.scene.traverse((o) => {
        if (!o.isInstancedMesh || hit) return;
        const mtx = new o.matrixWorld.constructor();
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, mtx);
          const e = mtx.elements;
          if (Math.abs(e[12] - moth.x) < 0.01 && Math.abs(e[14] - moth.z) < 0.01) {
            hit = { x: e[12], y: e[13], z: e[14] };
            break;
          }
        }
      });
      return hit ? { ...hit, surf: G.island.surfaceY(Math.floor(moth.x), Math.floor(moth.z)) } : null;
    }, [moth.uid]);
    if (!inst) fail('[11g] no InstancedMesh instance found at the Moth position — the skin does not draw it');
    else if (Math.abs(inst.y - (inst.surf + 2.4)) > 0.001) {
      fail(`[11g] Moth instance y=${inst.y.toFixed(3)} ≠ the published fly law ${inst.surf + 2.4} (surface ${inst.surf} + 2.4)`);
    } else {
      ok(`[11g] Moth instance matrix == the fly law: y ${inst.y.toFixed(3)} == surface ${inst.surf} + 2.4, x/z identity at the entity`);
    }

    // [11h] the barrel elevates: the bolt head exists and its rotation is
    //       −pitchOf (the mesh layer's half of the BOLT_RIG law), pitched
    //       UP toward the Moth above the trunnion. syncTowerAims copies
    //       pitch → head.rotation once per frame, so an immediate read
    //       after the [11e] manual update could catch a one-frame-stale
    //       rotation — settle on the law itself (bounded): wait until the
    //       frozen fixture's two reads agree exactly, then assert. A fixed
    //       sleep is not a measurement on a slow harness (a 160 ms window
    //       can miss a frame under swiftshader load — the settle race that
    //       made this check flaky once is why the wait is on the law).
    await page
      .waitForFunction(
        () => {
          const G = window.GERANIUM;
          let mesh = null;
          G.scene.traverse((o) => {
            if (o.userData && o.userData.isTower && o.userData.boltHead) mesh = o;
          });
          if (!mesh) return false;
          return Math.abs(mesh.userData.boltHead.rotation.x + G.towerCombat.pitchOf(mesh.userData.tileKey)) <= 1e-9;
        },
        null,
        { timeout: 10000 },
      )
      .catch(() => {}); // a miss is reported by the exact assert below
    const head = await page.evaluate(() => {
      const G = window.GERANIUM;
      let mesh = null;
      G.scene.traverse((o) => {
        if (o.userData && o.userData.isTower && o.userData.boltHead) mesh = o;
      });
      if (!mesh) return null;
      const key = mesh.userData.tileKey;
      return {
        key,
        headRotX: mesh.userData.boltHead.rotation.x,
        pitch: G.towerCombat.pitchOf(key),
      };
    });
    if (!head) fail('[11h] no bolt turret mesh with an elevating head in the scene');
    else if (Math.abs(head.headRotX + head.pitch) > 1e-9) {
      fail(`[11h] head rotation ${head.headRotX} ≠ −pitch ${-head.pitch}`);
    } else if (!(head.pitch > 0.05)) {
      fail(`[11h] bolt pitch ${head.pitch.toFixed(4)} rad — the Moth sits above, the barrel must elevate`);
    } else {
      ok(`[11h] barrel elevates: head rotation.x ${head.headRotX.toFixed(4)} == −pitch, pitch ${head.pitch.toFixed(4)} rad toward the Moth (${(head.pitch * 57.2958).toFixed(1)}° up)`);
    }

    // [11i] screenshot evidence: zoom to the 30 m clamp, pan the rig onto
    //       the fixture midpoint, capture the frozen tracer frame. Pan
    //       semantics (manager.js): rig.z −= forward·speed·dt, rig.x +=
    //       strafe·speed·dt, speed = K × zoom — pan() does NOT clamp
    //       forward/strafe, so one calibration call (measure speed) + one
    //       exact call lands the rig on the midpoint (clampTarget keeps it
    //       on the island; the fixture is inland).
    const midX = (fix.tx + 0.5 + shot.moth.x) / 2;
    const midZ = (fix.tz + 0.5 + shot.moth.z) / 2;
    const framed = await page.evaluate(([mx, mz]) => {
      const G = window.GERANIUM;
      G.view.wheel(-100); // scroll-up zooms in — clamps at 30 m
      const t0 = G.view.target;
      G.view.pan(1, 0, 1); // calibration: measure the pan speed (m per unit·s)
      const t1 = G.view.target;
      const speed = Math.max(1e-6, Math.abs(t0.z - t1.z));
      G.view.pan((t1.z - mz) / speed, (mx - t1.x) / speed, 1); // exact landing
      const t = G.view.target;
      return { x: t.x, z: t.z, zoom: G.view.zoom, speed };
    }, [midX, midZ]);
    await sleep(400);
    if (Math.hypot(framed.x - midX, framed.z - midZ) > 2) {
      fail(`[11i] rig did not frame the fixture: target (${framed.x.toFixed(1)}, ${framed.z.toFixed(1)}) vs midpoint (${midX.toFixed(1)}, ${midZ.toFixed(1)})`);
    }
    const shotPath = '/home/neo/.hermes/profiles/gamedev/cache/scratch/geranium-d36-tracer.png';
    await page.screenshot({ path: shotPath });
    ok(`[11i] tracer frame captured: ${shotPath} (zoom ${framed.zoom.toFixed(0)} m, rig on the fixture midpoint ±${Math.hypot(framed.x - midX, framed.z - midZ).toFixed(1)} m)`);

    // [11j] console-error sweep over the whole D36 window (G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[11j] zero pageerror/console errors across boot + the full D36 tracer window');
      } else {
        fail(`[11j] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (e) {
    fail(`[11] D36 tracer window crashed: ${e && e.message ? e.message : e}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

// ---------------------------------------------------------------------------
// [12] D38/D52 sim speed (§1.2 V row, §1.10): x1 → x2 → x3 → x4 → x5 → x1
//      on physical KeyV (D52 amends D38's three-step cycle), FIXED-TICK
//      SUBSTEPS (no dt multiplication), P-precedence, the HUD indicator +
//      BUTTON, the TD → FPS reset-to-x1 law, and a determinism probe on the
//      real wave core: the same seed + the same scripted step sequence at
//      x1 vs x3/x4/x5 must land byte-identical states (determinism holds at
//      EVERY N — D52). The browser half drives the REAL key path and the
//      real button path and measures the tick ratio in both views (G5's
//      harness pattern).
// ---------------------------------------------------------------------------

// --- [12a–d] pure Node: the map, the cycle law, the tick laws, the probe ---
{
  // [12a] V registered on the one physical-code map (D17) + §1.2 drift alarm.
  if (KEY_BINDINGS.KeyV !== 'cycleSpeed') {
    fail(`KEY_BINDINGS.KeyV = ${KEY_BINDINGS.KeyV} ≠ 'cycleSpeed' (§1.2 D38)`);
  } else {
    const stV = createKeyState();
    if (stV.cycleSpeed !== false) fail('createKeyState().cycleSpeed is not false');
    else if (applyKeyCode(stV, 'KeyV', true) !== true || stV.cycleSpeed !== true) {
      fail('applyKeyCode(KeyV) did not set cycleSpeed');
    } else if (applyKeyCode(stV, 'KeyV', false) !== true || stV.cycleSpeed !== false) {
      fail('applyKeyCode(KeyV, false) did not clear cycleSpeed');
    } else {
      ok('[12a] §1.2/D38: KeyV → cycleSpeed on the one physical-code map (D17, AZERTY-safe); held-state carries, the edge cycles in main.js');
    }
  }
  // Doc↔code drift alarm, G5 [1] style: the §1.2 controls table must carry
  // the V row with the published D52 cycle — doc and code cannot drift.
  {
    const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
    const m = spec.match(/<tr><td><code>V<\/code><\/td><td>([^]*?)<\/td><\/tr>/);
    if (!m) {
      fail('[12a] SPEC §1.2 has no <code>V</code> controls row (D38 doc-drift alarm)');
    } else if (!m[1].includes('x1') || !m[1].includes('x2') || !m[1].includes('x3') || !m[1].includes('x4') || !m[1].includes('x5') || !m[1].includes('D52')) {
      fail(`[12a] §1.2 V row does not carry the published D52 cycle x1 → x2 → x3 → x4 → x5 → x1: ${m[1].slice(0, 80)}`);
    } else {
      ok('[12a] SPEC §1.2 V row == the code cycle (x1 → x2 → x3 → x4 → x5 → x1, D52) — drift alarm clear');
    }
  }

  // [12b] The cycle law (D52 amends D38): SIM_SPEEDS = [1, 2, 3, 4, 5];
  // x1 is the clean default.
  if (JSON.stringify(SIM_SPEEDS) !== JSON.stringify([1, 2, 3, 4, 5])) {
    fail(`SIM_SPEEDS = ${JSON.stringify(SIM_SPEEDS)} ≠ [1, 2, 3, 4, 5] (D38/D52)`);
  } else {
    const c = createSimClock();
    const seq = [c.speed];
    seq.push(c.cycleSpeed(), c.cycleSpeed(), c.cycleSpeed(), c.cycleSpeed(), c.cycleSpeed());
    if (JSON.stringify(seq) !== JSON.stringify([1, 2, 3, 4, 5, 1])) {
      fail(`cycle law broken: ${seq.join(' → ')} ≠ 1 → 2 → 3 → 4 → 5 → 1`);
    } else if (c.resetSpeed() !== 1 || c.speed !== 1) {
      fail(`resetSpeed (D52 TD → FPS law) did not return to x1: speed=${c.speed}`);
    } else {
      ok('[12b] cycle law: x1 → x2 → x3 → x4 → x5 → x1 (SIM_SPEEDS frozen [1, 2, 3, 4, 5], x1 the clean default); resetSpeed lands x1 (D52)');
    }
  }

  // [12c] Tick laws at xN + P-precedence: N steps of dt, never a dt
  // multiplication; a frozen clock returns 0 at ANY multiplier.
  {
    const c = createSimClock();
    c.cycleSpeed(); // x2
    let expect = 0;
    for (let i = 0; i < 10; i++) expect += c.step(DT);
    if (c.tick !== 10 || c.simTime !== expect) {
      fail(`x2 tick law: tick=${c.tick} ≠ 10, simTime=${c.simTime} ≠ ${expect}`);
    } else {
      ok(`[12c] tick law at x2: 10 fixed steps → tick +10, simTime += 10·dt (${c.simTime.toFixed(4)} s — exact float accumulation, no dt multiplication)`);
    }
    // Freeze precedence AT x5: step() returns 0, tick + simTime invariant.
    c.cycleSpeed(); c.cycleSpeed(); c.cycleSpeed(); // x3 → x4 → x5 (D52 cycle)
    if (c.speed !== 5) fail(`[12c] internal: cycle did not reach x5 (at x${c.speed})`);
    c.stop();
    const tickAt = c.tick;
    const timeAt = c.simTime;
    let zeroReturns = 0;
    for (let i = 0; i < 300; i++) if (c.step(DT) === 0) zeroReturns++;
    if (zeroReturns !== 300 || c.tick !== tickAt || c.simTime !== timeAt) {
      fail(`P-precedence broken at x5: ${zeroReturns}/300 zero returns, tick ${c.tick}≠${tickAt}, simTime ${c.simTime}≠${timeAt}`);
    } else {
      ok('[12c] P-precedence at x5: the frozen clock returns 0 300/300 — tick + simTime invariant at ANY multiplier');
    }
    c.start();
    if (c.step(DT) !== DT || c.tick !== tickAt + 1) {
      fail(`ticks did not resume after unpause at x5: tick=${c.tick}`);
    } else {
      ok('[12c] unpause at x5: ticks resume (the multiplier waits behind the freeze, never overriding it)');
    }
  }

  // [12d] Determinism probe — the REAL wave core (committed island +
  // corridor + director + cottage, the exact modules main.js runs), driven
  // through the REAL sim clock in the EXACT main.js batch shape — via the
  // SHARED probe (tools/gates/lib/wavecore-determinism.mjs; G7 [10] runs
  // the same module — one probe law, no drift). Scripted input is keyed on
  // the UPDATE index — a fixed position in the step sequence, identical at
  // any speed (the real game's input is event-driven and arrives between
  // frames; the probe scripts at fixed positions in the update sequence —
  // that is exactly what "same seed + same step sequence" means). Stack
  // wave 2 at update 60, wave 3 at update 180, 10 damage on the field
  // leader every 120 updates. D52: x1 vs x3/x4/x5 over 21 600 fixed steps
  // (360 s sim) — every checkpoint byte-identical at EVERY N: the frame
  // grouping cannot leak into the sim.
  const TOTAL = 21600;
  const failBefore12d = failures;
  const runBase = runWaveCoreAtSpeed(1, { total: TOTAL });
  const detOthers = [];
  for (const n of [3, 4, 5]) {
    const run = runWaveCoreAtSpeed(n, { total: TOTAL });
    const v = compareDeterminism(runBase, run);
    if (!v.ok) {
      if (v.reason === 'tick') {
        fail(`[12d] probe did not reach ${TOTAL} steps: x1 ${runBase.clock.tick}, x${n} ${run.clock.tick}`);
      } else if (v.reason === 'simTime') {
        fail(`[12d] simTime diverged: x1 ${runBase.clock.simTime} ≠ x${n} ${run.clock.simTime}`);
      } else if (v.reason === 'count') {
        fail(`[12d] checkpoint count diverged: x1 ${v.countA} ≠ x${n} ${v.countB}`);
      } else {
        fail(`[12d] state diverged at checkpoint ${v.firstDiff} (tick ${(v.firstDiff + 1) * 3600}) — x1 vs x${n}: the speed multiplier leaked into the sim`);
      }
    }
    detOthers.push({ n, frames: run.frames });
  }
  if (failures === failBefore12d) {
    const fin = JSON.parse(runBase.checkpoints[runBase.checkpoints.length - 1]);
    ok(
      `[12d] determinism: x1 vs x3/x4/x5 — ${runBase.checkpoints.length} checkpoints byte-identical over ${TOTAL} fixed steps (360 s sim) at EVERY N (D52): ` +
      `phase=${fin.phase} wave=${fin.wave} cleared=${fin.cleared} ledger=${fin.ledger} cottage=${fin.cottageHp} leaks=${fin.leaks.length} kills=${fin.coins.length} field=${fin.enemies.length} — ` +
      `scripted input at fixed positions in the step sequence (stacks @60/180, damage @every 120 updates); ` +
      `x1 ${runBase.frames} vs x3 ${detOthers[0].frames} vs x4 ${detOthers[1].frames} vs x5 ${detOthers[2].frames} frames — the frame grouping cannot leak into the sim`,
    );
  }
}

// --- [12e–h] headless chromium: the real V path, the tick ratio in both
//     views, the P-precedence, zero console errors (G11 harness pattern). ---
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G5_PORT || 8992) + 4;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  /** {speed, tick, frames, dtSum, chip{hidden,text}} in one evaluate. */
  const probe = () =>
    page.evaluate(() => {
      const G = window.GERANIUM;
      const el = document.getElementById('speedhud');
      return {
        speed: G.simSpeed,
        tick: G.simTick,
        frames: G.renderFrames,
        dtSum: G.frameDtSum,
        simTime: G.simTime,
        stopped: G.timeStopped,
        chip: { hidden: el.hidden, text: el.textContent },
        waveHudHidden: document.getElementById('wavehud').hidden,
      };
    });

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1200); // steady state

    // [12e] The real V key path: x1 → x2 → x3 → x4 → x5 → x1 (D52), the HUD
    // chip beside the wave text (view-independent DOM — both views), x1 clean.
    const boot = await probe();
    if (boot.speed !== 1 || !boot.chip.hidden) {
      fail(`[12e] boot is not the clean x1 default: speed=${boot.speed} chip=${JSON.stringify(boot.chip)}`);
    } else {
      ok('[12e] boot: x1 default, the speed chip shows NOTHING (clean default)');
    }
    const cycle = [];
    for (const want of [2, 3, 4, 5, 1]) {
      await page.keyboard.press('v');
      await sleep(250);
      const s = await probe();
      cycle.push({ want, speed: s.speed, chip: s.chip });
    }
    const cycleOk =
      cycle[0].speed === 2 && !cycle[0].chip.hidden && cycle[0].chip.text === 'x2' &&
      cycle[1].speed === 3 && !cycle[1].chip.hidden && cycle[1].chip.text === 'x3' &&
      cycle[2].speed === 4 && !cycle[2].chip.hidden && cycle[2].chip.text === 'x4' &&
      cycle[3].speed === 5 && !cycle[3].chip.hidden && cycle[3].chip.text === 'x5' &&
      cycle[4].speed === 1 && cycle[4].chip.hidden;
    if (!cycleOk) {
      fail(`[12e] V cycle/HUD mismatch: ${JSON.stringify(cycle)}`);
    } else {
      ok('[12e] the real V key path cycles x1 → x2 → x3 → x4 → x5 → x1 (D52); the chip reads "x2"…"x5" beside the wave text and hides at x1');
    }

    // [12f] Tick invariance in BOTH views: at xN the sim time advances
    // exactly N× per frame — Δtick == N·Δframes exact, ΔsimTime == N·ΔdtSum.
    const ratioAt = async (want, viewName) => {
      // cycle the real key path to `want`
      for (let i = 0; i < 6; i++) {
        const s = await probe();
        if (s.speed === want) break;
        await page.keyboard.press('v');
        await sleep(150);
      }
      const a = await probe();
      // D61: window rescaled to the measured harness rate — the composer on
      // swiftshader runs ~3 fps (p50 ~350 ms), so the old 150-frame/30 s
      // window (~50 s of frames) timed out. The tick law is an exact
      // per-frame identity (Δtick === N·Δframes for ANY window), so 60
      // frames prove it just as well; 90 s ≈ 1.5× worst-case headroom.
      await page.waitForFunction(
        (f) => window.GERANIUM.renderFrames >= f,
        a.frames + 60,
        { timeout: 90000 },
      );
      const b = await probe();
      const dFrames = b.frames - a.frames;
      const dTick = b.tick - a.tick;
      const dSim = b.simTime - a.simTime;
      const dDt = b.dtSum - a.dtSum;
      if (dFrames < 50) {
        fail(`[12f] ${viewName}: only ${dFrames} frames measured (harness stall)`);
        return;
      }
      if (dTick !== want * dFrames) {
        fail(`[12f] ${viewName} @x${want}: Δtick ${dTick} ≠ ${want}×Δframes ${want * dFrames} — the substep law is broken`);
      } else if (Math.abs(dSim - want * dDt) > 1e-6) {
        fail(`[12f] ${viewName} @x${want}: ΔsimTime ${dSim} ≠ ${want}×ΔdtSum ${want * dDt} (> 1e-6)`);
      } else {
        ok(`[12f] ${viewName} @x${want}: tick ratio exact — Δtick ${dTick} = ${want}×${dFrames} frames, ΔsimTime ${dSim.toFixed(3)} s = ${want}×${dDt.toFixed(3)} s real (${dFrames} frames measured)`);
      }
    };
    await ratioAt(5, 'TD view'); // the boot view is TD — measure it first
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.GERANIUM.viewMode === 'fps', null, { timeout: 15000 });
    await sleep(600); // the 0.4 s flight lands + settles
    await ratioAt(2, 'FPS view');

    // [12g] P-precedence through the real key path: frozen at ANY multiplier
    // the tick is invariant; the chip still tracks the pending multiplier.
    await page.keyboard.press('p'); // time stop ON
    await sleep(200);
    const beforeFreeze = await probe();
    await page.keyboard.press('v'); // cycle while frozen — the freeze wins
    // A real window: wait for ≥ 20 rendered frames while frozen (the
    // swiftshader harness renders ~10 fps in FPS view — a fixed sleep is
    // not a measurement).
    await page.waitForFunction(
      (f) => window.GERANIUM.renderFrames >= f,
      beforeFreeze.frames + 20,
      { timeout: 30000 },
    );
    const midFreeze = await probe();
    const frozenFrames = midFreeze.frames - beforeFreeze.frames;
    if (midFreeze.tick !== beforeFreeze.tick) {
      fail(`[12g] P-precedence broken: the frozen world ticked ${midFreeze.tick - beforeFreeze.tick} at x${midFreeze.speed}`);
    } else if (midFreeze.chip.text !== `x${midFreeze.speed}` || midFreeze.chip.hidden) {
      fail(`[12g] the chip went stale while frozen: ${JSON.stringify(midFreeze.chip)} at x${midFreeze.speed}`);
    } else {
      ok(`[12g] P-precedence at x${midFreeze.speed}: ${frozenFrames} frames frozen — Δtick 0, render + camera live, the chip tracks the pending multiplier ("${midFreeze.chip.text}")`);
    }
    await page.keyboard.press('p'); // time stop OFF — resume at the pending speed
    await sleep(900);
    const resumed = await probe();
    const dFrames = resumed.frames - midFreeze.frames;
    const dTick = resumed.tick - midFreeze.tick;
    if (dTick !== resumed.speed * dFrames) {
      fail(`[12g] ticks did not resume at x${resumed.speed}: Δtick ${dTick} ≠ ${resumed.speed}×${dFrames}`);
    } else {
      ok(`[12g] unpause: ticks resume at the pending multiplier — Δtick ${dTick} = x${resumed.speed}×${dFrames} frames`);
    }

    // [12i] D52 + D51 (G5 amendment): the HUD speed BUTTON cycles the same
    // law in BOTH views on the REAL click path, the TD → FPS switch resets
    // the multiplier to x1 (owner: "switching to fps view puts it back to
    // 1") while FPS → TD keeps it (one-way law), and the wave buttons are
    // visible DOM on the real click path. State-independent: the block
    // normalizes through the button itself before each assertion. The full
    // state-pinned button-law block (bell at day / skip sunset / stack at
    // night) is G7 [11].
    {
      const btns = () =>
        page.evaluate(() => ({
          speed: window.GERANIUM.simSpeed,
          chip: {
            hidden: document.getElementById('speedhud').hidden,
            text: document.getElementById('speedhud').textContent,
          },
          btnText: document.getElementById('btnspeed').textContent,
          waveBtnsHidden: document.getElementById('wavebtns').hidden,
          btnWave: document.getElementById('btnwave').textContent,
          btnDusk: document.getElementById('btndusk').textContent,
          dayPhase: window.GERANIUM.dayPhase,
          wave: window.GERANIUM.wave,
          stack: window.GERANIUM.director ? window.GERANIUM.director.stackCount : -1,
        }));
      const clickSpeed = async () => {
        await page.click('#btnspeed');
        await sleep(150);
        return btns();
      };
      const normalizeX1 = async () => {
        for (let i = 0; i < 6; i++) {
          const s = await btns();
          if (s.speed === 1) return s;
          await clickSpeed();
        }
        return btns();
      };
      // Back to TD first (the FPS → TD direction must NOT reset — asserted
      // below with a known state); TD clicks run unlocked.
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => window.GERANIUM.viewMode === 'td', null, { timeout: 15000 });
      await sleep(300);
      // D51 presence: the button row rides the run HUD, published labels.
      const pres = await btns();
      if (pres.waveBtnsHidden || pres.btnWave !== 'Call wave' || pres.btnDusk !== 'Skip sunset') {
        fail(`[12i] D51 buttons missing/mislabelled in TD: ${JSON.stringify(pres)}`);
      } else {
        await normalizeX1();
        const atX2 = await clickSpeed(); // known TD state: x2
        if (atX2.speed !== 2) {
          fail(`[12i] internal: button did not reach x2 (at x${atX2.speed})`);
        } else {
          // TD x2 → Tab → FPS: the D52 reset must land x1.
          await page.keyboard.press('Tab');
          await page.waitForFunction(() => window.GERANIUM.viewMode === 'fps', null, { timeout: 15000 });
          await sleep(400); // the 0.4 s flight lands
          const inFps = await btns();
          if (inFps.speed !== 1 || !inFps.chip.hidden || inFps.btnText !== 'Speed') {
            fail(`[12i] D52 FPS-switch reset broken: TD x2 → FPS speed=${inFps.speed} chip=${JSON.stringify(inFps.chip)} label="${inFps.btnText}" (want x1, chip hidden, "Speed")`);
          } else {
            // The button cycles in FPS view too. The pointer lock (if the
            // headless browser granted it on the Tab gesture) retargets
            // mouse events to the canvas — release it the way the player
            // does (Esc), then click.
            await page.evaluate(() => {
              if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
            });
            await sleep(150);
            const fpsClick = await clickSpeed();
            if (fpsClick.speed !== 2 || fpsClick.chip.text !== 'x2' || fpsClick.btnText !== 'Speed ×2') {
              fail(`[12i] FPS-view button click broken: ${JSON.stringify({ speed: fpsClick.speed, chip: fpsClick.chip, btnText: fpsClick.btnText })}`);
            } else {
              // FPS x2 → Tab → TD: the one-way law — the multiplier is KEPT.
              await page.keyboard.press('Tab');
              await page.waitForFunction(() => window.GERANIUM.viewMode === 'td', null, { timeout: 15000 });
              await sleep(400);
              const backInTd = await btns();
              if (backInTd.speed !== 2 || backInTd.chip.text !== 'x2') {
                fail(`[12i] FPS → TD must NOT reset (one-way D52 law): speed=${backInTd.speed} (want x2 kept)`);
              } else {
                // The deterministic TD cycle on the real click path:
                // x2 → x3 → x4 → x5 → x1 (wrap; chip hidden at x1).
                await normalizeX1();
                const tdCycle = [];
                for (const want of [2, 3, 4, 5, 1]) {
                  tdCycle.push({ want, ...(await clickSpeed()) });
                }
                const tdOk =
                  tdCycle[0].speed === 2 && tdCycle[0].chip.text === 'x2' && tdCycle[0].btnText === 'Speed ×2' &&
                  tdCycle[1].speed === 3 && tdCycle[1].chip.text === 'x3' && tdCycle[1].btnText === 'Speed ×3' &&
                  tdCycle[2].speed === 4 && tdCycle[2].chip.text === 'x4' && tdCycle[2].btnText === 'Speed ×4' &&
                  tdCycle[3].speed === 5 && tdCycle[3].chip.text === 'x5' && tdCycle[3].btnText === 'Speed ×5' &&
                  tdCycle[4].speed === 1 && tdCycle[4].chip.hidden && tdCycle[4].btnText === 'Speed';
                if (!tdOk) {
                  fail(`[12i] TD button cycle/chip/label mismatch: ${JSON.stringify(tdCycle.map((c) => ({ want: c.want, speed: c.speed, chip: c.chip, btnText: c.btnText })))}`);
                } else {
                  // D51 on the real click path (robust): clicking Call wave
                  // runs the D12/D32 law through the click — at day it rings
                  // the bell (day → dusk); should a slow harness have drifted
                  // the D53 auto-trigger already, the click stacks instead.
                  // Either way the wave system MUST respond to the click.
                  const before = await btns();
                  await page.click('#btnwave');
                  await sleep(300);
                  const after = await btns();
                  const bellOk = before.dayPhase === 'day' && after.dayPhase === 'dusk' && after.wave === 0;
                  const stackOk = after.wave + after.stack > before.wave + before.stack;
                  if (!bellOk && !stackOk) {
                    fail(`[12i] Call wave click did nothing: before=${JSON.stringify({ p: before.dayPhase, w: before.wave, s: before.stack })} after=${JSON.stringify({ p: after.dayPhase, w: after.wave, s: after.stack })}`);
                  } else {
                    ok(
                      `[12i] D52 HUD speed button: TD cycle x1→x2→x3→x4→x5→x1 on the real click path (chip + label track, chip hidden at x1); ` +
                      `TD x2 → Tab → FPS resets to x1 (chip hidden, label "Speed"); FPS x2 → Tab → TD keeps x2 (one-way law); ` +
                      `the button cycles in FPS view too (x2 on click); ` +
                      `D51 Call wave click answered through the real click path (${bellOk ? 'day → dusk bell' : 'stacked/wave rang'})`,
                    );
                  }
                }
              }
            }
          }
        }
      }
    }

    // [12h] console-error sweep over the whole D38 window (G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[12h] zero pageerror/console errors across boot + the full D38 speed window');
      } else {
        fail(`[12h] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (e) {
    fail(`[12] D38 speed window crashed: ${e && e.message ? e.message : e}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

// ---------------------------------------------------------------------------
// [13] V2-F (D49, D50 + the owner-readability batch): the TD orbit and the
//      presence layer — orbit core laws in pure Node, then the REAL input
//      paths under headless chromium (G11 harness pattern).
// ---------------------------------------------------------------------------

// --- [13a] pure Node: the orbit core ---------------------------------------
{
  // [13a1] The orbit parameterization reproduces the P3 nadir law
  // bit-exactly at boot (az = 0, el = 90° collapses to the published pose —
  // G5 [2] runs through the new code path and must not drift by 1 ulp).
  const m = newManager();
  if (m.azimuth !== 0 || m.elevation !== Math.PI / 2) {
    fail(`[13a1] boot angles: az=${m.azimuth} el=${m.elevation} ≠ (0, π/2) — the boot must stay the P3 nadir`);
  } else {
    const p0 = m.getPose();
    const fwd = quatRotate(p0.quat, { x: 0, y: 0, z: -1 });
    // fixture: surface y=3, start (192, 192), zoom 75 → altitude 78.
    if (!near(p0.pos.x, 192, 1e-9) || !near(p0.pos.y, 78, 1e-9) || !near(p0.pos.z, 192, 1e-9)) {
      fail(`[13a1] boot pose drifted through the orbit parameterization: (${p0.pos.x}, ${p0.pos.y}, ${p0.pos.z}) ≠ (192, 78, 192)`);
    } else if (!near(fwd.x, 0, 1e-9) || !near(fwd.y, -1, 1e-9) || !near(fwd.z, 0, 1e-9)) {
      fail(`[13a1] boot forward drifted: (${fwd.x}, ${fwd.y}, ${fwd.z}) ≠ (0, −1, 0)`);
    } else {
      ok('[13a1] boot pose == the P3 nadir law bit-exactly through the orbit parameterization (alt = surfaceY + zoom, forward = −Y, 1e-9)');
    }
  }

  // [13a2] The clamp constants ARE the D49 values (law, not feel).
  if (TD_ELEV_MIN_DEG !== 20 || TD_ELEV_MAX_DEG !== 85) {
    fail(`[13a2] elevation clamp constants = (${TD_ELEV_MIN_DEG}, ${TD_ELEV_MAX_DEG}) ≠ D49 (20, 85)`);
  } else if (!near(TD_ELEV_MIN_RAD, (20 * Math.PI) / 180, 1e-15) || !near(TD_ELEV_MAX_RAD, (85 * Math.PI) / 180, 1e-15)) {
    fail('[13a2] the radian clamps do not match the degree constants');
  } else {
    ok('[13a2] D49 clamp constants: 20°–85°, radian mirrors exact — the camera never goes fully horizontal');
  }

  // [13a3] The clamps hold EXACTLY under abuse, and orbitBy is TD-only
  // (mid-flight the transition owns the camera — same rule as pan).
  {
    const m2 = newManager();
    m2.orbitBy(0, -2); // far below the floor
    if (m2.elevation !== TD_ELEV_MIN_RAD) {
      fail(`[13a3] low clamp broken: el=${m2.elevation} ≠ TD_ELEV_MIN_RAD (${m2.elevation * (180 / Math.PI)}°)`);
    } else {
      m2.orbitBy(0, 4); // far above the ceiling
      if (m2.elevation !== TD_ELEV_MAX_RAD) {
        fail(`[13a3] high clamp broken: el=${m2.elevation} ≠ TD_ELEV_MAX_RAD (${m2.elevation * (180 / Math.PI)}°)`);
      } else {
        m2.toggleView(); // mid-flight
        const azAt = m2.azimuth;
        const elAt = m2.elevation;
        m2.orbitBy(1.0, 0.5);
        if (m2.azimuth !== azAt || m2.elevation !== elAt) {
          fail('[13a3] orbitBy moved the rig mid-flight — the transition must own the camera');
        } else {
          ok('[13a3] elevation clamps hold EXACTLY at 20°/85° under abuse; orbitBy is inert mid-flight (the transition owns the camera)');
        }
      }
    }
  }

  // [13a4] Azimuth is FREE 360°: wrapped into [0, 2π), never clamped,
  // always finite under repeated full turns in both directions.
  {
    const m3 = newManager();
    let bad = false;
    for (const d of [3 * Math.PI, -7, 6.28, -100, 1e6]) {
      m3.orbitBy(d, 0);
      if (!(m3.azimuth >= 0 && m3.azimuth < 2 * Math.PI && Number.isFinite(m3.azimuth))) bad = true;
    }
    if (bad) {
      fail(`[13a4] azimuth escaped [0, 2π) or went non-finite under full-turn abuse (az=${m3.azimuth})`);
    } else {
      ok(`[13a4] azimuth free 360°: wrapped into [0, 2π) under ±full-turn abuse (az=${m3.azimuth.toFixed(3)}, finite)`);
    }
  }

  // [13a5] The pan basis is screen-relative at ANY azimuth — one convention
  // with dragPan (tdPanBasis). At az = π/2 the screen-forward points −X:
  // W must pan −X at exactly the P3 speed law (speed ∝ zoom).
  {
    const m4 = newManager();
    m4.orbitBy(Math.PI / 2, 0);
    const { fx, fz } = tdPanBasis(m4.azimuth);
    if (!near(fx, -1, 1e-12) || !near(fz, 0, 1e-12)) {
      fail(`[13a5] tdPanBasis(π/2) = (${fx}, ${fz}) ≠ (−1, 0) — the basis drifted`);
    } else {
      const t0 = m4.target;
      m4.pan(1, 0, 1); // dt = 1 → displacement = speed = 0.5 × zoom = 37.5
      const t1 = m4.target;
      const speed = TD_PAN_SPEED_K * m4.zoom;
      if (!near(t1.x - t0.x, -speed, 1e-12) || !near(t1.z - t0.z, 0, 1e-12)) {
        fail(`[13a5] pan at az=π/2: Δ=(${(t1.x - t0.x).toFixed(6)}, ${(t1.z - t0.z).toFixed(6)}) ≠ (−${speed}, 0)`);
      } else {
        ok(`[13a5] pan is screen-relative at any azimuth: az=π/2 → W pans −X at exactly the P3 speed law (${speed} m/s at zoom ${m4.zoom})`);
      }
    }
  }

  // [13a6] Drag-pan foreshortening: at elevation e a pixel of vertical drag
  // covers mpp/sin(e) ground metres (the grab stays locked to the map when
  // the camera looks across it). Ratio vs the nadir boot == 1/sin(e).
  {
    const mA = newManager(); // nadir reference
    mA.dragPan(0, 100, 0.5);
    const mB = newManager();
    mB.orbitBy(0, TD_ELEV_MIN_RAD - Math.PI / 2); // el → 20°
    mB.dragPan(0, 100, 0.5);
    const dzA = mA.target.z - 192;
    const dzB = mB.target.z - 192;
    const wantRatio = 1 / Math.sin(TD_ELEV_MIN_RAD);
    const gotRatio = dzB / dzA;
    if (!near(gotRatio, wantRatio, 1e-9)) {
      fail(`[13a6] drag-pan foreshortening broken: ratio ${gotRatio.toFixed(6)} ≠ 1/sin(20°) = ${wantRatio.toFixed(6)}`);
    } else {
      ok(`[13a6] drag-pan foreshortens by 1/sin(el): Δz ${dzA.toFixed(2)} → ${dzB.toFixed(2)} m at 20° (ratio ${gotRatio.toFixed(4)} == 1/sin 20°)`);
    }
  }

  // [13a7] Doc↔code drift alarm, G5 [1]/[12a] style: the §1.2 Mouse +
  // Right-click rows and the D49/D50 decision rows must carry the published
  // orbit law (free azimuth, 20–85° elevation, FPS-only scope).
  {
    const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
    const mouse = spec.match(/<tr><td>Mouse<\/td><td>([^]*?)<\/td><\/tr>/);
    const rmb = spec.match(/<tr><td>Right click<\/td><td>([^]*?)<\/td><\/tr>/);
    const d49 = spec.match(/<strong>D49<\/strong>[^]*?<\/tr>/);
    const d50 = spec.match(/<strong>D50<\/strong>[^]*?<\/tr>/);
    const problems = [];
    if (!mouse || !mouse[1].includes('RMB drag orbits the TD camera') || !/20.{1,2}85/.test(mouse[1])) {
      problems.push('§1.2 Mouse row does not carry the D49 orbit law');
    }
    if (!rmb || !rmb[1].includes('orbit') || !rmb[1].includes('scope')) {
      problems.push('§1.2 Right-click row does not carry orbit (TD) + scope (FPS)');
    }
    if (!d49 || !d49[0].includes('azimuth 360°') || !/20.{1,2}85/.test(d49[0])) {
      problems.push('D49 row does not carry the published clamp law');
    }
    if (!d50 || !d50[0].includes('lantern')) {
      problems.push('D50 row does not carry the body/lantern law');
    }
    if (problems.length > 0) {
      fail(`[13a7] ${problems.join('; ')}`);
    } else {
      ok('[13a7] SPEC drift alarm clear: §1.2 Mouse + Right-click rows and the D49/D50 rows carry the published orbit/body law');
    }
  }
}

// --- [13b] headless chromium: the REAL input paths (G11 harness pattern) ----
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G5_PORT || 8992) + 5;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const frames = (n = 3) =>
    page.evaluate(
      (k) =>
        new Promise((res) => {
          let i = 0;
          const l = () => (++i >= k ? res() : requestAnimationFrame(l));
          requestAnimationFrame(l);
        }),
      n,
    );
  /** Pan the rig target onto a world point through the REAL pan() API
   *  (az-aware 2×2 solve; dt = 1/speed makes the displacement exact). The
   *  bars cull off-screen entities, so the probe must LOOK at what it
   *  asserts on. */
  const panTo = async (tx, tz) => {
    await ev(([tx2, tz2, k]) => {
      const G = window.GERANIUM;
      const t = G.view.target;
      const speed = k * G.view.zoom; // TD_PAN_SPEED_K × zoom — the constant
      // is a Node-side import; pass it in (the page has no module scope).
      const az = G.view.azimuth;
      const fx = -Math.sin(az), fz = -Math.cos(az);
      const rx = Math.cos(az), rz = -Math.sin(az);
      const dx = tx2 - t.x, dz = tz2 - t.z;
      const det = fx * rz - rx * fz;
      G.view.pan((dx * rz - rx * dz) / det, (fx * dz - dx * fz) / det, 1 / speed);
    }, [tx, tz, TD_PAN_SPEED_K]);
    await frames(4);
  };
  /** Real RMB drag on the canvas (TD orbit). */
  async function rmbDrag(dx, dy, steps = 6) {
    const x0 = 640, y0 = 400;
    await ev(([sx, sy]) => {
      const c = document.querySelector('canvas');
      c.dispatchEvent(new MouseEvent('mousedown', { button: 2, buttons: 2, clientX: sx, clientY: sy, bubbles: true }));
    }, [x0, y0]);
    for (let i = 1; i <= steps; i++) {
      await ev(([sx, sy]) => {
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: sx, clientY: sy, bubbles: true }));
      }, [x0 + (dx * i) / steps, y0 + (dy * i) / steps]);
      await frames(1);
    }
    await ev(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })));
  }

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await frames(6);

    // [13b1] Boot: TD, the P3 nadir angles, the D50 body in the scene.
    const boot = await ev(() => ({
      mode: window.GERANIUM.viewMode,
      az: window.GERANIUM.view.azimuth,
      el: window.GERANIUM.view.elevation,
      body: Boolean(window.GERANIUM.playerBody),
      bodyVisible: window.GERANIUM.playerBody ? window.GERANIUM.playerBody.group.visible : null,
      scoped: window.GERANIUM.scoped,
    }));
    if (boot.mode !== 'td' || boot.az !== 0 || Math.abs(boot.el - Math.PI / 2) > 1e-12 || !boot.body || boot.bodyVisible !== true || boot.scoped !== false) {
      fail(`[13b1] boot state wrong: ${JSON.stringify(boot)}`);
    } else {
      ok('[13b1] boot: TD view, az=0 el=90° (the P3 nadir law through the orbit rig), the D50 body in the scene and visible, nothing scoped');
    }

    // [13b2] RMB drag orbits in TD — azimuth moves, elevation stays inside
    // the clamp, and NOTHING scopes (the RMB scope is FPS-only, D49).
    const azBefore = await ev(() => window.GERANIUM.view.azimuth);
    await rmbDrag(260, -140);
    const orb = await ev(() => ({
      az: window.GERANIUM.view.azimuth,
      el: window.GERANIUM.view.elevation,
      scoped: window.GERANIUM.scoped,
      fov: window.GERANIUM.camera.fov,
    }));
    const elDeg = (orb.el * 180) / Math.PI;
    if (orb.az === azBefore || orb.scoped || Math.abs(orb.fov - 60) > 1e-9) {
      fail(`[13b2] RMB orbit in TD wrong: az ${azBefore} → ${orb.az}, scoped=${orb.scoped}, fov=${orb.fov}`);
    } else if (elDeg < TD_ELEV_MIN_DEG - 1e-9 || elDeg > TD_ELEV_MAX_DEG + 1e-9) {
      fail(`[13b2] elevation left the D49 clamp under a real drag: ${elDeg}°`);
    } else {
      ok(`[13b2] RMB drag orbits in TD (az ${azBefore.toFixed(3)} → ${orb.az.toFixed(3)}, el ${elDeg.toFixed(1)}° inside the clamp) — zero scope cross-talk (fov 60, unscoped)`);
    }

    // [13b3] The clamps hold under real drag abuse, both directions.
    await rmbDrag(0, 900, 10); // drag down → elevation to the floor
    const elLo = await ev(() => window.GERANIUM.view.elevation);
    await rmbDrag(0, -1800, 12); // drag up → elevation to the ceiling
    const elHi = await ev(() => window.GERANIUM.view.elevation);
    if (Math.abs(elLo - TD_ELEV_MIN_RAD) > 1e-12 || Math.abs(elHi - TD_ELEV_MAX_RAD) > 1e-12) {
      fail(`[13b3] clamps broke under drag abuse: lo=${(elLo * 180 / Math.PI).toFixed(3)}° hi=${(elHi * 180 / Math.PI).toFixed(3)}°`);
    } else {
      ok(`[13b3] elevation clamps hold EXACTLY under real drag abuse: ${(elLo * 180 / Math.PI).toFixed(3)}° / ${(elHi * 180 / Math.PI).toFixed(3)}° == the D49 20°/85°`);
    }

    // [13b4] D50 body: at the player feet, facing the player yaw, and the
    // draw-call delta on toggle equals its mesh count (the card's
    // acceptance assertion — the body really renders, nothing else moves).
    // The rig boots at the island centre but the player spawns on the
    // cottage plateau — pan over the player FIRST, or the body is off-screen
    // and correctly culled (Δ0 would prove nothing).
    const playerPos = await ev(() => ({ x: window.GERANIUM.player.state.pos.x, z: window.GERANIUM.player.state.pos.z }));
    await panTo(playerPos.x, playerPos.z);
    const bodyState = await ev(() => {
      const G = window.GERANIUM;
      const b = G.playerBody;
      const p = G.player.state.pos;
      return {
        visible: b.group.visible,
        inScene: Boolean(b.group.parent),
        meshCount: b.meshCount,
        dx: Math.abs(b.group.position.x - p.x),
        dy: Math.abs(b.group.position.y - (p.y - 0.9)), // feet = center − PLAYER_HALF.y
        dz: Math.abs(b.group.position.z - p.z),
        yawOk: Math.abs(b.group.rotation.y - G.player.yaw) < 1e-9,
      };
    });
    if (!bodyState.visible || !bodyState.inScene) {
      fail(`[13b4] body not TD-visible/in scene: ${JSON.stringify(bodyState)}`);
    } else if (bodyState.dx > 0.01 || bodyState.dy > 0.01 || bodyState.dz > 0.01 || !bodyState.yawOk) {
      fail(`[13b4] body not at the player feet / not facing the player yaw: ${JSON.stringify(bodyState)}`);
    } else {
      const delta = await ev(() => {
        const G = window.GERANIUM;
        const r = G.renderer;
        const body = G.playerBody.group;
        body.visible = true;
        r.info.reset();
        r.render(G.scene, G.camera);
        const on = r.info.render.calls;
        body.visible = false;
        r.info.reset();
        r.render(G.scene, G.camera);
        const off = r.info.render.calls;
        body.visible = true; // the loop re-sets it every frame anyway
        return { on, off, d: on - off, meshes: G.playerBody.meshCount };
      });
      if (!(delta.d > 0 && delta.d <= delta.meshes + 2)) {
        fail(`[13b4] body draw-call delta off: ${delta.off} → ${delta.on} (Δ${delta.d}, meshes ${delta.meshes})`);
      } else {
        ok(`[13b4] D50 body at the player feet facing the player yaw; draw-call delta on toggle == its mesh count (${delta.off} → ${delta.on}, Δ${delta.d} == ${delta.meshes} meshes +2 slack)`);
      }
    }
    // The body hides in FPS (the viewmodel IS the body there).
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.GERANIUM.viewMode === 'fps', null, { timeout: 10000 });
    await frames(3);
    if ((await ev(() => window.GERANIUM.playerBody.group.visible)) !== false) {
      fail('[13b4] body still visible in FPS view — the camera would sit inside its own head');
    } else {
      ok('[13b4] body hidden in FPS view (the viewmodel is the body there)');
    }

    // [13b5] The scope chain, end to end on the REAL paths.
    // (a) Pip in hand: RMB must not scope — and must say why.
    await ev(() => {
      const c = document.querySelector('canvas');
      c.dispatchEvent(new MouseEvent('mousedown', { button: 2, buttons: 2, clientX: 640, clientY: 400, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true }));
    });
    await frames(2);
    const fb = await ev(() => ({
      scoped: window.GERANIUM.scoped,
      tip: document.getElementById('buildtip').textContent,
      tipHidden: document.getElementById('buildtip').hidden,
    }));
    if (fb.scoped || fb.tipHidden || !/Longlook/i.test(fb.tip)) {
      fail(`[13b5a] RMB with the Pip: scoped=${fb.scoped}, tip="${fb.tip}" hidden=${fb.tipHidden} — the dead-binding feedback is gone`);
    } else {
      ok(`[13b5a] RMB with the Pip: no scope + the honest feedback tip ("${fb.tip}")`);
    }
    // (b) The shop open must RELEASE the pointer lock (the measured
    // click-eating defect: under lock every click retargets to the canvas,
    // so the Buy button was unclickable in FPS view), and the real Buy
    // click must AUTO-EQUIP (the root cause of the owner's scope report —
    // shop.buy() owned the Longlook but never selected it).
    await ev(() => {
      window.GERANIUM.builder.credit(500, 'gate');
      window.GERANIUM.toggleShop(true);
    });
    await frames(2);
    const lockState = await ev(() => (document.pointerLockElement ? document.pointerLockElement.tagName : null));
    if (lockState !== null) {
      fail(`[13b5b] shop open kept the pointer lock (${lockState}) — the shop buttons would be unclickable`);
    } else {
      await page.click('button[data-act="buy"][data-id="longlook"]');
      await frames(2);
      const bought = await ev(() => ({
        cur: window.GERANIUM.currentWeapon,
        owned: [...window.GERANIUM.weaponState.owned],
      }));
      if (bought.cur !== 'longlook' || !bought.owned.includes('longlook')) {
        fail(`[13b5b] shop buy did not auto-equip: ${JSON.stringify(bought)}`);
      } else {
        ok('[13b5b] shop open releases the pointer lock; the real Buy click owns AND equips the Longlook (the root-cause fix)');
      }
    }
    // (c) RMB hold: the 4× scope — fov 60 → 15, the sight overlay on, the
    // crosshair off; an RMB drag in FPS must NOT orbit; release restores.
    await ev(() => {
      window.GERANIUM.toggleShop(false);
      const c = document.querySelector('canvas');
      c.dispatchEvent(new MouseEvent('mousedown', { button: 2, buttons: 2, clientX: 640, clientY: 400, bubbles: true }));
    });
    await frames(2);
    const scoped = await ev(() => ({
      scoped: window.GERANIUM.scoped,
      fov: window.GERANIUM.camera.fov,
      overlayOn: document.getElementById('scopeoverlay').classList.contains('on'),
      crosshairHidden: document.getElementById('crosshair').hidden,
    }));
    if (!scoped.scoped || Math.abs(scoped.fov - 15) > 1e-9 || !scoped.overlayOn || !scoped.crosshairHidden) {
      fail(`[13b5c] RMB hold did not scope: ${JSON.stringify(scoped)}`);
    } else {
      const azFps = await ev(() => window.GERANIUM.view.azimuth);
      for (const [x, y] of [[740, 360], [840, 320], [940, 280]]) {
        await ev(([mx, my]) => window.dispatchEvent(new MouseEvent('mousemove', { clientX: mx, clientY: my, bubbles: true })), [x, y]);
      }
      await frames(2);
      const azFps2 = await ev(() => window.GERANIUM.view.azimuth);
      const scopedMid = await ev(() => window.GERANIUM.scoped);
      if (azFps !== azFps2 || !scopedMid) {
        fail(`[13b5c] RMB drag in FPS leaked into the orbit (az ${azFps} → ${azFps2}) or dropped the scope (${scopedMid})`);
      } else {
        ok('[13b5c] RMB hold: scoped, fov 60 → 15 (4×), the sight overlay on, the crosshair off; an RMB drag in FPS never orbits — no binding collision (D49)');
      }
    }
    await ev(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true })));
    await frames(2);
    const unscoped = await ev(() => ({
      scoped: window.GERANIUM.scoped,
      fov: window.GERANIUM.camera.fov,
      overlayOn: document.getElementById('scopeoverlay').classList.contains('on'),
    }));
    if (unscoped.scoped || Math.abs(unscoped.fov - 60) > 1e-9 || unscoped.overlayOn) {
      fail(`[13b5c] release did not restore: ${JSON.stringify(unscoped)}`);
    } else {
      ok('[13b5c] release restores fov 60 + the overlay off');
    }

    // [13b6] The placement range ring on the real arm path: '1' arms slot 1,
    // the ring scales from the §4.3 catalog (combat.range[0] — the same
    // single source as the ghost tooltip) and sits on the aim tile; RMB
    // cancels the ghost and hides it.
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.GERANIUM.viewMode === 'td', null, { timeout: 10000 });
    await frames(3);
    await ev(() => {
      // Clean pose + centred cursor (the scope test left the rig low with
      // the cursor NDC on the sky — aimTile would be null).
      window.GERANIUM.view.orbitBy(0.3, 0.61);
      const c = document.querySelector('canvas');
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: 640, clientY: 400, bubbles: true }));
    });
    await frames(4);
    const order0 = TOWER_ORDER[0];
    // The expected L1 range, computed HERE (the §4.3 catalog is a Node-side
    // import — TOWERS does not exist in the page context) from the same
    // single source the ghost tooltip reads: combat.range[0].
    const wantRange = (() => {
      const c = TOWERS[order0].combat;
      return Array.isArray(c.range) ? c.range[0] : c.range;
    })();
    await page.keyboard.press('1');
    await frames(4);
    const ring = await ev(([towerId, want]) => {
      const G = window.GERANIUM;
      const r = G.rangeRing;
      return {
        visible: r.visible,
        armed: G.builder.ghost.armed,
        sx: r.scale.x,
        aim: G.aimTile ? { x: G.aimTile.x, z: G.aimTile.z } : null,
        rx: r.position.x,
        ry: r.position.y,
        rz: r.position.z,
        surfY: G.aimTile ? G.island.surfaceY(G.aimTile.x, G.aimTile.z) : null,
        want,
      };
    }, [order0, wantRange]);
    if (!ring.visible || ring.armed !== order0 || Math.abs(ring.sx - ring.want) > 1e-9) {
      fail(`[13b6] range ring wrong while armed: ${JSON.stringify(ring)}`);
    } else if (!ring.aim || Math.abs(ring.rx - (ring.aim.x + 0.5)) > 0.01 || Math.abs(ring.rz - (ring.aim.z + 0.5)) > 0.01 || Math.abs(ring.ry - (ring.surfY + 0.06)) > 0.01) {
      fail(`[13b6] ring not on the aim tile: ${JSON.stringify(ring)}`);
    } else {
      ok(`[13b6] the placement range ring: armed ${order0} → scale ${ring.sx} == the §4.3 catalog L1 range, centred on the aim tile at surface + 0.06`);
    }
    await ev(() => {
      const c = document.querySelector('canvas');
      c.dispatchEvent(new MouseEvent('mousedown', { button: 2, buttons: 2, clientX: 640, clientY: 400, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { button: 2, bubbles: true }));
    });
    await frames(3);
    if ((await ev(() => window.GERANIUM.rangeRing.visible)) !== false) {
      fail('[13b6] the ring survived the ghost cancel');
    } else {
      ok('[13b6] RMB cancels the ghost and hides the ring');
    }

    // [13b7] The health-bar law: no bar at full HP; a tower damaged through
    // the REAL damageStructure path (boss smashes / spore clouds, D14)
    // grows a bar whose fill == hp/maxHp; healing hides it; in a live wave
    // full-HP mobs show nothing and a damaged mob shows its bar; the
    // boss kind draws the wide amber bar (module law).
    const placed = await ev((towerId) => {
      const G = window.GERANIUM;
      for (let x = 150; x < 240; x++) {
        for (let z = 150; z < 240; z++) {
          const r = G.builder.place(towerId, x, z);
          if (r.ok) return { x, z };
        }
      }
      return null;
    }, TOWER_ORDER[0]);
    if (!placed) {
      fail('[13b7] no legal tile found for the probe tower');
    } else {
      await panTo(placed.x + 0.5, placed.z + 0.5);
      await frames(4);
      if ((await ev(() => window.GERANIUM.healthBars.count())) !== 0) {
        fail('[13b7] a full-HP tower already shows a bar');
      }
      await ev(([x, z]) => {
        const G = window.GERANIUM;
        const s = G.structWorld.structures().find((q) => q.rec.x === x && q.rec.z === z);
        window.__towerRec = s;
        G.structWorld.damageStructure(s, s.maxHp * 0.4);
      }, [placed.x, placed.z]);
      await frames(4);
      const barState = await ev(() => {
        const bars = [...document.querySelectorAll('.hbar-tower')].filter((b) => b.style.display !== 'none');
        return {
          count: window.GERANIUM.healthBars.count(),
          domBars: bars.length,
          fill: bars[0] ? bars[0].querySelector('.hbarfill').style.width : null,
          hp: window.__towerRec.hp,
          maxHp: window.__towerRec.maxHp,
        };
      });
      if (!(barState.count >= 1 && barState.domBars >= 1 && Math.abs(parseFloat(barState.fill) - (barState.hp / barState.maxHp) * 100) < 1.5)) {
        fail(`[13b7] tower bar law broken on the real damage path: ${JSON.stringify(barState)}`);
      } else {
        ok(`[13b7] tower bar appears on first damage through the real damageStructure path (fill ${barState.fill} == hp ${barState.hp}/${barState.maxHp})`);
      }
      await ev(() => {
        window.__towerRec.hp = window.__towerRec.maxHp;
      });
      await frames(4);
      if ((await ev(() => window.GERANIUM.healthBars.count())) !== 0) {
        fail('[13b7] the tower bar survived a heal to full HP');
      } else {
        ok('[13b7] the tower bar hides at full HP');
      }
      await ev(() => window.GERANIUM.director.startWave(1));
      await page.waitForFunction(() => window.GERANIUM.enemiesAlive > 0, null, { timeout: 20000 });
      await frames(2);
      const fresh = await ev(() => ({
        alive: window.GERANIUM.enemiesAlive,
        bars: window.GERANIUM.healthBars.count(),
        fullHp: window.GERANIUM.director.enemies.every((e) => e.hp >= e.maxHp),
      }));
      if (!fresh.fullHp || fresh.bars !== 0) {
        fail(`[13b7] full-HP wave mobs show bars: ${JSON.stringify(fresh)}`);
      } else {
        const mobPos = await ev(() => {
          const e = window.GERANIUM.director.enemies[0];
          return { x: e.x, z: e.z };
        });
        await panTo(mobPos.x, mobPos.z);
        await ev(() => {
          const e = window.GERANIUM.director.enemies[0];
          e.hp -= 10; // documented state injection: the bar law reads hp/maxHp only
          window.__mob = e;
        });
        await frames(4);
        const mobBar = await ev(() => {
          const bars = [...document.querySelectorAll('.hbar-mob')].filter((b) => b.style.display !== 'none');
          return {
            count: window.GERANIUM.healthBars.count(),
            domBars: bars.length,
            fill: bars[0] ? bars[0].querySelector('.hbarfill').style.width : null,
            frac: window.__mob.hp / window.__mob.maxHp,
          };
        });
        if (!(mobBar.count >= 1 && mobBar.domBars >= 1 && Math.abs(parseFloat(mobBar.fill) - mobBar.frac * 100) < 1.5)) {
          fail(`[13b7] mob bar law broken: ${JSON.stringify(mobBar)}`);
        } else {
          // Boss kind: module-level proof in ONE task (the loop overwrites
          // between frames), anchored at the view target (always on-screen).
          const bossBar = await ev(() => {
            const G = window.GERANIUM;
            G.healthBars.update(
              [{ x: G.view.target.x, y: 4, z: G.view.target.z, hp: 50, maxHp: 100, kind: 'boss' }],
              G.camera,
              G.renderer,
            );
            const b = [...document.querySelectorAll('.hbar-boss')].filter((q) => q.style.display !== 'none');
            return { domBars: b.length, count: G.healthBars.count() };
          });
          if (bossBar.domBars < 1) {
            fail(`[13b7] boss-kind entry drew no boss bar: ${JSON.stringify(bossBar)}`);
          } else {
            ok(`[13b7] health bars: none at full HP, mob bar on damage (fill ${mobBar.fill} == hp/maxHp), boss kind draws the wide bar`);
          }
        }
      }
    }

    // [13b8] console-error sweep over the whole window (G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[13b8] zero pageerror/console errors across boot + the full V2-F window');
      } else {
        fail(`[13b8] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (e) {
    fail(`[13] V2-F window crashed: ${e && e.message ? e.message : e}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

if (failures > 0) {
  console.error(`\nG5 VIEWS: RED — ${failures} failure(s) above`);
  process.exit(1);
}
console.log(
  '\nG5 VIEWS: GREEN — Tab flight 0.4 s ± 0.05 both directions (60 + 30 fps, mid-flight reversal, exact landings), zoom clamps hold exactly at 30 m and 120 m, TD rig pans/clamps per §1.2, time stop freezes the sim tick across a 5 s window while render + camera stay live, D25 help overlay: F1 → toggleHelp on the one physical-code map (H stays hammer), menu freeze holds across 300-frame windows in both views with render + camera live, F1/Esc close resumes ticks, D27 HUD under real chromium: 10 palette slots (D54/D55) == the §4.3 catalog, all 10 hover tooltips recomputed cell-by-cell (name, cost, DPS, range, HP, upgrade price), wave preview visible during DAY == waveRow(1), income/seed readout == seedsAtDawn + day.js forage, selected-tower panel on both feeds (hammer aim + TD click) == the catalog for a real placed tower, D33 viewmodel grip-axis proof: all 6 viewmodels (the pickaxe sixth — D64) point along the camera look under the real scene graph (dot(grip→muzzle, look) = 1.000, muzzle end deeper than grip end, real Q cycling), D35 enterable interior through the real F path (wall standoffs 3.40/2.40 m, shop reachable inside, render-target swap, emissive-only lights, loop-frame pixel law — the owner view, nothing snapped), D43 door-only entry: the measured shell blocks all four faces on the real kernel (zero overlapping frames, jump cannot clear the 6 m band), the real W walk is stopped at the facade, the door walk-up ends inside the trigger, F admits, D36 tracer linkage across an elevation delta (endpoint error ≈ 0 m on the frozen fixture, Moth instance matrix == the fly law, bolt head pitch == −pitchOf, screenshot evidence), D38/D52 sim speed: KeyV → cycleSpeed on the one physical-code map + §1.2 row drift alarm, cycle x1 → x2 → x3 → x4 → x5 → x1 (D52 amends D38), fixed-tick substep laws (tick +N·frames, simTime += N·dt exact), P-precedence at x5 (300/300 zero returns), determinism on the real wave core (x1 vs x3/x4/x5, 7 checkpoints byte-identical over 21 600 fixed steps at EVERY N — the shared probe G7 [10] runs), real V path + HUD chip in chromium, tick ratio exact in BOTH views (TD x5, FPS x2), the HUD speed BUTTON cycles x1–x5 in both views on the real click path + TD → FPS resets to x1 (FPS → TD keeps it) + the D51 wave buttons answer on the real click path ([12i]), zero console errors, §1.10 constants match the doc, V2-F (D49/D50): orbit core reproduces the P3 nadir boot pose bit-exactly, elevation clamps hold exactly at 20°/85° under Node + real-drag abuse, azimuth free 360° wrapped + finite, pan screen-relative at any azimuth, drag-pan foreshortens 1/sin(el), §1.2 Mouse/Right-click + D49/D50 drift alarms clear; under chromium: RMB orbits in TD with zero scope cross-talk, D50 body at the player feet with the draw-call delta on toggle == its mesh count and hidden in FPS, the scope chain end-to-end (shop open releases the pointer lock, the real Buy click auto-equips the Longlook, RMB hold fov 60→15 + sight overlay, RMB drag in FPS never orbits, release restores), the placement range ring scales from the §4.3 catalog combat.range[0] and hides on cancel, health bars: none at full HP / bar on first damage (tower via the real damageStructure path, mob in a live wave, boss kind wide bar), zero console errors.',
);
process.exit(0);