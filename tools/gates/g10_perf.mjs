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
//      the scheduling noise of the floor measured in THIS attempt, same
//      browser, same viewport, same box load, plus the game's measured
//      per-frame overhead (−0.1…+0.9 ms across runs; 1.5 ms covers it with
//      margin). A real overload pushes frames toward the 33 ms grid and
//      fails immediately — the slack is far too small to hide a collapse.
//   3. Absolute ceiling: p99 ≤ 1.25 × budget (20.9 ms) — a runaway floor on
//      a loaded box can never mask a real regression (KUBE3D's 22.7 ms
//      straddle would fail this ceiling).
//   4. The spec-literal number (rAF-delta p99 vs 16.7) is PUBLISHED every
//      run next to the floor, never hidden.
// Thermal note (KUBE3D D16): the iGPU throttles after Chromium churn — the
// gate rests 30 s after launch before measuring anything.
//
// ---------------------------------------------------------------------------
// D73 — the floor+slack criterion straddles HOST LOAD: per-attempt floor +
//       retry-once, every attempt published (2026-12-16, boss ruling)
// ---------------------------------------------------------------------------
// Measured defect this section fixes (the numbers are why the policy exists):
// the blank-page floor ITSELF moved 16.8 → 18.0 ms inside one hour, and the
// PRE-V3-A baseline tree (618d0ce — no V3-A map work at all) went RED twice
// under load — stress p99 19.90 vs limit 19.30, stress 20.60 vs 18.80 — while
// the SAME tree went GREEN (ambient 18.0 / stress 18.2) in a quiet window.
// One floor sample per run graded two scenes minutes apart, so a scene could
// be graded against a floor measured in a completely different load window.
// That is a measurement defect, not game drift — so the measurement changes
// and the BAR DOES NOT:
//
//   a. THRESHOLDS BYTE-IDENTICAL — FLOOR_SLACK_MS (1.5) and ABS_CEILING
//      (1.25 → 20.9 ms) below are untouched by D73, as are the drop-frame law
//      (2× budget = 33.4 ms), the 600-frame sample, the 120 warm-up frames and
//      BOTH scenes. Widening the slack or shortening a scene is forbidden
//      (the D32 / G14 [14c] precedent: fix the measurement, never the bar).
//   b. PER-ATTEMPT FLOOR — a fresh blank-page control is sampled immediately
//      before EVERY scene sample, so the floor and the scene it grades sit in
//      the same load window. The control page is brought to front for its
//      sample and the game page is brought to front for the scene sample
//      (measured: a loaded game tab behind the control does not move the
//      floor, 17.50 vs 17.60 quiet — the two orderings agree to noise).
//   c. RETRY-ONCE, FULLY DISCLOSED — max 2 attempts per scene. EVERY attempt
//      prints its own floor p99 + sample p50/p95/p99/max/drops. The verdict is
//      PASS only if the FINAL attempt passes. If attempt 1 fails only the
//      floor+slack criterion and attempt 2 passes, the gate prints both lines
//      plus a one-line FLAKE NOTE naming the deltas; a second failure is RED.
//      The retry RE-LOADS the scene first (real ?setup=wave15 hook for the
//      stress scene), so attempt 2 measures the same FRESH scene state as
//      attempt 1 — sampling a scene that had drifted minutes later (wave
//      progress, particle pools) would not be a re-measurement.
//   d. NEVER RETRIED, NEVER WIDENED — dropped frames (> 33.4 ms) and the
//      20.9 ms absolute ceiling are floor-independent collapse signals: a
//      scene that trips either fails on the FIRST attempt, no second window.
//   e. HOST CONTEXT ON EVERY VERDICT — `[host] load1m=<x> lane_workers=<n>`
//      (1-min load from /proc/loadavg; running gamedev tasks from the board
//      DB, /proc fallback), so a RED under load is readable as load rather
//      than as a regression.
//
// NEGATIVE CONTROL — `--slow-fixture` (mandatory: a gate that cannot go RED is
// not a gate). It injects a synthetic per-frame lateness of
// G10_FIXTURE_LATENCY_MS (default 2.5 ms) into EVERY sampled frame of the GAME
// scenes only; the blank-page floor control stays clean, so the injected
// lateness must show up as exactly the criterion-2 violation the gate exists
// to catch. With retry-once active it must stay RED on attempt 2 as well.
// The fixture ends the run RED by design; if a fixture run comes back GREEN the
// gate exits 2 ("negative control failed") because the criterion would be dead.
// Calibration note (measured on this box): a busy-wait INSIDE the rAF callback
// is absorbed by the vsync grid and only moves `max` (0/1/2/3/4/6 ms of
// busy-wait moved p99 17.5 → 18.3 at most, while 16-24 ms stalls landed as
// ~33-41 ms frames = dropped frames, not criterion 2), and CDP CPU throttling
// is non-deterministic (2× moved p99 19.4, 4× 21.5, 6× 26.1 with p95 23.4).
// Injecting lateness into the recorded frame deltas is therefore the only
// control that hits criterion 2 alone, deterministically, with 0 drops — it
// models "this scene's frames are 2.5 ms slower than the floor", which is
// exactly what the criterion grades.
//
// Budgets import from src/constants.js — the frozen numbers have one home.
// Run: node tools/gates/g10_perf.mjs   (or ./launch.sh perf)
//           node tools/gates/g10_perf.mjs --slow-fixture   (negative control)
// Env: GATE_PORT (default 8989), GERANIUM_SOAK_S (default 600; dev shortens),
//      G10_FIXTURE_LATENCY_MS (default 2.5, --slow-fixture only)

