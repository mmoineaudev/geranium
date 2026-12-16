// GERANIUM gate G7 — waves: §4.2 table, boss cycle, caps, enemy behaviours
// (SPEC §3.1, lands with P5).
//
//   node tools/gates/g7_waves.mjs
//
// Blocks [1]–[7] are Pure Node (no browser): they drive the game's own enemy
// core (src/enemies/corridor.js + types.js + waves.js — the exact modules
// main.js runs) against the COMMITTED island.json and the published document:
//   [1] contract: the enemy core stays three-free; the §4.1 wave-law exports
//       exist and match the gate-local transcription
//   [2] corridor (D8) + the D68 reroute law (V3-E, retires the old "no
//       pathfinding API anywhere in the source" assertion): the fixed path IS
//       the committed centerline — gate → cottage, walking length inside the
//       generator's ±10 % band of the adopted 1062.7 m (D29) — the router must
//       EXIST (src/enemies/pathfind.js: cached walk grid, A*, three-free) and
//       be USED on obstruction (a mined road hole → shortest detour, proven
//       against an independent Dijkstra oracle), the unobstructed trace must
//       equal the centerline byte for byte, flyers/underground types must not
//       reroute, and a sealed map must hold at the impassable edge (S8)
//   [3] behaviours: ONE assertion per §4.5 enemy type against its row —
//       headless sim, no renderer (the §2.3 P5 gate contract)
//   [4] §4.2 table: recomputed for n = 1..60 from constants.js and diffed
//       cell-by-cell against SPEC.html (parsed live); count cap 60 reached
//       at wave 27; overflow rule (count frozen past 27, siege cap 40)
//   [5] boss cycle: order mod 5, k = ⌊n/3⌋−1, cycle = ⌊k/5⌋+1, ×1.35 per
//       cycle on HP AND bounty; boss waves carry ⌊C(n)/2⌋ regulars; the P5
//       exit bosses 3/6/9/12/15 spawn with the published stats
//   [6] cottage siege + economy: leaks deal siege × Dg(n) capped 40/enemy
//       (wave-60 Geranium costs exactly 40, never ≥ 100); bounty ledger
//       conservation; wave ends when the field is clear; dawn counting hook
//       (Seeds = waves×10 + coins//100)
//   [7] D32 wave stacking: Enter rings the next wave IMMEDIATELY on top of
//       the field (spawn overlap), unlimited queue, per-wave scaling inside
//       the merged field, dawn waits for ALL stacked clears, D26
//       serialization intact (startWave still refuses to overlap)
//
// Block [8] adds the BROWSER side (headless chromium, G5's harness pattern):
// the REAL Enter key path — bell at day, early ring at dusk, three stacked
// waves — with the stack count asserted in the #waveinfo DOM.
//
// Blocks [9]–[11] are the V2-G HUD pacing batch (D51/D52/D53, §3.1 v2
// amendments):
//   [9]  D53 auto-trigger (pure Node, the exact day.js main.js runs): the
//        120 s idle timer law (DAY_LENGTH_S stays 240 — the owner
//        correction), day-phase-only accumulation, reset on wave activity
//        (noteWaveActivity / bell / dawn), the trigger fires the bell so
//        the NORMAL dusk window runs in full, then dusk_ended → the wave;
//        plus the D51 skipDusk law (ends the remaining dusk at once, fires
//        the same dusk_ended handoff, no-op outside dusk) and the
//        IDLE_TRIGGER_S/DAY_LENGTH_S doc-drift alarm.
//   [10] D52 determinism (pure Node, shared probe with G5 [12d]): x1 vs
//        x3/x4 byte-identical checkpoints over 21 600 fixed steps on the
//        real wave core — the substep law holds at EVERY N.
//   [11] the BROWSER button-law block (headless chromium): Call wave /
//        Skip sunset on the REAL click path (bell at day, dusk skipped
//        early, night stack), the D53 auto-trigger end-to-end on the real
//        clock at x5 (the speed BUTTON path — normal dusk, then the wave),
//        and the D52 TD → FPS reset-to-x1 + the button in both views.
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1–G6: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  ENEMIES,
  ENEMY_ORDER,
  BOSSES,
  DAY_LENGTH_S,
  DUSK_LENGTH_S,
  IDLE_TRIGGER_S,
  waveCount,
  hpMultiplier,
  siegeMultiplier,
  bountyMultiplier,
  isBossWave,
  bossForWave,
  bossWaveHp,
  waveRegularCount,
  waveComposition,
  waveRow,
  spawnWindow,
} from '../../src/constants.js';
import { createCorridor } from '../../src/enemies/corridor.js';
import { createNavigator } from '../../src/enemies/pathfind.js';
import {
  BEHAVIORS,
  createEnemy,
  createBoss,
  stepEnemy,
  damageEnemy,
  applySlow,
  effectiveSpeed,
  sporeHealPass,
  blobSplits,
  phantomVisible,
} from '../../src/enemies/types.js';
import { decodeIslandData } from '../../src/world/island.js';
import {
  bountyCoins,
  leakSiege,
  seedsAtDawn,
  waveSchedule,
  createWaveDirector,
} from '../../src/enemies/waves.js';
import { createCottage } from '../../src/enemies/cottage.js';
import { createDayCycle } from '../../src/economy/day.js';
// D38/D52 determinism probe (shared with G5 [12d]): the REAL three-free wave
// core against the committed island, driven through the real sim clock in
// the exact main.js batch shape — one probe law, no drift between the gates.
import { runWaveCoreAtSpeed, compareDeterminism } from './lib/wavecore-determinism.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));

