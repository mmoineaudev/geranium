#!/usr/bin/env node
// V3-C (D69) — spawn-zone factory dressing renders (working harness).
//
//   node tools/render-v3c.mjs            (OUT env overrides docs/renders/v3c)
//
// Same pattern as tools/render-v3a.mjs: view-manager getPose override +
// GERANIUM.renderSceneNow (the loop's exact render path), one evaluate per
// frame (no preserveDrawingBuffer), blank-frame guards fail loudly.
import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.RENDER_PORT || 8997);
const OUT = process.env.OUT || `${ROOT}/docs/renders/v3c`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: ROOT,
  stdio: 'ignore',
});
let up = false;
for (let i = 0; i < 40 && !up; i++) {
  await sleep(250);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
    up = r.ok;
  } catch {
    /* not yet */
  }
}
if (!up) {
  console.error('render-v3c: dev server never came up');
  process.exit(1);
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(`console: ${m.text()}`);
});

const shots = [];
try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.atmos && window.GERANIUM.island,
    null,
    { timeout: 120000 },
  );
  await sleep(3000);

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

  async function shoot(name, pose, guard = { minDistinct: 10, minLum: 5 }) {
    await page.evaluate((p) => {
      const vm = window.GERANIUM.view;
      if (!vm.__origGetPose) vm.__origGetPose = vm.getPose.bind(vm);
      vm.getPose = () => p;
    }, pose);
    await sleep(700);
    const shot = await page.evaluate(() => {
      const G = window.GERANIUM;
      const canvas = G.renderer.domElement;
      G.renderSceneNow();
      const url = canvas.toDataURL('image/png');
      const c2 = document.createElement('canvas');
      c2.width = canvas.width;
      c2.height = canvas.height;
      const ctx = c2.getContext('2d');
      ctx.drawImage(canvas, 0, 0);
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      let lum = 0;
      for (let i = 0; i < d.length; i += 4) {
        colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
        lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      }
      return { url, distinct: colors.size, meanLum: lum / (d.length / 4), drawCalls: G.drawCalls };
    });
    writeFileSync(`${OUT}/${name}.png`, Buffer.from(shot.url.split(',')[1], 'base64'));
    const line = `${name}: ${shot.distinct} colours, mean L ${shot.meanLum.toFixed(1)}, draws ${shot.drawCalls}`;
    console.log(`shot ${line}`);
    shots.push({ name, distinct: shot.distinct, meanLum: shot.meanLum, drawCalls: shot.drawCalls });
    if (shot.distinct < guard.minDistinct || shot.meanLum < guard.minLum) {
      throw new Error(`${name}: frame looks blank (${shot.distinct} colours, mean L ${shot.meanLum.toFixed(1)})`);
    }
  }

  const GZ = { x: 8, z: 192 }; // gate tile
  const field = { x: 17, z: 192 }; // zone centroid

  // day: oblique from the east-south-east, looking at the gate field, plus the
  // eye-level walk up the road (what the player sees arriving from the cottage)
  const dayPoses = [
    ['v3c-spawn-field-day', [field.x + 52, 34, field.z + 34], [GZ.x + 4, 12, GZ.z + 2]],
    ['v3c-spawn-mouth-day', [GZ.x + 26, 22, GZ.z + 20], [GZ.x + 3, 12, GZ.z]],
    ['v3c-spawn-aerial-day', [field.x - 6, 86, field.z + 46], [GZ.x + 6, 8, GZ.z + 2]],
    ['v3c-spawn-road-day', [30.5, 10.7, 199.5], [GZ.x + 4, 12.5, GZ.z]],
  ];
  for (const [name, eye, target] of dayPoses) {
    await shoot(name, await lookAtPose(eye, target), { minDistinct: 30, minLum: 25 });
  }

  // night: same poses after a real bell → dusk → night
  await page.evaluate(() => window.GERANIUM.dayCycle.ringBell());
  await page.keyboard.press('KeyV');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.GERANIUM.atmos.phase === 'night', null, { timeout: 180000 });
  await page.waitForFunction(() => window.GERANIUM.atmos.daylight < 0.05, null, { timeout: 60000 });
  await sleep(2500);
  const nightPoses = [
    ['v3c-spawn-field-night', [field.x + 52, 34, field.z + 34], [GZ.x + 4, 12, GZ.z + 2]],
    ['v3c-spawn-mouth-night', [GZ.x + 26, 22, GZ.z + 20], [GZ.x + 3, 12, GZ.z]],
    ['v3c-spawn-aerial-night', [field.x - 6, 86, field.z + 46], [GZ.x + 6, 8, GZ.z + 2]],
    ['v3c-spawn-road-night', [30.5, 10.7, 199.5], [GZ.x + 4, 12.5, GZ.z]],
  ];
  for (const [name, eye, target] of nightPoses) {
    await shoot(name, await lookAtPose(eye, target), { minDistinct: 20, minLum: 6 });
  }

  if (errors.length) throw new Error(`page errors during renders: ${errors.slice(0, 3).join(' | ')}`);
} catch (err) {
  console.error(`render-v3c: FAILED — ${err.message}`);
  await browser.close().catch(() => {});
  server.kill('SIGTERM');
  process.exit(1);
}

await browser.close().catch(() => {});
server.kill('SIGTERM');
console.log(`\nrender-v3c: ${shots.length} shots → ${OUT}`);
for (const s of shots) console.log(`  ${s.name}.png  ${s.distinct} colours · mean L ${s.meanLum.toFixed(1)} · ${s.drawCalls} draws`);
