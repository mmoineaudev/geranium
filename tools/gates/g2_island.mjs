#!/usr/bin/env node
// G2 — island gate (SPEC §3.1, lands with P1).
//
// Asserts, per the gate registry + D3 verification row:
//   NODE side (plain Node, no browser):
//     1. determinism: two fresh generator runs produce byte-identical output,
//        and the committed data/island.json matches the fresh regeneration
//        (sha256, three-way)
//     2. committed data decodes through the game's own loader (island.js) and
//        obeys the §4.8 laws (grid 384, sea y=0, terrain y∈[1,24], corridor
//        ≈813 m (D67 v3 / D72 as built), D8 road-placeable law, D34 central
//        mountain = visual max)
//     2b. v2.0 redraft layout laws (D42–D46): the committed spawn-zone mask
//        (D45 — gate + path origin inside, buildable-excluded, solid lava),
//        the committed lantern anchors (D46 — legal ground, corridor 6 m min
//        spacing, 8/8 yard ring), the committed flower field (D44 — 1/80
//        eligible, all positions legal), the committed cottage door yaw (D43 —
//        faces the arriving path), and the D44/D46 RETIREMENT: no grass-tuft /
//        campfire kind in the propZones, no retired prop id and no placeholder
//        geometry left in the world scatter/prop source (V2-K)
//     3. the committed surfaces mask equals the voxel-derived walker surface
//        on every tile (mask ↔ voxels cannot drift)
//     4. chunk meshing (chunk-mesher.js, three-free): exactly 144 chunks,
//        finite geometry, colours in range, indices in range, outward winding
//        on a deterministic triangle sample, greedy merge efficiency ≤ 50 %
//        of the naive exposed-face count
//   BROWSER side (headless chromium, software GL):
//     5. the page boots with zero console errors / page errors / HTTP ≥ 400
//        (favicon excluded), the island becomes ready, and the frame is a
//        real frame (> 50 distinct quantised colours, sane mean luminance)
//     6. ≤ 1 draw call per visible chunk: renderer.info.render.calls with the
//        whole island in frustum ≤ CHUNK_COUNT + 2 (144 chunk meshes + water
//        plane + slack), and ≥ 40 (the island is actually drawn — P3 boots on
//        the TD rig at 120 m, whose ground footprint covers ≈ 60 chunks; the
//        [5] pixel-variety check is the blank-scene guard)
//     7. v2 redraft scatter (D44/D46, D35 unchanged): the committed lantern
//        anchors render as the two owner-approved B5 silhouettes (corridor 68 +
//        yard 8), the committed flower field renders as the four B5 flower
//        kinds (uniform split), glow flowers = floor(dry/1200), every scattered
//        kind is a manifest id drawing as 1–2 vertex-coloured InstancedMeshes
//        (no placeholder geometry; ≤ 20 scatter draws), and the light census is
//        15 — 1 hemi + 1 sun + the unchanged 12-light pool + the player lantern
//        PointLight (D47)
//
// Playwright resolves from this repo's node_modules or the sibling
// void-cartel repo (this box's established pattern — the gate must fail
// loudly, never silently skip, if neither exists).
// Run: node tools/gates/g2_island.mjs   (exit 0 = green)

import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ISLAND_PATH = path.join(ROOT, 'data', 'island.json');
const GENERATOR = path.join(ROOT, 'tools', 'gen-island.mjs');

const failures = [];
const fail = (msg) => failures.push(msg);
const check = (cond, msg) => {
  if (!cond) fail(msg);
  return cond;
};
// |value − mean| ≤ tol · mean — the uniformity band used by the D44 census
const fractionOk = (value, mean, tol) =>
  Number.isFinite(value) && mean > 0 && Math.abs(value - mean) <= tol * mean;

const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// ---------------------------------------------------------------------------
// 1. Determinism — two fresh runs + the committed file, three-way sha256
// ---------------------------------------------------------------------------

