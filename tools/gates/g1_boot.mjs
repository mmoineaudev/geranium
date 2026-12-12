#!/usr/bin/env node
// G1 — boot gate (SPEC §3.1, lands with P0).
//
// Asserts, per the gate registry:
//   1. src/constants.js imports in plain Node (no DOM, no three.js)
//   2. zero three.js imports in constants.js (static, bare, dynamic, require)
//   3. ≥ 40 exported keys, every data export deep-frozen
//   4. no difficulty field exists in constants.js (D5)
//   5. the §4.1 wave laws recompute the §4.2 published rows exactly for
//      n ∈ {1, 2, 3, 15, 27, 30, 45, 60} — three-way diff:
//      SPEC.html (parsed live) ↔ gate-local recompute (literal §4.1/§4.5/§4.6
//      transcription) ↔ constants.js wave math. Any drift on any side fails.
//
// G7 (P5) extends the sweep to n = 1..60 plus both caps and boss order.
// Run: node tools/gates/g1_boot.mjs   (exit 0 = green)

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CONSTANTS_PATH = path.join(ROOT, 'src', 'constants.js');
const SPEC_PATH = path.join(ROOT, 'SPEC.html');

const failures = [];
const fail = (msg) => failures.push(msg);
const check = (cond, msg) => {
  if (!cond) fail(msg);
};
const eq = (actual, expected, what) => {
  if (actual !== expected) {
    fail(`${what}: got ${JSON.stringify(actual)}, spec says ${JSON.stringify(expected)}`);
  }
};

const TARGET_WAVES = [1, 2, 3, 15, 27, 30, 45, 60];

// ---------------------------------------------------------------------------
// §4.1 / §4.5 / §4.6 — literal transcription (the gate is the doc's code twin)
// ---------------------------------------------------------------------------

const T = {
  // §4.1 wave laws (D18)
  waveBase: 8,
  waveStep: 2,
  countCap: 60,
  hpSlopePct: 30, // M(n) = 1 + 0.30(n−1)
  siegeSlopePct: 12, // Dg(n) = 1 + 0.12(n−1)
  bountySlopePct: 2, // Mb(n) = 1 + 0.02(n−1)
  siegeCap: 40,
  spawnBase: 20,
  spawnPerWave: 2,
  spawnCap: 80,
  // §4.1 boss cycle (D4, D18/D19)
  bossEvery: 3,
  bossOrder: ['warden', 'brood_mother', 'tunnel_king', 'frost_revenant', 'geranium'],
  bossCycleStepPct: 35, // 1 + 0.35⌊k/5⌋
  bossRegularFraction: 0.5, // ⌊C(n)/2⌋ regulars on boss waves
  // §4.2 unlock ladder (one type joins every 2 waves)
  unlock: {
    creepling: 1, skitter: 3, boulder: 5, moth: 7, mole: 9,
    carapace: 11, spore: 13, blob: 15, sapper: 17, phantom: 19,
  },
  // §4.5 enemy base stats at wave 1 (D30: bounties ×1.2, integer-rounded)
  enemies: {
    creepling: { hp: 30, bounty: 5, siege: 5, speed: 2.2 },
    skitter: { hp: 18, bounty: 6, siege: 3, speed: 3.4 },
    boulder: { hp: 140, bounty: 14, siege: 20, speed: 1.4 },
    moth: { hp: 26, bounty: 10, siege: 6, speed: 2.8 },
    mole: { hp: 45, bounty: 11, siege: 8, speed: 2.0 },
    carapace: { hp: 80, bounty: 17, siege: 12, speed: 1.6 },
    spore: { hp: 40, bounty: 14, siege: 7, speed: 1.8 },
    blob: { hp: 55, bounty: 7, siege: 6, speed: 2.0 },
    sapper: { hp: 25, bounty: 12, siege: 15, speed: 3.8 },
    phantom: { hp: 35, bounty: 13, siege: 8, speed: 2.4 },
  },
  // §4.6 boss base stats (D30: bounties ×1.2)
  bosses: {
    warden: { hp: 900, bounty: 108, siege: 20, speed: 1.2 },
    brood_mother: { hp: 700, bounty: 96, siege: 12, speed: 2.0 },
    tunnel_king: { hp: 800, bounty: 102, siege: 15, speed: 1.8 },
    frost_revenant: { hp: 750, bounty: 102, siege: 12, speed: 1.6 },
    geranium: { hp: 1400, bounty: 180, siege: 15, speed: 1.0 },
  },
};

