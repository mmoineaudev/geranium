// V3-F (D70b) — interior dimming measurement: the LOOP's own interior frame
// (the owner view — captured inside the render task, G5 [10d-loop] law) +
// screenshots. Run twice: with the committed INTERIOR_DIM and with the
// constant temporarily 1.0 (pre-dim baseline) — the script prints both the
// histogram and the material table.
//
// Run: node tools/probes/v3f_interior_dim.mjs [tag]
import { spawn } from 'node:child_process';
const ROOT = '/home/neo/gamedev/geranium';
const PORT = Number(process.env.V3F_DIM_PORT || 8976);
const TAG = process.argv[2] || 'after';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
for (let i = 0; i < 40; i++) { await sleep(250); try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) break; } catch {} }
const { chromium } = await import('/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs');
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const OUT = '/home/neo/.hermes/profiles/gamedev/cache/scratch/v3f';
try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0, null, { timeout: 60000 });
  await sleep(1200);
  await page.keyboard.press('Tab');
  for (let i = 0; i < 40; i++) { if (await page.evaluate(() => window.GERANIUM.viewMode === 'fps')) break; await sleep(100); }

  // The converted-material table (the dimming law made visible).
  const mats = await page.evaluate(() => {
    const G = window.GERANIUM;
    const lum = (c) => +(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b).toFixed(3);
    const seen = new Map();
    G.interior.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!m || seen.has(m.color)) return;
      seen.set(m.color, { hex: `#${m.color.getHexString()}`, lum: lum(m.color) });
    });
    return [...seen.values()].sort((a, b) => b.lum - a.lum);
  });
  console.log(`[${TAG}] converted interior materials (top by luminance):`);
  for (const m of mats.slice(0, 8)) console.log(`  ${m.hex}  lum ${m.lum}${m.lum > 0.78 ? '  (over bloom threshold)' : ''}`);

  // Enter via F at the doorstep.
  const zone = await page.evaluate(() => window.GERANIUM.interior.exteriorDoorZone);
  await page.evaluate(([x, z]) => { const p = window.GERANIUM.player.state.pos; p.x = x; p.z = z; }, [zone.cx, zone.cz]);
  await sleep(300);
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.GERANIUM.renderTarget === 'interior', null, { timeout: 8000 });
  await sleep(600);

  // The LOOP's frame — the owner view — via the render-task hook (G5 law).
  const loopFrame = await page.evaluate(() => {
    const G = window.GERANIUM;
    return new Promise((resolve) => {
      const orig = G.renderer.render.bind(G.renderer);
      let done = false;
      const finish = (r) => { if (done) return; done = true; G.renderer.render = orig; resolve(r); };
      G.renderer.render = (scene, camera) => {
        orig(scene, camera);
        if (G.renderer.getRenderTarget() !== null) return;
        if (G.renderTarget !== 'interior') return;
        const cv = G.renderer.domElement;
        const c2 = document.createElement('canvas'); c2.width = cv.width; c2.height = cv.height;
        const ctx = c2.getContext('2d'); ctx.drawImage(cv, 0, 0);
        const d = ctx.getImageData(0, 0, c2.width, c2.height).data;
        const colors = new Set(); let lum = 0; let n = 0;
        const step = 4 * 97;
        for (let i = 0; i < d.length; i += step) {
          colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
          lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++;
        }
        finish({ distinct: colors.size, meanLum: +(lum / n).toFixed(1) });
      };
      setTimeout(() => finish({ distinct: -1, meanLum: -1 }), 4000);
    });
  });
  console.log(`[${TAG}] LOOP interior frame (owner view): distinct=${loopFrame.distinct} meanLum=${loopFrame.meanLum}`);
  await page.screenshot({ path: `${OUT}/v3f_interior_${TAG}.png` });
  console.log(`[${TAG}] screenshot: ${OUT}/v3f_interior_${TAG}.png`);
} finally {
  await browser.close();
  server.kill();
}