/** Strip // and /* *\/ comments so source scans see code, not prose. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1 ');
}

// ---------------------------------------------------------------------------
// The committed island — the same file the game loads (D3/D7).
// ---------------------------------------------------------------------------
const island = decodeIslandData(
  JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')),
);
const corridor = createCorridor(island);

// ---------------------------------------------------------------------------
// [1] Contract: three-free core + the §4.1 wave-law exports.
// ---------------------------------------------------------------------------
{
  const bad = [];
  for (const rel of ['src/enemies/corridor.js', 'src/enemies/types.js', 'src/enemies/waves.js', 'src/enemies/cottage.js']) {
    let src;
    try {
      src = readFileSync(join(ROOT, rel), 'utf8');
    } catch {
      continue; // the module lands with its own P5 commit
    }
    if (/from\s+['"][^'"]*three|import\s+['"][^'"]*three/.test(src)) bad.push(rel);
  }
  check(bad.length === 0, bad.length === 0
    ? 'enemy core (corridor/types/waves/cottage) is three-free (plain-Node importable)'
    : `three imports in: ${bad.join(', ')}`);

  // §4.1 law scalars the gate re-derives independently below.
  const laws = {
    waveCount: (n) => Math.min(8 + 2 * (n - 1), 60),
    hp: (n) => 1 + 0.3 * (n - 1),
    siege: (n) => 1 + 0.12 * (n - 1),
    bounty: (n) => 1 + 0.02 * (n - 1),
    window: (n) => Math.min(20 + 2 * n, 80),
  };
  let lawBad = 0;
  for (const n of [1, 2, 3, 14, 27, 28, 45, 59, 60]) {
    if (waveCount(n) !== laws.waveCount(n)) { lawBad++; fail(`C(${n}): ${waveCount(n)} ≠ ${laws.waveCount(n)}`); }
    if (Math.abs(hpMultiplier(n) - laws.hp(n)) > 1e-12) { lawBad++; fail(`M(${n})`); }
    if (Math.abs(siegeMultiplier(n) - laws.siege(n)) > 1e-12) { lawBad++; fail(`Dg(${n})`); }
    if (Math.abs(bountyMultiplier(n) - laws.bounty(n)) > 1e-12) { lawBad++; fail(`Mb(${n})`); }
    if (spawnWindow(n) !== laws.window(n)) { lawBad++; fail(`W(${n})`); }
  }
  if (lawBad === 0) ok('§4.1 laws: C(n), M(n), Dg(n), Mb(n), W(n) match the gate transcription (n sampled incl. cap boundary 27/28)');

  // Behaviour table carries the §4.5 signature numbers.
  const behBad = [];
  const want = {
    creepling: { chewDps: 10 }, skitter: { climbS: 1.0 },
    boulder: { smashDps: 40 }, moth: { diveDmg: 40 },
    mole: { burrowAtProgress: 0.3, burrowS: 6.0, resurfaceSpeedMul: 1.25 },
    carapace: { chewDps: 12 }, spore: { chewDps: 8, healHpPerS: 5, healRadiusM: 4 },
    blob: { chewDps: 10, splitCount: 2, splitHp: 28 },
    sapper: { detonateRadiusM: 1.5, detonateDmg: 80 },
    phantom: { beaconLightR: 8, towerLightR: 5 },
  };
  for (const [id, fields] of Object.entries(want)) {
    for (const [k, v] of Object.entries(fields)) {
      if (BEHAVIORS[id]?.[k] !== v) behBad.push(`${id}.${k}=${BEHAVIORS[id]?.[k]} ≠ ${v}`);
    }
  }
  check(behBad.length === 0, behBad.length === 0
    ? '§4.5 behaviour table: chew/climb/smash/dive/burrow/armour/heal/split/detonate/light numbers match the catalog row per type'
    : `behaviour table: ${behBad.join('; ')}`);
}

// ---------------------------------------------------------------------------
// [2] Corridor + the D68 reroute law (V3-E). The old "no reroute/pathfinding
//     API anywhere in the source" assertion is RETIRED (D68): the route is the
//     committed centerline BY DEFAULT, and the router exists for obstruction.
//     [2a] geometry: the committed centerline IS the road (D8, unchanged)
//     [2b] the router EXISTS, is three-free and is wired into the stepper
//     [2c] INVARIANT: an unobstructed trace == the centerline, byte for byte
//     [2d] USED ON OBSTRUCTION: a mined road hole → detour in the live sim,
//          optimal against an independent Dijkstra oracle, rejoin + leak
//     [2e] UNAFFECTED (D68 (c)): Moth (flyer) and Mole (burrow) never reroute
//     [2f] S8 sealed fallback: NO walkable route → the unit HOLDS at the
//          impassable edge (no wall-breaking in v3) and resumes when the map
//          opens again
// ---------------------------------------------------------------------------
{
  // ---- [2a] the committed road geometry (unchanged D8 assertions) ---------
  const bad = [];
  // Ends: gate → cottage (§4.8: gate (8,192), cottage (300,300)).
  const gate = island.meta.gate;
  const cottage = island.meta.cottage;
  if (Math.abs(corridor.start.x - (gate.x + 0.5)) > 1e-9 || Math.abs(corridor.start.z - (gate.z + 0.5)) > 1e-9) {
    bad.push(`start ${JSON.stringify(corridor.start)} ≠ gate (${gate.x},${gate.z})`);
  }
  if (Math.abs(corridor.end.x - (cottage.x + 0.5)) > 1e-9 || Math.abs(corridor.end.z - (cottage.z + 0.5)) > 1e-9) {
    bad.push(`end ${JSON.stringify(corridor.end)} ≠ cottage (${cottage.x},${cottage.z})`);
  }
  // Lengths: authored = committed meta; walk inside the generator's ±10 % band.
  if (Math.abs(corridor.authoredLengthM - island.meta.corridorLengthM) > 0.05) {
    bad.push(`authored ${corridor.authoredLengthM} ≠ meta.corridorLengthM ${island.meta.corridorLengthM}`);
  }
  const band = corridor.lengthM / corridor.authoredLengthM;
  if (band < 0.9 || band > 1.1) {
    bad.push(`walking length ${corridor.lengthM.toFixed(1)} m outside ±10 % of authored ${corridor.authoredLengthM}`);
  }
  if (corridor.widthTiles !== 3) bad.push(`width ${corridor.widthTiles} ≠ 3 tiles (D8)`);
  // positionAt: endpoints exact, direction unit.
  let monoBad = 0;
  for (let d = 0; d <= corridor.lengthM; d += 7.3) {
    const p = corridor.positionAt(d);
    if (Math.hypot(p.dirX, p.dirZ) < 0.999) monoBad++;
  }
  if (monoBad) bad.push(`positionAt geometry: ${monoBad} bad samples`);
  if (corridor.positionAt(-5).x !== corridor.positionAt(0).x) bad.push('positionAt not clamped at 0');
  if (corridor.positionAt(corridor.lengthM + 5).x !== corridor.end.x) bad.push('positionAt not clamped at length');
  // projectToCorridor round-trip on centerline points.
  let projBad = 0;
  for (let i = 0; i < island.path.centerline.length; i += 17) {
    const [tx, tz] = island.path.centerline[i];
    const pr = corridor.projectToCorridor(tx + 0.5, tz + 0.5);
    if (!pr || Math.abs(pr.lateral) > 1e-6) projBad++;
    const back = corridor.positionAt(pr.dist);
    if (Math.hypot(back.x - (tx + 0.5), back.z - (tz + 0.5)) > 1e-6) projBad++;
  }
  if (projBad) bad.push(`projection round-trip: ${projBad} failures`);
  check(bad.length === 0, bad.length === 0
    ? `corridor (D8): fixed centerline gate(${gate.x},${gate.z}) → cottage(${cottage.x},${cottage.z}), ` +
      `authored ${corridor.authoredLengthM} m = meta, walk ${corridor.lengthM.toFixed(1)} m inside ±10 % band, ` +
      `3 tiles wide, projection round-trips`
    : `corridor: ${bad.join('; ')}`);

  // ---- [2b] the router exists and is wired (D68 replaces the ban) ---------
  {
    const routerSrc = readFileSync(join(ROOT, 'src', 'enemies', 'pathfind.js'), 'utf8');
    const code = stripComments(routerSrc);
    const problems = [];
    if (/from\s+['"][^'"]*three|import\s+['"][^'"]*three/.test(routerSrc)) problems.push('three import');
    // A real search: the A* open list + an admissible octile heuristic.
    if (!/heap\.push\(/.test(code)) problems.push('no open list');
    if (!/SQRT2/.test(code) || !/heuristic\(/.test(code)) problems.push('no octile heuristic');
    if (!/Math\.abs\(surface\[ni\] - surface\[i\]\) > 1/.test(code)) problems.push('no slope law');
    if (!/isWater/.test(code)) problems.push('no water law');
    if (!/revision/.test(code)) problems.push('no live-map cache key');
    // USED: types.js drives it on the ground walkers, the Sapper road run and
    // bosses — and waves.js hands it to the stepper context.
    const typeSrc = stripComments(readFileSync(join(ROOT, 'src', 'enemies', 'types.js'), 'utf8'));
    if (!/ctx\.nav && REROUTABLE\.has\(e\.type\) && ctx\.nav\.drive\(/.test(typeSrc)) problems.push('stepWalker does not drive the router');
    if ((typeSrc.match(/ctx\.nav\.drive\(/g) || []).length < 3) problems.push('router not driven from boss + sapper paths');
    const waveSrc = stripComments(readFileSync(join(ROOT, 'src', 'enemies', 'waves.js'), 'utf8'));
    if (!/createNavigator/.test(waveSrc) || !/enemies, nav/.test(waveSrc)) problems.push('waves.js does not wire the navigator');
    check(problems.length === 0, problems.length === 0
      ? 'D68 router: src/enemies/pathfind.js is three-free, holds an A* (octile heuristic, slope + water laws, revision-keyed cache) and is driven by the ground walkers, the Sapper road run and bosses through the director context'
      : `D68 router: ${problems.join('; ')}`);
  }

  // ---- the fixtures the three live-sim sub-checks share -------------------
  /** A pristine live map + road + router (the gate's own copy: never the
   *  module-level island, so [3]+ still see the committed map). */
  function freshSim() {
    const isl = decodeIslandData(JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')));
    const corr = createCorridor(isl);
    const nav = createNavigator({ island: isl, corridor: corr });
    const world = {
      cottagePos: { x: corr.end.x, z: corr.end.z },
      barricadeAhead: () => null,
      damageBarricade() {},
      destroyBarricade() {},
      nearestTower: () => null,
      damageTower() {},
    };
    return { isl, corr, nav, world };
  }

  /** Dig `depth` voxels out of the top of centerline tile `bi`. */
  function digRoad(isl, bi, depth) {
    const [bx, bz] = isl.path.centerline[bi];
    let removed = 0;
    for (let y = isl.surfaceY(bx, bz) - 1; y >= 0 && removed < depth; y--) {
      if (isl.matAt(bx, y, bz) !== 0) {
        isl.removeVoxel(bx, y, bz);
        removed++;
      }
    }
    return { removed, tile: [bx, bz], surface: isl.surfaceY(bx, bz) };
  }

  /** Independent Dijkstra over the LIVE map — the optimality oracle. Own walk
   *  scan, own heap, own law transcription: no shared code with the router. */
  function oracleDistance(isl, sx, sz, gx, gz) {
    const grid = isl.grid;
    const cells = grid * grid;
    const fordMeta = isl.meta.river && isl.meta.river.ford;
    const fordSet = new Set((fordMeta && fordMeta.tiles ? fordMeta.tiles : []).map(([x, z]) => x + ',' + z));
    const walk = new Uint8Array(cells);
    const surf = new Int16Array(cells);
    for (let z = 0; z < grid; z++) {
      for (let x = 0; x < grid; x++) {
        const i = z * grid + x;
        const y = isl.surfaceY(x, z);
        surf[i] = y;
        if (y < 1) continue;
        if (isl.isWater(x, z) && !fordSet.has(x + ',' + z)) continue;
        if (isl.matAt(x, y, z) !== 0 || isl.matAt(x, y + 1, z) !== 0) continue;
        walk[i] = 1;
      }
    }
    const s = sz * grid + sx;
    const g = gz * grid + gx;
    if (!walk[s] || !walk[g]) return Infinity;
    const dist = new Float64Array(cells).fill(Infinity);
    const heap = []; // [cost, index] — small and local on purpose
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
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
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
    while (heap.length) {
      const [d, i] = pop();
      if (d > dist[i]) continue;
      if (i === g) return d;
      const x = i % grid;
      const z = (i / grid) | 0;
      for (const [dx, dz, w] of D) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) continue;
        const ni = nz * grid + nx;
        if (!walk[ni]) continue;
        if (Math.abs(surf[ni] - surf[i]) > 1) continue;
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
    return Infinity;
  }

  // ---- [2c] INVARIANT: unobstructed trace == the committed centerline ------
  {
    const { corr, nav, world } = freshSim();
    const trace = (withNav) => {
      const e = createEnemy('creepling', 1);
      const ctx = withNav ? { corridor: corr, world, enemies: [e], nav } : { corridor: corr, world, enemies: [e] };
      const rows = [];
      let detours = 0;
      for (let f = 0; f < 26000 && !e.leaked; f++) {
        stepEnemy(e, 1 / 60, ctx);
        if (e.route || e.hold) detours++;
        rows.push(`${e.x}|${e.z}|${e.dist}`);
      }
      return { rows, detours, leaked: e.leaked };
    };
    const bare = trace(false);
    const routed = trace(true);
    const identical = bare.rows.length === routed.rows.length &&
      bare.rows.every((r, i) => r === routed.rows[i]);
    const problems = [];
    if (!identical) problems.push('the navigator changed the unobstructed trace');
    if (routed.detours !== 0) problems.push(`${routed.detours} detour/hold frames without an obstruction`);
    if (nav.stats.plans !== 0 || nav.stats.searches !== 0) problems.push(`planner ran with an open road (${nav.stats.plans} plans)`);
    if (!bare.leaked || !routed.leaked) problems.push('the unit did not reach the cottage');
    check(problems.length === 0, problems.length === 0
      ? `D68 invariant: unobstructed walk == the committed centerline BYTE FOR BYTE (${routed.rows.length} frames × (x,z,dist) identical with and without the router; 0 plans, 0 detours) and the unit leaks at ${corr.lengthM.toFixed(1)} m`
      : `D68 invariant: ${problems.join('; ')}`);
  }

  // ---- [2d] USED ON OBSTRUCTION: mined hole → optimal detour → rejoin ------
  {
    const { isl, corr, nav, world } = freshSim();
    const hole = digRoad(isl, 200, 2); // 2 m drop: breaks the maxdh ≤ 1 road edge
    const e = createEnemy('creepling', 1);
    const ctx = { corridor: corr, world, enemies: [e], nav };
    let plan = null;
    let offRoad = 0;
    let frames = 0;
    for (; frames < 200000 && !e.leaked; frames++) {
      stepEnemy(e, 1 / 60, ctx);
      if (e.route && !plan) {
        plan = {
          kind: e.route.kind,
          start: e.route.start,
          tiles: e.route.tiles.map((t) => [t[0], t[1]]),
          cost: e.route.cost,
          targetDist: e.route.targetDist,
        };
      }
      const p = corr.positionAt(e.dist);
      if (Math.hypot(e.x - p.x, e.z - p.z) > 0.75) offRoad++;
    }
    const problems = [];
    if (!plan) problems.push('no route was planned');
    if (plan) {
      if (plan.kind !== 'detour') problems.push(`planned a ${plan.kind} route, want the shortest detour`);
      if (!(plan.tiles.length >= 2)) problems.push(`detour too short (${plan.tiles.length} tiles)`);
      const last = plan.tiles[plan.tiles.length - 1];
      const best = oracleDistance(isl, plan.start[0], plan.start[1], last[0], last[1]);
      if (!Number.isFinite(best)) problems.push('oracle found no route at all (fixture is wrong)');
      else if (Math.abs(best - plan.cost) > 1e-9) {
        problems.push(`detour ${plan.cost.toFixed(6)} m ≠ Dijkstra optimum ${best.toFixed(6)} m`);
      }
      // Rejoin: the route ends ON the road, past the hole, and the unit walks on.
      if (Math.abs(e.dist - corr.lengthM) > 0.01) problems.push(`unit did not reach the cottage (dist ${e.dist.toFixed(2)})`);
      if (!e.leaked) problems.push('unit never leaked at the cottage');
      if (offRoad < 3) problems.push(`unit never actually left the road (${offRoad} frames)`);
    }
    check(problems.length === 0, problems.length === 0
      ? `D68 obstruction: mined (${hole.tile[0]},${hole.tile[1]}) road column ${hole.surface + 2} → ${hole.surface} m (slope law broken) → ` +
        `creepling planned a ${plan.tiles.length}-tile detour from (${plan.start[0]},${plan.start[1]}) rejoining at ${plan.targetDist.toFixed(1)} m: ` +
        `${JSON.stringify(plan.tiles)} = ${plan.cost.toFixed(6)} m — Dijkstra optimum on the same live map ` +
        `${oracleDistance(isl, plan.start[0], plan.start[1], plan.tiles[plan.tiles.length - 1][0], plan.tiles[plan.tiles.length - 1][1]).toFixed(6)} m; ` +
        `${offRoad} off-road frames, leaks at the cottage after ${frames} frames (${nav.stats.searches} A* searches, grid built ${nav.stats.gridBuilds}×)`
      : `D68 obstruction: ${problems.join('; ')}`);
  }

  // ---- [2e] UNAFFECTED: flyers and underground types ----------------------
  {
    const run = (type) => {
      const { isl, corr, nav, world } = freshSim();
      digRoad(isl, 200, 2);
      const e = createEnemy(type, 1);
      const ctx = { corridor: corr, world, enemies: [e], nav };
      let detours = 0;
      let frames = 0;
      for (; frames < 120000 && !e.leaked && !e.dead; frames++) {
        stepEnemy(e, 1 / 60, ctx);
        if (e.route || e.hold) detours++;
      }
      return { detours, plans: nav.stats.plans, searches: nav.stats.searches, leaked: e.leaked, dist: e.dist, lengthM: corr.lengthM, frames };
    };
    const moth = run('moth');
    const mole = run('mole');
    const problems = [];
    if (moth.detours) problems.push(`Moth took ${moth.detours} reroute frames`);
    if (mole.detours) problems.push(`Mole took ${mole.detours} reroute frames`);
    if (moth.plans || mole.plans || moth.searches || mole.searches) problems.push('a flyer/underground unit consulted the planner');
    if (!moth.leaked) problems.push('Moth did not reach the cottage');
    if (Math.abs(mole.dist - mole.lengthM) > 0.01) problems.push(`Mole stuck at ${mole.dist.toFixed(1)} m`);
    check(problems.length === 0, problems.length === 0
      ? `D68 (c) unaffected: with the same road hole, Moth (flyer, ${moth.frames} frames) and Mole (burrows under it) never reroute — 0 detour frames, 0 planner calls, both reach the cottage`
      : `D68 (c): ${problems.join('; ')}`);
  }

  // ---- [2f] S8: sealed map → HOLD at the edge, resume when it opens -------
  {
    const { isl, corr, nav, world } = freshSim();
    digRoad(isl, 200, 2);
    const e = createEnemy('creepling', 1);
    const ctx = { corridor: corr, world, enemies: [e], nav };
    // Walk it up to the break, then ring the unit in: nothing walkable out.
    for (let f = 0; f < 20000 && !e.route && !e.leaked; f++) stepEnemy(e, 1 / 60, ctx);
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
    e.route = null; // the seal lands mid-detour: the router must re-plan
    // One frame arms the hold (it snaps the unit the ≤ HOLD_BACK_M up to the
    // impassable edge); the drift is measured from THAT point.
    stepEnemy(e, 1 / 60, ctx);
    const armed = Boolean(e.hold);
    const held = { x: e.x, z: e.z, dist: e.dist };
    for (let f = 0; f < 900; f++) stepEnemy(e, 1 / 60, ctx);
    const driftM = Math.hypot(e.x - held.x, e.z - held.z);
    const stillHeld = Boolean(e.hold) && driftM < 1e-6 && Math.abs(e.dist - held.dist) < 1e-6;
    // Open it again — the same unit must pick the road back up.
    nav.clearBlocked();
    let replanned = false;
    for (let f = 0; f < 900 && !e.leaked; f++) {
      stepEnemy(e, 1 / 60, ctx);
      if (e.route) { replanned = true; break; }
    }
    const problems = [];
    if (!armed) problems.push('no hold armed on a sealed map');
    if (!stillHeld) problems.push(`held unit drifted ${driftM.toFixed(6)} m / ${(e.dist - held.dist).toFixed(6)} m of road progress (hold ${e.hold ? 'armed' : 'lost'})`);
    if (!replanned) problems.push('the unit did not resume when the map opened');
    check(problems.length === 0, problems.length === 0
      ? `S8 sealed fallback: ringed in (${ring.length} tiles blocked, no wall-breaking in v3) the creepling HOLDS at the impassable edge — ${driftM.toFixed(6)} m drift over 15 s, 0 road progress at ${held.dist.toFixed(2)} m of ${corr.lengthM.toFixed(0)} — and resumes with a ${e.route ? e.route.tiles.length : 0}-tile route the moment the seal lifts`
      : `S8 sealed: ${problems.join('; ')}`);
  }
}

// ---------------------------------------------------------------------------
// [3] Behaviours — ONE assertion per §4.5 type (headless, no renderer).
//     Stub world: the unit gate drives types.js directly; the director-level
//     checks (real builder registry) land in [6].
// ---------------------------------------------------------------------------

/** Stub world adapter for the behaviour unit tests. */
function stubWorld(opts = {}) {
  const barricades = (opts.barricades ?? []).map((b) => ({ hp: 200, maxHp: 200, broken: false, lateral: 0, ...b }));
  const towers = (opts.towers ?? []).map((t) => ({ hp: 150, damageTaken: 0, key: t.key ?? `t${Math.random()}`, ...t }));
  const events = [];
  const world = {
    cottagePos: opts.cottagePos ?? { x: corridor.end.x, z: corridor.end.z },
    barricadeAhead(e) {
      const passed = e.passedBarricadeArc ?? -Infinity;
      for (const b of barricades) {
        if (b.hp <= 0 || b.broken) continue;
        if (b.arc < e.dist - 0.25 || b.arc > e.dist + 1.25) continue;
        if (b.arc < passed + 0.3) continue;
        if (Math.abs((b.lateral ?? 0) - e.lateral) > 1.2) continue;
        return b;
      }
      return null;
    },
    damageBarricade(b, dmg) { b.hp -= dmg; events.push({ t: 'barrDmg', dmg }); },
    destroyBarricade(b) { b.hp = 0; b.broken = true; events.push({ t: 'barrDead' }); },
    nearestTower(x, z, maxDist) {
      let best = null;
      let bestD = maxDist ?? Infinity;
      for (const t of towers) {
        if (t.destroyed) continue;
        const d = Math.hypot(t.x - x, t.z - z);
        if (d <= bestD) { bestD = d; best = t; }
      }
      return best;
    },
    damageTower(t, dmg) { t.hp -= dmg; t.damageTaken += dmg; events.push({ t: 'towerDmg', dmg, key: t.key }); },
  };
  return { world, barricades, towers, events };
}

