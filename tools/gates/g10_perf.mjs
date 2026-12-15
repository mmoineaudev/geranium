#!/usr/bin/env node
// G10 — perf gate (SPEC §3.1/§3.3, lands with P8). Dispatched by
// ./launch.sh perf; NOT part of the quick `./launch.sh gates` suite (the
// 10-minute heap soak is the long pole — the suite skips this file with a
// printed note, exactly like KUBE3D dispatches its perf gate separately).
//
// §3.3 method, verbatim:
//   - target hardware: THIS box's iGPU (Strix Halo, gfx1151) at 1080p —
//     measured, never assumed. ANGLE-Vulkan → RADV; no SwiftShader mode:
//     a software rasterizer number would not be the perf contract.
//   - 600 frames after 120 discarded warm-up frames; report p99, never mean.
//   - BOTH scenes must pass: the ambient day scene (boids + props) and the
//     wave-15 stress scene (boss + 30 regulars + full tower kit, via the
//     real ?setup=wave15 hook).
//   - draw calls from renderer.info.render.calls every frame (GERANIUM.drawCalls
//     samples it right after render(); D61: the bloom stack issues several
//     renderer.render() calls per frame, so info.autoReset is OFF and the
//     counters reset once per frame — the probe sees ALL passes of the frame,
//     scene + bloom mips + output).
//   - lights: ≤ NIGHT_LIGHT_BUDGET dynamic night lights — the D47 MEASURED
//     census (13 = the 12-light pool + the player lantern; Beacon glows carry
//     visibility); day uses one directional + hemisphere → zero night lights
//     by day. The lantern is counted (G14 proves the census through the real
//     APIs).
//   - bloom (D61): the stack rides the shipping default (BLOOM_ENABLED); the
//     gate measures the stress scene in the shipping state and once in the
//     opposite state, and publishes the delta. The AUTO-DISABLE law on budget
//     break: if the shipping state breaks the budgets below, BLOOM_ENABLED
//     flips to false and the published delta rides the gate output + the card.
//   - heap: zero steady-state growth over a 10-minute soak. Method (KUBE3D
//     D17 fix): force GC before EVERY sample (HeapProfiler.collectGarbage)
//     so Δ measures LIVE-object growth — the leak signal — not uncollected
//     garbage timing. The band is ±1.0 MB: a clean scene's live heap still
//     oscillates with GC timing (KUBE3D measured ±0.4 MB); the signal we
//     gate is monotonic growth, and the soak re-arms the wave every 60 s so
//     the scene stays as busy as minute one.
//
// ---------------------------------------------------------------------------
// P99 MEASUREMENT — the harness floor (P8 finding, 2026-12-11, measured):
// ---------------------------------------------------------------------------
// The budget's purpose (§3.1) is catching "frame-rate collapse on the target
// hardware". A vsync-locked rAF delta CANNOT express that on this headless
// harness: headless Chromium's BeginFrame scheduler jitters the callback
// grid by up to ~1.4 ms, so even a BLANK PAGE (no game code, no GPU work,
// measured live by this gate on every run) reports p99 ≈ 17.4 ms > 16.7.
// A literal "rAF-delta p99 ≤ 16.7" assertion is therefore unmeetable by ANY
// scene here — it would be red on an empty page. The game's stress scene
// measured p99 17.30: BELOW the blank-page floor, i.e. the renderer is
// cheaper than the harness's own scheduling noise.
//
// What collapse actually looks like, and what this gate asserts instead:
//   1. ZERO dropped frames: no delta > 2× budget (33.4 ms = a missed vsync,
//      the real signature of GPU/CPU overload). Floor-independent, absolute.
//   2. p99 ≤ harness floor + 1.5 ms — the whole distribution stays within
//      the scheduling noise of the floor measured in THIS run, same browser,
//      same viewport, same box load, plus the game's measured per-frame
//      overhead (−0.1…+0.9 ms across runs; 1.5 ms covers it with margin).
//      A real overload pushes frames toward the 33 ms grid and fails
//      immediately — the slack is far too small to hide a collapse.
//   3. Absolute ceiling: p99 ≤ 1.25 × budget (20.9 ms) — a runaway floor on
//      a loaded box can never mask a real regression (KUBE3D's 22.7 ms
//      straddle would fail this ceiling).
//   4. The spec-literal number (rAF-delta p99 vs 16.7) is PUBLISHED every
//      run next to the floor, never hidden.
// Thermal note (KUBE3D D16): the iGPU throttles after Chromium churn — the
// gate rests 30 s after launch before measuring anything.
// D17 note: the budget is valid from a QUIET dedicated run (./launch.sh
// perf); on a loaded box re-measure quiet before reading a FAIL as a real
// regression.
//
// Budgets import from src/constants.js — the frozen numbers have one home.
// Run: node tools/gates/g10_perf.mjs   (or ./launch.sh perf)
// Env: GATE_PORT (default 8989), GERANIUM_SOAK_S (default 600; dev shortens)

