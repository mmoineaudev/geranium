// V2-H (D54/D55) — the roster in the REAL renderer, under headless chromium:
//   [1] the palette carries exactly ten slots (names + costs from §4.3), the
//       removed tower is nowhere in the DOM
//   [2] ?setup=wave15 places all ten towers (the four B4 models resolve)
//   [3] the four new towers fire VISIBLE effects in the live scene (rail
//       charge + beam, the burning shell, the doom slug, the dart trails),
//       driven through the game's own combat core + FX pool with the sim
//       stopped (P) so the measurement is deterministic
//   [4] BURN VISIBILITY: the flames render ON the burning target (flame +
//       spark meshes anchored at the enemy position) — screenshot evidence
//   [5] zero pageerror/console errors
// Screenshots: the palette (10 slots) + the burning target in the TD view.
import { spawn } from 'node:child_process';

const ROOT = '/home/neo/gamedev/geranium';
const OUT = '/home/neo/.hermes/profiles/gamedev/cache/scratch/v2h';
const PORT = Number(process.env.V2H_PORT || 8981);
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
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

const results = [];
const check = (ok, msg) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); };

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html?setup=wave15`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
    null, { timeout: 60000 });
  await sleep(2000);

  // [1] palette: ten slots, catalog names + costs, no removed tower.
  const pal = await page.evaluate(() => {
    const slots = [...document.querySelectorAll('#palette .pslot')];
    return {
      count: slots.length,
      rows: slots.map((s) => ({ tower: s.dataset.tower, key: s.querySelector('.pslotkey')?.textContent, text: s.textContent })),
      emberInDom: /ember/i.test(document.body.innerHTML),
      visible: !document.getElementById('palette').hidden,
    };
  });
  const want = ['frost_spire', 'bolt_turret', 'mortar', 'arc_coil', 'barricade', 'amber_beacon', 'railgun', 'firecannon', 'doomcannon', 'dartthrower'];
  check(pal.count === 10, `[1] palette carries ${pal.count} slots (want 10 — D54/D55)`);
  check(JSON.stringify(pal.rows.map((r) => r.tower)) === JSON.stringify(want),
    `[1] slot order == the §1.6 play order: ${pal.rows.map((r) => r.tower).join(' · ')}`);
  check(pal.rows[9].key === '0' && pal.rows[0].key === '1',
    `[1] slot keys 1…0 (slot 1 = "${pal.rows[0].key}", slot 10 = "${pal.rows[9].key}" — §1.2)`);
  check(!/ember/i.test(pal.rows.map((r) => r.text).join(' ')) && !pal.emberInDom,
    '[1] no removed-tower reference anywhere in the DOM (names, keys, costs)');
  await page.screenshot({ path: `${OUT}/v2h_palette.png` });
  console.log(`  palette screenshot → ${OUT}/v2h_palette.png`);

  // [2] the ?setup=wave15 harness places the whole kit through the real path.
  const setup = await page.evaluate(() => window.GERANIUM.setupScene);
  const placed = setup ? setup.towersPlaced.map((t) => t.family) : [];
  const failed = setup ? setup.towersFailed : want;
  check(setup && failed.length === 0 && placed.length === 10,
    `[2] setup=wave15 placed ${placed.length}/10 towers (failed: ${JSON.stringify(failed)}) — the four B4 models resolve`);

  // Freeze the sim (P) so the FX measurement is deterministic; the render
  // loop keeps drawing, so the screenshots below are real frames.
  await page.keyboard.press('p');
  await sleep(200);
  const stopped = await page.evaluate(() => window.GERANIUM.timeStopped);
  check(stopped === true, '[3] time stop engaged (P) — the sim is frozen, render live');

  // [3]+[4] drive the real combat core + FX pool on synthetic targets.
  const run = await page.evaluate(async () => {
    const G = window.GERANIUM;
    const { createEnemy } = await import('/src/enemies/types.js');
    const cot = G.island.meta.cottage;
    const taken = new Set();
    // One quadrant per tower, so each tower's NEAREST enemy is its own test
    // target (towers clustered together would steal each other's targets).
    const findTile = (id, sector) => {
      const a0 = (sector * Math.PI) / 2;
      for (let r = 8; r < 46; r++) {
        for (let a = 0; a < 40; a++) {
          const ang = a0 + (a / 40) * (Math.PI / 2);
          const x = Math.round(cot.x + r * Math.cos(ang));
          const z = Math.round(cot.z + r * Math.sin(ang));
          const k = `${x},${z}`;
          if (taken.has(k)) continue;
          if (!G.builder.validityAt(id, x, z).valid) continue;
          taken.add(k);
          return { x, z, r };
        }
      }
      return null;
    };
    const spots = {};
    const failures = [];
    const ids = ['railgun', 'firecannon', 'doomcannon', 'dartthrower'];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const tile = findTile(id, i);
      if (!tile) { failures.push(`no tile for ${id}`); continue; }
      const r = G.builder.place(id, tile.x, tile.z);
      if (!r.ok) failures.push(`${id}: ${r.reason}`);
      else spots[id] = { x: tile.x + 0.5, z: tile.z + 0.5 };
    }
    G.structWorld.sync();

    // Each tower gets ONE fat stationary target 4 m toward the cottage (so it
    // is unambiguously that tower's nearest enemy); the dart thrower gets a
    // line of four on its own axis.
    const mk = (x, z) => {
      const e = createEnemy('creepling', 20, { hpOverride: 1e9 });
      e.x = x; e.z = z; e.targetable = true;
      return e;
    };
    const toward = (p, d) => {
      const dx = cot.x - p.x;
      const dz = cot.z - p.z;
      const L = Math.hypot(dx, dz) || 1;
      return mk(p.x + (dx / L) * d, p.z + (dz / L) * d);
    };
    const enemies = [];
    const own = {};
    for (const id of ['railgun', 'firecannon', 'doomcannon']) {
      if (!spots[id]) continue;
      own[id] = toward(spots[id], 4);
      enemies.push(own[id]);
    }
    const dartLine = [];
    if (spots.dartthrower) {
      const base = spots.dartthrower;
      const dx = cot.x - base.x;
      const dz = cot.z - base.z;
      const L = Math.hypot(dx, dz) || 1;
      for (let i = 0; i < 4; i++) {
        const d = 3 + i * 1.4;
        const e = mk(base.x + (dx / L) * d, base.z + (dz / L) * d);
        dartLine.push(e);
        enemies.push(e);
      }
    }

    // The TD rig onto the fire cannon (so the burn is in frame).
    if (spots.firecannon) {
      const K = 0.5 * G.zoom;
      G.view.pan(-(spots.firecannon.z - G.view.target.z) / K, (spots.firecannon.x - G.view.target.x) / K, 1);
    }

    const kinds = {};
    let flameOnBurning = 0;
    let burnWindows = 0;
    let burningSeen = 0;
    const dt = 1 / 60;
    const ticks = Math.round(14 / dt); // 14 sim s: ~5 rail shots, ~11 shells, 2 doom shots
    for (let i = 0; i < ticks; i++) {
      G.towerCombat.update(dt, enemies);
      G.towerFx.sync(dt);
      if (i % 4 === 0) {
        const flames = [];
        G.scene.traverse((o) => {
          if (!o.isMesh || !o.userData.isTowerFx) return;
          const k = o.userData.fxKind;
          kinds[k] = (kinds[k] ?? 0) + 1;
          if (k === 'flame' || k === 'spark') flames.push({ x: o.position.x, z: o.position.z });
        });
        const burning = enemies.filter((e) => e.burnT > 0);
        if (burning.length) {
          burningSeen++;
          if (flames.length) {
            burnWindows++;
            if (flames.some((f) => burning.some((b) => Math.hypot(f.x - b.x, f.z - b.z) < 1.6))) flameOnBurning++;
          }
        }
      }
    }
    // Capture frame: keep a fresh shell in the air + the burn lit.
    for (let i = 0; i < 12; i++) { G.towerCombat.update(dt, enemies); G.towerFx.sync(dt); }
    const flamesNow = [];
    G.scene.traverse((o) => { if (o.isMesh && o.userData.isTowerFx && (o.userData.fxKind === 'flame' || o.userData.fxKind === 'spark')) flamesNow.push(o.userData.fxKind); });
    return {
      failures,
      spots,
      kinds,
      flameOnBurning,
      burnWindows,
      burningSeen,
      ticksRun: ticks,
      flamesNow,
      burningNow: enemies.filter((e) => e.burnT > 0).map((e) => ({ burnT: +e.burnT.toFixed(2), burnDps: e.burnDps })),
      hpLost: {
        rail: own.railgun ? 1e9 - own.railgun.hp : null,
        fire: own.firecannon ? 1e9 - own.firecannon.hp : null,
        doom: own.doomcannon ? 1e9 - own.doomcannon.hp : null,
        dart: dartLine.map((e) => +(1e9 - e.hp).toFixed(2)),
      },
    };
  });
  console.log('  placement failures:', JSON.stringify(run.failures));
  console.log('  spots:', JSON.stringify(run.spots));
  console.log('  fx mesh samples (kind → count over sampled frames):', JSON.stringify(run.kinds));
  console.log('  burning enemy state at the capture frame:', JSON.stringify(run.burningNow));
  console.log('  damage landed:', JSON.stringify(run.hpLost));

  check(run.failures.length === 0, `[3] all four towers placed on the real island (${JSON.stringify(run.failures)})`);
  check((run.kinds.charge ?? 0) > 0, `[3] rail gun charge tell rendered (${run.kinds.charge ?? 0} charge-mesh samples)`);
  check((run.kinds.beam ?? 0) > 0, `[3] rail beams rendered (${run.kinds.beam ?? 0} beam-mesh samples)`);
  // The burning shell rides the shared 'shell' FX kind (same pooled mesh as
  // the mortar's — only the fire cannon fires in this frozen scene).
  check((run.kinds.shell ?? 0) > 0, `[3] fire-cannon burning shells rendered (${run.kinds.shell ?? 0} shell-mesh samples + ${run.kinds.trail ?? 0} trail puffs)`);
  check((run.kinds.slug ?? 0) > 0, `[3] doom slugs rendered (${run.kinds.slug ?? 0} slug samples)`);
  check((run.kinds.dart ?? 0) > 0, `[3] dart trails rendered (${run.kinds.dart ?? 0} dart samples)`);
  check((run.kinds.flame ?? 0) > 0, `[4] BURN VISIBILITY: flame meshes rendered (${run.kinds.flame ?? 0} flame + ${run.kinds.spark ?? 0} spark samples)`);
  check(run.flamesNow.length > 0 && run.burningNow.length > 0,
    `[4] the capture frame carries live flames on a burning enemy (flames ${run.flamesNow.length}, burning ${JSON.stringify(run.burningNow)})`);
  check(run.flameOnBurning > 0,
    `[4] the flames sit ON the burning target (${run.flameOnBurning}/${run.burnWindows} sampled burn windows had a flame within 1.6 m)`);
  await page.screenshot({ path: `${OUT}/v2h_burn_frame.png` });
  console.log(`  burning-target screenshot → ${OUT}/v2h_burn_frame.png`);

  // [5] clean console.
  check(errors.length === 0, `[5] zero pageerror/console errors across the whole probe (${errors.length})`);
  if (errors.length) console.log(errors.slice(0, 8).join('\n'));
} finally {
  const pass = results.every(Boolean);
  console.log(`\nV2-H PROBE: ${pass ? 'GREEN' : 'RED'} (${results.filter(Boolean).length}/${results.length})`);
  await browser.close();
  server.kill();
  process.exit(pass ? 0 : 1);
}
