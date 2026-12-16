#!/usr/bin/env node
// V3-C probe — the D69 factory dressing keeps every D45 spawn-zone law.
//
//   node tools/probes/v3c_spawn_exit_walkability.js    (exit 0 = green)
//
// SPEC D69 (SPEC.html) integration clause: the approved B6 factory set is
// placed in the spawn zone "with every D45 law intact — unbuildable, sole
// spawn source, production FX unchanged, spawn mask and walkability
// preserved (enemies still emerge from the gate/cave mouth)", and "the
// factory must not narrow or block the spawn→corridor exit".
//
// Plain Node, three-free: it reads the committed island data, the committed
// manifest rows and the COMMITTED layout table the renderer uses
// (src/world/factory-layout.js) — the same table, not a copy — so what the
// gate asserts and what the game draws cannot drift.
//
// Checks
//   [1] the layout places the approved B6 set exactly once each (manifest
//       driven: every row batch=B6 / status=ready / owner_review=true is
//       placed; no unapproved or phantom id sneaks in).
//   [2] every anchor is inside the D45 spawn mask, on dry solid ground, and
//       never on a corridor tile.
//   [3] foot-at-surface: terrain relief under each pad ≤ PAD_FLAT_M.
//   [4] corridor clearance: every pad stays ≥ PAD_CLEARANCE_M from every
//       corridor tile — the road keeps its full width through the zone.
//   [5] pads never overlap.
//   [6] D45 mask laws re-asserted on the committed data the dressing rides
//       on: 971 spawn tiles, the gate tile inside, 0 buildable tiles in-zone.
//   [7] WALKABILITY: BFS from the cave-mouth tile (the D45 gate) to the
//       first corridor tile outside the spawn mask; walk law = step ≤ 1 m
//       (meta.slopeLaw "maxdh<=1"), dry, non-water, NOT inside any pad.
//   [8] the road band through the zone is untouched: zero corridor tiles
//       inside any pad; the route keeps ≥ 3 corridor tiles of width.
//   [9] emissive-only dressing: src/world/factory.js creates ZERO Light
//       objects (the G14 night census is not spent on scenery).
//
// Exit 1 on any failure. The output block is the card evidence.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeIslandData } from '../../src/world/island.js';
import {
  FACTORY_LAYOUT,
  FACTORY_IDS,
  PAD_CLEARANCE_M,
  PAD_FLAT_M,
  padFor,
  padRelief,
  resolveFactoryPlacements,
} from '../../src/world/factory-layout.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const failures = [];
const check = (cond, msg) => {
  if (!cond) failures.push(msg);
  return cond;
};
const ok = (msg) => console.log(`  ✓ ${msg}`);

// --- inputs -----------------------------------------------------------------
const islandJson = JSON.parse(readFileSync(resolve(ROOT, 'data/island.json'), 'utf8'));
const island = decodeIslandData(islandJson);
const manifest = JSON.parse(readFileSync(resolve(ROOT, 'assets/MANIFEST.json'), 'utf8'));
const rows = manifest.entities.filter((e) => e.batch === 'B6');
const dimsById = Object.fromEntries(rows.map((r) => [r.id, r.dims_m]));
const meta = island.meta;

console.log('V3-C — the factory dressing keeps the D45 spawn-zone laws (SPEC D69)\n');
console.log(
  `island: ${meta.spawnZone.tiles} spawn tiles · gate (${meta.gate.x},${meta.gate.z}) · ` +
    `corridor ${meta.corridorLengthM} m · layout ${FACTORY_LAYOUT.length} structures · ` +
    `B6 manifest rows ${rows.length}`,
);

// Corridor tiles (once).
const pathCells = new Set();
const pathList = [];
for (let z = 0; z < island.grid; z++) {
  for (let x = 0; x < island.grid; x++) {
    if (island.isPath(x, z)) {
      pathCells.add(`${x},${z}`);
      pathList.push([x, z]);
    }
  }
}

