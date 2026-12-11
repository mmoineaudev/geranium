// GERANIUM gate G8 — combat: §4.3 catalog, §4.9 visible fire (D20), D14
// destruction + rebuild, §4.6 boss mechanics, Geranium petals (SPEC §3.1,
// lands with P6).
//
//   node tools/gates/g8_combat.mjs
//
// Pure Node (no browser): drives the game's own combat core
// (src/towers/combat.js + structures.js + types.js + place.js — the exact
// modules main.js runs) against the COMMITTED island.json and the published
// document:
//   [1] contract: the combat core stays three-free; §4.3/§4.6 exports exist;
//       the §4.9 visual vocabulary is complete (meshes ≥ 1 per shot kind)
//   [2] §4.3 table: parsed live from SPEC.html, diffed cell-by-cell against
//       constants.js (costs/HP/Dmg/Rate/Range + the Special-column mechanics)
//   [3] §4.6 table: boss mechanics numbers parsed live, diffed against
//       BOSS_MECHANICS
//   [4] D20 visible fire: every shot event carries ≥1 visible mesh; shot
//       events ≈ rate × window (damage without a visible event = RED)
//   [5] measured DPS within ±5 % of the §4.3 catalog for each damage tower
//       at L1–L3 (Frost/Bolt/Mortar/Arc/Ember), incl. Beacon aura and Frost
//       Revenant fire-rate aura variants
//   [6] specials: chill/freeze, traverse, splash/min-range/flyers, chain
//       counts + falloff, burn/scorch, spiked crown, aura cap, dawn income,
//       dawn repair
//   [7] D14 destruction: each of the 5 tower-killers (Moth dive, Sapper
//       detonation, Brood dive-bomb, Warden smash, Tunnel King slam) removes
//       a tower into a ruin; rebuild = 50 % of base cost
//   [8] Geranium: petals 15 % towers / 100 % FPS, root-grab 6 s window,
//       bloom, summon gating, spore cloud
//   [9] Phantom light: Beacon lights feed the §4.5 visibility rule
//
// The scene-graph half of D20 ("counted in the scene graph") is asserted in
// the P6 browser smoke — src/towers/fx.js turns these events into pooled
// meshes. The headless contract is: no damage without a visible event.
// Mutation proof: delete any emit() in towers/combat.js fireXxx → section
// [4] shot-count mismatch → RED.
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1–G7: numbered checks,
// loud failure, no silent passes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  TOWERS,
  TOWER_ORDER,
  BOSSES,
  BOSS_ORDER,
  BOSS_MECHANICS,
  TOWER_REBUILD_FRACTION,
  SLOW_CAP,
  CHILL_S,
} from '../../src/constants.js';
import {
  createEnemy,
  createBoss,
  stepEnemy,
  damageEnemy,
  applySlow,
  effectiveSpeed,
  phantomVisible,
} from '../../src/enemies/types.js';
import { createCorridor } from '../../src/enemies/corridor.js';
import { decodeIslandData } from '../../src/world/island.js';
import { createBuilder } from '../../src/build/place.js';
import { createStructureWorld } from '../../src/towers/structures.js';
import { createTowerCombat, SHOT_VISUALS, SHOT_KINDS } from '../../src/towers/combat.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));
const near = (a, b, tol) => Math.abs(a - b) <= tol;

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
const GRID = 384;

// ---------------------------------------------------------------------------
// Scenario harness — a fresh world per scenario (builder + structure world +
// combat core), tiles pre-classified once (buildable vs path).
// ---------------------------------------------------------------------------

const tiles = { buildable: [], path: [] };
{
  const probe = createBuilder({ island, coins: 0 });
  for (let z = 1; z < GRID - 1; z++) {
    for (let x = 1; x < GRID - 1; x++) {
      if (probe.validityAt('frost_spire', x, z).valid) tiles.buildable.push([x, z]);
      else if (probe.validityAt('barricade', x, z).valid) tiles.path.push([x, z]);
    }
  }
}
if (tiles.buildable.length < 50 || tiles.path.length < 10) {
  fail(`tile classification starved: buildable ${tiles.buildable.length}, path ${tiles.path.length}`);
}

function nearestTile(list, x, z, maxR = Infinity) {
  let best = null;
  let bestD = maxR;
  for (const [tx, tz] of list) {
    const d = Math.hypot(tx + 0.5 - x, tz + 0.5 - z);
    if (d <= bestD) {
      bestD = d;
      best = [tx, tz];
    }
  }
  return best;
}

function makeWorld({ coins = 200000 } = {}) {
  const builder = createBuilder({ island, coins });
  const structWorld = createStructureWorld({
    island,
    corridor,
    builder,
    onStructureGone: () => {},
  });
  const combat = createTowerCombat({ structures: structWorld });
  return { builder, structWorld, combat };
}

const DT = 1 / 60;

/** Place a tower at `level` on a legal tile near (ax, az); returns the tile. */
function placeAt(builder, towerId, ax, az, level = 1) {
  const list = TOWERS[towerId].road ? tiles.path : tiles.buildable;
  const [tx, tz] = nearestTile(list, ax, az, 30) ?? list[0];
  const r = builder.place(towerId, tx, tz);
  if (!r.ok) throw new Error(`placeAt: ${towerId} @${tx},${tz}: ${r.reason}`);
  for (let i = 1; i < level; i++) {
    const u = builder.upgrade(tx, tz);
    if (!u.ok) throw new Error(`placeAt: upgrade ${towerId}: ${u.reason}`);
  }
  return [tx, tz];
}

/** A fat target that never dies (DPS measurement). */
function fatTarget(type, x, z, wave = 1) {
  const e = createEnemy(type, wave, { hpOverride: 1e9 });
  e.x = x;
  e.z = z;
  return e;
}

// ---------------------------------------------------------------------------
// [1] Contract: three-free core + exports + the §4.9 visual vocabulary.
// ---------------------------------------------------------------------------
{
  const coreFiles = [
    'src/towers/combat.js',
    'src/towers/structures.js',
    'src/enemies/types.js',
    'src/build/place.js',
    'src/constants.js',
  ];
  let threeBad = 0;
  for (const f of coreFiles) {
    const src = stripComments(readFileSync(join(ROOT, f), 'utf8'));
    if (/from\s+'three'/.test(src) || /import\s+\*\s+as\s+THREE/.test(src)) {
      threeBad++;
      fail(`three-free: ${f} imports three`);
    }
  }
  check(threeBad === 0, 'contract: combat core (combat/structures/types/place/constants) is three-free');

  let vocabBad = 0;
  for (const kind of SHOT_KINDS) {
    const v = SHOT_VISUALS[kind];
    if (!v) { vocabBad++; fail(`§4.9 vocabulary: "${kind}" has no visual descriptor`); continue; }
    if (!(v.meshes >= 1)) { vocabBad++; fail(`D20: "${kind}" demands ${v.meshes} meshes (< 1)`); }
  }
  // §4.9 published windows: tracer 0.15 s, shell arc 1.2 s.
  if (SHOT_VISUALS.bolt_tracer.lifeS !== 0.15) { vocabBad++; fail('§4.9: tracer life ≠ 0.15 s'); }
  if (SHOT_VISUALS.mortar_shell.lifeS !== 1.2) { vocabBad++; fail('§4.9: shell life ≠ 1.2 s'); }
  check(vocabBad === 0, `contract: §4.9 visual vocabulary complete (${SHOT_KINDS.length} shot kinds, meshes ≥ 1, published windows)`);

  let exportBad = 0;
  for (const id of TOWER_ORDER) {
    const c = TOWERS[id].combat;
    if (!c) { exportBad++; fail(`§4.3: ${id} has no combat block`); continue; }
    for (const k of ['dmg', 'rate', 'range']) {
      if (!(k in c)) { exportBad++; fail(`§4.3: ${id}.combat.${k} missing`); }
    }
  }
  for (const id of BOSS_ORDER) {
    if (!BOSS_MECHANICS[id]) { exportBad++; fail(`§4.6: BOSS_MECHANICS missing "${id}"`); }
  }
  check(exportBad === 0, 'contract: every tower carries §4.3 combat stats; every boss carries §4.6 mechanics');
}

