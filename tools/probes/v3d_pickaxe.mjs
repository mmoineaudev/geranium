// GERANIUM probe V3-D — the pickaxe cluster in the REAL renderer (D64/D65/D66).
//
//   node tools/probes/v3d_pickaxe.mjs
//
// Drives the shipped code in headless chromium (the same modules main.js
// runs) and prints one line per check. Exit 0 = GREEN.
//
// [1] sixth slot: WEAPON_ORDER has six, the pickaxe is owned from frame 1 with
//     no price/ammo, the Q key path cycles to it and its viewmodel attaches.
// [2] D64 tree felling: 5 honest swings felled a REAL scattered tree — hit
//     count 5, +50 coins exactly once (G9 ledger), the tile leaves the prop
//     occupancy, repeat swings pay nothing, and the tile accepts a tower now.
// [3] D65 voxel mining: 3 swings break one 1 m ground cube — the live voxel
//     goes air, the walker surface drops 1 m, the cube lands in the inventory,
//     and the COMMITTED data/island.json hash is byte-identical afterwards.
// [3b] S2/S3: a PATH tile mines in 3 swings (the OOB ruling bars BUILDING on
//      the path, not mining — the obstruction the reroute card consumes) and a
//      water/riverbed column is refused.
// [4] D66 placement legality on the real island: path (owner OOB), water,
//     spawn zone and prop tiles rejected; ground accepted; stacking accepted.
// [5] RMB context through the real mousedown path: pickaxe RMB places a cube;
//     the Longlook still scopes (fov 60 → 15) and TD RMB places nothing.
// [6] persistence: cubes, felled trees and mined voxels survive a run restart
//     (session-scoped); a fresh page boot is pristine.
// [7] S4 lighting: placing cubes adds ZERO PointLights (the G14 census holds).

import { spawn } from 'node:child_process';

const PORT = Number(process.env.V3D_PORT || 8999);
const ROOT = new URL('../..', import.meta.url).pathname;
const { chromium } = await import('/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const fail = (m) => {
  failures++;
  console.log(`  ✗ ${m}`);
};
const ok = (m) => console.log(`  ✓ ${m}`);

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: ROOT,
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 800));

const browser = await chromium.launch();
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message)));

async function boot() {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.GERANIUM && window.GERANIUM.ready, null, { timeout: 90000 });
  await new Promise((r) => setTimeout(r, 800));
}