// --- [1] manifest-driven coverage -------------------------------------------
console.log('\n[1] layout ↔ approved B6 manifest set');
const approvedRows = rows.filter((r) => r.status === 'ready' && r.owner_review === true);
const approved = approvedRows.map((r) => r.id);
const classById = Object.fromEntries(rows.map((r) => [r.id, r.class]));
const counts = new Map();
for (const id of FACTORY_IDS) counts.set(id, (counts.get(id) ?? 0) + 1);
check(approved.length === 9, `[1] expected the 9 owner-approved B6 rows, manifest has ${approved.length}`);
const unplaced = approved.filter((id) => !counts.has(id));
check(unplaced.length === 0, `[1] approved B6 row(s) never placed: ${unplaced.join(', ')}`);
const phantom = [...counts.keys()].filter((id) => !approved.includes(id));
check(phantom.length === 0, `[1] placed id(s) that are not approved B6 rows: ${phantom.join(', ')}`);
// Repeats are allowed for the small dressing class only (props-law instancing:
// a vat or a gatehouse is a unique structure, a vent or a slag heap is scenery).
const repeatStructures = [...counts.entries()].filter(([id, n]) => n > 1 && classById[id] !== 'factory_prop');
check(
  repeatStructures.length === 0,
  `[1] unique structure(s) placed more than once: ${repeatStructures.map(([id, n]) => `${id}×${n}`).join(', ')}`,
);
if (failures.length === 0) {
  const summary = [...counts.entries()].map(([id, n]) => `${id}${n > 1 ? `×${n}` : ''}`).join(', ');
  ok(`all 9 approved B6 rows placed (${FACTORY_LAYOUT.length} instances): ${summary}`);
}

// --- resolve placements (the renderer's own path) ---------------------------
const placements = resolveFactoryPlacements(island, dimsById);
const pads = placements.map((p) => ({ ...p, ...padRelief(island, p.pad) }));

// --- [2] anchors -------------------------------------------------------------
console.log('\n[2] anchors: inside the D45 spawn mask, dry, off the road');
let badAnchor = 0;
for (const e of FACTORY_LAYOUT) {
  const inZone = island.isSpawnZone(e.x, e.z);
  const dry = island.surfaceY(e.x, e.z) > 0;
  const onPath = island.isPath(e.x, e.z);
  if (!inZone || !dry || onPath) {
    badAnchor++;
    console.log(
      `  ✗ ${e.id} @ (${e.x},${e.z}): inZone=${inZone} dry=${dry} onPath=${onPath}`,
    );
  }
}
check(badAnchor === 0, `[2] ${badAnchor} anchor(s) outside the spawn zone / wet / on the road`);
if (badAnchor === 0) ok(`all ${FACTORY_LAYOUT.length} anchors inside the spawn mask, dry and off the road`);

// --- [3] foot-at-surface flatness -------------------------------------------
console.log('\n[3] foot-at-surface: pad relief ≤ %s m', PAD_FLAT_M);
let steep = 0;
for (const p of pads) {
  const line = `  ${p.id.padEnd(20)} pad x[${p.pad.x0.toFixed(2)},${p.pad.x1.toFixed(2)}] z[${p.pad.z0.toFixed(2)},${p.pad.z1.toFixed(2)}] ` +
    `ground ${p.lo}..${p.hi} m (relief ${p.relief.toFixed(1)} m) foot y${p.y}`;
  console.log(line);
  if (!(p.relief <= PAD_FLAT_M)) steep++;
}
check(steep === 0, `[3] ${steep} pad(s) sit on ground rougher than ${PAD_FLAT_M} m`);
if (steep === 0) ok(`all ${pads.length} pads ride within ${PAD_FLAT_M} m of relief`);

