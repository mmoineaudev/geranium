// GERANIUM gate G6 — build system: legality (SPEC §3.1, lands with P4).
//
//   node tools/gates/g6_build.mjs
//
// Pure Node (no browser): drives the game's own build core
// (src/build/ghost.js — the exact module main.js runs) against the COMMITTED
// island.json and recomputes the published laws:
//   [1] contract: the build core stays three-free; the §4.3 tower catalog
//       diffs cell-by-cell against constants.js (costs + HP + palette order
//       + the D8 road pair vs meta.roadPlaceable + the ≈1.7×/≈2.8× upgrade
//       ratios); §1.2 keys 1–7/H bound through the one physical-code map;
//       build laws (snap 1 m, hammer L1→L3, slope maxdh ≤ 1, rebuild 50 %)
//       match §4.1/§4.3/§1.5; ghost state machine + tooltips — doc↔code
//       drift alarm, G1/G5 style
//   [2] the full 7×6 legality matrix (§2.3 P4: tower × path / buildable /
//       water / prop / slope / overlap) against the committed masks — 42
//       cells, D8: the road accepts exactly Barricade + Ember Vent
//
// (The placement half of G6 — cost conservation, time-stop placement, the
//  D13 no-cap stress — lands with src/build/place.js in the second P4 commit.)
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1–G5: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  TOWERS,
  TOWER_ORDER,
  HAMMER_MAX_LEVEL,
  BUILD_SNAP_M,
  BUILD_SLOPE_MAX_STEP,
  TOWER_REBUILD_FRACTION,
} from '../../src/constants.js';
import {
  createGhostState,
  snapTile,
  tileCenter,
  tileKey,
  tileSlopeOk,
  classifyTile,
  checkPlacement,
  armTooltip,
  hammerTooltip,
} from '../../src/build/ghost.js';
import { KEY_BINDINGS, createKeyState, applyKeyCode } from '../../src/player/keys.js';
import { decodeIslandData } from '../../src/world/island.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);

// ---------------------------------------------------------------------------
// The committed island — the same file the game loads (D3/D7).
// ---------------------------------------------------------------------------
const island = decodeIslandData(
  JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')),
);
const { meta, grid } = island;

