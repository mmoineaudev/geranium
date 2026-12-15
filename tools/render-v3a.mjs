#!/usr/bin/env node
// V3-A (D67) — owner-review renders for the map rework.
//
//   node tools/render-v3a.mjs            (OUT env overrides docs/renders/v3a)
//
// The V2-A render-gate pattern: the owner rules on the LAYOUT from pictures plus
// the published stats block (see tools/gates/g3_path.mjs + the card), so this
// harness shoots the poses that decision needs and nothing else:
//   1. v3a-day-overview       — nadir, whole island, daylight (layout + relief)
//   2. v3a-day-oblique        — 45° oblique over the south-west, relief read
//   3. v3a-night-overview     — same nadir pose at night (D48 readability)
//   4. v3a-river-source       — the spring on the mountain flank, looking down
//   5. v3a-river-mouth        — the outfall at the sea, looking back upstream
//   6. v3a-river-ford         — the single crossing: ford + the road through it
//   7. v3a-turn-south-switchback — SHARP 83°/88° pair at (156,280)/(172,256)
//   8. v3a-turn-west-scurve   — the 66°/60°/40° S at the hill foot
//   9. v3a-turn-east-saw      — the 4-tooth east descent (74–82°)
//
// Every shot rides the view manager's getPose override + GERANIUM.renderSceneNow
// (the loop's exact render path, D61 composer included) and reads the frame back
// in ONE evaluate (no preserveDrawingBuffer). Guards fail loudly on a blank
// frame — a render gate never ships a black picture.
import { chromium } from '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.RENDER_PORT || 8994);
const OUT = process.env.OUT || `${ROOT}/docs/renders/v3a`;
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
  console.error('render-v3a: dev server never came up');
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
    () => window.GERANIUM && window.GERANIUM.atmos && window.GERANIUM.riverMesh,
    null,
    { timeout: 120000 },
  );
  await sleep(2500); // steady state (props + scatter settle)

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

  async function shoot(name, pose, guard = { minDistinct: 10, minLum: 5 }) {
    await page.evaluate((p) => {
      const vm = window.GERANIUM.view;
      if (!vm.__origGetPose) vm.__origGetPose = vm.getPose.bind(vm);
      vm.getPose = () => p;
    }, pose);
    await sleep(800);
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
    shots.push({ name, ...shot, url: undefined });
    if (shot.distinct < guard.minDistinct || shot.meanLum < guard.minLum) {
      throw new Error(`${name}: frame looks blank (${shot.distinct} colours, mean L ${shot.meanLum.toFixed(1)})`);
    }
    return shot;
  }

  // Poses are computed IN-PAGE (surfaceY lives on the live island object; a
  // function cannot cross the evaluate boundary).
  const poseFor = (kind, args) =>
    page.evaluate(
      ({ kind, args }) => {
        const G = window.GERANIUM;
        const rv = G.island.meta.river;
        const sy = (x, z) => G.island.surfaceY(Math.floor(x), Math.floor(z));
        let eye;
        let target;
        if (kind === 'source') {
          const s0 = rv.source;
          eye = [s0.x - 12, sy(s0.x, s0.z) + 13, s0.z - 9];
          const p = rv.points[Math.min(rv.points.length - 1, 14)];
          target = [p[0], p[2], p[1]];
        } else if (kind === 'mouth') {
          const mo = rv.mouth;
          eye = [mo.x + 16, 15, mo.z + 18];
          const p = rv.points[Math.max(0, rv.points.length - 34)];
          target = [p[0], Math.max(2, p[2] + 2), p[1]];
        } else if (kind === 'ford') {
          const f = rv.ford;
          eye = [f.x - 24, f.y + 20, f.z - 22];
          target = [f.x, f.y, f.z];
        } else if (kind === 'turn') {
          const [x, z] = args;
          const y = sy(x, z);
          eye = [x - 28, y + 32, z - 28];
          target = [x, y, z];
        }
        const V3 = G.camera.position.constructor;
        const M4 = G.camera.matrixWorld.constructor;
        const Q = G.camera.quaternion.constructor;
        const m = new M4();
        m.lookAt(new V3(eye[0], eye[1], eye[2]), new V3(target[0], target[1], target[2]), new V3(0, 1, 0));
        const q = new Q();
        q.setFromRotationMatrix(m);
        return { pos: { x: eye[0], y: eye[1], z: eye[2] }, quat: [q.x, q.y, q.z, q.w] };
      },
      { kind, args },
    );

  // --- 1. day overview (nadir) ------------------------------------------------
  await shoot('v3a-day-overview', { pos: { x: 192, y: 330, z: 192 }, quat: nadirQuat }, { minDistinct: 40, minLum: 45 });

  // --- 2. day oblique over the south-west (relief read) -----------------------
  await shoot('v3a-day-oblique', await lookAtPose([40, 150, 40], [200, 10, 200]), {
    minDistinct: 40,
    minLum: 35,
  });

  // --- 3. night overview (real bell → real dusk at x5, no cheat hooks) --------
  await page.evaluate(() => window.GERANIUM.dayCycle.ringBell());
  await page.keyboard.press('KeyV');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => window.GERANIUM.atmos.phase === 'night', null, { timeout: 180000 });
  await page.waitForFunction(() => window.GERANIUM.atmos.daylight < 0.05, null, { timeout: 60000 });
  await sleep(2500);
  await shoot('v3a-night-overview', { pos: { x: 192, y: 330, z: 192 }, quat: nadirQuat }, { minDistinct: 25, minLum: 8 });

  // --- 4-6. river source / mouth / ford --------------------------------------
  await shoot('v3a-river-source', await poseFor('source'), { minDistinct: 25, minLum: 12 });
  await shoot('v3a-river-mouth', await poseFor('mouth'), { minDistinct: 25, minLum: 12 });
  await shoot('v3a-river-ford', await poseFor('ford'), { minDistinct: 25, minLum: 12 });

  // --- 7-9. turn close-ups ----------------------------------------------------
  for (const [name, xy] of [
    ['v3a-turn-south-switchback', [156, 280]],
    ['v3a-turn-west-scurve', [122, 196]],
    ['v3a-turn-east-saw', [306, 238]],
  ]) {
    await shoot(name, await poseFor('turn', xy), { minDistinct: 25, minLum: 15 });
  }

  if (errors.length) throw new Error(`page errors during renders: ${errors.slice(0, 3).join(' | ')}`);
} catch (err) {
  console.error(`render-v3a: FAILED — ${err.message}`);
  await browser.close().catch(() => {});
  server.kill('SIGTERM');
  process.exit(1);
}

await browser.close().catch(() => {});
server.kill('SIGTERM');
console.log(`\nrender-v3a: ${shots.length} shots → ${OUT}`);
for (const s of shots) console.log(`  ${s.name}.png  ${s.distinct} colours · mean L ${s.meanLum.toFixed(1)} · ${s.drawCalls} draws`);
