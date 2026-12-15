#!/usr/bin/env node
// G14 — night-lighting law gate (SPEC §3.1, V2-E: D47/D48/D61).
//
//   node tools/gates/g14_lighting.mjs   (exit 0 = green)
//
// The v2 night-lighting law, one check per clause of the §3.1 G14 row:
//   [14a] bloom stack state + AA: the D61 post stack is present with the
//        pass chain RenderPass → UnrealBloomPass → OutputPass, the shipped
//        default matches BLOOM_ENABLED, and MSAA is EFFECTIVE — the renderer
//        keeps antialias:true AND the composer runs on a multisampled target
//        (the renderer-level AA only covers the default framebuffer; without
//        the target's samples the post chain would ship jaggies). SMAA is
//        NOT added (D61: only if owner-visible jaggies remain — the owner
//        reviews the night screenshots; the residual edge aliasing in them
//        is shadow-map resolution, which neither MSAA nor SMAA smooths).
//   [14b] the player lantern (D47): a REAL PointLight, night-only, counted
//        in the census (day: 0 night lights; full night: exactly 1 — the
//        lantern with zero beacons), tracking the player at the published
//        height, with the published colour/distance/intensity.
//   [14c] the census reaches the measured budget (D47): 12 Amber Beacons
//        placed through the REAL place API + the lantern = 13 =
//        NIGHT_LIGHT_BUDGET (the measured census; the spec proposed 16
//        pending measurement — the measured number wins, §4.1). The harness
//        waits loop frames for structWorld.sync → atmos pool pickup (the
//        pool assigns on the frame after placement — a same-evaluate read
//        is stale by construction).
//   [14d] D48 readability: a full-night frame carries (almost) no pure-black
//        pixels — §1.3/§4.9 "nothing is pure black". Law: pure-black (all
//        channels 0) ≤ BLACK_PCT of the frame (the day-seam stray-pixel
//        tolerance; the measured night frames carry ZERO).
//   [14e] the lantern does its job (D47 A/B pixel proof): the ground around
//        the player is measurably brighter with the lantern on than off —
//        the harness toggle (atmos.setLantern) is the A/B mechanism, the
//        same harness-surface pattern as G10's rearmStress.
//   [14f] bloom on the emissives (D61 A/B pixel proof): the same frame with
//        the stack on gains glow energy over the stack off — brighter mean,
//        a halo footprint of brightened pixels, and ZERO darkened pixels
//        (bloom adds light, it never subtracts).
//   [14g] published values pinned (drift alarm): moon 0.34 (D47), hemi floor
//        0.45 (D48), the lantern + bloom constants — owner tuning moves
//        constants.js + this gate + the spec together (same-commit rule).
//
// Owner evidence ships with the card, not the gate: the night screenshots
// live in docs/renders/v2e/ (tools/render-night-v2e.mjs) and ride the card
// as kanban attachments — the gate proves the laws behind them.
//
// Harness: the gates' own pattern (python3 http.server + playwright chromium
// swiftshader — a law gate, not the perf contract; G10 owns RADV/Vulkan).
// Env: GATE_PORT (default 8995).

import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import * as C from '../../src/constants.js';

const PORT = Number(process.env.GATE_PORT || 8995);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- published values (D47/D48/D61 — the card's proposal set; owner tuning
//     moves these three places together: constants.js, this gate, SPEC.html)
const PUB_MOON_I = 0.34; // PAL_NIGHT.sunI — the moon bump (D47)
const PUB_HEMI_I = 0.45; // PAL_NIGHT.hemiI — the ambient floor raise (D48)
const PUB_BUDGET = 13; // the measured census: 12 pool + 1 lantern (D47)
const PUB_BUDGET_TOL = 0; // exact — the census is a structural number

// --- pixel-law margins (measured on the V2-E runs; ~3× headroom) -----------
const BLACK_PCT = 0.01; // pure-black pixels ≤ 0.01% of the frame (measured: 0 night / 1 day-seam stray)
const NIGHT_MIN_DISTINCT = 10; // blank-frame guard (the render tool's night guard, same values)
const NIGHT_MIN_MEAN_LUM = 3;
const LANTERN_AB_MARGIN = 3.0; // ground mean-lum gain, lantern on vs off (measured +4.52/+4.53 across runs)
const BLOOM_AB_MIN_GAIN = 0.4; // whole-frame mean-lum gain, bloom on vs off (measured +0.83 at the shipped params — the glow is LOCALIZED, the halo footprint is the strong signal)
const BLOOM_AB_MIN_HALO_PX = 5000; // pixels brightened > 8/255 by the stack (measured 28.5k–38.5k; a quiet-weakening regression trips this)
// V3-A: the two frames of the A/B take DIFFERENT resolve paths (bloom off =
// direct render with the renderer's AA; bloom on = the composer's 4× MSAA
// target), so a handful of thin high-contrast EDGE pixels can resolve a few
// levels apart and read as "darkened" while the stack is strictly additive in
// energy (mean always rises). Tolerance = 0.01 % of the frame (≤ 66 px at
// 1024×640); the mean-additive assertion below is the real law.
const BLOOM_AB_MAX_DARKENED_PX = 66;

const failures = [];
const ok = (m, x) => console.log(`ok   ${m}${x ? `  ${x}` : ''}`);
const info = (m, x) => console.log(`info ${m}${x ? `  ${x}` : ''}`);
const bad = (m, x) => { console.log(`FAIL ${m}  ${x ?? ''}`); failures.push(m); };
const check = (cond, m, x) => (cond ? ok(m, x) : bad(m, x));

// Budget constants sanity (the gate's own inputs).
if (!(C.NIGHT_LIGHT_BUDGET > 0 && C.LANTERN_INTENSITY > 0 && C.BLOOM_THRESHOLD >= 0 && C.BLOOM_MSAA_SAMPLES >= 1)) {
  console.error('g14: constants.js night-lighting/bloom constants missing/invalid');
  process.exit(1);
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
  { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) break; } catch {}
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(`console: ${m.text()}`); });

