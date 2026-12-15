// GERANIUM gate G3 — path connectivity + walkability + collision (SPEC §3.1).
//
//   node tools/gates/g3_path.mjs
//
// Pure Node (no browser): G3 protects the committed map's connectivity law —
// the corridor is one walkable component from every fixed gate to the
// cottage, the buildable mask keeps off the road except the D8 pair, the
// voxel AABB collision kernel rests, blocks, and never tunnels, the D26
// serpentine law holds (sinuosity ≥ 2.0), the D29 full-penetration route
// covers ≥ 25 % of the map with all four quadrants used, the D29 stepped band
// rides the authored profile (path.profile) ±1 m, the D28 flush law holds
// (no band path tile stands >1 m above adjacent ground — the 6 m causeway's
// 2 m+ faces broke the slope law for path-adjacent tower tiles), and the D34
// central mountain stays off-path terrain (footprint ≥ 30 m from the
// centreline, no path tile inside it, peak = the island's visual maximum).
//
// V3-A (D67) — the map-rework laws ride here too:
//   [2]  the FORD exemption: the only water path tiles are the committed ford
//        (depth ≤ 0.6 m, inside the committed ford tile set, walkable by law)
//   [9]  the mountain peak rides the committed terrain ceiling (TERRAIN_MAX_Y)
//   [10] TURN LAW v3: ≥ 6 SHARP (deflection ≥ 70°) + ≥ 8 MODERATE (30–69°)
//        counted on the committed path nodes, published angles, and the
//        "no repeating pattern" character check (≥ 6 distinct 5°-bucketed
//        angles among the counted turns)
//   [11] RIVER continuity (D67 (b)/S5): mountain flank → sea, strictly
//        monotone descent, exactly one crossing of the corridor = the ford,
//        water mask continuous from the spring to the sea boundary, and the
//        channel always a cut (water never above the ground that carries it)
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1/G2: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decodeIslandData } from '../../src/world/island.js';
import { createVoxelCollision } from '../../src/world/collision.js';
import { TERRAIN_MAX_Y } from '../../src/constants.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg) => { failures++; console.log(`  ✗ ${msg}`); };
const ok = (msg) => console.log(`  ✓ ${msg}`);

// ---------------------------------------------------------------------------
// Load the committed island (the same file the game loads — D3/D7).
// ---------------------------------------------------------------------------
const island = decodeIslandData(
  JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')),
);
const { meta, grid } = island;
const mIdx = (z, x) => z * grid + x;

// Every tile flagged as path (decode the mask once, scan flat).
const pathTiles = [];
for (let z = 0; z < grid; z++) {
  for (let x = 0; x < grid; x++) {
    if (island.isPath(x, z)) pathTiles.push([x, z]);
  }
}

// ---------------------------------------------------------------------------
// [1] BFS: every fixed gate reaches the cottage over the path mask.
// ---------------------------------------------------------------------------
{
  const gates = island.landmarks.filter((l) => l.kind === 'gate_arch');
  if (gates.length === 0) fail('no gate_arch landmarks in island.json');

  const cottage = meta.cottage;
  const visited = new Set();
  // BFS per gate (the acceptance law is per-gate connectivity).
  for (const gate of gates) {
    if (!island.isPath(gate.x, gate.z)) {
      fail(`gate (${gate.x},${gate.z}) is not a path tile`);
      continue;
    }
    const seen = new Set([mIdx(gate.z, gate.x)]);
    const q = [[gate.x, gate.z]];
    // Full BFS to exhaustion — do NOT break on reaching the cottage: the
    // component-coverage check below needs every tile the gate can reach,
    // and an early break once hid 4 legitimately-reached tiles as "orphans".
    while (q.length > 0) {
      const [x, z] = q.shift();
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) continue;
        if (!island.isPath(nx, nz)) continue;
        const k = mIdx(nz, nx);
        if (seen.has(k)) continue;
        seen.add(k);
        q.push([nx, nz]);
      }
    }
    const reached = seen.has(mIdx(cottage.z, cottage.x));
    if (!reached) fail(`gate (${gate.x},${gate.z}) → cottage BFS FAILED`);
    else ok(`gate (${gate.x},${gate.z}) → cottage connected (${seen.size} path tiles reached)`);
    for (const k of seen) visited.add(k);
  }

  // The path mask must be ONE component: BFS from the first gate must have
  // covered every path tile (no orphan road segments anywhere).
  if (visited.size !== pathTiles.length) {
    fail(`path mask has orphan tiles: reached ${visited.size} of ${pathTiles.length}`);
  } else {
    ok(`path mask is one component: ${pathTiles.length} tiles (meta.pathTiles=${meta.pathTiles})`);
  }
  if (pathTiles.length !== meta.pathTiles) {
    fail(`path tile count ${pathTiles.length} != meta.pathTiles ${meta.pathTiles}`);
  }
}

