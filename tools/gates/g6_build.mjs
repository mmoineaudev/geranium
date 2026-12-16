// GERANIUM gate G6 — build system: legality, cost conservation, D13 (SPEC §3.1, lands with P4).
//
//   node tools/gates/g6_build.mjs
//
// Pure Node (no browser): drives the game's own build core
// (src/build/ghost.js + src/build/place.js — the exact modules main.js runs)
// against the COMMITTED island.json and recomputes the published laws:
//   [1] contract: the build core stays three-free; the §4.3 tower catalog
//       diffs cell-by-cell against constants.js (costs + HP + palette order
//       + the D8 road pair vs meta.roadPlaceable + the ≈1.7×/≈2.8× upgrade
//       ratios); §1.2 keys 1–7/H bound through the one physical-code map;
//       build laws (snap 1 m, hammer L1→L3, slope maxdh ≤ 1, rebuild 50 %)
//       match §4.1/§4.3/§1.5; ghost state machine + tooltips — doc↔code
//       drift alarm, G1/G5 style
//   [2] the full 10×6 legality matrix (§2.3 P4: tower × path / buildable /
//       water / prop / slope / overlap) against the committed masks — 60
//       cells, D8/D55: the road accepts the Barricade only
//   [3] cost conservation: the coin ledger is invariant across 1 000
//       simulated operations (place / upgrade / cancel / blocked attempts) —
//       coins == start − Σ successful spends after EVERY op; failed ops move
//       nothing; cancels are coin-neutral; the funds boundary is exact
//       (§1.5/§1.2/§4.3)
//   [4] time stop (D11): placement + upgrades + cancel succeed while the sim
//       clock is stopped, tick invariant across the window — the builder
//       never reads the clock (§1.10: building stays live through the stop)
//   [5] view-agnostic core: the same tile placed from two different aim
//       geometries (TD cursor ray vs FPS forward ray landing points) lands
//       identically — the core takes tiles, never views; main.js feeds both
//       through the same place()
//   [6] no tower cap (D13): 300+ funded placements on the real island ALL
//       succeed (incl. 150 of one family and the road tower, D55) — the
//       economy is the only limit; plus the build-source cap scan
//   [7] path-tile overlap (CR t_bac04472): the occupancy law is universal —
//       an occupied road tile refuses ANY second placement ('occupied');
//       the road type is an exemption from "ground only", not a stacking
//       exemption
//   [8] D31 barricade orientation: on a path tile the placement snaps the
//       barricade yaw so its blocking axis is PERPENDICULAR to the local
//       path tangent (faces along the path); property test across ALL in-band
//       path tiles + tangent coverage published; placement records the snap;
//       off-path unchanged; the D55 road law (every other tower refused on a
//       path tile); the renderer wiring (ghost preview, placed mesh, aim-sync
//       exemption) reads the one ghost.js law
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
  START_COINS,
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
  pathTangentAt,
  barricadeYawAt,
} from '../../src/build/ghost.js';
import { createBuilder, SILHOUETTES, silhouetteFor } from '../../src/build/place.js';
import { createSimClock } from '../../src/view/sim-clock.js';
import { KEY_BINDINGS, createKeyState, applyKeyCode } from '../../src/player/keys.js';
import { decodeIslandData } from '../../src/world/island.js';
import { createCubeStore, createPickaxe, checkCubePlacement } from '../../src/player/pickaxe.js';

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

/** Deterministic LCG — the gates never depend on Math.random. */
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

