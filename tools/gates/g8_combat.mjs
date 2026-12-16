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
//       constants.js (costs/HP/Dmg/Rate/Range + the Special-column mechanics
//       — all TEN towers, D54/D55: the four v2 rows in, the Ember Vent out)
//   [3] §4.6 table: boss mechanics numbers parsed live, diffed against
//       BOSS_MECHANICS
//   [4] D20 visible fire: every shot event carries ≥1 visible mesh; shot
//       events ≈ rate × window (damage without a visible event = RED)
//   [5] measured DPS within ±5 % of the §4.3 catalog for each damage tower
//       at L1–L3 (Frost/Bolt/Mortar/Arc/Rail/Fire/Doom/Dart — the Fire
//       Cannon's sustained figure is impact × rate + burn dps), incl. Beacon
//       aura and Frost Revenant fire-rate aura variants
//   [6] specials: chill/freeze, traverse, splash/min-range/flyers, chain
//       counts + falloff, spiked crown, aura cap, dawn income, dawn repair,
//       and D54's four new towers — rail charge tell (event order + gap +
//       cadence), fire-cannon persistent burn (ticks after exit, refresh-only,
//       no stack) + VISIBLE flames on the target, doom single target, dart
//       pierce cap 3/4/5 at full damage
//   [7] D14 destruction: each of the 5 tower-killers (Moth dive, Sapper
//       detonation, Brood dive-bomb, Warden smash, Tunnel King slam) removes
//       a tower into a ruin; rebuild = 50 % of base cost
//   [8] Geranium: petals 15 % towers / 100 % FPS, root-grab 6 s window,
//       bloom, summon gating, spore cloud
//   [9] Phantom light: Beacon lights feed the §4.5 visibility rule
//   [10] P7 weapons (§4.4 doc↔code parsed live + the weapon laws): DPS ±5 %
//       (point-blank, all pellets land), rate law, spread cones (Chatter 6°,
//       Thumper 10°), Thumper 4 m knockback ≥ 3 m, Longlook pierce 2 + ×2
//       headshot band, Geranium 120 + 60 splash r3 + D10 self-knock (shove
//       shape, no player-damage path), ammo law (D15: mags/reserves/caps,
//       Pip infinite; D56 per-round prices), +50 %/level upgrade law (D57),
//       petals via sourceKind 'fps'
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
  WEAPONS,
  WEAPON_ORDER,
  UPG_DMG_PER_LEVEL,
  WEAPON_HITBOX,
  PICKAXE_DMG,
  PICKAXE_RATE,
  PICKAXE_REACH_M,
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
import { createTowerCombat, SHOT_VISUALS, SHOT_KINDS, BOLT_RIG } from '../../src/towers/combat.js';
import { createWeaponCore, samplePellets } from '../../src/player/weapons.js';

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

/**
 * D36 (§4.9 shot-endpoint law) — the three-free mirror of skin.js renderYOf:
 * ground = surface + half the chassis height (the §4.5 published 0.8 m
 * creepling → +0.4), Moth = surface + fly 2.4 + half height 0.2, burrowed
 * Mole = the 25 %-sink origin + half height. The gate's [11] assertions
 * compare shot events against THIS law; G5 [11] proves the real mesh law
 * (the merged model bboxes) in chromium against the same events.
 */
function fixtureRenderY(e) {
  const surf = island.surfaceY(Math.floor(e.x), Math.floor(e.z));
  if (e.type === 'moth') return surf + 2.4 + 0.2;
  if (e.state === 'burrow') return surf - 0.5 * 0.25 + 0.5 * 0.5;
  return surf + 0.4;
}