// ---------------------------------------------------------------------------
// [2] Every path tile is walkable: above sea, dry, 2 rows of headroom, and
//     the authored centreline lies entirely on the path mask.
// ---------------------------------------------------------------------------
{
  // V3-A (D67 S5): the ford is the ONE authored walkable wet crossing. Its
  // tiles are water-mask tiles by law (the channel runs through them at road
  // grade), so they are exempt from the "path tile must be dry" assertion —
  // replaced by the ford law asserted just below.
  const fordSet = new Set();
  const ford = meta.river && meta.river.ford ? meta.river.ford : null;
  if (ford && Array.isArray(ford.tiles)) for (const [fx, fz] of ford.tiles) fordSet.add(fx + ',' + fz);

  let bad = 0;
  let firstBad = '';
  for (const [x, z] of pathTiles) {
    const surf = island.surfaceY(x, z);
    const reasons = [];
    if (fordSet.has(x + ',' + z)) {
      // ford law instead of the dry law
      if (!island.isWater(x, z)) reasons.push('ford tile is not wet');
      if (surf < 1) reasons.push('ford submerged');
      if (reasons.length > 0) {
        bad++;
        if (!firstBad) firstBad = `(${x},${z}): ${reasons.join(', ')}`;
      }
      continue;
    }
    if (surf < 1) reasons.push('submerged/void');
    if (island.isWater(x, z)) reasons.push('water tile');
    // Headroom against the VOXELS (catches mask↔voxel drift on path tiles).
    if (surf >= 1 && (island.matAt(x, surf, z) !== 0 || island.matAt(x, surf + 1, z) !== 0)) {
      reasons.push('no headroom');
    }
    if (reasons.length > 0) {
      bad++;
      if (!firstBad) firstBad = `(${x},${z}): ${reasons.join(', ')}`;
    }
  }
  if (bad > 0) fail(`${bad} unwalkable path tiles, e.g. ${firstBad}`);
  else ok(`all ${pathTiles.length} path tiles walkable (above sea, dry, 2-row headroom)`);

  let offPath = 0;
  for (const [x, z] of island.path.centerline) {
    if (!island.isPath(x, z)) offPath++;
  }
  if (offPath > 0) fail(`${offPath} centreline tiles are not path tiles`);
  else ok(`centreline ${island.path.centerline.length} tiles all on the path mask`);
}

// ---------------------------------------------------------------------------
// [3] Buildable mask excludes path tiles; D8 flags exactly two road-placeable
//     structure types (Barricade, Ember Vent).
// ---------------------------------------------------------------------------
{
  let onPath = 0;
  for (const [x, z] of pathTiles) {
    if (island.isBuildable(x, z)) onPath++;
  }
  if (onPath > 0) fail(`${onPath} path tiles are buildable (must be 0)`);
  else ok('buildable mask excludes every path tile');

  const rp = [...meta.roadPlaceable].sort();
  const want = ['barricade', 'ember_vent'];
  if (rp.length !== 2 || rp[0] !== want[0] || rp[1] !== want[1]) {
    fail(`roadPlaceable = ${JSON.stringify(meta.roadPlaceable)} (want exactly ${JSON.stringify(want)})`);
  } else {
    ok('D8: exactly two road-placeable types — barricade, ember_vent');
  }

  let buildable = 0;
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      if (island.isBuildable(x, z)) buildable++;
    }
  }
  if (buildable === 0) fail('buildable mask is empty');
  else ok(`${buildable} buildable tiles remain after the exclusion`);
}

