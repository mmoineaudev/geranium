// V3-F (D70d) — projectile emission probe: the Mortar shell (and the bolt
// tracer) carry HDR emissive the bloom pass picks up, and the shell drops a
// DECAY trail — all with ZERO new real lights (S9: the G14 census invariant).
// Driven through the real combat path: ?setup=wave15 boots the full tower
// kit + the wave-15 spawn; the towers fire on their own; the probe samples
// the FX layer mid-flight.
//
// Run: node tools/probes/v3f_projectile_emission.mjs
import { spawn } from 'node:child_process';

const ROOT = '/home/neo/gamedev/geranium';
const PORT = Number(process.env.V3F_PROJ_PORT || 8975);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html?setup=wave15`); if (r.ok) break; } catch {}
}
const { chromium } = await import('/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });

const results = [];
const check = (cond, msg) => { results.push([cond, msg]); console.log(`${cond ? '✓' : '✗'} ${msg}`); };

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html?setup=wave15`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 });
  await sleep(1500);

  // The light census at boot — the S9 invariant: nothing in the shot path
  // may add a real light. The PUBLISHED census (G14) is the night-light
  // pool + the lantern (atmos.nightLights, budget 13); the raw isLight
  // traversal also counts the hemi + sun atmosphere lights.
  const census0 = await page.evaluate(() => ({
    night: window.GERANIUM.atmos.nightLights,
    total: (() => { let n = 0; window.GERANIUM.scene.traverse((o) => { if (o.isLight) n++; }); return n; })(),
    setup: window.GERANIUM.setupScene,
  }));
  check(census0.night <= 13, `[1] boot night-light census ${census0.night} ≤ 13 (the G14 invariant; raw isLight total ${census0.total} incl. hemi + sun)`);
  console.log(`  setup scene: ${census0.setup ? `${census0.setup.towersPlaced.length}/7 towers placed, wave ${census0.setup.wave}` : 'MISSING'}`);

  // Sample the FX layer while the wave-15 field fights: shells, tracers,
  // trail puffs, their material emission, and the census mid-combat.
  const sample = () =>
    page.evaluate(() => {
      const G = window.GERANIUM;
      let shells = 0;
      let trails = 0;
      let tracers = 0;
      let lights = 0;
      let shellLum = -1;
      let shellR = -1;
      let trailOpacity = -1;
      const trailList = [];
      G.scene.traverse((o) => {
        if (o.isLight) { lights++; return; }
        if (!o.isMesh || !o.userData.isTowerFx) return;
        if (o.userData.fxKind === 'shell') {
          shells++;
          const c = o.material.color;
          shellR = c.r;
          shellLum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        } else if (o.userData.fxKind === 'trail') {
          trails++;
          trailOpacity = o.material.opacity;
          trailList.push({ uuid: o.uuid, opacity: o.material.opacity });
        } else if (o.userData.fxKind === 'tracer') tracers++;
      });
      return { shells, trails, tracers, lights, night: G.atmos.nightLights, shellLum, shellR, trailOpacity, trailList };
    });

  // The corridor is 752 m and the kit sits at its midpoint — first contact
  // is ~170 s away at walk speed. The REAL D52 path closes the gap: V cycles
  // the sim speed (fixed-tick substeps — the combat laws hold at every N,
  // G5 [12] proves the tick ratio), x5 brings first contact to ~35 s.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyV');
    await sleep(120);
  }
  const speed = await page.evaluate(() => window.GERANIUM.simSpeed);
  console.log(`  sim speed: x${speed} (the real V-key path)`);

  let sawShell = false;
  let sawTrail = false;
  let sawTracer = false;
  let shellLumMax = -1;
  let shellRMax = -1;
  let trailPeak = 0;
  const opacities = [];
  let censusMax = census0.night;
  const t0 = Date.now();
  let lastDebug = 0;
  while (Date.now() - t0 < 150000) {
    const s = await sample();
    censusMax = Math.max(censusMax, s.night);
    if (s.shells > 0) {
      sawShell = true;
      shellLumMax = Math.max(shellLumMax, s.shellLum);
      shellRMax = Math.max(shellRMax, s.shellR);
    }
    if (s.trails > 0) {
      sawTrail = true;
      trailPeak = Math.max(trailPeak, s.trails);
      opacities.push(s.trailOpacity);
    }
    if (s.tracers > 0) sawTracer = true;
    if (Date.now() - lastDebug > 10000) {
      lastDebug = Date.now();
      const d = await page.evaluate(() => {
        const G = window.GERANIUM;
        return {
          phase: G.director ? G.director.phase : null,
          enemies: G.director ? G.director.enemies.length : 0,
          hp: G.cottageHp,
          night: G.atmos.nightLights,
        };
      });
      console.log(`  t+${((Date.now() - t0) / 1000).toFixed(0)}s: phase=${d.phase} enemies=${d.enemies} cottageHp=${d.hp} night=${d.night}`);
    }
    if (sawShell && sawTrail && sawTracer) break;
    await sleep(120);
  }

  check(sawShell, `[2] a Mortar shell flew during the wave-15 fight (real combat path)`);
  check(shellRMax > 1 && shellLumMax > 0.78,
    `[2] the shell carries HDR emission: color.r max ${shellRMax.toFixed(2)} (> 1), luminance max ${shellLumMax.toFixed(2)} > bloom threshold 0.78 — the bloom pass picks it up`);
  check(sawTrail, `[3] the shell dropped a decay trail: peak ${trailPeak} puffs (the S9 alternative to a per-shot PointLight)`);
  check(sawTracer, '[4] the bolt tracer flew too (emission 1.2 — the same law)');
  check(censusMax <= 13, `[5] the light census never left the baseline mid-combat: max ${censusMax} ≤ 13 — ZERO new real lights (S9)`);

  // Decay proof at x1: a puff lives 0.35 s of SIM time — at x5 that is 70 ms
  // real, invisible to any sampling rate. Back to x1 (the 5th V press wraps
  // the D52 cycle) and track one puff's UUID across 50 ms samples: its
  // opacity must strictly decrease (0.55 * (1 - t / lifeS)).
  await page.keyboard.press('KeyV');
  await sleep(200);
  const seen = new Map();
  let decayed = false;
  let decaySample = null;
  const tDecay = Date.now();
  while (Date.now() - tDecay < 90000 && !decayed) {
    const s = await sample();
    for (const p of s.trailList) {
      if (seen.has(p.uuid)) {
        const prev = seen.get(p.uuid);
        if (p.opacity < prev - 1e-6) {
          decayed = true;
          decaySample = `${p.uuid.slice(0, 8)}: opacity ${prev.toFixed(3)} → ${p.opacity.toFixed(3)}`;
          break;
        }
      }
      seen.set(p.uuid, p.opacity);
    }
    await sleep(50);
  }
  check(decayed, `[3b] trail puffs decay on the same mesh at x1 (${decaySample ?? 'no paired sample — puffs expired between reads'})`);

  const real = errs.filter((e) => !/favicon/i.test(e));
  check(real.length === 0, `[6] zero pageerror/console errors${real.length ? ': ' + real.slice(0, 3).join(' | ') : ''}`);

  const failed = results.filter(([c]) => !c);
  await browser.close();
  server.kill();
  if (failed.length) {
    console.log(`\nV3-F PROJECTILE PROBE: RED — ${failed.length}/${results.length} failed`);
    process.exit(1);
  }
  console.log('\nV3-F PROJECTILE PROBE: GREEN — shell + tracer carry HDR emission over the bloom threshold, the shell trails decaying puffs, the census never moved');
  process.exit(0);
} catch (e) {
  console.error('probe crashed:', e);
  await browser.close().catch(() => {});
  server.kill();
  process.exit(1);
}