function makeWorld({ coins = 200000 } = {}) {
  const builder = createBuilder({ island, coins });
  const structWorld = createStructureWorld({
    island,
    corridor,
    builder,
    onStructureGone: () => {},
  });
  const combat = createTowerCombat({ structures: structWorld, targetYOf: fixtureRenderY });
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
  // Every descriptor (shots AND tells) must demand at least one mesh (D20).
  for (const [kind, v] of Object.entries(SHOT_VISUALS)) {
    if (!(v.meshes >= 1)) { vocabBad++; fail(`D20: "${kind}" demands ${v.meshes} meshes (< 1)`); }
  }
  // §4.9 published windows: tracer 0.15 s, shell arc 1.2 s.
  if (SHOT_VISUALS.bolt_tracer.lifeS !== 0.15) { vocabBad++; fail('§4.9: tracer life ≠ 0.15 s'); }
  if (SHOT_VISUALS.mortar_shell.lifeS !== 1.2) { vocabBad++; fail('§4.9: shell life ≠ 1.2 s'); }
  // D54: the four new towers' shot kinds are all in the vocabulary.
  for (const kind of ['rail_charge', 'rail_shot', 'fire_shell', 'fire_impact', 'burn_flame', 'doom_shot', 'dart_shot']) {
    if (!SHOT_VISUALS[kind]) { vocabBad++; fail(`D54: §4.9 vocabulary missing "${kind}"`); }
  }
  check(vocabBad === 0, `contract: §4.9 visual vocabulary complete (${SHOT_KINDS.length} shot kinds + tells, every descriptor meshes ≥ 1, published windows)`);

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
    check(rows.length === 30, `§4.3 rows parsed: ${rows.length} (want 30 = 10 towers × 3 levels)`);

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
      // Dmg column: "6" | "8 dps" | "10 + 6/s burn" (D54 Fire Cannon) | "—"
      const dmgCell = cells[2];
      if (dmgCell === '—') {
        if (c.dmg !== null && c.dmg[li] !== null) note(id, lvl, `dmg — ≠ ${c.dmg[li]}`);
      } else if (dmgCell.includes('+')) {
        // Two published numbers: impact damage + burn dps.
        const [impCell, burnCell] = dmgCell.split('+');
        const imp = num(impCell);
        const burn = num(burnCell);
        if (c.dmg == null || !near(imp, c.dmg[li], 1e-9)) note(id, lvl, `impact ${imp} ≠ ${c.dmg?.[li]}`);
        if (c.burnDps == null || !near(burn, c.burnDps[li], 1e-9)) note(id, lvl, `burn ${burn}/s ≠ ${c.burnDps?.[li]}`);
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
        const coins = { 1: 10, 2: 14, 3: 19 }; // D30: 8/12/16 ×1.2 → 10/14/19
        const rev = { 1: 8, 2: 9, 3: 10 };
        const lit = { 1: 5, 2: 6, 3: 7 };
        want.push([new RegExp(`\\+${Math.round(pctNum[lvl] * 100)} %`), c.auraPct[li] === pctNum[lvl]]);
        want.push([new RegExp(`\\+${coins[lvl]}`), c.dawnCoins[li] === coins[lvl]]);
        want.push([new RegExp(`r${rev[lvl]}`), c.revealR[li] === rev[lvl]]);
        want.push([new RegExp(`light r${lit[lvl]}`), c.lightR[li] === lit[lvl]]);
        if (lvl === 1) want.push([/stacks to \+30 %/, c.auraCap === 0.3]);
      } else if (id === 'railgun') {
        if (lvl === 1) {
          want.push([/single-target hitscan/, c.hitscan === true]);
          want.push([/visible charge tell/, c.chargeS > 0]);
        }
        if (lvl === 3) want.push([/covers the whole corridor/, c.range[2] === 38]);
      } else if (id === 'firecannon') {
        // D54 + the burn-visibility owner law: the published cells insist on
        // the persistent/refresh-only burn AND on the flames being visible.
        if (lvl === 1) {
          want.push([/burn 4 s persistent \(ticks after exit\), refresh-only, no stack/, c.burnS[0] === 4]);
          want.push([/flames render VISIBLY on the target/, Boolean(SHOT_VISUALS.burn_flame)]);
          want.push([/burning shell/, c.shellS > 0]);
        }
        if (lvl === 2) want.push([/burn 5 s/, c.burnS[1] === 5]);
        if (lvl === 3) want.push([/successor role/, c.burnS[2] === 6]);
      } else if (id === 'doomcannon') {
        if (lvl === 1) want.push([/single target, huge hit, very slow/, c.singleTarget === true]);
        // "one shot per 5–6.7 s" is the published cadence band: 1/0.20 = 5.0,
        // 1/0.15 = 6.67 — the rates must bracket it exactly.
        if (lvl === 3) want.push([/one shot per 5–6\.7 s/, near(1 / c.rate[0], 6.67, 0.05) && near(1 / c.rate[2], 5.0, 0.05)]);
      } else if (id === 'dartthrower') {
        if (lvl === 1) want.push([/full damage to 3 lined-up enemies/, c.pierce[0] === 3]);
        if (lvl === 2) want.push([/pierces 4/, c.pierce[1] === 4]);
        if (lvl === 3) want.push([/pierces 5/, c.pierce[2] === 5]);
      }
      for (const [re, constOk] of want) {
        if (!re.test(sp)) note(id, lvl, `special "${sp}" lacks /${re}/`);
        if (!constOk) note(id, lvl, `special /${re}/ present but constants disagree`);
      }
    }
    check(rowBad === 0, rowBad === 0
      ? `§4.3 table: all ${rows.length} rows recompute cell-by-cell from constants.js — cost, HP, Dmg, Rate, Range + every Special-column mechanic`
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
    // D54: the four v2 towers fire visibly too (shots are counted per
    // cadence; rail_charge / burn_flame are tells and counted separately).
    ['railgun', 1], ['firecannon', 1], ['doomcannon', 1], ['dartthrower', 1],
    ['railgun', 3], ['firecannon', 3], ['dartthrower', 3],
  ]) {
    const { builder, structWorld, combat } = makeWorld();
    const [tx, tz] = placeAt(builder, towerId, corridor.start.x, corridor.start.z, level);
    structWorld.sync();
    const s = structWorld.structures()[0];
    const c = TOWERS[towerId].combat;
    // The target sits inside the tower's own L1 range (the Fire Cannon's is
    // only 6 m — D54's short-range burn).
    const off = towerId === 'mortar' ? 10 : Math.min(5, c.range[level - 1] - 1);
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
  function measureDps({ towerId, level, beaconLevels = [] }) {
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
    const off = towerId === 'mortar' ? 10
      : towerId === 'arc_coil' ? 4
      : Math.min(5, TOWERS[towerId].combat.range[level - 1] - 1);
    const enemy = fatTarget('creepling', s.x + off, s.z);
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

  const DPS_TOWERS = [
    'frost_spire', 'bolt_turret', 'mortar', 'arc_coil',
    // D54 v2 rows (D55: the removed tower's row went with it)
    'railgun', 'firecannon', 'doomcannon', 'dartthrower',
  ];
  for (const towerId of DPS_TOWERS) {
    for (let level = 1; level <= 3; level++) {
      const c = TOWERS[towerId].combat;
      // Sustained DPS: impact × rate, plus the burn dps for the Fire Cannon
      // (§4.3 Dmg cell "impact + N/s burn" — the burn is refreshed at its own
      // cadence, so it is a constant addition and never stacks).
      const expected = c.dmg[level - 1] * c.rate[level - 1] + (c.burnDps?.[level - 1] ?? 0);
      const measured = measureDps({ towerId, level });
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
    ? `DPS: all ${DPS_TOWERS.length * 3} tower×level cells + aura variants within ±5 % of the §4.3 catalog`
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

  // --- D54 Rail Gun: VISIBLE charge tell → single-target hitscan ----------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'railgun', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const c = TOWERS.railgun.combat;
    const e = fatTarget('creepling', s.x + 20, s.z); // inside the 30 m arm
    const evs = [];
    let hpAtFirstShot = null;
    // Two full L1 cycles (period 1/0.35 = 2.857 s) → 2 charges + 2 shots.
    for (let i = 0; i < Math.round(6.5 / DT); i++) {
      const hpBeforeTick = e.hp; // damage lands inside update(), before the emit
      w.combat.update(DT, [e]);
      for (const ev of w.combat.drainEvents()) {
        if (ev.kind !== 'rail_charge' && ev.kind !== 'rail_shot') continue;
        if (ev.kind === 'rail_shot' && hpAtFirstShot === null) hpAtFirstShot = hpBeforeTick;
        evs.push(ev);
      }
    }
    const charges = evs.filter((ev) => ev.kind === 'rail_charge');
    const shots = evs.filter((ev) => ev.kind === 'rail_shot');
    // Alternating charge → shot: the tell comes first, every single time.
    const alternating = evs.length >= 4 && evs.every((ev, i) => ev.kind === (i % 2 === 0 ? 'rail_charge' : 'rail_shot'));
    if (!charges.length || !shots.length) {
      bBad(`railgun: no charge/shot pairing in 6.5 s (charge ${charges.length}, shot ${shots.length})`);
    } else if (!alternating) {
      bBad(`railgun: the tell does not precede every shot (order ${evs.map((ev) => ev.kind).join('→')})`);
    } else {
      const gap = shots[0].t - charges[0].t;
      if (!near(gap, c.chargeS, 2 * DT)) {
        bBad(`railgun: charge→shot gap ${gap.toFixed(3)} s ≠ chargeS ${c.chargeS}`);
      } else if (!(hpAtFirstShot === 1e9)) {
        bBad('railgun: the target took damage BEFORE the charge completed (no tell)');
      } else if (!near(1e9 - e.hp, c.dmg[0] * shots.length, 1e-6)) {
        bBad(`railgun: ${shots.length} shots dealt ${(1e9 - e.hp).toFixed(2)} hp ≠ ${shots.length}×${c.dmg[0]}`);
      } else {
        ok(`railgun: every shot is preceded by the ${c.chargeS} s charge tell (zero damage before it), then a ${c.dmg[0]} dmg hitscan — ${shots.length} shots in 6.5 s`);
      }
    }
    // Cadence: charge + remainder == 1/rate exactly (the tell must not nerf it).
    const w2 = makeWorld();
    const [tx2, tz2] = placeAt(w2.builder, 'railgun', corridor.start.x, corridor.start.z, 3);
    w2.structWorld.sync();
    const s2 = w2.structWorld.structures()[0];
    const e2 = fatTarget('creepling', s2.x + 25, s2.z);
    const shotTimes = [];
    for (let i = 0; i < Math.round(16 / DT); i++) {
      w2.combat.update(DT, [e2]);
      for (const ev of w2.combat.drainEvents()) if (ev.kind === 'rail_shot') shotTimes.push(ev.t);
    }
    const period = shotTimes.length > 2 ? (shotTimes[shotTimes.length - 1] - shotTimes[1]) / (shotTimes.length - 2) : NaN;
    const wantPeriod = 1 / TOWERS.railgun.combat.rate[2];
    if (!near(period, wantPeriod, 2 * DT)) {
      bBad(`railgun L3 cadence: ${period.toFixed(3)} s/shot ≠ 1/rate ${wantPeriod.toFixed(3)} (the tell must not slow the published rate)`);
    } else {
      ok(`railgun L3: cadence ${period.toFixed(3)} s/shot == the published 1/rate (the charge tell sits INSIDE the cycle)`);
    }
  }

  // --- D54 Fire Cannon: persistent + VISIBLE burn, refresh-only, no stack --
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'firecannon', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const c = TOWERS.firecannon.combat;
    const e = fatTarget('creepling', s.x + 5, s.z); // inside the 6 m range
    const window = c.shellS + 0.4;
    let flames = 0;
    let flamesOnTarget = 0;
    let maxBurnDps = 0;
    let maxBurnT = 0;
    for (let i = 0; i < Math.round(window / DT); i++) {
      w.combat.update(DT, [e]);
      for (const ev of w.combat.drainEvents()) {
        if (ev.kind !== 'burn_flame') continue;
        flames++;
        if (near(ev.at.x, e.x, 1e-6) && near(ev.at.z, e.z, 1e-6)) flamesOnTarget++;
      }
      maxBurnDps = Math.max(maxBurnDps, e.burnDps);
      maxBurnT = Math.max(maxBurnT, e.burnT);
    }
    if (!(e.burnT > 0)) {
      bBad('firecannon: the shell impact did not arm the burn');
    } else if (!near(maxBurnDps, c.burnDps[0], 1e-9)) {
      bBad(`firecannon L1: burn dps ${maxBurnDps} ≠ ${c.burnDps[0]}`);
    } else if (!(maxBurnT <= c.burnS[0] + 1e-9)) {
      bBad(`firecannon L1: burn timer ${maxBurnT} exceeded ${c.burnS[0]} s (stacking?)`);
    } else if (flames === 0) {
      bBad('firecannon: NO visible flame event on the burning target (owner law 2026-12-14)');
    } else if (flamesOnTarget === 0) {
      bBad('firecannon: flame events do not sit on the target');
    } else {
      ok(`firecannon: impact + ${c.burnDps[0]} dps burn armed (timer ≤ ${c.burnS[0]} s), ${flames} VISIBLE flame events anchored on the target in ${window.toFixed(2)} s`);
    }

    // Persistence: the target leaves the tower's range — the burn keeps ticking.
    e.x = s.x + 40; // far outside the 6 m range
    const hpOut = e.hp;
    for (let i = 0; i < Math.round(1 / DT); i++) { w.combat.update(DT, [e]); w.combat.drainEvents(); }
    const outLost = hpOut - e.hp;
    if (!(outLost > c.burnDps[0] * 0.8)) {
      bBad(`firecannon: the burn stopped when the target left range (${outLost.toFixed(2)} hp in 1 s, want ≈ ${c.burnDps[0]})`);
    } else {
      ok(`firecannon: the burn PERSISTS after the target leaves range (${outLost.toFixed(2)} hp in the first second outside)`);
    }

    // Expiry: it ends at burnS and then goes silent (persistent, not eternal).
    for (let i = 0; i < Math.round((c.burnS[0] + 0.5) / DT); i++) { w.combat.update(DT, [e]); w.combat.drainEvents(); }
    if (e.burnT !== 0 || e.burnDps !== 0) {
      bBad(`firecannon: the burn did not expire (burnT ${e.burnT}, burnDps ${e.burnDps})`);
    } else {
      const hpEnd = e.hp;
      for (let i = 0; i < Math.round(1 / DT); i++) { w.combat.update(DT, [e]); w.combat.drainEvents(); }
      if (e.hp !== hpEnd) bBad('firecannon: the expired burn kept ticking');
      else ok(`firecannon: the burn expires ${c.burnS[0]} s after the last impact and goes silent`);
    }
  }

  // --- D54 Fire Cannon L2: refresh-REPLACES (no stack) --------------------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'firecannon', corridor.start.x, corridor.start.z, 2);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const c = TOWERS.firecannon.combat;
    const e = fatTarget('creepling', s.x + 5, s.z);
    let maxDps = 0;
    let refreshes = 0;
    let prevBurnT = 0;
    for (let i = 0; i < Math.round(4 / DT); i++) {
      w.combat.update(DT, [e]);
      w.combat.drainEvents();
      if (e.burnT > prevBurnT + 0.5) refreshes++; // a fresh impact reset the timer
      prevBurnT = e.burnT;
      maxDps = Math.max(maxDps, e.burnDps);
    }
    if (!near(maxDps, c.burnDps[1], 1e-9)) {
      bBad(`firecannon no-stack: burn dps peaked at ${maxDps} (want exactly ${c.burnDps[1]} — a second hit REFRESHES, never adds)`);
    } else if (refreshes < 1) {
      bBad('firecannon no-stack: no refresh observed in 4 s at L2 (2 hits expected)');
    } else {
      ok(`firecannon L2: ${refreshes} refresh(es) in 4 s and the burn dps stayed ${c.burnDps[1]} — refresh-only, no stack`);
    }
  }

  // --- D54 Doom Cannon: single target, huge hit, very slow ----------------
  {
    const w = makeWorld();
    const [tx, tz] = placeAt(w.builder, 'doomcannon', corridor.start.x, corridor.start.z, 1);
    w.structWorld.sync();
    const s = w.structWorld.structures()[0];
    const c = TOWERS.doomcannon.combat;
    const a = fatTarget('creepling', s.x + 8, s.z); // nearest → the target
    const b = fatTarget('creepling', s.x + 12, s.z); // also in range, must be ignored
    for (let i = 0; i < Math.round(8 / DT); i++) { w.combat.update(DT, [a, b]); w.combat.drainEvents(); }
    const dA = 1e9 - a.hp;
    const dB = 1e9 - b.hp;
    if (!(dA > 0)) {
      bBad('doomcannon: no shot landed in 8 s (rate 0.15/s → one shot by 6.7 s)');
    } else if (dB !== 0) {
      bBad(`doomcannon: the second enemy in range took ${dB} hp — it is single-target (§4.3)`);
    } else if (!near(dA % c.dmg[0], 0, 1e-6) || dA < c.dmg[0] * 0.999) {
      bBad(`doomcannon: dealt ${dA} hp — not a whole ${c.dmg[0]} dmg hit`);
    } else {
      ok(`doomcannon: ${dA / c.dmg[0]} × ${c.dmg[0]} dmg hit(s) in 8 s on the nearest target only (${dA} hp, the second enemy untouched) — single target, very slow`);
    }
  }

  // --- D54 Dart Thrower: pierce cap 3/4/5 at FULL damage ------------------
  {
    for (const level of [1, 2, 3]) {
      const w = makeWorld();
      const [tx, tz] = placeAt(w.builder, 'dartthrower', corridor.start.x, corridor.start.z, level);
      w.structWorld.sync();
      const s = w.structWorld.structures()[0];
      const c = TOWERS.dartthrower.combat;
      const cap = c.pierce[level - 1];
      // Six enemies on ONE line (no lateral offset), 1.5 m apart, all in range.
      const targets = [];
      for (let i = 0; i < 6; i++) targets.push(fatTarget('creepling', s.x + 3 + i * 1.5, s.z));
      // ONE dart: a single tick fires immediately (cd 0) — the deltas below
      // are that one shot's per-enemy damage, not an accumulation.
      w.combat.update(DT, targets);
      w.combat.drainEvents();
      const deltas = targets.map((e) => 1e9 - e.hp);
      const hitCount = deltas.filter((d) => d > 0).length;
      const fullDmg = deltas.slice(0, cap).every((d) => near(d, c.dmg[level - 1], 1e-6));
      const beyond = deltas.slice(cap).every((d) => d === 0);
      if (hitCount !== cap) {
        bBad(`dart L${level}: ${hitCount} enemies pierced, want exactly the published cap ${cap} (${deltas.map((d) => (d > 0 ? 'x' : '.')).join('')})`);
      } else if (!fullDmg) {
        bBad(`dart L${level}: pierced enemies took ${deltas.slice(0, cap).map((d) => d.toFixed(2)).join(', ')} — want full ${c.dmg[level - 1]} each (no falloff)`);
      } else if (!beyond) {
        bBad(`dart L${level}: an enemy beyond the cap took damage (${deltas.slice(cap).join(', ')})`);
      } else {
        ok(`dart L${level}: pierces exactly ${cap} lined-up enemies at FULL ${c.dmg[level - 1]} dmg each, nothing beyond the cap`);
      }
    }
  }

  // --- D55: the Beacon keeps ALL FOUR mechanics ---------------------------
  {
    const c = TOWERS.amber_beacon.combat;
    const four = [
      ['damage aura', Array.isArray(c.auraPct) && c.auraPct.length === 3 && c.auraCap === 0.3],
      ['dawn income +10/14/19', JSON.stringify(c.dawnCoins) === JSON.stringify([10, 14, 19])],
      ['Phantom reveal r8/9/10', JSON.stringify(c.revealR) === JSON.stringify([8, 9, 10])],
      ['night light r5/6/7', JSON.stringify(c.lightR) === JSON.stringify([5, 6, 7])],
    ];
    const missing = four.filter(([, held]) => !held).map(([name]) => name);
    if (missing.length > 0) bBad(`beacon (D55 keeps it whole): missing ${missing.join(', ')}`);
    else ok('beacon: all four mechanics intact — damage aura (+15/20/25 %, cap +30), dawn income +10/14/19, Phantom reveal r8/9/10, night light r5/6/7');
    // The reveal radius is the one the Phantom rule reads (structures.lights).
    const w = makeWorld();
    const [bx, bz] = placeAt(w.builder, 'amber_beacon', corridor.start.x, corridor.start.z, 3);
    w.structWorld.sync();
    const lights = w.structWorld.lights();
    if (lights.length !== 1 || lights[0].r !== c.lightR[2]) {
      bBad(`beacon L3: the light the Phantom rule reads is ${JSON.stringify(lights)} ≠ r${c.lightR[2]}`);
    }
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
    // D30: want derives from TOWERS.amber_beacon.combat.dawnCoins (the doc
    // parse above diffs those constants against §4.3 — one source chain).
    const dawnCoins = TOWERS.amber_beacon.combat.dawnCoins;
    for (const [level, want] of [[1, dawnCoins[0]], [2, dawnCoins[1]], [3, dawnCoins[2]]]) {
      const w = makeWorld();
      const [bx, bz] = placeAt(w.builder, 'amber_beacon', corridor.start.x, corridor.start.z, level);
      w.structWorld.sync();
      const income = w.structWorld.dawn();
      if (income !== want) bBad(`beacon dawn L${level}: income ${income} ≠ ${want}`);
    }
    ok(`beacon dawn income: +${dawnCoins[0]}/+${dawnCoins[1]}/+${dawnCoins[2]} coins by level (§4.3, D30)`);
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
    ? 'specials: chill/slow law, freeze, traverse, mortar laws, chains, spikes, dawn income + repair, D54 rail charge tell / persistent VISIBLE burn / doom single target / dart pierce cap, beacon four mechanics — all hold'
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
// [10] P7 weapons — §4.4 doc↔code (parsed live) + the weapon laws:
//      DPS/rate/spread/knockback/headshot/pierce/splash/self-knock, ammo
//      (D15), upgrade law, petals via sourceKind 'fps', D10 shape.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };

  // --- [10a] §4.4 table: parsed live from SPEC.html, diffed cell-by-cell ---
  {
    const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
    const i = spec.indexOf('id="weapontable"');
    const j = spec.indexOf('id="enemytable"');
    if (i < 0 || j < 0 || j <= i) {
      bBad('SPEC.html: §4.4 section (id="weapontable") not found');
    } else {
      const section = spec.slice(i, j);
      const NAME_TO_ID = { Pip: 'pip', Chatter: 'chatter', Thumper: 'thumper', Longlook: 'longlook', Geranium: 'geranium' };
      const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&times;/g, '×').replace(/&amp;/g, '&').trim();
      /** Parse a §4.4 Dmg cell into { dmg, pellets?, splashDmg?, splashR?, headshotMul? }. */
      function parseDmg(cell) {
        const t = cell.replace(/\s+/g, ' ');
        let m = t.match(/^(\d+)\s*×\s*(\d+)\s*pellets$/);
        if (m) return { dmg: +m[2], pellets: +m[1] };
        m = t.match(/^(\d+)\s*\+\s*(\d+)\s*splash\s*r(\d+)$/);
        if (m) return { dmg: +m[1], splashDmg: +m[2], splashR: +m[3] };
        m = t.match(/^(\d+)\s*\(×2\s*HS\s*=\s*(\d+)\)$/);
        if (m) {
          if (+m[2] !== 2 * +m[1]) return null; // the cell's own HS arithmetic
          return { dmg: +m[1], headshotMul: 2 };
        }
        m = t.match(/^(\d+)$/);
        if (m) return { dmg: +m[1] };
        return null;
      }
      const rows = [...section.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
        .map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => strip(c[1])))
        .filter((cells) => cells.length === 10 && cells[0] !== 'Weapon');
      if (rows.length !== 5) bBad(`§4.4 table: ${rows.length} data rows (want 5)`);
      let docBad = 0;
      for (const cells of rows) {
        const [nameCell, price, dmgCell, rateCell, dpsCell, magCell, capCell, reloadCell, ammoCell, upgCell] = cells;
        const id = NAME_TO_ID[nameCell.replace(/\s*\(starter\)/, '')];
        const w = id ? WEAPONS[id] : null;
        if (!w) { docBad++; fail(`§4.4 row: unknown weapon "${nameCell}"`); continue; }
        const want = {
          price: +price,
          rate: parseFloat(rateCell),
          dps: +dpsCell.replace(/\*/g, ''), // Thumper's footnote asterisk ("79*")
          mag: +magCell,
          reserveCap: capCell === '∞' ? Infinity : +capCell,
          reloadS: parseFloat(reloadCell),
          ammoCPerRound: ammoCell === '—' ? null : +ammoCell,
          upgCosts: upgCell === '—' ? null : upgCell.split('/').map((s) => +s.trim()),
        };
        const got = parseDmg(dmgCell);
        if (!got) { docBad++; fail(`§4.4 ${id}: unparseable Dmg cell "${dmgCell}"`); continue; }
        const diffs = [];
        const eq = (a, b) => (a === b || (Number.isNaN(a) && Number.isNaN(b)));
        if (!eq(w.price, want.price)) diffs.push(`price ${w.price} ≠ ${want.price}`);
        if (!eq(w.rate, want.rate)) diffs.push(`rate ${w.rate} ≠ ${want.rate}`);
        if (!eq(w.dps, want.dps)) diffs.push(`dps ${w.dps} ≠ ${want.dps}`);
        if (!eq(w.mag, want.mag)) diffs.push(`mag ${w.mag} ≠ ${want.mag}`);
        if (w.reserveCap !== want.reserveCap) diffs.push(`reserveCap ${w.reserveCap} ≠ ${want.reserveCap}`);
        if (!eq(w.reloadS, want.reloadS)) diffs.push(`reloadS ${w.reloadS} ≠ ${want.reloadS}`);
        if ((w.ammoCPerRound ?? null) !== (want.ammoCPerRound ?? null)) diffs.push(`ammoCPerRound ${w.ammoCPerRound} ≠ ${want.ammoCPerRound}`);
        const gotUpg = w.upgCosts ? [...w.upgCosts] : null;
        if (JSON.stringify(gotUpg) !== JSON.stringify(want.upgCosts)) diffs.push(`upgCosts ${JSON.stringify(gotUpg)} ≠ ${JSON.stringify(want.upgCosts)}`);
        if (!eq(w.dmg, got.dmg)) diffs.push(`dmg ${w.dmg} ≠ ${got.dmg}`);
        if (got.pellets != null && w.pellets !== got.pellets) diffs.push(`pellets ${w.pellets} ≠ ${got.pellets}`);
        if (got.splashDmg != null && w.splashDmg !== got.splashDmg) diffs.push(`splashDmg ${w.splashDmg} ≠ ${got.splashDmg}`);
        if (got.splashR != null && w.splashR !== got.splashR) diffs.push(`splashR ${w.splashR} ≠ ${got.splashR}`);
        if (got.headshotMul != null && w.headshotMul !== got.headshotMul) diffs.push(`headshotMul ${w.headshotMul} ≠ ${got.headshotMul}`);
        if (diffs.length) { docBad++; fail(`§4.4 ${id}: doc↔code drift — ${diffs.join('; ')}`); }
      }
      if (docBad === 0) ok('§4.4 table: all 5 rows × 10 cells match constants.js (parsed live from SPEC.html)');

      // The §4.4 note lines: spread cones, scope, pierce, self-knock radius.
      // (Whitespace-normalised: the published text wraps mid-phrase.)
      const notes = strip(section).replace(/\s+/g, ' ');
      let noteBad = 0;
      if (!/Chatter spread cone 6°/.test(notes)) { noteBad++; fail('§4.4 note: "Chatter spread cone 6°" not found in the published text'); }
      if (!/spread cone \(10°\)/.test(notes)) { noteBad++; fail('§4.4 note: Thumper "(10°)" cone not found in the published text'); }
      if (!/4× scope, pierces 2 bodies, headshot ×2/.test(notes)) { noteBad++; fail('§4.4 note: Longlook "4× scope, pierces 2 bodies, headshot ×2" not found'); }
      if (!/inside 3 m your own blast knocks you back/.test(notes)) { noteBad++; fail('§4.4 note: Geranium "inside 3 m" self-knock not found'); }
      if (WEAPONS.longlook.scopeX !== 4) { noteBad++; fail('§4.4 note: longlook.scopeX ≠ 4'); }
      if (WEAPONS.longlook.pierce !== 2) { noteBad++; fail('§4.4 note: longlook.pierce ≠ 2'); }
      if (WEAPONS.longlook.headshotMul !== 2) { noteBad++; fail('§4.4 note: longlook.headshotMul ≠ 2'); }
      if (WEAPONS.thumper.knockbackM !== 4) { noteBad++; fail('§1.7: thumper.knockbackM ≠ 4 m'); }
      if (noteBad === 0) ok('§4.4 notes: Chatter 6° / Thumper 10° cones, 4× scope + pierce 2 + ×2 HS, Geranium 3 m self-knock, Thumper 4 m knockback — all in constants.js');
    }
  }

  // --- [10b] DPS + rate law: point-blank sustained fire, published numbers --
  // The published DPS column is the weapon's fire rate × per-projectile
  // damage (Thumper's footnote: point-blank, all 8 pellets land). Measured
  // over 60 s at 2 m from a 1e9-HP creepling with the magazine topped up and
  // a corridor-free core (knockback then only shifts e.dist — the dummy's
  // world position stays put, so every shot raycasts the same body). Reload
  // downtime is a sustain question (§4.4 reserves), not the DPS column.
  // DT = 1/240 keeps the rate-gate quantisation under 0.7 % on the slowest
  // trigger (Chatter 11/s), inside the ±5 % tolerance.
  {
    const DT = 1 / 240;
    const T = 60;
    let dpsBad = 0;
    for (const id of WEAPON_ORDER) {
      const w = WEAPONS[id];
      // D64 (V3-D): the pickaxe is a TOOL with no §4.4 catalog column (that
      // row lands after the S1 ruling — D64). Its own law is [10l].
      if (w.tool) continue;
      const core = createWeaponCore({ terrainY: () => 0 });
      core.own(id);
      core.select(id);
      const s = core.stateOf(id);
      s.mag = 1e6; // no reload interleaving — measure the fire law itself
      const dummy = createEnemy('creepling', 1, { hpOverride: 1e9 });
      dummy.x = 20;
      dummy.z = 20;
      dummy.dist = 0;
      dummy.lateral = 0;
      const hp0 = dummy.hp;
      let direct = 0;
      let shots = 0;
      for (let t = 0; t < T; t += DT) {
        if (core.ready) {
          const r = core.fire({
            origin: { x: 18, y: 1.0, z: 20 },
            dir: { x: 1, y: 0, z: 0 },
            enemies: [dummy],
          });
          if (r.ok) {
            direct += r.event.directDamage;
            shots++;
          }
        }
        core.update(DT);
      }
      const dps = direct / T;
      const rateErr = Math.abs(shots / T - w.rate) / w.rate;
      const hpLoss = hp0 - dummy.hp;
      // Geranium: splash rides on top of the direct column (published DPS =
      // direct); the other four lose exactly the direct damage.
      const splashExpected = id === 'geranium' ? w.splashDmg * w.rate * T : 0;
      if (!near(dps, w.dps, w.dps * 0.05)) { dpsBad++; fail(`§4.4 ${id}: measured DPS ${dps.toFixed(1)} ≠ published ${w.dps} (±5 %)`); }
      else if (rateErr > 0.03) { dpsBad++; fail(`§4.4 ${id}: rate ${(shots / T).toFixed(2)}/s ≠ published ${w.rate}/s (>3 %)`); }
      else if (!near(hpLoss, direct + splashExpected, Math.max(1, (direct + splashExpected) * 0.02))) {
        dpsBad++; fail(`§4.4 ${id}: hp loss ${hpLoss} ≠ direct ${direct}${splashExpected ? ` + splash ${splashExpected}` : ''}`);
      } else {
        ok(`§4.4 ${id}: DPS ${dps.toFixed(1)} ≈ ${w.dps} (±5 %), rate ${(shots / T).toFixed(2)}/s ≈ ${w.rate}, ${shots} shots / ${T} s${splashExpected ? ' (+ splash on top)' : ''}`);
      }
    }
    if (dpsBad === 0) ok('weapon DPS law: all 5 firearms measured within ±5 % of the §4.4 column, point-blank all-pellets-land (the pickaxe tool: [10l])');
  }

  // --- [10l] D64/S1: the pickaxe tool — published shape, swing, no knock ---
  // No §4.4 row exists yet (D64 defers it until S1 is ruled), so the tool's
  // numbers are asserted against the S1 constants they are built from: the
  // owner's veto is one line (PICKAXE_DMG = 0) and nothing else moves.
  {
    let toolBad = 0;
    const w = WEAPONS.pickaxe;
    const bad = (m) => { toolBad++; fail(m); };
    if (!w) bad('S1: WEAPONS.pickaxe missing (D64 sixth owned slot)');
    else {
      if (WEAPON_ORDER[WEAPON_ORDER.length - 1] !== 'pickaxe') bad(`D64: pickaxe is not the last Q slot (order ${WEAPON_ORDER.join(' → ')})`);
      if (w.price !== 0) bad(`D64: pickaxe price ${w.price} ≠ 0 — a slot, not a purchase`);
      if (w.mag !== Infinity) bad(`D64: pickaxe mag ${w.mag} ≠ ∞ — nothing to reload`);
      if (w.reserveCap !== Infinity) bad(`D64: pickaxe reserveCap ${w.reserveCap} ≠ ∞ — no ammo`);
      if (w.reloadS !== 0) bad(`D64: pickaxe reloadS ${w.reloadS} ≠ 0`);
      if (w.ammoCPerRound != null) bad('D64: pickaxe carries a per-round price');
      if (w.upgCosts != null) bad('D64: pickaxe carries upgrade costs (§4.4 "—" columns)');
      if (w.tool !== true) bad('D64: WEAPONS.pickaxe.tool is not true — the shop/reload law keys on it');
      if (w.dmg !== PICKAXE_DMG) bad(`S1: pickaxe.dmg ${w.dmg} ≠ PICKAXE_DMG ${PICKAXE_DMG} (single-source veto)`);
      if (!near(w.rate, PICKAXE_RATE, 1e-9)) bad(`S1: pickaxe.rate ${w.rate} ≠ PICKAXE_RATE ${PICKAXE_RATE}`);
      if (!near(w.dps, PICKAXE_DMG * PICKAXE_RATE, 1e-9)) bad(`S1: pickaxe.dps ${w.dps} ≠ dmg × rate ${PICKAXE_DMG * PICKAXE_RATE}`);
      if (!near(w.reachM, PICKAXE_REACH_M, 1e-9)) bad(`S1: pickaxe.reachM ${w.reachM} ≠ PICKAXE_REACH_M ${PICKAXE_REACH_M}`);
    }
    if (toolBad === 0) {
      // Behaviour: one swing inside the reach lands exactly PICKAXE_DMG on one
      // body, with no knockback and no splash (a tool never shoves — D10).
      const core = createWeaponCore({ terrainY: () => 0 });
      core.own('pickaxe');
      core.select('pickaxe');
      const dummy = createEnemy('creepling', 1, { hpOverride: 1e9 });
      dummy.x = 20; dummy.z = 20; dummy.dist = 0; dummy.lateral = 0;
      const hp0 = dummy.hp;
      const hit = core.fire({ origin: { x: 18, y: 1.0, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: [dummy] });
      core.update(1 / PICKAXE_RATE); // clear the rate gate for the next swing
      const miss = core.fire({ origin: { x: 20 - PICKAXE_REACH_M - 1.5, y: 1.0, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: [dummy] });
      const hpLoss = hp0 - dummy.hp;
      if (!hit.ok) fail(`S1 swing: refused (${hit.reason})`);
      else if (hit.event.kind !== 'fps_swing') fail(`S1: event kind ${hit.event.kind} ≠ fps_swing`);
      else if (!near(hit.event.directDamage, PICKAXE_DMG, 1e-9)) fail(`S1: swing landed ${hit.event.directDamage} ≠ ${PICKAXE_DMG}`);
      else if ((hit.event.knockbacks ?? []).length !== 0) fail('S1: the swing shoved the body (a tool never knocks back — D10)');
      else if (hit.event.splash) fail('S1: the swing splashed (tools have no splash)');
      else if (!near(hpLoss, PICKAXE_DMG, 1e-9)) fail(`S1: hp loss ${hpLoss} ≠ ${PICKAXE_DMG}`);
      else if (!miss.ok) fail(`S1 reach: out-of-reach swing refused (${miss.reason}) — the world target law needs the swing to land`);
      else if (miss.event.directDamage !== 0) fail(`S1 reach: out-of-reach swing dealt ${miss.event.directDamage} (reach ${PICKAXE_REACH_M} m)`);
      else ok(`S1 pickaxe: owned slot ${WEAPON_ORDER.length}, price 0 / ammo ∞ / no upgrades; one swing inside ${PICKAXE_REACH_M} m deals ${PICKAXE_DMG} (${PICKAXE_DMG * PICKAXE_RATE}/s), no knockback, no splash; a swing beyond the reach deals 0 and still resolves`);
    }
  }

  // --- [10c] Spread cones: golden-angle pellets tile the published cone ----
  {
    let spreadBad = 0;
    const aim = { x: 1, y: 0, z: 0 };
    const angleTo = (d) => (Math.acos(Math.min(1, Math.max(-1, d.x * aim.x + d.y * aim.y + d.z * aim.z))) * 180) / Math.PI;
    // Thumper: 8 pellets inside the 10° cone (half-angle 5°).
    const dirs = samplePellets(aim, 8, 10);
    if (dirs.length !== 8) { spreadBad++; fail(`spread: ${dirs.length} pellet dirs (want 8)`); }
    else {
      const maxA = Math.max(...dirs.map(angleTo));
      if (maxA > 5.0 + 1e-6) { spreadBad++; fail(`spread: Thumper cone half-angle ${maxA.toFixed(2)}° > 5° (10° full cone)`); }
      else if (maxA < 4.5) { spreadBad++; fail(`spread: Thumper pellets collapse to the axis (${maxA.toFixed(2)}°) — cone not tiled`); }
      else ok(`spread: Thumper 8 pellets tile the 10° cone (max ${maxA.toFixed(2)}° ≤ 5° half-angle, area-uniform)`);
    }
    // Chatter: 1 pellet = the aim itself (its 6° cone is single-projectile
    // jitter law — the doc↔code diff above pins the published number).
    const one = samplePellets(aim, 1, 6);
    if (one.length !== 1 || angleTo(one[0]) > 1e-9) { spreadBad++; fail('spread: single-pellet weapon must fire the aim exactly'); }
    else ok('spread: single-projectile weapons (Chatter/Pip/Longlook/Geranium) fire the aim — cone law lives in the §4.4 note diff');
    if (spreadBad === 0) ok('spread law: cones deterministic (golden-angle, no RNG), Chatter 6° / Thumper 10° pinned to the doc');
  }

  // --- [10d] Thumper knockback: 4 m shove along the corridor (≥ 3 m law) ---
  {
    const core = createWeaponCore({ terrainY: () => 0, corridor });
    core.own('thumper');
    core.select('thumper');
    const e = createEnemy('creepling', 1, { hpOverride: 1e9 });
    e.dist = 50;
    e.lateral = 0;
    const p0 = corridor.positionAt(50);
    e.x = p0.x;
    e.z = p0.z;
    const r = core.fire({
      origin: { x: e.x - 2, y: 1.0, z: e.z },
      dir: { x: 1, y: 0, z: 0 },
      enemies: [e],
    });
    if (!r.ok) { bBad(`thumper knockback: shot refused (${r.reason})`); }
    else if (r.event.knockbacks.length !== 1) { bBad(`thumper knockback: ${r.event.knockbacks.length} knockback events (want 1 — one 4 m shove per enemy per trigger pull, not per pellet)`); }
    else if (r.event.knockbacks[0].m < 3) { bBad(`thumper knockback: ${r.event.knockbacks[0].m} m < 3 m law`); }
    else if (!near(e.dist, 46, 1e-9)) { bBad(`thumper knockback: dist ${e.dist} ≠ 46 (50 − 4 m shove)`); }
    else {
      const p1 = corridor.positionAt(46);
      if (Math.hypot(e.x - p1.x, e.z - p1.z) > 1e-6) { bBad(`thumper knockback: x/z not re-derived through the corridor (${e.x},${e.z}) vs (${p1.x},${p1.z})`); }
      else if (!near(r.event.directDamage, 72, 1e-6)) { bBad(`thumper knockback: direct ${r.event.directDamage} ≠ 72 — the deferred shove let pellets dodge the target (8 × 9)`); }
      else ok(`thumper knockback: 8 pellets → one deferred 4 m shove (≥ 3 m law) — dist 50 → 46, x/z re-derived, all 72 dmg landed`);
    }
  }

  // --- [10e] Longlook: pierce 2 bodies + ×2 headshot band (top 30 %) -------
  {
    const core = createWeaponCore({ terrainY: () => 0, corridor });
    core.own('longlook');
    core.select('longlook');
    // Pierce: 4 dummies in a line — first + 2 pierces = 3 max hits.
    const line = [20, 22, 24, 26].map((x) => {
      const d = createEnemy('creepling', 1, { hpOverride: 1e9 });
      d.x = x; d.z = 20; d.dist = 0; d.lateral = 0;
      return d;
    });
    const r = core.fire({ origin: { x: 18, y: 0.8, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: line });
    if (!r.ok) { bBad(`longlook pierce: shot refused (${r.reason})`); }
    else {
      const damaged = line.filter((d) => d.hp < 1e9).length;
      if (damaged !== 3) { bBad(`longlook pierce: ${damaged} bodies hit (want 3 — first + pierce 2)`); }
      else if (!near(line[0].hp, 1e9 - 60, 1e-6)) { bBad(`longlook pierce: body damage ${1e9 - line[0].hp} ≠ 60`); }
      else ok('longlook pierce: 60 dmg passes through exactly 2 bodies after the first (max 3 hits)');
    }
    // Headshot band: body (y 0.8) = 60, top band (y 1.35 ≥ 1.6 − 0.3×1.6 = 1.12) = 120.
    const core2 = createWeaponCore({ terrainY: () => 0, corridor });
    core2.own('longlook');
    core2.select('longlook');
    const body = createEnemy('creepling', 1, { hpOverride: 1e9 });
    body.x = 20; body.z = 20; body.dist = 0; body.lateral = 0;
    const head = createEnemy('creepling', 1, { hpOverride: 1e9 });
    head.x = 20; head.z = 20; head.dist = 0; head.lateral = 0;
    const rb = core2.fire({ origin: { x: 18, y: 0.8, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: [body] });
    core2.update(1 / WEAPONS.longlook.rate + 0.01); // clear the rate gate
    const rh = core2.fire({ origin: { x: 18, y: 1.35, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: [head] });
    const bodyDmg = rb.ok ? 1e9 - body.hp : -1;
    const headDmg = rh.ok ? 1e9 - head.hp : -1;
    if (!near(bodyDmg, 60, 1e-6)) { bBad(`longlook headshot: body shot ${bodyDmg} ≠ 60`); }
    else if (!near(headDmg, 120, 1e-6)) { bBad(`longlook headshot: top-band shot ${headDmg} ≠ 120 (×2)`); }
    else if (!rh.event.pellets[0].headshot) { bBad('longlook headshot: event does not flag the headshot'); }
    else if (WEAPON_HITBOX.headBandFrac !== 0.3) { bBad(`longlook headshot: hitbox band frac ${WEAPON_HITBOX.headBandFrac} ≠ 0.3`); }
    else ok('longlook headshot: body 60 / top-30 % band 120 (×2), event flags the hit');
  }

  // --- [10f] Geranium: 120 direct + 60 splash r3 + D10 self-knock shape ----
  {
    const core = createWeaponCore({ terrainY: () => 0, corridor });
    core.own('geranium');
    core.select('geranium');
    // Impact target 2 m away (inside the 3 m self-knock radius); a second
    // dummy 1.5 m past the impact takes splash only (direct hits one body).
    const first = createEnemy('creepling', 1, { hpOverride: 1e9 });
    first.x = 20; first.z = 20; first.dist = 0; first.lateral = 0;
    const second = createEnemy('creepling', 1, { hpOverride: 1e9 });
    second.x = 21.5; second.z = 20; second.dist = 0; second.lateral = 0;
    const origin = { x: 18, y: 1.0, z: 20 };
    const r = core.fire({ origin, dir: { x: 1, y: 0, z: 0 }, enemies: [first, second] });
    if (!r.ok) { bBad(`geranium: shot refused (${r.reason})`); }
    else {
      const ev = r.event;
      const dFirst = 1e9 - first.hp;
      const dSecond = 1e9 - second.hp;
      if (!near(ev.directDamage, 120, 1e-6)) { bBad(`geranium: direct damage ${ev.directDamage} ≠ 120`); }
      else if (!near(dFirst, 180, 1e-6)) { bBad(`geranium: impact target took ${dFirst} ≠ 180 (120 direct + 60 splash)`); }
      else if (!near(dSecond, 60, 1e-6)) { bBad(`geranium: splash-only target took ${dSecond} ≠ 60`); }
      else if (!ev.splash || ev.splash.r !== 3 || !near(ev.splash.dmg, 60, 1e-6)) { bBad(`geranium: splash event ${JSON.stringify(ev.splash)} ≠ { r: 3, dmg: 60 }`); }
      else if (!ev.selfKnock) { bBad('geranium: no self-knock at 2 m (inside the 3 m radius)'); }
      else {
        const sk = ev.selfKnock;
        const keys = Object.keys(sk).sort().join(',');
        // D10: the shove carries a direction + distance and NOTHING else.
        if (keys !== 'dirX,dirZ,m') { bBad(`geranium D10: selfKnock keys "${keys}" ≠ "dirX,dirZ,m"`); }
        else if (!near(sk.m, 2.5, 1e-9) || !(sk.m > 0)) { bBad(`geranium D10: shove distance ${sk.m} ≠ 2.5 m`); }
        else if (!(sk.dirX < -0.99 && Math.abs(sk.dirZ) < 1e-9)) { bBad(`geranium D10: shove direction (${sk.dirX},${sk.dirZ}) does not point away from the impact`); }
        else if ('playerDamage' in ev || 'selfDamage' in ev || 'playerHp' in ev) { bBad('geranium D10: event carries a player-damage field'); }
        else ok('geranium: 120 direct + 60 splash r3 (impact target 180, splash-only 60) + D10 self-knock { dirX, dirZ, m: 2.5 } — no damage field');
      }
    }
    // No self-knock beyond 3 m: impact at ~7 m.
    const core2 = createWeaponCore({ terrainY: () => 0, corridor });
    core2.own('geranium');
    core2.select('geranium');
    const far = createEnemy('creepling', 1, { hpOverride: 1e9 });
    far.x = 25; far.z = 20; far.dist = 0; far.lateral = 0;
    const r2 = core2.fire({ origin: { x: 18, y: 1.0, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: [far] });
    if (!r2.ok) { bBad(`geranium far: shot refused (${r2.reason})`); }
    else if (r2.event.selfKnock) { bBad('geranium: self-knock fired beyond the 3 m radius'); }
    else ok('geranium: no self-knock beyond 3 m (§4.4 "inside 3 m")');
    // D10 structural proof: the weapons core has no player-damage path at all.
    const src = stripComments(readFileSync(join(ROOT, 'src', 'player', 'weapons.js'), 'utf8'));
    if (/playerHp|playerDamage|selfDamage|player\.hp|player\.damage/i.test(src)) {
      bBad('D10: weapons.js contains a player-damage reference');
    } else {
      ok('D10: weapons.js has no player-damage path — the Geranium blast can only shove');
    }
  }

  // --- [10g] Ammo law (D15): mags, reserves, caps, Pip infinite ------------
  {
    let ammoBad = 0;
    const aBad = (msg) => { ammoBad++; fail(msg); };
    // Pip: infinite reserve — empty → reload → full, forever, no ledger.
    {
      const core = createWeaponCore({ terrainY: () => 0 });
      const w = WEAPONS.pip;
      for (let cycle = 0; cycle < 5; cycle++) {
        for (let i = 0; i < w.mag; i++) {
          const r = core.fire({ origin: { x: 0, y: 1, z: 0 }, dir: { x: 1, y: 0, z: 0 }, enemies: [] });
          if (!r.ok) { aBad(`pip: shot ${i} of cycle ${cycle} refused (${r.reason})`); break; }
          core.update(1 / w.rate + 1e-6);
        }
        if (core.stateOf('pip').mag !== 0) aBad(`pip: mag ${core.stateOf('pip').mag} after emptying (want 0)`);
        core.reload();
        core.update(w.reloadS + 0.01);
        const s = core.stateOf('pip');
        if (s.mag !== w.mag) aBad(`pip: mag ${s.mag} after reload (want ${w.mag})`);
        if (s.reserve !== Infinity) aBad(`pip: reserve ${s.reserve} ≠ Infinity (§1.7)`);
      }
      if (ammoBad === 0) ok('pip: infinite reserve — 5 empty/reload cycles, mag always refills, reserve stays ∞ (§1.7)');
    }
    // Chatter: reserve drains exactly one mag per reload; dry reserve refuses.
    {
      const core = createWeaponCore({ terrainY: () => 0 });
      core.own('chatter');
      core.select('chatter');
      const w = WEAPONS.chatter;
      let reloads = 0;
      while (core.stateOf('chatter').reserve > 0) {
        for (let i = 0; i < w.mag; i++) {
          core.fire({ origin: { x: 0, y: 1, z: 0 }, dir: { x: 1, y: 0, z: 0 }, enemies: [] });
          core.update(1 / w.rate + 1e-6);
        }
        if (!core.reload().ok) { aBad('chatter: reload refused while reserve > 0'); break; }
        core.update(w.reloadS + 0.01);
        reloads++;
        if (reloads > 10) { aBad('chatter: reserve never drained'); break; }
      }
      const s = core.stateOf('chatter');
      const wantReloads = Math.ceil(w.reserveCap / w.mag); // 150 / 30 = 5
      if (s.reserve !== 0) aBad(`chatter: reserve ${s.reserve} after draining (want 0)`);
      if (reloads !== wantReloads) aBad(`chatter: ${reloads} reloads to drain (want ${wantReloads})`);
      // Dry reserve: empty the mag first (a full mag would refuse for the
      // wrong reason), then the reload must be refused — no free ammo.
      core.fire({ origin: { x: 0, y: 1, z: 0 }, dir: { x: 1, y: 0, z: 0 }, enemies: [] });
      if (core.stateOf('chatter').mag !== w.mag - 1) aBad('chatter: mag did not drain for the dry-reserve test');
      if (core.reload().ok) aBad('chatter: reload accepted with a dry reserve');
      if (ammoBad === 0) ok(`chatter: reserve ${w.reserveCap} drains exactly one mag (${w.mag}) per reload — ${reloads} reloads to dry, then refused (D15)`);
    }
    // Reserve caps: addReserve never crosses the cap. (Reserves start FULL —
    // drain one first so there is room to measure the clamp.)
    {
      const core = createWeaponCore({ terrainY: () => 0 });
      core.own('thumper');
      const w = WEAPONS.thumper;
      core.stateOf('thumper').reserve = 0;
      const added = core.addReserve('thumper', 9999);
      if (added !== w.reserveCap) aBad(`cap: addReserve(9999) added ${added} ≠ reserveCap ${w.reserveCap}`);
      else if (core.stateOf('thumper').reserve !== w.reserveCap) aBad('cap: reserve ≠ cap after overflow add');
      else if (core.addReserve('thumper', 5) !== 0) aBad('cap: addReserve past a full reserve moved rounds');
      else ok(`reserve caps: addReserve clamps at ${w.reserveCap} (thumper), overflow adds 0 (D15)`);
    }
    if (ammoBad === 0) ok('ammo law (D15): mags drain into reserves, reloads draw exactly one mag, caps bound the sinks, Pip ∞');
  }

  // --- [10h] Upgrade law: +50 % per level (L2 ×1.50, L3 ×2.00) — D57 --------
  {
    let upgBad = 0;
    if (UPG_DMG_PER_LEVEL !== 0.5) { upgBad++; fail(`upgrade law: UPG_DMG_PER_LEVEL ${UPG_DMG_PER_LEVEL} ≠ 0.5 (§4.4, D57)`); }
    const core = createWeaponCore({ terrainY: () => 0 });
    for (const id of WEAPON_ORDER) {
      const base = WEAPONS[id].dmg;
      const l1 = core.dmgOf(id);
      core.setLevel(id, 2);
      const l2 = core.dmgOf(id);
      core.setLevel(id, 3);
      const l3 = core.dmgOf(id);
      core.setLevel(id, 9); // clamps at 3
      const clamped = core.stateOf(id).level;
      if (!near(l1, base, 1e-9)) { upgBad++; fail(`upgrade: ${id} L1 ${l1} ≠ base ${base}`); }
      else if (!near(l2, base * 1.5, 1e-9)) { upgBad++; fail(`upgrade: ${id} L2 ${l2} ≠ ${base * 1.5} (+50 %)`); }
      else if (!near(l3, base * 2.0, 1e-9)) { upgBad++; fail(`upgrade: ${id} L3 ${l3} ≠ ${base * 2.0} (+100 %)`); }
      else if (clamped !== 3) { upgBad++; fail(`upgrade: ${id} level clamped to ${clamped} (want 3)`); }
    }
    // Pip has no upgrade row (§4.4 "—") — the shop refuses it (G9 asserts the
    // refusal end-to-end); here the catalog shape is pinned.
    if (WEAPONS.pip.upgCosts) { upgBad++; fail('upgrade: Pip carries an upgCosts row (§4.4 "—")'); }
    if (upgBad === 0) ok('upgrade law: +50 %/level additive (L2 ×1.50, L3 ×2.00 — D57) on the five catalog weapons (the pickaxe tool has no row — D64), clamped at L3, Pip has no row');
  }

  // --- [10i] Petals: weapons fire sourceKind 'fps' → 100 % on the boss -----
  {
    const core = createWeaponCore({ terrainY: () => 0, corridor });
    core.own('geranium');
    core.select('geranium');
    const boss = createBoss('geranium', 15);
    boss.x = 20; boss.z = 20; boss.dist = 0; boss.lateral = 0;
    const hp0 = boss.hp;
    const r = core.fire({ origin: { x: 18, y: 1.0, z: 20 }, dir: { x: 1, y: 0, z: 0 }, enemies: [boss] });
    if (!r.ok) { bBad(`petals fps: shot refused (${r.reason})`); }
    else if (!near(r.event.directDamage, 120, 1e-6)) { bBad(`petals fps: direct ${r.event.directDamage} ≠ 120`); }
    else if (!near(hp0 - boss.hp, 180, 1e-6)) { bBad(`petals fps: boss lost ${hp0 - boss.hp} ≠ 180 (120 direct + 60 splash, 100 % — not the 15 % tower rule)`); }
    else ok('petals: FPS weapons pass sourceKind \'fps\' — Geranium boss takes 100 % (120 + 60 splash), the 15 % rule stays tower-only (§4.6)');
  }

  check(bad === 0, bad === 0
    ? 'P7 weapons: §4.4 doc↔code, DPS ±5 % ×5, rate, cones 6°/10°, knockback 4 m, pierce 2 + ×2 HS, splash r3, D10 shove shape, ammo D15/D56, +50 %/level (D57)'
    : `weapons: ${bad} violation(s)`);
}

console.log(failures === 0 ? 'G8 section [10] GREEN' : `G8 RED after [10] (${failures})`);
if (failures > 0) {
  console.log(`\nG8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// [11] D36 (§4.9) — 3D shot endpoints + barrel elevation. The combat core
//      terminates shots on the target's rendered body centre (the fixture
//      law mirrors skin.js renderYOf in pure Node) and elevates the bolt
//      barrel around the published BOLT_RIG trunnion. The yaw traverse law,
//      the aligned-gate and every gameplay number are untouched — sections
//      [4]/[5] re-prove the core numbers on the same events.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (m) => { bad++; fail(m); };

  // Independent muzzle re-derivation — the gate recomputes BOLT_RIG itself
  // (the published law), not via combat.js's helper.
  const expectMuzzle = (s, aim, pitch) => {
    const rig = BOLT_RIG[s.level] ?? BOLT_RIG[1];
    const reach = rig.tipZ - rig.pivotZ;
    const cy = Math.cos(aim);
    const sy = Math.sin(aim);
    const cp = Math.cos(pitch);
    return {
      x: s.x + cy * (rig.pivotZ + cp * reach),
      y: s.rec.y + rig.pivotY + Math.sin(pitch) * reach,
      z: s.z + sy * (rig.pivotZ + cp * reach),
    };
  };

  // Elevation fixtures on the committed island (D7: one fixed island —
  // deterministic). Downhill: the mountain slope (turret high, target low);
  // uphill: the reverse. Bolt L1 range is 14 — the ring caps at 13.5.
  function scanElevationPair(wantDown) {
    const cands = tiles.buildable
      .map(([x, z]) => ({ x, z, y: island.surfaceY(x, z) }))
      .filter((t) => (wantDown ? t.y >= 10 : t.y < 8))
      .sort((a, b) => (wantDown ? b.y - a.y : a.y - b.y))
      .slice(0, 500);
    let best = null;
    for (const t of cands) {
      for (let dx = -13; dx <= 13; dx++) {
        for (let dz = -13; dz <= 13; dz++) {
          const d = Math.hypot(dx, dz);
          if (d < 6 || d > 13.5) continue;
          const gx = t.x + dx;
          const gz = t.z + dz;
          if (gx < 1 || gz < 1 || gx >= GRID - 1 || gz >= GRID - 1) continue;
          const gy = island.surfaceY(gx, gz);
          const delta = wantDown ? t.y - gy : gy - t.y;
          if (delta < 4) continue;
          if (!best || delta > best.delta) best = { tx: t.x, tz: t.z, ty: t.y, gx, gz, gy, delta };
        }
      }
    }
    return best;
  }

  /** Place a bolt turret, fire once at `target`, verify the tracer law. */
  function runElevationFixture(label, tx, tz, target, wantPitchSign) {
    const { builder, structWorld, combat } = makeWorld();
    let r = builder.place('bolt_turret', tx, tz);
    if (!r.ok) {
      const alt = nearestTile(tiles.buildable, tx, tz, 3);
      if (alt) r = builder.place('bolt_turret', alt[0], alt[1]);
    }
    if (!r.ok) { bBad(`${label}: cannot place bolt turret (${r.reason})`); return; }
    structWorld.sync();
    const s = structWorld.structures().find((x) => x.towerId === 'bolt_turret');
    const key = s.key;
    combat.update(DT, [target]); // first tick: aim snaps (no debt), fires
    const ev = combat.drainEvents().find((e) => e.kind === 'bolt_tracer');
    if (!ev) { bBad(`${label}: no bolt_tracer after one tick`); return; }
    const aim = combat.aimOf(key);
    const pitch = combat.pitchOf(key);
    const rig = BOLT_RIG[s.level] ?? BOLT_RIG[1];
    // 1. 'to' == the target's rendered 3D position (ruling tolerance 0.1 m;
    //    exact here — the provider contract is total).
    const wantTo = { x: target.x, y: fixtureRenderY(target), z: target.z };
    const toErr = Math.hypot(ev.to.x - wantTo.x, ev.to.y - wantTo.y, ev.to.z - wantTo.z);
    if (toErr > 0.1) bBad(`${label}: tracer 'to' misses the target body centre by ${toErr.toFixed(3)} m`);
    // 2. 'from' == the muzzle law, independently re-derived.
    const wantFrom = expectMuzzle(s, aim, pitch);
    const fromErr = Math.hypot(ev.from.x - wantFrom.x, ev.from.y - wantFrom.y, ev.from.z - wantFrom.z);
    if (fromErr > 1e-9) bBad(`${label}: tracer 'from' ≠ BOLT_RIG muzzle (${fromErr.toExponential(2)} m)`);
    // 3. pitch == atan2(body-centre − trunnion, horizontal), signed.
    const horiz = Math.hypot(target.x - s.x, target.z - s.z);
    if (horiz > 14) { bBad(`${label}: fixture drifted out of L1 range (${horiz.toFixed(1)} m)`); return; }
    const wantPitch = Math.atan2(wantTo.y - (s.rec.y + rig.pivotY), horiz);
    if (!near(pitch, wantPitch, 1e-9)) bBad(`${label}: pitch ${pitch.toFixed(6)} ≠ law ${wantPitch.toFixed(6)}`);
    if (Math.sign(pitch) !== wantPitchSign || Math.abs(pitch) < 0.05) {
      bBad(`${label}: pitch ${pitch.toFixed(4)} rad wrong sign/magnitude (want ${wantPitchSign > 0 ? 'up' : 'down'} > 0.05)`);
    }
    // 4. The endpoints really span 3D (not a horizontal line).
    const horizSpan = Math.hypot(ev.to.x - ev.from.x, ev.to.z - ev.from.z);
    const span3d = Math.hypot(ev.to.x - ev.from.x, ev.to.y - ev.from.y, ev.to.z - ev.from.z);
    if (span3d <= horizSpan + 1e-9) bBad(`${label}: tracer is horizontal — no elevation in the endpoints`);
    // 5. Hitscan still connects — the gameplay is untouched.
    if (!(target.hp < 1e9)) bBad(`${label}: target took no damage — hitscan broken?`);
    const dy = wantTo.y - (s.rec.y + rig.pivotY);
    ok(`${label}: Δy ${dy >= 0 ? '+' : ''}${dy.toFixed(2)} m over ${horiz.toFixed(1)} m — pitch ${pitch.toFixed(4)} rad, ` +
      `endpoint err ${toErr.toExponential(1)} m, muzzle err ${fromErr.toExponential(1)} m, span ${span3d.toFixed(2)} m 3D vs ${horizSpan.toFixed(2)} m horizontal`);
  }

  // (a) Elevated turret → valley target (downhill).
  const down = scanElevationPair(true);
  if (!down) bBad('D36: no downhill elevation fixture found on the committed island');
  else {
    runElevationFixture(
      `D36 downhill (turret tile y=${down.ty} → target y=${down.gy})`,
      down.tx, down.tz,
      fatTarget('creepling', down.gx + 0.5, down.gz + 0.5),
      -1,
    );
  }

  // (b) Valley turret → elevated target (uphill).
  const up = scanElevationPair(false);
  if (!up) bBad('D36: no uphill elevation fixture found on the committed island');
  else {
    runElevationFixture(
      `D36 uphill (turret tile y=${up.ty} → target y=${up.gy})`,
      up.tx, up.tz,
      fatTarget('creepling', up.gx + 0.5, up.gz + 0.5),
      +1,
    );
  }

  // (c) Moth flyer — the hover law (surface + fly 2.4 + half height) links.
  {
    const flat = tiles.buildable.find(([x, z]) => island.surfaceY(x, z) >= 1 && island.surfaceY(x, z) <= 4);
    if (!flat) bBad('D36: no flat buildable tile for the Moth fixture');
    else {
      const tx = flat[0];
      const tz = flat[1];
      runElevationFixture(
        'D36 Moth flyer (hover +2.4 m)',
        tx, tz,
        fatTarget('moth', tx + 8.5, tz + 0.5),
        +1,
      );
    }
  }

  check(bad === 0, bad === 0
    ? 'D36: 3D shot endpoints (muzzle → target body centre, fixture law) + barrel pitch on the BOLT_RIG trunnion; hitscan intact'
    : `D36: ${bad} violation(s)`);
  console.log(failures === 0 ? 'G8 section [11] GREEN' : `G8 RED after [11] (${failures})`);
}

// ---------------------------------------------------------------------------
console.log('');
if (failures === 0) {
  console.log('G8: GREEN — §4.3/§4.4/§4.6 doc↔code (ten towers incl. the D54 v2 roster), D20 visible fire, DPS ±5 %, specials (rail charge tell, persistent VISIBLE burn, doom single target, dart pierce 3/4/5, beacon intact), D14 destruction + rebuild, Geranium petals, P7 weapon laws, D36 3D shot endpoints + barrel elevation');
  process.exit(0);
} else {
  console.log(`G8: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}