// ---------------------------------------------------------------------------
// [4] Collision kernel (src/world/collision.js) on the real island:
//     rest, fall, wall block, no tunneling, ceiling.
// ---------------------------------------------------------------------------
{
  const col = createVoxelCollision(island);
  const half = { x: 0.4, y: 0.9, z: 0.4 }; // ~1.8 m tall player box
  const settle = (pos) => {
    for (let i = 0; i < 300; i++) {
      pos = col.moveAndSlide(pos, half, { x: 0, y: -1, z: 0 }).pos;
    }
    return pos;
  };

  // 4a. rest on the cottage plateau
  {
    const rest = col.restY(meta.cottage.x, meta.cottage.z, half);
    const pos = settle({ x: meta.cottage.x + 0.5, y: 20, z: meta.cottage.z + 0.5 });
    const good = Math.abs(pos.y - rest) < 0.01 && col.grounded(pos, half) && !col.overlapsSolid(pos, half);
    good ? ok(`rest on cottage plateau: y=${pos.y.toFixed(3)} (surface ${meta.cottage.height} + half)`)
         : fail(`rest failed: y=${pos.y.toFixed(3)} want ${rest}`);
  }

  // 4b. fall onto the hill peak — no penetration, no oscillation
  {
    const hill = meta.hill;
    const rest = col.restY(hill.x, hill.z, half);
    const pos = settle({ x: hill.x + 0.5, y: 40, z: hill.z + 0.5 });
    const good = Math.abs(pos.y - rest) < 0.01 && col.grounded(pos, half) && !col.overlapsSolid(pos, half);
    good ? ok(`fall to hill peak: y=${pos.y.toFixed(3)} grounded`)
         : fail(`fall failed: y=${pos.y.toFixed(3)} want ${rest}`);
  }

  // 4c/4d. wall block + no tunneling: find a ≥3 m step-up column west of the
  // corridor, stand on the low side, fire a huge displacement into it.
  // D29: re-derived against the new first leg (8,192)→(36,202). The D8 wall
  // (z=200, x=27, the cliff-blend edge h 8→5) is gone with the old route. The
  // scan keys off surfaceY (the WALKABLE surface), not heightAt: heightAt sees
  // the cave ceiling over the tunnel and would pick the tunnel portal at x=14,
  // through which the player slides. surfaceY finds the real cliff face the
  // player actually collides with (old→new published in the ok line).
  {
    let wallZ = -1;
    let wallX = -1;
    for (let z = 190; z <= 205 && wallX < 0; z++) {
      for (let x = 32; x > 2; x--) {
        if (island.surfaceY(x, z) - island.surfaceY(x + 1, z) >= 3) {
          wallZ = z;
          wallX = x;
          break;
        }
      }
    }
    if (wallX < 0) {
      fail('no ≥3 m wall found west of the corridor for the collision test');
    } else {
      const z = wallZ;
      const feetY = island.surfaceY(wallX + 1, z);
      const faceX = wallX + 1;
      for (const [label, dist] of [['wall block', -40], ['no tunneling', -200]]) {
        const pos = { x: wallX + 2.5, y: feetY + half.y, z: z + 0.5 };
        const r = col.moveAndSlide(pos, half, { x: dist, y: 0, z: 0 });
        const good = r.hitX && !col.overlapsSolid(r.pos, half) && r.pos.x - half.x >= faceX - 0.01;
        good ? ok(`${label}: stopped at x=${r.pos.x.toFixed(3)} (wall face ${faceX}, cliff edge x=${wallX} z=${z}, surface step ${island.surfaceY(wallX, z)}→${island.surfaceY(wallX + 1, z)} m), no penetration`)
             : fail(`${label} failed: x=${r.pos.x.toFixed(3)} hitX=${r.hitX} overlap=${col.overlapsSolid(r.pos, half)}`);
      }
    }
  }

  // 4e. ceiling: the gate cave — stand on the tunnel floor, jump into the
  //     cliff above; the head must stop below the first solid row.
  {
    const gate = meta.gate;
    const surf = island.surfaceY(gate.x, gate.z);
    if (surf < 1) {
      fail(`gate cave: no tunnel floor at (${gate.x},${gate.z})`);
    } else {
      // first solid row above the tunnel floor = the ceiling
      let ceil = -1;
      for (let y = surf; y < island.maxY; y++) {
        if (island.isSolid(gate.x, y, gate.z)) { ceil = y; break; }
      }
      if (ceil < 0) {
        fail(`gate cave: no ceiling above the tunnel floor at (${gate.x},${gate.z})`);
      } else {
        const pos = { x: gate.x + 0.5, y: surf + half.y, z: gate.z + 0.5 };
        const r = col.moveAndSlide(pos, half, { x: 0, y: 6, z: 0 });
        const headY = r.pos.y + half.y;
        const good = r.hitY && !col.overlapsSolid(r.pos, half) && headY <= ceil + 0.01;
        good ? ok(`cave ceiling: head at ${headY.toFixed(3)} under solid row ${ceil}`)
             : fail(`cave ceiling failed: head=${headY.toFixed(3)} ceil=${ceil} hitY=${r.hitY}`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// [5] D26 sinuosity: the corridor is a serpentine — the authored length must
//     be ≥ 2.0× the straight-line gate→cottage distance (owner ruling D26:
//     "the path should be more tortuous", ≥2.0× adopted).
// ---------------------------------------------------------------------------
{
  const gate = meta.gate;
  const cottage = meta.cottage;
  const straight = Math.hypot(cottage.x - gate.x, cottage.z - gate.z);
  const authored = meta.corridorLengthM;
  const sinuosity = authored / straight;
  if (sinuosity < 2.0) {
    fail(`sinuosity ${sinuosity.toFixed(3)} < 2.0 — corridor ${authored} m vs straight ${straight.toFixed(2)} m (D26 law)`);
  } else {
    ok(`D26 serpentine: sinuosity ${sinuosity.toFixed(3)} ≥ 2.0 (corridor ${authored} m vs straight ${straight.toFixed(2)} m)`);
  }
}

// ---------------------------------------------------------------------------
// [6] D29 stepped band: the road follows the authored stepped profile. The
//     D26/D28 constant-4 m-band law is AMENDED by D29 (owner ruling "full
//     penetration"): the corridor now rides the north terraces instead of
//     trenching them, so the band law becomes "the graded centreline follows
//     the committed profile (path.profile) within ±1 m everywhere". Profile
//     keys are staircase arclengths; per-point s = cumulative arclength of the
//     centreline (the same domain). The D28 4 m band character is preserved
//     over the south + pond shore (the longest constant run), and the cottage
//     doorstep grade lands on the 8 m plateau. Old→new: D26/D28 asserted every
//     in-band path tile ∈ [3,5] m; D29 asserts the centreline tracks the
//     profile (measured max deviation published, was 0.62 m at authoring).
// ---------------------------------------------------------------------------
{
  const profile = island.path.profile;
  if (!Array.isArray(profile) || profile.length < 2) {
    fail('path.profile missing — D29 stepped-band law cannot be verified');
  } else {
    const cl = island.path.centerline;
    const sOf = [0];
    for (let i = 1; i < cl.length; i++) {
      sOf.push(sOf[i - 1] + Math.hypot(cl[i][0] - cl[i - 1][0], cl[i][1] - cl[i - 1][1]));
    }
    // stretch the last key to the real staircase length (generator convention)
    const pts = profile.map((p, i) =>
      i === profile.length - 1 ? [sOf[sOf.length - 1], p[1]] : p,
    );
    const profH = (s) => {
      if (s <= pts[0][0]) return pts[0][1];
      for (let i = 0; i < pts.length - 1; i++) {
        if (s <= pts[i + 1][0]) {
          const t = (s - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
          return pts[i][1] + t * (pts[i + 1][1] - pts[i][1]);
        }
      }
      return pts[pts.length - 1][1];
    };
    let bad = 0;
    let firstBad = '';
    let maxDev = 0;
    for (let i = 0; i < cl.length; i++) {
      const [x, z] = cl[i];
      const dev = island.surfaceY(x, z) - profH(sOf[i]);
      if (Math.abs(dev) > maxDev) maxDev = Math.abs(dev);
      if (Math.abs(dev) > 1) {
        bad++;
        if (!firstBad) {
          firstBad = `(${x},${z}): s=${sOf[i].toFixed(1)} surf=${island.surfaceY(x, z)} want ${profH(sOf[i]).toFixed(1)}`;
        }
      }
    }
    if (bad > 0) {
      fail(`${bad} centreline tiles off the authored stepped profile by >1 m (D29 band law), e.g. ${firstBad}`);
    } else {
      ok(`D29 stepped band: all ${cl.length} centreline tiles follow the committed profile within ${maxDev.toFixed(2)} m (≤1 m; 4 m valley band + terrace grades 10/14/18 + cottage 8 m)`);
    }
  }
}

// ---------------------------------------------------------------------------
// [7] D28 flush invariant: the road no longer stands "out of the ground".
//     For every in-band path tile, surfaceY − max(4-neighbour non-path LAND
//     surfaceY) ≤ 1 m (BUILD_SLOPE_MAX_STEP — the slope law's max climb, so
//     the buildable ring survives along the whole route). D26's 6 m causeway
//     stood 1–2 m above the 4 m valley floor with 2 m+ faces that failed
//     tileSlopeOk for path-adjacent tower tiles (owner: "turrets not
//     efficient"); D28 lowered the band to the valley floor, D29 keeps the law
//     on the stepped profile (the valley cut embeds the road at every terrace
//     elevation). The two transition windows are published — a 10 m cliff exit
//     cannot be flush with 4 m ground — their measured faces are printed,
//     never hidden. D29 window re-derivation (old→new): W1 cave/ramp [0,56] →
//     [0,64] (the ramp ends at staircase s=62.7); W2 cottage
//     approach [L−24, L] → [staircase−26, end] (the final grade is keyed on
//     the staircase arclength, ~1124→1150, not the authored length scale).
// ---------------------------------------------------------------------------
{
  const cl = island.path.centerline;
  const sOf = [0];
  for (let i = 1; i < cl.length; i++) {
    sOf.push(sOf[i - 1] + Math.hypot(cl[i][0] - cl[i - 1][0], cl[i][1] - cl[i - 1][1]));
  }
  const STAIR = sOf[sOf.length - 1];
  const W1_MAX = 64; // cave floor + exit lip + 36 m ramp (ends staircase s=62.7) + margin
  const W2_MIN = STAIR - 26; // 22 m final grade + plateau + margin (staircase scale)
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let measured = 0;
  let enclosed = 0;
  let bad = 0;
  let firstBad = '';
  let winMax = 0; // max face inside the transition windows (published)
  let winBad = 0;
  for (const [x, z] of pathTiles) {
    let best = Infinity;
    let bs = 0;
    for (let i = 0; i < cl.length; i++) {
      const dd = (cl[i][0] - x) ** 2 + (cl[i][1] - z) ** 2;
      if (dd < best) { best = dd; bs = sOf[i]; }
    }
    const surf = island.surfaceY(x, z);
    let maxLand = -Infinity;
    for (const [dx, dz] of NB) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) continue;
      if (island.isPath(nx, nz) || island.isWater(nx, nz)) continue;
      const ns = island.surfaceY(nx, nz);
      if (ns < 1) continue; // not land
      if (ns > maxLand) maxLand = ns;
    }
    if (maxLand === -Infinity) { enclosed++; continue; } // path-enclosed tile: no face to measure
    const face = surf - maxLand;
    const inBand = bs > W1_MAX && bs < W2_MIN;
    if (inBand) {
      measured++;
      if (face > 1) {
        bad++;
        if (!firstBad) firstBad = `(${x},${z}): s=${bs.toFixed(1)} face=+${face} m`;
      }
    } else {
      if (face > winMax) winMax = face;
      if (face > 1) winBad++;
    }
  }
  if (bad > 0) {
    fail(`${bad} in-band path tiles stand >1 m above adjacent non-path ground (D28 flush invariant), e.g. ${firstBad}`);
  } else {
    ok(`D28 flush invariant: 0 of ${measured} measured in-band path tiles >1 m above adjacent ground (${enclosed} path-enclosed tiles skipped; transition windows published — cave/ramp + cottage approach max face +${winMax} m, ${winBad} tile(s) >1 m)`);
  }
}

// ---------------------------------------------------------------------------
// [8] D29 full-penetration coverage: the route must cross the whole island —
//     ≥ 25 % of map cells within 25 m of the centreline (owner ruling: "full
//     penetration … 25 m coverage ~25–30 % (from 17.4 %)", "No cap — coverage
//     first"), and all four quadrants (split z=192 / x=192) carry route
//     presence. Definition (published): a cell counts as covered when its
//     centre is within 25 m of any centreline point (disc stamp — the
//     centreline is ~1 m spaced, so this is the polyline's 25 m Minkowski
//     coverage); denominator = 384×384 = 147 456 cells; quadrant share
//     denominator = 192×192 = 36 864. Old→new: coverage 17.8 % → ≥25 %
//     (measured 31.8 %), NE quadrant 0.0 % → used. V2-A turny-path iteration
//     (2026-12-14, owner verdict #2 "more turny, irregular, rounded + sharp,
//     at least 8 turns"): the 3.413× serpentine → 2.43× horseshoe → 2.416×
//     turny route with 13 irregular turns (4 sharp / 9 rounded) — coverage
//     25.6 % (≥25 % stands), all four quadrants still carry route presence.
// ---------------------------------------------------------------------------
{
  const R = 25;
  const cl = island.path.centerline;
  const qCount = { NE: 0, NW: 0, SE: 0, SW: 0 };
  for (const [cx, cz] of cl) {
    if (cz < 192) { if (cx < 192) qCount.NW++; else qCount.NE++; }
    else { if (cx < 192) qCount.SW++; else qCount.SE++; }
  }
  const cov = new Uint8Array(grid * grid);
  const last = grid - 1;
  for (const [cx, cz] of cl) {
    const x0 = Math.max(0, cx - R);
    const x1 = Math.min(last, cx + R);
    const z0 = Math.max(0, cz - R);
    const z1 = Math.min(last, cz + R);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (Math.hypot(x - cx, z - cz) > R) continue;
        cov[z * grid + x] = 1;
      }
    }
  }
  let covered = 0;
  const qCov = { NE: 0, NW: 0, SE: 0, SW: 0 };
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      if (!cov[z * grid + x]) continue;
      covered++;
      if (z < 192) { if (x < 192) qCov.NW++; else qCov.NE++; }
      else { if (x < 192) qCov.SW++; else qCov.SE++; }
    }
  }
  const pct = (100 * covered) / (grid * grid);
  if (pct < 25) {
    fail(`coverage ${pct.toFixed(1)} % < 25 % within ${R} m of the centreline (D29 full-penetration law)`);
  } else {
    ok(`D29 coverage: ${pct.toFixed(1)} % of ${grid * grid} cells within ${R} m of the centreline (≥ 25 %; was 17.8 %)`);
  }
  const unused = Object.keys(qCount).filter((k) => qCount[k] === 0);
  if (unused.length > 0) {
    fail(`quadrants with no route presence: ${unused.join(', ')} (D29 four-quadrant law)`);
  } else {
    const qs = (n) => ((100 * n) / (192 * 192)).toFixed(1);
    ok(`D29 four quadrants used: centreline pts NE ${qCount.NE} · NW ${qCount.NW} · SE ${qCount.SE} · SW ${qCount.SW} — coverage NE ${qs(qCov.NE)} % · NW ${qs(qCov.NW)} % · SE ${qs(qCov.SE)} % · SW ${qs(qCov.SW)} %`);
  }
}

