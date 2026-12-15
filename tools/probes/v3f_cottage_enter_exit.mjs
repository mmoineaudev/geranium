// V3-F (D70a) — cottage enter/exit probe, V2-D style: the owner's real flow
// under headless chromium through the REAL key path — boot at the doorstep,
// F enters, real W walk into the room, real S walk back to the interior
// glass-door trigger, F steps out, F re-enters. Every leg samples the live
// mover position; sample counts are published (the acceptance ask).
//
// Run: node tools/probes/v3f_cottage_enter_exit.mjs
import { spawn } from 'node:child_process';

const ROOT = '/home/neo/gamedev/geranium';
const PORT = Number(process.env.V3F_PROBE_PORT || 8971);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: ROOT, stdio: 'ignore',
});
for (let i = 0; i < 40; i++) {
  await sleep(250);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) break; } catch {}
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

const readState = () =>
  page.evaluate(async () => {
    const G = window.GERANIUM;
    const leg = await import('/src/world/interior.js');
    const p = G.player.state.pos;
    // Zone containment recomputed from the published constants — the
    // GERANIUM.interior getter exposes the zones, not the closures.
    const inInner =
      p.x >= leg.INNER_DOOR_ZONE.minX && p.x <= leg.INNER_DOOR_ZONE.maxX &&
      p.z >= leg.INNER_DOOR_ZONE.minZ && p.z <= leg.INNER_DOOR_ZONE.maxZ;
    let inOuter = null;
    if (G.interior) {
      const z = G.interior.exteriorDoorZone;
      const dx = p.x - z.cx;
      const dz = p.z - z.cz;
      const lx = dx * Math.cos(z.yaw) - dz * Math.sin(z.yaw);
      const lz = dx * Math.sin(z.yaw) + dz * Math.cos(z.yaw); // zone-centre frame, ±depth/2
      inOuter =
        Math.abs(lx) <= leg.DOOR_ZONE_HALF_W_M &&
        Math.abs(lz) <= leg.DOOR_ZONE_DEPTH_M / 2;
    }
    return {
      inside: G.inside,
      renderTarget: G.renderTarget,
      mode: G.viewMode,
      x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3),
      inInner, inOuter,
      shopOpen: G.shopOpen,
    };
  });

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 });
  await sleep(1500);

  // Tab → FPS through the real key path; land.
  await page.keyboard.press('Tab');
  let landed = false;
  for (let i = 0; i < 40 && !landed; i++) {
    landed = await page.evaluate(() => window.GERANIUM.viewMode === 'fps');
    if (!landed) await sleep(100);
  }
  check(landed, '[1] Tab → FPS landed');

  // [2] OUTSIDE sample: the boot spawn stands on the doorstep (D43) — inside
  // the exterior door zone, F is the published enter binding.
  const out = await readState();
  const inExtZone = out.inOuter;
  check(!out.inside && out.renderTarget === 'island', `[2] outside on boot: inside=${out.inside} render=${out.renderTarget} pos (${out.x}, ${out.z})`);
  check(inExtZone === true, `[2] boot spawn inside the exterior door zone (F enters from here)`);

  // [3] F ENTERS — the real key path.
  await page.keyboard.press('KeyF');
  let inReady = true;
  try {
    await page.waitForFunction(() => window.GERANIUM.renderTarget === 'interior', null, { timeout: 5000 });
  } catch { inReady = false; }
  await sleep(200);
  const ent = await readState();
  check(inReady && ent.inside && ent.renderTarget === 'interior',
    `[3] F at the doorstep enters: inside=${ent.inside} render=${ent.renderTarget} pos (${ent.x}, ${ent.y}, ${ent.z})`);

  // [4] REAL W walk into the room (enter yaw = π → forward +Z). Sample the
  // trajectory every 150 ms while the key is held.
  const samples = [];
  await page.keyboard.down('KeyW');
  const t0 = Date.now();
  while (Date.now() - t0 < 2200) {
    await sleep(150);
    samples.push(await readState());
  }
  await page.keyboard.up('KeyW');
  await sleep(150);
  const walkedIn = await readState();
  const zGain = walkedIn.z - ent.z;
  check(samples.length >= 6 && zGain > 1.0 && walkedIn.z > 4.9,
    `[4] real W walk into the room: ${samples.length} samples, z ${ent.z.toFixed(2)} → ${walkedIn.z.toFixed(2)} (Δ ${zGain.toFixed(2)} m), inInnerDoorZone=${walkedIn.inInner}`);

  // [5] REAL S walk back to the interior glass-door trigger (same axis).
  const back = [];
  await page.keyboard.down('KeyS');
  const t1 = Date.now();
  while (Date.now() - t1 < 2200) {
    await sleep(150);
    back.push(await readState());
  }
  await page.keyboard.up('KeyS');
  await sleep(150);
  const atDoor = await readState();
  check(atDoor.inInner === true,
    `[5] walked back to the interior trigger: ${back.length} samples, pos (${atDoor.x}, ${atDoor.z}), inInnerDoorZone=${atDoor.inInner}`);

  // [6] F EXITS — the D70a law: F at the interior glass-door zone steps out.
  await page.keyboard.press('KeyF');
  let outReady = true;
  try {
    await page.waitForFunction(() => window.GERANIUM.renderTarget === 'island', null, { timeout: 5000 });
  } catch { outReady = false; }
  await sleep(200);
  const ext = await readState();
  const zoneG = await page.evaluate(() => window.GERANIUM.interior.exteriorDoorZone);
  const backAtDoor = Math.abs(ext.x - zoneG.cx) < 2.5 && Math.abs(ext.z - zoneG.cz) < 2.5;
  check(outReady && !ext.inside && ext.renderTarget === 'island' && backAtDoor,
    `[6] F at the interior trigger exits: inside=${ext.inside} render=${ext.renderTarget}, resumed outside at (${ext.x}, ${ext.z})`);

  // [7] F RE-ENTERS — the cycle repeats, no state drift.
  await page.keyboard.press('KeyF');
  try { await page.waitForFunction(() => window.GERANIUM.renderTarget === 'interior', null, { timeout: 5000 }); } catch {}
  await sleep(200);
  const re = await readState();
  check(re.inside && re.renderTarget === 'interior',
    `[7] F re-enters: inside=${re.inside} render=${re.renderTarget} pos (${re.x}, ${re.z})`);

  // [8] zero page/console errors across the whole window.
  const real = errs.filter((e) => !/favicon/i.test(e));
  check(real.length === 0, `[8] zero pageerror/console errors${real.length ? ': ' + real.slice(0, 3).join(' | ') : ''}`);

  console.log(`\nsample counts — enter walk: ${samples.length}, exit walk: ${back.length}, state reads: ${samples.length + back.length + 5}`);
  const failed = results.filter(([c]) => !c);
  await browser.close();
  server.kill();
  if (failed.length) {
    console.log(`\nV3-F ENTER/EXIT PROBE: RED — ${failed.length}/${results.length} failed`);
    process.exit(1);
  }
  console.log('\nV3-F ENTER/EXIT PROBE: GREEN — enter → walk in → walk to trigger → F exits → re-enter, all through the real key path');
  process.exit(0);
} catch (e) {
  console.error('probe crashed:', e);
  await browser.close().catch(() => {});
  server.kill();
  process.exit(1);
}