const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'geranium-g2-'));
const runA = path.join(tmpDir, 'run-a.json');
const runB = path.join(tmpDir, 'run-b.json');
try {
  execFileSync(process.execPath, [GENERATOR, '--quiet', '--out', runA], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  execFileSync(process.execPath, [GENERATOR, '--quiet', '--out', runB], {
    cwd: ROOT,
    stdio: 'pipe',
  });
} catch (err) {
  fail(`generator run failed: ${err.message}`);
}

const hCommitted = sha256(ISLAND_PATH);
const hA = sha256(runA);
const hB = sha256(runB);
check(hA === hB, `generator not deterministic: run A ${hA.slice(0, 16)}… ≠ run B ${hB.slice(0, 16)}…`);
check(
  hCommitted === hA,
  `committed island.json ≠ fresh regeneration: ${hCommitted.slice(0, 16)}… vs ${hA.slice(0, 16)}…`,
);
console.log(`  [1] determinism: committed == run A == run B  sha256 ${hCommitted.slice(0, 16)}…`);

// ---------------------------------------------------------------------------
// 2. Committed data obeys the §4.8 laws (decoded through the game's loader)
// ---------------------------------------------------------------------------

const { decodeIslandData } = await import(pathToFileURL(path.join(ROOT, 'src/world/island.js')).href);
const { CHUNK_COUNT, CHUNK_SIZE, ISLAND_GRID, TERRAIN_MAX_Y, CORRIDOR_LENGTH_M } =
  await import(pathToFileURL(path.join(ROOT, 'src/constants.js')).href);
const { meshAllChunks } = await import(
  pathToFileURL(path.join(ROOT, 'src/world/chunk-mesher.js')).href
);

const island = decodeIslandData(JSON.parse(readFileSync(ISLAND_PATH, 'utf8')));
const meta = island.meta;
check(meta.grid === ISLAND_GRID && ISLAND_GRID === 384, `grid: ${meta.grid} ≠ 384`);
check(meta.seaLevel === 0, `sea level: ${meta.seaLevel} ≠ 0`);
check(meta.terrainMinY === 1 && meta.terrainMaxY === TERRAIN_MAX_Y, 'terrain law y∈[1,24] broken');
check(
  Math.abs(meta.corridorLengthM - CORRIDOR_LENGTH_M) <= CORRIDOR_LENGTH_M * 0.1,
  `corridor ${meta.corridorLengthM} m outside ±10 % of ${CORRIDOR_LENGTH_M} m`,
);
// D55 (V2-H): the road accepts exactly ONE buildable — the Barricade. The
// arcade pair is gone with its tower; the committed meta field is the law.
check(
  Array.isArray(meta.roadPlaceable) &&
    meta.roadPlaceable.length === 1 &&
    meta.roadPlaceable[0] === 'barricade',
  `D8/D55 road-placeable law: got ${JSON.stringify(meta.roadPlaceable)} (want ["barricade"])`,
);
check(island.path.nodes.length >= 2, 'path graph has no nodes');
check(
  island.landmarks.some((l) => l.kind === 'gate_arch') &&
    island.landmarks.some((l) => l.kind === 'cottage'),
  'landmarks: gate_arch + cottage missing',
);
// D34: the central mountain is committed, respects the terrain law, and is
// the island's visual maximum (peak > the hill's 22 m, and the island's
// highest walker surface sits on the mountain — nowhere else).
const mountain = meta.mountain;
check(
  mountain &&
    Number.isFinite(mountain.x) &&
    Number.isFinite(mountain.z) &&
    Number.isFinite(mountain.peak) &&
    Number.isFinite(mountain.r) &&
    mountain.peak <= TERRAIN_MAX_Y &&
    mountain.peak > meta.hill.peak,
  `D34 mountain meta: ${JSON.stringify(mountain)} — peak must be ≤ ${TERRAIN_MAX_Y} and > the hill's ${meta.hill.peak} (the new visual maximum)`,
);
if (mountain) {
  let maxSurf = 0;
  let peakOutside = 0;
  for (let z = 0; z < island.grid; z++) {
    for (let x = 0; x < island.grid; x++) {
      const s = island.surfaceY(x, z);
      if (s > maxSurf) maxSurf = s;
      if (s === mountain.peak && Math.hypot(x - mountain.x, z - mountain.z) > mountain.r) peakOutside++;
    }
  }
  check(
    maxSurf === mountain.peak,
    `island max walker surface ${maxSurf} ≠ mountain peak ${mountain.peak} (D34: the mountain is the visual maximum)`,
  );
  check(
    peakOutside === 0,
    `${peakOutside} peak-height tile(s) outside the mountain footprint (D34)`,
  );
}

// [2b] v2.0 redraft (D42–D46) — the committed layout laws:
//   D45  spawn zone: committed mask, tile counts agree with meta, the gate +
//        path origin sit inside it, NO spawn tile is buildable, and the lava
//        veins are solid material 6 confined to the zone.
//   D46  lanterns: committed anchors on legal ground; corridor pairs keep the
//        6 m min spacing (the yard ring is exempt); the yard ring is 8/8 at
//        r = 6.5 m; campfires are retired (no campfire data committed).
//   D44  flower field: committed positions, all on eligible dry non-path land
//        outside the zone + landmark footprints, one flower per tile,
//        density = 1 per 80 eligible tiles.
//   D43  the cottage door yaw is committed and faces the arriving path.
{
  const cot = meta.cottage;
  const gateNode = island.path.nodes[0];
  // --- D45 spawn zone -------------------------------------------------------
  let spawnCount = 0;
  let spawnBuildable = 0;
  let lavaCount = 0;
  let lavaNotSolid = 0;
  for (let z = 0; z < island.grid; z++) {
    for (let x = 0; x < island.grid; x++) {
      if (island.maskAt('spawn', x, z) !== 1) continue;
      spawnCount++;
      if (island.isBuildable(x, z)) spawnBuildable++;
      const top = island.surfaceY(x, z) - 1; // topmost solid voxel
      const m = top >= 0 ? island.matAt(x, top, z) : 0;
      if (m === 6) {
        lavaCount++;
        if (top < 1 || island.matAt(x, top, z) === 0) lavaNotSolid++; // lava is SOLID (visual only)
      }
    }
  }
  // lava confined to the zone: count material-6 surface voxels island-wide
  let lavaAll = 0;
  for (let z = 0; z < island.grid; z++) {
    for (let x = 0; x < island.grid; x++) {
      if (island.maskAt('spawn', x, z) === 1) continue;
      const top = island.surfaceY(x, z) - 1;
      if (top >= 0 && island.matAt(x, top, z) === 6) lavaAll++;
    }
  }
  check(
    spawnCount > 0 &&
      spawnCount === meta.spawnTiles &&
      spawnCount === meta.spawnZone.tiles,
    `D45 spawn zone: mask ${spawnCount} tiles vs meta ${meta.spawnTiles} / spawnZone ${meta.spawnZone.tiles}`,
  );
  check(
    island.isSpawnZone(gateNode.x, gateNode.z),
    `D45: the gate tile (${gateNode.x},${gateNode.z}) is outside the spawn zone`,
  );
  check(
    spawnBuildable === 0,
    `D45: ${spawnBuildable} spawn-zone tile(s) still buildable (must be excluded)`,
  );
  check(
    lavaCount > 0 && lavaCount === meta.spawnZone.lavaTiles && lavaAll === 0 && lavaNotSolid === 0,
    `D45 lava: ${lavaCount} in-zone material-6 tiles (meta ${meta.spawnZone.lavaTiles}), ${lavaAll} outside the zone, ${lavaNotSolid} non-solid`,
  );
  // --- D46 lantern anchors ----------------------------------------------------
  const lan = meta.lanterns;
  const anchors = Array.isArray(lan?.anchors) ? lan.anchors : [];
  check(anchors.length > 0 && anchors.length === lan.count, `D46: ${anchors.length} anchors vs meta count ${lan?.count}`);
  let illegalAnchors = 0;
  for (const a of anchors) {
    const { x, z } = a;
    const dry = island.heightAt(x, z) > 0;
    const clear = !island.isPath(x, z) && !island.isWater(x, z) && !island.isSpawnZone(x, z);
    if (!dry || !clear) illegalAnchors++;
  }
  check(illegalAnchors === 0, `D46: ${illegalAnchors} lantern anchor(s) on illegal ground (wet/path/spawn/void)`);
  // corridor min-spacing: anchors > 9 m from the cottage centre (the yard/corridor
  // boundary the generator commits); the yard ring is exempt by law.
  let closePair = 0;
  const corridor = anchors.filter((a) => Math.hypot(a.x - cot.x, a.z - cot.z) > 9);
  for (let i = 0; i < corridor.length; i++) {
    for (let j = i + 1; j < corridor.length; j++) {
      if (Math.hypot(corridor[i].x - corridor[j].x, corridor[i].z - corridor[j].z) < 6 - 1e-6) closePair++;
    }
  }
  check(closePair === 0, `D46: ${closePair} corridor lantern pair(s) closer than 6 m (min spacing)`);
  const yard = anchors.filter((a) => Math.hypot(a.x - cot.x, a.z - cot.z) <= 9);
  check(
    yard.length === lan.yardN && lan.yardPlaced === lan.yardN,
    `D46 yard ring: ${yard.length}/${lan.yardN} anchors placed (yardPlaced ${lan.yardPlaced})`,
  );
  let yardOffRing = 0;
  for (const a of yard) {
    const r = Math.hypot(a.x - cot.x, a.z - cot.z);
    // Tile-snapped ring: anchors sit on tile centres near r = yardR, and the
    // door-approach anchor resolves off the path (committed law) — the band
    // covers tile quantisation (≤ ~0.71 m) + the resolution (≤ ~1.6 m).
    if (r < lan.yardR - 1.75 || r > lan.yardR + 1.75) yardOffRing++;
  }
  check(yardOffRing === 0, `D46 yard ring: ${yardOffRing} anchor(s) off the r = ${lan.yardR} m ring (> 1.75 m tile-snap/resolution band)`);
  // --- D44 flower field --------------------------------------------------------
  const ff = meta.flowerField;
  const positions = Array.isArray(ff?.positions) ? ff.positions : [];
  const seenTiles = new Set();
  let badFlower = 0;
  for (const [x, z] of positions) {
    const key = `${x},${z}`;
    const ok =
      !seenTiles.has(key) &&
      island.heightAt(x, z) > 0 &&
      !island.isPath(x, z) &&
      !island.isWater(x, z) &&
      !island.isSpawnZone(x, z);
    seenTiles.add(key);
    if (!ok) badFlower++;
  }
  check(
    positions.length === ff.count && positions.length === Math.floor(ff.eligible / ff.densityDiv),
    `D44: ${positions.length} flowers vs meta ${ff.count} (eligible ${ff.eligible} / ${ff.densityDiv} = ${Math.floor(ff.eligible / ff.densityDiv)})`,
  );
  check(badFlower === 0, `D44: ${badFlower} flower position(s) on ineligible ground (wet/path/zone/dup/void)`);
  // --- D43 door yaw -------------------------------------------------------------
  const nodes = island.path.nodes;
  const last = nodes[nodes.length - 1];
  const prev = nodes[nodes.length - 2];
  const ax = prev.x - last.x;
  const az = prev.z - last.z;
  const aLen = Math.hypot(ax, az) || 1;
  const doorYaw = cot.doorYaw;
  const dot =
    (Math.sin(doorYaw) * ax + Math.cos(doorYaw) * az) / aLen; // +Z-at-yaw-0 convention
  check(
    Number.isFinite(doorYaw) && dot > 0.9,
    `D43: door yaw ${doorYaw} does not face the arriving path (cos ${dot.toFixed(3)} > 0.9 required)`,
  );
  const cotLm = island.landmarks.find((l) => l.kind === 'cottage');
  check(
    cotLm && Math.abs(cotLm.rotY - doorYaw) < 1e-9,
    `D43: landmark rotY ${cotLm?.rotY} ≠ committed doorYaw ${doorYaw}`,
  );
  // --- D44/D46 retirement (V2-K) -----------------------------------------------
  // Zero CURRENT-STATE grass-tuft / campfire references. The island data carries
  // the three tree kinds only (the ground cover is the committed flower field),
  // and the world scatter/prop source carries neither a retired prop id nor a
  // placeholder geometry builder — the B5 meshes ARE the scatter models.
  // Lineage comments are exempt by law (they name what was retired).
  const treeKinds = new Set(['prop_tree_pine', 'prop_tree_round', 'prop_tree_palm']);
  const zoneKinds = [...new Set((island.propZones ?? []).map((z) => z.kind))];
  const strayZones = zoneKinds.filter((k) => !treeKinds.has(k));
  check(
    strayZones.length === 0,
    `D44: propZones carry retired/unknown kind(s) ${strayZones.join(', ')} — the island ground cover is the committed flower field only`,
  );
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const scatSrc = stripComments(readFileSync(path.join(ROOT, 'src', 'world', 'scatter.js'), 'utf8'));
  const propSrc = stripComments(readFileSync(path.join(ROOT, 'src', 'world', 'props.js'), 'utf8'));
  check(
    !/prop_grass_tuft|prop_campfire/.test(scatSrc + propSrc),
    'D44/D46: a retired prop id (grass tuft / campfire) is still referenced in current-state world code',
  );
  check(
    !/new THREE\.(Box|Cylinder|Cone|Sphere)Geometry/.test(scatSrc),
    'D44/D46: scatter.js still builds placeholder geometry — the owner-approved B5 meshes must be the scatter models',
  );
}
console.log(
  `  [2] laws: grid 384 · sea 0 · terrain 1..${TERRAIN_MAX_Y} · corridor ${meta.corridorLengthM} m · ` +
    `D8 roadPlaceable ${JSON.stringify(meta.roadPlaceable)}` +
    (mountain ? ` · D34 mountain ${mountain.peak} m @ (${mountain.x},${mountain.z}) r=${mountain.r} = visual max (hill ${meta.hill.peak} m)` : ''),
);
console.log(
  `  [2b] v2 layout (D42–D46): spawn zone ${meta.spawnTiles} tiles (gate+origin inside, ` +
    `buildable-excluded, ${meta.spawnZone.lavaTiles} lava) · lanterns ${meta.lanterns.count} anchors ` +
    `(yard ${meta.lanterns.yardPlaced}/${meta.lanterns.yardN} @ r=${meta.lanterns.yardR} m) · ` +
    `flower field ${meta.flowerField.count} (1/${meta.flowerField.densityDiv} of ${meta.flowerField.eligible}) · ` +
    `door yaw ${(meta.cottage.doorYaw * 180 / Math.PI).toFixed(1)}° faces the path`,
);

// ---------------------------------------------------------------------------
// 3. surfaces mask ↔ voxel recompute, every tile
// ---------------------------------------------------------------------------

let surfMismatch = 0;
let firstMismatch = null;
for (let z = 0; z < island.grid && surfMismatch < 5; z++) {
  for (let x = 0; x < island.grid; x++) {
    const a = island.surfaceY(x, z);
    const b = island.surfaceYFromVoxels(x, z);
    if (a !== b) {
      surfMismatch++;
      firstMismatch ??= `(${x},${z}): mask ${a} ≠ voxels ${b}`;
    }
  }
}
check(surfMismatch === 0, `surfaces mask drifts from voxels on ${surfMismatch} tile(s): ${firstMismatch}`);
console.log('  [3] surfaces mask == voxel-derived walker surface on all 147 456 tiles');

// ---------------------------------------------------------------------------
// 4. Chunk meshing — 144 chunks, geometry laws, winding, greedy efficiency
// ---------------------------------------------------------------------------

const chunks = meshAllChunks(island);
check(chunks.length === CHUNK_COUNT && CHUNK_COUNT === 144, `chunk count: ${chunks.length} ≠ ${CHUNK_COUNT}`);
check(CHUNK_SIZE === 32, `chunk size: ${CHUNK_SIZE} ≠ 32`);

let totalTris = 0;
let geomProblems = 0;
let firstGeomProblem = null;
for (const c of chunks) {
  totalTris += c.triCount;
  const nVerts = c.positions.length / 3;
  if (c.positions.length !== c.normals.length || c.positions.length !== c.colors.length) {
    geomProblems++;
    firstGeomProblem ??= `chunk ${c.cx},${c.cz}: attribute length mismatch`;
    continue;
  }
  for (let i = 0; i < c.positions.length; i++) {
    if (!Number.isFinite(c.positions[i]) || !Number.isFinite(c.normals[i])) {
      geomProblems++;
      firstGeomProblem ??= `chunk ${c.cx},${c.cz}: non-finite position/normal`;
      break;
    }
  }
  for (let i = 0; i < c.colors.length; i++) {
    if (!(c.colors[i] >= 0 && c.colors[i] <= 1.001)) {
      geomProblems++;
      firstGeomProblem ??= `chunk ${c.cx},${c.cz}: colour out of [0,1]: ${c.colors[i]}`;
      break;
    }
  }
  for (let i = 0; i < c.indices.length; i++) {
    if (c.indices[i] >= nVerts) {
      geomProblems++;
      firstGeomProblem ??= `chunk ${c.cx},${c.cz}: index out of range`;
      break;
    }
  }
}
check(geomProblems === 0, `chunk geometry problems: ${firstGeomProblem}`);
check(totalTris > 0, 'island meshed to zero triangles');

// Winding: sampled triangles must wind toward their stored (outward) normal.
let windingSampled = 0;
let windingBad = 0;
for (const c of chunks) {
  const { positions: p, normals: n, indices: ix } = c;
  for (let t = 0; t + 2 < ix.length; t += 3 * 97) {
    const a = ix[t] * 3;
    const b = ix[t + 1] * 3;
    const d = ix[t + 2] * 3;
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const e2 = [p[d] - p[a], p[d + 1] - p[a + 1], p[d + 2] - p[a + 2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(cx, cy, cz) || 1;
    const dot = (cx * n[a] + cy * n[a + 1] + cz * n[a + 2]) / len;
    windingSampled++;
    if (dot < 0.99) windingBad++;
  }
}
check(windingBad === 0, `inward-wound triangles: ${windingBad}/${windingSampled} sampled`);

// Greedy efficiency: merged quads must be a small fraction of naive faces.
let naiveFaces = 0;
{
  const { grid, maxY, matAt } = island;
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      for (let y = 0; y < maxY; y++) {
        if (matAt(x, y, z) === 0) continue;
        const neigh = [
          [x + 1, y, z], [x - 1, y, z], [x, y + 1, z],
          [x, y, z + 1], [x, y, z - 1],
        ]; // y-1 (underside) skipped by design
        for (const [nx, ny, nz] of neigh) {
          if (nx < 0 || nx >= grid || ny >= maxY || nz < 0 || nz >= grid || matAt(nx, ny, nz) === 0) {
            naiveFaces++;
          }
        }
      }
    }
  }
}
const totalQuads = chunks.reduce((a, c) => a + c.quads, 0);
const mergePct = (100 * totalQuads) / naiveFaces;
check(
  mergePct <= 50,
  `greedy merge ineffective: ${totalQuads} quads = ${mergePct.toFixed(1)} % of ${naiveFaces} naive faces`,
);
console.log(
  `  [4] meshing: ${chunks.length} chunks · ${totalTris.toLocaleString()} tris · ` +
    `greedy ${mergePct.toFixed(1)} % of ${naiveFaces.toLocaleString()} naive faces · ` +
    `winding ${windingBad}/${windingSampled} bad`,
);

// ---------------------------------------------------------------------------
// 5+6. Browser: boot clean, island ready, ≤ 1 draw per visible chunk
// ---------------------------------------------------------------------------

const require_ = createRequire(import.meta.url);
const PW_CANDIDATES = [
  path.join(ROOT, 'node_modules', 'playwright'),
  '/home/neo/gamedev/void-cartel/node_modules/playwright',
];
let playwright = null;
let pwFrom = null;
for (const cand of PW_CANDIDATES) {
  try {
    playwright = require_(cand);
    pwFrom = cand;
    break;
  } catch {
    /* try next */
  }
}
if (!check(playwright !== null, 'playwright not resolvable (checked repo node_modules + void-cartel)')) {
  console.error(`\nG2 ISLAND: RED — ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}

const port = await (async () => {
  for (let p = 8247; p <= 8266; p++) {
    const free = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.once('listening', () => s.close(() => resolve(true)));
      s.listen(p, '127.0.0.1');
    });
    if (free) return p;
  }
  throw new Error('no free port in 8247..8266');
})();

const server = spawn(
  'python3',
  ['-m', 'http.server', String(port), '--bind', '127.0.0.1'],
  { cwd: ROOT, stdio: 'ignore' },
);

let browser = null;
let stats = null;
try {
  // server readiness (never poll blindly — bounded probe loop)
  let served = false;
  for (let i = 0; i < 40 && !served; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const res = await fetch(`http://127.0.0.1:${port}/index.html`);
      served = res.ok;
    } catch {
      /* not up yet */
    }
  }
  check(served, 'dev server never came up');
  if (!served) throw new Error('server down');

  browser = await playwright.chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-sandbox',
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('favicon')) httpErrors.push(`${r.status()} ${r.url()}`);
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.GERANIUM && window.GERANIUM.ready === true', null, {
    timeout: 180_000,
  });
  // let a few real frames render (rAF runs in headless playwright)
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let n = 0;
        const loop = () => (++n >= 4 ? resolve() : requestAnimationFrame(loop));
        requestAnimationFrame(loop);
      }),
  );

  // scene structure + draw calls
  // D61: the bloom stack rides the frame now (renderer.info.autoReset off —
  // per-frame accumulation), so the raw counter is the FRAME total (scene +
  // post). [6] is a MESHING law (≤ 1 draw per visible chunk): assert the
  // scene-only count — toggle the stack off, wait the loop's completed-frame
  // probe, read, toggle back — and publish the post-stack overhead. G10
  // publishes the ms delta; this publishes the draw delta.
  stats = await page.evaluate(async () => {
    const G = window.GERANIUM;
    let chunkMeshes = 0;
    let waterMeshes = 0;
    let riverMeshes = 0;
    let river = null;
    G.scene.traverse((o) => {
      if (o.userData?.isChunkMesh) chunkMeshes++;
      if (o.userData?.isWater) waterMeshes++;
      if (o.userData?.isRiver) {
        riverMeshes++;
        river = o;
      }
    });
    const waitFrames = (n) =>
      new Promise((res) => {
        let i = 0;
        const step = () => (++i >= n ? res() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      });
    const on = G.drawCalls; // shipping frame total (scene + post stack)
    G.setBloomEnabled(false);
    await waitFrames(3);
    const off = G.drawCalls; // scene-only frame total
    G.setBloomEnabled(G.bloom.shippingDefault);
    await waitFrames(3);
    let riverInfo = null;
    if (river) {
      const pos = river.geometry?.getAttribute?.('position');
      const ys = [];
      if (pos) for (let i = 1; i < pos.array.length; i += 3) ys.push(pos.array[i]);
      riverInfo = {
        verts: pos ? pos.count : 0,
        tris: river.geometry?.index ? river.geometry.index.count / 3 : 0,
        minY: ys.length ? Math.min(...ys) : 0,
        maxY: ys.length ? Math.max(...ys) : 0,
        widthM: river.userData?.widthM ?? 0,
      };
    }
    return {
      chunkMeshes,
      waterMeshes,
      riverMeshes,
      riverInfo,
      calls: off,
      frameCalls: on,
      postOverhead: on - off,
      phase: G.phase,
    };
  });
  check(stats.chunkMeshes === CHUNK_COUNT, `scene chunk meshes: ${stats.chunkMeshes} ≠ ${CHUNK_COUNT}`);
  check(stats.waterMeshes === 1, `sea/pond water plane meshes: ${stats.waterMeshes} ≠ 1`);
  // V3-A (D67 (b)): the river is ONE committed ribbon mesh (1 draw call) — the
  // sea plane is flat, the river descends, so it cannot share it.
  check(stats.riverMeshes === 1, `river meshes: ${stats.riverMeshes} ≠ 1 (the D67 river must render as exactly one ribbon)`);
  if (stats.riverInfo) {
    const rvf = island.meta.river;
    const wantVerts = (rvf.points.length) * 2;
    check(
      stats.riverInfo.verts === wantVerts,
      `river ribbon vertices: ${stats.riverInfo.verts} ≠ ${wantVerts} (2 per committed course point)`,
    );
    check(
      Math.abs(stats.riverInfo.minY - rvf.mouth.y) < 1.5 && Math.abs(stats.riverInfo.maxY - rvf.source.y) < 1.5,
      `river ribbon heights: [${stats.riverInfo.minY.toFixed(2)}, ${stats.riverInfo.maxY.toFixed(2)}] vs committed surface [${rvf.mouth.y}, ${rvf.source.y}] — the ribbon must ride the DERIVED water surface`,
    );
    check(
      Math.abs(stats.riverInfo.widthM - rvf.widthM) < 0.01,
      `river ribbon width ${stats.riverInfo.widthM} ≠ committed ${rvf.widthM} m`,
    );
  }
  check(
    stats.calls >= 40 && stats.calls <= CHUNK_COUNT + 3,
    `scene draw calls: ${stats.calls} — expected ≤ ${CHUNK_COUNT} + 3 (≤ 1 per visible chunk, + sea plane, + river ribbon) and ≥ 40 (P3 TD-boot footprint ≈ 60 chunks; the island is actually drawn)`,
  );

  // real-frame check: render + readback in ONE task (no preserveDrawingBuffer)
  const frame = await page.evaluate(() => {
    const G = window.GERANIUM;
    G.renderer.render(G.scene, G.camera);
    const cv = G.renderer.domElement;
    const c2 = document.createElement('canvas');
    c2.width = cv.width;
    c2.height = cv.height;
    const ctx = c2.getContext('2d');
    ctx.drawImage(cv, 0, 0);
    const d = ctx.getImageData(0, 0, c2.width, c2.height).data;
    const colors = new Set();
    let lum = 0;
    let n = 0;
    const step = 4 * 97;
    for (let i = 0; i < d.length; i += step) {
      colors.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
      lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      n++;
    }
    return { distinct: colors.size, meanLum: lum / n, samples: n };
  });
  check(frame.distinct > 50, `frame looks blank: only ${frame.distinct} distinct quantised colours`);
  check(
    frame.meanLum > 8 && frame.meanLum < 248,
    `frame mean luminance out of sane range: ${frame.meanLum.toFixed(1)}`,
  );

  check(consoleErrors.length === 0, `console errors: ${consoleErrors.join(' | ')}`);
  check(pageErrors.length === 0, `page errors: ${pageErrors.join(' | ')}`);
  check(httpErrors.length === 0, `HTTP ≥ 400: ${httpErrors.join(' | ')}`);

  // [7] v2 redraft (D44/D46) light + ground-cover scatter + the emissive-only
  //     ruling: the COMMITTED lantern anchors (D46 — the 6 D35 campfires are
  //     retired), the COMMITTED flower field (D44), glow flowers = floor(dry
  //     non-path land / 1200) (D35, unchanged law), and the light census is
  //     15 — the island scene carries exactly 1 hemi + 1 sun + the unchanged
  //     12-light night pool + the PLAYER LANTERN PointLight (D47, V2-E: a real
  //     light carried by the player at night, present in the scene always,
  //     visible at night only), and the interior scene carries 0: the scatter
  //     glow stays EMISSIVE-ONLY (no scatter lights added; §4.9, G10 perf
  //     protection — the census law extends with D47, it does not move).
  const d35 = await page.evaluate(() => {
    const G = window.GERANIUM;
    const lights = { total: 0, point: 0, hemi: 0, dir: 0, other: 0 };
    G.scene.traverse((o) => {
      if (!o.isLight) return;
      lights.total++;
      if (o.isPointLight) lights.point++;
      else if (o.isHemisphereLight) lights.hemi++;
      else if (o.isDirectionalLight) lights.dir++;
      else lights.other++;
    });
    // dry non-path land recomputed from the live masks (the density rule)
    let dry = 0;
    for (let x = 0; x < G.island.grid; x++) {
      for (let z = 0; z < G.island.grid; z++) {
        if (!G.island.isPath(x, z) && !G.island.isWater(x, z) && G.island.heightAt(x, z) > 0) dry++;
      }
    }
    let scatterMeshes = 0;
    const scatterMeshes_detail = [];
    G.scene.traverse((o) => {
      if (!o.isInstancedMesh || !o.userData.isScatter) return;
      scatterMeshes++;
      scatterMeshes_detail.push({
        kind: o.userData.scatterKind,
        group: o.userData.scatterGroup,
        colorClass: o.userData.scatterClass ?? null,
        vertexColors: o.material?.vertexColors === true,
        colorAttr: o.geometry?.getAttribute('color') != null,
        count: o.count,
        material: o.material?.type ?? null,
      });
    });
    return {
      lights,
      interiorLights: G.interior ? G.interior.lightCount : -1,
      dry,
      scatter: G.scatter,
      scatterMeshes,
      scatterMeshes_detail,
      loadedModels: G.loadedModels,
    };
  });
  check(
    d35.lights.total === 15 && d35.lights.hemi === 1 && d35.lights.dir === 1 && d35.lights.point === 13 && d35.lights.other === 0,
    `D46/D47 light census: ${JSON.stringify(d35.lights)} — expected 15 (1 hemi + 1 sun + 12 point pool + 1 player lantern; scatter emissive-only, §1.15/D47)`,
  );
  check(
    d35.interiorLights === 0,
    `D46 interior scene lights: ${d35.interiorLights} — expected 0 (emissive-only, §1.15)`,
  );
  check(
    d35.scatter != null &&
      d35.scatter.lanterns === island.meta.lanterns.count &&
      d35.scatter.lanterns === d35.scatter.corridorLanterns + d35.scatter.yardLanterns &&
      d35.scatter.yardLanterns === island.meta.lanterns.yardN,
    `D46 lanterns: ${d35.scatter ? `${d35.scatter.lanterns} (corridor ${d35.scatter.corridorLanterns} + yard ${d35.scatter.yardLanterns})` : 'no scatter'} — expected the committed ${island.meta.lanterns.count} anchors split ${island.meta.lanterns.count - island.meta.lanterns.yardN} + ${island.meta.lanterns.yardN} yard`,
  );
  check(
    d35.scatter != null && d35.scatter.flowers === island.meta.flowerField.count,
    `D44 flower field: ${d35.scatter ? d35.scatter.flowers : 'no scatter'} — expected the committed ${island.meta.flowerField.count} positions`,
  );
  // D44: the committed flower field is split uniformly over the owner-approved
  // B5 flower kinds (daisy / tulip / clover / allium) — every kind present, each
  // within 20 % of the uniform mean (a uniform draw over 1 411 positions has a
  // sd of ~17, so 20 % is a wide, flake-proof band that still catches a
  // degenerate split — one kind taking everything).
  const flowerSplit = d35.scatter?.flowerByKind ?? {};
  const flowerKindIds = Object.keys(flowerSplit);
  const flowerMean = island.meta.flowerField.count / Math.max(1, flowerKindIds.length);
  check(
    flowerKindIds.length === 4 && flowerKindIds.every((k) => k.startsWith('prop_flower_')),
    `D44 flower kinds: ${JSON.stringify(flowerSplit)} — expected the 4 owner-approved B5 flower ids`,
  );
  check(
    flowerKindIds.length > 0 &&
      flowerKindIds.every((k) => fractionOk(flowerSplit[k], flowerMean, 0.2)) &&
      flowerKindIds.reduce((a, k) => a + flowerSplit[k], 0) === island.meta.flowerField.count,
    `D44 flower split not uniform: ${JSON.stringify(flowerSplit)} (mean ${flowerMean.toFixed(0)} ±20 %)`,
  );
  const wantGlow = Math.floor(d35.dry / 1200);
  check(
    d35.scatter != null &&
      d35.scatter.glowFlowers === wantGlow &&
      d35.scatter.glowFlowers === d35.scatter.targetGlowFlowers,
    `D35 glow flowers: ${d35.scatter ? `${d35.scatter.glowFlowers} placed / target ${d35.scatter.targetGlowFlowers}` : 'no scatter'} — expected ${wantGlow} (1 per 1 200 dry non-path land tiles; dry = ${d35.dry})`,
  );
  // B5 consumption + the draw floor: every scatter kind is a MANIFEST id (the
  // 'lantern'/'flower_field' placeholder tags are gone), every kind draws as
  // 1–2 vertex-coloured InstancedMeshes (merge.js mergeGroupVertexColored: lit +
  // emissive), each mesh carries exactly its kind's instance count, and the
  // total stays inside the scatter draw budget the G2 [6] chunk law leaves.
  const kindIds = Object.keys(d35.scatter?.byKind ?? {});
  const retiredIds = ['prop_grass_tuft', 'prop_campfire', 'prop_campfire_pit', 'prop_flower'];
  const notManifest = kindIds.filter((k) => !d35.loadedModels.includes(k));
  check(
    notManifest.length === 0 && kindIds.length >= 8,
    `D44/D46 scatter kinds: ${JSON.stringify(kindIds)} — expected the B5 flower/lantern ids + the B3 glow kinds, all manifest-loaded (unloaded: ${notManifest.join(', ') || 'none'})`,
  );
  check(
    kindIds.every((k) => !retiredIds.includes(k)),
    `D44/D46: retired prop id still scattered (${kindIds.filter((k) => retiredIds.includes(k)).join(', ')})`,
  );
  const meshKinds = d35.scatterMeshes_detail.map((m) => m.kind);
  const badMesh =
    d35.scatterMeshes_detail.find(
      (m) => !m.vertexColors || m.colorAttr === false || m.count !== (d35.scatter.byKind[m.kind] ?? -1),
    ) ?? null;
  check(
    badMesh === null,
    `D44/D46 scatter meshes: ${JSON.stringify(badMesh)} — every mesh must be vertex-coloured (B5 materials baked, no placeholder Lambert) and carry its kind's instance count`,
  );
  const perKind = {};
  for (const m of d35.scatterMeshes_detail) perKind[m.kind] = (perKind[m.kind] ?? 0) + 1;
  check(
    Object.values(perKind).every((n) => n >= 1 && n <= 2) &&
      [...new Set(meshKinds)].sort().join() === [...kindIds].sort().join(),
    `D44/D46 scatter draw floor: ${JSON.stringify(perKind)} — expected ≤ 2 meshes per kind (lit + emissive) and one entry per scattered kind (draw budget §4.9)`,
  );
  check(
    d35.scatterMeshes <= 20,
    `D44/D46 scatter draws: ${d35.scatterMeshes} instanced meshes — expected ≤ 20 (4 flower kinds × 1 + 2 lantern kinds × 2 + 3 glow kinds × 2 = 14; the G2 [6] ≤ ${CHUNK_COUNT}+3 draw budget is the binding law)`,
  );

  console.log(
    `  [5] browser: boot clean (0 console/page/HTTP errors) · real frame ` +
      `(${frame.distinct} colours, mean L ${frame.meanLum.toFixed(0)})`,
  );
  console.log(
    `  [6] draws: ${stats.calls} scene calls (+${stats.postOverhead} bloom stack = ${stats.frameCalls} frame total, D61) ` +
      `for ${stats.chunkMeshes} chunk meshes + ${stats.waterMeshes} sea plane + ${stats.riverMeshes} river ribbon` +
      (stats.riverInfo ? ` (${stats.riverInfo.tris} tris, y ${stats.riverInfo.minY.toFixed(1)}–${stats.riverInfo.maxY.toFixed(1)} m, ${stats.riverInfo.widthM} m wide)` : '') +
      ` (≤ 1 per visible chunk, budget ≤ ${CHUNK_COUNT}+3)`,
  );
  console.log(
    `  [7] D44/D46: ${d35.scatter.lanterns} B5 lanterns (committed anchors: ${d35.scatter.corridorLanterns} corridor + ${d35.scatter.yardLanterns} yard, campfires retired) + ` +
      `${d35.scatter.flowers} B5 flower-field flowers (committed, 1/${island.meta.flowerField.densityDiv} = ${JSON.stringify(flowerSplit)}) + ` +
      `${d35.scatter.glowFlowers} glow flowers (1/${1200} dry land = ${d35.dry} tiles), ` +
      `${d35.scatterMeshes} vertex-coloured instanced meshes (${kindIds.length} kinds, grass tufts retired) · ` +
      `light census (D47): ${d35.lights.total} lights (1 hemi + 1 sun + ${d35.lights.point - 1} pool + 1 player lantern), interior ${d35.interiorLights} — scatter emissive-only`,
  );
} catch (err) {
  fail(`browser side crashed: ${err.message}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
  rmSync(tmpDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nG2 ISLAND: RED — ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `\nG2 ISLAND: GREEN — generator hash-stable (committed == 2 fresh runs), ` +
    `${CHUNK_COUNT} chunks greedy-meshed (${mergePct.toFixed(1)} % of naive faces), ` +
    `${stats.calls} scene draw calls ≤ 1 per visible chunk (+${stats.postOverhead} bloom-stack draws, D61), island renders clean, ` +
    `D35 scatter legal + light census unchanged (emissive-only).`,
);
process.exit(0);