/** Step an entity until pred(e) or the frame guard runs out. */
function stepUntil(e, dt, ctx, pred, guard = 20000) {
  let frames = 0;
  while (!pred(e) && frames++ < guard && !e.dead && !e.leaked) stepEnemy(e, dt, ctx);
  return frames < guard;
}

{
  const DT = 1 / 60;

  // -- creepling: the baseline — walks, chews 10 dps, resumes after the break
  {
    const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] });
    const e = createEnemy('creepling', 1);
    const ctx = { corridor, world: stub.world, enemies: [e] };
    const reached = stepUntil(e, DT, ctx, (x) => x.state === 'chew');
    if (!reached) fail('creepling: never engaged the Barricade (no stop-and-chew)');
    else {
      const hp0 = stub.barricades[0].hp;
      for (let i = 0; i < 60; i++) stepEnemy(e, DT, ctx); // 1 s of chewing
      const chewed = hp0 - stub.barricades[0].hp;
      if (Math.abs(chewed - 10) > 1e-6) fail(`creepling: chewed ${chewed} in 1 s, §4.5 says 10 dps`);
      else {
        // 200 HP at 10 dps = 20 s more; then it walks on past the arc.
        stepUntil(e, DT, ctx, (x) => x.state === 'walk' && x.dist > 21);
        if (!(e.state === 'walk' && e.dist > 21)) fail('creepling: did not resume walking after the Barricade broke');
        else ok('creepling: baseline walker — stops at a Barricade, chews exactly 10 dps, resumes after the break');
      }
    }
  }

  // -- skitter: climbs Barricades (1 s hop), the Barricade takes nothing
  {
    const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] });
    const e = createEnemy('skitter', 1);
    const ctx = { corridor, world: stub.world, enemies: [e] };
    const reached = stepUntil(e, DT, ctx, (x) => x.state === 'climb');
    if (!reached) fail('skitter: never entered the climb state at a Barricade');
    else {
      const hp0 = stub.barricades[0].hp;
      const passed = stepUntil(e, DT, ctx, (x) => x.state === 'walk' && x.dist > stub.barricades[0].arc + 0.5);
      const climbFrames = e.stateT;
      if (!passed) fail('skitter: never got past the Barricade');
      else if (stub.barricades[0].hp !== hp0) fail(`skitter: damaged the Barricade (${hp0} → ${stub.barricades[0].hp}); climbing must cost it nothing`);
      else {
        // Re-walk past the same arc must not re-trigger (passed marker).
        for (let i = 0; i < 30; i++) stepEnemy(e, DT, ctx);
        if (e.state === 'climb') fail('skitter: re-triggered the climb on the same Barricade');
        else ok(`skitter: hops Barricades in a 1 s climb (hop verified), Barricade HP untouched, no re-trigger`);
      }
    }
  }

  // -- boulder: smashes 40 dps; slow-immune beyond −30 %
  {
    const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] });
    const e = createEnemy('boulder', 1);
    const ctx = { corridor, world: stub.world, enemies: [e] };
    const reached = stepUntil(e, DT, ctx, (x) => x.state === 'chew');
    if (!reached) fail('boulder: never engaged the Barricade');
    else {
      const hp0 = stub.barricades[0].hp;
      for (let i = 0; i < 60; i++) stepEnemy(e, DT, ctx);
      const smashed = hp0 - stub.barricades[0].hp;
      if (Math.abs(smashed - 40) > 1e-6) fail(`boulder: smashed ${smashed} in 1 s, §4.5 says 40 dps`);
      else {
        applySlow(e, -0.5); // Frost L1 chill is −40 %; deeper than the floor
        const sClamped = effectiveSpeed(e);
        if (Math.abs(sClamped - e.speed * 0.7) > 1e-9) fail(`boulder: −50 % slow gave ${sClamped}, slow-immune floor is −30 % (want ${e.speed * 0.7})`);
        else {
          applySlow(e, -0.2); // shallower than the floor: takes it fully
          const sFull = effectiveSpeed(e);
          if (Math.abs(sFull - e.speed * 0.8) > 1e-9) fail(`boulder: −20 % slow gave ${sFull}, want ${e.speed * 0.8}`);
          else ok('boulder: smashes Barricades at exactly 40 dps; slows clamp at the −30 % floor (−50 % → 0.7× speed, −20 % → 0.8×)');
        }
      }
    }
  }

  // -- moth: flies (ignores road & walls), dives nearest tower for 40 (D14)
  {
    // Tower on the straight gate→cottage flight line, midpoint.
    const mid = { x: (corridor.start.x + corridor.end.x) / 2, z: (corridor.start.z + corridor.end.z) / 2 };
    const stub = stubWorld({
      towers: [{ key: 'tower1', x: mid.x, z: mid.z }],
      barricades: [{ key: 'b1', arc: 50 }], // on the road — irrelevant to a flyer
    });
    const e = createEnemy('moth', 1);
    e.x = corridor.start.x;
    e.z = corridor.start.z;
    const ctx = { corridor, world: stub.world, enemies: [e] };
    // Fly until the dive lands (or the guard fires).
    const dived = stepUntil(e, DT, ctx, (x) => stub.towers[0].damageTaken > 0, 40000);
    if (!dived) fail('moth: never dove the tower on its flight line');
    else if (stub.towers[0].damageTaken !== 40) fail(`moth: dive dealt ${stub.towers[0].damageTaken}, §4.5 says 40`);
    else {
      // One dive per tower: keep flying to the cottage, no second dive.
      const reached = stepUntil(e, DT, ctx, (x) => x.leaked, 40000);
      if (!reached) fail('moth: never reached the cottage after the dive');
      else if (stub.towers[0].damageTaken !== 40) fail('moth: dived the same tower twice');
      else if (stub.barricades[0].hp !== 200) fail('moth: interacted with a road Barricade — flyers ignore road & walls');
      else ok('moth: flies the straight gate→cottage line (road Barricade untouched), dives the nearest tower for exactly 40, once, then leaks at the cottage');
    }
  }

  // -- mole: burrows under Barricades; 30 % progress burrow, untargetable 6 s,
  //    resurfaces +25 %
  {
    const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] }); // before the 30 % trigger
    const e = createEnemy('mole', 1);
    const ctx = { corridor, world: stub.world, enemies: [e] };
    let sawChew = false;
    let burrowAt = null;
    let resurfaced = false;
    let frames = 0;
    const triggerDist = corridor.lengthM * BEHAVIORS.mole.burrowAtProgress;
    while (frames++ < 40000 && !resurfaced) {
      stepEnemy(e, DT, ctx);
      if (e.state === 'chew' || e.state === 'climb') sawChew = true;
      if (burrowAt === null && e.state === 'burrow') burrowAt = { dist: e.dist, targetable: e.targetable };
      if (burrowAt !== null && e.state === 'walk' && e.hasBurrowed && e.targetable) resurfaced = true;
    }
    if (sawChew) fail('mole: stopped at a Barricade — it must burrow UNDER them');
    else if (stub.barricades[0].hp !== 200) fail('mole: damaged the Barricade it burrowed under');
    else if (burrowAt === null) fail('mole: never burrowed at 30 % road progress');
    else if (Math.abs(burrowAt.dist - triggerDist) > 1.5) fail(`mole: burrowed at ${burrowAt.dist.toFixed(1)} m, want ≈${triggerDist.toFixed(1)} m (30 % of the walk)`);
    else if (burrowAt.targetable !== false) fail('mole: burrowed but stayed targetable');
    else if (!resurfaced) fail('mole: never resurfaced after 6 s');
    else if (Math.abs(e.speedMul - 1.25) > 1e-9) fail(`mole: resurfaced speed multiplier ${e.speedMul}, §4.5 says +25 %`);
    else {
      // Untargetable for the full 6 s window: re-check mid-burrow.
      const e2 = createEnemy('mole', 1);
      e2.dist = triggerDist - 0.01;
      const ctx2 = { corridor, world: stubWorld({}).world, enemies: [e2] };
      stepUntil(e2, DT, ctx2, (x) => x.state === 'burrow', 1000);
      let t = 0;
      while (t < 5.5 && e2.state === 'burrow') { stepEnemy(e2, DT, ctx2); t += DT; }
      if (e2.targetable !== false) fail('mole: became targetable before the 6 s burrow window ended');
      else ok('mole: burrows UNDER Barricades (untouched), triggers at 30 % progress, untargetable the full 6 s, resurfaces at +25 % speed');
    }
  }

  // -- carapace: frontal armour −70 % in the 120° front arc; chews 12 dps
  {
    const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] });
    const e = createEnemy('carapace', 1);
    const ctx = { corridor, world: stub.world, enemies: [e] };
    stepUntil(e, DT, ctx, (x) => x.state === 'walk' && x.dist > 2); // get moving, facing set
    const hpBefore = e.hp;
    const probe = (from) => {
      e.hp = hpBefore; // each probe starts from full HP (the hits would
      e.dead = false; // otherwise kill a wave-1 Carapace)
      return damageEnemy(e, 100, from);
    };
    const appliedFront = probe({ x: e.x + e.dirX * 2, z: e.z + e.dirZ * 2 });
    if (Math.abs(appliedFront - 30) > 1e-9) fail(`carapace: front-arc hit applied ${appliedFront}, −70 % armour wants 30`);
    else {
      const appliedBack = probe({ x: e.x - e.dirX * 2, z: e.z - e.dirZ * 2 });
      if (Math.abs(appliedBack - 100) > 1e-9) fail(`carapace: rear hit applied ${appliedBack}, wants full 100 (flanking works)`);
      else {
        // Arc edge: 90° to the side (cos 0 < 0.5) is OUTSIDE the 120° arc.
        const appliedSide = probe({ x: e.x - e.dirZ * 2, z: e.z + e.dirX * 2 });
        if (Math.abs(appliedSide - 100) > 1e-9) fail(`carapace: 90° side hit applied ${appliedSide}, wants 100 (arc is ±60°)`);
        else {
          e.hp = hpBefore; // reset for the chew check
          e.dead = false;
          stepUntil(e, DT, ctx, (x) => x.state === 'chew');
          if (e.state !== 'chew') fail('carapace: never engaged the Barricade');
          else {
            const hp0 = stub.barricades[0].hp;
            for (let i = 0; i < 60; i++) stepEnemy(e, DT, ctx);
            const chewed = hp0 - stub.barricades[0].hp;
            if (Math.abs(chewed - 12) > 1e-6) fail(`carapace: chewed ${chewed} in 1 s, §4.5 says 12 dps`);
            else ok('carapace: −70 % armour inside the 120° front arc (30 applied), full damage from rear/side (flanking), chews 12 dps');
          }
        }
      }
    }
  }

  // -- spore: heals 5 HP/s r4, no stack; chews 8 dps
  {
    const spore = createEnemy('spore', 1);
    spore.x = 100; spore.z = 100;
    const hurt1 = createEnemy('creepling', 1);
    hurt1.x = 102; hurt1.z = 100; hurt1.hp = 10; // 2 m — inside r4
    const hurt2 = createEnemy('creepling', 1);
    hurt2.x = 100; hurt2.z = 103; hurt2.hp = 10; // 3 m — inside r4
    const far = createEnemy('creepling', 1);
    far.x = 106; far.z = 100; far.hp = 10; // 6 m — outside r4
    const field = [spore, hurt1, hurt2, far];
    const healed = sporeHealPass(field, 1.0); // 1 s
    if (Math.abs(hurt1.hp - 15) > 1e-9 || Math.abs(hurt2.hp - 15) > 1e-9) {
      fail(`spore: allies healed ${hurt1.hp - 10}/${hurt2.hp - 10} HP in 1 s, want 5 each`);
    } else if (far.hp !== 10) {
      fail(`spore: ally at 6 m healed ${far.hp - 10}, r4 must not reach`);
    } else {
      // No stack: a SECOND spore on top of the first changes nothing.
      const spore2 = createEnemy('spore', 1);
      spore2.x = 101; spore2.z = 100;
      field.push(spore2);
      hurt1.hp = 10; hurt2.hp = 10;
      sporeHealPass(field, 1.0);
      if (Math.abs(hurt1.hp - 15) > 1e-9) fail(`spore: stacking a 2nd Spore healed ${hurt1.hp - 10} HP — "no stack" violated`);
      else {
        // chew 8 dps at a Barricade
        const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] });
        const s2 = createEnemy('spore', 1);
        const ctx = { corridor, world: stub.world, enemies: [s2] };
        stepUntil(s2, DT, ctx, (x) => x.state === 'chew');
        const hp0 = stub.barricades[0].hp;
        for (let i = 0; i < 60; i++) stepEnemy(s2, DT, ctx);
        const chewed = hp0 - stub.barricades[0].hp;
        if (Math.abs(chewed - 8) > 1e-6) fail(`spore: chewed ${chewed} in 1 s, §4.5 says 8 dps`);
        else ok('spore: heals allies 5 HP/s within r4 (6 m ally untouched), a 2nd Spore does not stack, chews 8 dps');
      }
    }
  }

  // -- blob: splits into 2 × 28 HP on death
  {
    const blob = createEnemy('blob', 15, { dist: 50 });
    blob.x = 50; blob.z = 0;
    const applied = damageEnemy(blob, 9999);
    if (!blob.dead) fail('blob: 9999 damage did not kill it');
    else {
      const splits = blobSplits(blob);
      if (splits.length !== 2) fail(`blob: split into ${splits.length}, §4.5 says 2`);
      else if (splits.some((s) => s.hp !== 28 || s.maxHp !== 28)) fail(`blob: split HP ${splits.map((s) => s.hp)} ≠ 28 each (published flat)`);
      else if (splits.some((s) => s.wave !== 15 || Math.abs(s.dist - 50) > 1e-9)) fail('blob: splits lost the parent wave/progress');
      else ok('blob: on death splits into exactly 2 fragments of 28 HP at the parent progress/wave');
    }
  }

  // -- sapper: leaves road, seeks nearest tower, detonates r1.5 for 80;
  //    cottage only if no tower within 10 m
  {
    // Scenario A: a tower 6 m off the road at arc ≈ 30 → the sapper must
    // leave the road, close in, and detonate for exactly 80.
    // V3-A (D67): the corridor gained turns here, so "6 m perpendicular at arc
    // 30" can land back on a road that curves INTO the offset (it did: the
    // tower sat 1.4 m off the centreline at arc ~35). The scenario picks a
    // LEGAL off-road tower instead — a buildable tile whose lateral distance to
    // the whole corridor is ≥ 5 m, nearest arc ≈ 30.
    let tower = null;
    for (const arc of [30, 28, 32, 26, 34, 24, 36, 22, 38]) {
      const p = corridor.positionAt(arc);
      for (const side of [1, -1]) {
        const cx = p.x + -p.dirZ * side * 6;
        const cz = p.z + p.dirX * side * 6;
        const lat = Math.abs(corridor.projectToCorridor(cx, cz).lateral);
        if (lat < 5.0) continue;
        if (!island.isBuildable(Math.floor(cx), Math.floor(cz))) continue;
        tower = { key: 'towerA', x: cx, z: cz, hp: 150, damageTaken: 0 };
        break;
      }
      if (tower) break;
    }
    if (!tower) fail('sapper scenario: no legal off-road tower tile found near arc 30');
    const stubA = stubWorld({ towers: [tower] });
    const eA = createEnemy('sapper', 1);
    const ctxA = { corridor, world: stubA.world, enemies: [eA] };
    const detonated = stepUntil(eA, DT, ctxA, (x) => x.detonated, 20000);
    if (!detonated) fail('sapper: never detonated on a tower within 10 m');
    else if (stubA.towers[0].damageTaken !== 80) fail(`sapper: detonation dealt ${stubA.towers[0].damageTaken}, §4.5 says 80`);
    else {
      // It strayed off the road to get there.
      const proj = corridor.projectToCorridor(eA.x, eA.z);
      if (Math.abs(proj.lateral) < 1.5) fail(`sapper: detonated but never left the road (lateral ${proj.lateral.toFixed(2)} m)`);
      else {
        // Scenario B: no tower anywhere → road-run to the cottage (leak).
        const stubB = stubWorld({ towers: [] });
        const eB = createEnemy('sapper', 20); // Dg(20) = 3.28 → raw 49 → capped 40
        const ctxB = { corridor, world: stubB.world, enemies: [eB] };
        const leaked = stepUntil(eB, DT, ctxB, (x) => x.leaked, 40000);
        if (!leaked) fail('sapper: with no tower within 10 m it must run the road to the cottage');
        else if (eB.state !== 'walk' && eB.state !== 'burrow') fail(`sapper: left the road with no tower present (state ${eB.state})`);
        else {
          const rd = (num, den) => Math.floor((2 * num + den) / (2 * den));
          const raw = rd(15 * (100 + 12 * 19), 100); // 15 × Dg(20) = 49
          if (raw !== 49) fail(`sapper leak raw: ${raw} ≠ 49`);
          else if (leakSiege('sapper', 20) !== 40) fail(`sapper leak capped: ${leakSiege('sapper', 20)} ≠ 40 (wave-20 siege raw 49 → D18 cap 40)`);
          else ok('sapper: leaves the road for a tower within 10 m, detonates r1.5 for exactly 80 (off-road verified); with no tower it runs the road to the cottage (wave-20 siege raw 49 → capped 40)');
        }
      }
    }
  }

  // -- phantom: phases through Barricades; the night light rule
  {
    const stub = stubWorld({ barricades: [{ key: 'b1', arc: 20 }] });
    const e = createEnemy('phantom', 1);
    const ctx = { corridor, world: stub.world, enemies: [e] };
    // Walk the whole corridor: it must never stop at the Barricade.
    let stopped = false;
    let frames = 0;
    while (frames++ < 40000 && !e.leaked) {
      stepEnemy(e, DT, ctx);
      if (e.state === 'chew' || e.state === 'climb' || e.state === 'burrow') stopped = true;
    }
    if (stopped) fail('phantom: stopped at a Barricade — it phases through them');
    else if (stub.barricades[0].hp !== 200) fail('phantom: damaged the Barricade it phased through');
    else if (!e.leaked) fail('phantom: never reached the cottage');
    else {
      // Visibility rule: TD always; FPS day always; FPS night only in light.
      e.x = 100; e.z = 100;
      const vis = (o) => phantomVisible(e, o);
      const bad = [];
      if (!vis({ viewMode: 'td', isNight: true })) bad.push('TD night must always see the Phantom');
      if (!vis({ viewMode: 'td', isNight: false })) bad.push('TD day must always see the Phantom');
      if (!vis({ viewMode: 'fps', isNight: false, lights: [] })) bad.push('FPS day must see the Phantom');
      if (vis({ viewMode: 'fps', isNight: true, lights: [] })) bad.push('FPS night outside light must NOT see the Phantom');
      if (!vis({ viewMode: 'fps', isNight: true, lights: [{ x: 103, z: 100, r: BEHAVIORS.phantom.beaconLightR }] })) bad.push('Beacon r8 must reveal the Phantom');
      if (vis({ viewMode: 'fps', isNight: true, lights: [{ x: 106, z: 100, r: BEHAVIORS.phantom.towerLightR }] })) bad.push('tower light r5 at 6 m must NOT reveal the Phantom');
      if (!vis({ viewMode: 'fps', isNight: true, lights: [{ x: 104, z: 100, r: BEHAVIORS.phantom.towerLightR }] })) bad.push('tower light r5 at 4 m must reveal the Phantom');
      if (bad.length) fail(`phantom visibility: ${bad.join('; ')}`);
      else ok('phantom: phases through Barricades (untouched, full walk), TD always visible, FPS night hidden outside light — Beacon r8 / tower light r5 reveal it');
    }
  }
}

