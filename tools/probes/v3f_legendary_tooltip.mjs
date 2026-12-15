// V3-F (D71) — collectible tooltip probe: the aim ray (TD hover + FPS
// centre-ray primary) hits a legendary gem → the tooltip shows the
// discovery-popup copy (name + effect). Real input paths only: the TD hover
// rides real mouse moves (mouseNdc), the FPS aim rides pointer lock + real
// mousemove deltas (the controller's own look path). Discovered gems never
// tooltip. Zero pageerrors.
//
// Run: node tools/probes/v3f_legendary_tooltip.mjs
import { spawn } from 'node:child_process';

const ROOT = '/home/neo/gamedev/geranium';
const PORT = Number(process.env.V3F_TIP_PORT || 8974);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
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

const tipState = () =>
  page.evaluate(() => {
    const el = document.getElementById('legendtip');
    return { hidden: el.hidden, text: el.textContent };
  });

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 });
  await sleep(1500);

  // The five gem world positions — read off the LIVE instance matrices (the
  // rendered truth, not a recompute). Positions are bob-stable (the bob is
  // scale-only, legendaryview.write).
  const gems = await page.evaluate(async () => {
    const THREE = await import('three');
    const G = window.GERANIUM;
    let mesh = null;
    G.scene.traverse((o) => {
      if (o.isInstancedMesh && o.userData.isLegendaryMarker && o.geometry.type === 'OctahedronGeometry') mesh = o;
    });
    if (!mesh) return null;
    const m4 = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const out = [];
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m4);
      p.setFromMatrixPosition(m4);
      out.push({ x: p.x, y: p.y, z: p.z });
    }
    return out;
  });
  check(gems && gems.length === 5, `[1] five gem markers read off the live instance matrices (${gems ? gems.length : 0})`);

  // The copy set — every admissible tooltip text (name — effect).
  const copySet = await page.evaluate(async () => {
    const leg = await import('/src/world/legendaries.js');
    return Object.values(leg.LEGENDARIES).map((d) => `${d.name} — ${d.effect}`);
  });

  // [2] TD hover: the rig orbits an independent pan target — walk it to a
  // gem with the REAL TD pan keys (W/S/A/D, screen-relative at the boot az=0
  // nadir: W −Z, S +Z, A −X, D +X), then the real mouse hover is the aim the
  // tooltip reads (mouseNdc → the same ray as the FPS centre-ray).
  const panToGem = async (g, maxMs = 30000) => {
    const t0 = Date.now();
    const keys = { up: false, down: false, left: false, right: false };
    const set = async (name, on) => {
      if (keys[name] === on) return;
      keys[name] = on;
      await page.keyboard[on ? 'down' : 'up'](
        name === 'up' ? 'KeyW' : name === 'down' ? 'KeyS' : name === 'left' ? 'KeyA' : 'KeyD',
      );
    };
    try {
      while (Date.now() - t0 < maxMs) {
        const s = await page.evaluate(([gx, gz]) => {
          const G = window.GERANIUM;
          const t = G.view.target;
          return { tx: t.x, tz: t.z, az: G.view.azimuth };
        }, [g.x, g.z]);
        // Screen basis at the live azimuth (tdPanBasis law): forward =
        // (−sin az, −cos az), right = (cos az, −sin az).
        const fx = -Math.sin(s.az);
        const fz = -Math.cos(s.az);
        const rx = Math.cos(s.az);
        const rz = -Math.sin(s.az);
        const dx = g.x - s.tx;
        const dz = g.z - s.tz;
        if (Math.hypot(dx, dz) < 4) break;
        const fwd = dx * fx + dz * fz; // >0: the gem is up-screen
        const rgt = dx * rx + dz * rz; // >0: the gem is right-screen
        await set('up', fwd > 1);
        await set('down', fwd < -1);
        await set('right', rgt > 1);
        await set('left', rgt < -1);
        await sleep(120);
      }
    } finally {
      for (const k of ['up', 'down', 'left', 'right']) await set(k, false);
    }
    await sleep(400);
  };
  await panToGem(gems[0]);
  const projections = await page.evaluate(async (gs) => {
    const THREE = await import('three');
    const G = window.GERANIUM;
    return gs.map((g) => {
      const v = new THREE.Vector3(g.x, g.y, g.z).project(G.camera);
      return {
        x: (v.x + 1) / 2 * window.innerWidth,
        y: (1 - v.y) / 2 * window.innerHeight,
        z: v.z,
        on: v.x > -0.98 && v.x < 0.98 && v.y > -0.98 && v.y < 0.98 && v.z > -1 && v.z < 1,
      };
    });
  }, gems);
  const gi = projections.findIndex((p) => p.on);
  check(gi >= 0, `[2] ${projections.filter((p) => p.on).length}/5 gems project inside the viewport (TD pan reached gem[0])`);
  const g0 = gems[gi];
  const proj = projections[gi];
  await page.mouse.move(proj.x, proj.y);
  await sleep(400);
  let tip = await tipState();
  const tdCopy = copySet.find((c) => tip.text === c);
  check(!tip.hidden && Boolean(tdCopy), `[2] TD hover on gem[${gi}] → tooltip shows the popup copy: "${tip.text.slice(0, 60)}…"`);

  // [3] hover away → hidden.
  await page.mouse.move(30, 770);
  await sleep(400);
  tip = await tipState();
  check(tip.hidden, '[3] hover away → the tooltip hides');

  // [4] FPS centre-ray: Tab → FPS, stand 3 m from gem[0] (cottage side),
  // converge the real pointer-lock look onto the gem.
  await page.keyboard.press('Tab');
  for (let i = 0; i < 40; i++) { if (await page.evaluate(() => window.GERANIUM.viewMode === 'fps')) break; await sleep(100); }
  const cot = await page.evaluate(() => { const c = window.GERANIUM.island.meta.cottage; return { x: c.x + 0.5, z: c.z + 0.5 }; });
  let dx = cot.x - g0.x;
  let dz = cot.z - g0.z;
  const dl = Math.hypot(dx, dz) || 1;
  dx /= dl; dz /= dl;
  const px = g0.x - dx * 3;
  const pz = g0.z - dz * 3;
  await page.evaluate(([x, z]) => {
    const G = window.GERANIUM;
    const p = G.player.state.pos;
    p.x = x; p.z = z;
    p.y = G.island.surfaceY(Math.floor(x), Math.floor(z)) + 0.95;
  }, [px, pz]);
  await sleep(500); // settle
  await page.click('canvas'); // the real lock gesture
  await sleep(300);
  const locked = await page.evaluate(() => document.pointerLockElement != null);
  check(locked, '[4] pointer lock acquired for the real mouse-look path');

  const SENS = 0.0022;
  const converge = async (targetYaw, targetPitch, maxIters = 50) => {
    for (let i = 0; i < maxIters; i++) {
      const cur = await page.evaluate(() => ({ yaw: window.GERANIUM.player.yaw, pitch: window.GERANIUM.player.pitch }));
      let dyaw = targetYaw - cur.yaw;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw)); // wrap
      const dpitch = targetPitch - cur.pitch;
      if (Math.abs(dyaw) < 0.02 && Math.abs(dpitch) < 0.02) return true;
      const mx = Math.max(-120, Math.min(120, -dyaw / SENS));
      const my = Math.max(-120, Math.min(120, -dpitch / SENS));
      await page.evaluate(([a, b]) => {
        for (let k = 0; k < 4; k++) {
          document.dispatchEvent(new MouseEvent('mousemove', { movementX: a / 4, movementY: b / 4, bubbles: true }));
        }
      }, [mx, my]);
      await sleep(60);
    }
    return false;
  };
  const eye = await page.evaluate(() => { const e = window.GERANIUM.player.getEyePose(); return e.pos; });
  const tdx = g0.x - eye.x;
  const tdz = g0.z - eye.z;
  const targetYaw = Math.atan2(-tdx, -tdz);
  const targetPitch = Math.atan2(g0.y - eye.y, Math.hypot(tdx, tdz));
  const aimed = await converge(targetYaw, targetPitch);
  await sleep(300);
  tip = await tipState();
  const fpsCopy = copySet.find((c) => tip.text === c);
  check(aimed && !tip.hidden && Boolean(fpsCopy),
    `[4] FPS centre-ray on the gem → tooltip shows the popup copy (converged=${aimed}): "${tip.text.slice(0, 60)}…"`);
  await page.screenshot({ path: process.env.V3F_TIP_SHOT || '/home/neo/.hermes/profiles/gamedev/cache/scratch/v3f/v3f_tooltip_fps.png' });

  // [5] aim ~90° away → hidden.
  await converge(targetYaw + Math.PI / 2, 0, 30);
  await sleep(300);
  tip = await tipState();
  check(tip.hidden, '[5] aim away → the tooltip hides');

  // [6] discover gem[0] (touch law) → confirm → re-aim → still hidden.
  await page.evaluate(([x, z]) => {
    const p = window.GERANIUM.player.state.pos;
    p.x = x; p.z = z;
  }, [g0.x, g0.z]);
  let popup = false;
  try {
    await page.waitForFunction(() => !document.getElementById('legendpopup').hidden, null, { timeout: 5000 });
    popup = true;
  } catch {}
  check(popup, '[6] touching the gem discovers it — the popup opens (the §1.2 touch law)');
  if (popup) await page.click('#legendconfirm');
  await sleep(300);
  // Re-aim at the (now zero-scaled) gem.
  const eye2 = await page.evaluate(() => { const e = window.GERANIUM.player.getEyePose(); return e.pos; });
  const rdx = g0.x - eye2.x;
  const rdz = g0.z - eye2.z;
  await converge(Math.atan2(-rdx, -rdz), Math.atan2(g0.y - eye2.y, Math.hypot(rdx, rdz)), 30);
  await sleep(300);
  tip = await tipState();
  check(tip.hidden, '[6] the discovered gem never tooltips (found guard + zero-scaled instance)');

  // [7] zero page/console errors.
  const real = errs.filter((e) => !/favicon/i.test(e));
  check(real.length === 0, `[7] zero pageerror/console errors${real.length ? ': ' + real.slice(0, 3).join(' | ') : ''}`);

  const failed = results.filter(([c]) => !c);
  await browser.close();
  server.kill();
  if (failed.length) {
    console.log(`\nV3-F TOOLTIP PROBE: RED — ${failed.length}/${results.length} failed`);
    process.exit(1);
  }
  console.log('\nV3-F TOOLTIP PROBE: GREEN — TD hover + FPS centre-ray both show the popup copy; aim-away and discovered gems stay silent');
  process.exit(0);
} catch (e) {
  console.error('probe crashed:', e);
  await browser.close().catch(() => {});
  server.kill();
  process.exit(1);
}