// ---------------------------------------------------------------------------
// [1] Contract: three-free core + the §4.3/§1.2/§1.5 published values.
// ---------------------------------------------------------------------------
{
  for (const rel of ['src/build/ghost.js', 'src/build/place.js']) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    if (/from\s+['"][^'"]*three|import\s+['"][^'"]*three/.test(src)) {
      fail(`${rel} imports three — it must stay Node-importable (G6 runs it in plain Node)`);
    }
  }
  ok('build/ghost.js + build/place.js are three-free (plain-Node importable)');

  // §4.3 tower catalog — the published table, cell by cell (D54/D55: ten
  // towers; the removed Ember Vent row is gone and the four v2 towers sit at
  // slots 7–10 with the table's own HP cells — 150/250/400 for Rail Gun /
  // Fire Cannon / Doom Cannon, 110/165/240 for the Dart Thrower).
  const PUBLISHED = {
    frost_spire: { slot: 1, costs: [60, 100, 170], hp: [150, 250, 400], road: false },
    bolt_turret: { slot: 2, costs: [120, 200, 340], hp: [150, 250, 400], road: false },
    mortar: { slot: 3, costs: [160, 260, 440], hp: [150, 250, 400], road: false },
    arc_coil: { slot: 4, costs: [100, 170, 290], hp: [110, 165, 240], road: false },
    barricade: { slot: 5, costs: [25, 40, 65], hp: [200, 350, 550], road: true },
    amber_beacon: { slot: 6, costs: [90, 150, 250], hp: [150, 250, 400], road: false },
    railgun: { slot: 7, costs: [220, 340, 560], hp: [150, 250, 400], road: false },
    firecannon: { slot: 8, costs: [110, 180, 300], hp: [150, 250, 400], road: false },
    doomcannon: { slot: 9, costs: [260, 400, 650], hp: [150, 250, 400], road: false },
    dartthrower: { slot: 10, costs: [90, 150, 260], hp: [110, 165, 240], road: false },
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
    ok(`§4.3 catalog: ${Object.keys(PUBLISHED).length} towers × (slot, costs L1–L3, HP L1–L3, road flag) match the published table`);
  }

  // §1.6 play order = palette slots 1–10 (§1.2 keys 1–0, D54/D55).
  const orderOk =
    TOWER_ORDER.length === 10 &&
    TOWER_ORDER.every((id, i) => TOWERS[id] && TOWERS[id].slot === i + 1);
  if (!orderOk) fail(`§1.6: TOWER_ORDER/slots disagree: ${JSON.stringify(TOWER_ORDER)}`);
  else ok(`§1.6: palette order = ${TOWER_ORDER.map((id) => TOWERS[id].name).join(' → ')} (slots 1–10)`);

  // D8: the catalog's road flags must equal the committed meta.roadPlaceable.
  const roadFlags = TOWER_ORDER.filter((id) => TOWERS[id].road).sort();
  const rp = [...meta.roadPlaceable].sort();
  if (JSON.stringify(roadFlags) !== JSON.stringify(rp)) {
    fail(`D8: TOWERS road flags ${JSON.stringify(roadFlags)} ≠ meta.roadPlaceable ${JSON.stringify(rp)}`);
  } else {
    ok(`D8/D55: exactly ${roadFlags.length} road-placeable tower — ${roadFlags.join(', ')} (matches committed meta.roadPlaceable)`);
  }

  // §4.3 derived upgrade ratios: ≈1.7× base (L2), ≈2.8× base (L3) — loose
  // bands catch a catalog edit that breaks the published derivation. D54's
  // adopted rows sit at the LOW edge (Rail Gun 1.545×, Doom Cannon 1.538×,
  // Doom 2.50×) — the published table wins over the ≈ derivation, so the band
  // brackets it (1.50–1.90 / 2.50–3.00) instead of re-deriving it.
  let ratioBad = 0;
  for (const id of TOWER_ORDER) {
    const [c1, c2, c3] = TOWERS[id].costs;
    const r2 = c2 / c1;
    const r3 = c3 / c1;
    if (!(r2 >= 1.5 && r2 <= 1.9)) fail(`§4.3 ${id}: L2 ratio ${r2.toFixed(2)} outside ≈1.7× band (1.50–1.90)`);
    if (!(r3 >= 2.5 && r3 <= 3.0)) fail(`§4.3 ${id}: L3 ratio ${r3.toFixed(2)} outside ≈2.8× band (2.50–3.00)`);
    ratioBad++;
  }
  if (ratioBad === 0) ok(`§4.3 upgrade ratios: L2 ≈1.7× base, L3 ≈2.8× base for all ${TOWER_ORDER.length} towers`);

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

  // §1.2: keys 1–0 arm the ten palette slots (D54/D55), H toggles hammer —
  // one physical map. Slot 10 rides the `0` key (Digit0 → arm10).
  const digitFor = (slot) => (slot === 10 ? 'Digit0' : `Digit${slot}`);
  const slots = Array.from({ length: TOWER_ORDER.length }, (_, i) => `arm${i + 1}`);
  let keysBad = 0;
  for (let i = 0; i < slots.length; i++) {
    const code = digitFor(i + 1);
    if (KEY_BINDINGS[code] !== slots[i]) {
      fail(`§1.2: ${code} → ${KEY_BINDINGS[code]} ≠ '${slots[i]}'`);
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
  if (keysBad === 0) ok(`§1.2: Digit1–0 → ${slots[0]}–${slots[slots.length - 1]} + KeyH → hammer through the one physical-code map (D17)`);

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
    if (!g.arm('railgun') || g.hammer !== false || g.armed !== 'railgun') bad.push('arm after hammer');
    if (g.arm('no_such_tower') !== false) bad.push('arm(unknown) accepted');
    if (!g.toggleHammer() || g.armed !== null || !g.hammer) bad.push('toggleHammer from ghost (2)');
    if (!g.cancel() || g.engaged !== false) bad.push('cancel');
    if (bad.length > 0) fail(`ghost state machine: ${bad.join('; ')}`);
    else ok('ghost state: arm 1–10 / H hammer / RMB cancel — mutually exclusive, unknown ids rejected');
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
  // logic). The behavioural half (funded placements never hit a cap) is [6].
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
    for (const rel of ['src/build/ghost.js', 'src/build/place.js']) {
      const code = stripComments(readFileSync(join(ROOT, rel), 'utf8'));
      const m = code.match(/\b(towerCap|maxTowers?|towerLimit|TOWER_CAP|MAX_TOWERS?|TOWER_MAX|TOWER_LIMIT|TOWER_COUNT_CAP)\b/i);
      if (m) badLogic.push(`${rel}: ${m[0]}`);
    }
    if (badLogic.length > 0) fail(`D13: cap logic in build sources: ${badLogic.join('; ')}`);
    if (badExports.length === 0 && badLogic.length === 0) {
      ok('D13 (static): no tower-cap export in constants.js, no cap logic in build sources');
    }
  }

  // Ledger defaults: the builder starts on the §4.1 starting coins.
  {
    const b = createBuilder({ island });
    if (b.coins !== START_COINS) {
      fail(`builder default ledger ${b.coins} ≠ START_COINS ${START_COINS} (§4.1)`);
    } else {
      ok(`ledger: fresh builder starts on START_COINS = ${START_COINS} (§4.1)`);
    }
  }

  // Silhouette table: every tower has 3 DISTINCT tags + positive dims
  // (§1.5: "Every level changes the silhouette").
  {
    const bad = [];
    for (const id of TOWER_ORDER) {
      const list = SILHOUETTES[id];
      if (!list || list.length !== HAMMER_MAX_LEVEL) {
        bad.push(`${id}: ${list ? list.length : 0} silhouettes`);
        continue;
      }
      const tags = list.map((s) => s.tag);
      if (new Set(tags).size !== HAMMER_MAX_LEVEL) bad.push(`${id}: tags not distinct`);
      for (const s of list) {
        if (!(s.w > 0 && s.h > 0 && s.d > 0)) bad.push(`${id}: non-positive dims`);
        if (silhouetteFor(id, tags.indexOf(s.tag) + 1) !== s) bad.push(`${id}: silhouetteFor mismatch`);
      }
    }
    if (bad.length > 0) fail(`§1.5 silhouettes: ${bad.join('; ')}`);
    else ok(`§1.5 silhouettes: ${TOWER_ORDER.length} towers × 3 distinct tags + positive dims; silhouetteFor(level) stable`);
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
  //   path      → exactly the road tower (barricade — D55)
  //   buildable → all ten (the mask already excludes water/path/slope/landmarks)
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
      `${TOWER_ORDER.length}×6 legality matrix: all ${cells} cells match §4.3/D8/D55 (road = Barricade only; water/prop/slope/overlap block everything; buildable ground accepts all ten)`,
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
// [3] Cost conservation — the coin ledger across 1 000 simulated operations.
//     Invariant after EVERY op: coins == start − Σ successful spends, spent
//     tracked independently of the module; failed ops move nothing; cancels
//     are coin-neutral (§1.5 LMB place / RMB cancel, §1.2).
// ---------------------------------------------------------------------------
{
  const rng = makeRng(20261211); // committed seed — deterministic ops
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  // Tile pools from the committed island: buildable ground, road, water.
  const groundTiles = [];
  const roadTiles = [];
  const waterTiles = [];
  for (let z = 1; z < grid - 1; z += 2) {
    for (let x = 1; x < grid - 1; x += 2) {
      if (island.isPath(x, z)) roadTiles.push([x, z]);
      else if (island.isWater(x, z)) waterTiles.push([x, z]);
      else if (island.isBuildable(x, z) && tileSlopeOk(island, x, z)) groundTiles.push([x, z]);
    }
  }
  if (groundTiles.length < 400 || roadTiles.length < 20 || waterTiles.length < 4) {
    fail(`tile pools too small: ground ${groundTiles.length}, road ${roadTiles.length}, water ${waterTiles.length}`);
  }

  const START = 500_000; // funded test ledger — conservation, not economy
  const b = createBuilder({ island, coins: START });
  let expected = START; // independent ledger, tracked op by op
  let expectedSpent = 0;
  const counts = { placeOk: 0, placeBlocked: 0, upgradeOk: 0, upgradeBlocked: 0, cancel: 0 };
  let ledgerBad = 0;
  const firstLedgerBad = [];

  /** Assert the invariant after one op; returns true when it holds. */
  const audit = (op) => {
    if (b.coins !== expected || b.spent !== expectedSpent) {
      ledgerBad++;
      if (firstLedgerBad.length < 5) {
        firstLedgerBad.push(`${op}: coins=${b.coins} spent=${b.spent}, want ${expected}/${expectedSpent}`);
      }
      return false;
    }
    if (b.coins < 0) {
      ledgerBad++;
      if (firstLedgerBad.length < 5) firstLedgerBad.push(`${op}: negative coins ${b.coins}`);
      return false;
    }
    return true;
  };

  const KNOWN_BLOCK = new Set([
    'road_restricted', 'water', 'prop', 'slope', 'occupied',
    'not_buildable', 'oob', 'insufficient_coins', 'no_tower', 'max_level',
    'unknown_tower',
  ]);

  for (let op = 0; op < 1000; op++) {
    const roll = rng();
    if (roll < 0.55) {
      // --- placement attempt (legal pool, road pool, or an illegal tile) ---
      const towerId = pick(TOWER_ORDER);
      const poolRoll = rng();
      let tile;
      if (poolRoll < 0.6) tile = pick(groundTiles);
      else if (poolRoll < 0.8) tile = pick(roadTiles); // the road tower may legally land here
      else tile = pick(waterTiles); // always blocked
      const [x, z] = tile;
      const r = b.place(towerId, x, z);
      const legal = b.validityAt(towerId, x, z).valid; // pre-check mirror
      if (r.ok) {
        counts.placeOk++;
        expected -= r.cost;
        expectedSpent += r.cost;
        // cost must be exactly the §4.3 L1 cost; registry must hold the record
        if (r.cost !== TOWERS[towerId].costs[0]) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`place ${towerId}: charged ${r.cost}, §4.3 says ${TOWERS[towerId].costs[0]}`);
        }
        const rec = b.towerAt(x, z);
        if (!rec || rec.towerId !== towerId || rec.level !== 1) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`place ${towerId}@(${x},${z}): registry record wrong`);
        }
      } else {
        counts.placeBlocked++;
        if (!KNOWN_BLOCK.has(r.reason)) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`place: unknown failure reason "${r.reason}"`);
        }
        if (legal && r.reason !== 'insufficient_coins') {
          // a legal, funded tile must never fail for a legality reason
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`place ${towerId}@(${x},${z}): legal tile blocked by "${r.reason}"`);
        }
      }
      audit(`place#${op} ${towerId}@(${x},${z})`);
    } else if (roll < 0.85) {
      // --- hammer upgrade on a random placed tower ---
      const keys = [...b.placedRegistry().keys()];
      if (keys.length === 0) {
        // nothing placed yet — the no-tower failure must be coin-neutral
        const k = pick(groundTiles);
        const r = b.upgrade(k[0], k[1]);
        counts.upgradeBlocked++;
        if (r.ok || r.reason !== 'no_tower') {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`upgrade on empty tile: got ${JSON.stringify(r)}`);
        }
        audit(`upgrade#${op} empty`);
        continue;
      }
      const key = pick(keys);
      const [x, z] = key.split(',').map(Number);
      // Capture level/id BEFORE the call: towerAt() hands out the live
      // record and upgrade() mutates it in place.
      const beforeRec = b.towerAt(x, z);
      const beforeId = beforeRec.towerId;
      const beforeLevel = beforeRec.level;
      const r = b.upgrade(x, z);
      if (r.ok) {
        counts.upgradeOk++;
        expected -= r.cost;
        expectedSpent += r.cost;
        // cost must be the §4.3 incremental cost of the level just bought
        const wantCost = TOWERS[beforeId].costs[beforeLevel];
        if (r.cost !== wantCost) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`upgrade ${beforeId}: charged ${r.cost}, §4.3 says ${wantCost}`);
        }
        if (r.level !== beforeLevel + 1) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`upgrade: level ${r.level} ≠ ${beforeLevel + 1}`);
        }
        const after = b.towerAt(x, z);
        if (!after || after.level !== r.level || after.silhouette.tag !== `${after.towerId}_l${after.level}`) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`upgrade ${after?.towerId}: silhouette tag did not swap`);
        }
      } else {
        counts.upgradeBlocked++;
        if (!KNOWN_BLOCK.has(r.reason)) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`upgrade: unknown failure reason "${r.reason}"`);
        }
        if (r.reason === 'max_level' && beforeLevel !== HAMMER_MAX_LEVEL) {
          ledgerBad++;
          if (firstLedgerBad.length < 5) firstLedgerBad.push(`upgrade: max_level at L${beforeLevel}`);
        }
      }
      audit(`upgrade#${op} ${key}`);
    } else {
      // --- right-click cancel: ghost/hammer disarm, never moves coins ---
      if (rng() < 0.5) b.arm(pick(TOWER_ORDER));
      else b.toggleHammer();
      const coinsBefore = b.coins;
      const r = b.cancel();
      counts.cancel++;
      if (!r.ok || r.coins !== coinsBefore || b.ghost.engaged) {
        ledgerBad++;
        if (firstLedgerBad.length < 5) firstLedgerBad.push(`cancel#${op}: ${JSON.stringify(r)} engaged=${b.ghost.engaged}`);
      }
      audit(`cancel#${op}`);
    }
  }

  if (ledgerBad > 0) {
    fail(`cost conservation: ${ledgerBad} ledger violation(s) — ${firstLedgerBad.join(' | ')}`);
  } else if (counts.placeOk < 100) {
    fail(`cost conservation: only ${counts.placeOk} successful placements in 1000 ops — the run proves too little`);
  } else {
    ok(
      `cost conservation: 1000 ops (${counts.placeOk} placed, ${counts.placeBlocked} blocked placements, ` +
        `${counts.upgradeOk} upgraded, ${counts.upgradeBlocked} blocked upgrades, ${counts.cancel} cancels) — ` +
        `ledger invariant after every op: coins == start − Σ spends (${START} → ${b.coins}, spent ${expectedSpent})`,
    );
  }

  // Funds boundary: exact — one coin short blocks, one coin over allows.
  {
    const [x, z] = groundTiles[0];
    const b2 = createBuilder({ island, coins: TOWERS.barricade.costs[0] - 1 });
    const poor = b2.place('barricade', x, z);
    if (poor.ok || poor.reason !== 'insufficient_coins' || b2.coins !== TOWERS.barricade.costs[0] - 1 || b2.towerCount !== 0) {
      fail(`funds boundary: 1 coin short allowed/wrongly-charged: ${JSON.stringify(poor)}`);
    } else {
      b2.credit(1);
      const rich = b2.place('barricade', x, z);
      if (!rich.ok || rich.cost !== TOWERS.barricade.costs[0] || b2.coins !== 0 || b2.towerCount !== 1) {
        fail(`funds boundary: exact funds failed: ${JSON.stringify(rich)} coins=${b2.coins}`);
      } else {
        ok(`funds boundary: ${TOWERS.barricade.costs[0] - 1} coins blocks, +1 credit places for exactly ${TOWERS.barricade.costs[0]} (ledger to 0)`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// [4] Time stop (D11): the builder never reads the sim clock — placement,
//     upgrades and cancel succeed while time is stopped, tick invariant.
// ---------------------------------------------------------------------------
{
  const clock = createSimClock();
  const b = createBuilder({ island, coins: 5000 });
  // find a valid ground tile + a road tile for the D8 pair
  let gTile = null;
  let rTile = null;
  for (let z = 1; z < grid - 1 && (!gTile || !rTile); z++) {
    for (let x = 1; x < grid - 1; x++) {
      if (!gTile && island.isBuildable(x, z) && tileSlopeOk(island, x, z)) gTile = [x, z];
      if (!rTile && island.isPath(x, z)) rTile = [x, z];
    }
  }
  if (!gTile || !rTile) {
    fail('time stop: no ground/road tile found');
  } else {
    clock.stop();
    const tick0 = clock.tick;
    const bad = [];
    const r1 = b.place('frost_spire', gTile[0], gTile[1]);
    if (!r1.ok) bad.push(`place during stop failed: ${r1.reason}`);
    const r2 = b.upgrade(gTile[0], gTile[1]);
    if (!r2.ok || r2.level !== 2) bad.push(`upgrade during stop failed: ${r2.reason ?? r2.level}`);
    const r3 = b.place('barricade', rTile[0], rTile[1]);
    if (!r3.ok) bad.push(`road placement during stop failed: ${r3.reason}`);
    b.arm('mortar');
    const r4 = b.cancel();
    if (!r4.ok) bad.push('cancel during stop failed');
    // 5 s of stopped frames: step() returns 0, tick frozen — and the build
    // state simply stays where the player left it (nothing integrates).
    let steps = 0;
    for (let i = 0; i < 300; i++) {
      if (clock.step(1 / 60) === 0) steps++;
    }
    if (steps !== 300 || clock.tick !== tick0) bad.push(`tick not invariant: +${clock.tick - tick0} ticks, ${300 - steps} nonzero steps`);
    if (b.towerCount !== 2) bad.push(`registry lost towers during stop: ${b.towerCount}`);
    clock.start();
    if (clock.step(1 / 60) === 0) bad.push('tick did not resume after start()');
    if (bad.length > 0) fail(`time stop (D11): ${bad.join('; ')}`);
    else ok('time stop (D11): place + upgrade + road place + cancel all succeed while stopped; 300 frames tick-invariant; tick resumes — the builder never reads the clock');
  }
}

// ---------------------------------------------------------------------------
// [5] View-agnostic core: two aim geometries (TD cursor ray vs FPS forward
//     ray) resolving to the same tile must land identically — the core takes
//     tiles, never views; main.js feeds both through the same place().
// ---------------------------------------------------------------------------
{
  // Collect ground tiles for the two runs.
  const ground = [];
  for (let z = 2; z < grid - 2 && ground.length < 40; z += 3) {
    for (let x = 2; x < grid - 2 && ground.length < 40; x += 3) {
      if (island.isBuildable(x, z) && tileSlopeOk(island, x, z)) ground.push([x, z]);
    }
  }
  const bad = [];
  for (let i = 0; i < 20; i++) {
    const [x, z] = ground[i];
    // TD-style aim: the cursor ray lands mid-tile.
    const tdPoint = { x: x + 0.5, z: z + 0.5 };
    // FPS-style aim: the forward ray lands near the tile's far corner —
    // a different world point, the same snapped tile.
    const fpsPoint = { x: x + 0.05, z: z + 0.95 };
    const tdTile = snapTile(tdPoint.x, tdPoint.z);
    const fpsTile = snapTile(fpsPoint.x, fpsPoint.z);
    if (tdTile.x !== x || tdTile.z !== z || fpsTile.x !== x || fpsTile.z !== z) {
      bad.push(`tile ${x},${z}: TD→${JSON.stringify(tdTile)} FPS→${JSON.stringify(fpsTile)}`);
      continue;
    }
    const bTd = createBuilder({ island, coins: 10_000 });
    const bFps = createBuilder({ island, coins: 10_000 });
    const rTd = bTd.place('mortar', tdTile.x, tdTile.z);
    const rFps = bFps.place('mortar', fpsTile.x, fpsTile.z);
    if (!rTd.ok || !rFps.ok || rTd.cost !== rFps.cost || rTd.y !== rFps.y || rTd.coins !== rFps.coins) {
      bad.push(`tile ${x},${z}: TD ${JSON.stringify(rTd)} vs FPS ${JSON.stringify(rFps)}`);
    }
  }
  // The core must not know about views at all (code, not comments).
  const code = stripComments(readFileSync(join(ROOT, 'src', 'build', 'place.js'), 'utf8'));
  const viewRefs = code.match(/\b(viewMode|viewManager|fpsView|tdView|isFps|isTd)\b/g);
  if (viewRefs) bad.push(`place.js references views: ${[...new Set(viewRefs)].join(', ')}`);
  if (bad.length > 0) fail(`view-agnostic core: ${bad.slice(0, 5).join(' | ')}`);
  else ok('view-agnostic: TD-cursor and FPS-forward aim geometries snap to the same tile and place identically (core has zero view references)');
}

// ---------------------------------------------------------------------------
// [6] No tower cap (D13) — behavioural: 300+ funded placements on the real
//     island ALL succeed, including 150 of one family and the road tower
//     (Barricade — the only road type since D55). The economy is the limit.
// ---------------------------------------------------------------------------
{
  const b = createBuilder({ island, coins: 1_000_000_000 });
  // Distinct buildable ground tiles (no props in P4) + two road tiles.
  const ground = [];
  const seen = new Set();
  for (let z = 1; z < grid - 1 && ground.length < 300; z++) {
    for (let x = 1; x < grid - 1 && ground.length < 300; x++) {
      const k = tileKey(x, z);
      if (seen.has(k)) continue;
      if (island.isBuildable(x, z) && tileSlopeOk(island, x, z) && !island.isPath(x, z) && !island.isWater(x, z)) {
        seen.add(k);
        ground.push([x, z]);
      }
    }
  }
  const road = [];
  for (let z = 1; z < grid - 1 && road.length < 1; z++) {
    for (let x = 1; x < grid - 1 && road.length < 1; x++) {
      if (island.isPath(x, z)) road.push([x, z]);
    }
  }
  if (ground.length < 300 || road.length < 1) {
    fail(`D13 stress: tile supply too small (buildable ${ground.length}, road ${road.length})`);
  } else {
    const bad = [];
    let spentExpect = 0;
    // 150 frost spires — no per-family limit may exist.
    for (let i = 0; i < 150; i++) {
      const [x, z] = ground[i];
      const r = b.place('frost_spire', x, z);
      spentExpect += TOWERS.frost_spire.costs[0];
      if (!r.ok) bad.push(`frost_spire #${i}@(${x},${z}): ${r.reason}`);
      if (/cap/i.test(r.reason ?? '')) bad.push(`cap-like failure reason: ${r.reason}`);
    }
    // the rest: mixed families, incl. the D8 pair on the road.
    for (let i = 150; i < 300; i++) {
      const [x, z] = ground[i];
      const id = TOWER_ORDER[i % TOWER_ORDER.length];
      const r = b.place(id, x, z);
      spentExpect += TOWERS[id].costs[0];
      if (!r.ok) bad.push(`${id} #${i}@(${x},${z}): ${r.reason}`);
    }
    // The road accepts its one type (D55: the Barricade and nothing else).
    {
      const [x, z] = road[0];
      const r = b.place('barricade', x, z);
      spentExpect += TOWERS.barricade.costs[0];
      if (!r.ok) bad.push(`road tower barricade on road: ${r.reason}`);
    }
    if (b.towerCount !== 301) bad.push(`towerCount ${b.towerCount} ≠ 301`);
    if (b.spent !== spentExpect) bad.push(`spent ${b.spent} ≠ Σ costs ${spentExpect}`);
    if (bad.length > 0) fail(`D13 stress: ${bad.length} failure(s) — ${bad.slice(0, 5).join(' | ')}`);
    else {
      ok(`D13 (behavioural): 301 funded placements all succeed (150× one family, mixed 150, the road tower) — spent ${b.spent.toLocaleString()} coins, no cap anywhere; the economy is the only limit`);
    }
  }
}

// ---------------------------------------------------------------------------
// [7] Path-tile overlap (CR t_bac04472): the occupancy law is universal —
//     an occupied road tile refuses ANY second placement (reason 'occupied').
//     The road type (D8/D55: the Barricade alone) is an exemption from
//     "ground only", NOT from one-structure-per-tile. Before the fix,
//     classifyTile classified 'path' before 'overlap', so a second road
//     structure silently overwrote the first in the placed registry (P8
//     repro: two road types on the same tile — the first structure vanished
//     while its mesh/funds bookkeeping had already moved on). Pins: refusal,
//     registry kept, ledger atomic, D14 rebuild on the road still legal.
// ---------------------------------------------------------------------------
{
  let roadTile = null;
  for (let z = 1; z < grid - 1 && !roadTile; z++) {
    for (let x = 1; x < grid - 1 && !roadTile; x++) {
      if (island.isPath(x, z)) roadTile = [x, z];
    }
  }
  if (!roadTile) {
    fail('path-tile overlap: no road tile on the committed island');
  } else {
    const [x, z] = roadTile;
    const bad = [];
    const b = createBuilder({ island, coins: 100_000 });

    // First placement on the empty road tile: the road type still lands
    // (regression guard — the fix must not break legal road placement).
    const r1 = b.place('barricade', x, z);
    if (!r1.ok) bad.push(`first road placement (barricade): ${r1.reason}`);
    const coins0 = b.coins;
    const spent0 = b.spent;

    // Classification: an occupied road tile is 'overlap', never 'path'.
    const cls = classifyTile(island, x, z, { occupied: b.placedRegistry() });
    if (cls !== 'overlap') bad.push(`classifyTile(occupied road tile) → '${cls}', want 'overlap'`);

    // Second placement, SAME type (the P8 repro shape): refused — no
    // replace-in-place, no silent overwrite of the registry entry.
    const r2 = b.place('barricade', x, z);
    if (r2.ok) bad.push('barricade on the occupied road tile: ACCEPTED — silent-overwrite regression');
    else if (r2.reason !== 'occupied') bad.push(`same-type re-place on occupied road tile: reason '${r2.reason}', want 'occupied'`);

    // A ground tower on the occupied road tile: refused too (occupancy
    // fires before the road-type law — the precedence the fix pins).
    const r4 = b.place('frost_spire', x, z);
    if (r4.ok || r4.reason !== 'occupied') {
      bad.push(`ground tower on occupied road tile: ${JSON.stringify({ ok: r4.ok, reason: r4.reason })}`);
    }

    // The refusals are atomic: registry keeps the FIRST structure, the
    // ledger does not move.
    const rec = b.towerAt(x, z);
    if (!rec || rec.towerId !== 'barricade' || rec.level !== 1) {
      bad.push(`registry after refusals: ${JSON.stringify(rec)}`);
    }
    if (b.towerCount !== 1) bad.push(`towerCount ${b.towerCount} ≠ 1 after refusals`);
    if (b.coins !== coins0 || b.spent !== spent0) {
      bad.push(`ledger moved on refused placements: coins ${b.coins} ≠ ${coins0}, spent ${b.spent} ≠ ${spent0}`);
    }

    // D14 unaffected: destroy → ruin voucher → rebuild on the road tile
    // (same type at 50 %).
    const rm = b.removeTower(x, z);
    if (!rm.ok) bad.push(`removeTower on road tile: ${rm.reason}`);
    const coins1 = b.coins;
    const r5 = b.place('barricade', x, z);
    const wantCost = Math.round(TOWERS.barricade.costs[0] * TOWER_REBUILD_FRACTION);
    if (!r5.ok || r5.rebuilt !== true || r5.cost !== wantCost) {
      bad.push(`road-tile rebuild: ${JSON.stringify({ ok: r5.ok, reason: r5.reason, cost: r5.cost, rebuilt: r5.rebuilt })}`);
    } else if (coins1 - b.coins !== wantCost) {
      bad.push(`road-tile rebuild ledger moved ${coins1 - b.coins} ≠ ${wantCost}`);
    }

    if (bad.length > 0) {
      fail(`path-tile overlap (CR t_bac04472): ${bad.join(' | ')}`);
    } else {
      ok(
        `path-tile overlap: the occupied road tile (${x},${z}) refuses every second placement — ` +
          `same type and ground towers both get 'occupied'; registry keeps the first structure, ledger atomic; ` +
          `first road placement + D14 rebuild (${wantCost} = 50 % of base) still legal`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// [8] D31 barricade orientation law (owner: "the barricade is often not
//     facing the path : it should always be perpendicular to the path").
//     On a path tile the placement snaps the barricade yaw so its blocking
//     axis (the model's local X — the 2.6 m wall of the B0 model) is
//     PERPENDICULAR to the local path tangent: the barricade faces along the
//     path and blocks enemies crossing it. The tangent is the committed
//     corridor route data (island.path.centerline).
// ---------------------------------------------------------------------------
{
  // (a)+(b) Property test across EVERY in-band path tile: the snapped yaw
  // must be perpendicular to the local tangent (blocking axis · tangent = 0)
  // and face along it (face normal · tangent = 1); the tangent-coverage
  // spread proves the sample is not vacuous (U-turns + diagonal legs).
  let tiles = 0;
  let nullTangent = 0;
  let maxPerp = 0;
  let maxFace = 0;
  const octants = new Map(); // octant → tile count
  const samples = new Map(); // octant → first tile with that tangent direction
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      if (!island.isPath(x, z)) continue;
      const t = pathTangentAt(island, x, z);
      if (!t) {
        nullTangent++;
        continue;
      }
      const yaw = barricadeYawAt(island, x, z);
      // rotation.y = θ maps local +X to (cos θ, 0, −sin θ) and local +Z to
      // (sin θ, 0, cos θ) under the renderer's Y-up convention.
      maxPerp = Math.max(maxPerp, Math.abs(Math.cos(yaw) * t.x - Math.sin(yaw) * t.z));
      maxFace = Math.max(maxFace, Math.abs(Math.sin(yaw) * t.x + Math.cos(yaw) * t.z - 1));
      const oct = ((Math.round(Math.atan2(t.z, t.x) / (Math.PI / 4)) % 8) + 8) % 8;
      octants.set(oct, (octants.get(oct) ?? 0) + 1);
      if (!samples.has(oct)) samples.set(oct, [x, z]);
      tiles++;
    }
  }
  const bad = [];
  if (nullTangent > 0) bad.push(`${nullTangent} path tile(s) without a route tangent`);
  if (tiles !== meta.pathTiles) bad.push(`tangent coverage ${tiles} ≠ meta.pathTiles ${meta.pathTiles}`);
  if (maxPerp > 1e-9) bad.push(`max |blockingAxis·tangent| = ${maxPerp.toExponential(2)} > 1e-9`);
  if (maxFace > 1e-9) bad.push(`max |faceNormal·tangent − 1| = ${maxFace.toExponential(2)} > 1e-9`);
  if (octants.size < 4) bad.push(`tangent coverage only ${octants.size} octant(s) — sample vacuous`);
  if (bad.length > 0) {
    fail(`barricade orientation property test: ${bad.join(' | ')}`);
  } else {
    ok(
      `barricade orientation (a)+(b): all ${tiles} in-band path tiles — max |blockingAxis·tangent| = ${maxPerp.toExponential(1)}, ` +
        `max |faceNormal·tangent − 1| = ${maxFace.toExponential(1)} (machine precision); tangent spread over ${octants.size} octants ` +
        `[${[...octants.entries()].sort((p, q) => p[0] - q[0]).map(([k, v]) => `${k}:${v}`).join(' ')}]`,
    );
  }

  // (c) Placement records the snap: one barricade per tangent octant on the
  // real island, plus the unchanged cases (off-path barricade) and the D55
  // road law (every other tower is refused on a path tile).
  {
    const bad2 = [];
    const b = createBuilder({ island, coins: 100_000 });
    for (const [oct, [x, z]] of samples) {
      const r = b.place('barricade', x, z);
      if (!r.ok) {
        bad2.push(`octant ${oct} barricade @(${x},${z}): ${r.reason}`);
        continue;
      }
      const rec = b.towerAt(x, z);
      const t = pathTangentAt(island, x, z);
      const want = barricadeYawAt(island, x, z);
      if (rec.yaw !== want) {
        bad2.push(`octant ${oct} @( ${x},${z}): rec.yaw ${rec.yaw} ≠ law ${want}`);
      } else if (Math.abs(Math.cos(rec.yaw) * t.x - Math.sin(rec.yaw) * t.z) > 1e-9) {
        bad2.push(`octant ${oct} @( ${x},${z}): recorded yaw not perpendicular to the local tangent`);
      }
    }
    // Off-path: placement behaviour unchanged — a buildable ground tile
    // takes a barricade with yaw 0 (no route tangent there).
    let groundTile = null;
    for (let z = 1; z < grid - 1 && !groundTile; z++) {
      for (let x = 1; x < grid - 1 && !groundTile; x++) {
        if (island.isPath(x, z)) continue;
        if (checkPlacement(island, 'barricade', x, z, { occupied: b.placedRegistry() }).valid) {
          groundTile = [x, z];
        }
      }
    }
    if (!groundTile) {
      bad2.push('no buildable ground tile found for the off-path case');
    } else {
      const [gx, gz] = groundTile;
      const r = b.place('barricade', gx, gz);
      if (!r.ok) bad2.push(`off-path barricade @( ${gx},${gz}): ${r.reason}`);
      else if (b.towerAt(gx, gz).yaw !== 0) {
        bad2.push(`off-path barricade @( ${gx},${gz}): yaw ${b.towerAt(gx, gz).yaw} ≠ 0 — off-path behaviour changed`);
      }
    }
    // D55: the road is the Barricade's alone — every other tower is refused
    // on a path tile with `road_required`-class reason 'road_restricted', and
    // the refusal is tile-granular (the same tower is legal beside the road).
    let freePath = null;
    for (let z = 1; z < grid - 1 && !freePath; z++) {
      for (let x = 1; x < grid - 1 && !freePath; x++) {
        if (island.isPath(x, z) && b.validityAt('barricade', x, z).valid) freePath = [x, z];
      }
    }
    if (!freePath) {
      bad2.push('no free path tile found for the D55 road-law case');
    } else {
      const [px, pz] = freePath;
      const offenders = TOWER_ORDER.filter((id) => id !== 'barricade').filter((id) => {
        const chk = checkPlacement(island, id, px, pz, { occupied: b.placedRegistry() });
        return chk.valid || chk.reason !== 'road_restricted';
      });
      if (offenders.length > 0) {
        bad2.push(`D55 road law: the path tile (${px},${pz}) still accepts ${offenders.join(', ')}`);
      }
    }
    if (bad2.length > 0) {
      fail(`barricade orientation placement: ${bad2.join(' | ')}`);
    } else {
      ok(
        `barricade orientation (c): ${samples.size} octant-sampled path tiles record the snapped yaw (perpendicular, faces along the path); ` +
          `off-path barricade @( ${groundTile ? groundTile.join(',') : '?' }) keeps yaw 0; ` +
          `D55 road law: path tile (${freePath ? freePath.join(',') : '?'}) refuses the other ${TOWER_ORDER.length - 1} towers (` +
          `road_restricted) and accepts only the Barricade`,
      );
    }
  }

  // (d) Renderer wiring source scan: the ghost preview, the placed mesh and
  // the per-frame aim sync all read the ONE ghost.js law (barricadeYawAt →
  // rec.yaw); place.js records it from the same module. No second law.
  {
    const bad3 = [];
    const mainSrc = stripComments(readFileSync(join(ROOT, 'src', 'main.js'), 'utf8'));
    const placeSrc = stripComments(readFileSync(join(ROOT, 'src', 'build', 'place.js'), 'utf8'));
    if (!/import\s*{[^}]*\bbarricadeYawAt\b[^}]*}\s*from\s*'\.\/build\/ghost\.js'/.test(mainSrc)) {
      bad3.push('main.js does not import barricadeYawAt from build/ghost.js');
    }
    if (!/ghostMesh\.rotation\.y\s*=[\s\S]{0,200}?barricadeYawAt\(/.test(mainSrc)) {
      bad3.push('the ghost preview does not show the snapped orientation (ghostMesh.rotation.y ← barricadeYawAt)');
    }
    if (!/rec\.towerId === 'barricade'[\s\S]{0,200}?rotation\.y\s*=\s*rec\.yaw/.test(mainSrc)) {
      bad3.push('syncTowerMeshes does not apply the recorded snap yaw to the barricade mesh');
    }
    if (!/rec\.towerId === 'barricade'\)\s*continue/.test(mainSrc)) {
      bad3.push('syncTowerAims does not exempt the barricade — the per-frame aim sync would overwrite the snap');
    }
    if (!/import\s*{[^}]*\bbarricadeYawAt\b[^}]*}\s*from\s*'\.\/ghost\.js'/.test(placeSrc)) {
      bad3.push('place.js does not import barricadeYawAt from ghost.js');
    }
    if (!/towerId === 'barricade'[\s\S]{0,120}?rec\.yaw = barricadeYawAt\(island, x, z\)/.test(placeSrc)) {
      bad3.push('place.js does not record the snapped yaw on the barricade registry record');
    }
    if (bad3.length > 0) {
      fail(`barricade orientation wiring: ${bad3.join(' | ')}`);
    } else {
      ok(
        'barricade orientation (d): one law — ghost.js barricadeYawAt; place.js records rec.yaw; main.js ghost preview + placed mesh read it; the per-frame aim sync exempts the barricade',
      );
    }
  }
}

// ---------------------------------------------------------------------------
// [9] D66 (V3-D) — BUILDING CUBES extend the legality matrix. The pickaxe
//     cluster's placement law (player/pickaxe.js — the exact core main.js
//     runs) against the committed island: the owner's OOB ruling ("the path
//     should be non buildable") is the first terrain law, water/spawn/prop/
//     tower tiles refuse, a cube floats nowhere, and STACKING on a cube is
//     accepted (stairs and shortcuts are the point).
// ---------------------------------------------------------------------------
{
  const bad = [];

  // Fixtures on the real island.
  let pathTile = null;
  let waterTile = null;
  let spawnTile = null;
  let groundTile = null;
  for (let z = 1; z < grid - 1 && (!pathTile || !waterTile || !spawnTile || !groundTile); z++) {
    for (let x = 1; x < grid - 1; x++) {
      if (!pathTile && island.isPath(x, z) && island.heightAt(x, z) >= 1) pathTile = [x, z];
      if (!waterTile && island.isWater(x, z)) waterTile = [x, z];
      if (!spawnTile && island.isSpawnZone(x, z) && island.heightAt(x, z) >= 1) spawnTile = [x, z];
      if (!groundTile && !island.isPath(x, z) && !island.isWater(x, z) && !island.isSpawnZone(x, z)
        && island.heightAt(x, z) >= 2) groundTile = [x, z];
    }
  }
  const missing = Object.entries({ pathTile, waterTile, spawnTile, groundTile })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length > 0) {
    fail(`[9] cube matrix fixtures missing: ${missing.join(', ')}`);
  } else {
    const cubes = createCubeStore();
    const pick = createPickaxe({
      island,
      cubes,
      removeVoxel: (x, y, z) => island.removeVoxel(x, y, z),
      credit: () => {},
    });
    const surf = island.surfaceY(groundTile[0], groundTile[1]); // the ground cell above the soil
    const gx = groundTile[0];
    const gz = groundTile[1];
    const rows = [
      ['path', pathTile[0], island.heightAt(pathTile[0], pathTile[1]), pathTile[1], {}, false, 'path_not_buildable'],
      ['water', waterTile[0], Math.max(1, island.heightAt(waterTile[0], waterTile[1])), waterTile[1], {}, false, 'water'],
      ['spawn', spawnTile[0], island.heightAt(spawnTile[0], spawnTile[1]), spawnTile[1], {}, false, 'spawn_zone'],
      ['oob', -3, 4, 10, {}, false, 'oob'],
      // A free-standing air cell with air below it — nothing to stand on.
      ['floating', gx, surf + 6, gz, { propAt: null, towerAt: null }, false, 'floating'],
      // The ground cell itself is placeable (no prop / tower / cube on it).
      ['ground', gx, surf, gz, { propAt: null, towerAt: null }, true, null],
      ['prop', gx, surf, gz, { propAt: () => true, towerAt: null }, false, 'prop'],
      ['tower', gx, surf, gz, { propAt: null, towerAt: () => ({ towerId: 'bolt_turret' }) }, false, 'tower'],
    ];
    let checked = 0;
    for (const [label, x, y, z, ctx, wantValid, wantReason] of rows) {
      const r = checkCubePlacement(island, x, y, z, { cubes, ...ctx });
      checked++;
      if (r.valid !== wantValid || r.reason !== wantReason) {
        bad.push(`${label}: got valid=${r.valid} reason=${r.reason}, want valid=${wantValid} reason=${wantReason}`);
      }
    }
    // Stacking: a cube on the ground cell accepts a second cube on its top —
    // and the SAME cell refuses a duplicate (one cube per cell).
    pick.addInventory(2);
    const first = pick.placeCube(gx, surf, gz);
    if (!first.ok) bad.push(`stack: first cube refused (${first.reason})`);
    const dup = pick.placeCube(gx, surf, gz);
    if (dup.ok || dup.reason !== 'occupied') bad.push(`stack: duplicate cell accepted/other reason (${dup.reason})`);
    const stacked = pick.placeCube(gx, surf + 1, gz);
    if (!stacked.ok) bad.push(`stack: cube on a cube refused (${stacked.reason}) — stairs must be placeable`);
    // Mining a placed cube returns it to the inventory (D66): swing straight
    // down — the top cube of the stack is the first thing on the ray.
    const invBefore = pick.inventory;
    let recovered = null;
    for (let i = 0; i < 3; i++) {
      recovered = pick.swing({
        origin: { x: gx + 0.5, y: surf + 4.5, z: gz + 0.5 },
        dir: { x: 0, y: -1, z: 0 },
      });
    }
    if (!(recovered && recovered.kind === 'cube' && recovered.broke)) {
      bad.push(`mine-back: 3 swings did not break the placed cube (${recovered && recovered.kind}/${recovered && recovered.broke})`);
    } else if (pick.inventory !== invBefore + 1) {
      bad.push(`mine-back: inventory ${pick.inventory} ≠ ${invBefore} + 1`);
    }
    if (cubes.size !== 1) bad.push(`registry drift: ${cubes.size} cubes standing after the mine-back (want 1)`);

    if (bad.length > 0) {
      fail(`[9] D66 cube legality matrix: ${bad.join(' | ')}`);
    } else {
      ok(
        `[9] D66 cube matrix: ${checked} cells — path (${pathTile}) REJECTED (owner OOB), water, spawn zone (D45), prop, tower, oob, ` +
          `floating all refused; ground accepted; stacking on a cube accepted (stairs); one cube per cell; mining a placed cube returns it (3 hits)`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
if (failures > 0) {
  console.log(`\nG6 BUILD: RED — ${failures} failure(s).`);
  process.exit(1);
}
console.log(
  '\nG6 BUILD: GREEN — §4.3 catalog exact (ten towers), 10×6 legality matrix matches §4.3/D8/D55, coin ledger conserved across 1000 ops, placement live during time stop (D11), view-agnostic core, 301 placements with no cap (D13), occupied road tiles refuse a second structure (CR t_bac04472), barricades snap perpendicular to the path tangent on every in-band tile (D31).',
);
process.exit(0);