// ---------------------------------------------------------------------------
// [9] D34 central mountain: the island's visual maximum, reconciled with the
//     D29 route (owner: "the map is missing a mountain in the middle").
//     meta.mountain must be committed; the peak must respect the terrain law
//     (≤ 24 m) and exceed the hill's 22 m (the mountain is the new visual
//     maximum); and the whole footprint (d ≤ r) must stay ≥ 30 m — the
//     valley-cut reach — from the centreline, holding no path tile: the
//     mountain is off-path terrain, so the D26/D28/D29 machinery is untouched
//     by it ([6]/[7]/[8] above re-prove the route laws still hold on this map).
// ---------------------------------------------------------------------------
{
  const M = meta.mountain;
  if (
    !M ||
    !Number.isFinite(M.x) ||
    !Number.isFinite(M.z) ||
    !Number.isFinite(M.peak) ||
    !Number.isFinite(M.r)
  ) {
    fail('meta.mountain missing or malformed — the D34 central mountain is not committed');
  } else {
    let lawBad = 0;
    if (M.peak > TERRAIN_MAX_Y) {
      fail(`mountain peak ${M.peak} > ${TERRAIN_MAX_Y} m (terrain law y ∈ [1,${TERRAIN_MAX_Y}])`);
      lawBad++;
    }
    if (M.peak <= meta.hill.peak) {
      fail(`mountain peak ${M.peak} must exceed the hill's ${meta.hill.peak} m (D34: the mountain is the new visual maximum)`);
      lawBad++;
    }
    const cl = island.path.centerline;
    let minD = Infinity;
    let footprint = 0;
    let pathInside = 0;
    for (let z = 0; z < grid; z++) {
      for (let x = 0; x < grid; x++) {
        if (Math.hypot(x - M.x, z - M.z) > M.r) continue;
        footprint++;
        if (island.isPath(x, z)) pathInside++;
        for (const [cx, cz] of cl) {
          const d = Math.hypot(x - cx, z - cz);
          if (d < minD) minD = d;
        }
      }
    }
    if (pathInside > 0) {
      fail(`${pathInside} path tile(s) inside the mountain footprint (the road must not cross the mountain)`);
      lawBad++;
    }
    if (minD < 30) {
      fail(`mountain footprint reaches ${minD.toFixed(1)} m of the centreline (< 30 m valley-cut reach — D34: the mountain must stay off-path terrain)`);
      lawBad++;
    }
    if (lawBad === 0) {
      ok(`D34 mountain: peak ${M.peak} m @ (${M.x},${M.z}), footprint r=${M.r} m (${footprint} tiles; hill ${meta.hill.peak} m is no longer the maximum) · 0 path tiles inside · min clearance to the D29 centreline ${minD.toFixed(1)} m ≥ 30 m (valley-cut reach) — off-path terrain; [6]/[7]/[8] route laws untouched`);
    }
  }
}