// ---------------------------------------------------------------------------
// [4] §4.2 table — recomputed n = 1..60, diffed cell-by-cell vs SPEC.html.
// ---------------------------------------------------------------------------
{
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const afterHeader = spec.split('<h2 id="wavestable">')[1];
  if (!afterHeader) {
    fail('SPEC.html: §4.2 section (id="wavestable") not found');
  } else {
    const section = afterHeader.split('<h2 id="towertable">')[0];
    const docRows = new Map();
    for (const tr of section.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
        .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim());
      if (cells.length < 8 || !/^\d+$/.test(cells[0])) continue;
      docRows.set(Number.parseInt(cells[0], 10), cells);
    }
    check(docRows.size === 24, `§4.2 published rows parsed: ${docRows.size} (want 24: waves 1–18 + checkpoints 21/24/27/30/45/60)`);

    const TYPE_CODES = { Cr: 'creepling', Sk: 'skitter', Bo: 'boulder', Mo: 'moth', Ml: 'mole', Ca: 'carapace', Sp: 'spore', Bl: 'blob', Sa: 'sapper', Ph: 'phantom' };
    const BOSS_NAMES = { Warden: 'warden', 'Brood Mother': 'brood_mother', 'Tunnel King': 'tunnel_king', 'Frost Revenant': 'frost_revenant', Geranium: 'geranium' };
    const intOf = (s) => Number.parseInt(s.replace(/[^\d]/g, ''), 10);
    const canonComp = (comp) => JSON.stringify(Object.entries(comp).sort());

    let rowBad = 0;
    const firstBad = [];
    for (const [n, cells] of [...docRows.entries()].sort((a, b) => a[0] - b[0])) {
      const kr = waveRow(n);
      const problems = [];
      const phase = cells[1] === 'BOSS' ? 'BOSS' : '';
      if (kr.phase !== phase) problems.push(`phase ${kr.phase} ≠ '${phase}'`);
      if (kr.regulars !== intOf(cells[2])) problems.push(`regulars ${kr.regulars} ≠ ${cells[2]}`);
      // composition (elided cells: "…+Ph×2" / "all 10 types")
      const compCell = cells[3];
      if (/^all \d+ types$/.test(compCell)) {
        if (!Object.values(kr.composition).every((v) => v > 0)) problems.push('composition not all 10 types');
      } else if (compCell.startsWith('…')) {
        const m = compCell.match(/×(\d+)$/);
        if (!m || kr.composition.phantom !== Number.parseInt(m[1], 10)) problems.push(`elided composition tail ≠ Phantom×${m?.[1]}`);
      } else {
        const want = {};
        for (const tok of compCell.split(/\s+/).filter(Boolean)) {
          const m = tok.match(/^([A-Za-z]{2})×(\d+)$/);
          if (!m) { problems.push(`unparseable token "${tok}"`); continue; }
          want[TYPE_CODES[m[1]]] = Number.parseInt(m[2], 10);
        }
        if (canonComp(want) !== canonComp(kr.composition)) problems.push(`composition ${canonComp(kr.composition)} ≠ ${compCell}`);
      }
      // boss + cycle + HP
      if (cells[4] === '—') {
        if (kr.boss !== null) problems.push(`boss ${kr.boss} ≠ —`);
      } else {
        const m = cells[4].match(/^(.+) \(c(\d+)\)$/);
        if (!m) problems.push(`unparseable boss cell "${cells[4]}"`);
        else {
          const id = BOSS_NAMES[m[1]];
          if (kr.boss !== id) problems.push(`boss ${kr.boss} ≠ ${id}`);
          if (kr.bossCycle !== Number.parseInt(m[2], 10)) problems.push(`cycle ${kr.bossCycle} ≠ c${m[2]}`);
        }
        if (kr.bossHp !== intOf(cells[5])) problems.push(`bossHp ${kr.bossHp} ≠ ${cells[5]}`);
      }
      if (kr.ehp !== intOf(cells[6])) problems.push(`ehp ${kr.ehp} ≠ ${cells[6]}`);
      if (kr.leak !== intOf(cells[7])) problems.push(`leak ${kr.leak} ≠ ${cells[7]}`);
      if (problems.length) {
        rowBad++;
        if (firstBad.length < 6) firstBad.push(`n=${n}: ${problems.join('; ')}`);
      }
    }
    check(rowBad === 0, rowBad === 0
      ? `§4.2 table: all ${docRows.size} published rows (n = 1–18, 21, 24, 27, 30, 45, 60) recompute cell-by-cell from constants.js — phase, regulars, composition, boss+cycle, boss HP, EHP, leak`
      : `§4.2 table: ${rowBad} row(s) drift — ${firstBad.join(' | ')}`);

    // Full sweep n = 1..60: laws hold, boss regulars = ⌊C/2⌋, cap at 27.
    let sweepBad = 0;
    for (let n = 1; n <= 60; n++) {
      const c = waveCount(n);
      if (c > 60) sweepBad++;
      if (isBossWave(n) && waveRegularCount(n) !== Math.floor(c / 2)) sweepBad++;
      const comp = waveComposition(n);
      const sum = Object.values(comp).reduce((a, b) => a + b, 0);
      if (sum !== waveRegularCount(n)) sweepBad++;
      if (!Number.isFinite(waveRow(n).ehp)) sweepBad++;
    }
    check(sweepBad === 0, sweepBad === 0
      ? 'full sweep n = 1..60: C(n) ≤ 60, composition sums = regulars, boss waves carry ⌊C(n)/2⌋, EHP finite everywhere'
      : `full sweep: ${sweepBad} violations`);

    // Overflow rule (D18): count frozen at 60 past wave 27; cap reached AT 27.
    const capBad = [];
    if (waveCount(26) !== 58) capBad.push(`C(26) = ${waveCount(26)} ≠ 58`);
    if (waveCount(27) !== 60) capBad.push(`C(27) = ${waveCount(27)} ≠ 60 (cap must be reached at wave 27)`);
    for (let n = 28; n <= 60; n++) if (waveCount(n) !== 60) capBad.push(`C(${n}) = ${waveCount(n)} ≠ 60 (frozen)`);
    check(capBad.length === 0, capBad.length === 0
      ? 'overflow rule: C(26) = 58 → C(27) = 60 = cap, frozen at 60 for every wave past 27'
      : `overflow rule: ${capBad.join('; ')}`);
  }
}