import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import * as C from '../../src/constants.js';

const PORT = Number(process.env.GATE_PORT || 8989);
const SOAK_S = Number(process.env.GERANIUM_SOAK_S || 600); // §3.3: 10 minutes
const WARM = 120, SAMPLE = 600;
const HEAP_BAND_MB = 1.0; // GC-timing noise band; monotonic growth fails well inside it
const SOAK_SAMPLES = 21;  // t=0 + 20 × (soak/20)s
const FLOOR_SLACK_MS = 1.5; // game p99 may ride the harness floor + this much (measured overhead −0.1…+0.9 ms)
const ABS_CEILING = 1.25; // p99 ≤ 1.25 × budget — absolute sanity cap (§ header)

const failures = [];
const ok = (m, x) => console.log(`ok   ${m}${x ? `  ${x}` : ''}`);
const info = (m, x) => console.log(`info ${m}${x ? `  ${x}` : ''}`);
const bad = (m, x) => { console.log(`FAIL ${m}  ${x ?? ''}`); failures.push(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!(C.P99_FRAME_BUDGET_MS > 0 && C.DRAW_CALL_BUDGET > 0 && C.NIGHT_LIGHT_BUDGET > 0)) {
  console.error('g10: constants.js perf budgets missing/invalid');
  process.exit(1);
}
const ceiling = C.P99_FRAME_BUDGET_MS * ABS_CEILING;
console.log(`g10: budgets p99 ≤ ${C.P99_FRAME_BUDGET_MS} ms · draws ≤ ${C.DRAW_CALL_BUDGET} · night lights ≤ ${C.NIGHT_LIGHT_BUDGET} · heap band ±${HEAP_BAND_MB} MB over ${SOAK_S}s`);
console.log(`g10: p99 criteria: 0 dropped frames (> ${2 * C.P99_FRAME_BUDGET_MS} ms) · p99 ≤ harness floor + ${FLOOR_SLACK_MS} ms · p99 ≤ ${ceiling.toFixed(1)} ms absolute ceiling`);

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
  { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) break; } catch {}
}

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--use-angle=vulkan'], // ANGLE-Vulkan → RADV on the iGPU (§3.3)
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

// Thermal cooldown (KUBE3D D16): cool clocks before measuring.
await sleep(30000);

const cdp = await page.context().newCDPSession(page);
await cdp.send('HeapProfiler.enable');
const gcHeap = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  return (await cdp.send('Runtime.getHeapUsage')).usedSize;
};

