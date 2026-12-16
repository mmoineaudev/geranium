#!/usr/bin/env node
// G10 heap attribution probe (§3.3) — WHY a soak band moved, not just that it did.
//
// Runs the gate's soak ENVIRONMENT (day scene → ?setup=wave15 → the real
// dusk→night transition → re-arm each tick) and prints, per sample, the
// GC-forced heap (the graded quantity), renderer.info.memory geometries /
// textures, the unique-material and scene-mesh counts, draws, and the wave
// state — so a step can be located in time and named by subsystem.
//
//   node tools/probes/g10_heap_attribution.mjs [--seconds 300] [--step 15] [--port 9100]
//
// DIAGNOSTIC ONLY: g10_perf.mjs owns the bar and the thresholds. Nothing here
// grades, retries, or touches the soak protocol.
//
// For object-level proof, take two CDP heap snapshots and diff them by node
// name — the method that named the two steps this probe was written for
// (per-type first-draw program/geometry upload; the FX pool hoarding every
// mesh it ever peaked at). Snapshots are large: write them outside the repo
// (e.g. ~/.hermes/profiles/gamedev/cache/scratch) and diff with any
// heapsnapshot tool; this probe deliberately does not ship one.

import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg('port', process.env.GATE_PORT || 9100));
const SECONDS = Number(arg('seconds', 300));
const STEP = Number(arg('step', 15));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (b) => +(b / 1048576).toFixed(3);

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
  { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
for (let i = 0; i < 40; i++) { await sleep(250); try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) break; } catch {} }

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--use-angle=vulkan'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const cdp = await page.context().newCDPSession(page);
await cdp.send('HeapProfiler.enable');
const gc = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize; };

const load = async (url, ready) => {
  await page.goto(`http://127.0.0.1:${PORT}${url}`, { waitUntil: 'load' });
  await page.waitForFunction(ready, null, { timeout: 60000 });
  await sleep(2500); // let the scene settle (same as the gate's waitReady)
};

await load('/index.html', () => window.GERANIUM && window.GERANIUM.atmos && window.GERANIUM.loadedModels.length > 0);
await load('/index.html?setup=wave15', () => window.GERANIUM && window.GERANIUM.setupScene?.armed && window.GERANIUM.loadedModels.length > 0);

// The gate's real dusk→night transition — the soak runs at night, and that is
// not incidental: night is when the light census (2), the phantom visibility
// rules and the night palette all change state.
await page.evaluate(() => window.GERANIUM.dayCycle.ringBell());
await sleep(500);
await page.evaluate(() => window.GERANIUM.dayCycle.update(61, null));
let night = null;
for (let i = 0; i < 60; i++) {
  await sleep(500);
  night = await page.evaluate(() => window.GERANIUM.atmos);
  if (night.daylight < 0.02) break;
}
console.log(`probe: night reached (daylight=${night.daylight} lights=${night.nightLights}) — sampling ${SECONDS}s every ${STEP}s`);

const sample = async (t) => {
  const d = await page.evaluate(() => ({
    diag: window.GERANIUM.diag,
    lights: window.GERANIUM.atmos.nightLights,
    wave: window.GERANIUM.wave,
    phase: window.GERANIUM.wavePhase,
    enemies: window.GERANIUM.enemiesAlive,
    draws: window.GERANIUM.drawCalls,
  }));
  const heap = mb(await gc());
  console.log(`  t=${String(t).padStart(4)}s heap=${String(heap).padStart(8)} MB  geo=${d.diag.geometries} tex=${d.diag.textures} mats=${d.diag.materials} meshes=${d.diag.meshes} draws=${String(d.draws).padStart(3)} wave=${d.wave}/${d.phase} enemies=${d.enemies} lights=${d.lights}`);
  return heap;
};

const series = [await sample(0)];
for (let t = STEP; t <= SECONDS; t += STEP) {
  await sleep(STEP * 1000);
  try { await page.evaluate(() => window.GERANIUM.rearmStress()); } catch {}
  series.push(await sample(t));
}
const lo = Math.min(...series), hi = Math.max(...series);
console.log(`\nprobe: band=${(hi - lo).toFixed(3)} MB  growth=${(series[series.length - 1] - series[0]).toFixed(3)} MB  range=[${lo}, ${hi}]`);
console.log('probe: context only — g10_perf.mjs owns the ±1 MB bar and the verdict.');
if (errors.length) console.log(`probe: page errors: ${errors.slice(0, 4).join(' | ')}`);

await browser.close();
server.kill();