// ---------------------------------------------------------------------------
// [5] Boss cycle — order mod 5, k, cycle, ×1.35/cycle on HP AND bounty.
// ---------------------------------------------------------------------------
{
  const rd = (num, den) => Math.floor((2 * num + den) / (2 * den));
  const ORDER = ['warden', 'brood_mother', 'tunnel_king', 'frost_revenant', 'geranium'];
  let bad = 0;
  const firstBad = [];
  for (let n = 3; n <= 60; n += 3) {
    const k = Math.floor(n / 3) - 1;
    const wantName = ORDER[k % 5];
    const wantCycle = Math.floor(k / 5) + 1;
    const wantCycleMul = 1 + 0.35 * Math.floor(k / 5);
    const b = bossForWave(n);
    if (!b) { bad++; if (firstBad.length < 5) firstBad.push(`n=${n}: no boss`); continue; }
    if (b.name !== wantName) { bad++; if (firstBad.length < 5) firstBad.push(`n=${n}: ${b.name} ≠ ${wantName}`); }
    if (b.cycle !== wantCycle) { bad++; if (firstBad.length < 5) firstBad.push(`n=${n}: cycle ${b.cycle} ≠ ${wantCycle}`); }
    if (b.cycleIndex !== k) { bad++; if (firstBad.length < 5) firstBad.push(`n=${n}: k ${b.cycleIndex} ≠ ${k}`); }
    // HP: base × M(n) × cycle multiplier (published-table arithmetic).
    const mNum = 100 + 30 * (n - 1);
    const cycNum = 100 + 35 * Math.floor(k / 5);
    const wantHp = rd(BOSSES[wantName].hp * mNum * cycNum, 10000);
    if (bossWaveHp(n) !== wantHp) { bad++; if (firstBad.length < 5) firstBad.push(`n=${n}: bossHp ${bossWaveHp(n)} ≠ ${wantHp}`); }
    // Bounty: base × Mb(n) × the SAME cycle factor (§4.6) — director law.
    const mbNum = 100 + 2 * (n - 1);
    const wantBounty = rd(BOSSES[wantName].bounty * mbNum * cycNum, 10000);
    const gotBounty = bountyCoins(null, n, wantName);
    if (gotBounty !== wantBounty) { bad++; if (firstBad.length < 5) firstBad.push(`n=${n}: boss bounty ${gotBounty} ≠ ${wantBounty}`); }
  }
  check(bad === 0, bad === 0
    ? 'boss cycle: every 3rd wave n = 3..60 — order mod 5 (Warden→Brood Mother→Tunnel King→Frost Revenant→Geranium), k = ⌊n/3⌋−1, cycle = ⌊k/5⌋+1, HP × M(n) × (1+0.35⌊k/5⌋)'
    : `boss cycle: ${bad} violation(s) — ${firstBad.join(' | ')}`);

  // The cycle multiplier is ×1.35 PER CYCLE on HP and bounty alike (§4.1).
  {
    // Exact published integers: Warden c1 (wave 3) = 1 440, Warden c2 (wave
    // 18) = 7 412 (7 411.5 rounds half-up — the table's published value).
    const hp0 = bossWaveHp(3);
    const hp5 = bossWaveHp(18);
    if (hp0 !== 1440 || hp5 !== 7412) {
      fail(`boss cycle HP: wave 3 = ${hp0} (want 1 440), wave 18 = ${hp5} (want 7 412)`);
    } else {
      // Ratio ≈ (M(18) × 1.35) / M(3); the half-up rounding on 7 411.5 gives
      // at most 0.5/1 440 of slack — 1e-3 covers it with room to spare.
      const wantRatio = (100 + 30 * 17) * 135 / ((100 + 30 * 2) * 100);
      const gotRatio = hp5 / hp0;
      if (Math.abs(gotRatio / wantRatio - 1) > 1e-3) fail(`boss cycle multiplier: HP ratio ${gotRatio} vs ${wantRatio}`);
      else ok('boss cycle multiplier: ×1.35 per cycle on HP — wave 3 Warden 1 440 → wave 18 Warden c2 7 412 (exact published integers)');
    }
  }

  // P5 exit: bosses 3/6/9/12/15 spawn with the PUBLISHED stats (§4.2).
  {
    const published = { 3: ['warden', 1440], 6: ['brood_mother', 1750], 9: ['tunnel_king', 2720], 12: ['frost_revenant', 3225], 15: ['geranium', 7280] };
    let spawnBad = 0;
    const bad = [];
    for (const [ns, [name, hp]] of Object.entries(published)) {
      const n = Number(ns);
      const b = bossForWave(n);
      const e = createBoss(name, n);
      if (!b || b.name !== name) { spawnBad++; bad.push(`n=${n}: bossForWave ≠ ${name}`); }
      if (e.hp !== hp || e.maxHp !== hp) { spawnBad++; bad.push(`n=${n}: ${name} HP ${e.hp} ≠ published ${hp}`); }
    }
    check(spawnBad === 0, spawnBad === 0
      ? 'P5 exit: bosses 3/6/9/12/15 spawn with the published stats — Warden 1 440, Brood Mother 1 750, Tunnel King 2 720, Frost Revenant 3 225, Geranium 7 280'
      : `boss spawn stats: ${bad.join('; ')}`);
  }
}

// ---------------------------------------------------------------------------
// [6] Cottage siege + economy — director-level integration (the P5 laws that
//     tie §4.1 to the field): leak siege capped 40/enemy, bounty ledger
//     conservation, wave-end law, blob splits in the field, dawn counting.
// ---------------------------------------------------------------------------
{
  const DT = 1 / 60;
  const rd = (num, den) => Math.floor((2 * num + den) / (2 * den));

  /** Minimal stub world: no Barricades, no towers — everything leaks. */
  const mkWorld = () => ({
    cottagePos: { x: corridor.end.x, z: corridor.end.z },
    barricadeAhead: () => null,
    damageBarricade: () => {},
    destroyBarricade: () => {},
    nearestTower: () => null,
    damageTower: () => {},
  });

  // -- Siege law: raw = base × Dg(n) half-up, then the D18 cap min(raw, 40).
  {
    // Wave-60 Geranium (the acceptance case): 15 × Dg(60) = 15 × 8.08 =
    // 121.2 → 121 raw → capped 40.
    const raw60 = rd(15 * (100 + 12 * 59), 100);
    const capped60 = leakSiege(null, 60, 'geranium');
    if (raw60 !== 121) fail(`wave-60 Geranium raw siege ${raw60} ≠ 121`);
    else if (capped60 !== 40) fail(`wave-60 Geranium capped siege ${capped60} ≠ 40`);
    else {
      let sweepBad = 0;
      for (let n = 1; n <= 60; n++) {
        for (const t of ENEMY_ORDER) if (leakSiege(t, n) > 40) sweepBad++;
        for (const b of Object.keys(BOSSES)) if (leakSiege(null, n, b) > 40) sweepBad++;
      }
      if (sweepBad) fail(`siege cap: ${sweepBad} leak(s) above 40 across n = 1..60`);
      else ok('siege law: wave-60 Geranium raw 121 → capped 40; every type × boss × wave 1..60 leaks at most 40 (D18 cap)');
    }
  }

  // -- Unlock ladder (§4.2): each type's FIRST wave in the composition is its
  //    unlock wave — the ladder the table's composition column encodes.
  {
    const firstSeen = {};
    for (let n = 1; n <= 60; n++) {
      const comp = waveComposition(n);
      for (const [t, c] of Object.entries(comp)) {
        if (c > 0 && firstSeen[t] === undefined) firstSeen[t] = n;
      }
    }
    const bad = [];
    for (const t of ENEMY_ORDER) {
      if (firstSeen[t] !== ENEMIES[t].unlock) bad.push(`${t}: first seen wave ${firstSeen[t]} ≠ unlock ${ENEMIES[t].unlock}`);
    }
    check(bad.length === 0, bad.length === 0
      ? 'unlock ladder: Creepling 1, Skitter 3, Boulder 5, Moth 7, Mole 9, Carapace 11, Spore 13, Blob 15, Sapper 17, Phantom 19 — first composition appearance = unlock wave for all 10'
      : `unlock ladder: ${bad.join('; ')}`);
  }

  // -- Director: wave 1 leak run — 8 Creeplings, no towers → every leak
  //    sieges the cottage 5 (base) × Dg(1) = 5; wave ends when the field
  //    clears; the dawn hook counts the cleared wave.
  {
    const cottage = createCottage();
    const leaks = [];
    const coins = [];
    let waveEnds = 0;
    const dir = createWaveDirector({
      corridor,
      world: mkWorld(),
      onCoin: (c) => coins.push(c),
      onLeak: (e, dmg) => {
        leaks.push(dmg);
        cottage.applySiege(dmg);
      },
      onWaveEnd: () => waveEnds++,
    });
    const sched = waveSchedule(1);
    if (sched.length !== 8) fail(`wave 1 schedule: ${sched.length} spawns ≠ 8`);
    dir.startWave(1);
    // D29: the frame guard scales with the corridor — the wave ends when the
    // last spawn has walked the whole length and leaked. The last of 8 spawns
    // lands at W(1)·(n−1)/n = 22·7/8 = 19.25 s; the walk is corridor.lengthM /
    // creepling speed = 808.2 / 2.2 = 367.4 s. The old 30000-frame guard
    // (500 s) was sized for the 695 m corridor (walk ≈ 708 m → 322 s); the
    // V2-A turny-path corridor (808.2 m staircase) walks ≈ 367 s, so the guard
    // becomes (spawn spread + walk + 60 s margin) × 60 ≈ 26 800 frames.
    const walkS = corridor.lengthM / ENEMIES.creepling.speed;
    const lastSpawnS = (Math.min(20 + 2 * 1, 80) * (sched.length - 1)) / sched.length;
    const guard = Math.ceil((lastSpawnS + walkS + 60) * 60);
    let frames = 0;
    while (dir.update(DT) && frames++ < guard);
    if (frames >= guard) fail('wave 1 leak run: never ended (frame guard)');
    else if (leaks.length !== 8) fail(`wave 1: ${leaks.length} leaks ≠ 8`);
    else if (leaks.some((d) => d !== 5)) fail(`wave 1: leak damages ${[...new Set(leaks)]} ≠ 5 (base 5 × Dg(1))`);
    else if (cottage.hp !== 60) fail(`cottage hp ${cottage.hp} ≠ 60 (100 − 8 × 5)`);
    else if (dir.phase !== 'idle' || waveEnds !== 1 || dir.cleared !== 1) fail('wave-end law: field cleared but phase/cleared/waveEnds wrong');
    else if (coins.length !== 0 || dir.coinLedger !== 0) fail('leak run paid bounties — leaks must not');
    else if (dir.seedsAtDawn() !== 10) fail(`dawn hook: ${dir.seedsAtDawn()} ≠ 10 (1 wave × 10 + 0 // 100)`);
    else ok('director wave 1: 8 spawns on the fixed corridor, all leak at 5 siege each, cottage 100 → 60, wave ends on a clear field, dawn hook counts 10 Seeds');
  }

  // -- Director: wave 1 kill run — bounty ledger conservation: 8 × 5 = 40 (D30).
  {
    const coins = [];
    const dir = createWaveDirector({
      corridor,
      world: mkWorld(),
      onCoin: (c) => coins.push(c),
    });
    dir.startWave(1);
    let frames = 0;
    while (dir.queue.length > 0 && frames++ < 5000) dir.update(DT); // spawn all
    if (dir.enemies.length !== 8) fail(`kill run: ${dir.enemies.length} enemies ≠ 8 after the spawn window`);
    else {
      for (const e of dir.enemies) damageEnemy(e, 99999);
      dir.update(DT); // resolve the kills
      if (coins.length !== 8 || coins.some((c) => c !== 5)) fail(`kill run: coins ${JSON.stringify(coins)} ≠ 8 × 5 (Mb(1) = 1.00, D30 bounty)`);
      else if (dir.coinLedger !== 40) fail(`ledger ${dir.coinLedger} ≠ 40`);
      else if (dir.seedsAtDawn() !== 10) fail(`dawn hook: ${dir.seedsAtDawn()} ≠ 10 (40 // 100 = 0)`);
      else ok('director kill run: 8 kills pay exactly 5 coins each (ledger conserved, 40), dawn hook 10 + 40//100 = 10 Seeds');
    }
  }

  // -- Director: boss wave 3 — Warden leads at t = 0 with the published
  //    1 440 HP; 6 regulars (⌊C(3)/2⌋); boss bounty carries the cycle law.
  {
    const sched = waveSchedule(3);
    const reg = sched.filter((s) => s.typeId);
    const boss = sched.find((s) => s.boss);
    if (!boss || boss.boss !== 'warden' || boss.t !== 0) fail('wave 3 schedule: Warden must lead at t = 0');
    else if (reg.length !== 6) fail(`wave 3: ${reg.length} regulars ≠ ⌊C(3)/2⌋ = 6`);
    else {
      const dir = createWaveDirector({ corridor, world: mkWorld() });
      dir.startWave(3);
      dir.update(DT); // spawns the boss at t = 0
      const warden = dir.enemies.find((e) => e.boss);
      if (!warden) fail('wave 3: no boss entity in the field');
      else if (warden.hp !== 1440 || warden.maxHp !== 1440) fail(`Warden spawn HP ${warden.hp} ≠ 1 440`);
      else {
        damageEnemy(warden, 99999);
        const coins = [];
        const dir2 = createWaveDirector({
          corridor, world: mkWorld(),
          onCoin: (c, e) => coins.push({ c, boss: e.boss }),
        });
        dir2.startWave(3);
        dir2.update(DT);
        const w2 = dir2.enemies.find((e) => e.boss);
        damageEnemy(w2, 99999);
        dir2.update(DT);
        const bossCoin = coins.find((x) => x.boss);
        const wantBossCoin = bountyCoins(null, 3, 'warden'); // 108 × Mb(3) × 1.00 = 112 (D30 base)
        if (!bossCoin || bossCoin.c !== wantBossCoin) fail(`boss bounty ${bossCoin?.c} ≠ ${wantBossCoin} (108 × Mb(3) × cycle 1.00)`);
        else ok(`director boss wave 3: Warden leads at t = 0 with 1 440 HP, 6 regulars, boss kill pays ${wantBossCoin} (base × Mb(n) × cycle factor)`);
      }
    }
  }

  // -- Director: Blob split in the field (wave 15) — killing a Blob spawns
  //    2 × 28 HP fragments at its progress; the wave keeps running.
  {
    const dir = createWaveDirector({ corridor, world: mkWorld() });
    dir.startWave(15);
    let frames = 0;
    let blob = null;
    while (frames++ < 5000 && !blob) {
      dir.update(DT);
      blob = dir.enemies.find((e) => e.type === 'blob' && !e.dead);
    }
    if (!blob) fail('wave 15: no Blob ever spawned (composition broken)');
    else {
      const before = dir.enemies.length;
      damageEnemy(blob, 99999);
      dir.update(DT);
      const frags = dir.enemies.filter((e) => e.type === 'blob' && e.generation === 1);
      if (frags.length !== 2) fail(`blob split: ${frags.length} fragments ≠ 2`);
      else if (frags.some((f) => f.hp !== 28 || f.maxHp !== 28)) fail(`blob fragments HP ${frags.map((f) => f.hp)} ≠ 28`);
      else if (dir.enemies.length < before - 1 + 2) fail('blob split: fragment accounting broken');
      else if (dir.phase !== 'running') fail('blob split: wave ended while fragments were alive');
      else ok('director wave 15: killing a Blob spawns 2 × 28 HP fragments at its progress; the wave stays running');
    }
  }

  // -- Dawn counting hook (pure): Seeds = waves × 10 + coins // 100 (§4.1).
  {
    const bad = [];
    if (seedsAtDawn(0, 0) !== 0) bad.push('seedsAtDawn(0,0) ≠ 0');
    if (seedsAtDawn(5, 1234) !== 62) bad.push(`seedsAtDawn(5,1234) = ${seedsAtDawn(5,1234)} ≠ 62`);
    if (seedsAtDawn(18, 99) !== 180) bad.push(`seedsAtDawn(18,99) = ${seedsAtDawn(18,99)} ≠ 180 (99 // 100 = 0)`);
    if (seedsAtDawn(24, 100) !== 241) bad.push(`seedsAtDawn(24,100) = ${seedsAtDawn(24,100)} ≠ 241`);
    check(bad.length === 0, bad.length === 0
      ? 'dawn counting hook: Seeds = waves × 10 + coins // 100 (floor) — 0/0 → 0, 5/1 234 → 62, 18/99 → 180, 24/100 → 241'
      : `dawn hook: ${bad.join('; ')}`);
  }

  // -- Cottage: siege only ever subtracts; no base-game repair (§4.1).
  {
    const cottage = createCottage();
    const bad = [];
    if (cottage.maxHp !== 100) bad.push(`maxHp ${cottage.maxHp} ≠ 100`);
    if (cottage.applySiege(30) !== 30 || cottage.hp !== 70) bad.push('applySiege(30) wrong');
    if (cottage.applySiege(0) !== 0 || cottage.hp !== 70) bad.push('applySiege(0) moved HP');
    if (cottage.applySiege(-5) !== 0 || cottage.hp !== 70) bad.push('negative siege moved HP');
    if (cottage.applySiege(500) !== 70 || cottage.hp !== 0 || !cottage.destroyed) bad.push('overkill siege wrong');
    if (cottage.applySiege(10) !== 0) bad.push('siege on a destroyed cottage moved HP');
    cottage.reset();
    if (cottage.hp !== 100 || cottage.leaks !== 0 || !cottage.destroyed === false) bad.push('reset() wrong');
    check(bad.length === 0, bad.length === 0
      ? 'cottage: 100 HP, siege only subtracts (30 → 70, overkill floors at 0/destroyed, zero/negative/destroyed-state ignored), reset restores'
      : `cottage: ${bad.join('; ')}`);
  }
}