/** Render through the loop's EXACT path and read the frame back in ONE task
 *  (the drawing buffer dies after compositing — renderSceneNow + readback
 *  must share the task; renderSceneNow is the composer-aware loop path). */
const FRAME_STATS = `(() => {
  const G = window.GERANIUM;
  G.renderSceneNow();
  const canvas = G.renderer.domElement;
  const c2 = document.createElement('canvas');
  c2.width = canvas.width; c2.height = canvas.height;
  const ctx = c2.getContext('2d');
  ctx.drawImage(canvas, 0, 0);
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const colors = new Set();
  let lum = 0, black = 0, minChan = 255;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
    lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 0) black++;
    minChan = Math.min(minChan, d[i], d[i + 1], d[i + 2]);
  }
  return { distinct: colors.size, meanLum: lum / n, black, blackPct: 100 * black / n, minChan };
})()`;

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.atmos && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 },
  );
  await sleep(2500); // steady state

  // ------------------------------------------------- [14a] stack + AA state
  const bloom0 = await page.evaluate(() => window.GERANIUM.bloom);
  check(bloom0.shippingDefault === C.BLOOM_ENABLED,
    '[14a] bloom shipped default == BLOOM_ENABLED',
    `${bloom0.shippingDefault} == ${C.BLOOM_ENABLED}`);
  if (C.BLOOM_ENABLED) {
    check(bloom0.stack && bloom0.enabled, '[14a] bloom stack present + enabled (D61)');
    check(JSON.stringify(bloom0.passes) === JSON.stringify(['RenderPass', 'UnrealBloomPass', 'OutputPass']),
      '[14a] pass chain RenderPass → UnrealBloomPass → OutputPass', bloom0.passes.join(' → '));
  } else {
    info('[14a] BLOOM_ENABLED=false — the auto-disable state ships (D61 budget-break law); stack checks skipped');
  }
  check(bloom0.rendererAA === true, '[14a] MSAA on at the renderer level (antialias:true)');
  check(bloom0.msaaSamples >= 1,
    '[14a] MSAA survives the post chain — composer target multisampled (D61 AA verify)',
    `samples=${bloom0.msaaSamples} (BLOOM_MSAA_SAMPLES=${C.BLOOM_MSAA_SAMPLES})`);
  check(bloom0.strength === C.BLOOM_STRENGTH && bloom0.radius === C.BLOOM_RADIUS && bloom0.threshold === C.BLOOM_THRESHOLD,
    '[14g] bloom params == published constants',
    `s=${bloom0.strength} r=${bloom0.radius} t=${bloom0.threshold}`);

  // ------------------------------------------------- [14b] day: lantern off
  const dayA = await page.evaluate(() => window.GERANIUM.atmos);
  check(dayA.nightLights === 0, '[14b] day: 0 night lights (lantern night-only, §3.3)');
  check(dayA.lantern.visible === false, '[14b] day: lantern hidden');
  const dayFrame = await page.evaluate(FRAME_STATS);
  check(dayFrame.distinct >= 40 && dayFrame.meanLum > 40,
    '[14a] day frame renders through the stack (no wash/blank)',
    `distinct=${dayFrame.distinct} meanLum=${dayFrame.meanLum.toFixed(1)}`);

  // ------------------------------------------------- night: real bell + dusk skip
  await page.evaluate(() => window.GERANIUM.dayCycle.ringBell());
  await sleep(500);
  await page.evaluate(() => window.GERANIUM.dayCycle.update(61, null)); // G10's real-path skip
  let night = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    night = await page.evaluate(() => window.GERANIUM.atmos);
    if (night.daylight < 0.02) break;
  }
  check(night && night.daylight < 0.02, '[14b] night reached through the real day-cycle path',
    night ? `daylight=${night.daylight.toFixed(3)} phase=${night.phase}` : 'no atmos probe');

  // Palette convergence — cur lerps toward PAL_NIGHT (k = dt·2.5); headless
  // frames are slow, so wait the blend out before pinning the published values.
  let converged = true;
  try {
    await page.waitForFunction(
      ([m, h]) => Math.abs(window.GERANIUM.atmos.moonIntensity - m) < 0.015
        && Math.abs(window.GERANIUM.atmos.hemiIntensity - h) < 0.015,
      [PUB_MOON_I, PUB_HEMI_I], { timeout: 30000 },
    );
  } catch { converged = false; }
  night = await page.evaluate(() => window.GERANIUM.atmos);
  check(converged && Math.abs(night.moonIntensity - PUB_MOON_I) < 0.015,
    `[14g] moon intensity pinned at full night == ${PUB_MOON_I} (D47 bump, published)`,
    `moonI=${night.moonIntensity.toFixed(3)}`);
  check(converged && Math.abs(night.hemiIntensity - PUB_HEMI_I) < 0.015,
    `[14g] hemisphere floor pinned at full night == ${PUB_HEMI_I} (D48 raise, published)`,
    `hemiI=${night.hemiIntensity.toFixed(3)}`);

  // ------------------------------------------------- [14b] lantern laws
  check(night.nightLights === 1,
    '[14b] full night, zero beacons: census == 1 — the lantern IS counted (D47)',
    `nightLights=${night.nightLights}`);
  const L = night.lantern;
  check(L.isPointLight === true, '[14b] the lantern is a REAL PointLight (owner: real light over ambient-only)');
  check(L.visible === true && Math.abs(L.intensity - C.LANTERN_INTENSITY) < 0.05,
    '[14b] lantern lit at full night with the published intensity',
    `visible=${L.visible} intensity=${L.intensity.toFixed(2)} (LANTERN_INTENSITY=${C.LANTERN_INTENSITY})`);
  check(L.color === '#ffb347' && L.distance === C.LANTERN_DISTANCE,
    '[14b] lantern amber (D20 §4.9) + published distance',
    `${L.color} d=${L.distance}`);
  const pp = await page.evaluate(() => { const p = window.GERANIUM.player.state.pos; return { x: p.x, y: p.y, z: p.z }; });
  check(Math.abs(L.x - pp.x) < 0.05 && Math.abs(L.z - pp.z) < 0.05 && Math.abs(L.y - (pp.y + C.LANTERN_HEIGHT)) < 0.05,
    '[14b] lantern tracks the player at the published height',
    `lantern=(${L.x.toFixed(2)},${L.y.toFixed(2)},${L.z.toFixed(2)}) player=(${pp.x.toFixed(2)},${(pp.y + C.LANTERN_HEIGHT).toFixed(2)},${pp.z.toFixed(2)})`);

  // ------------------------------------------------- [14c] toggle + census to the cap
  // V3-F (load-proofing): the toggle read must not land inside a frame gap.
  // The lantern's visibility is written by atmos.update, which runs inside
  // the render loop — under desktop load swiftshader can stall the loop for
  // 600 ms+ (the [14c] flake V2-J flagged at the HEAD baseline: a fixed
  // sleep reads a stale census whenever the stall swallows the window).
  // Waiting for the frame counter to advance bounds the read to "at least
  // one atmos.update ran since the toggle" — the assertion is unchanged,
  // only the timing stops being wall-clock luck.
  const waitForFrame = async (budgetMs = 5000) => {
    const f0 = await page.evaluate(() => window.GERANIUM.renderer.info.render.frame);
    const t0 = Date.now();
    while (Date.now() - t0 < budgetMs) {
      await sleep(50);
      const f1 = await page.evaluate(() => window.GERANIUM.renderer.info.render.frame);
      if (f1 > f0) return true;
    }
    return false;
  };
  await page.evaluate(() => window.GERANIUM.atmos.setLantern(false));
  const offFrameAdvanced = await waitForFrame();
  const offLights = await page.evaluate(() => window.GERANIUM.atmos.nightLights);
  await page.evaluate(() => window.GERANIUM.atmos.setLantern(true));
  const onFrameAdvanced = await waitForFrame();
  const onLights = await page.evaluate(() => window.GERANIUM.atmos.nightLights);
  check(offLights === 0 && onLights === 1, '[14c] harness lantern toggle: census 1 → 0 → 1',
    `off=${offLights} on=${onLights} (frames advanced: off=${offFrameAdvanced} on=${onFrameAdvanced})`);

  const placed = await page.evaluate(() => {
    const G = window.GERANIUM;
    G.builder.credit(100000, 'g14:census'); // test funds — the ledger stays conserved
    const cot = G.island.meta.cottage;
    let n = 0;
    outer:
    for (let r = 0; r <= 40; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const res = G.builder.place('amber_beacon', Math.floor(cot.x) + dx, Math.floor(cot.z) + dz);
          if (res.ok) { n++; if (n >= 12) break outer; }
        }
      }
    }
    return n;
  });
  check(placed === 12, '[14c] 12 Amber Beacons placed through the real place API', `${placed}/12`);
  // The pool assigns on the frame AFTER placement (structWorld.sync →
  // atmos.update) — wait the law, never a same-evaluate read.
  let census = 0;
  try {
    await page.waitForFunction(() => window.GERANIUM.atmos.nightLights >= 13, null, { timeout: 30000 });
  } catch { /* fall through to the check below with the settled value */ }
  census = await page.evaluate(() => window.GERANIUM.atmos.nightLights);
  check(census === PUB_BUDGET && Math.abs(C.NIGHT_LIGHT_BUDGET - PUB_BUDGET) <= PUB_BUDGET_TOL,
    `[14c] census reaches the measured budget ${PUB_BUDGET} (12 pool + 1 lantern) == NIGHT_LIGHT_BUDGET (D47)`,
    `measured=${census} constant=${C.NIGHT_LIGHT_BUDGET}`);

  // ------------------------------------------------- ground pose for the A/B proofs
  // Eye ~2.2 m up, 7 m back from the player along the door normal, looking at
  // the player's feet — the lantern pool fills the frame centre (the same
  // pose tools/render-night-v2e.mjs shoots for the owner).
  const geo = await page.evaluate(() => {
    const G = window.GERANIUM;
    const cot = G.island.meta.cottage;
    const p = G.player.state.pos;
    const yaw = cot.doorYaw;
    const dirX = Math.sin(yaw), dirZ = Math.cos(yaw);
    const sy = G.island.surfaceY(Math.floor(p.x), Math.floor(p.z));
    const V3 = G.camera.position.constructor;
    const M4 = G.camera.matrixWorld.constructor;
    const Q = G.camera.quaternion.constructor;
    // V3-A: the pose keeps the lantern pool in the frame but turns the view
    // onto the nearest YARD LANTERN anchor (an emissive carrier, D46) instead
    // of the doorstep alone — the bloom A/B needs emissive pixels in frame, and
    // after the map rework the door faces east (an empty-wall view measured
    // 337 halo px). The lantern pool still fills the lower frame.
    // V3-A: the door now faces EAST (the path arrives due west), so the old
    // "7 m back along the door normal" put the camera INSIDE the cottage shell
    // (a lit wall, zero emissives → a 0 px bloom A/B). Step OUT along the door
    // normal instead: the camera stands on the path side of the doorstep,
    // looking in at the yard.
    const eye = new V3(p.x + dirX * 8 + 2, sy + 2.6, p.z + dirZ * 8 + 2);
    // …and the nearest anchor to the EYE, so the cottage shell can never sit
    // between the camera and its emissive target.
    let yard = null;
    let yd = Infinity;
    for (const a of G.island.meta.lanterns.anchors) {
      const d = Math.hypot(a.x - eye.x, a.z - eye.z);
      if (d < yd) {
        yd = d;
        yard = a;
      }
    }
    const tgtY = yard ? G.island.surfaceY(yard.x, yard.z) + 1.2 : sy;
    const m = new M4();
    m.lookAt(eye, new V3(yard ? yard.x : p.x, tgtY, yard ? yard.z : p.z), new V3(0, 1, 0));
    const q = new Q();
    q.setFromRotationMatrix(m);
    const vm = G.view;
    if (!vm.__origGetPose) vm.__origGetPose = vm.getPose.bind(vm);
    vm.getPose = () => ({ pos: { x: eye.x, y: eye.y, z: eye.z }, quat: [q.x, q.y, q.z, q.w] });
    return { eye: [eye.x, eye.y, eye.z], yard, tgt: [yard ? yard.x : p.x, tgtY, yard ? yard.z : p.z], yd };
  });
  await sleep(900); // the loop applies the pose override

  // ------------------------------------------------- [14e] lantern A/B pixel proof
  // The toggle must ride a frame before the read (atmos.update applies it).
  await page.evaluate(() => window.GERANIUM.atmos.setLantern(false));
  await sleep(600);
  const fOff = await page.evaluate(FRAME_STATS);
  await page.evaluate(() => window.GERANIUM.atmos.setLantern(true));
  await sleep(600);
  const fOn = await page.evaluate(FRAME_STATS);
  const lanternGain = fOn.meanLum - fOff.meanLum;
  check(fOn.blackPct <= BLACK_PCT,
    `[14d] nothing is pure black at night — pure-black ≤ ${BLACK_PCT}% (§1.3/§4.9, D48)`,
    `black=${fOn.black} (${fOn.blackPct.toFixed(4)}%) minChan=${fOn.minChan}`);
  check(fOn.distinct >= NIGHT_MIN_DISTINCT && fOn.meanLum >= NIGHT_MIN_MEAN_LUM,
    '[14d] night frame is not blank (render-tool night guard)',
    `distinct=${fOn.distinct} meanLum=${fOn.meanLum.toFixed(1)}`);
  check(lanternGain >= LANTERN_AB_MARGIN,
    `[14e] lantern A/B: ground around the player brighter with the lantern on (D47 does its job)`,
    `gain=+${lanternGain.toFixed(2)} mean-lum (on=${fOn.meanLum.toFixed(1)} off=${fOff.meanLum.toFixed(1)}) ≥ ${LANTERN_AB_MARGIN}`);

  // ------------------------------------------------- [14f] bloom A/B pixel proof
  // Both frames render in ONE task (the buffer dies after compositing) and
  // the per-pixel delta is computed in-page — no frame transfer. The bloom
  // toggle is synchronous for renderSceneNow (it reads bloomEnabled direct);
  // the lantern stays on in both frames (clean A/B — only the stack differs).
  const bloomDelta = await page.evaluate(() => {
    const G = window.GERANIUM;
    const grab = () => {
      G.renderSceneNow();
      const canvas = G.renderer.domElement;
      const c2 = document.createElement('canvas');
      c2.width = canvas.width; c2.height = canvas.height;
      const ctx = c2.getContext('2d');
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    G.setBloomEnabled(false);
    const a = grab();
    G.setBloomEnabled(true);
    const b = grab();
    G.setBloomEnabled(G.bloom.shippingDefault); // restore the shipped state
    let brighter = 0, darker = 0, sumA = 0, sumB = 0;
    const n = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
      const la = lum(a, i), lb = lum(b, i);
      sumA += la; sumB += lb;
      const d = lb - la;
      if (d > 8) brighter++;
      if (d < -8) darker++;
    }
    return { brighter, darker, meanOff: sumA / n, meanOn: sumB / n };
  });
  check(bloomDelta.meanOn - bloomDelta.meanOff >= BLOOM_AB_MIN_GAIN,
    '[14f] bloom A/B: the stack adds glow energy (D61)',
    `gain=+${(bloomDelta.meanOn - bloomDelta.meanOff).toFixed(2)} mean-lum ≥ ${BLOOM_AB_MIN_GAIN}`);
  check(bloomDelta.brighter >= BLOOM_AB_MIN_HALO_PX,
    '[14f] bloom halo footprint: emissives glow (pixels brightened > 8/255)',
    `${bloomDelta.brighter} px ≥ ${BLOOM_AB_MIN_HALO_PX}`);
  check(bloomDelta.darker <= BLOOM_AB_MAX_DARKENED_PX,
    '[14f] bloom never darkens (additive law)',
    `${bloomDelta.darker} px darkened ≤ ${BLOOM_AB_MAX_DARKENED_PX} (edge-resolve tolerance; mean gain +${(bloomDelta.meanOn - bloomDelta.meanOff).toFixed(2)})`);

  // ------------------------------------------------- error sweep
  const real = errors.filter((e) => !/favicon/i.test(e));
  check(real.length === 0, 'zero pageerrors/console-errors across the whole run', real.slice(0, 3).join(' | '));
} catch (e) {
  bad('gate crashed', String(e && e.message ? e.message : e));
} finally {
  await browser.close();
  server.kill();
}

if (failures.length > 0) {
  console.error(`g14: RED (${failures.length}): ${failures.join(' | ')}`);
  process.exit(1);
}
console.log('g14: GREEN');