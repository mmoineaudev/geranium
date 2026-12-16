// GERANIUM probe V3-E — dynamic enemy rerouting in the REAL renderer (D68).
//
//   node tools/probes/v3e_reroute.mjs
//
// Drives the shipped code in headless chromium (the same modules main.js
// runs) and prints one line per check. Exit 0 = GREEN.
//
// [1] the router is wired into the live game: the director hands a navigator
//     to the stepper, its walk grid loads over the live island, and the
//     module is three-free.
// [2] the unobstructed default: nine stacked waves rung through the REAL
//     buttons (Call wave, Skip sunset, Speed ×5) walk the corridor with no
//     unit rerouting and every (x,z) exactly on the committed centerline.
// [3] OBSTRUCTION: a corridor column is mined out mid-wave through the real
//     pickaxe swing path (6 swings = 2 voxels) — the live-map revision bumps
//     and a ground enemy publishes a detour around the hole.
// [4] OPTIMALITY: the published detour is compared against an independent
//     Dijkstra oracle recomputed in-page on the live island (same endpoints).
// [5] the wave gets past the hole and the detours resolve.
// [6] S8 SEALED: a live unit ringed in by blocked tiles HOLDS (position
//     frozen, zero road progress, no wall-breaking) and resumes when the seal
//     lifts.
// [7] the committed data/island.json is byte-identical after all the mining
//     (runtime-only edits) and the page raised zero errors.
// [8] D68 (c): no flyer (Moth) or underground type (Mole) ever holds a route.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const PORT = Number(process.env.V3E_PORT || 8998);
const ROOT = new URL('../..', import.meta.url).pathname;
const { chromium } = await import('/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const fail = (m) => {
  failures++;
  console.log(`  ✗ ${m}`);
};
const ok = (m) => console.log(`  ✓ ${m}`);
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));
const plural = (n, s) => `${n} ${s}${Number(n) === 1 ? '' : 's'}`;

const COMMITTED_SHA = createHash('sha256').update(readFileSync(ROOT + 'data/island.json')).digest('hex');

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: ROOT,
  stdio: 'ignore',
});
await sleep(800);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message)));