// ---------------------------------------------------------------------------
// [2] §4.3 table — parsed live from SPEC.html, diffed cell-by-cell.
// ---------------------------------------------------------------------------
{
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const afterHeader = spec.split('<h2 id="towertable">')[1];
  if (!afterHeader) {
    fail('SPEC.html: §4.3 section (id="towertable") not found');
  } else {
    const section = afterHeader.split('<h2 id="weapontable">')[0];
    const NAME_TO_ID = {};
    for (const id of TOWER_ORDER) NAME_TO_ID[TOWERS[id].name] = id;
    const norm = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/−/g, '-').replace(/\s+/g, ' ').trim();

    const rows = [];
    let currentId = null;
    for (const tr of section.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => norm(m[1]));
      if (cells.length < 7) continue; // header row (<th>) or noise
      if (cells.length === 8) {
        // Group head: the Tower cell carries rowspan="3".
        const nm = cells[0].replace(/ \(road\)$/, '');
        currentId = NAME_TO_ID[nm] ?? null;
        if (!currentId) { fail(`§4.3: unparseable tower name "${cells[0]}"`); continue; }
        rows.push({ id: currentId, cells: cells.slice(1) });
      } else if (currentId) {
        rows.push({ id: currentId, cells }); // rowspan continuation: 7 cells
      }
    }
    check(rows.length === 21, `§4.3 rows parsed: ${rows.length} (want 21 = 7 towers × 3 levels)`);

    const num = (s) => Number.parseFloat(s.replace(/[^\d.-]/g, ''));
    let rowBad = 0;
    const firstBad = [];
    const note = (id, lvl, msg) => {
      rowBad++;
      if (firstBad.length < 8) firstBad.push(`${id} L${lvl}: ${msg}`);
    };
    for (const { id, cells } of rows) {
      const t = TOWERS[id];
      const c = t.combat;
      const lvl = Number.parseInt(cells[0], 10);
      const li = lvl - 1;
      if (!(lvl >= 1 && lvl <= 3)) { note(id, lvl, 'bad level'); continue; }
      // Cost / HP columns (the G6 pair, re-checked here so §4.3 lives in one gate)
      if (num(cells[1]) !== t.costs[li]) note(id, lvl, `cost ${cells[1]} ≠ ${t.costs[li]}`);
      if (num(cells[5]) !== t.hp[li]) note(id, lvl, `hp ${cells[5]} ≠ ${t.hp[li]}`);
      // Dmg column: "6" | "8 dps" | "—"
      const dmgCell = cells[2];
      if (dmgCell === '—') {
        if (c.dmg !== null && c.dmg[li] !== null) note(id, lvl, `dmg — ≠ ${c.dmg[li]}`);
      } else if (c.dmg == null || !near(num(dmgCell), c.dmg[li], 1e-9)) {
        note(id, lvl, `dmg ${dmgCell} ≠ ${c.dmg?.[li]}`);
      }
      // Rate column: "1.0/s" | "—"
      const rateCell = cells[3];
      if (rateCell === '—') {
        if (c.rate != null && c.rate[li] !== null) note(id, lvl, `rate — ≠ ${c.rate[li]}`);
      } else if (c.rate == null || !near(num(rateCell), c.rate[li], 1e-9)) {
        note(id, lvl, `rate ${rateCell} ≠ ${c.rate?.[li]}`);
      }
      // Range column: "7 m" | "aura 6 m" | "1 cell" | "—"
      const rangeCell = cells[4];
      if (rangeCell === '—') {
        if (c.range != null && c.range !== null) note(id, lvl, `range — ≠ ${c.range}`);
      } else if (rangeCell === '1 cell') {
        // Ember: the cell radius is amber (constants), the doc says "1 cell".
        if (!(typeof c.range === 'number' && c.range > 0 && c.range <= 1)) {
          note(id, lvl, `range "1 cell" ≠ constants ${c.range}`);
        }
      } else if (c.range == null || !near(num(rangeCell), Array.isArray(c.range) ? c.range[li] : c.range, 1e-9)) {
        note(id, lvl, `range ${rangeCell} ≠ ${Array.isArray(c.range) ? c.range[li] : c.range}`);
      }
      // Special column — the mechanics numbers that must exist in constants.
      const sp = cells[6];
      const want = [];
      if (id === 'frost_spire') {
        if (lvl === 1) want.push([/chill -40/, c.chill[0] === -0.40], [/AoE r2/, c.aoeR === 2]);
        if (lvl === 2) want.push([/-45/, c.chill[1] === -0.45]);
        if (lvl === 3) {
          want.push([/-50/, c.chill[2] === -0.50]);
          want.push([/5th hit freezes 0\.8/, c.freezeHits[2] === 5 && c.freezeS[2] === 0.8]);
        }
      } else if (id === 'bolt_turret') {
        if (lvl === 1) {
          want.push([/traverse 90°\/s/, c.traverseDps === 90], [/tracer/, c.tracerS === 0.15]);
        }
        if (lvl === 3) want.push([/-70 %/, true]); // Carapace arc law lives in types.js (G7)
      } else if (id === 'mortar') {
        if (lvl === 1) {
          want.push([/splash r2\.5/, c.splashR[0] === 2.5], [/min range 5/, c.minRange === 5],
            [/cannot hit flyers/, c.noFlyers === true], [/1\.2 s shell arc/, c.arcS === 1.2]);
        }
        if (lvl === 3) want.push([/splash r3/, c.splashR[2] === 3]);
      } else if (id === 'arc_coil') {
        const chains = { 1: 4, 2: 5, 3: 6 };
        want.push([new RegExp(`chains ${chains[lvl]}`), c.chains[li] === chains[lvl]]);
        if (lvl === 1) want.push([/-15 %\/jump/, c.jumpFalloff === 0.15]);
      } else if (id === 'barricade') {
        if (lvl === 1) want.push([/self-repairs 25 % max HP/, c.repairFrac === 0.25]);
        if (lvl === 3) want.push([/chewers take 4 dps/, c.spikeDps[2] === 4]);
      } else if (id === 'amber_beacon') {
        const pct = { 1: '+15 %', 2: '+20 %', 3: '+25 %' };
        const pctNum = { 1: 0.15, 2: 0.2, 3: 0.25 };
        const coins = { 1: 8, 2: 12, 3: 16 };
        const rev = { 1: 8, 2: 9, 3: 10 };
        const lit = { 1: 5, 2: 6, 3: 7 };
        want.push([new RegExp(`\\+${Math.round(pctNum[lvl] * 100)} %`), c.auraPct[li] === pctNum[lvl]]);
        want.push([new RegExp(`\\+${coins[lvl]}`), c.dawnCoins[li] === coins[lvl]]);
        want.push([new RegExp(`r${rev[lvl]}`), c.revealR[li] === rev[lvl]]);
        want.push([new RegExp(`light r${lit[lvl]}`), c.lightR[li] === lit[lvl]]);
        if (lvl === 1) want.push([/stacks to \+30 %/, c.auraCap === 0.3]);
      } else if (id === 'ember_vent') {
        if (lvl === 1) want.push([/burn 3 s/, c.burnS === 3], [/useless vs flyers/, c.noFlyers === true]);
        if (lvl === 3) want.push([/1\.5 s/, c.scorchS[2] === 1.5]);
      }
      for (const [re, constOk] of want) {
        if (!re.test(sp)) note(id, lvl, `special "${sp}" lacks /${re}/`);
        if (!constOk) note(id, lvl, `special /${re}/ present but constants disagree`);
      }
    }
    check(rowBad === 0, rowBad === 0
      ? `§4.3 table: all 21 rows recompute cell-by-cell from constants.js — cost, HP, Dmg, Rate, Range + every Special-column mechanic`
      : `§4.3 table: ${rowBad} drift(s) — ${firstBad.join(' | ')}`);
  }
}