// Gate-local exact recompute of one §4.2 row, from the transcription only.
// Integer arithmetic: the published table rounds half-up at .5 boundaries
// (wave 18 boss HP 7 411.5 → 7 412); floats must never touch these cells.
function localRow(n) {
  const rd = (num, den) => Math.floor((2 * num + den) / (2 * den)); // half-up
  const mNum = 100 + T.hpSlopePct * (n - 1); // M(n) × 100
  const dgNum = 100 + T.siegeSlopePct * (n - 1); // Dg(n) × 100

  const bossWave = n % T.bossEvery === 0;
  const k = bossWave ? Math.floor(n / T.bossEvery) - 1 : null;
  const cycNum = bossWave ? 100 + T.bossCycleStepPct * Math.floor(k / T.bossOrder.length) : null;
  const bossId = bossWave ? T.bossOrder[k % T.bossOrder.length] : null;
  const bossCycle = bossWave ? Math.floor(k / T.bossOrder.length) + 1 : null;

  const count = Math.min(T.waveBase + T.waveStep * (n - 1), T.countCap);
  const regulars = bossWave ? Math.floor(count * T.bossRegularFraction) : count;

  const order = Object.keys(T.unlock); // unlock order
  const unlocked = order.filter((t) => T.unlock[t] <= n);
  const base = Math.floor(regulars / unlocked.length);
  let rem = regulars % unlocked.length;
  const comp = {};
  for (const t of unlocked) comp[t] = base + (rem-- > 0 ? 1 : 0);

  let baseHp = 0;
  for (const [t, c] of Object.entries(comp)) baseHp += c * T.enemies[t].hp;
  let ehp = rd(baseHp * mNum, 100);
  let bossHp = null;
  if (bossWave) {
    bossHp = rd(T.bosses[bossId].hp * mNum * cycNum, 10000);
    ehp += bossHp;
  }
  const leak = Math.min(T.siegeCap, rd(T.enemies.creepling.siege * dgNum, 100));

  return {
    phase: bossWave ? 'BOSS' : '',
    regulars,
    comp,
    bossId,
    bossCycle,
    bossHp,
    ehp,
    leak,
  };
}

// ---------------------------------------------------------------------------
// SPEC.html §4.2 — parse the published table live (doc is the diff source)
// ---------------------------------------------------------------------------

const TYPE_CODES = {
  Cr: 'creepling', Sk: 'skitter', Bo: 'boulder', Mo: 'moth', Ml: 'mole',
  Ca: 'carapace', Sp: 'spore', Bl: 'blob', Sa: 'sapper', Ph: 'phantom',
};
const BOSS_NAMES = {
  Warden: 'warden', 'Brood Mother': 'brood_mother', 'Tunnel King': 'tunnel_king',
  'Frost Revenant': 'frost_revenant', Geranium: 'geranium',
};

function parseSpecWaveRows() {
  const spec = readFileSync(SPEC_PATH, 'utf8');
  const afterHeader = spec.split('<h2 id="wavestable">')[1];
  if (!afterHeader) throw new Error('SPEC.html: §4.2 section (id="wavestable") not found');
  const section = afterHeader.split('<h2 id="towertable">')[0];
  const rows = new Map();
  for (const tr of section.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim());
    if (cells.length < 8) continue;
    if (!/^\d+$/.test(cells[0])) continue; // header / economy-checkpoint rows
    rows.set(Number.parseInt(cells[0], 10), {
      phase: cells[1],
      regulars: Number.parseInt(cells[2], 10),
      composition: cells[3],
      boss: cells[4],
      bossHp: cells[5],
      ehp: cells[6],
      leak: cells[7],
    });
  }
  return rows;
}

const intOf = (s) => Number.parseInt(s.replace(/[^\d]/g, ''), 10); // '1 440' → 1440, '40 (cap)' → 40

function parseDocComposition(cell) {
  if (/^all \d+ types$/.test(cell)) return { allTypes: true };
  const counts = {};
  for (const tok of cell.split(/\s+/).filter(Boolean)) {
    const m = tok.match(/^([A-Za-z]{2})×(\d+)$/); // × is U+00D7
    if (!m) throw new Error(`§4.2: unparseable composition token "${tok}"`);
    const id = TYPE_CODES[m[1]];
    if (!id) throw new Error(`§4.2: unknown enemy type code "${m[1]}"`);
    counts[id] = Number.parseInt(m[2], 10);
  }
  return { counts };
}