// ---------------------------------------------------------------------------
// [7] D32 wave stacking — the manual queue (waves.js stackWave): Enter during
//     a running wave rings the NEXT wave immediately on top of the field
//     (spawn overlap is the point), the queue is UNLIMITED, every stacked
//     wave counts once toward the dawn hook, and dawn (onWaveEnd) still
//     waits for ALL queued waves to clear (§4.2 handoff). The D26
//     serialization is asserted intact in the same block: startWave still
//     refuses to overlap waves headless — stacking is a player action only.
//     Block [8] proves the same law through the REAL Enter key + HUD DOM.
// ---------------------------------------------------------------------------
{
  const DT = 1 / 60;
  /** Minimal stub world: no Barricades, no towers — nothing stops the field. */
  const mkWorld = () => ({
    cottagePos: { x: corridor.end.x, z: corridor.end.z },
    barricadeAhead: () => null,
    damageBarricade: () => {},
    destroyBarricade: () => {},
    nearestTower: () => null,
    damageTower: () => {},
  });

  // -- (a) the acceptance scenario: wave 1 running, Enter pressed 3× →
  //    waves 1–4 all ring; spawn counts + timing published as a trace.
  {
    const waveEnds = [];
    const spawnTrace = []; // { wave, clock } per spawn, in field order
    const dir = createWaveDirector({
      corridor,
      world: mkWorld(),
      onWaveEnd: (n) => waveEnds.push({ n, clock: dir.clock }),
      onSpawn: (e) => spawnTrace.push({ wave: e.wave, clock: dir.clock }),
    });
    dir.startWave(1);
    for (let i = 0; i < 30; i++) dir.update(DT); // wave 1 under way (~0.5 s)

    // Three Enters during wave 1 — each must ring IMMEDIATELY (the stacked
    // wave's t = 0 entries spawn on the very next tick).
    const stackClocks = [];
    const stackResults = [];
    let immBad = 0;
    for (let k = 0; k < 3; k++) {
      stackClocks.push(dir.clock);
      const r = dir.stackWave(dir.nextWave);
      stackResults.push(r);
      const before = spawnTrace.length;
      dir.update(DT); // one tick — immediate ring or it never rings
      const firstOfWave = spawnTrace.slice(before).filter((s) => s.wave === r.wave);
      if (!firstOfWave.length) {
        immBad++;
        fail(`stack #${k + 1}: wave ${r.wave} did not ring immediately (no spawn on the tick after stackWave)`);
      }
    }
    const wantSpawns = [2, 3, 4].map((n) => waveSchedule(n).length); // the three STACKED waves
    const gotSpawns = stackResults.map((r) => r.spawns);
    if (JSON.stringify(gotSpawns) !== JSON.stringify(wantSpawns)) {
      fail(`stacked spawn counts ${JSON.stringify(gotSpawns)} ≠ schedule lengths ${JSON.stringify(wantSpawns)}`);
    } else if (immBad) {
      // fails already recorded above
    } else if (dir.stackCount !== 3 || JSON.stringify(dir.activeWaves) !== '[1,2,3,4]' || dir.nextWave !== 5 || dir.wave !== 1) {
      fail(`stack state after 3 Enters: stackCount=${dir.stackCount} active=${JSON.stringify(dir.activeWaves)} next=${dir.nextWave} base=${dir.wave}`);
    } else {
      // D26 serialization: the auto path still refuses to overlap waves.
      let threw = false;
      try {
        dir.startWave(2);
      } catch {
        threw = true;
      }
      if (!threw) fail('D26 broken: startWave accepted a second wave while one runs — auto serialization must stay manual-only');
    }

    // Run the field out: every spawn of waves 1–4 must come out of the
    // merged, t-sorted queue (base wave 8 + stacked 10 + 7 + 14 = 39).
    const expectedTotal =
      waveSchedule(1).length + wantSpawns.reduce((a, b) => a + b, 0);
    let frames = 0;
    while (dir.queue.length > 0 && frames++ < 20000) dir.update(DT);
    if (dir.queue.length !== 0) fail('stacked night: spawn queue never drained');
    else if (spawnTrace.length !== expectedTotal) {
      fail(`stacked night: ${spawnTrace.length} spawns ≠ ${expectedTotal} (waves 1–4 schedules merged)`);
    } else {
      // Per-wave scaling: every enemy keeps ITS OWN wave number — the §4.1
      // laws (M(n) on HP) apply per wave inside the merged field.
      const scaleBad = [];
      for (const n of [1, 2, 3, 4]) {
        const sample = dir.enemies.find((e) => e.wave === n && !e.boss);
        if (!sample) scaleBad.push(`wave ${n}: no regular in the field`);
        else if (Math.abs(sample.maxHp - ENEMIES[sample.type].hp * hpMultiplier(n)) > 1e-9) {
          scaleBad.push(`wave ${n} ${sample.type}: maxHp ${sample.maxHp} ≠ base × M(${n})`);
        }
      }
      const warden = dir.enemies.find((e) => e.boss);
      if (!warden || warden.hp !== bossWaveHp(3)) scaleBad.push(`wave 3 boss: ${warden ? warden.hp : 'absent'} ≠ ${bossWaveHp(3)}`);
      if (scaleBad.length) fail(`per-wave scaling in the stack: ${scaleBad.join('; ')}`);
      else {
        // Published trace: per-wave spawn count + first/last spawn clock.
        const lines = [];
        for (const n of [1, 2, 3, 4]) {
          const ws = spawnTrace.filter((s) => s.wave === n);
          const first = ws.length ? ws[0].clock : NaN;
          const last = ws.length ? ws[ws.length - 1].clock : NaN;
          lines.push(`w${n}: ${ws.length} spawns t∈[${first.toFixed(2)}, ${last.toFixed(2)}] s`);
        }
        console.log(`      stacking trace (Enter ×3 during wave 1 @ t=${stackClocks.map((c) => c.toFixed(2)).join(', ')} s):`);
        for (const l of lines) console.log(`        ${l}`);
        console.log(`        total ${expectedTotal} spawns merged into one t-sorted queue; base wave ${dir.wave}, stackCount ${dir.stackCount}`);

        // Dawn waits for ALL clears: resolve wave 1's eight — the night must
        // keep running while waves 2–4 still walk the field.
        for (const e of dir.enemies) if (e.wave === 1) damageEnemy(e, 99999);
        dir.update(DT);
        if (
          dir.phase !== 'running' || waveEnds.length !== 0 || dir.cleared !== 1 ||
          JSON.stringify(dir.activeWaves) !== '[2,3,4]'
        ) {
          fail(`dawn-waits broken: after wave 1 resolved mid-stack — phase=${dir.phase} waveEnds=${waveEnds.length} cleared=${dir.cleared} active=${JSON.stringify(dir.activeWaves)}`);
        } else {
          // Clear the rest → the night ends exactly once, field empty.
          for (const e of [...dir.enemies]) damageEnemy(e, 99999);
          let g = 0;
          while (dir.phase === 'running' && g++ < 100) dir.update(DT);
          const wantSeeds = dir.cleared * 10 + Math.floor(dir.coinLedger / 100);
          if (
            dir.phase !== 'idle' || waveEnds.length !== 1 || dir.cleared !== 4 ||
            dir.enemies.length !== 0 || dir.queue.length !== 0 || dir.stackCount !== 0 ||
            dir.seedsAtDawn() !== wantSeeds
          ) {
            fail(`stacked night end: phase=${dir.phase} waveEnds=${waveEnds.length} cleared=${dir.cleared} enemies=${dir.enemies.length} seeds=${dir.seedsAtDawn()} ≠ ${wantSeeds}`);
          } else {
            ok(
              `D32 stacking: 3 Enters during wave 1 ring waves 2–4 IMMEDIATELY (spawn overlap verified per tick), ` +
              `${expectedTotal} spawns merge into one t-sorted queue, every enemy scales on its OWN wave (M(n) + boss 1 440), ` +
              `dawn waits for all clears (wave 1 resolved mid-stack with the night still running), ` +
              `night ends once with cleared=4 and the Seeds hook exact (${wantSeeds})`,
            );
          }
        }
      }
    }
  }

  // -- (b) the queue is UNLIMITED: 12 stacks ring on top of wave 1 (waves
  //    1–13 at once), every schedule drains, all 13 count toward the hook.
  {
    let waveEnds = 0;
    let spawned = 0;
    const dir = createWaveDirector({
      corridor,
      world: mkWorld(),
      onWaveEnd: () => waveEnds++,
      onSpawn: () => spawned++,
    });
    dir.startWave(1);
    let stackBad = 0;
    for (let k = 0; k < 12; k++) {
      try {
        dir.stackWave(dir.nextWave);
      } catch (err) {
        stackBad++;
        fail(`unlimited queue: stack #${k + 1} rejected: ${err.message}`);
      }
    }
    if (stackBad) {
      // fails recorded above
    } else if (dir.stackCount !== 12 || dir.activeWaves.length !== 13 || dir.nextWave !== 14) {
      fail(`unlimited queue: after 12 stacks — stackCount=${dir.stackCount} active=${dir.activeWaves.length} next=${dir.nextWave}`);
    } else {
      const expectedTotal = [];
      for (let n = 1; n <= 13; n++) expectedTotal.push(waveSchedule(n).length);
      const want = expectedTotal.reduce((a, b) => a + b, 0);
      let frames = 0;
      while (dir.queue.length > 0 && frames++ < 40000) dir.update(DT);
      if (dir.queue.length !== 0) fail('unlimited queue: spawn queue never drained');
      else if (spawned !== want) fail(`unlimited queue: ${spawned} spawns ≠ ${want} (waves 1–13 merged)`);
      else {
        for (const e of [...dir.enemies]) damageEnemy(e, 99999);
        let g = 0;
        while (dir.phase === 'running' && g++ < 200) dir.update(DT);
        if (dir.phase !== 'idle' || waveEnds !== 1 || dir.cleared !== 13) {
          fail(`unlimited queue end: phase=${dir.phase} waveEnds=${waveEnds} cleared=${dir.cleared} ≠ 13`);
        } else {
          ok(`unlimited queue: 12 stacks ring on top of wave 1 (waves 1–13 active at once), all ${want} spawns drain, all 13 waves count toward the dawn hook (cleared=13, one waveEnd)`);
        }
      }
    }

    // -- (c) stackWave guards: an already-stacking wave and bad numbers throw.
    const dir2 = createWaveDirector({ corridor, world: mkWorld() });
    dir2.startWave(1);
    dir2.stackWave(2);
    let dupThrew = false;
    let badThrew = false;
    try {
      dir2.stackWave(2);
    } catch {
      dupThrew = true;
    }
    try {
      dir2.stackWave(0);
    } catch {
      badThrew = true;
    }
    check(dupThrew && badThrew, 'stackWave guards: re-stacking an active wave and wave 0 both throw');
  }
}