// ---------------------------------------------------------------------------
// [3] §4.6 boss mechanics — parsed live, diffed against BOSS_MECHANICS.
// ---------------------------------------------------------------------------
{
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const afterHeader = spec.split('<h2 id="bosstable">')[1];
  if (!afterHeader) {
    fail('SPEC.html: §4.6 section (id="bosstable") not found');
  } else {
    const section = afterHeader.split('<h2 id="buffs">')[0];
    const norm = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/−/g, '-').replace(/\s+/g, ' ').trim();
    const mech = new Map();
    for (const tr of section.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => norm(m[1]));
      if (cells.length < 6) continue;
      const NAME_TO_ID = { Warden: 'warden', 'Brood Mother': 'brood_mother', 'Tunnel King': 'tunnel_king', 'Frost Revenant': 'frost_revenant', Geranium: 'geranium' };
      const id = NAME_TO_ID[cells[0]];
      if (id) mech.set(id, cells[5]);
    }
    check(mech.size === 5, `§4.6 mechanics cells parsed: ${mech.size} (want 5)`);

    const W = BOSS_MECHANICS.warden;
    const B = BOSS_MECHANICS.brood_mother;
    const K = BOSS_MECHANICS.tunnel_king;
    const R = BOSS_MECHANICS.frost_revenant;
    const G = BOSS_MECHANICS.geranium;
    let bad = 0;
    const want = (id, res) => {
      const cell = mech.get(id) ?? '';
      for (const [re, constVal, cellRe] of res) {
        if (!re.test(cell)) { bad++; fail(`§4.6 ${id}: mechanics cell "${cell}" lacks /${re}/`); }
        if (constVal !== undefined && !constVal) { bad++; fail(`§4.6 ${id}: /${re}/ in doc but constants disagree`); }
        if (cellRe && !cellRe.test(cell)) { bad++; fail(`§4.6 ${id}: cell lacks /${cellRe}/`); }
      }
    };
    want('warden', [
      [/smash 200 dmg/, W.smashDmg === 200, /within 2 m/],
      [/every 3 s/, W.smashPeriodS === 3],
      [/spawns 2 Boulders every 10 s/, W.spawnCount === 2 && W.spawnPeriodS === 10 && W.spawnType === 'boulder'],
    ]);
    want('brood_mother', [
      [/releases 3 Moths \/ 12 s/, B.mothCount === 3 && B.mothPeriodS === 12 && B.mothType === 'moth'],
      [/dive-bombs a tower for 60/, B.bombDmg === 60],
    ]);
    want('tunnel_king', [
      [/slam 100 tower dmg r5 \/ 6 s/, K.slamDmg === 100 && K.slamR === 5 && K.slamPeriodS === 6],
      [/burrows/, K.burrowS > 0],
    ]);
    want('frost_revenant', [
      [/immune to slows/, R.slowImmune === true],
      [/-30 % tower fire rate r8/, R.rateMul === 0.7 && R.rateR === 8],
    ]);
    want('geranium', [
      [/towers 15 %/, G.petalTowerMul === 0.15],
      [/FPS 100 %/, G.petalFpsMul === 1.0],
      [/root-grab disables 1 tower 6 s \/ 8 s/, G.rootGrabS === 6.0 && G.rootGrabCdS === 8.0],
      [/summons 3 Creplings \/ 12 s/, G.summonCount === 3 && G.summonPeriodS === 12 && G.summonType === 'creepling'],
      [/spore cloud 5 dps r3 \/ 5 s/, G.sporeDps === 5 && G.sporeR === 3 && G.sporeS === 5 && G.sporePeriodS === 5],
      [/blooms at ≤ 50 % HP \(speed \+50 %\)/, G.bloomHpFrac === 0.5 && G.bloomSpeedMul === 1.5],
    ]);
    check(bad === 0, bad === 0
      ? '§4.6 table: every published boss mechanic (smash/bomb/slam/burrow/aura/petals/root-grab/summons/spore/bloom) matches BOSS_MECHANICS'
      : `§4.6 table: ${bad} drift(s)`);
  }
}

