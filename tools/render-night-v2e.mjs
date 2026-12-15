#!/usr/bin/env node
// V2-E (D47/D48/D61) — night lighting owner-review renders.
//
// Captures the night-visibility + bloom evidence the owner signs off on:
//   1. v2e-day-bloom-sanity   — day overview, bloom ON (no wash on bright scenes)
//   2. v2e-night-spawn-lantern — the player lantern pool at the doorstep + yard
//                                 lanterns (D47: shadowed items readable)
//   3. v2e-night-bloom-off     — same pose, bloom OFF (A/B for the owner tune)
//   4. v2e-night-shadow-readability — moon+hemi-only ground/props, no lantern
//                                 in frame centre (D48 floor proof)
//   5. v2e-night-overview      — high pose: corridor lantern lines + the 12
//                                 beacon glows (census to the cap, D47)
//
// Harness: the gates' own pattern (python3 http.server + playwright chromium
// swiftshader). Poses ride the getPose() override on the view manager; each
// shot re-renders through GERANIUM.renderSceneNow() — the loop's EXACT render
// path (composer when enabled, D61) — and reads back in ONE evaluate (no
// preserveDrawingBuffer: the drawing buffer dies after compositing).
//
// Run: node tools/render-night-v2e.mjs   (OUT env overrides the dir)
import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.RENDER_PORT || 8993);
const OUT = process.env.OUT || `${ROOT}/docs/renders/v2e`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let up = false;
for (let i = 0; i < 40 && !up; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); up = r.ok; } catch {}
}
if (!up) { console.error('server never came up'); process.exit(1); }

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(`console: ${m.text()}`); });

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.atmos && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 },
  );
  await sleep(2500); // steady state

  const nadirQuat = await page.evaluate(() => window.GERANIUM.view.getPose().quat);

  const lookAtPose = (eye, target) =>
    page.evaluate(([e, t]) => {
      const G = window.GERANIUM;
      const V3 = G.camera.position.constructor;
      const M4 = G.camera.matrixWorld.constructor;
      const Q = G.camera.quaternion.constructor;
      const m = new M4();
      m.lookAt(new V3(e[0], e[1], e[2]), new V3(t[0], t[1], t[2]), new V3(0, 1, 0));
      const q = new Q();
      q.setFromRotationMatrix(m);
      return { pos: { x: e[0], y: e[1], z: e[2] }, quat: [q.x, q.y, q.z, q.w] };
    }, [eye, target]);

  async function shoot(name, pose, guard = { minDistinct: 10, minLum: 3 }) {
    await page.evaluate((p) => {
      const vm = window.GERANIUM.view;
      if (!vm.__origGetPose) vm.__origGetPose = vm.getPose.bind(vm);
      vm.getPose = () => p;
    }, pose);
    await sleep(700); // a few real frames at the new pose
    const shot = await page.evaluate(() => {
      const G = window.GERANIUM;
      const canvas = G.renderer.domElement;
      G.renderSceneNow(); // the loop's exact path — composer when enabled (D61)
      const url = canvas.toDataURL('image/png'); // same task — buffer still valid
      const c2 = document.createElement('canvas');
      c2.width = canvas.width; c2.height = canvas.height;
      const ctx = c2.getContext('2d');
      ctx.drawImage(canvas, 0, 0);
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      let lum = 0, minChan = 255;
      const n = d.length / 4;
      for (let i = 0; i < d.length; i += 4) {
        colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
        lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        minChan = Math.min(minChan, d[i], d[i + 1], d[i + 2]);
      }
      return { url, distinct: colors.size, meanLum: lum / n, minChan, drawCalls: G.drawCalls };
    });
    writeFileSync(`${OUT}/${name}.png`, Buffer.from(shot.url.split(',')[1], 'base64'));
    console.log(`shot ${name}: ${shot.distinct} colours, mean L ${shot.meanLum.toFixed(1)}, minChan ${shot.minChan}, draws ${shot.drawCalls}`);
    if (shot.distinct < guard.minDistinct || shot.meanLum < guard.minLum) {
      throw new Error(`${name}: frame looks blank (${shot.distinct} colours, mean L ${shot.meanLum.toFixed(1)})`);
    }
    return shot;
  }

  // --- 1. day overview, bloom ON (sanity: no wash on the bright scene) -------
  await shoot('v2e-day-bloom-sanity', { pos: { x: 192, y: 300, z: 192 }, quat: nadirQuat },
    { minDistinct: 40, minLum: 40 });

  // --- night: real bell → real dusk window at x5 (D38 KeyV cycle) -----------
  await page.evaluate(() => window.GERANIUM.dayCycle.ringBell());
  await page.keyboard.press('KeyV'); // x1 → x2
  await page.keyboard.press('KeyV'); // x2 → x5
  await page.waitForFunction(() => window.GERANIUM.atmos.phase === 'night', null, { timeout: 120000 });
  await page.waitForFunction(() => window.GERANIUM.atmos.daylight < 0.05, null, { timeout: 60000 });
  await sleep(2000); // night-light pool eases in
  // Palette convergence: cur lerps toward PAL_NIGHT over ~1 s of sim time
  // (atmosphere update k = dt·2.5). Headless frames are slow, so wait the
  // blend out — bounded, soft (the shots are still valid mid-blend).
  try {
    await page.waitForFunction(
      () => Math.abs(window.GERANIUM.atmos.moonIntensity - 0.34) < 0.01
        && Math.abs(window.GERANIUM.atmos.hemiIntensity - 0.45) < 0.01,
      null, { timeout: 30000 },
    );
  } catch { console.log('WARN: palette blend did not converge in 30 s — shooting mid-blend'); }

  // 12 beacons around the yard through the REAL place API (census to the cap,
  // D47) — then wait loop frames for structWorld.sync → atmos pool pickup.
  const census = await page.evaluate(() => {
    const G = window.GERANIUM;
    G.builder.credit(100000, 'v2e:renders');
    const cot = G.island.meta.cottage;
    let placed = 0;
    outer:
    for (let r = 0; r <= 40; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const res = G.builder.place('amber_beacon', Math.floor(cot.x) + dx, Math.floor(cot.z) + dz);
          if (res.ok) { placed++; if (placed >= 12) break outer; }
        }
      }
    }
    return placed;
  });
  await page.waitForFunction(() => window.GERANIUM.atmos.nightLights >= 13, null, { timeout: 30000 })
    .catch(() => console.log('WARN: census did not reach 13 in 30 s — pool pickup slow'));
  const settled = await page.evaluate(() => window.GERANIUM.atmos.nightLights);
  console.log(`census: ${census} beacons placed, nightLights=${settled} (13 = cap, D47)`);

  // Live geometry for the poses (never hardcoded).
  const geo = await page.evaluate(() => {
    const G = window.GERANIUM;
    const cot = G.island.meta.cottage;
    const p = G.player.state.pos;
    // nearest yard lantern anchor to the cottage (the D46 8/8 yard ring)
    let yard = null, yd = 1e9;
    for (const a of G.island.meta.lanterns.anchors) {
      const d = Math.hypot(a.x - cot.x, a.z - cot.z);
      if (d < yd) { yd = d; yard = a; }
    }
    const sy = (x, z) => G.island.surfaceY(Math.floor(x), Math.floor(z));
    return { cot, player: { x: p.x, y: p.y, z: p.z }, yard, yd, syDoor: sy(p.x, p.z) };
  });

  // --- 2. night spawn/doorstep: the lantern pool + yard lanterns (D47) -------
  // Eye ~2.2 m up, 7 m back from the player along the door normal, looking at
  // the player's feet → the lantern pool fills the frame centre.
  {
    const yaw = geo.cot.doorYaw;
    const dirX = Math.sin(yaw), dirZ = Math.cos(yaw);
    const eye = [geo.player.x - dirX * 7 + 2, geo.syDoor + 2.2, geo.player.z - dirZ * 7 + 2];
    const target = [geo.player.x, geo.syDoor, geo.player.z];
    await shoot('v2e-night-spawn-lantern', await lookAtPose(eye, target), { minDistinct: 12, minLum: 4 });
  }

  // --- 3. same pose, bloom OFF (A/B for the owner tune) ----------------------
  await page.evaluate(() => window.GERANIUM.setBloomEnabled(false));
  await sleep(400);
  {
    const yaw = geo.cot.doorYaw;
    const dirX = Math.sin(yaw), dirZ = Math.cos(yaw);
    const eye = [geo.player.x - dirX * 7 + 2, geo.syDoor + 2.2, geo.player.z - dirZ * 7 + 2];
    const target = [geo.player.x, geo.syDoor, geo.player.z];
    await shoot('v2e-night-bloom-off', await lookAtPose(eye, target), { minDistinct: 12, minLum: 4 });
  }
  await page.evaluate(() => window.GERANIUM.setBloomEnabled(true));
  await sleep(400);

  // --- 4. shadow readability: moon+hemi only, lantern pool behind camera ----
  // Eye 8 m out from the player, looking AWAY across ~30 m of terrain+props
  // (lantern distance 17 → the frame centre is floor-only moonlight, D48).
  // Both ends sample the live surface — never hardcoded heights.
  {
    const pose = await page.evaluate(() => {
      const G = window.GERANIUM;
      const p = G.player.state.pos;
      const sy = (x, z) => G.island.surfaceY(Math.floor(x), Math.floor(z));
      const V3 = G.camera.position.constructor;
      const M4 = G.camera.matrixWorld.constructor;
      const Q = G.camera.quaternion.constructor;
      const eye = new V3(p.x + 8, sy(p.x + 8, p.z - 4) + 3, p.z - 4);
      const tx = p.x + 34, tz = p.z - 22;
      const target = new V3(tx, sy(tx, tz), tz);
      const m = new M4();
      m.lookAt(eye, target, new V3(0, 1, 0));
      const q = new Q();
      q.setFromRotationMatrix(m);
      return { pos: { x: eye.x, y: eye.y, z: eye.z }, quat: [q.x, q.y, q.z, q.w] };
    });
    await shoot('v2e-night-shadow-readability', pose, { minDistinct: 10, minLum: 3 });
  }

  // --- 5. night overview: corridor lantern lines + beacon glows --------------
  await shoot('v2e-night-overview', { pos: { x: 188, y: 170, z: 250 }, quat: nadirQuat },
    { minDistinct: 10, minLum: 5 });

  if (errors.length) { console.log(`WARN ${errors.length} page error(s):`); errors.slice(0, 5).forEach((e) => console.log('  ' + e)); }
  console.log(`renders written to ${OUT}`);
} finally {
  await browser.close().catch(() => {});
  server.kill('SIGTERM');
}