// ---------------------------------------------------------------------------
// [8] D32 HUD proof — the REAL Enter key path under headless chromium (G5's
//     harness pattern: the game's own boot path, real key events): bell at
//     day (D12 preserved) → Enter at dusk rings the wave EARLY → three more
//     Enters stack waves 2–4 → #waveinfo carries the stack count
//     ("(+3 stacked)") and the next-wave preview follows the stack (D27/D32).
// ---------------------------------------------------------------------------
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G7_PORT || 8994);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1500); // steady state: pools filled, no pending loads

    // Enter #1 — day: the BELL rings (D12 behavior preserved; no wave yet).
    await page.keyboard.press('Enter');
    await sleep(400);
    const afterBell = await page.evaluate(() => ({
      wavePhase: window.GERANIUM.wavePhase,
      wave: window.GERANIUM.wave,
    }));
    if (afterBell.wavePhase !== 'idle' || afterBell.wave !== 0) {
      fail(`[8] Enter at day must ring the bell only: wavePhase=${afterBell.wavePhase} wave=${afterBell.wave}`);
    }

    // Enter #2 — dusk, empty field: the wave rings EARLY (wave 1 = day 1).
    await page.keyboard.press('Enter');
    await sleep(400);
    const afterEarly = await page.evaluate(() => ({
      wavePhase: window.GERANIUM.wavePhase,
      wave: window.GERANIUM.wave,
      stack: window.GERANIUM.director.stackCount,
    }));
    if (afterEarly.wavePhase !== 'running' || afterEarly.wave !== 1 || afterEarly.stack !== 0) {
      fail(`[8] Enter at dusk must ring today's wave early: phase=${afterEarly.wavePhase} wave=${afterEarly.wave} stack=${afterEarly.stack}`);
    }

    // Enter #3–#5 — three stacks during wave 1 → waves 2, 3, 4 ring.
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Enter');
      await sleep(150);
    }
    await sleep(2000); // let the stacked schedules pour in

    const hud = await page.evaluate(() => ({
      text: document.getElementById('waveinfo').textContent,
      prev: document.getElementById('waveprev').textContent,
      wave: window.GERANIUM.wave,
      phase: window.GERANIUM.wavePhase,
      stack: window.GERANIUM.director.stackCount,
      active: window.GERANIUM.director.activeWaves,
      next: window.GERANIUM.director.nextWave,
      alive: window.GERANIUM.enemiesAlive,
    }));
    const m = hud.text.match(/^Wave (\d+) — (\d+) left \(\+(\d+) stacked\)$/);
    if (hud.wave !== 1 || hud.phase !== 'running' || hud.stack !== 3 || JSON.stringify(hud.active) !== '[1,2,3,4]' || hud.next !== 5) {
      fail(`[8] stack state after 3 Enters: wave=${hud.wave} phase=${hud.phase} stack=${hud.stack} active=${JSON.stringify(hud.active)} next=${hud.next}`);
    } else if (!m) {
      fail(`[8] #waveinfo lacks the stack count: "${hud.text}" (want "Wave 1 — N left (+3 stacked)")`);
    } else if (Number(m[2]) < 1 || hud.alive < 1) {
      fail(`[8] stacked field empty: waveinfo left=${m[2]} enemiesAlive=${hud.alive}`);
    } else if (!hud.prev.includes('wave 5')) {
      fail(`[8] next-wave preview must follow the stack: "${hud.prev}" (want NEXT — wave 5)`);
    } else if (consoleErrors.length) {
      fail(`[8] console errors during the stacking run: ${consoleErrors.slice(0, 3).join(' | ')}`);
    } else {
      ok(
        `[8] D32 real key path (chromium): bell at day → Enter rings the wave early at dusk → 3 more Enters stack waves 2–4 — ` +
        `#waveinfo reads "${hud.text}", preview reads "${(hud.prev.match(/NEXT — wave \d+/) || ['?'])[0]}", ${hud.alive} enemies live, zero console errors`,
      );
    }
  } catch (err) {
    fail(`[8] browser stacking proof crashed: ${err.message}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

// ---------------------------------------------------------------------------
// [9] D53 idle auto-trigger + D51 skipDusk law (pure Node) — the EXACT
//     day.js the skin runs (three-free, G9's fixture pattern): a fresh cycle
//     on the committed island, a stub builder ledger, every event captured.
//     Laws: DAY_LENGTH_S stays 240 (owner correction); IDLE_TRIGGER_S = 120
//     accumulates in the DAY phase ONLY; ANY wave activity resets it; the
//     trigger fires the bell so the NORMAL dusk window runs in full (no skip
//     on auto-trigger — owner ruling), then dusk_ended → the wave (the skin
//     starts it — [11] proves that leg in the browser).
// ---------------------------------------------------------------------------
{
  const makeDay = (opts = {}) => {
    const events = [];
    const dc = createDayCycle({
      island,
      builder: { credit: () => {} }, // the ledger is G9's law, not this block's
      duskLengthS: opts.duskLengthS,
      onEvent: (ev) => events.push(ev),
    });
    return { dc, events };
  };

  // [9a] The timer law: 119 s of untouched day — nothing; the 120th second
  // fires idle_triggered → ringBell (dusk_started), the dusk window FULL.
  {
    const { dc, events } = makeDay();
    for (let i = 0; i < 119; i++) dc.update(1, null);
    if (dc.phase !== 'day' || events.length !== 0 || dc.idleT !== 119) {
      fail(`[9a] the idle timer fired early or leaked: phase=${dc.phase} events=${events.length} idleT=${dc.idleT} (want day, 0 events, idleT 119)`);
    } else {
      dc.update(1, null); // → 120 ≥ IDLE_TRIGGER_S
      const kinds = events.map((e) => e.kind);
      if (dc.phase !== 'dusk' || dc.duskT !== DUSK_LENGTH_S || dc.idleT !== 0) {
        fail(`[9a] trigger did not start the FULL dusk: phase=${dc.phase} duskT=${dc.duskT} (want dusk, ${DUSK_LENGTH_S}, idleT 0)`);
      } else if (kinds[0] !== 'idle_triggered' || !kinds.includes('dusk_started') || kinds.includes('dusk_ended')) {
        fail(`[9a] trigger event order broken: ${kinds.join(', ')} (want idle_triggered first, dusk_started, no dusk_ended yet)`);
      } else {
        ok(`[9a] D53 timer law: 119 s untouched → nothing; the 120th second fires idle_triggered → the bell rings → dusk ${DUSK_LENGTH_S} s FULL (idleT reset, no dusk_ended yet)`);
      }
    }
  }

  // [9b] The normal dusk runs, THEN the handoff — and the timer stays out of
  // dusk/night (day phase only; no double trigger).
  {
    const { dc, events } = makeDay();
    dc.update(IDLE_TRIGGER_S, null); // trigger (single call: idleT = 120 ≥ 120)
    if (dc.phase !== 'dusk') fail(`[9b] internal: trigger did not ring the bell (phase=${dc.phase})`);
    else {
      for (let i = 0; i < DUSK_LENGTH_S - 1; i++) dc.update(1, null);
      if (dc.phase !== 'dusk' || dc.duskT !== 1) {
        fail(`[9b] dusk countdown broken: phase=${dc.phase} duskT=${dc.duskT} (want dusk, 1)`);
      } else {
        dc.update(1, null); // the window expires
        const ended = events.filter((e) => e.kind === 'dusk_ended');
        const nAfter = events.length;
        for (let i = 0; i < 300; i++) dc.update(1, null); // 300 s of night
        if (dc.phase !== 'night' || dc.duskT !== 0) {
          fail(`[9b] dusk_ended did not flip to night: phase=${dc.phase} duskT=${dc.duskT}`);
        } else if (ended.length !== 1 || ended[0].day !== 1) {
          fail(`[9b] dusk_ended fired ${ended.length}× (want exactly 1, day 1)`);
        } else if (events.length !== nAfter || dc.phase !== 'night') {
          fail(`[9b] the idle timer leaked past the day phase: ${events.length - nAfter} extra events during 300 s of night`);
        } else {
          ok(`[9b] D53 dusk-then-wave: the trigger ran the NORMAL ${DUSK_LENGTH_S} s window to dusk_ended (exactly once, day 1) → night; 300 s of night emit nothing (day-phase-only accumulation)`);
        }
      }
    }
  }

  // [9c] Reset on wave activity: noteWaveActivity() restarts the 120 s; a
  // manual bell ring does too.
  {
    const { dc } = makeDay();
    for (let i = 0; i < 100; i++) dc.update(1, null);
    dc.noteWaveActivity();
    for (let i = 0; i < 100; i++) dc.update(1, null);
    if (dc.phase !== 'day' || dc.idleT !== 100) {
      fail(`[9c] noteWaveActivity did not reset the timer: phase=${dc.phase} idleT=${dc.idleT} (want day, 100 — 100 < 120, no trigger)`);
    } else {
      dc.update(20, null); // → 120 from the reset — fires now
      if (dc.phase !== 'dusk') {
        fail(`[9c] the timer never fired after the reset window: phase=${dc.phase}`);
      } else {
        const b = makeDay();
        for (let i = 0; i < 100; i++) b.dc.update(1, null);
        b.dc.ringBell(); // the manual bell IS wave activity (D12/D51)
        if (b.dc.phase !== 'dusk' || b.dc.idleT !== 0) {
          fail(`[9c] a manual bell ring did not reset the idle timer: phase=${b.dc.phase} idleT=${b.dc.idleT}`);
        } else {
          ok('[9c] D53 reset law: noteWaveActivity() and the manual bell ring both restart the 120 s — 100 s + reset + 100 s stays day; +20 s fires');
        }
      }
    }
  }

  // [9d] Every dawn restarts the accumulator — a fresh day, a fresh floor.
  {
    const { dc } = makeDay();
    dc.update(IDLE_TRIGGER_S, null); // trigger
    dc.update(DUSK_LENGTH_S, null); // dusk runs out → night
    dc.dawn(0); // → day 2
    if (dc.phase !== 'day' || dc.day !== 2 || dc.idleT !== 0) {
      fail(`[9d] dawn did not restart the day cycle: phase=${dc.phase} day=${dc.day} idleT=${dc.idleT}`);
    } else {
      for (let i = 0; i < 119; i++) dc.update(1, null);
      const stillDay = dc.phase === 'day';
      dc.update(1, null);
      if (!stillDay) {
        fail('[9d] the idle timer carried over the dawn — day 2 triggered early');
      } else if (dc.phase !== 'dusk') {
        fail(`[9d] day 2 never auto-triggered: phase=${dc.phase} (want dusk at 120 s)`);
      } else {
        ok('[9d] D53 dawn reset: trigger → dusk → night → dawn → day 2 runs a FRESH 120 s floor (119 s stay day, the 120th fires)');
      }
    }
  }

  // [9e] D51 skipDusk law (day.js): outside dusk a no-op; inside dusk it ends
  // the window AT ONCE with the same dusk_ended handoff, never twice.
  {
    const { dc, events } = makeDay();
    const dayRes = dc.skipDusk(); // day phase — nothing to skip
    if (dayRes.ok || dayRes.reason !== 'not_dusk') {
      fail(`[9e] skipDusk at day was not a clean no-op: ${JSON.stringify(dayRes)}`);
    } else {
      dc.ringBell(); // → dusk with the full window
      const mid = dc.skipDusk();
      const afterDouble = dc.skipDusk();
      const ended = events.filter((e) => e.kind === 'dusk_ended');
      if (!mid.ok || dc.phase !== 'night' || dc.duskT !== 0) {
        fail(`[9e] skipDusk did not end the dusk at once: ${JSON.stringify(mid)} phase=${dc.phase} duskT=${dc.duskT}`);
      } else if (afterDouble.ok || ended.length !== 1) {
        fail(`[9e] skipDusk is not idempotent: second call ${JSON.stringify(afterDouble)}, dusk_ended fired ${ended.length}×`);
      } else {
        ok('[9e] D51 skipDusk law: no-op outside dusk; inside it ends the window at once (duskT 0, night, dusk_ended exactly once — the same handoff the expiry runs); a second call is inert');
      }
    }
  }

  // [9f] Doc↔code drift alarm (D53): the constants ARE the published values
  // (DAY_LENGTH_S stays 240 — the owner correction; IDLE_TRIGGER_S = 120) and
  // §4.1 + day.js carry them.
  {
    const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
    const daySrc = readFileSync(join(ROOT, 'src', 'economy', 'day.js'), 'utf8');
    if (DAY_LENGTH_S !== 240 || IDLE_TRIGGER_S !== 120 || DUSK_LENGTH_S !== 60) {
      fail(`[9f] constants drifted: DAY_LENGTH_S=${DAY_LENGTH_S} (want 240 — D53 owner correction), IDLE_TRIGGER_S=${IDLE_TRIGGER_S} (want 120), DUSK_LENGTH_S=${DUSK_LENGTH_S} (want 60)`);
    } else if (!spec.includes('IDLE_TRIGGER_S = 120 s') || !spec.includes('DAY_LENGTH_S stays 240')) {
      fail('[9f] SPEC §4.1 does not carry the D53 pair (IDLE_TRIGGER_S = 120 s / DAY_LENGTH_S stays 240)');
    } else if (!daySrc.includes('IDLE_TRIGGER_S') || !daySrc.includes('idle_triggered')) {
      fail('[9f] day.js does not consume IDLE_TRIGGER_S / emit idle_triggered');
    } else {
      ok('[9f] D53 constants + doc: DAY_LENGTH_S 240 (owner: "let\'s keep 240"), IDLE_TRIGGER_S 120, dusk 60 — §4.1 rows and day.js agree, drift alarm clear');
    }
  }
}

// ---------------------------------------------------------------------------
// [10] D52 determinism — x1 vs x3/x4 on the REAL wave core (the shared probe,
//      tools/gates/lib/wavecore-determinism.mjs — G5 [12d] runs the same
//      module at x1/x3/x4/x5): the same seed + the same scripted step
//      sequence must land byte-identical checkpoints at EVERY N. The card's
//      "x1 vs xN identical outcomes" law, asserted in this gate.
// ---------------------------------------------------------------------------
{
  const TOTAL = 21600;
  const failBefore10 = failures;
  const runBase = runWaveCoreAtSpeed(1, { total: TOTAL });
  const others = [];
  for (const n of [3, 4]) {
    const run = runWaveCoreAtSpeed(n, { total: TOTAL });
    const v = compareDeterminism(runBase, run);
    if (!v.ok) {
      if (v.reason === 'tick') {
        fail(`[10] probe did not reach ${TOTAL} steps: x1 ${runBase.clock.tick}, x${n} ${run.clock.tick}`);
      } else if (v.reason === 'simTime') {
        fail(`[10] simTime diverged: x1 ${runBase.clock.simTime} ≠ x${n} ${run.clock.simTime}`);
      } else if (v.reason === 'count') {
        fail(`[10] checkpoint count diverged: x1 ${v.countA} ≠ x${n} ${v.countB}`);
      } else {
        fail(`[10] state diverged at checkpoint ${v.firstDiff} (tick ${(v.firstDiff + 1) * 3600}) — x1 vs x${n}: the speed multiplier leaked into the sim`);
      }
    }
    others.push({ n, frames: run.frames });
  }
  if (failures === failBefore10) {
    const fin = JSON.parse(runBase.checkpoints[runBase.checkpoints.length - 1]);
    ok(
      `[10] D52 determinism: x1 vs x3/x4 — ${runBase.checkpoints.length} checkpoints byte-identical over ${TOTAL} fixed steps (360 s sim) on the real wave core: ` +
      `phase=${fin.phase} wave=${fin.wave} cleared=${fin.cleared} ledger=${fin.ledger} cottage=${fin.cottageHp} leaks=${fin.leaks.length} kills=${fin.coins.length} field=${fin.enemies.length} — ` +
      `x1 ${runBase.frames} vs x3 ${others[0].frames} vs x4 ${others[1].frames} frames — the fixed-tick substep law holds at EVERY N`,
    );
  }
}

// ---------------------------------------------------------------------------
// [11] D51/D52/D53 the BROWSER button-law block — the REAL click paths under
//      headless chromium (G5/G7 harness pattern). Boot 1 (fresh day): Call
//      wave rings the bell at day (D12), Skip sunset ends the dusk at once
//      and the wave pours in (D51 — independent of the wave call), Call wave
//      stacks at night (D32). Reload (fresh day): the D53 auto-trigger fires
//      on the real clock — x5 via the speed BUTTON path, 120 idle s, the
//      NORMAL dusk (not skipped), then the wave — and the D52 TD → FPS
//      reset-to-x1 + the speed button in the FPS view close the block.
// ---------------------------------------------------------------------------
{
  const { chromium } = await import(
    '/home/neo/gamedev/void-cartel/node_modules/playwright/index.mjs'
  );
  const PORT = Number(process.env.G7_PORT || 8994) + 1;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = spawn(
    'python3',
    ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) break;
    } catch {}
  }
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`);
  });

  /** The full pacing state in one evaluate — day cycle, director, speed HUD. */
  const st = () =>
    page.evaluate(() => {
      const G = window.GERANIUM;
      const chip = document.getElementById('speedhud');
      return {
        dayPhase: G.dayPhase,
        day: G.dayNumber,
        duskT: G.duskT,
        idleT: G.dayCycle ? G.dayCycle.idleT : -1,
        wave: G.wave,
        wavePhase: G.wavePhase,
        stack: G.director ? G.director.stackCount : -1,
        active: G.director ? G.director.activeWaves : [],
        alive: G.enemiesAlive,
        speed: G.simSpeed,
        chip: { hidden: chip.hidden, text: chip.textContent },
        btnText: document.getElementById('btnspeed').textContent,
        waveBtnsHidden: document.getElementById('wavebtns').hidden,
        btnWave: document.getElementById('btnwave').textContent,
        btnDusk: document.getElementById('btndusk').textContent,
      };
    });

  try {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1500); // steady state

    // [11a] Clean boot: x1 (chip hidden), the button row rides the run HUD
    // with the published labels — visible in TD (the FPS leg is [11h–i]).
    const boot = await st();
    if (boot.speed !== 1 || !boot.chip.hidden) {
      fail(`[11a] boot is not the clean x1 default: speed=${boot.speed} chip=${JSON.stringify(boot.chip)}`);
    } else if (boot.waveBtnsHidden || boot.btnWave !== 'Call wave' || boot.btnDusk !== 'Skip sunset') {
      fail(`[11a] D51 button row missing/mislabelled: ${JSON.stringify({ hidden: boot.waveBtnsHidden, wave: boot.btnWave, dusk: boot.btnDusk })}`);
    } else if (boot.dayPhase !== 'day' || boot.wave !== 0) {
      fail(`[11a] boot is not a fresh day: phase=${boot.dayPhase} wave=${boot.wave}`);
    } else {
      ok('[11a] boot: x1 clean (chip hidden), the D51 button row visible in TD — "Call wave" / "Skip sunset" / "Speed", fresh day 1');
    }

    // [11b] Call wave at day — the bell rings through the CLICK (D12 law,
    // D51 path): day → dusk with the full window, no wave yet.
    await page.click('#btnwave');
    await sleep(350);
    const afterBell = await st();
    if (afterBell.dayPhase !== 'dusk' || afterBell.wave !== 0 || afterBell.wavePhase !== 'idle') {
      fail(`[11b] Call wave click at day must ring the bell only: phase=${afterBell.dayPhase} wave=${afterBell.wave} wavePhase=${afterBell.wavePhase}`);
    } else if (!(afterBell.duskT > 50 && afterBell.duskT <= 60)) {
      fail(`[11b] the bell did not start the full dusk window: duskT=${afterBell.duskT} (want ≤ 60, > 50)`);
    } else {
      ok(`[11b] D51 Call wave click at day: the bell rings (day → dusk ${afterBell.duskT.toFixed(1)} s left, no wave yet) — the Enter equivalent on the real click path`);
    }

    // [11c] Skip sunset — ends the REMAINING dusk at once (D51): night at
    // once, duskT 0, and the dusk_ended handoff pours today's wave in.
    // Independent of the wave call: the stack stays 0.
    const duskLeft = (await st()).duskT;
    await page.click('#btndusk');
    await sleep(400);
    const afterSkip = await st();
    if (afterSkip.dayPhase !== 'night' || afterSkip.duskT !== 0) {
      fail(`[11c] Skip sunset did not end the dusk at once: phase=${afterSkip.dayPhase} duskT=${afterSkip.duskT} (with ${duskLeft.toFixed(1)} s left)`);
    } else if (afterSkip.wavePhase !== 'running' || afterSkip.wave !== 1) {
      fail(`[11c] the skipped dusk did not pour today's wave in: wavePhase=${afterSkip.wavePhase} wave=${afterSkip.wave}`);
    } else if (afterSkip.stack !== 0) {
      fail(`[11c] Skip sunset stacked a wave — it must be INDEPENDENT of the wave call: stack=${afterSkip.stack}`);
    } else {
      await sleep(2000); // the spawn schedule pours in
      const field = await st();
      if (field.alive < 1) {
        fail(`[11c] the skipped-dusk wave left an empty field: alive=${field.alive}`);
      } else {
        ok(`[11c] D51 Skip sunset click: ${duskLeft.toFixed(1)} s of dusk dropped at once → night, wave 1 running (${field.alive} enemies), stack 0 — independent of the wave call`);
      }
    }

    // [11d] Call wave at night — the D32 stack through the CLICK: wave 2
    // rings on top of the running field, unlimited-queue law intact.
    await page.click('#btnwave');
    await sleep(2000); // the stacked schedule pours in
    const afterStack = await st();
    if (afterStack.stack !== 1 || JSON.stringify(afterStack.active) !== '[1,2]' || afterStack.wave !== 1) {
      fail(`[11d] Call wave click at night must stack wave 2: wave=${afterStack.wave} stack=${afterStack.stack} active=${JSON.stringify(afterStack.active)}`);
    } else if (afterStack.alive < 1) {
      fail(`[11d] the stacked field is empty: alive=${afterStack.alive}`);
    } else {
      ok(`[11d] D51/D32 Call wave click at night: wave 2 stacked on top of the running field (active [1,2], ${afterStack.alive} enemies) — the Enter equivalent, click path`);
    }

    // [11e] The D52 speed BUTTON cycles the same law as V in TD: x1 → x2 →
    // x3 → x4 → x5 (chip tracks), one more click wraps to x1 (chip hidden).
    {
      const steps = [];
      for (const want of [2, 3, 4, 5, 1]) {
        await page.click('#btnspeed');
        await sleep(150);
        const s = await st();
        steps.push({ want, speed: s.speed, chip: s.chip, btnText: s.btnText });
      }
      const ok11e =
        steps[0].speed === 2 && steps[0].chip.text === 'x2' && steps[0].btnText === 'Speed ×2' &&
        steps[1].speed === 3 && steps[1].chip.text === 'x3' && steps[1].btnText === 'Speed ×3' &&
        steps[2].speed === 4 && steps[2].chip.text === 'x4' && steps[2].btnText === 'Speed ×4' &&
        steps[3].speed === 5 && steps[3].chip.text === 'x5' && steps[3].btnText === 'Speed ×5' &&
        steps[4].speed === 1 && steps[4].chip.hidden && steps[4].btnText === 'Speed';
      if (!ok11e) {
        fail(`[11e] TD button cycle mismatch: ${JSON.stringify(steps.map((s) => ({ want: s.want, speed: s.speed, chip: s.chip, btnText: s.btnText })))}`);
      } else {
        ok('[11e] D52 speed button (TD): x1 → x2 → x3 → x4 → x5 → x1 on the real click path — the chip tracks "x2"…"x5" and hides at x1, the label rides the multiplier');
      }
    }

    // Reload → a fresh day 1 for the auto-trigger leg (the wave above is
    // still running; the auto-trigger needs an untouched day).
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(
      () => window.GERANIUM && window.GERANIUM.ready && window.GERANIUM.loadedModels.length > 0,
      null,
      { timeout: 60000 },
    );
    await sleep(1200);

    // [11f] D53 end-to-end on the real clock: x5 via the BUTTON path, then
    // NO input — 120 idle sim seconds fire the cycle on their own. The timer
    // rings the BELL (not the wave): dusk with the NORMAL window, not skipped.
    for (let i = 0; i < 4; i++) {
      await page.click('#btnspeed');
      await sleep(120);
    }
    const atX5 = await st();
    if (atX5.speed !== 5 || atX5.chip.text !== 'x5') {
      fail(`[11f] the button path did not reach x5: speed=${atX5.speed} chip=${JSON.stringify(atX5.chip)}`);
    } else {
      const t0 = Date.now();
      let trig = null;
      try {
        await page.waitForFunction(() => window.GERANIUM.dayPhase === 'dusk', null, { timeout: 120000 });
        trig = await st();
      } catch {
        /* asserted below */
      }
      const wallS = ((Date.now() - t0) / 1000).toFixed(1);
      if (!trig) {
        fail(`[11f] the D53 auto-trigger never fired within 120 s (x5 — 120 idle sim s): phase stayed day`);
      } else if (trig.wave !== 0 || trig.wavePhase !== 'idle') {
        fail(`[11f] the auto-trigger rang a WAVE instead of the bell: wave=${trig.wave} wavePhase=${trig.wavePhase}`);
      } else if (!(trig.duskT > 50)) {
        fail(`[11f] the auto-trigger skipped the dusk: duskT=${trig.duskT} (want the NORMAL window, > 50 s left)`);
      } else {
        ok(`[11f] D53 auto-trigger (real clock, x5 via the button path): ${wallS} s wall — the idle timer fired with zero input, rung the BELL (no wave yet), the NORMAL dusk runs (${trig.duskT.toFixed(1)} s left — not skipped)`);

        // [11g] …then the wave: the dusk window expires on its own and the
        // dusk_ended handoff pours wave 1 in (wave n = day n).
        let poured = null;
        try {
          await page.waitForFunction(() => window.GERANIUM.wavePhase === 'running', null, { timeout: 60000 });
          poured = await st();
        } catch {
          /* asserted below */
        }
        if (!poured) {
          fail('[11g] the auto-triggered dusk never poured the wave in (wavePhase stayed idle past the window)');
        } else if (poured.wave !== 1 || poured.dayPhase !== 'night') {
          fail(`[11g] the auto-triggered wave is wrong: wave=${poured.wave} phase=${poured.dayPhase} (want wave 1 at night)`);
        } else {
          ok(`[11g] D53 dusk-then-wave end-to-end: the normal window expired on its own → night, wave 1 running (${poured.alive} enemies) — the timer is the floor, the wave always follows`);
        }
      }
    }

    // [11h] D52 the TD → FPS reset on the REAL Tab path: the multiplier is
    // x5 here → the switch must land x1 (chip hidden, label "Speed").
    {
      const beforeTab = await st();
      if (beforeTab.speed !== 5) {
        fail(`[11h] internal: expected x5 before the FPS switch (at x${beforeTab.speed})`);
      } else {
        await page.keyboard.press('Tab');
        await page.waitForFunction(() => window.GERANIUM.viewMode === 'fps', null, { timeout: 15000 });
        await sleep(400); // the 0.4 s flight lands
        const inFps = await st();
        if (inFps.speed !== 1 || !inFps.chip.hidden || inFps.btnText !== 'Speed') {
          fail(`[11h] D52 FPS-switch reset broken: x5 → Tab → FPS speed=${inFps.speed} chip=${JSON.stringify(inFps.chip)} label="${inFps.btnText}" (want x1, chip hidden, "Speed")`);
        } else {
          // [11i] The speed button cycles in the FPS view too. The pointer
          // lock (if the headless browser granted it on the Tab gesture)
          // retargets mouse events to the canvas — release it the way the
          // player does (Esc), then click.
          await page.evaluate(() => {
            if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
          });
          await sleep(150);
          await page.click('#btnspeed');
          await sleep(150);
          const fpsClick = await st();
          if (fpsClick.speed !== 2 || fpsClick.chip.text !== 'x2' || fpsClick.btnText !== 'Speed ×2') {
            fail(`[11i] FPS-view button click broken: ${JSON.stringify({ speed: fpsClick.speed, chip: fpsClick.chip, btnText: fpsClick.btnText })}`);
          } else {
            ok(`[11h–i] D52 view laws: x5 → Tab → FPS resets to x1 (chip hidden, label "Speed"); the button cycles in the FPS view too (x2 on click)`);
          }
        }
      }
    }

    // [11j] Console-error sweep over the whole block (G11 style).
    {
      const real = consoleErrors.filter((e) => !/favicon/i.test(e));
      if (real.length === 0) {
        ok('[11j] zero pageerror/console errors across both boots (day-path clicks + the auto-trigger window)');
      } else {
        fail(`[11j] console errors: ${real.slice(0, 3).join(' | ')}`);
      }
    }
  } catch (err) {
    fail(`[11] browser button-law proof crashed: ${err.message}`);
  } finally {
    await browser.close();
    server.kill();
  }
}