import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import * as C from '../../src/constants.js';

const PORT = Number(process.env.GATE_PORT || 8989);
const SOAK_S = Number(process.env.GERANIUM_SOAK_S || 600); // §3.3: 10 minutes
const WARM = 120, SAMPLE = 600;
const HEAP_BAND_MB = 1.0; // GC-timing noise band; monotonic growth fails well inside it
const SOAK_SAMPLES = 21;  // t=0 + 20 × (soak/20)s
const FLOOR_SLACK_MS = 1.5; // game p99 may ride the harness floor + this much (measured overhead −0.1…+0.9 ms)
const ABS_CEILING = 1.25; // p99 ≤ 1.25 × budget — absolute sanity cap (§ header)
const MAX_ATTEMPTS = 2;   // D73 (b)+(c): retry-once, final attempt grades
const SLOW_FIXTURE = process.argv.includes('--slow-fixture'); // D73 negative control
const FIXTURE_LATENCY_MS = SLOW_FIXTURE ? Number(process.env.G10_FIXTURE_LATENCY_MS || 2.5) : 0;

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
console.log(`g10: p99 criteria: 0 dropped frames (> ${2 * C.P99_FRAME_BUDGET_MS} ms) · p99 ≤ harness floor + ${FLOOR_SLACK_MS} ms · p99 ≤ ${ceiling.toFixed(1)} ms absolute ceiling · max ${MAX_ATTEMPTS} attempts per scene (retry-once, D73)`);

// ---------------------------------------------------------------- host context
// D73 (e): every verdict names the box's load and the lanes running on it, so a
// RED is attributable to load rather than to the game. /proc/loadavg is always
// there; the board DB is optional (read-only, never created, never written).
let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* older node: /proc fallback */ }

