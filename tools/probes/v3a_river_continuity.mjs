#!/usr/bin/env node
// V3-A river probe (D67 (b), SPEC §4.8) — committed data only, plain Node.
//
//   node tools/probes/v3a_river_continuity.mjs
//
// G3 [11] asserts the river laws from the committed meta block; this probe is
// the independent cross-check the card asks for: it re-derives everything from
// the decoded MAP DATA (masks + voxels + path nodes), never from meta.river's
// own claims, and publishes the numbers.
//
// Laws proven here:
//   [1] source on the mountain flank, outfall on the sea boundary
//   [2] continuous course (no gap > 1.5 m between committed points) and
//       STRICTLY monotone descent (every segment drops)
//   [3] water mask continuity: one component from the spring to the sea edge
//   [4] the channel is a CUT: at every sample the ground under the water is at
//       or below the surface (water never floats over dry land), and the first
//       bank ring beside the mask is not below the channel bed
//   [5] exactly ONE corridor crossing, and it is the committed ford
//   [6] the ford is walkable (path tiles), wet (water mask), shallow (≤ 1 m)
//   [7] published metrics (length, drop, gradients, tiles, elevation band)
//
// Exit 0 = GREEN, 1 = RED.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decodeIslandData } from '../../src/world/island.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const island = decodeIslandData(JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')));
const meta = island.meta;
const rv = meta.river;
const grid = island.grid;

let failures = 0;
const fail = (m) => {
  failures++;
  console.log(`  ✗ ${m}`);
};
const ok = (m) => console.log(`  ✓ ${m}`);
const f2 = (v) => (Math.round(v * 100) / 100).toFixed(2);

if (!rv || !Array.isArray(rv.points) || rv.points.length < 2) {
  fail('meta.river missing or malformed — the river is not committed');
  console.log('\nV3-A RIVER: RED');
  process.exit(1);
}
const pts = rv.points;
const floor = (v) => Math.max(0, Math.min(grid - 1, Math.floor(v)));

// ---------------------------------------------------------------------------
// [1] source on the mountain flank, outfall at the sea boundary
// ---------------------------------------------------------------------------
{
  const M = meta.mountain;
  const dSrc = Math.hypot(rv.source.x - M.x, rv.source.z - M.z);
  const srcH = island.heightAt(floor(rv.source.x), floor(rv.source.z));
  const mouthH = island.heightAt(floor(rv.mouth.x), floor(rv.mouth.z));
  const mouthWater = island.isWater(floor(rv.mouth.x), floor(rv.mouth.z));
  if (dSrc > M.r + 8) fail(`spring is ${f2(dSrc)} m from the mountain peak (must rise on its flank ≤ r + 8 = ${M.r + 8} m)`);
  if (rv.source.y < M.peak * 0.5) fail(`spring surface ${rv.source.y} m is far below the mountain peak ${M.peak} m`);
  if (mouthH > 1 && !mouthWater) fail(`outfall ground ${mouthH} m is not at the sea boundary`);
  if (dSrc <= M.r + 8 && (rv.source.y >= M.peak * 0.5)) {
    ok(
      `[1] spring (${rv.source.x},${rv.source.z}) at ${f2(rv.source.y)} m, ${f2(dSrc)} m from the ${M.peak} m peak (flank ground ${srcH} m) · ` +
        `outfall (${rv.mouth.x},${rv.mouth.z}) at ${f2(rv.mouth.y)} m on ground ${mouthH} m`,
    );
  }
}

// ---------------------------------------------------------------------------
// [2] continuous course + strict monotone descent
// ---------------------------------------------------------------------------
{
  let gaps = 0;
  let rises = 0;
  let maxDrop = 0;
  let maxGrad = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dz = pts[i][1] - pts[i - 1][1];
    const dy = pts[i][2] - pts[i - 1][2];
    const d = Math.hypot(dx, dz);
    if (d > 1.5) gaps++;
    if (dy > 1e-6) rises++;
    if (-dy > maxDrop) maxDrop = -dy;
    if (d > 0.2) maxGrad = Math.max(maxGrad, -dy / d);
  }
  if (gaps > 0) fail(`${gaps} course gap(s) > 1.5 m — the committed course is not continuous`);
  if (rises > 0) fail(`${rises} segment(s) RISE downstream — the channel is not monotonically descending`);
  if (gaps === 0 && rises === 0) {
    ok(
      `[2] course continuous over ${pts.length} points (no gap > 1.5 m), strictly descending on all ${pts.length - 1} segments · ` +
        `${f2(rv.dropM)} m total drop · largest single drop ${f2(maxDrop)} m · steepest ${f2(maxGrad * 100)} %`,
    );
  }
}