function parseDocBoss(cell) {
  if (cell === '—' || cell === '') return null; // U+2014
  const m = cell.match(/^(.+) \(c(\d+)\)$/);
  if (!m) throw new Error(`§4.2: unparseable boss cell "${cell}"`);
  const id = BOSS_NAMES[m[1]];
  if (!id) throw new Error(`§4.2: unknown boss name "${m[1]}"`);
  return { id, cycle: Number.parseInt(m[2], 10) };
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

let K = null;
try {
  K = await import(pathToFileURL(CONSTANTS_PATH).href);
} catch (err) {
  fail(`constants.js does not import in plain Node: ${err.message}`);
}

if (K) {
  // -- 1/2. zero three.js imports (static, bare, re-export, dynamic, require)
  const src = readFileSync(CONSTANTS_PATH, 'utf8');
  const threeViolations = [];
  for (const re of [
    /\bfrom\s*['"]([^'"]*)['"]/g,
    /\bimport\s*['"]([^'"]*)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]*)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]*)['"]\s*\)/g,
  ]) {
    for (const m of src.matchAll(re)) {
      if (/three/i.test(m[1])) threeViolations.push(m[0]);
    }
  }
  check(threeViolations.length === 0,
    `constants.js has three.js imports (must be zero): ${threeViolations.join('; ')}`);

  // -- 3. ≥ 40 exported keys; data exports deep-frozen
  const keys = Object.keys(K);
  check(keys.length >= 40, `exported keys: ${keys.length} (< 40)`);
  const walk = (value, label, depth = 0) => {
    if (depth > 6 || value === null || typeof value !== 'object') return;
    if (!Object.isFrozen(value)) fail(`${label}: export is not frozen`);
    for (const [k, v] of Object.entries(value)) walk(v, `${label}.${k}`, depth + 1);
  };
  for (const key of keys) {
    if (typeof K[key] !== 'function') walk(K[key], key);
  }

  // -- 4. D5: no difficulty field exists in constants.js
  const difficultyKeys = keys.filter((k) => /difficult/i.test(k));
  check(difficultyKeys.length === 0,
    `D5 violation: difficulty field(s) exported: ${difficultyKeys.join(', ')}`);

  // -- 5a. §4.1 scalar exports match the transcription
  eq(K.HP_SLOPE, T.hpSlopePct / 100, '§4.1 HP_SLOPE');
  eq(K.SIEGE_SLOPE, T.siegeSlopePct / 100, '§4.1 SIEGE_SLOPE');
  eq(K.BOUNTY_SLOPE, T.bountySlopePct / 100, '§4.1 BOUNTY_SLOPE');
  eq(K.COUNT_CAP, T.countCap, '§4.1 COUNT_CAP');
  eq(K.SIEGE_CAP_PER_ENEMY, T.siegeCap, '§4.1 SIEGE_CAP_PER_ENEMY');
  eq(K.WAVE_BASE_COUNT, T.waveBase, '§4.1 WAVE_BASE_COUNT');
  eq(K.WAVE_COUNT_STEP, T.waveStep, '§4.1 WAVE_COUNT_STEP');
  eq(K.SPAWN_WINDOW_BASE_S, T.spawnBase, '§4.1 SPAWN_WINDOW_BASE_S');
  eq(K.SPAWN_WINDOW_PER_WAVE_S, T.spawnPerWave, '§4.1 SPAWN_WINDOW_PER_WAVE_S');
  eq(K.SPAWN_WINDOW_CAP_S, T.spawnCap, '§4.1 SPAWN_WINDOW_CAP_S');
  eq(K.BOSS_EVERY_WAVES, T.bossEvery, '§4.1 BOSS_EVERY_WAVES');
  eq(K.BOSS_CYCLE_STEP, T.bossCycleStepPct / 100, '§4.1 BOSS_CYCLE_STEP');
  eq(K.BOSS_REGULAR_FRACTION, T.bossRegularFraction, '§4.1 BOSS_REGULAR_FRACTION');
  check(JSON.stringify(K.BOSS_ORDER) === JSON.stringify(T.bossOrder),
    `§4.6 BOSS_ORDER: got ${JSON.stringify(K.BOSS_ORDER)}, spec says ${JSON.stringify(T.bossOrder)}`);
  check(JSON.stringify(K.ENEMY_ORDER) === JSON.stringify(Object.keys(T.unlock)),
    '§4.2 ENEMY_ORDER must be the unlock ladder order');

  // -- 5b. catalogs match §4.5 / §4.6 exactly
  for (const [id, row] of Object.entries(T.enemies)) {
    const got = K.ENEMIES?.[id];
    check(got !== undefined, `§4.5: enemy "${id}" missing from constants.js`);
    if (!got) continue;
    eq(got.unlock, T.unlock[id], `§4.5 ${id}.unlock`);
    eq(got.hp, row.hp, `§4.5 ${id}.hp`);
    eq(got.bounty, row.bounty, `§4.5 ${id}.bounty`);
    eq(got.siege, row.siege, `§4.5 ${id}.siege`);
    eq(got.speed, row.speed, `§4.5 ${id}.speed`);
  }
  eq(Object.keys(K.ENEMIES ?? {}).length, Object.keys(T.enemies).length,
    '§4.5 enemy count');
  for (const [id, row] of Object.entries(T.bosses)) {
    const got = K.BOSSES?.[id];
    check(got !== undefined, `§4.6: boss "${id}" missing from constants.js`);
    if (!got) continue;
    eq(got.hp, row.hp, `§4.6 ${id}.hp`);
    eq(got.bounty, row.bounty, `§4.6 ${id}.bounty`);
    eq(got.siege, row.siege, `§4.6 ${id}.siege`);
    eq(got.speed, row.speed, `§4.6 ${id}.speed`);
  }
  eq(Object.keys(K.BOSSES ?? {}).length, Object.keys(T.bosses).length,
    '§4.6 boss count');

  // -- 5c. §4.2 rows: document ↔ gate-local ↔ constants.js, cell by cell
  let docRows;
  try {
    docRows = parseSpecWaveRows();
  } catch (err) {
    fail(`SPEC.html §4.2 parse error: ${err.message}`);
    docRows = new Map();
  }

  const fmtComp = (comp) =>
    Object.entries(comp).map(([t, c]) => `${t}×${c}`).join(' ');
  // order-independent canonical form for composition maps
  const canonComp = (comp) => JSON.stringify(Object.entries(comp).sort());

  for (const n of TARGET_WAVES) {
    const before = failures.length;
    const doc = docRows.get(n);
    if (!doc) {
      fail(`§4.2: published row for wave ${n} not found in SPEC.html`);
      continue;
    }
    const local = localRow(n);
    let kr;
    try {
      kr = K.waveRow(n);
    } catch (err) {
      fail(`constants.js waveRow(${n}) threw: ${err.message}`);
      continue;
    }

    const docComp = parseDocComposition(doc.composition);
    const docBoss = parseDocBoss(doc.boss);
    const docBossHp = docBoss === null ? null : intOf(doc.bossHp);
    const diff = (what, a, b, c) => {
      if (!(a === b && b === c)) {
        fail(`wave ${n} ${what}: doc=${JSON.stringify(a)} gate=${JSON.stringify(b)} constants=${JSON.stringify(c)}`);
      }
    };

    diff('phase', doc.phase, local.phase, kr.phase);
    diff('regulars', doc.regulars, local.regulars, kr.regulars);
    diff('boss', docBoss ? docBoss.id : null, local.bossId, kr.boss);
    diff('bossCycle', docBoss ? docBoss.cycle : null, local.bossCycle, kr.bossCycle);
    diff('bossHp', docBossHp, local.bossHp, kr.bossHp);
    diff('ehp', intOf(doc.ehp), local.ehp, kr.ehp);
    diff('leak', intOf(doc.leak), local.leak, kr.leak);

    // composition: doc string ↔ gate ↔ constants (three-way, count maps)
    if (docComp.allTypes) {
      const ids = Object.keys(T.unlock);
      const countsEqual = (comp) => {
        const vals = ids.map((t) => comp[t]);
        return vals.every((v) => v !== undefined) && new Set(vals).size === 1 &&
          vals[0] * ids.length === local.regulars;
      };
      check(countsEqual(local.comp),
        `wave ${n}: gate comp is not all-types-even: ${fmtComp(local.comp)}`);
      check(countsEqual(kr.composition),
        `wave ${n}: constants comp is not all-types-even: ${fmtComp(kr.composition)}`);
    } else {
      diff('composition', canonComp(docComp.counts), canonComp(local.comp),
        canonComp(kr.composition));
    }

    const mark = failures.length === before ? '✓' : '✗';
    console.log(
      `  n=${String(n).padStart(2)} ${local.phase === 'BOSS' ? 'BOSS' : '    '} ` +
      `reg=${String(local.regulars).padStart(2)} ` +
      `boss=${local.bossId ?? '—'}${local.bossCycle ? `(c${local.bossCycle})` : ''} ` +
      `bossHP=${local.bossHp ?? '—'} EHP=${local.ehp} leak=${local.leak} ` +
      `comp=[${fmtComp(local.comp)}] ${mark}`,
    );
  }

  console.log(`\nG1: ${keys.length} exported keys (≥ 40), three-import scan clean, ` +
    `frozen exports verified, no difficulty field (D5).`);
}

if (failures.length > 0) {
  console.error(`\nG1 BOOT: RED — ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`\nG1 BOOT: GREEN — §4.2 rows ${TARGET_WAVES.join(', ')} recompute exactly ` +
  `(SPEC.html ↔ gate ↔ constants.js).`);
process.exit(0);