/** Strip // and /* *\/ comments so source scans see code, not prose. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1 ');
}

// ---------------------------------------------------------------------------
// [1] Contract: three-free core + the §4.3/§1.2/§1.5 published values.
// ---------------------------------------------------------------------------
{
  for (const rel of ['src/build/ghost.js']) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    if (/from\s+['"][^'"]*three|import\s+['"][^'"]*three/.test(src)) {
      fail(`${rel} imports three — it must stay Node-importable (G6 runs it in plain Node)`);
    }
  }
  ok('build/ghost.js is three-free (plain-Node importable)');

  // §4.3 tower catalog — the published table, cell by cell.
  const PUBLISHED = {
    frost_spire: { slot: 1, costs: [60, 100, 170], hp: [150, 250, 400], road: false },
    bolt_turret: { slot: 2, costs: [120, 200, 340], hp: [150, 250, 400], road: false },
    mortar: { slot: 3, costs: [160, 260, 440], hp: [150, 250, 400], road: false },
    arc_coil: { slot: 4, costs: [100, 170, 290], hp: [110, 165, 240], road: false },
    barricade: { slot: 5, costs: [25, 40, 65], hp: [200, 350, 550], road: true },
    amber_beacon: { slot: 6, costs: [90, 150, 250], hp: [150, 250, 400], road: false },
    ember_vent: { slot: 7, costs: [70, 120, 200], hp: [80, 120, 180], road: true },
  };
  let catalogBad = 0;
  for (const [id, pub] of Object.entries(PUBLISHED)) {
    const got = TOWERS[id];
    if (!got) {
      fail(`§4.3: tower "${id}" missing from constants.js TOWERS`);
      catalogBad++;
      continue;
    }
    if (got.slot !== pub.slot) fail(`§4.3 ${id}: slot ${got.slot} ≠ ${pub.slot}`);
    if (JSON.stringify(got.costs) !== JSON.stringify(pub.costs)) {
      fail(`§4.3 ${id}: costs ${JSON.stringify(got.costs)} ≠ ${JSON.stringify(pub.costs)}`);
    }
    if (JSON.stringify(got.hp) !== JSON.stringify(pub.hp)) {
      fail(`§4.3 ${id}: hp ${JSON.stringify(got.hp)} ≠ ${JSON.stringify(pub.hp)}`);
    }
    if (Boolean(got.road) !== pub.road) {
      fail(`§4.3 ${id}: road flag ${got.road} ≠ ${pub.road}`);
    }
  }
  if (Object.keys(TOWERS).length !== Object.keys(PUBLISHED).length) {
    fail(`§4.3: TOWERS has ${Object.keys(TOWERS).length} entries, want ${Object.keys(PUBLISHED).length}`);
    catalogBad++;
  }
  if (catalogBad === 0) {
    ok('§4.3 catalog: 7 towers × (slot, costs L1–L3, HP L1–L3, road flag) match the published table');
  }

  // §1.6 play order = palette slots 1–7 (§1.2 keys 1–7).
  const orderOk =
    TOWER_ORDER.length === 7 &&
    TOWER_ORDER.every((id, i) => TOWERS[id] && TOWERS[id].slot === i + 1);
  if (!orderOk) fail(`§1.6: TOWER_ORDER/slots disagree: ${JSON.stringify(TOWER_ORDER)}`);
  else ok('§1.6: palette order = Frost Spire → Bolt Turret → Mortar → Arc Coil → Barricade → Amber Beacon → Ember Vent (slots 1–7)');

  // D8: the catalog's road flags must equal the committed meta.roadPlaceable.
  const roadFlags = TOWER_ORDER.filter((id) => TOWERS[id].road).sort();
  const rp = [...meta.roadPlaceable].sort();
  if (JSON.stringify(roadFlags) !== JSON.stringify(rp)) {
    fail(`D8: TOWERS road flags ${JSON.stringify(roadFlags)} ≠ meta.roadPlaceable ${JSON.stringify(rp)}`);
  } else {
    ok(`D8: exactly two road-placeable towers — ${roadFlags.join(', ')} (matches committed meta.roadPlaceable)`);
  }

  // §4.3 derived upgrade ratios: ≈1.7× base (L2), ≈2.8× base (L3) — loose
  // bands catch a catalog edit that breaks the published derivation.
  let ratioBad = 0;
  for (const id of TOWER_ORDER) {
    const [c1, c2, c3] = TOWERS[id].costs;
    const r2 = c2 / c1;
    const r3 = c3 / c1;
    if (!(r2 >= 1.55 && r2 <= 1.9)) fail(`§4.3 ${id}: L2 ratio ${r2.toFixed(2)} outside ≈1.7× band`);
    if (!(r3 >= 2.5 && r3 <= 3.0)) fail(`§4.3 ${id}: L3 ratio ${r3.toFixed(2)} outside ≈2.8× band`);
    ratioBad++;
  }
  if (ratioBad === 0) ok('§4.3 upgrade ratios: L2 ≈1.7× base, L3 ≈2.8× base for all 7 towers');

  // Build laws: snap 1 m (§1.5), hammer L1→L3 (§1.5), slope maxdh ≤ 1
  // (island.json meta.slopeLaw), rebuild 50 % of base (D14/§4.1).
  if (BUILD_SNAP_M !== 1) fail(`BUILD_SNAP_M = ${BUILD_SNAP_M} ≠ 1 m (§1.5)`);
  if (HAMMER_MAX_LEVEL !== 3) fail(`HAMMER_MAX_LEVEL = ${HAMMER_MAX_LEVEL} ≠ 3 (§1.5 L1→L2→L3)`);
  if (BUILD_SLOPE_MAX_STEP !== 1 || meta.slopeLaw !== 'maxdh<=1') {
    fail(`slope law: BUILD_SLOPE_MAX_STEP=${BUILD_SLOPE_MAX_STEP}, meta.slopeLaw=${meta.slopeLaw} (want 1 / maxdh<=1)`);
  }
  if (TOWER_REBUILD_FRACTION !== 0.5) fail(`TOWER_REBUILD_FRACTION = ${TOWER_REBUILD_FRACTION} ≠ 0.5 (D14/§4.1)`);
  if (
    BUILD_SNAP_M === 1 &&
    HAMMER_MAX_LEVEL === 3 &&
    BUILD_SLOPE_MAX_STEP === 1 &&
    meta.slopeLaw === 'maxdh<=1' &&
    TOWER_REBUILD_FRACTION === 0.5
  ) {
    ok('build laws: snap 1 m · hammer L1→L3 · slope maxdh ≤ 1 (= 30° discretized) · rebuild 50 % — code ↔ island.json meta agree');
  }

  // §1.2: keys 1–7 arm palette slots, H toggles hammer — one physical map.
  const slots = ['arm1', 'arm2', 'arm3', 'arm4', 'arm5', 'arm6', 'arm7'];
  let keysBad = 0;
  for (let i = 0; i < 7; i++) {
    if (KEY_BINDINGS[`Digit${i + 1}`] !== slots[i]) {
      fail(`§1.2: Digit${i + 1} → ${KEY_BINDINGS[`Digit${i + 1}`]} ≠ '${slots[i]}'`);
      keysBad++;
    }
  }
  if (KEY_BINDINGS.KeyH !== 'hammer') {
    fail(`§1.2: KeyH → ${KEY_BINDINGS.KeyH} ≠ 'hammer'`);
    keysBad++;
  }
  const st = createKeyState();
  if (slots.some((a) => st[a] !== false) || st.hammer !== false) {
    fail('createKeyState() build fields are not false');
    keysBad++;
  }
  if (applyKeyCode(st, 'Digit3', true) !== true || st.arm3 !== true) {
    fail('applyKeyCode(Digit3) did not set arm3');
    keysBad++;
  }
  if (applyKeyCode(st, 'KeyH', true) !== true || st.hammer !== true) {
    fail('applyKeyCode(KeyH) did not set hammer');
    keysBad++;
  }
  if (keysBad === 0) ok('§1.2: Digit1–7 → arm1–arm7 + KeyH → hammer through the one physical-code map (D17)');

  // Snap semantics: floor to the 1 m tile (incl. negatives), tile centre.
  {
    const s1 = snapTile(10.9, -0.2);
    const s2 = snapTile(383.5, 42.0);
    const c = tileCenter(7, 9);
    if (s1.x !== 10 || s1.z !== -1 || s2.x !== 383 || s2.z !== 42) {
      fail(`snapTile floor semantics broken: ${JSON.stringify(s1)} ${JSON.stringify(s2)}`);
    } else if (c.x !== 7.5 || c.z !== 9.5) {
      fail(`tileCenter wrong: ${JSON.stringify(c)}`);
    } else {
      ok('snap: floor to the 1 m tile (negatives included), tile centre = +0.5/+0.5');
    }
  }

  // Ghost state machine (§1.2/§1.5): arm, hammer toggle, right-click cancel.
  {
    const g = createGhostState();
    const bad = [];
    if (g.engaged !== false) bad.push('fresh state engaged');
    if (!g.arm('mortar') || g.armed !== 'mortar') bad.push('arm(mortar)');
    // H from an armed ghost: hammer ON, ghost disarmed (they are exclusive).
    if (!g.toggleHammer() || g.hammer !== true || g.armed !== null) bad.push('toggleHammer from ghost');
    // Arming a ghost again cancels hammer mode.
    if (!g.arm('ember_vent') || g.hammer !== false || g.armed !== 'ember_vent') bad.push('arm after hammer');
    if (g.arm('no_such_tower') !== false) bad.push('arm(unknown) accepted');
    if (!g.toggleHammer() || g.armed !== null || !g.hammer) bad.push('toggleHammer from ghost (2)');
    if (!g.cancel() || g.engaged !== false) bad.push('cancel');
    if (bad.length > 0) fail(`ghost state machine: ${bad.join('; ')}`);
    else ok('ghost state: arm 1–7 / H hammer / RMB cancel — mutually exclusive, unknown ids rejected');
  }

  // Tooltips carry the §4.3 costs (§1.5: "cost shown on the ghost tooltip").
  {
    const a = armTooltip('frost_spire');
    const h1 = hammerTooltip({ towerId: 'frost_spire', level: 1 });
    const h3 = hammerTooltip({ towerId: 'frost_spire', level: 3 });
    const hn = hammerTooltip(null);
    const bad = [];
    if (!a.includes('Frost Spire') || !a.includes('60')) bad.push(`armTooltip: "${a}"`);
    if (!h1.includes('L1') || !h1.includes('100')) bad.push(`hammerTooltip L1: "${h1}"`);
    if (!h3.includes('max')) bad.push(`hammerTooltip L3: "${h3}"`);
    if (!hn.includes('Hammer')) bad.push(`hammerTooltip null: "${hn}"`);
    if (bad.length > 0) fail(`tooltips: ${bad.join('; ')}`);
    else ok('tooltips: armed ghost shows name + L1 cost; hammer shows the next-level cost, max level at L3');
  }

  // D13 (static half): no cap field among the constants exports; no cap
  // logic in the build sources (comments stripped — "no cap" prose is not
  // logic). The behavioural half (funded placements never hit a cap) lands
  // with place.js in the second P4 commit.
  {
    const constSrc = readFileSync(join(ROOT, 'src', 'constants.js'), 'utf8');
    const exportNames = [...constSrc.matchAll(/export\s+(?:const|function)\s+([A-Za-z0-9_$]+)/g)].map((m) => m[1]);
    const badExports = exportNames.filter(
      (n) => /TOWER/i.test(n) && /(CAP|MAX|LIMIT)/i.test(n) && n !== 'HAMMER_MAX_LEVEL',
    );
    if (badExports.length > 0) {
      fail(`D13: constants.js exports tower-cap field(s): ${badExports.join(', ')}`);
    }
    const badLogic = [];
    for (const rel of ['src/build/ghost.js']) {
      const code = stripComments(readFileSync(join(ROOT, rel), 'utf8'));
      const m = code.match(/\b(towerCap|maxTowers?|towerLimit|TOWER_CAP|MAX_TOWERS?|TOWER_MAX|TOWER_LIMIT|TOWER_COUNT_CAP)\b/i);
      if (m) badLogic.push(`${rel}: ${m[0]}`);
    }
    if (badLogic.length > 0) fail(`D13: cap logic in build sources: ${badLogic.join('; ')}`);
    if (badExports.length === 0 && badLogic.length === 0) {
      ok('D13 (static): no tower-cap export in constants.js, no cap logic in ghost.js');
    }
  }
}

// ---------------------------------------------------------------------------
// [2] The full 7×6 legality matrix (§2.3 P4) against the committed island.
//     Tile classes: path / buildable / water / prop / slope / overlap.
// ---------------------------------------------------------------------------
{
  // Find one REAL tile of each class on the committed island.
  let pathTile = null;
  let waterTile = null;
  let slopeTile = null; // land tile with a ≥2 m face somewhere adjacent (cliff)
  let buildableTile = null;
  for (
    let z = 1;
    z < grid - 1 && (!pathTile || !waterTile || !slopeTile || !buildableTile);
    z++
  ) {
    for (let x = 1; x < grid - 1; x++) {
      if (!pathTile && island.isPath(x, z)) pathTile = [x, z];
      if (!waterTile && island.isWater(x, z)) waterTile = [x, z];
      if (!slopeTile) {
        const h = island.heightAt(x, z);
        if (h >= 1 && !island.isPath(x, z) && !island.isWater(x, z)) {
          const steep = [
            [x + 1, z],
            [x - 1, z],
            [x, z + 1],
            [x, z - 1],
          ].some(([nx, nz]) => Math.abs(island.heightAt(nx, nz) - h) >= 2);
          if (steep) slopeTile = [x, z];
        }
      }
      if (!buildableTile && island.isBuildable(x, z) && tileSlopeOk(island, x, z)) {
        buildableTile = [x, z];
      }
    }
  }
  const missing = [];
  for (const [name, t] of [
    ['path', pathTile],
    ['water', waterTile],
    ['slope', slopeTile],
    ['buildable', buildableTile],
  ]) {
    if (!t) missing.push(name);
  }
  if (missing.length > 0) {
    fail(`no real "${missing.join('", "')}" tile(s) on the committed island — matrix cannot run`);
    console.log('\nG6 BUILD: RED — missing tile classes.');
    process.exit(1);
  }
  ok(
    `matrix fixtures: path (${pathTile}) · water (${waterTile}) · cliff (${slopeTile}, h=${island.heightAt(...slopeTile)}) · buildable (${buildableTile})`,
  );

  // Expected legality (§4.3/D8):
  //   path      → exactly the D8 pair (barricade, ember_vent)
  //   buildable → all seven (the mask already excludes water/path/slope/landmarks)
  //   water / prop / slope / overlap → none
  const expectedValid = (towerId, cls) => {
    if (cls === 'buildable') return true;
    if (cls === 'path') return TOWERS[towerId].road;
    return false;
  };
  const expectedReason = (towerId, cls) => {
    if (expectedValid(towerId, cls)) return null;
    if (cls === 'path') return 'road_restricted';
    if (cls === 'water') return 'water';
    if (cls === 'prop') return 'prop';
    if (cls === 'slope') return 'slope';
    if (cls === 'overlap') return 'occupied';
    return 'not_buildable';
  };

  const propStub = new Set([tileKey(...buildableTile)]); // a prop instance on the buildable tile
  const propAt = (x, z) => propStub.has(tileKey(x, z));
  const occupied = new Map([
    [tileKey(...buildableTile), { towerId: 'frost_spire', level: 1 }],
  ]);

  let cells = 0;
  let bad = 0;
  const firstBad = [];
  for (const towerId of TOWER_ORDER) {
    for (const cls of ['path', 'buildable', 'water', 'prop', 'slope', 'overlap']) {
      let tile;
      let ctx = {};
      if (cls === 'path') tile = pathTile;
      else if (cls === 'buildable') {
        tile = buildableTile;
        ctx = { occupied: new Map() };
      } else if (cls === 'water') tile = waterTile;
      else if (cls === 'prop') {
        tile = buildableTile;
        ctx = { propAt };
      } else if (cls === 'slope') tile = slopeTile;
      else {
        tile = buildableTile;
        ctx = { occupied };
      } // overlap
      const [x, z] = tile;
      const r = checkPlacement(island, towerId, x, z, ctx);
      cells++;
      const wantValid = expectedValid(towerId, cls);
      const wantReason = expectedReason(towerId, cls);
      if (r.valid !== wantValid || r.reason !== wantReason) {
        bad++;
        if (firstBad.length < 5) {
          firstBad.push(
            `${towerId}×${cls}: got valid=${r.valid} reason=${r.reason}, want valid=${wantValid} reason=${wantReason}`,
          );
        }
      }
    }
  }
  if (bad > 0) {
    fail(`legality matrix: ${bad}/${cells} cells wrong — ${firstBad.join(' | ')}`);
  } else {
    ok(
      `7×6 legality matrix: all ${cells} cells match §4.3/D8 (road = D8 pair only; water/prop/slope/overlap block everything; buildable ground accepts all seven)`,
    );
  }

  // Classification sanity: the fixture tiles really are their class.
  {
    const clsPath = classifyTile(island, pathTile[0], pathTile[1], {});
    const clsWater = classifyTile(island, waterTile[0], waterTile[1], {});
    const clsSlope = classifyTile(island, slopeTile[0], slopeTile[1], {});
    const clsBuild = classifyTile(island, buildableTile[0], buildableTile[1], {
      occupied: new Map(),
    });
    const bad = [];
    if (clsPath !== 'path') bad.push(`path fixture → ${clsPath}`);
    if (clsWater !== 'water') bad.push(`water fixture → ${clsWater}`);
    if (clsSlope !== 'slope') bad.push(`cliff fixture → ${clsSlope}`);
    if (clsBuild !== 'buildable') bad.push(`buildable fixture → ${clsBuild}`);
    if (bad.length > 0) fail(`tile classification: ${bad.join('; ')}`);
    else ok('fixture tiles classify as path / water / slope / buildable respectively');
  }
}

// ---------------------------------------------------------------------------
if (failures > 0) {
  console.log(`\nG6 BUILD: RED — ${failures} failure(s).`);
  process.exit(1);
}
console.log(
  '\nG6 BUILD: GREEN — §4.3 catalog exact, 7×6 legality matrix matches §4.3/D8, build laws + §1.2 bindings bound, ghost state + tooltips, no cap field (D13 static).',
);
process.exit(0);