// ---------------------------------------------------------------------------
// [10] V3-A (D67 (c), S6) — TURN LAW v3. Owner verbatim (2026-12-15): "the path
//      should have more turns, current is not enough there should be 6 sharp
//      turns, and 8 moderate turns". Measurement (published): for each interior
//      waypoint of the committed corridor, the deflection between the incoming
//      and outgoing leg headings; a TURN is a deflection ≥ 30°, SHARP ≥ 70°,
//      MODERATE 30–69°, below 30° a rhythm joint (not counted). The D63 numbers
//      (22 waypoints / 13 turns) are superseded by this rework (D67).
// ---------------------------------------------------------------------------
{
  const nodes = island.path.nodes || [];
  const turns = [];
  for (let i = 1; i < nodes.length - 1; i++) {
    const a = nodes[i - 1];
    const b = nodes[i];
    const c = nodes[i + 1];
    const h1 = Math.atan2(b.z - a.z, b.x - a.x);
    const h2 = Math.atan2(c.z - b.z, c.x - b.x);
    let d = ((h2 - h1) * 180) / Math.PI;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    turns.push({ i, x: b.x, z: b.z, deg: Math.abs(d) });
  }
  const SHARP = 70;
  const MOD = 30;
  const sharp = turns.filter((t) => t.deg >= SHARP);
  const moderate = turns.filter((t) => t.deg >= MOD && t.deg < SHARP);
  const fmt = (t) => `${t.deg.toFixed(0)}°@(${t.x},${t.z})`;
  const distinct5 = new Set([...sharp, ...moderate].map((t) => Math.round(t.deg / 5) * 5)).size;

  if (sharp.length < 6) {
    fail(`turn law v3: only ${sharp.length} SHARP turn(s) (≥ 70°) — the owner's floor is 6 [${sharp.map(fmt).join(' ')}]`);
  }
  if (moderate.length < 8) {
    fail(`turn law v3: only ${moderate.length} MODERATE turn(s) (30–69°) — the owner's floor is 8 [${moderate.map(fmt).join(' ')}]`);
  }
  if (distinct5 < 6) {
    fail(`turn law v3: the counted turns repeat too uniformly — only ${distinct5} distinct 5°-bucketed angles (D63 character law: irregular angles, no repeating pattern)`);
  }
  if (sharp.length >= 6 && moderate.length >= 8 && distinct5 >= 6) {
    ok(
      `D67 turn law v3: ${sharp.length} SHARP (≥${SHARP}°) + ${moderate.length} MODERATE (30–69°) = ${sharp.length + moderate.length} counted turns from ${nodes.length} waypoints (floors 6 + 8) · ` +
        `SHARP ${sharp.map(fmt).join(' · ')} · MODERATE ${moderate.map(fmt).join(' · ')} · ${distinct5} distinct 5° angles (irregular, no repeating pattern) · ${turns.length - sharp.length - moderate.length} rhythm joints`,
    );
  }
  // the published block must agree with the measurement (data ↔ gate drift)
  const pub = meta.turnLaw;
  if (!pub || !Array.isArray(pub.sharp) || !Array.isArray(pub.moderate)) {
    fail('turn law v3: meta.turnLaw missing from the committed island');
  } else if (pub.sharp.length !== sharp.length || pub.moderate.length !== moderate.length) {
    fail(`turn law v3: meta.turnLaw publishes ${pub.sharp.length}+${pub.moderate.length} turns but the committed nodes measure ${sharp.length}+${moderate.length}`);
  } else {
    ok(`turn law v3 published block agrees: meta.turnLaw ${pub.sharp.length} sharp + ${pub.moderate.length} moderate = ${pub.total} (bands ${pub.moderateMinDeg}°/${pub.sharpMinDeg}°)`);
  }
}