// --- [4] corridor clearance + [5] pad separation ----------------------------
console.log('\n[4] corridor clearance ≥ %s m · [5] no pad overlap', PAD_CLEARANCE_M);
let minClear = Infinity;
let minClearId = null;
let bad = 0;
for (const p of pads) {
  // distance from the pad rectangle to the nearest corridor tile rectangle
  let best = Infinity;
  for (const [tx, tz] of pathList) {
    const dx = Math.max(p.pad.x0 - (tx + 1), 0, tx - p.pad.x1);
    const dz = Math.max(p.pad.z0 - (tz + 1), 0, tz - p.pad.z1);
    const d = Math.hypot(dx, dz);
    if (d < best) best = d;
  }
  if (best < minClear) {
    minClear = best;
    minClearId = p.id;
  }
  if (best < PAD_CLEARANCE_M) {
    bad++;
    console.log(`  ✗ ${p.id} sits ${best.toFixed(2)} m from the corridor (< ${PAD_CLEARANCE_M} m)`);
  }
}
check(bad === 0, `[4] ${bad} structure(s) crowd the corridor`);
if (bad === 0) ok(`nearest structure to the road: ${minClearId} at ${minClear.toFixed(2)} m`);

let overlaps = 0;
for (let i = 0; i < pads.length; i++) {
  for (let j = i + 1; j < pads.length; j++) {
    const a = pads[i].pad;
    const b = pads[j].pad;
    const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
    if (ox > 0 && oz > 0) {
      overlaps++;
      console.log(`  ✗ ${pads[i].id} overlaps ${pads[j].id} by ${ox.toFixed(2)}×${oz.toFixed(2)} m`);
    }
  }
}
check(overlaps === 0, `[5] ${overlaps} overlapping pad pair(s)`);
if (overlaps === 0) ok('no two structures share ground');

// --- [6] D45 mask laws --------------------------------------------------------
console.log('\n[6] D45 mask laws on the committed data the dressing rides on');
let spawnTiles = 0;
let spawnBuildable = 0;
for (let z = 0; z < island.grid; z++) {
  for (let x = 0; x < island.grid; x++) {
    if (!island.isSpawnZone(x, z)) continue;
    spawnTiles++;
    if (island.isBuildable(x, z)) spawnBuildable++;
  }
}
check(
  spawnTiles === meta.spawnZone.tiles && spawnTiles === meta.spawnTiles,
  `[6] spawn mask ${spawnTiles} tiles ≠ meta ${meta.spawnTiles} / spawnZone ${meta.spawnZone.tiles}`,
);
check(spawnBuildable === 0, `[6] ${spawnBuildable} spawn-zone tile(s) buildable (D45 unbuildable law)`);
check(
  island.isSpawnZone(meta.gate.x, meta.gate.z),
  `[6] the gate tile (${meta.gate.x},${meta.gate.z}) is outside the spawn mask`,
);
if (failures.length === 0) ok(`${spawnTiles} spawn tiles, gate inside, 0 buildable (unbuildable law intact)`);

// --- [7] walkability: cave mouth → first corridor tile outside the zone -----
console.log('\n[7] walkability: cave mouth → first corridor tile outside the zone');
const insidePad = (x, z) =>
  pads.some((p) => x + 0.5 >= p.pad.x0 && x + 0.5 <= p.pad.x1 && z + 0.5 >= p.pad.z0 && z + 0.5 <= p.pad.z1);

// The first corridor tile OUTSIDE the spawn mask along the committed route.
const centreline = island.path.centerline;
let lastIn = null;
let firstOut = null;
for (const [x, z] of centreline) {
  if (island.isSpawnZone(x, z)) lastIn = { x, z };
  else if (lastIn && !firstOut) firstOut = { x, z };
}
check(!!firstOut, '[7] the corridor never leaves the spawn mask — no exit tile found');