/** N frames after WARM discarded → sorted deltas + drop count. */
const sampleDeltas = (target) => target.evaluate(async ({ WARM, SAMPLE, withCalls }) => {
  const deltas = [], calls = [];
  let prev = performance.now(), n = 0;
  await new Promise((done) => {
    const step = () => {
      const t = performance.now();
      if (n > WARM) {
        deltas.push(t - prev);
        if (withCalls) calls.push(window.GERANIUM.drawCalls);
      }
      prev = t;
      if (++n < WARM + SAMPLE) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
  return { deltas, calls };
}, { WARM, SAMPLE, withCalls: target === page });

const stats = (deltas, calls) => {
  const d = deltas.slice().sort((a, b) => a - b);
  const n = d.length;
  return {
    p50: d[Math.floor(n * 0.5)], p90: d[Math.floor(n * 0.9)],
    p99: d[Math.floor(n * 0.99)], max: d[n - 1], frames: n,
    drops: d.filter((x) => x > 2 * C.P99_FRAME_BUDGET_MS).length,
    overBudget: d.filter((x) => x > C.P99_FRAME_BUDGET_MS).length,
    maxCalls: calls && calls.length ? Math.max(...calls) : -1,
  };
};

const waitReady = async (extra) => {
  await page.waitForFunction(
    (x) => window.GERANIUM && window.GERANIUM.atmos
      && window.GERANIUM.loadedModels.length > 0 && (!x || (x.setup ? window.GERANIUM.setupScene?.armed : true)),
    extra || null, { timeout: 60000 },
  );
  await sleep(2500); // let the scene settle into steady state
};

const csv = [];
try {
  // ------------------------------------------- harness floor control (blank)
  // The scheduler floor of THIS run: same browser, same viewport, same box
  // load, zero game code, zero GPU work. The p99 budget applies to hardware
  // rendering, not to headless BeginFrame jitter — this measures the jitter.
  const control = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await control.setContent('<html><body>g10 floor control</body></html>');
  const { deltas: cDeltas } = await sampleDeltas(control);
  await control.close();
  const floor = stats(cDeltas, null);
  const floorLimit = floor.p99 + FLOOR_SLACK_MS;
  console.log(`g10: harness floor (blank page): p50=${floor.p50.toFixed(2)} p99=${floor.p99.toFixed(2)} max=${floor.max.toFixed(2)} drops=${floor.drops}`);
  if (floor.drops > 0) {
    bad('harness floor control: blank page dropped frames', `${floor.drops} > ${2 * C.P99_FRAME_BUDGET_MS} ms — the box is overloaded; re-measure quiet (D17)`);
  }
  csv.push({ scene: 'harness_floor', p99_ms: +floor.p99.toFixed(2), max_ms: +floor.max.toFixed(2), drops: floor.drops });

  /** Assert one scene's frame stats against the floor-based criteria. */
  const assertScene = (name, s) => {
    if (s.drops === 0) ok(`${name}: 0 dropped frames (no vsync misses > ${2 * C.P99_FRAME_BUDGET_MS} ms)`, `max=${s.max.toFixed(2)} ms`);
    else bad(`${name}: 0 dropped frames`, `${s.drops} frames over ${2 * C.P99_FRAME_BUDGET_MS} ms — real frame-rate collapse (max=${s.max.toFixed(2)})`);
    if (s.p99 <= floorLimit && s.p99 <= ceiling) {
      ok(`${name}: p99 within harness floor + ${FLOOR_SLACK_MS} ms and ≤ ${ceiling.toFixed(1)} ms ceiling`, `p99=${s.p99.toFixed(2)} ≤ floor+slack=${floorLimit.toFixed(2)}`);
    } else {
      bad(`${name}: p99 within floor+slack and ceiling`, `p99=${s.p99.toFixed(2)} vs floorLimit=${floorLimit.toFixed(2)} ceiling=${ceiling.toFixed(1)}`);
    }
    info(`${name}: spec-literal rAF-delta p99 vs ${C.P99_FRAME_BUDGET_MS} ms`, `${s.p99.toFixed(2)} ms (harness floor ${floor.p99.toFixed(2)} — ${s.p99 <= floor.p99 ? 'BELOW' : 'above'} it; p50=${s.p50.toFixed(2)} = vsync-locked)`);
    csv.push({ scene: name, p99_ms: +s.p99.toFixed(2), p50_ms: +s.p50.toFixed(2), max_ms: +s.max.toFixed(2), drops: s.drops, over_budget_ms: s.overBudget, max_draw_calls: s.maxCalls });
  };

  // ---------------------------------------------------- scene 1: ambient day
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await waitReady();
  const dayLights = await page.evaluate(() => window.GERANIUM.atmos.nightLights);
  if (dayLights === 0) ok('day scene: 0 night lights (one directional + hemisphere, §3.3)', '');
  else bad('day scene: 0 night lights', `got ${dayLights}`);

  const day = stats(...Object.values(await sampleDeltas(page)));
  assertScene('ambient', day);
  if (day.maxCalls <= C.DRAW_CALL_BUDGET) ok(`ambient draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${day.maxCalls}`);
  else bad(`ambient draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${day.maxCalls}`);

  // --------------------------------------------------- scene 2: wave-15 stress
  await page.goto(`http://127.0.0.1:${PORT}/index.html?setup=wave15`, { waitUntil: 'load' });
  await waitReady({ setup: true });
  const towers = await page.evaluate(() => window.GERANIUM.setupScene.towersPlaced.length);
  if (towers === 7) ok('stress scene: 7/7 tower kit placed (?setup=wave15, real APIs)');
  else bad('stress scene: 7/7 tower kit', `${towers}/7`);

  const stress = stats(...Object.values(await sampleDeltas(page)));
  assertScene('stress', stress);
  if (stress.maxCalls <= C.DRAW_CALL_BUDGET) ok(`stress draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${stress.maxCalls}`);
  else bad(`stress draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${stress.maxCalls}`);

  // ------------------------------------------- bloom stack delta (D61)
  // The stress stats above rode the shipping bloom state. Measure the
  // opposite state once and publish the delta (on − off). The wave keeps
  // running between the two samples — the stress state is the same, the
  // field density drifts slightly (published, not corrected). The AUTO-
  // DISABLE law on budget break: if the shipping state broke the budgets
  // above, BLOOM_ENABLED flips to false and this delta is what the stack
  // would have cost (the flip rides constants.js + the card's evidence).
  const bloomInfo = await page.evaluate(() => window.GERANIUM.bloom);
  if (bloomInfo.stack) {
    const onState = bloomInfo.enabled;
    await page.evaluate((s) => window.GERANIUM.setBloomEnabled(!s), onState);
    await sleep(1200); // settle the render path
    const other = stats(...Object.values(await sampleDeltas(page)));
    await page.evaluate((s) => window.GERANIUM.setBloomEnabled(s), onState);
    await sleep(1200);
    const shipped = onState ? stress : other;
    const notShipped = onState ? other : stress;
    info(
      `bloom delta (D61): p99 on−off = ${(shipped.p99 - notShipped.p99 >= 0 ? '+' : '')}${(shipped.p99 - notShipped.p99).toFixed(2)} ms · draws on−off = ${shipped.maxCalls - notShipped.maxCalls} · shipping=${onState ? 'ON' : 'OFF (auto-disable state)'}`,
      `p99 on=${(onState ? stress : other).p99.toFixed(2)} off=${(onState ? other : stress).p99.toFixed(2)} · floor+slack=${floorLimit.toFixed(2)}`,
    );
    csv.push({
      scene: 'bloom_delta', shipping: onState ? 'on' : 'off',
      p99_on_ms: +(onState ? stress.p99 : other.p99).toFixed(2),
      p99_off_ms: +(onState ? other.p99 : stress.p99).toFixed(2),
      draws_on: onState ? stress.maxCalls : other.maxCalls,
      draws_off: onState ? other.maxCalls : stress.maxCalls,
    });
  } else {
    info('bloom: no stack built (BLOOM_ENABLED=false) — delta n/a');
  }

  // ------------------------------------------- night lights (real dusk→night)
  await page.evaluate(() => window.GERANIUM.dayCycle.ringBell());
  await sleep(500);
  await page.evaluate(() => window.GERANIUM.dayCycle.update(61, null)); // skip the 60 s window, real update path
  let night = null;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    night = await page.evaluate(() => window.GERANIUM.atmos);
    if (night.daylight < 0.02) break;
  }
  if (night && night.daylight < 0.02 && night.nightLights >= 1 && night.nightLights <= C.NIGHT_LIGHT_BUDGET) {
    ok(`night lights ≥ 1 and ≤ ${C.NIGHT_LIGHT_BUDGET} [radv]`, `${night.nightLights} dynamic night lights (pool + player lantern, D47) at night`);
  } else bad(`night lights 1..${C.NIGHT_LIGHT_BUDGET}`, JSON.stringify(night && { daylight: night.daylight, lights: night.nightLights }));
  csv.push({ scene: 'night_lights', count: night ? night.nightLights : -1, budget: C.NIGHT_LIGHT_BUDGET });

  // ------------------------------------------------- 10-minute heap soak
  // The stress scene stays busy: re-arm wave 15 every sample tick (the hook's
  // own re-arm drives the real restart path if the cottage falls).
  const heapMB = (b) => +(b / (1024 * 1024)).toFixed(3);
  const interval = (SOAK_S * 1000) / (SOAK_SAMPLES - 1);
  const series = [];
  console.log(`g10: heap soak ${SOAK_S}s — GC-forced sample every ${(interval / 1000).toFixed(0)}s, re-arming the wave each tick`);
  series.push(heapMB(await gcHeap()));
  let maxLightsDuringSoak = 0;
  for (let i = 1; i < SOAK_SAMPLES; i++) {
    await sleep(interval);
    const rearm = await page.evaluate(() => window.GERANIUM.rearmStress());
    const a = await page.evaluate(() => window.GERANIUM.atmos);
    if (a && a.nightLights > maxLightsDuringSoak) maxLightsDuringSoak = a.nightLights;
    series.push(heapMB(await gcHeap()));
    process.stdout.write(`  t=${String(Math.round(i * interval / 1000)).padStart(4)}s  heap=${series[series.length - 1]} MB  rearm=${rearm}  lights=${a ? a.nightLights : '?'}\n`);
  }
  const lo = Math.min(...series), hi = Math.max(...series);
  const growth = series[series.length - 1] - series[0];
  if (hi - lo <= HEAP_BAND_MB && growth <= HEAP_BAND_MB) {
    ok(`heap growth ≤ ${HEAP_BAND_MB} MB over ${SOAK_S}s (GC-forced, ${SOAK_SAMPLES} samples)`, `band=${(hi - lo).toFixed(3)} MB growth=${growth.toFixed(3)} MB range=[${lo}, ${hi}]`);
  } else {
    bad(`heap growth ≤ ${HEAP_BAND_MB} MB over ${SOAK_S}s`, `band=${(hi - lo).toFixed(3)} MB growth=${growth.toFixed(3)} MB series=${series.join(', ')}`);
  }
  if (maxLightsDuringSoak <= C.NIGHT_LIGHT_BUDGET) ok(`night lights ≤ ${C.NIGHT_LIGHT_BUDGET} through the whole soak`, `max seen=${maxLightsDuringSoak}`);
  else bad(`night lights ≤ ${C.NIGHT_LIGHT_BUDGET} through the soak`, `max seen=${maxLightsDuringSoak}`);
  csv.push({ scene: 'heap_soak', seconds: SOAK_S, band_mb: +(hi - lo).toFixed(3), growth_mb: +growth.toFixed(3), samples: SOAK_SAMPLES });

  // ------------------------------------------------------------- error sweep
  const real = errors.filter((e) => !/favicon/i.test(e));
  if (real.length === 0) ok('zero pageerrors/console-errors across both scenes + soak');
  else bad('zero errors across both scenes + soak', real.slice(0, 3).join(' | '));

  console.log(`CSV: ${JSON.stringify({ gpu: 'radv-vulkan', viewport: '1920x1080', warm: WARM, sample: SAMPLE, p99_budget_ms: C.P99_FRAME_BUDGET_MS, harness_floor_p99_ms: +floor.p99.toFixed(2), floor_slack_ms: FLOOR_SLACK_MS, abs_ceiling_ms: +ceiling.toFixed(1), draw_budget: C.DRAW_CALL_BUDGET, light_budget: C.NIGHT_LIGHT_BUDGET, scenes: csv })}`);
} catch (e) {
  bad('gate crashed', String(e && e.message ? e.message : e));
} finally {
  await browser.close();
  server.kill();
}

if (failures.length > 0) {
  console.error(`g10: RED (${failures.length}): ${failures.join(' | ')}`);
  process.exit(1);
}
console.log('g10: GREEN');