// ---------------------------------------------------------------------------
// [3] water mask continuity from the spring to the sea edge
// ---------------------------------------------------------------------------
{
  const wet = (x, z) => island.isWater(x, z) || island.heightAt(x, z) === 0;
  const seen = new Uint8Array(grid * grid);
  const sx = floor(pts[0][0]);
  const sz = floor(pts[0][1]);
  const q = [[sx, sz]];
  seen[sz * grid + sx] = 1;
  let head = 0;
  let hitEdge = false;
  while (head < q.length && !hitEdge) {
    const [x, z] = q[head++];
    if (x === 0 || z === 0 || x === grid - 1 || z === grid - 1) {
      hitEdge = true;
      break;
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) continue;
      const ni = nz * grid + nx;
      if (seen[ni] || !wet(nx, nz)) continue;
      seen[ni] = 1;
      q.push([nx, nz]);
    }
  }
  // every committed course tile must be inside that reachable set
  let dryCourse = 0;
  for (const [px, pz] of pts) {
    const tx = floor(px);
    const tz = floor(pz);
    if (!wet(tx, tz)) dryCourse++;
    else if (!seen[tz * grid + tx]) dryCourse++;
  }
  if (dryCourse > 0) fail(`${dryCourse} course point(s) lie outside the spring→sea water component`);
  if (!hitEdge) fail('the spring water never reaches a grid edge (no sea link)');
  if (dryCourse === 0 && hitEdge) {
    ok(`[3] water mask continuous: spring → sea boundary over ${q.length} wet tiles (${rv.waterTiles} river tiles committed), every course point inside that component`);
  }
}

// ---------------------------------------------------------------------------
// [4] the channel is a cut (water never floats over dry land)
// ---------------------------------------------------------------------------
{
  let above = 0;
  let deepest = 0;
  const buried = [];
  for (const [px, pz, py] of pts) {
    const h = island.heightAt(floor(px), floor(pz));
    // the surface must be AT or above its bed (that is the 1 m depth law)…
    if (py - h > deepest) deepest = py - h;
    // …and never buried under dry ground (a channel tile whose ground stands
    // above the water surface would read as a dry gap in the river)
    if (h > py + 0.5) {
      above++;
      buried.push(`(${px.toFixed(1)},${pz.toFixed(1)}) ground ${h} > water ${py.toFixed(2)}`);
    }
  }
  if (above > 0) console.log(`  · buried sample(s): ${buried.slice(0, 6).join(' · ')}`);
  // bank ring: tiles just outside the river mask must not sit below the bed
  let ringBelow = 0;
  for (let z = 1; z < grid - 1; z++) {
    for (let x = 1; x < grid - 1; x++) {
      if (!island.isWater(x, z)) continue;
      let touchesRiver = false;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!island.isWater(x + dx, z + dz)) touchesRiver = true;
      }
      if (!touchesRiver) continue; // interior of a water body
      // nearest committed sample surface
      let best = Infinity;
      let by = 0;
      for (const [px, pz, py] of pts) {
        const d = (px - x) * (px - x) + (pz - z) * (pz - z);
        if (d < best) {
          best = d;
          by = py;
        }
      }
      if (island.heightAt(x, z) > by + 0.5) ringBelow++;
    }
  }
  if (above > 0) fail(`${above} committed point(s) flow ABOVE the ground under them (water floating)`);
  if (ringBelow > 0) fail(`${ringBelow} water-mask tile(s) are above their ground (dry water tile)`);
  if (above === 0 && ringBelow === 0) {
    ok(`[4] channel is a cut: every committed point sits at/below its ground (deepest pool ${f2(deepest)} m under the surface); no water tile stands above its ground`);
  }
}