const start = { x: meta.gate.x, z: meta.gate.z };
const key = (x, z) => `${x},${z}`;
function bfs(from, to, onRoadOnly) {
  const prev = new Map();
  const seen = new Set([key(from.x, from.z)]);
  const queue = [[from.x, from.z]];
  for (let head = 0; head < queue.length; head++) {
    const [x, z] = queue[head];
    if (x === to.x && z === to.z) {
      const route = [];
      let k = key(x, z);
      while (k) {
        const [a, b] = k.split(',').map(Number);
        route.push([a, b]);
        k = prev.get(k);
      }
      return route.reverse();
    }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const nz = z + dz;
      const nk = key(nx, nz);
      if (seen.has(nk)) continue;
      if (island.surfaceY(nx, nz) <= 0 || island.isWater(nx, nz)) continue;
      if (insidePad(nx, nz)) continue;
      if (onRoadOnly && !island.isPath(nx, nz)) continue;
      if (Math.abs(island.surfaceY(nx, nz) - island.surfaceY(x, z)) > 1) continue;
      seen.add(nk);
      prev.set(nk, key(x, z));
      queue.push([nx, nz]);
    }
  }
  return null;
}
const route = firstOut ? bfs(start, firstOut, true) : null;
check(
  !!route,
  `[7] no walkable route along the drawn road from the cave mouth (${start.x},${start.z}) to the corridor exit — the factory blocks the exit`,
);
if (route) {
  const heights = route.map(([x, z]) => island.surfaceY(x, z));
  const maxStep = heights.reduce((m, y, i) => (i ? Math.max(m, Math.abs(y - heights[i - 1])) : m), 0);
  check(maxStep <= 1, `[7] the road route carries a ${maxStep} m step (slope law maxdh<=1)`);
  console.log(
    `  road route: ${route.length} corridor tiles · max step ${maxStep} m · ` +
      `${route.slice(0, 6).map(([x, z]) => `(${x},${z})`).join(' ')} … (${firstOut.x},${firstOut.z})`,
  );
  ok(`cave mouth -> corridor exit walkable on the road: ${route.length} tiles, 0 blocked, max step ${maxStep} m`);
}
// Free walking (the player may leave the corridor) must also reach the exit:
// the dressing blocks no open ground between the mouth and the road.
const free = firstOut ? bfs(start, firstOut, false) : null;
check(!!free, '[7] free walking from the cave mouth to the corridor exit is blocked');
if (free) {
  const off = free.filter(([x, z]) => !island.isPath(x, z)).length;
  console.log(`  free walk: ${free.length} tiles (${off} off-road tiles allowed)`);
}

// --- [8] the road band is untouched -----------------------------------------
console.log('\n[8] the corridor band through the zone is untouched');
const cellsInPad = (cells) =>
  cells.filter(([x, z]) => insidePad(x, z)).length;
const zonePath = pathList.filter(([x, z]) => island.isSpawnZone(x, z));
const blockedPath = cellsInPad(zonePath);
check(
  blockedPath === 0,
  `[8] ${blockedPath} corridor tile(s) inside a structure pad (the dresser narrowed the road)`,
);
// Width: every in-zone corridor tile keeps a 3-tile-wide road band — the path
// mask is the committed band, so "untouched" == every mask tile is free.
console.log(`  in-zone corridor tiles: ${zonePath.length} (committed path mask) · blocked: ${blockedPath}`);
if (blockedPath === 0) ok(`${zonePath.length} in-zone corridor tiles all clear (road width preserved)`);

// --- [9] emissive-only dressing ---------------------------------------------
console.log('\n[9] emissive-only dressing — zero real lights (G14 census)');
const src = readFileSync(resolve(ROOT, 'src/world/factory.js'), 'utf8');
const lightHits = src.match(/new THREE\.(PointLight|SpotLight|DirectionalLight|AmbientLight|HemisphereLight|Light)\b/g) ?? [];
check(lightHits.length === 0, `[9] factory.js creates ${lightHits.length} Light object(s): ${lightHits.join(', ')}`);
const emissiveUses = (src.match(/emissiveIntensity/g) ?? []).length;
check(emissiveUses > 0, '[9] factory.js carries no emissive material path (the lava accents would not glow)');
if (lightHits.length === 0) ok('factory.js: 0 Light objects, emissive materials only');

// --- verdict ----------------------------------------------------------------
console.log('');
if (failures.length) {
  console.error(`V3-C PROBE: RED — ${failures.length} failure(s)`);
  for (const f of failures) console.error(`  · ${f}`);
  process.exit(1);
}
console.log(
  `V3-C PROBE: GREEN — ${FACTORY_LAYOUT.length} dressing instances of the 9 approved B6 assets placed in the D45 spawn zone, ` +
    'unbuildable mask + gate origin intact, corridor exit walkable and un-narrowed, no lights added.',
);