const laneWorkers = () => {
  if (DatabaseSync) {
    for (const p of [
      process.env.HERMES_KANBAN_DB,
      `${homedir()}/.hermes/kanban/boards/geranium/kanban.db`,
      `${homedir()}/.hermes/kanban.db`,
    ].filter(Boolean)) {
      try {
        const db = new DatabaseSync(p, { readOnly: true });
        try {
          return db.prepare("select id from tasks where status = 'running' and assignee = 'gamedev' order by id").all().map((r) => r.id);
        } finally { db.close(); }
      } catch { /* not this board / not readable — next candidate */ }
    }
  }
  const n = (() => {
    try {
      let c = 0;
      for (const pid of readdirSync('/proc')) {
        if (!/^\d+$/.test(pid)) continue;
        try { if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('agent.managed_worker')) c++; } catch {}
      }
      return c;
    } catch { return 0; }
  })();
  return Array.from({ length: n }, (_, i) => `proc#${i + 1}`);
};
const load1m = () => {
  try { return Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]).toFixed(2); } catch { return 'n/a'; }
};
const hostLine = () => {
  const lanes = laneWorkers();
  return `[host] load1m=${load1m()} lane_workers=${lanes.length}${lanes.length ? ` lanes=${lanes.join(',')}` : ''}`;
};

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

if (SLOW_FIXTURE) {
  console.log(`g10: NEGATIVE CONTROL — --slow-fixture active: +${FIXTURE_LATENCY_MS.toFixed(2)} ms of synthetic per-frame lateness injected into EVERY sampled frame of the GAME scenes (the blank-page floor control stays clean). This run MUST end RED; a GREEN here means the p99 criterion is dead.`);
}

// Thermal cooldown (KUBE3D D16): cool clocks before measuring.
await sleep(30000);

const cdp = await page.context().newCDPSession(page);
await cdp.send('HeapProfiler.enable');
const gcHeap = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  return (await cdp.send('Runtime.getHeapUsage')).usedSize;
};

/**
 * N frames after WARM discarded → sorted deltas + draw calls.
 * `fixtureMs` (D73 negative control only) is added to every recorded delta of a
 * GAME scene: it models "this scene's frames arrive that much later than the
 * floor". Always 0 for the floor control and 0 in a normal run.
 */