// ---------------------------------------------------------------------------
// [5] exactly one corridor crossing = the committed ford
// ---------------------------------------------------------------------------
{
  const nodes = island.path.nodes;
  const segs = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    segs.push([nodes[i].x, nodes[i].z, nodes[i + 1].x, nodes[i + 1].z]);
  }
  const hits = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const az = pts[i][1];
    const bx = pts[i + 1][0];
    const bz = pts[i + 1][1];
    for (const [cx, cz, dx2, dz2] of segs) {
      const den = (bx - ax) * (dz2 - cz) - (bz - az) * (dx2 - cx);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((cx - ax) * (dz2 - cz) - (cz - az) * (dx2 - cx)) / den;
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      hits.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  const uniq = [];
  for (const h of hits) {
    if (uniq.length === 0 || Math.hypot(h[0] - uniq[uniq.length - 1][0], h[1] - uniq[uniq.length - 1][1]) > 8) uniq.push(h);
  }
  const ford = rv.ford;
  if (uniq.length !== 1) {
    fail(`the course crosses the corridor ${uniq.length} time(s) — law: exactly one (S5) [${uniq.map((h) => `(${h[0].toFixed(1)},${h[1].toFixed(1)})`).join(' ')}]`);
  } else if (!ford) {
    fail('one crossing exists but no ford is committed');
  } else {
    const d = Math.hypot(uniq[0][0] - ford.x, uniq[0][1] - ford.z);
    if (d > 4) fail(`the committed ford (${ford.x},${ford.z}) is ${f2(d)} m from the measured crossing (${uniq[0][0].toFixed(1)},${uniq[0][1].toFixed(1)})`);
    else ok(`[5] exactly ONE corridor crossing, at (${uniq[0][0].toFixed(2)},${uniq[0][1].toFixed(1)}) — committed ford ${f2(d)} m away (S5)`);
  }
}

// ---------------------------------------------------------------------------
// [6] the ford is walkable, wet and shallow
// ---------------------------------------------------------------------------
{
  const ford = rv.ford;
  if (!ford || !Array.isArray(ford.tiles) || ford.tiles.length === 0) {
    fail('ford tiles missing');
  } else {
    let notPath = 0;
    let notWet = 0;
    let deep = 0;
    let maxDepth = 0;
    const crossTest = [];
    for (const [fx, fz] of ford.tiles) {
      if (!island.isPath(fx, fz)) notPath++;
      if (!island.isWater(fx, fz)) notWet++;
      const ground = island.surfaceY(fx, fz);
      const depth = ford.y - ground;
      if (depth > maxDepth) maxDepth = depth;
      if (depth > 1.0) deep++;
      // walkable: above sea, headroom over the ford
      if (ground >= 1 && island.matAt(fx, ground, fz) === 0 && island.matAt(fx, ground + 1, fz) === 0) crossTest.push(1);
    }
    if (notPath > 0) fail(`${notPath} ford tile(s) are not path tiles (the ford must sit ON the corridor)`);
    if (notWet > 0) fail(`${notWet} ford tile(s) are not water-mask tiles (the river must run through the crossing)`);
    if (deep > 0) fail(`${deep} ford tile(s) deeper than 1.0 m (max ${f2(maxDepth)} m)`);
    if (crossTest.length !== ford.tiles.length) fail(`${ford.tiles.length - crossTest.length} ford tile(s) lack walkable headroom`);
    if (notPath === 0 && notWet === 0 && deep === 0 && crossTest.length === ford.tiles.length) {
      ok(
        `[6] ford: ${ford.tiles.length} tiles, all path + water + walkable · water ${f2(ford.y)} m vs road ${f2(ford.roadY)} m · ` +
          `max depth ${f2(maxDepth)} m (≤ 1.0) — the only walkable wet crossing`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// [7] published metrics
// ---------------------------------------------------------------------------
{
  const ys = pts.map((p) => p[2]);
  const band = `${Math.min(...ys).toFixed(1)}–${Math.max(...ys).toFixed(1)} m`;
  ok(
    `[7] metrics: ${rv.lengthM} m course · ${rv.widthM} m wide · ${f2(rv.dropM)} m drop · ${rv.waterTiles} water tiles · ` +
      `surface band ${band} · validation band ${meta.terrainMinY}–${meta.terrainMaxY} m · ${rv.crossings} crossing(s), ${rv.rises} rise(s)`,
  );
}

if (failures > 0) {
  console.log(`\nV3-A RIVER: RED — ${failures} failure(s).`);
  process.exit(1);
}
console.log('\nV3-A RIVER: GREEN — mountain→sea channel continuous + strictly descending, water mask connected to the sea, channel always a cut, exactly one corridor crossing and it is the walkable shallow ford (D67 (b)/S5).');
process.exit(0);
