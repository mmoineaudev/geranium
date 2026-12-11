#!/usr/bin/env node
// G11 — leak gate (SPEC §3.1/§3.3, lands with P8).
//   3 full restart cycles: geometry/texture/material/listener counts return
//   to baseline ±2 %; no zombie audio nodes.
//
// The restart cycle is the REAL player path, end to end: Esc → pause menu →
// "Quit run" (endRunNow banks the run, §1.11/§1.12) → run-over screen →
// "New run" (restartRun → destroyRun + startRun, §4.11). No gate-only API:
// if the leak exists, this path finds it.
//
// Method:
//   - Listener counting is instrumented BEFORE any page script runs
//     (addInitScript wraps add/removeEventListener on EventTarget.prototype).
//     The first Esc press is also the audio-boot gesture, so the audio graph
//     (island-level, persistent by design) exists from cycle 1 on; the
//     baseline for the ±2 % comparison is taken AFTER cycle 1 so the
//     one-time audio boot-up is not misread as a leak.
//   - Resource counts: GERANIUM.diag — renderer.info.memory geometries/
//     textures (GPU-side three counters) + unique material uuids + mesh count
//     from a scene walk. One-shot audio nodes: GERANIUM.atmos.oneShots must
//     be 0 at the end (every osc/gain disconnects on 'ended').
//   - Tolerance: ±2 % per count (ceil for integer counts — you cannot leak
//     0.2 of a geometry, and a real leak repeats every cycle).
//
// Run: node tools/gates/g11_leak.mjs   (also part of ./launch.sh gates)

import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.GATE_PORT || 8991);
const CYCLES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const ok = (m, x) => console.log(`ok   ${m}${x ? `  ${x}` : ''}`);
const bad = (m, x) => { console.log(`FAIL ${m}  ${x ?? ''}`); failures.push(m); };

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
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

// Instrument listeners before any page script runs.
await page.addInitScript(() => {
  window.__netListeners = 0;
  const origAdd = EventTarget.prototype.addEventListener;
  const origRemove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (...args) { window.__netListeners++; return origAdd.apply(this, args); };
  EventTarget.prototype.removeEventListener = function (...args) { window.__netListeners--; return origRemove.apply(this, args); };
});

const readState = () => page.evaluate(() => ({
  diag: window.GERANIUM.diag,
  listeners: window.__netListeners,
  oneShots: window.GERANIUM.atmos ? window.GERANIUM.atmos.oneShots : -1,
  audioState: window.GERANIUM.atmos ? window.GERANIUM.atmos.audioState : 'n/a',
}));

/** One full player restart cycle: Esc → Quit run → New run → settled day run. */
const restartCycle = async () => {
  await page.keyboard.press('Escape'); // first press doubles as the audio gesture
  await page.waitForFunction(() => !document.getElementById('pause').hidden, null, { timeout: 10000 });
  const box = await page.locator('#pausequit').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // real pointer events
  await page.waitForFunction(() => !document.getElementById('runover').hidden, null, { timeout: 10000 });
  const box2 = await page.locator('#runovernew').boundingBox();
  await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.waitForFunction(
    () => document.getElementById('runover').hidden
      && window.GERANIUM.dayPhase === 'day'
      && window.GERANIUM.cottageHp > 0,
    null, { timeout: 15000 },
  );
  await sleep(3000); // steady state: pools refilled, no pending loads
};

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.atmos && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 },
  );
  await sleep(2500);

  const boot = await readState();
  console.log(`g11: boot baseline  diag=${JSON.stringify(boot.diag)} listeners=${boot.listeners} oneShots=${boot.oneShots}`);

  // Cycle 1 first (it boots the island-level audio graph), then re-baseline.
  await restartCycle();
  const base = await readState();
  console.log(`g11: post-cycle-1   diag=${JSON.stringify(base.diag)} listeners=${base.listeners} audio=${base.audioState}`);

  for (let c = 2; c <= CYCLES; c++) {
    await restartCycle();
    const s = await readState();
    console.log(`g11: post-cycle-${c}   diag=${JSON.stringify(s.diag)} listeners=${s.listeners} oneShots=${s.oneShots}`);
  }

  const final = await readState();
  const tol = (n) => Math.ceil(Math.abs(n) * 0.02); // ±2 %, integer-count honest
  const counts = ['geometries', 'textures', 'materials', 'meshes'];
  for (const k of counts) {
    const b = base.diag[k], f = final.diag[k];
    if (Math.abs(f - b) <= tol(b)) ok(`${k} back to baseline after ${CYCLES} restarts (±2 %)`, `${b} → ${f}`);
    else bad(`${k} back to baseline after ${CYCLES} restarts (±2 %)`, `${b} → ${f} (Δ${f - b}, tol ±${tol(b)})`);
  }
  if (Math.abs(final.listeners - base.listeners) <= tol(base.listeners)) {
    ok(`listener count stable across restarts (±2 %)`, `${base.listeners} → ${final.listeners}`);
  } else {
    bad(`listener count stable across restarts`, `${base.listeners} → ${final.listeners} (Δ${final.listeners - base.listeners})`);
  }
  if (final.oneShots === 0) ok('zero zombie audio nodes (oneShots = 0)', `audioState=${final.audioState}`);
  else bad('zero zombie audio nodes', `oneShots=${final.oneShots}`);

  const real = errors.filter((e) => !/favicon/i.test(e));
  if (real.length === 0) ok('zero errors across boot + 3 restart cycles');
  else bad('zero errors across boot + 3 restart cycles', real.slice(0, 3).join(' | '));

  console.log(`CSV: ${JSON.stringify({ cycles: CYCLES, baseline: base, final, boot })}`);
} catch (e) {
  bad('gate crashed', String(e && e.message ? e.message : e));
} finally {
  await browser.close();
  server.kill();
}

if (failures.length > 0) {
  console.error(`g11: RED (${failures.length}): ${failures.join(' | ')}`);
  process.exit(1);
}
console.log('g11: GREEN');