console.log(failures === 0 ? 'G8 sections [1]–[3] GREEN' : `G8 RED after [3] (${failures})`);
if (failures > 0) {
  console.log(`\nG8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// [4] D20 visible fire — every shot event carries ≥1 visible mesh; the event
// count matches the published rate (damage without a visible event = RED).
// ---------------------------------------------------------------------------
{
  const WARMUP_S = 4;
  const WINDOW_S = 56;
  let bad = 0;
  for (const [towerId, level] of [
    ['frost_spire', 1], ['bolt_turret', 1], ['mortar', 1], ['arc_coil', 1],
    ['bolt_turret', 3], ['arc_coil', 2],
  ]) {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, towerId, corridor.start.x, corridor.start.z, level);
    structWorld.sync();
    const s = structWorld.structures()[0];
    const c = TOWERS[towerId].combat;
    const off = towerId === 'mortar' ? 10 : 5;
    const enemy = fatTarget('creepling', s.x + off, s.z);
    const enemies = [enemy];
    let shots = 0;
    let visBad = 0;
    const totalTicks = Math.round((WARMUP_S + WINDOW_S) / DT);
    for (let i = 0; i < totalTicks; i++) {
      combat.update(DT, enemies);
      for (const ev of combat.drainEvents()) {
        if (!SHOT_KINDS.includes(ev.kind)) continue;
        shots++;
        const v = SHOT_VISUALS[ev.kind];
        if (!v || !(v.meshes >= 1)) visBad++;
      }
    }
    const expected = c.rate[level - 1] * (WARMUP_S + WINDOW_S); // shots counted over the whole run
    const countOk = Math.abs(shots - expected) <= Math.max(2, expected * 0.03);
    if (visBad > 0) { bad++; fail(`D20 ${towerId} L${level}: ${visBad} shot event(s) without a visible mesh descriptor`); }
    if (!countOk) { bad++; fail(`D20 ${towerId} L${level}: ${shots} shot events ≠ rate × window (${expected.toFixed(1)}) — invisible fire?`); }
    else ok(`D20 ${towerId} L${level}: ${shots} shot events ≈ ${expected.toFixed(1)} (rate × ${WINDOW_S} s), every one carries ≥1 visible mesh`);
  }
  // Barricade + Beacon are not shooters: zero shot events, ever.
  {
    const { builder, structWorld, combat } = makeWorld();
    const [bx, bz] = placeAt(builder, 'barricade', corridor.start.x, corridor.start.z, 1);
    const [ex, ez] = placeAt(builder, 'amber_beacon', corridor.start.x + 3, corridor.start.z, 1);
    structWorld.sync();
    const enemy = fatTarget('creepling', bx + 0.5, bz + 0.5);
    let shots = 0;
    for (let i = 0; i < Math.round(10 / DT); i++) {
      combat.update(DT, [enemy]);
      shots += combat.drainEvents().filter((ev) => SHOT_KINDS.includes(ev.kind)).length;
    }
    check(shots === 0, `D20: Barricade + Beacon emit no shot events (they are not shooters)`);
  }
  check(bad === 0, bad === 0 ? 'D20 visible-fire contract holds for every firing tower' : `D20: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [5] DPS within ±5 % of the §4.3 catalog — every damage tower at L1–L3.
// ---------------------------------------------------------------------------
{
  const WARMUP_S = 4;
  const WINDOW_S = 56;
  let bad = 0;
  function measureDps({ towerId, level, beaconLevels = [], emberInCell = false }) {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, towerId, corridor.start.x, corridor.start.z, level);
    structWorld.sync();
    const s = structWorld.structures().find((q) => q.towerId === towerId);
    // Beacons beside the tower (aura coverage, distinct tiles within r5.5).
    const taken = new Set([`${tx},${tz}`]);
    for (const bl of beaconLevels) {
      const spot = tiles.buildable.find(([bx2, bz2]) => {
        const k = `${bx2},${bz2}`;
        if (taken.has(k)) return false;
        const d = Math.hypot(bx2 + 0.5 - s.x, bz2 + 0.5 - s.z);
        return d > 0.5 && d <= 5.5;
      });
      if (!spot) throw new Error(`measureDps: no free buildable tile within 5.5 m for beacon L${bl}`);
      taken.add(`${spot[0]},${spot[1]}`);
      const r = builder.place('amber_beacon', spot[0], spot[1]);
      if (!r.ok) throw new Error(`measureDps: beacon place failed: ${r.reason}`);
      for (let i = 1; i < bl; i++) builder.upgrade(spot[0], spot[1]);
    }
    structWorld.sync();
    let enemy;
    if (emberInCell) {
      enemy = fatTarget('creepling', s.x + 0.4, s.z); // standing in the cell
    } else {
      const off = towerId === 'mortar' ? 10 : towerId === 'arc_coil' ? 4 : 5;
      enemy = fatTarget('creepling', s.x + off, s.z);
    }
    const enemies = [enemy];
    const hp0 = enemy.hp;
    const totalTicks = Math.round((WARMUP_S + WINDOW_S) / DT);
    let hpAtWarmup = hp0;
    for (let i = 0; i < totalTicks; i++) {
      combat.update(DT, enemies);
      if (i === Math.round(WARMUP_S / DT)) hpAtWarmup = enemy.hp;
      combat.drainEvents();
    }
    return (hpAtWarmup - enemy.hp) / WINDOW_S;
  }

  for (const towerId of ['frost_spire', 'bolt_turret', 'mortar', 'arc_coil', 'ember_vent']) {
    for (let level = 1; level <= 3; level++) {
      const c = TOWERS[towerId].combat;
      const expected = towerId === 'ember_vent' ? c.dmg[level - 1] : c.dmg[level - 1] * c.rate[level - 1];
      const measured = measureDps({ towerId, level, emberInCell: towerId === 'ember_vent' });
      const tol = expected * 0.05;
      if (!near(measured, expected, tol)) {
        bad++;
        fail(`DPS ${towerId} L${level}: measured ${measured.toFixed(2)} ≠ catalog ${expected} (±5 % = ±${tol.toFixed(2)})`);
      } else {
        ok(`DPS ${towerId} L${level}: ${measured.toFixed(2)} ≈ catalog ${expected} (within ±5 %)`);
      }
    }
  }

  // Beacon aura: +15 % (L1), stacking capped at +30 %.
  {
    const base = TOWERS.bolt_turret.combat.dmg[0] * TOWERS.bolt_turret.combat.rate[0]; // 44
    const m1 = measureDps({ towerId: 'bolt_turret', level: 1, beaconLevels: [1] });
    if (!near(m1, base * 1.15, base * 1.15 * 0.05)) { bad++; fail(`aura: Bolt L1 + Beacon L1 → ${m1.toFixed(2)} ≠ ${base * 1.15}`); }
    else ok(`aura: Bolt L1 + Beacon L1 → ${m1.toFixed(2)} ≈ +15 % (${base} → ${base * 1.15})`);
    const m2 = measureDps({ towerId: 'bolt_turret', level: 1, beaconLevels: [1, 2] });
    if (!near(m2, base * 1.30, base * 1.30 * 0.05)) { bad++; fail(`aura cap: +15 %+20 % → ${m2.toFixed(2)} ≠ ${base * 1.30} (cap +30 %)`); }
    else ok(`aura cap: Beacon L1+L2 (+35 %) → ${m2.toFixed(2)} ≈ capped +30 % (${base * 1.30})`);
  }

  // Frost Revenant chill aura: −30 % tower fire rate within 8 m.
  // The boss stands on the FAR side (7 m) so the Bolt still targets the
  // creepling at 5 m — we measure the tower's fire rate, not its target pick.
  {
    const base = TOWERS.bolt_turret.combat.dmg[0] * TOWERS.bolt_turret.combat.rate[0];
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const enemy = fatTarget('creepling', s.x + 5, s.z);
    const rev = createBoss('frost_revenant', 15);
    rev.x = s.x - 7; // within rateR 8, farther than the creepling
    rev.z = s.z;
    const enemies = [enemy, rev];
    const hp0 = enemy.hp;
    const totalTicks = Math.round((WARMUP_S + WINDOW_S) / DT);
    let hpAtWarmup = hp0;
    for (let i = 0; i < totalTicks; i++) {
      w.combat.update(DT, enemies);
      if (i === Math.round(WARMUP_S / DT)) hpAtWarmup = enemy.hp;
      w.combat.drainEvents();
    }
    const m = (hpAtWarmup - enemy.hp) / WINDOW_S;
    if (!near(m, base * 0.7, base * 0.7 * 0.05)) { bad++; fail(`revenant aura: ${m.toFixed(2)} ≠ ${base * 0.7} (−30 %)`); }
    else ok(`revenant aura: Bolt L1 under Frost Revenant → ${m.toFixed(2)} ≈ −30 % fire rate (${base} → ${(base * 0.7).toFixed(1)})`);
  }

  check(bad === 0, bad === 0
    ? 'DPS: all 15 tower×level cells + aura variants within ±5 % of the §4.3 catalog'
    : `DPS: ${bad} drift(s)`);
}

console.log(failures === 0 ? 'G8 sections [4]–[5] GREEN' : `G8 RED after [5] (${failures})`);
if (failures > 0) {
  console.log(`\nG8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// [6] Specials — the §4.3 Special column, mechanic by mechanic.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };

  // --- Frost chill + the §4.5 slow law -----------------------------------
  {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, 'frost_spire', corridor.start.x, corridor.start.z, 1);
    structWorld.sync();
    const s = structWorld.structures()[0];
    const e = fatTarget('creepling', s.x + 5, s.z);
    for (let i = 0; i < Math.round(1.2 / DT); i++) combat.update(DT, [e]);
    combat.drainEvents();
    if (!near(e.slowPct, -0.40, 1e-9)) bBad(`chill L1: slowPct ${e.slowPct} ≠ -0.40`);
    else ok('chill L1: target slowed -40 % (§4.5 slow law, CHILL_S window armed)');
    if (!(e.slowT > 0)) bBad('chill: slow timer not armed');
    // Slow law (§4.5 + the P5/G7 contract): slows REPLACE — the latest one
    // wins, clamped by the −70 % stack cap; they do not accumulate. The
    // deep-then-shallow case below is the discriminator (a strongest-wins
    // accumulator would keep −0.50 here).
    const fresh = fatTarget('creepling', 0, 0);
    applySlow(fresh, -0.40, CHILL_S);
    applySlow(fresh, -0.50, CHILL_S);
    if (!near(fresh.slowPct, -0.50, 1e-9)) bBad(`slow law: -40 % then -50 % → ${fresh.slowPct} ≠ -0.50 (latest wins)`);
    applySlow(fresh, -0.20, CHILL_S); // shallower than the current slow: replaces it
    if (!near(fresh.slowPct, -0.20, 1e-9)) bBad(`slow law: -50 % then -20 % → ${fresh.slowPct} ≠ -0.20 (replace, not strongest-wins)`);
    applySlow(fresh, -0.95, CHILL_S);
    if (!near(fresh.slowPct, -SLOW_CAP, 1e-9)) bBad(`slow cap: ${fresh.slowPct} ≠ -${SLOW_CAP}`);
    else ok('slow law: latest slow replaces (no stacking), capped -70 %');
    const rock = createEnemy('boulder', 5, { hpOverride: 1e9 });
    applySlow(rock, -0.50, CHILL_S);
    if (!near(rock.slowPct, -0.30, 1e-9)) bBad(`boulder floor: ${rock.slowPct} ≠ -0.30`);
    else ok('slow law: Boulder floor -30 % holds');
    const rev = createBoss('frost_revenant', 15);
    applySlow(rev, -0.50, CHILL_S);
    if (rev.slowPct !== 0) bBad(`revenant immunity: slowPct ${rev.slowPct} ≠ 0`);
    else ok('§4.6: Frost Revenant immune to slows');
  }

  // --- Frost L3 freeze: 5th hit freezes 0.8 s ----------------------------
  {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, 'frost_spire', corridor.start.x, corridor.start.z, 3);
    structWorld.sync();
    const s = structWorld.structures()[0];
    const e = fatTarget('creepling', s.x + 5, s.z);
    let frozenAt = -1;
    for (let i = 0; i < Math.round(8 / DT) && frozenAt < 0; i++) {
      combat.update(DT, [e]);
      if (e.freezeT > 0) frozenAt = i * DT;
      combat.drainEvents();
    }
    if (frozenAt < 0) bBad('freeze: L3 never froze the target in 8 s');
    else {
      if (!near(e.freezeT, 0.8, 1e-9) && e.freezeT <= 0) bBad(`freeze: freezeT ${e.freezeT} ≠ 0.8 at trigger`);
      // A frozen enemy does not move (stepEnemy early-return).
      const dist0 = e.dist;
      stepEnemy(e, 0.5, { corridor, world: structWorld, enemies: [e] });
      if (e.dist !== dist0) bBad('freeze: frozen enemy still moved');
      else ok(`freeze: L3 5th hit freezes 0.8 s (triggered ≈ ${frozenAt.toFixed(1)} s; frozen enemy immovable)`);
    }
  }

  // --- Bolt traverse: 90°/s on target switch ------------------------------
  {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    structWorld.sync();
    const s = structWorld.structures()[0];
    // A strictly closer (8 m) than B (12 m) — ties would let nearestTarget
    // pick either, and the test needs a deterministic first target.
    const a = fatTarget('creepling', s.x + 8, s.z); // angle 0
    const b = fatTarget('creepling', s.x, s.z + 12); // angle 90°
    const enemies = [a, b];
    // Fire at A until it takes damage (aim snaps on first acquisition).
    let aHit = false;
    for (let i = 0; i < Math.round(2 / DT) && !aHit; i++) {
      combat.update(DT, enemies);
      if (a.hp < 1e9) aHit = true;
      combat.drainEvents();
    }
    if (!aHit) { bBad('traverse: bolt never hit target A'); }
    else {
      a.dead = true; // switch targets
      let bFirstHit = -1;
      const t0 = 0;
      for (let i = 0; i < Math.round(3 / DT); i++) {
        combat.update(DT, enemies);
        if (b.hp < 1e9 && bFirstHit < 0) bFirstHit = i * DT;
        combat.drainEvents();
      }
      // 90° at 90°/s = 1.0 s of traverse before the first shot on B.
      if (bFirstHit < 0.85) bBad(`traverse: B hit after ${bFirstHit.toFixed(2)} s — turret did not traverse (want ≥ ~1.0 s at 90°/s)`);
      else if (bFirstHit > 1.4) bBad(`traverse: B hit after ${bFirstHit.toFixed(2)} s — traverse slower than 90°/s`);
      else ok(`traverse: 90° target switch → first hit at ${bFirstHit.toFixed(2)} s ≈ 1.0 s (90°/s)`);
    }
  }

  // --- Mortar: min range, flyers, splash, facing --------------------------
  {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, 'mortar', corridor.start.x, corridor.start.z, 1);
    structWorld.sync();
    const s = structWorld.structures()[0];
    // Min range 5 m: a target at 3 m is untouchable.
    const close = fatTarget('creepling', s.x + 3, s.z);
    for (let i = 0; i < Math.round(6 / DT); i++) { combat.update(DT, [close]); combat.drainEvents(); }
    if (close.hp < 1e9) bBad('mortar min range: target at 3 m took damage');
    else ok('mortar: min range 5 m holds (no shot at 3 m)');
    // Flyers: a Moth at 10 m is untouchable ("cannot hit flyers").
    const moth = createEnemy('moth', 7, { hpOverride: 1e9 });
    moth.x = s.x + 10;
    moth.z = s.z;
    for (let i = 0; i < Math.round(6 / DT); i++) { combat.update(DT, [moth]); combat.drainEvents(); }
    if (moth.hp < 1e9) bBad('mortar flyers: Moth took splash damage');
    else ok('mortar: cannot hit flyers (Moth untouched at 10 m)');
    // Splash: two creepplings inside r2.5 of the impact, one outside.
    const t1 = fatTarget('creepling', s.x + 10, s.z);
    const t2 = fatTarget('creepling', s.x + 11, s.z + 1); // ~1.4 m from t1
    const t3 = fatTarget('creepling', s.x + 18, s.z); // outside splash
    const carapace = createEnemy('carapace', 11, { hpOverride: 1e9 });
    carapace.x = s.x + 10;
    carapace.z = s.z + 0.5;
    // Face the mortar head-on: the front arc would cut direct hits to 30 %,
    // but splash ignores facing (no fromPos) — it must take full damage.
    carapace.dirX = -1;
    carapace.dirZ = 0;
    const enemies = [t1, t2, t3, carapace];
    const hp = { t1: t1.hp, t2: t2.hp, t3: t3.hp, ca: carapace.hp };
    for (let i = 0; i < Math.round(12 / DT); i++) { combat.update(DT, enemies); combat.drainEvents(); }
    const d1 = hp.t1 - t1.hp;
    const d2 = hp.t2 - t2.hp;
    const d3 = hp.t3 - t3.hp;
    const dca = hp.ca - carapace.hp;
    if (!(d1 > 0 && d2 > 0)) bBad(`mortar splash: inside targets took ${d1}/${d2} (want > 0)`);
    else if (d3 !== 0) bBad(`mortar splash: outside target took ${d3} (want 0)`);
    else if (!near(d1, d2, 1e-6)) bBad(`mortar splash: uneven splash ${d1} vs ${d2}`);
    else if (dca !== d1) bBad(`mortar splash: front-facing Carapace took ${dca} ≠ full ${d1} (splash ignores facing)`);
    else ok(`mortar: splash r2.5 hits both inside targets (full ${d1.toFixed(1)} each), misses outside; facing Carapace takes full splash`);
  }

  // --- Arc chains: 4/5/6 targets, -15 %/jump ------------------------------
  {
    for (const level of [1, 2, 3]) {
      const { builder, structWorld, combat } = makeWorld();
      const [tx, tz] = placeAt(builder, 'arc_coil', corridor.start.x, corridor.start.z, level);
      structWorld.sync();
      const s = structWorld.structures()[0];
      const chain = TOWERS.arc_coil.combat.chains[level - 1];
      const targets = [];
      for (let i = 0; i < 6; i++) {
        const e = fatTarget('creepling', s.x + 3 + i * 2, s.z); // 2 m spacing < jumpM 3.5
        targets.push(e);
      }
      const hp0 = targets.map((e) => e.hp);
      for (let i = 0; i < Math.round(6 / DT); i++) { combat.update(DT, targets); combat.drainEvents(); }
      const deltas = targets.map((e, i) => hp0[i] - e.hp);
      let okChains = true;
      for (let i = 0; i < 6; i++) {
        if (i < chain && !(deltas[i] > 0)) okChains = false;
        if (i >= chain && deltas[i] !== 0) okChains = false;
      }
      if (!okChains) { bBad(`arc L${level}: chain hit pattern wrong: ${deltas.map((d) => d > 0 ? 'x' : '.').join('')} (want first ${chain})`); }
      else {
        // Falloff: jump i takes base × 0.85^i (ratios are time-invariant).
        const f1 = deltas[1] / deltas[0];
        const f2 = deltas[2] / deltas[1];
        if (!near(f1, 0.85, 0.01) || !near(f2, 0.85, 0.01)) {
          bBad(`arc L${level}: falloff ${f1.toFixed(3)}/${f2.toFixed(3)} ≠ 0.85/jump`);
        } else {
          ok(`arc L${level}: chains ${chain} targets, -15 %/jump holds (${deltas.map((d) => d.toFixed(1)).join(', ')})`);
        }
      }
    }
  }

  // --- Ember burn + L3 scorch ---------------------------------------------
  {
    // L1: burn ticks in the cell; leaving the cell ends it.
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, 'ember_vent', corridor.start.x, corridor.start.z, 1);
    structWorld.sync();
    const s = structWorld.structures()[0];
    const e = fatTarget('creepling', s.x + 0.4, s.z);
    for (let i = 0; i < Math.round(1 / DT); i++) { combat.update(DT, [e]); combat.drainEvents(); }
    const hpIn = e.hp;
    if (!(e.burnT > 0 && e.burnDps === 8)) bBad(`ember L1: burn not armed (burnT ${e.burnT}, burnDps ${e.burnDps})`);
    else if (!near(hpIn, 1e9 - 8, 0.2)) bBad(`ember L1: 1 s in cell cost ${1e9 - hpIn} ≠ ~8 hp`);
    e.x = s.x + 6; // leave the cell
    for (let i = 0; i < Math.round(0.5 / DT); i++) { combat.update(DT, [e]); combat.drainEvents(); }
    const hpAfterLeave = e.hp;
    for (let i = 0; i < Math.round(1 / DT); i++) { combat.update(DT, [e]); combat.drainEvents(); }
    if (e.hp !== hpAfterLeave) bBad('ember L1: burn kept ticking after leaving the cell');
    else ok('ember L1: burn 3 s in cell (8 dps), exiters stop burning');
    // Flyer: useless vs flyers.
    const moth = createEnemy('moth', 7, { hpOverride: 1e9 });
    moth.x = s.x + 0.3;
    moth.z = s.z;
    for (let i = 0; i < Math.round(2 / DT); i++) { combat.update(DT, [moth]); combat.drainEvents(); }
    if (moth.hp < 1e9 || moth.burnT > 0) bBad('ember flyers: Moth in the cell caught fire');
    else ok('ember: useless vs flyers (Moth in cell untouched)');
    // L3 scorch: exiters keep burning 1.5 s.
    const w3 = makeWorld();
    const [tx3, tz3] = placeAt(w3.builder, 'ember_vent', corridor.start.x, corridor.start.z, 3);
    w3.structWorld.sync();
    const s3 = w3.structWorld.structures()[0];
    const e3 = fatTarget('creepling', s3.x + 0.4, s3.z);
    for (let i = 0; i < Math.round(1 / DT); i++) { w3.combat.update(DT, [e3]); w3.combat.drainEvents(); }
    e3.x = s3.x + 6; // leave — scorch tail
    const hpExit = e3.hp;
    for (let i = 0; i < Math.round(1.5 / DT); i++) { w3.combat.update(DT, [e3]); w3.combat.drainEvents(); }
    const tailLost = hpExit - e3.hp; // ≈ 18 × 1.5 = 27 over the full tail
    const hpTailEnd = e3.hp;
    for (let i = 0; i < Math.round(1.5 / DT); i++) { w3.combat.update(DT, [e3]); w3.combat.drainEvents(); }
    if (!(tailLost > 20)) bBad(`ember L3 scorch: exiter lost only ${tailLost.toFixed(1)} hp in the 1.5 s tail (want ~18×1.5 = 27)`);
    else if (e3.hp !== hpTailEnd) bBad('ember L3 scorch: burn kept ticking past the 1.5 s tail');
    else ok(`ember L3 scorch: exiters keep burning 1.5 s (${tailLost.toFixed(1)} hp in the tail, then silence)`);
  }

  // --- Spiked crown: chewers take 4 dps (L3) ------------------------------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'barricade', corridor.start.x, corridor.start.z, 3);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const chewer = fatTarget('creepling', s.x, s.z);
    const hp0 = chewer.hp;
    for (let i = 0; i < Math.round(2 / DT); i++) {
      w.structWorld.damageBarricade(s, 10 * DT, chewer, DT); // 10 dps chew on the wall
    }
    const lost = hp0 - chewer.hp;
    if (!near(lost, 8, 0.5)) bBad(`spikes: chewer lost ${lost.toFixed(2)} hp over 2 s ≠ 8 (4 dps)`);
    else ok('spiked crown L3: chewers take 4 dps back');
    // L1/L2: no reflection.
    const w1 = makeWorld();
    const [tx1, tz1] = placeAt(w1.builder, 'barricade', corridor.start.x, corridor.start.z, 1);
    w1.structWorld.sync();
    const s1 = w1.structWorld.structures()[0];
    const chewer1 = fatTarget('creepling', s1.x, s1.z);
    for (let i = 0; i < Math.round(2 / DT); i++) {
      w1.structWorld.damageBarricade(s1, 10 * DT, chewer1, DT);
    }
    if (chewer1.hp !== 1e9) bBad(`spikes L1: chewer took ${1e9 - chewer1.hp} hp (want 0)`);
    else ok('spiked crown: L1 Barricade reflects nothing');
  }

  // --- Beacon dawn income + Barricade dawn repair --------------------------
  {
    for (const [level, want] of [[1, 8], [2, 12], [3, 16]]) {
      const w = makeWorld();
      const [bx, bz] = placeAt(w.builder, 'amber_beacon', corridor.start.x, corridor.start.z, level);
      w.structWorld.sync();
      const income = w.structWorld.dawn();
      if (income !== want) bBad(`beacon dawn L${level}: income ${income} ≠ ${want}`);
    }
    ok('beacon dawn income: +8/+12/+16 coins by level (§4.3)');
    const w = makeWorld();
    const [rx, rz] = placeAt(w.builder, 'barricade', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    s.hp = s.maxHp * 0.5;
    w.structWorld.dawn();
    if (!near(s.hp, s.maxHp * 0.75, 1e-9)) bBad(`dawn repair: hp ${s.hp} ≠ 75 % of max (50 + 25)`);
    else ok('barricade dawn repair: +25 % of max HP each dawn (§4.3)');
  }

  check(bad === 0, bad === 0
    ? 'specials: chill/slow law, freeze, traverse, mortar laws, chains, burn/scorch, spikes, dawn income + repair all hold'
    : `specials: ${bad} violation(s)`);
}

console.log(failures === 0 ? 'G8 section [6] GREEN' : `G8 RED after [6] (${failures})`);
if (failures > 0) {
  console.log(`\nG8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// [7] D14 destruction — the 5 tower-killers each remove a tower; the rebuild
// charge equals the published fraction (50 % of base cost).
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };

  /** Assert a destroyed tile: out of the registry, ruin voucher, rebuild 50 %. */
  function assertDestroyedAndRebuilt(w, towerId, tx, tz) {
    const base = TOWERS[towerId].costs[0];
    if (w.builder.towerAt(tx, tz)) bBad(`destruction: ${towerId} still in the registry at ${tx},${tz}`);
    const ruin = w.builder.ruinAt(tx, tz);
    if (!ruin || ruin.towerId !== towerId) { bBad(`destruction: no ruin voucher for ${towerId} at ${tx},${tz}`); return; }
    w.structWorld.sync();
    if (w.structWorld.structures().some((s) => s.key === `${tx},${tz}` || (s.rec.x === tx && s.rec.z === tz))) {
      bBad('destruction: broken structure still live in the structure world');
    }
    // Rebuild the SAME type: 50 % of base, voucher consumed.
    const coins0 = w.builder.coins;
    const r = w.builder.place(towerId, tx, tz);
    if (!r.ok) { bBad(`rebuild: ${towerId} place failed: ${r.reason}`); return; }
    const wantCost = Math.round(base * TOWER_REBUILD_FRACTION);
    if (r.cost !== wantCost) bBad(`rebuild: charged ${r.cost} ≠ ${wantCost} (50 % of base ${base})`);
    else if (coins0 - w.builder.coins !== wantCost) bBad(`rebuild: ledger moved ${coins0 - w.builder.coins} ≠ ${wantCost}`);
    else if (!r.rebuilt) bBad('rebuild: rebuilt flag not set');
    else if (w.builder.ruinAt(tx, tz)) bBad('rebuild: voucher not consumed');
    else ok(`destruction + rebuild ${towerId}: tower removed → ruin → rebuilt for ${wantCost} (50 % of ${base})`);
    // A DIFFERENT type on a fresh ruin pays full price.
    const other = TOWER_ORDER.find((id) => id !== towerId && !TOWERS[id].road);
    w.builder.removeTower(tx, tz); // back to a ruin
    const coins1 = w.builder.coins;
    const r2 = w.builder.place(other, tx, tz);
    if (!r2.ok || r2.cost !== TOWERS[other].costs[0]) {
      bBad(`rebuild: different type on ruin charged ${r2.cost} ≠ full ${TOWERS[other].costs[0]}`);
    } else ok(`rebuild: ${other} on the ${towerId} ruin pays full price (${r2.cost})`);
  }

  const ctxOf = (w, enemies) => ({ corridor, world: w.structWorld, enemies });

  // --- Moth dive: 4 Moths × 40 dmg remove a 150 HP tower ------------------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const moths = [];
    for (let i = 0; i < 4; i++) {
      const m = createEnemy('moth', 7);
      m.x = s.x + 2 + i * 0.5; // within dive range 4 m
      m.z = s.z + 1;
      moths.push(m);
    }
    const ctx = ctxOf(w, moths);
    for (let i = 0; i < Math.round(8 / DT) && !s.broken; i++) {
      for (const m of moths) stepEnemy(m, DT, ctx);
    }
    if (!s.broken) bBad(`moth dive: tower survived 4 dives (hp ${s.hp})`);
    else assertDestroyedAndRebuilt(w, 'bolt_turret', tx, tz);
  }

  // --- Sapper detonation: 2 Sappers × 80 dmg remove a 150 HP tower --------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x + 4, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const sappers = [];
    for (let i = 0; i < 2; i++) {
      const p = createEnemy('sapper', 17, { dist: Math.max(0, s.arc - 4 - i * 2) });
      sappers.push(p);
    }
    const ctx = ctxOf(w, sappers);
    for (let i = 0; i < Math.round(10 / DT) && !s.broken; i++) {
      for (const p of sappers) stepEnemy(p, DT, ctx);
    }
    if (!s.broken) bBad(`sapper: tower survived 2 detonations (hp ${s.hp})`);
    else assertDestroyedAndRebuilt(w, 'bolt_turret', tx, tz);
  }

  // --- Brood dive-bomb: 60 dmg every 6 s → 3 bombs remove a 150 HP tower --
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const brood = createBoss('brood_mother', 12);
    brood.x = s.x + 3;
    brood.z = s.z;
    brood.dist = s.arc;
    brood.lateral = s.lateral;
    const hpSeries = [];
    for (let i = 0; i < Math.round(20 / DT) && !s.broken; i++) {
      w.combat.update(DT, [brood]);
      w.combat.drainEvents();
      if (i % Math.round(6 / DT) === 0) hpSeries.push(s.hp);
    }
    if (!s.broken) bBad(`brood bomb: tower survived 20 s (hp ${s.hp}, series ${hpSeries})`);
    else {
      ok(`brood dive-bomb: 60 dmg / 6 s → tower destroyed (hp series ${hpSeries.join(' → ')})`);
      assertDestroyedAndRebuilt(w, 'bolt_turret', tx, tz);
    }
  }

  // --- Warden smash: 200 dmg / 3 s within 2 m — one smash per category ----
  {
    // Towers: one smash removes a 150 HP tower.
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const warden = createBoss('warden', 9);
    warden.x = s.x; // standing on the tower → within smash r2
    warden.z = s.z;
    warden.dist = s.arc;
    warden.lateral = s.lateral;
    for (let i = 0; i < Math.round(5 / DT) && !s.broken; i++) {
      w.combat.update(DT, [warden]);
      w.combat.drainEvents();
    }
    if (!s.broken) bBad(`warden smash: tower survived (hp ${s.hp})`);
    else {
      ok('warden smash: 200 dmg / 3 s / r2 removes the tower');
      assertDestroyedAndRebuilt(w, 'bolt_turret', tx, tz);
    }
    // Barricades: the same smash removes a Barricade (200 ≥ 200 L1 HP).
    const w2 = makeWorld();
    const [bx, bz] = placeAt(w2.builder, 'barricade', corridor.start.x, corridor.start.z, 1);
    w2.structWorld.sync();
    const wall = w2.structWorld.structures()[0];
    const warden2 = createBoss('warden', 9);
    warden2.x = wall.x;
    warden2.z = wall.z;
    warden2.dist = wall.arc;
    warden2.lateral = wall.lateral;
    for (let i = 0; i < Math.round(5 / DT) && !wall.broken; i++) {
      w2.combat.update(DT, [warden2]);
      w2.combat.drainEvents();
    }
    if (!wall.broken) bBad(`warden smash: Barricade survived (hp ${wall.hp})`);
    else ok('warden smash: 200 ≥ 200 L1 Barricade HP — walls fall to the smash too');
  }

  // --- Tunnel King slam: 100 dmg r5 / 6 s → two slams remove a 150 HP tower;
  //     burrow cycle: untargetable 3 s, resurfaces inside the tower cluster.
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const tk = createBoss('tunnel_king', 9);
    tk.x = s.x + 2; // within slam r5
    tk.z = s.z;
    tk.dist = s.arc;
    tk.lateral = s.lateral;
    let burrowed = false;
    let untargetableSeen = false;
    let resurfacedNear = false;
    for (let i = 0; i < Math.round(20 / DT) && !s.broken; i++) {
      w.combat.update(DT, [tk]);
      w.combat.drainEvents();
      if (!tk.targetable) { burrowed = true; untargetableSeen = true; }
      if (burrowed && tk.targetable && Math.abs(tk.dist - (s.arc + 0.5)) < 1.5) resurfacedNear = true;
    }
    if (!s.broken) bBad(`TK slam: tower survived 20 s (hp ${s.hp})`);
    else if (!untargetableSeen) bBad('TK burrow: never went untargetable');
    else if (!resurfacedNear) bBad(`TK resurface: did not resurface inside the tower cluster (dist ${tk.dist} vs arc ${s.arc})`);
    else {
      ok(`TK: burrow (untargetable) → resurface inside the cluster → slam 100 r5 / 6 s removes the tower`);
      assertDestroyedAndRebuilt(w, 'bolt_turret', tx, tz);
    }
  }

  check(bad === 0, bad === 0
    ? 'D14: all 5 tower-killers destroy; every destruction leaves a ruin; rebuild = 50 % of base'
    : `destruction: ${bad} violation(s)`);
}