if (failures > 0) {
  console.log(`\nG7 WAVES: RED — ${failures} failure(s).`);
  process.exit(1);
}
console.log(
  '\nG7 WAVES: GREEN — three-free enemy core, D8 corridor as the DEFAULT route (D68 reroute law: router exists + used on obstruction, detour optimal vs a Dijkstra oracle, unobstructed trace == centerline byte for byte, flyers/underground unaffected, S8 hold on a sealed map), 10/10 §4.5 behaviour assertions, ' +
  '§4.2 table exact for all published rows + full 1..60 sweep, count cap 60 at wave 27, ' +
  'boss cycle order/multipliers exact, published boss stats 3/6/9/12/15, ' +
  'siege cap 40/enemy (wave-60 Geranium 121 → 40), bounty ledger conserved, dawn hook exact, ' +
  'D32 stacking: immediate rings + unlimited queue + per-wave scaling + dawn waits for all clears + D26 serialization intact (Node), ' +
  'real Enter key path + "(+N stacked)" HUD proven in chromium, ' +
  'D53 auto-trigger: 120 s idle law (day-phase-only, resets on wave activity + dawn, normal dusk then the wave) + skipDusk law (Node), ' +
  'D52 determinism x1 vs x3/x4 byte-identical on the real wave core (shared probe), ' +
  'D51/D52/D53 browser: Call wave / Skip sunset on the real click path, speed button cycles x1–x5 in both views, ' +
  'TD → FPS resets to x1, auto-trigger end-to-end on the real clock.',
);
process.exit(0);