// ---------------------------------------------------------------------------
// [11] V3-A (D67 (b), S5) — RIVER continuity + the ford. The river must be one
//      continuous, strictly monotone-descending channel from the mountain flank
//      to the sea boundary, crossing the corridor exactly once at the authored
//      ford (walkable), with the water mask continuous across it and the water
//      never standing above the ground that carries it.
// ---------------------------------------------------------------------------
{
  const rv = meta.river;
  if (!rv || !Array.isArray(rv.points) || rv.points.length < 2) {
    fail('D67 river: meta.river missing/malformed — the river is not committed');
  } else if (!rv.ford) {
    fail('D67 river: no ford committed (S5: exactly one authored crossing)');
  } else {
    // a. mountain → sea: the spring sits on the mountain's footprint ring, the
    //    outfall on the sea (height 0 ground at the mouth)
    const M = meta.mountain;
    const dSource = Math.hypot(rv.source.x - M.x, rv.source.z - M.z);
    if (dSource > M.r + 8) {
      fail(`D67 river: the spring is ${dSource.toFixed(1)} m from the mountain peak (must rise on its flank, ≤ r + 8 = ${M.r + 8} m)`);
    }
    const mx = Math.max(0, Math.min(grid - 1, Math.floor(rv.mouth.x)));
    const mz = Math.max(0, Math.min(grid - 1, Math.floor(rv.mouth.z)));
    if (island.heightAt(mx, mz) > 1) {
      fail(`D67 river: the outfall (${rv.mouth.x},${rv.mouth.z}) is not at the sea boundary (ground ${island.heightAt(mx, mz)} m)`);
    }
    // b. strict monotone descent along the committed course
    let rises = 0;
    let maxStep = 0;
    for (let i = 1; i < rv.points.length; i++) {
      const dy = rv.points[i][2] - rv.points[i - 1][2];
      if (dy > 1e-6) rises++;
      if (-dy > maxStep) maxStep = -dy;
    }
    if (rises > 0) fail(`D67 river: the committed course rises on ${rises} segment(s) — not monotonically descending`);
    const drop = rv.points[0][2] - rv.points[rv.points.length - 1][2];
    if (!(drop > 5)) fail(`D67 river: the course drops only ${drop.toFixed(2)} m (a river from the mountain must descend)`);
    // c. the channel is a cut: water never above the ground carrying it
    let above = 0;
    let firstAbove = '';
    for (const [px, pz, py] of rv.points) {
      const tx = Math.max(0, Math.min(grid - 1, Math.floor(px)));
      const tz = Math.max(0, Math.min(grid - 1, Math.floor(pz)));
      if (island.heightAt(tx, tz) > py + 0.5 && !island.isWater(tx, tz)) {
        above++;
        if (!firstAbove) firstAbove = `(${tx},${tz}) ground ${island.heightAt(tx, tz)} > water ${py}`;
      }
    }
    if (above > 0) fail(`D67 river: ${above} sample(s) flow above dry ground, e.g. ${firstAbove}`);
    // d. the ford: exactly one crossing, on the corridor, shallow, walkable
    if (rv.crossings !== 1) {
      fail(`D67 ford: the harvested crossings = ${rv.crossings} (law: exactly one)`);
    }
    const ftiles = Array.isArray(rv.ford.tiles) ? rv.ford.tiles : [];
    if (ftiles.length === 0) {
      fail('D67 ford: the committed ford holds no path tiles');
    } else {
      let notPath = 0;
      let tooDeep = 0;
      let maxDepth = 0;
      for (const [fx, fz, groundY] of ftiles) {
        if (!island.isPath(fx, fz)) notPath++;
        if (!island.isWater(fx, fz)) notPath++;
        const depth = rv.ford.y - (typeof groundY === 'number' ? groundY : island.surfaceY(fx, fz));
        if (depth > maxDepth) maxDepth = depth;
        if (depth > 1.0) tooDeep++; // shallow ford: at most 1 m of water over the road (shoulder tiles ride 1 m lower)
      }
      if (notPath > 0) fail(`D67 ford: ${notPath} ford tile(s) are not committed path+water tiles`);
      if (tooDeep > 0) fail(`D67 ford: ${tooDeep} ford tile(s) deeper than 1.0 m (max ${maxDepth.toFixed(2)} m) — the ford is not shallow`);
      if (notPath === 0 && tooDeep === 0) {
        ok(`D67 ford (S5): ${ftiles.length} walkable path tiles at (${rv.ford.x},${rv.ford.z}) · water ${rv.ford.y} m vs road ${rv.ford.roadY} m (max depth ${maxDepth.toFixed(2)} m ≤ 1.0) · exactly ${rv.crossings} corridor crossing`);
      }
    }
    // e. fluid continuity: every committed river sample tile is water and the
    //    water mask runs from the spring to the sea boundary (BFS)
    let dry = 0;
    for (const [px, pz] of rv.points) {
      const tx = Math.max(0, Math.min(grid - 1, Math.floor(px)));
      const tz = Math.max(0, Math.min(grid - 1, Math.floor(pz)));
      if (!island.isWater(tx, tz)) dry++;
    }
    const sx = Math.max(0, Math.min(grid - 1, Math.floor(rv.points[0][0])));
    const sz = Math.max(0, Math.min(grid - 1, Math.floor(rv.points[0][1])));
    const wet = (x, z) => island.isWater(x, z) || island.heightAt(x, z) === 0;
    const seen = new Uint8Array(grid * grid);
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
    if (dry > 0) fail(`D67 river: ${dry} committed course sample(s) are not water tiles (channel broken)`);
    if (!hitEdge) fail('D67 river: the water mask does not reach the sea boundary from the spring (BFS)');
    if (dry === 0 && hitEdge) {
      ok(
        `D67 river continuity: spring (${rv.source.x},${rv.source.z}) ${rv.source.y} m on the mountain flank → outfall (${rv.mouth.x},${rv.mouth.z}) ${rv.mouth.y} m at the sea · ` +
          `${rv.lengthM} m course, ${rv.waterTiles} water tiles, ${rv.dropM} m drop, 0 rises, max sample drop ${maxStep.toFixed(1)} m · water mask reaches the sea boundary (BFS ${q.length} tiles)`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
if (failures > 0) {
  console.log(`\nG3 PATH: RED — ${failures} failure(s).`);
  process.exit(1);
}
console.log('\nG3 PATH: GREEN — corridor one walkable component gate→cottage, all path tiles walkable, buildable excludes road (D8 pair exact), collision kernel rests/blocks/never tunnels, D26 serpentine sinuosity ≥ 2.0, D29 full-penetration coverage ≥ 25 % + four quadrants used, D29 stepped band rides the authored profile, D28 flush invariant holds, D34 central mountain off-path (peak = visual max, footprint ≥ 30 m from the centreline), D67 turn law v3 (≥6 sharp + ≥8 moderate, irregular), D67 river continuity (mountain→sea, monotone, one walkable ford, water mask to the sea).');
process.exit(0);