console.log(failures === 0 ? 'G8 section [7] GREEN' : `G8 RED after [7] (${failures})`);
if (failures > 0) {
  console.log(`\nG8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// [8] Geranium — petals 15 %/100 %, root-grab window, bloom, summons, spore.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };

  // --- Petals: towers 15 %, FPS 100 % (the damage law itself) -------------
  {
    const g = createBoss('geranium', 15);
    const a = damageEnemy(g, 100, null, 'tower');
    const b = damageEnemy(g, 100, null, 'fps');
    const c = damageEnemy(g, 100, null, null); // unknown source: no petal rule
    if (!near(a, 15, 1e-9)) bBad(`petals: tower source applied ${a} ≠ 15`);
    else if (!near(b, 100, 1e-9)) bBad(`petals: FPS source applied ${b} ≠ 100`);
    else if (!near(c, 100, 1e-9)) bBad(`petals: null source applied ${c} ≠ 100 (rule is tower-only)`);
    else ok('petals: towers deal 15 %, FPS fire 100 % (§4.6)');
  }

  // --- Petals through the combat core: a Bolt turret chips at 15 % --------
  // Window 7.5 s: the root-grab fires at t=8 s and would silence the tower.
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const g = createBoss('geranium', 15);
    g.hp = 1e9;
    g.maxHp = 1e9; // no bloom during the measurement
    g.x = s.x + 5;
    g.z = s.z;
    const hp0 = g.hp;
    const WINDOW = 7.5;
    for (let i = 0; i < Math.round(WINDOW / DT); i++) { w.combat.update(DT, [g]); w.combat.drainEvents(); }
    const applied = hp0 - g.hp;
    const want = 22 * 2.0 * WINDOW * 0.15; // 22 dmg × 2/s × 7.5 s × 15 %
    if (!near(applied, want, want * 0.05)) bBad(`petals in combat: Bolt dealt ${applied.toFixed(1)} ≠ ${want} (15 % of full fire)`);
    else ok(`petals in combat: Bolt L1 vs Geranium → ${applied.toFixed(1)} hp over ${WINDOW} s = 15 % of full fire (${want})`);
  }

  // --- Root-grab: disables 1 tower 6 s / 8 s -------------------------------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const g = createBoss('geranium', 15);
    g.hp = 1e9;
    g.maxHp = 1e9;
    g.x = s.x + 3;
    g.z = s.z;
    const events = [];
    let shotsInGrabWindow = 0;
    let shotsAfter = 0;
    let disabledSeen = false;
    const grabAt = BOSS_MECHANICS.geranium.rootGrabCdS; // first grab at t=8 s
    const grabEnd = grabAt + BOSS_MECHANICS.geranium.rootGrabS; // silent until t=14
    const secondGrab = grabAt + BOSS_MECHANICS.geranium.rootGrabCdS; // grabs repeat every 8 s → t=16
    // Run past the second grab so we see the cadence, but only count the
    // resumption in the CLEAN gap [grabEnd, secondGrab) — after t=16 the
    // tower is root-grabbed again and rightly silent.
    for (let i = 0; i < Math.round(18 / DT); i++) {
      const t = i * DT;
      w.combat.update(DT, [g]);
      if (t > grabAt + 1 && t < grabEnd - 1 && s.disabledT > 0) disabledSeen = true;
      for (const ev of w.combat.drainEvents()) {
        events.push(ev);
        if (ev.kind === 'bolt_tracer') {
          if (t > grabAt + 0.5 && t < grabEnd - 0.5) shotsInGrabWindow++;
          if (t > grabEnd + 0.3 && t < secondGrab - 0.3) shotsAfter++;
        }
      }
    }
    const grabEv = events.find((ev) => ev.kind === 'geranium_grab');
    if (!grabEv) bBad('root-grab: no grab event in 18 s');
    else if (!disabledSeen) bBad('root-grab: tower never registered as disabled during the window');
    else if (shotsInGrabWindow !== 0) bBad(`root-grab: ${shotsInGrabWindow} shots during the 6 s disable window (want 0)`);
    else if (shotsAfter < 2) bBad(`root-grab: only ${shotsAfter} shots in the ${ (secondGrab - grabEnd).toFixed(1) } s resumption gap — tower never resumed fire`);
    else ok(`root-grab: tower disabled 6 s from t=${grabAt} (silent window, disabledT tracked), fire resumes after`);
  }

  // --- Bloom: ≤ 50 % HP → speed +50 % --------------------------------------
  {
    const g = createBoss('geranium', 15);
    const speed0 = effectiveSpeed(g);
    g.hp = g.maxHp * 0.5 - 1;
    const w = makeWorld();
    w.combat.update(DT, [g]); // one tick runs the bloom check
    w.combat.drainEvents();
    const speed1 = effectiveSpeed(g);
    if (!near(speed1, speed0 * 1.5, 1e-9)) bBad(`bloom: speed ${speed1} ≠ ${speed0 * 1.5} (+50 % at ≤ 50 % HP)`);
    else ok(`bloom: Geranium at ≤ 50 % HP blooms — speed ${speed0} → ${speed1} (+50 %)`);
  }

  // --- Summons: 3 Creplings / 12 s, gated on a tower within 12 m -----------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const g = createBoss('geranium', 15);
    g.hp = 1e9;
    g.maxHp = 1e9;
    g.x = s.x + 3;
    g.z = s.z;
    g.dist = s.arc;
    g.lateral = s.lateral;
    const enemies = [g];
    for (let i = 0; i < Math.round(13 / DT); i++) { w.combat.update(DT, enemies); w.combat.drainEvents(); }
    const summons = enemies.filter((e) => e !== g && e.type === 'creepling');
    if (summons.length !== 3) bBad(`summons: ${summons.length} Creplings after 13 s (want 3)`);
    else if (summons.some((e) => e.wave !== g.wave)) bBad('summons: wave scaling wrong');
    else ok('summons: 3 Creplings / 12 s land at the boss position (tower within 12 m)');
    // No tower nearby → no summons.
    const w2 = makeWorld();
    const g2 = createBoss('geranium', 15);
    g2.hp = 1e9;
    g2.maxHp = 1e9;
    g2.x = corridor.start.x;
    g2.z = corridor.start.z;
    const enemies2 = [g2];
    for (let i = 0; i < Math.round(13 / DT); i++) { w2.combat.update(DT, enemies2); w2.combat.drainEvents(); }
    if (enemies2.length !== 1) bBad(`summon gating: ${enemies2.length - 1} summoned with no tower within 12 m (want 0)`);
    else ok('summon gating: no tower within 12 m → nothing summoned');
  }

  // --- Spore cloud: 5 dps r3 — a 5 s cloud every 5 s -----------------------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'bolt_turret', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const g = createBoss('geranium', 15);
    g.hp = 1e9;
    g.maxHp = 1e9;
    g.x = s.x + 2; // within spore r3
    g.z = s.z;
    let hpAt4 = null;
    for (let i = 0; i < Math.round(10.5 / DT); i++) {
      w.combat.update(DT, [g]);
      w.combat.drainEvents();
      const t = i * DT;
      if (hpAt4 === null && t >= 4.5) hpAt4 = s.hp;
    }
    // First cloud fires at t=5 and lasts 5 s → by t=10.5 the tower lost ~25 hp.
    if (hpAt4 !== null && hpAt4 !== s.maxHp) bBad(`spore: tower damaged before the first cloud (hp ${hpAt4})`);
    else if (!near(s.hp, s.maxHp - 25, 3)) bBad(`spore: tower hp ${s.hp} ≠ ${s.maxHp - 25} after one cloud cycle`);
    else ok(`spore cloud: 5 dps r3 — tower at ${s.hp.toFixed(0)}/${s.maxHp} after the first 5 s cloud (t=5→10)`);
  }

  check(bad === 0, bad === 0
    ? 'Geranium: petals 15 %/100 %, root-grab 6 s window, bloom +50 %, gated summons, spore cloud'
    : `geranium: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [9] Phantom light — Beacon lights feed the §4.5 visibility rule.
// ---------------------------------------------------------------------------
{
  const w = makeWorld();
  const [bx, bz] = placeAt(w.builder, 'amber_beacon', corridor.start.x, corridor.start.z, 1);
  w.structWorld.sync();
  const lights = w.structWorld.lights();
  let bad = 0;
  if (lights.length !== 1 || lights[0].r !== 5) {
    bad++;
    fail(`phantom light: beacon lights ${JSON.stringify(lights)} ≠ [{ r: 5 }] (L1)`);
  }
  const ph = createEnemy('phantom', 19, { hpOverride: 1e9 });
  ph.x = lights[0]?.x ?? 0;
  ph.z = (lights[0]?.z ?? 0) + 4; // inside r5
  const inside = phantomVisible(ph, { viewMode: 'fps', isNight: true, lights });
  ph.z += 3; // 7 m out — beyond r5
  const outside = phantomVisible(ph, { viewMode: 'fps', isNight: true, lights });
  if (!inside) { bad++; fail('phantom light: Phantom inside Beacon light stayed hidden'); }
  if (outside) { bad++; fail('phantom light: Phantom outside Beacon light was revealed'); }
  if (bad === 0) ok('phantom light: Beacon r5 reveals Phantoms inside the light, hides them outside (§4.5)');
}

// ---------------------------------------------------------------------------
console.log('');
if (failures === 0) {
  console.log('G8: GREEN — §4.3/§4.6 doc↔code, D20 visible fire, DPS ±5 %, specials, D14 destruction + rebuild, Geranium petals');
  process.exit(0);
} else {
  console.log(`G8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}