const sampleDeltas = (target, fixtureMs = 0) => target.evaluate(async ({ WARM, SAMPLE, withCalls, fixtureMs }) => {
  const deltas = [], calls = [];
  let prev = performance.now(), n = 0;
  await new Promise((done) => {
    const step = () => {
      const t = performance.now();
      if (n > WARM) {
        deltas.push(t - prev + fixtureMs);
        if (withCalls) calls.push(window.GERANIUM.drawCalls);
      }
      prev = t;
      if (++n < WARM + SAMPLE) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
  return { deltas, calls };
}, { WARM, SAMPLE, withCalls: target === page, fixtureMs });

const stats = (deltas, calls) => {
  const d = deltas.slice().sort((a, b) => a - b);
  const n = d.length;
  return {
    p50: d[Math.floor(n * 0.5)], p90: d[Math.floor(n * 0.9)], p95: d[Math.floor(n * 0.95)],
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

/** D73 (b): one blank-page floor, measured immediately before one scene sample. */
const measureFloor = async (tag) => {
  const control = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await control.bringToFront();
  await control.setContent('<html><body>g10 floor control</body></html>');
  const { deltas } = await sampleDeltas(control, 0);
  await control.close();
  await page.bringToFront();
  const s = stats(deltas, null);
  console.log(`g10: [${tag}] harness floor (blank page): p50=${s.p50.toFixed(2)} p99=${s.p99.toFixed(2)} max=${s.max.toFixed(2)} drops=${s.drops} ${hostLine()}`);
  if (s.drops > 0) {
    bad(`harness floor control (${tag}): blank page dropped frames`, `${s.drops} > ${2 * C.P99_FRAME_BUDGET_MS} ms — the box is overloaded; re-measure quiet (D17)`);
  }
  return s;
};

const csv = [];
const sceneRows = [];

/**
 * D73: grade one scene with per-attempt floor + retry-once, publishing every
 * attempt. Hard signals (drops, absolute ceiling) are never retried.
 * `reload` (optional) re-loads the scene before a retry, so attempt 2 measures
 * the same FRESH scene state attempt 1 measured — a retry that sampled a scene
 * that had drifted (wave progress, particle pools) minutes later would not be a
 * re-measurement.
 */
const runScene = async (name, reload) => {
  const attempts = [];
  let final = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const tag = `${name} attempt ${attempt}/${MAX_ATTEMPTS}`;
    if (attempt > 1 && reload) {
      console.log(`g10: [${tag}] re-loading the scene for the retry (fresh state, same protocol as attempt 1) ${hostLine()}`);
      await reload();
    }
    const floor = await measureFloor(tag);

    const { deltas, calls } = await sampleDeltas(page, FIXTURE_LATENCY_MS);
    const s = stats(deltas, calls);
    const floorLimit = floor.p99 + FLOOR_SLACK_MS;
    const hard = [];
    if (s.drops > 0) hard.push(`dropped ${s.drops} frame(s) > ${2 * C.P99_FRAME_BUDGET_MS} ms`);
    if (s.p99 > ceiling) hard.push(`p99 ${s.p99.toFixed(2)} > ceiling ${ceiling.toFixed(1)}`);
    const soft = s.p99 > floorLimit;
    const pass = hard.length === 0 && !soft;
    const row = { attempt, floor, s, floorLimit, hard, soft, pass };
    console.log(`g10: [${tag}] floor p99=${floor.p99.toFixed(2)} → floorLimit=${floorLimit.toFixed(2)} · sample p50=${s.p50.toFixed(2)} p95=${s.p95.toFixed(2)} p99=${s.p99.toFixed(2)} max=${s.max.toFixed(2)} drops=${s.drops} → ${pass ? 'PASS' : 'FAIL'}${soft && hard.length === 0 ? ` (soft: p99 ${(s.p99 - floorLimit >= 0 ? '+' : '')}${(s.p99 - floorLimit).toFixed(2)} ms vs floor+slack)` : ''} ${hostLine()}`);
    attempts.push(row);
    final = row;
    csv.push({
      scene: `${name}_attempt${attempt}`, attempt, host: hostLine(),
      floor_p99_ms: +floor.p99.toFixed(2), floor_limit_ms: +floorLimit.toFixed(2),
      p50_ms: +s.p50.toFixed(2), p95_ms: +s.p95.toFixed(2), p99_ms: +s.p99.toFixed(2),
      max_ms: +s.max.toFixed(2), drops: s.drops, over_budget_ms: s.overBudget,
      max_draw_calls: s.maxCalls, ceiling_ms: +ceiling.toFixed(1), pass,
    });
    if (pass) break;
    if (hard.length > 0) {
      console.log(`g10: [${tag}] HARD failure (${hard.join('; ')}) — floor-independent collapse signal, never retried (D73 d)`);
      break;
    }
    if (attempt < MAX_ATTEMPTS) {
      console.log(`g10: [${tag}] floor+slack miss only (0 drops, under the ${ceiling.toFixed(1)} ms ceiling) — retrying ONCE with a fresh floor in its own load window (D73 c)`);
    }
  }

  const s = final.s, floor = final.floor, floorLimit = final.floorLimit;
  if (attempts.length > 1 && final.pass) {
    const a = attempts[0];
    console.log(`g10: FLAKE NOTE ${name}: attempt 1 failed (p99 ${a.s.p99.toFixed(2)} vs floorLimit ${a.floorLimit.toFixed(2)}, +${(a.s.p99 - a.floorLimit).toFixed(2)} ms over) and attempt 2 passed (p99 ${s.p99.toFixed(2)} vs floorLimit ${floorLimit.toFixed(2)}, ${(s.p99 - floorLimit <= 0 ? '' : '+')}${(s.p99 - floorLimit).toFixed(2)} ms) — attempt-to-attempt p99 Δ ${(s.p99 - a.s.p99 >= 0 ? '+' : '')}${(s.p99 - a.s.p99).toFixed(2)} ms, floor Δ ${(floor.p99 - a.floor.p99 >= 0 ? '+' : '')}${(floor.p99 - a.floor.p99).toFixed(2)} ms; graded on attempt 2 (retry-once, D73 c) ${hostLine()}`);
  }
  if (s.drops === 0) ok(`${name}: 0 dropped frames (no vsync misses > ${2 * C.P99_FRAME_BUDGET_MS} ms)`, `max=${s.max.toFixed(2)} ms · attempt ${final.attempt}/${MAX_ATTEMPTS}`);
  else bad(`${name}: 0 dropped frames`, `${s.drops} frames over ${2 * C.P99_FRAME_BUDGET_MS} ms — real frame-rate collapse (max=${s.max.toFixed(2)})`);
  if (final.pass) {
    ok(`${name}: p99 within harness floor + ${FLOOR_SLACK_MS} ms and ≤ ${ceiling.toFixed(1)} ms ceiling`, `p99=${s.p99.toFixed(2)} ≤ floor+slack=${floorLimit.toFixed(2)} (floor ${floor.p99.toFixed(2)}) · attempt ${final.attempt}/${MAX_ATTEMPTS}`);
  } else {
    bad(`${name}: p99 within floor+slack and ceiling`, `p99=${s.p99.toFixed(2)} vs floorLimit=${floorLimit.toFixed(2)} ceiling=${ceiling.toFixed(1)} — ${attempts.length}/${MAX_ATTEMPTS} attempt(s) ${hostLine()}`);
  }
  info(`${name}: spec-literal rAF-delta p99 vs ${C.P99_FRAME_BUDGET_MS} ms`, `${s.p99.toFixed(2)} ms (harness floor ${floor.p99.toFixed(2)} — ${s.p99 <= floor.p99 ? 'BELOW' : 'above'} it; p50=${s.p50.toFixed(2)} p95=${s.p95.toFixed(2)} = vsync-locked)`);
  sceneRows.push({ scene: name, attempts: attempts.length, floor_p99_ms: +floor.p99.toFixed(2), p50_ms: +s.p50.toFixed(2), p95_ms: +s.p95.toFixed(2), p99_ms: +s.p99.toFixed(2), max_ms: +s.max.toFixed(2), drops: s.drops, floor_limit_ms: +floorLimit.toFixed(2), pass: final.pass });
  return { s, floor, attempts };
};

try {
  // ---------------------------------------------------- scene 1: ambient day
  const loadDay = async () => {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await waitReady();
  };
  await loadDay();
  const dayLights = await page.evaluate(() => window.GERANIUM.atmos.nightLights);
  if (dayLights === 0) ok('day scene: 0 night lights (one directional + hemisphere, §3.3)', '');
  else bad('day scene: 0 night lights', `got ${dayLights}`);

  const day = await runScene('ambient', loadDay);
  if (day.s.maxCalls <= C.DRAW_CALL_BUDGET) ok(`ambient draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${day.s.maxCalls}`);
  else bad(`ambient draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${day.s.maxCalls}`);

  // --------------------------------------------------- scene 2: wave-15 stress
  const loadStress = async () => {
    await page.goto(`http://127.0.0.1:${PORT}/index.html?setup=wave15`, { waitUntil: 'load' });
    await waitReady({ setup: true });
  };
  await loadStress();
  // V2-H took the roster to ten (D54/D55). The stress scene places one tower
  // per TOWER_ORDER family, so the law is "the whole published roster" — a
  // frozen 7 made every run RED the moment the roster grew (gate drift, not a
  // scene failure). Read the expected kit from the same constant the scene uses.
  const towerKit = await page.evaluate(() => ({
    placed: window.GERANIUM.setupScene.towersPlaced.map((t) => t.family),
    failed: window.GERANIUM.setupScene.towersFailed,
  }));
  const wanted = C.TOWER_ORDER;
  const missing = wanted.filter((f) => !towerKit.placed.includes(f));
  if (missing.length === 0 && towerKit.failed.length === 0) {
    ok(`stress scene: ${wanted.length}/${wanted.length} tower kit placed (?setup=wave15, real APIs)`);
  } else {
    bad(
      `stress scene: ${wanted.length}/${wanted.length} tower kit placed`,
      `${towerKit.placed.length}/${wanted.length} (missing ${missing.join(', ') || '—'}; failed ${towerKit.failed.join(', ') || '—'})`,
    );
  }

  const stress = await runScene('stress', loadStress);
  if (stress.s.maxCalls <= C.DRAW_CALL_BUDGET) ok(`stress draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${stress.s.maxCalls}`);
  else bad(`stress draws ≤ ${C.DRAW_CALL_BUDGET}`, `max=${stress.s.maxCalls}`);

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
    const other = stats(...Object.values(await sampleDeltas(page, FIXTURE_LATENCY_MS)));
    await page.evaluate((s) => window.GERANIUM.setBloomEnabled(s), onState);
    await sleep(1200);
    const shipped = onState ? stress.s : other;
    const notShipped = onState ? other : stress.s;
    info(
      `bloom delta (D61): p99 on−off = ${(shipped.p99 - notShipped.p99 >= 0 ? '+' : '')}${(shipped.p99 - notShipped.p99).toFixed(2)} ms · draws on−off = ${shipped.maxCalls - notShipped.maxCalls} · shipping=${onState ? 'ON' : 'OFF (auto-disable state)'}`,
      `p99 on=${(onState ? stress.s : other).p99.toFixed(2)} off=${(onState ? other : stress.s).p99.toFixed(2)} · floor+slack=${stress.attempts[stress.attempts.length - 1].floorLimit.toFixed(2)}`,
    );
    csv.push({
      scene: 'bloom_delta', shipping: onState ? 'on' : 'off',
      p99_on_ms: +(onState ? stress.s.p99 : other.p99).toFixed(2),
      p99_off_ms: +(onState ? other.p99 : stress.s.p99).toFixed(2),
      draws_on: onState ? stress.s.maxCalls : other.maxCalls,
      draws_off: onState ? other.maxCalls : stress.s.maxCalls,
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
  console.log(`g10: heap soak ${SOAK_S}s — GC-forced sample every ${(interval / 1000).toFixed(0)}s, re-arming the wave each tick ${hostLine()}`);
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

  const finalAttempt = (x) => x.attempts[x.attempts.length - 1];
  console.log(`CSV: ${JSON.stringify({
    gpu: 'radv-vulkan', viewport: '1920x1080', warm: WARM, sample: SAMPLE,
    p99_budget_ms: C.P99_FRAME_BUDGET_MS, floor_slack_ms: FLOOR_SLACK_MS,
    abs_ceiling_ms: +ceiling.toFixed(1), max_attempts: MAX_ATTEMPTS,
    slow_fixture: SLOW_FIXTURE ? FIXTURE_LATENCY_MS : false,
    harness_floor_p99_ms: +finalAttempt(day).floor.p99.toFixed(2),
    ambient_floor_p99_ms: +finalAttempt(day).floor.p99.toFixed(2),
    stress_floor_p99_ms: +finalAttempt(stress).floor.p99.toFixed(2),
    ambient_attempts: day.attempts.length, stress_attempts: stress.attempts.length,
    host: hostLine(), scenes: sceneRows, rows: csv,
  })}`);
} catch (e) {
  bad('gate crashed', String(e && e.message ? e.message : e));
} finally {
  await browser.close();
  server.kill();
}

if (failures.length > 0) {
  console.error(`g10: RED (${failures.length}): ${failures.join(' | ')}`);
  if (SLOW_FIXTURE) console.error(`g10: negative control RED as required — the fixture's +${FIXTURE_LATENCY_MS.toFixed(2)} ms/frame exceeded the criterion on the final attempt (retry-once exhausted, D73)`);
  process.exit(1);
}
if (SLOW_FIXTURE) {
  console.error(`g10: NEGATIVE CONTROL FAILED — --slow-fixture injected +${FIXTURE_LATENCY_MS.toFixed(2)} ms/frame and the gate still came back GREEN: the p99 criterion is dead (a gate that cannot go RED is not a gate)`);
  process.exit(2);
}
console.log(`g10: GREEN ${hostLine()}`);