async function pollUntil(fn, arg = null, ms = 30000, step = 100) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(fn, arg);
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.GERANIUM && window.GERANIUM.ready, null, { timeout: 90000 });
  await sleep(900);

  // -------------------------------------------------------------------------
  // [1] the router is wired into the live game
  // -------------------------------------------------------------------------
  {
    const info = await page.evaluate(async () => {
      const G = window.GERANIUM;
      const nav = G.director.nav;
      const spec = nav ? nav.gridSpec : null;
      return {
        hasNav: Boolean(nav),
        api: nav ? [typeof nav.search, typeof nav.drive, typeof nav.plan, typeof nav.blockedAhead] : null,
        grid: spec ? { grid: spec.grid, walkable: spec.walkable, revision: spec.revision, ms: spec.ms } : null,
        islandRevision: G.island.revision,
        sourceHasThree: await (await fetch('src/enemies/pathfind.js')).text().then((t) => /from\s+['"][^'"]*three/.test(t)),
      };
    });
    const problems = [];
    if (!info.hasNav) problems.push('director.nav is null (the stepper gets no router)');
    if (info.api && info.api.some((t) => t !== 'function')) problems.push(`router API ${JSON.stringify(info.api)}`);
    if (!info.grid) problems.push('no walk grid');
    if (info.grid && info.grid.walkable < 100000) problems.push(`walk grid only ${info.grid.walkable} tiles`);
    if (info.grid && info.grid.revision !== info.islandRevision) problems.push('cache revision ≠ island revision');
    if (info.sourceHasThree) problems.push('pathfind.js imports three');
    check(problems.length === 0, problems.length === 0
      ? `[1] router wired: director.nav exposes search/drive/plan/blockedAhead over a ${info.grid.walkable}-tile walk grid ` +
        `(built in ${info.grid.ms.toFixed(1)} ms, revision ${info.grid.revision}); pathfind.js is three-free`
      : `[1] ${problems.join('; ')}`);
  }

  // nine stacked waves through the REAL buttons at ×5 speed: the field then
  // carries the ground types plus the Moth (unlocks wave 7) and the Mole
  // (unlocks wave 9) the ruling leaves alone.
  await page.click('#btnwave');
  await sleep(150);
  await page.click('#btndusk'); // end the dusk now → night → wave 1
  await sleep(400);
  for (let i = 0; i < 8; i++) {
    await page.click('#btnwave'); // stack waves 2–9 on top (Moth unlocks at 7, Mole at 9)
    await sleep(120);
  }
  for (let i = 0; i < 4; i++) {
    await page.click('#btnspeed'); // ×5
    await sleep(60);
  }
  // Continuous audit of the field (a Moth or Mole can leak out of the live
  // array between two polls): what types showed up, and whether any
  // flyer/underground unit ever held a route.
  await page.evaluate(() => {
    window.__v3e = { seen: [], mothRouted: 0, moleRouted: 0, groundRouted: 0, maxLive: 0 };
    window.__v3eTimer = setInterval(() => {
      const A = window.GERANIUM;
      if (!A || !A.director) return;
      const live = A.director.enemies;
      if (live.length > window.__v3e.maxLive) window.__v3e.maxLive = live.length;
      for (const e of live) {
        const t = e.boss ? `boss:${e.bossId}` : e.type;
        if (!window.__v3e.seen.includes(t)) window.__v3e.seen.push(t);
        const routed = Boolean(e.route || e.hold);
        if (!routed) continue;
        if (t === 'moth') window.__v3e.mothRouted++;
        else if (t === 'mole') window.__v3e.moleRouted++;
        else window.__v3e.groundRouted++;
      }
    }, 100);
  });
  const field = await pollUntil(() => {
    const A = window.__v3e;
    if (A.maxLive < 12) return null;
    if (!A.seen.includes('moth') || !A.seen.includes('mole')) return null;
    const G = window.GERANIUM;
    return { live: A.maxLive, types: [...A.seen].sort(), speed: G.simSpeed, wave: G.wave, stacked: G.director.stackCount };
  }, null, 90000);
  if (!field) fail('[2] the stacked field never populated');
  else ok(`[2a] field up: ${field.live} enemies, wave ${field.wave} + ${field.stacked} stacked, speed ×${field.speed}, types ${field.types.join(',')}`);

  // -------------------------------------------------------------------------
  // [2] unobstructed default: no unit reroutes, positions == the centerline
  // -------------------------------------------------------------------------
  {
    const r = await page.evaluate(() => {
      const G = window.GERANIUM;
      const corr = G.corridor;
      const live = G.director.enemies;
      let maxErr = 0;
      let routed = 0;
      let offRoadByRule = 0;
      for (const e of live) {
        if (e.route || e.hold) routed++;
        // Moth flies its own line and the Sapper leaves the road to seek a
        // tower — neither is a corridor follower once it does.
        if (e.type === 'moth' || (e.type === 'sapper' && e.state === 'seek')) { offRoadByRule++; continue; }
        const p = corr.positionAt(e.dist);
        maxErr = Math.max(maxErr, Math.abs(e.x - (p.x + -p.dirZ * e.lateral)), Math.abs(e.z - (p.z + p.dirX * e.lateral)));
      }
      return { maxErr, routed, live: live.length, offRoadByRule, plans: G.director.nav.stats.plans, searches: G.director.nav.stats.searches };
    });
    const problems = [];
    if (r.routed !== 0) problems.push(`${r.routed} units rerouting on an open road`);
    if (r.maxErr > 1e-12) problems.push(`positions stray ${r.maxErr.toExponential(2)} m from the centerline`);
    if (r.plans || r.searches) problems.push(`planner consulted on an open road (${r.plans} plans)`);
    check(problems.length === 0, problems.length === 0
      ? `[2b] unobstructed default: 0 of ${r.live} live units reroute, every corridor follower's (x,z) equals its committed centerline point (max error ${r.maxErr.toExponential(1)} m; ${r.offRoadByRule} flyer/seek unit(s) off the road by their own rule), ${plural(r.plans, 'plan')}`
      : `[2b] ${problems.join('; ')}`);
  }

  // -------------------------------------------------------------------------
  // [3a] mine a corridor column out from under the wave (2 voxels, 6 swings)
  // -------------------------------------------------------------------------
  const dig = await page.evaluate(() => {
    const G = window.GERANIUM;
    const island = G.island;
    const corr = G.corridor;
    const live = G.director.enemies.filter((e) => !e.boss && e.type !== 'moth' && e.type !== 'mole');
    if (!live.length) return { failed: 'no live ground unit to obstruct' };
    const lead = live.reduce((a, b) => (b.dist > a.dist ? b : a), live[0]);
    // ~22 m ahead of the leader: the first dry-land centerline tile
    let bi = corr.indexAtDistance(lead.dist + 22);
    const tiles = corr.centerlineTiles();
    let tile = null;
    for (let k = bi; k < tiles.length; k++) {
      const [x, z] = tiles[k];
      if (island.isPath(x, z) && !island.isWater(x, z) && island.heightAt(x, z) >= 3) {
        tile = [x, z];
        bi = k;
        break;
      }
    }
    if (!tile) return { failed: 'no dry road tile ahead' };
    const surf0 = island.surfaceY(tile[0], tile[1]);
    const rev0 = island.revision;
    const dir = { x: 0, y: -1, z: 0 };
    const swings = [];
    // Two voxels down: re-aim at the exposed surface between breaks (the
    // pickaxe reach is PICKAXE_REACH_M = 2.6 m — a fixed high origin would
    // only ever reach the first cube).
    for (let k = 0; k < 2; k++) {
      const y = island.surfaceY(tile[0], tile[1]);
      const origin = { x: tile[0] + 0.5, y: y + 1.5, z: tile[1] + 0.5 };
      for (let i = 0; i < 3; i++) swings.push(G.pickaxeCore.swing({ origin, dir }));
    }
    return {
      tile,
      index: bi,
      surf0,
      surf1: island.surfaceY(tile[0], tile[1]),
      rev0,
      rev1: island.revision,
      blockDist: corr.distAt(bi),
      leadDist: lead.dist,
      leadType: lead.type,
      swings: swings.map((s) => [s.kind, s.hits, Boolean(s.broke)]),
      breaks: swings.filter((s) => s.broke).length,
    };
  });
  {
    const problems = [];
    if (dig.failed) problems.push(dig.failed);
    else {
      if (dig.breaks !== 2) problems.push(`${dig.breaks} voxels broken (want 2 — a 2 m drop is what breaks the maxdh ≤ 1 road edge)`);
      if (dig.surf1 !== dig.surf0 - 2) problems.push(`surface ${dig.surf0} → ${dig.surf1} (want −2 m)`);
      if (dig.rev1 !== dig.rev0 + 2) problems.push(`island revision ${dig.rev0} → ${dig.rev1} (want +2)`);
    }
    check(problems.length === 0, problems.length === 0
      ? `[3a] mined the road at (${dig.tile[0]},${dig.tile[1]}) [centerline #${dig.index}, ${dig.blockDist.toFixed(1)} m; lead ${dig.leadType} at ${dig.leadDist.toFixed(1)} m]: ` +
        `6 real pickaxe swings → ${plural(dig.breaks, 'voxel')} broken, surface ${dig.surf0} → ${dig.surf1} m, live-map revision ${dig.rev0} → ${dig.rev1}`
      : `[3a] ${problems.join('; ')}`);
  }

  // -------------------------------------------------------------------------
  // [3b] a ground unit publishes a detour around the hole
  // -------------------------------------------------------------------------
  const planned = dig.failed ? null : await pollUntil(() => {
    const G = window.GERANIUM;
    const routed = G.director.enemies.filter((e) => e.route);
    if (!routed.length) return null;
    const e = routed[0];
    return {
      uid: e.uid,
      type: e.boss ? `boss:${e.bossId}` : e.type,
      kind: e.route.kind,
      start: e.route.start,
      tiles: e.route.tiles.map(([x, z]) => [x, z]),
      cost: e.route.cost,
      targetDist: e.route.targetDist,
      allWalkable: e.route.tiles.every(([x, z]) => G.director.nav.walkableAt(x, z)),
      stats: G.director.nav.stats,
    };
  }, null, 40000);
  {
    const problems = [];
    if (dig.failed) problems.push(dig.failed);
    else if (!planned) problems.push('no ground unit ever published a detour');
    else {
      if (planned.kind !== 'detour') problems.push(`planned kind ${planned.kind}`);
      if (planned.tiles.length < 2) problems.push(`detour of ${planned.tiles.length} tiles`);
      if (!planned.allWalkable) problems.push('the detour walks over unwalkable tiles');
      if (planned.targetDist <= dig.blockDist) problems.push('the route does not rejoin past the hole');
    }
    check(problems.length === 0, problems.length === 0
      ? `[3b] ${planned.type} #${planned.uid} published a ${planned.tiles.length}-tile detour from (${planned.start.join(',')}) rejoining the road at ` +
        `${planned.targetDist.toFixed(1)} m (the hole is at ${dig.blockDist.toFixed(1)} m): ${JSON.stringify(planned.tiles)} = ${planned.cost.toFixed(6)} m — ` +
        `every tile walkable on the live grid, ${plural(planned.stats.searches, 'A* search')} over ${plural(planned.stats.gridBuilds, 'grid build')}`
      : `[3b] ${problems.join('; ')}`);
  }

  // -------------------------------------------------------------------------
  // [4] optimality vs an independent Dijkstra oracle over the LIVE island
  // -------------------------------------------------------------------------
  if (planned) {
    const cmp = await page.evaluate((plan) => {
      const island = window.GERANIUM.island;
      const grid = island.grid;
      const cells = grid * grid;
      const fordMeta = island.meta.river && island.meta.river.ford;
      const fordSet = new Set((fordMeta && fordMeta.tiles ? fordMeta.tiles : []).map(([x, z]) => x + ',' + z));
      const walk = new Uint8Array(cells);
      const surf = new Int16Array(cells);
      for (let z = 0; z < grid; z++) {
        for (let x = 0; x < grid; x++) {
          const i = z * grid + x;
          const y = island.surfaceY(x, z);
          surf[i] = y;
          if (y < 1) continue;
          if (island.isWater(x, z) && !fordSet.has(x + ',' + z)) continue;
          if (island.matAt(x, y, z) !== 0 || island.matAt(x, y + 1, z) !== 0) continue;
          walk[i] = 1;
        }
      }
      const [sx, sz] = plan.start;
      const last = plan.tiles[plan.tiles.length - 1];
      const s = sz * grid + sx;
      const g = last[1] * grid + last[0];
      if (!walk[s] || !walk[g]) return { error: 'oracle endpoint not walkable' };
      const dist = new Float64Array(cells).fill(Infinity);
      const heap = [];
      const push = (c, i) => {
        heap.push([c, i]);
        let k = heap.length - 1;
        while (k > 0) {
          const p = (k - 1) >> 1;
          if (heap[p][0] <= heap[k][0]) break;
          [heap[p], heap[k]] = [heap[k], heap[p]];
          k = p;
        }
      };
      const pop = () => {
        const top = heap[0];
        const lastNode = heap.pop();
        if (heap.length) {
          heap[0] = lastNode;
          let k = 0;
          for (;;) {
            const l = 2 * k + 1;
            if (l >= heap.length) break;
            const r = l + 1;
            const m = r < heap.length && heap[r][0] < heap[l][0] ? r : l;
            if (heap[k][0] <= heap[m][0]) break;
            [heap[k], heap[m]] = [heap[m], heap[k]];
            k = m;
          }
        }
        return top;
      };
      dist[s] = 0;
      push(0, s);
      const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
      let pops = 0;
      while (heap.length) {
        const [d, i] = pop();
        pops++;
        if (d > dist[i]) continue;
        if (i === g) return { best: d, pops };
        const x = i % grid;
        const z = (i / grid) | 0;
        for (const [dx, dz, w] of D) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) continue;
          const ni = nz * grid + nx;
          if (!walk[ni] || Math.abs(surf[ni] - surf[i]) > 1) continue;
          if (dx !== 0 && dz !== 0) {
            const a = z * grid + (x + dx);
            const b = nz * grid + x;
            if (!walk[a] || !walk[b]) continue;
            if (Math.abs(surf[a] - surf[i]) > 1 || Math.abs(surf[b] - surf[i]) > 1) continue;
          }
          const nd = d + w;
          if (nd < dist[ni]) {
            dist[ni] = nd;
            push(nd, ni);
          }
        }
      }
      return { best: Infinity, pops };
    }, { start: planned.start, tiles: planned.tiles });
    if (cmp.error) fail(`[4] oracle: ${cmp.error}`);
    else if (!Number.isFinite(cmp.best)) fail('[4] oracle found no route (fixture wrong)');
    else if (Math.abs(cmp.best - planned.cost) > 1e-9) fail(`[4] detour ${planned.cost} m ≠ Dijkstra optimum ${cmp.best} m`);
    else ok(`[4] optimality: the published detour's ${planned.cost.toFixed(6)} m equals the independent Dijkstra optimum ${cmp.best.toFixed(6)} m on the live island (${cmp.pops} pops)`);
  }

  // -------------------------------------------------------------------------
  // [5] the wave gets past the hole and the detours resolve
  // -------------------------------------------------------------------------
  if (!dig.failed) {
    const done = await pollUntil((blockDist) => {
      const G = window.GERANIUM;
      const stillRouted = G.director.enemies.filter((e) => e.route).length;
      const past = G.director.enemies.filter((e) => e.dist > blockDist).length;
      // settle on the RESOLVED state: nothing left detouring and at least two
      // units through the mined span
      if (past < 2 || stillRouted !== 0) return null;
      return { stillRouted, past, live: G.director.enemies.length, plans: G.director.nav.stats.plans };
    }, dig.blockDist, 90000);
    if (!done) fail('[5] the detours never resolved past the mined span');
    else ok(`[5] the wave walked through the hole: ${plural(done.past, 'unit')} past the mined span, ${plural(done.stillRouted, 'unit')} still detouring, ${plural(done.plans, 'plan')} total`);
  }

  // -------------------------------------------------------------------------
  // [6] S8 sealed fallback on a LIVE unit
  // -------------------------------------------------------------------------
  {
    const res = await page.evaluate(async () => {
      const G = window.GERANIUM;
      const nav = G.director.nav;
      const live = G.director.enemies.filter((e) => !e.boss && !['moth', 'mole'].includes(e.type) && e.state === 'walk');
      if (!live.length) return { skipped: 'no live ground unit' };
      const e = live[0];
      const cx = Math.floor(e.x);
      const cz = Math.floor(e.z);
      const ring = [];
      for (let dz = -4; dz <= 4; dz++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) continue;
          if (nav.walkableAt(cx + dx, cz + dz)) ring.push([cx + dx, cz + dz]);
        }
      }
      nav.setBlocked(ring);
      e.route = null;
      const snap = () => ({ x: e.x, z: e.z, dist: e.dist, hold: Boolean(e.hold) });
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(150); // one arming pass through the real rAF loop
      const held0 = snap();
      await wait(1600);
      const held1 = snap();
      nav.clearBlocked();
      await wait(150);
      const opened = snap();
      await wait(1600);
      const resumed = snap();
      return { type: e.type, ring: ring.length, held0, held1, opened, resumed, route: e.route ? e.route.tiles.length : 0 };
    });
    if (res.skipped) fail(`[6] S8 sealed: ${res.skipped}`);
    else {
      const drift = Math.hypot(res.held1.x - res.held0.x, res.held1.z - res.held0.z);
      const progress = Math.abs(res.held1.dist - res.held0.dist);
      const resumed = Math.hypot(res.resumed.x - res.opened.x, res.resumed.z - res.opened.z);
      const problems = [];
      if (!res.held0.hold && !res.held1.hold) problems.push('no hold armed');
      if (drift > 1e-6) problems.push(`held unit drifted ${drift.toFixed(6)} m`);
      if (progress > 1e-6) problems.push(`held unit gained ${progress.toFixed(6)} m of road`);
      if (!(resumed > 0.2)) problems.push(`unit did not resume when the seal lifted (${resumed.toFixed(3)} m)`);
      check(problems.length === 0, problems.length === 0
        ? `[6] S8 sealed (live ${res.type}, ringed by ${plural(res.ring, 'blocked tile')}): HOLDS — ${drift.toFixed(6)} m drift, ${progress.toFixed(6)} m road progress over 1.6 s, no wall-breaking — and walks on (${resumed.toFixed(2)} m, ${plural(res.route, 'route tile')}) once the seal lifts`
        : `[6] ${problems.join('; ')}`);
    }
  }

  // -------------------------------------------------------------------------
  // [7] the committed island file is untouched + zero page errors
  // -------------------------------------------------------------------------
  {
    const sha = await page.evaluate(async () => {
      const text = await (await fetch('data/island.json')).text();
      const buf = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    });
    check(sha === COMMITTED_SHA, sha === COMMITTED_SHA
      ? `[7] committed data/island.json sha256 ${sha.slice(0, 12)}… unchanged by all the mining (runtime-only edits)`
      : `[7] island.json changed on disk: ${sha.slice(0, 12)}… ≠ ${COMMITTED_SHA.slice(0, 12)}…`);
    check(pageErrors.length === 0, pageErrors.length === 0
      ? `[7b] zero page errors across the whole run (${plural(0, 'error')})`
      : `[7b] page errors: ${pageErrors.join(' | ')}`);
  }

  // -------------------------------------------------------------------------
  // [8] D68 (c): only ground types ever held a route
  // -------------------------------------------------------------------------
  {
    const audit = await page.evaluate(() => {
      clearInterval(window.__v3eTimer);
      return { ...window.__v3e };
    });
    const problems = [];
    if (audit.mothRouted || audit.moleRouted) {
      problems.push(`flyer/underground route samples: moth ${audit.mothRouted}, mole ${audit.moleRouted}`);
    }
    if (!audit.seen.includes('moth') || !audit.seen.includes('mole')) {
      problems.push(`the field never carried a Moth+Mole to test the ruling (${audit.seen.join(',')})`);
    }
    if (audit.groundRouted < 1) problems.push('no ground-reroute samples in the audit');
    check(problems.length === 0, problems.length === 0
      ? `[8] D68 (c): across a sampled field of ${audit.seen.join(',')} the Moth and the Mole held a route in 0 of ${plural(audit.mothRouted + audit.moleRouted + audit.groundRouted, 'routing sample')} ` +
        `while ground units did reroute (${audit.groundRouted} samples) — the ruling holds on a real field`
      : `[8] ${problems.join('; ')}`);
  }
} catch (err) {
  fail(`probe crashed: ${err && err.message ? err.message : err}`);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}

console.log('');
if (failures === 0) {
  console.log('V3-E REROUTE: GREEN — D68 dynamic rerouting proven in the real renderer');
  process.exit(0);
} else {
  console.log(`V3-E REROUTE: RED — ${failures} failure(s)`);
  process.exit(1);
}