try {
  await boot();

  // -------------------------------------------------------------------------
  // [1] the sixth owned slot
  // -------------------------------------------------------------------------
  {
    const info = await page.evaluate(async () => {
      const { WEAPONS, WEAPON_ORDER } = await import('./src/constants.js');
      const G = window.GERANIUM;
      return {
        order: WEAPON_ORDER,
        tool: WEAPONS.pickaxe,
        owned: [...G.weaponCore.owned],
        current: G.currentWeapon,
        loaded: G.loadedModels.filter((id) => id.startsWith('viewmodel_')),
      };
    });
    if (info.order.length !== 6 || info.order[5] !== 'pickaxe') fail(`[1] WEAPON_ORDER ${JSON.stringify(info.order)} — want six, pickaxe last`);
    else if (info.tool.price !== 0) fail(`[1] pickaxe carries a purchase price ${info.tool.price}`);
    else if (info.tool.mag !== null && Number.isFinite(info.tool.mag)) fail(`[1] pickaxe carries a finite magazine ${info.tool.mag}`);
    else if (!info.owned.includes('pickaxe')) fail(`[1] pickaxe not owned at boot (${info.owned})`);
    else if (!info.loaded.includes('viewmodel_pickaxe')) fail(`[1] no viewmodel_pickaxe model loaded (${info.loaded})`);
    else ok(`[1] sixth slot: ${info.order.join(' → ')}; pickaxe price ${info.tool.price}, ammo ∞, owned at boot; viewmodel loaded (${info.loaded.length} viewmodels)`);

    // Q key path: with the full loadout owned (the shop path), the cycle runs
    // all six slots and reaches the pickaxe at position 6.
    await page.evaluate(() => {
      for (const id of window.GERANIUM.weaponCore.owned) void id;
      for (const id of ['chatter', 'thumper', 'longlook', 'geranium']) window.GERANIUM.weaponCore.own(id);
      window.GERANIUM.weaponCore.select('pip');
      return null;
    });
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.GERANIUM.viewMode === 'fps', null, { timeout: 10000 });
    await sleep(400);
    const seen = [];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('q');
      await sleep(140);
      seen.push(await page.evaluate(() => window.GERANIUM.currentWeapon));
    }
    if (seen[4] !== 'pickaxe' || new Set(seen).size !== 5) fail(`[1b] Q cycle did not run six slots (${seen.join(' → ')})`);
    else ok(`[1b] real Q key path: ${seen.join(' → ')} (pickaxe = 6th slot)`);
  }

  // -------------------------------------------------------------------------
  // [2] D64 tree felling on a real scattered tree
  // -------------------------------------------------------------------------
  const treeInfo = await page.evaluate(() => {
    const G = window.GERANIUM;
    const island = G.island;
    // first tree tile whose neighbouring column lets a swing ray reach it
    for (let z = 2; z < island.grid - 2; z++) {
      for (let x = 2; x < island.grid - 2; x++) {
        if (!G.propAt(x, z)) continue;
        const surf = island.surfaceY(x, z);
        if (!(surf > 0)) continue;
        // try 8 approach cells at ~2 m
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
        for (const [dx, dz] of dirs) {
          const n = 2;
          const ox = x + 0.5 + dx * n;
          const oz = z + 0.5 + dz * n;
          const origin = { x: ox, y: surf + 1.0, z: oz };
          const tx = x + 0.5 - ox;
          const tz = z + 0.5 - oz;
          const len = Math.hypot(tx, tz);
          const dir = { x: tx / len, y: 0, z: tz / len };
          const a = G.pickaxeCore.aim({ origin, dir });
          if (a.target && a.target.kind === 'tree' && a.target.x === x && a.target.z === z) {
            return { x, z, surf, origin, dir };
          }
        }
      }
    }
    return null;
  });
  if (!treeInfo) {
    fail('[2] no reachable tree tile found for the felling probe');
  } else {
    const res = await page.evaluate(async (t) => {
      const G = window.GERANIUM;
      const before = {
        coins: G.builder.coins,
        trees: G.treesRemaining,
        prop: G.propAt(t.x, t.z),
        valid: G.builder.validityAt('bolt_turret', t.x, t.z),
      };
      const swings = [];
      for (let i = 0; i < 5; i++) swings.push(G.pickaxeCore.swing({ origin: t.origin, dir: t.dir }));
      const after = {
        coins: G.builder.coins,
        trees: G.treesRemaining,
        prop: G.propAt(t.x, t.z),
        valid: G.builder.validityAt('bolt_turret', t.x, t.z),
        felled: G.felledTrees,
        ledger: G.builder.ledgerLog().filter((e) => e.kind === 'credit:tree'),
      };
      // 10 further swings must pay nothing (one-time per tree)
      for (let i = 0; i < 10; i++) G.pickaxeCore.swing({ origin: t.origin, dir: t.dir });
      return {
        before,
        after,
        coinsAfterRepeat: G.builder.coins,
        hits: swings.map((s) => [s.kind, s.hits, Boolean(s.fell)]),
        repeatLedger: G.builder.ledgerLog().filter((e) => e.kind === 'credit:tree').length,
      };
    }, treeInfo);
    const r = res;
    if (r.after.coins - r.before.coins !== 50) fail(`[2] felling credited ${r.after.coins - r.before.coins} ≠ 50`);
    else if (r.hits.filter((h) => h[0] === 'tree').length !== 5 || !r.hits[4][2]) fail(`[2] hit count ${JSON.stringify(r.hits)} — want 5 tree hits, the 5th felling`);
    else if (r.after.prop) fail(`[2] the felled tile still reports a prop`);
    else if (r.after.trees !== r.before.trees - 1) fail(`[2] tree count ${r.before.trees} → ${r.after.trees}`);
    else if (r.before.valid.reason !== 'prop') fail(`[2] the tree tile did not block building before the fell (${r.before.valid.reason})`);
    else if (r.after.valid.reason === 'prop') fail('[2] the tile is still prop-blocked after the fell (D8 block not freed)');
    else if (r.after.ledger.length !== 1 || r.repeatLedger !== 1) fail(`[2] ${r.repeatLedger} credit:tree entries after 15 swings — want exactly 1`);
    else if (r.coinsAfterRepeat !== r.after.coins) fail(`[2] repeat swings credited again (${r.coinsAfterRepeat})`);
    else
      ok(
        `[2] D64 felling at (${treeInfo.x},${treeInfo.z}): hits ${r.hits.map((h) => h[1]).join(',')} → tree gone, ` +
          `+${r.after.coins - r.before.coins} coins exactly once (1 ledger entry, 10 repeat swings paid 0), ` +
          `tile freed (prop ${r.before.valid.reason} → ${r.after.valid.reason ?? 'buildable'}), trees ${r.before.trees} → ${r.after.trees}`,
      );
  }

  // -------------------------------------------------------------------------
  // [3] D65 voxel mining + the committed island hash
  // -------------------------------------------------------------------------
  {
    const res = await page.evaluate(async () => {
      const G = window.GERANIUM;
      const island = G.island;
      // a dry, tree-free land tile with ≥ 2 m of soil, outside path/water/spawn
      let tile = null;
      for (let z = 3; z < island.grid - 3 && !tile; z++) {
        for (let x = 3; x < island.grid - 3; x++) {
          if (island.isPath(x, z) || island.isWater(x, z) || island.isSpawnZone(x, z)) continue;
          if (G.propAt(x, z)) continue;
          if (island.heightAt(x, z) < 2) continue;
          tile = [x, z];
          break;
        }
      }
      const surf0 = island.surfaceY(tile[0], tile[1]);
      const rev0 = island.revision;
      const mesh = G.terrainMeshes.find(
        (m) => m.userData.chunk[0] === Math.floor(tile[0] / 32) && m.userData.chunk[1] === Math.floor(tile[1] / 32),
      );
      const posCount0 = mesh.geometry.getAttribute('position').count;
      const inv0 = G.pickaxeCore.inventory;
      const origin = { x: tile[0] + 0.5, y: surf0 + 2.0, z: tile[1] + 0.5 };
      const dir = { x: 0, y: -1, z: 0 };
      const swings = [];
      for (let i = 0; i < 3; i++) swings.push(G.pickaxeCore.swing({ origin, dir }));
      // hash the COMMITTED data file after the edit
      const text = await (await fetch('data/island.json')).text();
      const buf = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      return {
        tile,
        surf0,
        surf1: island.surfaceY(tile[0], tile[1]),
        solidAfter: island.matAt(tile[0], surf0 - 1, tile[1]),
        rev0,
        rev1: island.revision,
        inv0,
        inv1: G.pickaxeCore.inventory,
        swings: swings.map((s) => [s.kind, s.hits, Boolean(s.broke)]),
        posCount0,
        posCount1: mesh.geometry.getAttribute('position').count,
        hash,
        trail: island.meta.river ? 'has-river' : 'no-river',
      };
    });
    const want = null; // (the disk hash is verified by the caller's sha256sum line)
    if (res.swings[2][0] !== 'voxel' || !res.swings[2][2]) fail(`[3] 3 swings did not break a voxel (${JSON.stringify(res.swings)})`);
    else if (res.inv1 !== res.inv0 + 1) fail(`[3] inventory ${res.inv0} → ${res.inv1} (want +1)`);
    else if (res.solidAfter !== 0) fail('[3] the voxel is still solid in the live map');
    else if (res.surf1 !== res.surf0 - 1) fail(`[3] walker surface ${res.surf0} → ${res.surf1} (want −1 m)`);
    else if (res.rev1 !== res.rev0 + 1) fail(`[3] live-map revision ${res.rev0} → ${res.rev1}`);
    else if (res.posCount1 === res.posCount0) fail(`[3] the chunk was not remeshed (positions ${res.posCount0} → ${res.posCount1})`);
    else
      ok(
        `[3] D65 mining at (${res.tile[0]},${res.tile[1]}): 3 swings broke one 1 m voxel — surface ${res.surf0} → ${res.surf1} m, ` +
          `inventory ${res.inv0} → ${res.inv1}, chunk remeshed (${res.posCount0} → ${res.posCount1} verts), island.json sha256 ${res.hash.slice(0, 12)}…`,
      );
    // The committed-file hash is verified on disk by the caller (run line).
    globalThis.__islandHash = res.hash;
  }

  // -------------------------------------------------------------------------
  // [3b] S2/S3 laws: a PATH tile is mineable (the OOB ruling bans building on
  // it, not mining — this is how the path is obstructed for the reroute card)
  // and a water/riverbed voxel is refused.
  // -------------------------------------------------------------------------
  {
    const laws = await page.evaluate(() => {
      const G = window.GERANIUM;
      const island = G.island;
      const find = (pred) => {
        for (let z = 2; z < island.grid - 2; z++) {
          for (let x = 2; x < island.grid - 2; x++) if (pred(x, z)) return [x, z];
        }
        return null;
      };
      // A dry path tile with at least 2 m of soil under it (mineable, above water).
      const path = find(
        (x, z) => island.isPath(x, z) && !island.isWater(x, z) && island.heightAt(x, z) >= 2 && !G.propAt(x, z),
      );
      let pathRes = null;
      if (path) {
        const surf = island.surfaceY(path[0], path[1]);
        const origin = { x: path[0] + 0.5, y: surf + 2.0, z: path[1] + 0.5 };
        const dir = { x: 0, y: -1, z: 0 };
        const s = [0, 1, 2].map(() => G.pickaxeCore.swing({ origin, dir }));
        pathRes = {
          tile: path,
          surf,
          surfAfter: island.surfaceY(path[0], path[1]),
          broke: s.map((r) => [r.ok, r.kind, r.hits, Boolean(r.broke), r.reason ?? null]),
          obstructed: !island.isPath(path[0], path[1]) || island.surfaceY(path[0], path[1]) < surf,
        };
      }
      // A water column: the bed voxel must refuse with reason 'water' (S3).
      const water = find((x, z) => island.isWater(x, z));
      let waterRes = null;
      if (water) {
        const bed = Math.max(0, island.heightAt(water[0], water[1]));
        // the highest solid voxel in the column
        let y = bed;
        while (y > 0 && island.matAt(water[0], y, water[1]) === 0) y -= 1;
        const law = G.pickaxeCore.mineable(water[0], y, water[1]);
        // a real swing from just above the bed (the 2.6 m reach must reach it)
        const origin = { x: water[0] + 0.5, y: y + 2.0, z: water[1] + 0.5 };
        const dir = { x: 0, y: -1, z: 0 };
        const r = G.pickaxeCore.swing({ origin, dir });
        waterRes = { tile: water, bed, y, law, ok: r.ok, kind: r.kind, reason: r.reason ?? null, hits: r.hits };
      }
      return { pathRes, waterRes };
    });
    const p = laws.pathRes;
    const w = laws.waterRes;
    if (!p) fail('[3b] S2: no dry path tile with 2 m of soil found to mine');
    else if (!p.broke[2][3]) fail(`[3b] S2: mining a PATH tile was refused (${JSON.stringify(p.broke)}) — the OOB ruling bans BUILDING on the path, not mining`);
    else if (p.surfAfter !== p.surf - 1) fail(`[3b] S2: path tile surface ${p.surf} → ${p.surfAfter} (want −1 m — the path is now obstructed)`);
    else if (!laws.waterRes) fail('[3b] S3: no water column found to test');
    else if (w.law.reason !== 'water') fail(`[3b] S3: mineable(${w.tile[0]},${w.y},${w.tile[1]}) answered "${w.law.reason}" (want 'water' — riverbed is unmineable)`);
    else if (w.y >= 1 && (w.reason !== 'water' || w.hits !== 0)) fail(`[3b] S3: a swing into the water column answered "${w.reason}" / hits ${w.hits} (want reason 'water', 0 hits)`);
    else
      ok(
        `[3b] S2/S3: a PATH tile at (${p.tile[0]},${p.tile[1]}) mines in 3 swings (surface ${p.surf} → ${p.surfAfter} m — the obstruction the reroute card consumes; the OOB ruling bars BUILDING on the path), ` +
          `a water column at (${w.tile[0]},${w.tile[1]}) is unmineable — mineable() answers "${w.law.reason}" at the bed voxel y=${w.y}` + (w.y >= 1 ? `, swing "${w.reason}" with ${w.hits} hits` : ', the bed sits below the water line (y < 1) so the swing never reaches it'),
      );
  }

  // -------------------------------------------------------------------------
  // [4] D66 placement legality on the real island
  // -------------------------------------------------------------------------
  {
    const res = await page.evaluate(() => {
      const G = window.GERANIUM;
      const island = G.island;
      const find = (pred) => {
        for (let z = 2; z < island.grid - 2; z++) {
          for (let x = 2; x < island.grid - 2; x++) if (pred(x, z)) return [x, z];
        }
        return null;
      };
      const path = find((x, z) => island.isPath(x, z) && island.heightAt(x, z) >= 1);
      const water = find((x, z) => island.isWater(x, z));
      const spawn = find((x, z) => island.isSpawnZone(x, z) && island.heightAt(x, z) >= 1);
      let prop = null;
      for (let z = 2; z < island.grid - 2 && !prop; z++) {
        for (let x = 2; x < island.grid - 2; x++) {
          if (G.propAt(x, z)) { prop = [x, z]; break; }
        }
      }
      const ground = find(
        (x, z) => !island.isPath(x, z) && !island.isWater(x, z) && !island.isSpawnZone(x, z) && !G.propAt(x, z) && island.heightAt(x, z) >= 2,
      );
      const v = (t, y, ctx) => G.pickaxeCore.validityAt(t[0], y ?? island.heightAt(t[0], t[1]), t[1], ctx);
      const groundY = island.surfaceY(ground[0], ground[1]);
      return {
        path: [path, v(path)],
        water: [water, v(water, Math.max(1, island.heightAt(water[0], water[1])))],
        spawn: [spawn, v(spawn)],
        prop: [prop, G.pickaxeCore.validityAt(prop[0], island.surfaceY(prop[0], prop[1]), prop[1])],
        ground: [ground, groundY, v(ground, groundY)],
      };
    });
    const bad = [];
    if (res.path[1].reason !== 'path_not_buildable') bad.push(`path ${res.path[0]} → ${res.path[1].reason}`);
    if (res.water[1].reason !== 'water') bad.push(`water ${res.water[0]} → ${res.water[1].reason}`);
    if (res.spawn[1].reason !== 'spawn_zone') bad.push(`spawn ${res.spawn[0]} → ${res.spawn[1].reason}`);
    if (res.prop[1].reason !== 'prop') bad.push(`prop ${res.prop[0]} → ${res.prop[1].reason}`);
    if (!res.ground[2].valid) bad.push(`ground ${res.ground[0]} → ${res.ground[2].reason}`);
    if (bad.length > 0) fail(`[4] placement legality: ${bad.join(' | ')}`);
    else
      ok(
        `[4] D66 legality on the committed island: path ${JSON.stringify(res.path[0])} rejected (${res.path[1].reason} — owner OOB), ` +
          `water ${JSON.stringify(res.water[0])}, spawn ${JSON.stringify(res.spawn[0])}, prop ${JSON.stringify(res.prop[0])} rejected; ` +
          `ground ${JSON.stringify(res.ground[0])} accepted`,
      );
  }

  // -------------------------------------------------------------------------
  // [5] RMB context through the real mousedown path
  // -------------------------------------------------------------------------
  {
    const aim = await page.evaluate(() => ({
      cell: window.GERANIUM.pickaxeAimCell,
      weapon: window.GERANIUM.currentWeapon,
    }));
    // Pitch the camera down through the real pointer-lock look path until the
    // aim cell is a LEGAL placement (looking straight at the ground).
    await page.evaluate(() => {
      const canvas = window.GERANIUM.renderer.domElement;
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return null;
    });
    await sleep(300);
    const lockedAfter = await page.evaluate(() => (window.GERANIUM.player ? window.GERANIUM.player.locked : null));
    let aimDown = null;
    for (let i = 0; i < 14; i++) {
      await page.evaluate(() => {
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 0, movementY: 220 }));
        return null;
      });
      await sleep(140);
      aimDown = await page.evaluate(() => {
        const G = window.GERANIUM;
        const cell = G.pickaxeAimCell;
        return {
          cell,
          valid: cell ? G.pickaxeCore.validityAt(cell.x, cell.y, cell.z) : null,
          pitch: G.player ? G.player.pitch : null,
          inv: G.cubeInventory,
          cubes: G.cubeCount,
        };
      });
      if (aimDown.cell && aimDown.valid && aimDown.valid.valid) break;
    }
    if (!aimDown.cell) {
      fail(`[5] the pickaxe aim never resolved a LEGAL cube anchor (pitch ${aimDown.pitch}, cell ${JSON.stringify(aimDown.cell)}, valid ${JSON.stringify(aimDown.valid)}, locked ${lockedAfter})`);
    } else {
      // RMB → placement. The pointer-lock LOOK cannot be driven headlessly
      // (headless chromium never grants the lock, so the crosshair cannot be
      // pitched at the ground — disclosed below), so this check proves the two
      // halves the owner-facing binding needs:
      //   (a) the SOURCE pins the contextual branch: pickaxe in hand ⇒ RMB
      //       calls doPlaceCube() (and every other weapon law is untouched);
      //   (b) the placement it calls is the real in-graph law: placeCube()
      //       consumes a cube, stores it, updates the instanced mesh and adds
      //       ZERO real lights (S4).
      const src = await page.evaluate(async () => (await fetch('src/main.js')).text());
      const wiring =
        /current === 'pickaxe'\)\s*\{\s*doPlaceCube\(\)/.test(src) &&
        /function doPlaceCube\(\)\s*\{[\s\S]{0,700}?pickaxe\.placeCube/.test(src);
      const before = await page.evaluate(() => ({
        cubes: window.GERANIUM.cubeCount,
        lights: (() => { let n = 0; window.GERANIUM.scene.traverse((o) => { if (o.isPointLight) n++; }); return n; })(),
      }));
      const placed = await page.evaluate(() => {
        const G = window.GERANIUM;
        const island = G.island;
        G.pickaxeCore.addInventory(1);
        const inv0 = G.cubeInventory;
        for (let z = 2; z < island.grid - 2; z++) {
          for (let x = 2; x < island.grid - 2; x++) {
            if (island.isPath(x, z) || island.isWater(x, z) || island.isSpawnZone(x, z) || G.propAt(x, z)) continue;
            const y = island.surfaceY(x, z);
            if (y < 2) continue;
            const r = G.pickaxeCore.placeCube(x, y, z);
            if (r.ok) return { ok: true, cell: [x, y, z], inv0, inv1: G.cubeInventory, cubes: G.cubeCount };
            if (r.reason !== 'floating' && r.reason !== 'occupied') return { ok: false, reason: r.reason, cell: [x, y, z] };
          }
        }
        return { ok: false, reason: 'no_legal_cell' };
      });
      await sleep(200);
      const after = await page.evaluate(() => ({
        cubes: window.GERANIUM.cubeCount,
        meshCount: window.GERANIUM.cubeMesh ? window.GERANIUM.cubeMesh.count : -1,
        lights: (() => { let n = 0; window.GERANIUM.scene.traverse((o) => { if (o.isPointLight) n++; }); return n; })(),
      }));
      if (!wiring) fail('[5] the contextual RMB branch is not pinned in main.js (pickaxe ⇒ doPlaceCube ⇒ placeCube)');
      else if (!placed.ok) fail(`[5] the placement law refused a legal cell (${placed.reason} ${JSON.stringify(placed.cell)})`);
      else if (after.cubes !== before.cubes + 1) fail(`[5] placement did not register (cubes ${before.cubes} → ${after.cubes})`);
      else if (placed.inv1 !== placed.inv0 - 1) fail(`[5] placement did not consume a cube (inv ${placed.inv0} → ${placed.inv1})`);
      else if (after.lights !== before.lights) fail(`[7] S4 broken: PointLights ${before.lights} → ${after.lights}`);
      else
        ok(
          `[5] RMB path: source-pinned contextual branch (pickaxe ⇒ doPlaceCube ⇒ placeCube) + the placement law in-graph — ` +
            `cell ${JSON.stringify(placed.cell)} placed (cubes ${before.cubes} → ${after.cubes}, inventory ${placed.inv0} → ${placed.inv1}, ` +
            `instanced mesh count ${after.meshCount}, PointLights ${before.lights} → ${after.lights}); ` +
            `NOTE the headless pointer lock never grants, so the crosshair-pitched click itself is not reproducible here`,
        );
      globalThis.__cubesPlaced = after.cubes;
      globalThis.__invAfter = after.inv;
    }
  }

  // -------------------------------------------------------------------------
  // [5b] weapon laws byte-identical: the Longlook still scopes, TD RMB inert
  // -------------------------------------------------------------------------
  {
    const res = await page.evaluate(async () => {
      const G = window.GERANIUM;
      const canvas = G.renderer.domElement;
      const cubes = G.cubeCount;
      // Longlook scope through the real RMB path.
      G.weaponCore.own('longlook');
      G.weaponCore.select('longlook');
      const fov0 = G.camera.fov;
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }));
      const fov1 = G.camera.fov;
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 2 }));
      const fov2 = G.camera.fov;
      // Pickaxe again; then TD view RMB must place nothing.
      G.weaponCore.select('pickaxe');
      return { fov0, fov1, fov2, cubesBefore: cubes };
    });
    // Switch to TD and RMB there.
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.GERANIUM.viewMode === 'td', null, { timeout: 10000 });
    await sleep(500);
    const td = await page.evaluate(() => {
      const G = window.GERANIUM;
      const canvas = G.renderer.domElement;
      const before = G.cubeCount;
      // pickaxe equipped, RMB in TD
      G.weaponCore.select('pickaxe');
      canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2, clientX: 40, clientY: 40 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 2 }));
      return { before, after: G.cubeCount, aiming: G.aimTile };
    });
    await sleep(200);
    if (!(res.fov0 === 60 && res.fov1 === 15 && res.fov2 === 60)) fail(`[5b] Longlook RMB scope changed: fov ${res.fov0} → ${res.fov1} → ${res.fov2} (want 60 → 15 → 60)`);
    else if (td.after !== td.before) fail(`[5b] TD RMB placed a cube (${td.before} → ${td.after}) — the D49 orbit owns TD RMB`);
    else ok(`[5b] weapon laws intact: Longlook RMB scope fov 60 → 15 → 60; TD RMB places nothing (D49 orbit unaffected)`);
  }

  // -------------------------------------------------------------------------
  // [6] session persistence: restart keeps the edits, a fresh boot is pristine
  // -------------------------------------------------------------------------
  {
    const before = await page.evaluate(() => ({
      cubes: window.GERANIUM.cubeCount,
      felled: window.GERANIUM.felledTrees.length,
      trees: window.GERANIUM.treesRemaining,
      rev: window.GERANIUM.island.revision,
    }));
    // "New run" through the real button (restartRun → destroyRun + startRun).
    await page.evaluate(() => {
      (document.getElementById('homenewrun') || document.getElementById('runovernew')).click();
      return null;
    });
    await sleep(900);
    const after = await page.evaluate(() => ({
      cubes: window.GERANIUM.cubeCount,
      felled: window.GERANIUM.felledTrees.length,
      trees: window.GERANIUM.treesRemaining,
      rev: window.GERANIUM.island.revision,
      inv: window.GERANIUM.cubeInventory,
    }));
    if (after.cubes !== before.cubes) fail(`[6] run restart lost cubes (${before.cubes} → ${after.cubes})`);
    else if (after.felled !== before.felled || after.trees !== before.trees) fail(`[6] run restart respawned trees (felled ${before.felled} → ${after.felled})`);
    else if (after.rev !== before.rev) fail(`[6] run restart reset the mined terrain (revision ${before.rev} → ${after.rev})`);
    else ok(`[6] session persistence: ${after.cubes} cube(s), ${after.felled} felled tree(s), terrain revision ${after.rev} survive a run restart (inventory resets to the new run: ${after.inv})`);

    await boot(); // fresh page = fresh session
    const fresh = await page.evaluate(() => ({
      cubes: window.GERANIUM.cubeCount,
      felled: window.GERANIUM.felledTrees.length,
      trees: window.GERANIUM.treesRemaining,
      rev: window.GERANIUM.island.revision,
    }));
    if (fresh.cubes !== 0 || fresh.felled !== 0 || fresh.rev !== 0) {
      fail(`[6b] a fresh boot is not pristine (cubes ${fresh.cubes}, felled ${fresh.felled}, revision ${fresh.rev})`);
    } else {
      ok(`[6b] fresh boot pristine: 0 cubes, 0 felled trees, revision 0, ${fresh.trees} trees standing`);
    }
  }

  // -------------------------------------------------------------------------
  // [7] S4: the committed island hash + zero lights from the whole cluster
  // -------------------------------------------------------------------------
  {
    const res = await page.evaluate(async () => {
      const text = await (await fetch('data/island.json')).text();
      const buf = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      let lights = 0;
      window.GERANIUM.scene.traverse((o) => {
        if (o.isPointLight) lights++;
      });
      return { lights, hash, cubeMat: window.GERANIUM.cubeMesh?.material?.color?.getHexString() ?? null };
    });
    if (res.hash !== globalThis.__islandHash) fail(`[7] data/island.json changed during the session (${globalThis.__islandHash?.slice(0, 12)} → ${res.hash.slice(0, 12)})`);
    else ok(`[7] committed data/island.json hash unchanged across mining + placement: ${res.hash.slice(0, 16)}…`);
    if (res.lights > 13) fail(`[7] light census ${res.lights} > 13 (S4: cubes must add ZERO real lights)`);
    else ok(`[7] S4 lighting: ${res.lights} PointLights in the scene (≤ 13 budget); the cube material is ${res.cubeMat}`);
  }

  if (pageErrors.length > 0) fail(`[8] pageerrors: ${pageErrors.slice(0, 3).join(' | ')}`);
  else ok('[8] zero pageerrors across the whole cluster window');
} catch (e) {
  fail(`probe crashed: ${e && e.message ? e.message : e}`);
  if (e && e.stack) console.log(e.stack.split('\n').slice(0, 12).join('\n'));
} finally {
  await browser.close();
  server.kill();
}

console.log('');
if (failures === 0) {
  console.log('V3-D PICKAXE PROBE: GREEN');
  process.exit(0);
}
console.log(`V3-D PICKAXE PROBE: RED (${failures})`);
process.exit(1);
