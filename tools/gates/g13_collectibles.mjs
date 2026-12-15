// GERANIUM gate G13 — legendary collectibles + spawn-zone laws
// (SPEC §3.1 registry row G13; §1.16, §4.12; D45, D58, D59, D60).
//
//   node tools/gates/g13_collectibles.mjs
//
// Pure Node (no browser): drives the game's own collectible cores — the exact
// modules main.js runs (src/world/legendaries.js + the place.js ledger +
// weapons.js damage + types.js HP + the waves.js director) — against the
// committed island and the published document:
//   [1]  contract: legendaries.js stays three-free; the five legendaries
//        diffed live against the §1.16 table (names + effect texts VERBATIM);
//        the discovery radius IS the §1.2 touch law (PICKUP_COLLECT_R)
//   [2]  placement (D58): five spots on dry non-path land OUTSIDE the spawn
//        zone, clear of both landmark yards, no duplicate tiles; the propAt
//        refinement is honored and the attempt budget fails LOUD (§4.10)
//   [3]  seed determinism (D7): same runSeed → byte-identical spots; the run
//        seed derives from the banked run counter and a fresh run re-rolls
//        (runs 0..4 land pairwise-distinct spot sets)
//   [4]  scoping + discovery (§1.2/D58): every effect starts OFF; touch
//        claims within LEGENDARY_DISCOVER_R and never twice; the def carries
//        name + effect + spot (the popup contract); a fresh run re-rolls +
//        clears everything (owner ruling: effects are run-scoped)
//   [5]  Midas Stash (D58/G9): ×1.2 on EVERY credit, integer-rounded at
//        source; the ledger logs the ACTUAL amount; conservation
//        start + Σcredits − Σdebits == coins under the multiplier; every
//        credit path funnels through builder.credit (source scan)
//   [6]  Golden Geranium (D58/D57): ×2 damage MULTIPLICATIVE with the D57
//        upgrade ladder; splash scales; setDamageMul restores; the viewmodel
//        golden state is a REAL PointLight (§4.9 gold, D47 owner law), lazy
//        so the boot light census is untouched, MeshBasic skipped
//   [7]  Red Sky (D59): mob HP ×2 at EVERY creation path (types, boss, Blob
//        flat-28); BOUNTIES UNCHANGED (the D59 assertion); the wave table is
//        untouched; setEnemyHpMul(1) restores the published stats exactly
//   [8]  Flower Power (D60): pool == the non-road TOWERS exactly (data-
//        driven); draws uniform over the pool + deterministic per run; cost
//        = 50 % of the drawn tower's L1 (Green Thumb reads first); the
//        builder law (costOverride + debit:flower ledger, atomic failure);
//        the converted tower upgrades through the normal hammer path; the
//        flower tile consume/regrow wiring (source scan — scatter is
//        three-bound, the law lives in its API + main.js's call sites)
//   [9]  Twin Moon (D58/D32): the REAL director — every call rings 2 waves
//        (stacked into the one queue, both spawn); the duplicate-ring guard
//        holds (stackWave throws on a wave already stacking — main.js never
//        rings it twice)
//   [10] spawn-zone FX (D45): SPAWN_FX_LAW == island.json meta.spawnZone.fx
//        (deep diff); ZERO audio nodes — every audio surface source-scanned
//        out of spawnfx.js (owner: "visual only: lightning flash + smoke,
//        no sound"); the onSpawn trigger keys on the zone. G3/G6 own the
//        zone-exclusion laws (path origin inside; unbuildable mask).
//   [11] HUD + popup structure (D58/§1.13/§1.16): the n/5 chip + the popup
//        (name, effect, confirm) exist in index.html; discovery pauses
//        through the menu-freeze path (uiMode 'legendary'); Confirm resumes;
//        all four numeric effect chokepoints are wired in the skin.
//   [12] collectible tooltip (D71/§1.16): the aim ray (FPS centre-ray
//        primary, TD hover secondary) hitting an undiscovered gem shows the
//        tooltip — name + effect REUSED from legendaries.js (no second
//        string source); the reach is the published constant; discovered
//        gems never tooltip; the element + the reset points exist.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  TOWERS,
  TOWER_ORDER,
  START_COINS,
  WEAPONS,
  UPG_DMG_PER_LEVEL,
  PICKUP_COLLECT_R,
  bossForWave,
} from '../../src/constants.js';
import { decodeIslandData } from '../../src/world/island.js';
import {
  LEGENDARY_COUNT,
  LEGENDARIES,
  LEGENDARY_ORDER,
  LEGENDARY_DISCOVER_R,
  MIDAS_CREDIT_MUL,
  RED_SKY_HP_MUL,
  GOLDEN_DMG_MUL,
  CONVERSION_COST_FRACTION,
  SPAWN_FX_LAW,
  runSeedFor,
  rollLegendarySpots,
  offRoadTowerPool,
  conversionCost,
  createLegendaryRun,
} from '../../src/world/legendaries.js';
import { createBuilder } from '../../src/build/place.js';
import { createWeaponCore } from '../../src/player/weapons.js';
import {
  ENEMY_TYPES,
  createEnemy,
  createBoss,
  setEnemyHpMul,
  getEnemyHpMul,
} from '../../src/enemies/types.js';
import { createWaveDirector, waveSchedule } from '../../src/enemies/waves.js';
import { createCorridor } from '../../src/enemies/corridor.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));
const info = (msg) => console.log(`  · ${msg}`);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

/** Strip // and /* *\/ comments so source scans see code, not prose. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1 ');
}
const readSrc = (rel) => stripComments(readFileSync(join(ROOT, rel), 'utf8'));

// ---------------------------------------------------------------------------
// The committed island — the same file the game loads (D3/D7).
// ---------------------------------------------------------------------------
const island = decodeIslandData(
  JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')),
);
const ISLAND_SEED = island.meta.seed ?? 0;

console.log('G13 COLLECTIBLES + SPAWN-ZONE LAWS (D45/D58–D60)');

// ---------------------------------------------------------------------------
// [1] contract + the §1.16 catalog, diffed live against SPEC.html
// ---------------------------------------------------------------------------
{
  const legSrc = readFileSync(join(ROOT, 'src', 'world', 'legendaries.js'), 'utf8');
  check(
    !/from ['"]three['"]|import \* as THREE/.test(stripComments(legSrc)),
    '[1] legendaries.js stays three-free (the G13 core is headless-gated)',
  );

  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  // The REAL §1.16 header — lastIndexOf skips the TOC entry (same string);
  // the section runs to its "Full laws" pointer line.
  const headerIdx = spec.lastIndexOf('1.16 Legendary collectibles');
  const afterHeader = headerIdx >= 0 ? spec.slice(headerIdx) : '';
  const fullIdx = afterHeader.indexOf('Full laws');
  const sec = headerIdx >= 0 && fullIdx > 0 ? [null, afterHeader.slice(0, fullIdx)] : null;
  if (!sec) {
    fail('[1] §1.16 section not found in SPEC.html');
  } else {
    const decode = (s) =>
      s
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
    const rows = [...sec[1].matchAll(/<tr><td>([^<]+)<\/td><td>([^<]+)<\/td><\/tr>/g)].map(
      (m) => ({ name: decode(m[1]).trim(), effect: decode(m[2]).trim() }),
    );
    check(rows.length === LEGENDARY_COUNT, `[1] §1.16 publishes ${rows.length} legendaries == LEGENDARY_COUNT ${LEGENDARY_COUNT}`);
    for (const r of rows) {
      const def = Object.values(LEGENDARIES).find((d) => d.name === r.name);
      if (!def) {
        fail(`[1] §1.16 legendary "${r.name}" missing from LEGENDARIES`);
      } else {
        check(
          def.effect === r.effect,
          `[1] "${r.name}" effect text verbatim from §1.16`,
        );
        if (def.effect !== r.effect) {
          info(`    spec: ${r.effect}`);
          info(`    code: ${def.effect}`);
        }
      }
    }
    const specNames = rows.map((r) => r.name);
    const codeNames = LEGENDARY_ORDER.map((id) => LEGENDARIES[id].name);
    check(
      specNames.length === codeNames.length && specNames.every((n) => codeNames.includes(n)),
      `[1] the five names match: ${codeNames.join(' · ')}`,
    );
  }

  check(
    LEGENDARY_DISCOVER_R === PICKUP_COLLECT_R,
    `[1] the discovery radius IS the §1.2 touch law (PICKUP_COLLECT_R = ${PICKUP_COLLECT_R})`,
  );
  check(
    MIDAS_CREDIT_MUL === 1.2 && RED_SKY_HP_MUL === 2 && GOLDEN_DMG_MUL === 2 &&
      CONVERSION_COST_FRACTION === 0.5,
    `[1] effect constants: Midas ×${MIDAS_CREDIT_MUL} · Red Sky ×${RED_SKY_HP_MUL} · Golden ×${GOLDEN_DMG_MUL} · conversion ${CONVERSION_COST_FRACTION * 100} %`,
  );
}

// ---------------------------------------------------------------------------
// [2] placement (D58): dry, non-path, OUTSIDE the spawn zone, no duplicates
// ---------------------------------------------------------------------------
{
  const spots = rollLegendarySpots(island, runSeedFor(ISLAND_SEED, 0));
  check(spots.length === LEGENDARY_COUNT, `[2] exactly ${LEGENDARY_COUNT} spots roll (got ${spots.length})`);

  const ids = spots.map((s) => s.id);
  check(
    new Set(ids).size === LEGENDARY_COUNT &&
      LEGENDARY_ORDER.every((id) => ids.includes(id)),
    `[2] each legendary exactly once — no duplicates: ${ids.join(' · ')}`,
  );

  const cot = island.meta.cottage;
  const gate = island.meta.gate;
  // The landmark-yard refinements mirror legendaries.js (COTTAGE_CLEAR_R 6,
  // GATE_CLEAR_R 4 — the scatter.js yard law).
  let allLegal = true;
  let firstBad = null;
  const tiles = new Set();
  for (const s of spots) {
    const reasons = [];
    if (island.isPath(s.tileX, s.tileZ)) reasons.push('path');
    if (island.isWater(s.tileX, s.tileZ)) reasons.push('water');
    if (island.heightAt(s.tileX, s.tileZ) <= 0) reasons.push('not dry');
    if (island.isSpawnZone(s.tileX, s.tileZ)) reasons.push('INSIDE the spawn zone');
    if (Math.max(Math.abs(s.tileX - cot.x), Math.abs(s.tileZ - cot.z)) <= 6) reasons.push('cottage yard');
    if (Math.max(Math.abs(s.tileX - gate.x), Math.abs(s.tileZ - gate.z)) <= 4) reasons.push('gate yard');
    const key = `${s.tileX},${s.tileZ}`;
    if (tiles.has(key)) reasons.push('duplicate tile');
    tiles.add(key);
    if (reasons.length) {
      allLegal = false;
      firstBad = firstBad ?? `${s.id} @ (${s.tileX},${s.tileZ}): ${reasons.join(', ')}`;
    }
  }
  check(allLegal, `[2] every spot: dry non-path land OUTSIDE the spawn zone, yards clear, unique tiles${firstBad ? ` — first violation: ${firstBad}` : ''}`);

  // The propAt refinement (no canopy/lantern tiles) is honored; the attempt
  // budget fails LOUD when the island cannot host the five (§4.10).
  let threw = false;
  try {
    rollLegendarySpots(island, runSeedFor(ISLAND_SEED, 0), () => true);
  } catch {
    threw = true;
  }
  check(threw, '[2] propAt rejecting everything fails loudly (no silent skip — §4.10)');
  const withEmptyProp = rollLegendarySpots(island, runSeedFor(ISLAND_SEED, 0), () => false);
  check(
    JSON.stringify(withEmptyProp) === JSON.stringify(spots),
    '[2] propAt=()=>false never rejects — the roll is byte-identical',
  );
}

// ---------------------------------------------------------------------------
// [3] seed determinism (D7) + the per-run re-roll (owner ruling)
// ---------------------------------------------------------------------------
{
  const seedA = runSeedFor(ISLAND_SEED, 0);
  const a1 = rollLegendarySpots(island, seedA);
  const a2 = rollLegendarySpots(island, seedA);
  check(
    JSON.stringify(a1) === JSON.stringify(a2),
    '[3] same runSeed → byte-identical spots (the D7 determinism culture)',
  );

  check(
    runSeedFor(ISLAND_SEED, 3) === runSeedFor(ISLAND_SEED, 3) &&
      new Set([0, 1, 2, 3, 4].map((r) => runSeedFor(ISLAND_SEED, r))).size === 5,
    '[3] runSeedFor: deterministic per (island seed, run counter); runs 0..4 → 5 distinct seeds',
  );

  const sets = [0, 1, 2, 3, 4].map((r) =>
    rollLegendarySpots(island, runSeedFor(ISLAND_SEED, r))
      .map((s) => `${s.tileX},${s.tileZ}`)
      .sort()
      .join('|'),
  );
  const distinct = new Set(sets).size === 5;
  check(distinct, '[3] a fresh run re-rolls: runs 0..4 land pairwise-distinct spot sets');
}

// ---------------------------------------------------------------------------
// [4] scoping + discovery (§1.2 touch law, D58 owner ruling)
// ---------------------------------------------------------------------------
{
  const run = createLegendaryRun({ island, runSeed: runSeedFor(ISLAND_SEED, 0) });
  const effectsOff = Object.values(run.effects).every((v) => v === false);
  check(effectsOff && run.chipText === `0/${LEGENDARY_COUNT}`, '[4] a fresh run: every effect OFF, chip 0/5');

  // Touch-claim walk: every spot, exact position.
  let walkOk = true;
  let defOk = true;
  for (const s of run.spots) {
    const def = run.discover(s.x, s.z);
    if (!def) {
      walkOk = false;
      break;
    }
    // The popup contract: name + effect description + the spot.
    if (!def.name || !def.effect || !def.spot) defOk = false;
    const flagKey = { twin_moon: 'twinMoon', midas_stash: 'midasStash', golden_geranium: 'goldenGeranium', red_sky: 'redSky', flower_power: 'flowerPower' }[def.id];
    if (!run.effects[flagKey]) walkOk = false;
    if (run.discover(s.x, s.z) !== null) walkOk = false; // never claimed twice
  }
  check(walkOk, '[4] touch claims each spot once and flips its effect flag; a claimed spot never re-fires');
  check(defOk, '[4] the discovery def carries name + effect + spot (the popup contract)');
  check(run.foundCount === LEGENDARY_COUNT && run.chipText === `${LEGENDARY_COUNT}/${LEGENDARY_COUNT}`, '[4] the chip reads n/5 — 5/5 after the full walk');

  // The radius law on a fresh run: inside LEGENDARY_DISCOVER_R claims, outside null.
  const r2 = createLegendaryRun({ island, runSeed: runSeedFor(ISLAND_SEED, 0) });
  const target = r2.spots[0];
  const inside = r2.discover(target.x + LEGENDARY_DISCOVER_R - 0.1, target.z);
  check(
    inside !== null &&
      Math.hypot(inside.spot.x - (target.x + LEGENDARY_DISCOVER_R - 0.1), inside.spot.z - target.z) <= LEGENDARY_DISCOVER_R,
    `[4] a touch within ${LEGENDARY_DISCOVER_R} m claims (the §1.2 automatic-on-touch law)`,
  );
  // The negative probe: a point 0.1 m OUTSIDE the radius of an unclaimed spot,
  // with no other unclaimed spot within reach of it (deterministic per seed).
  const unclaimed = r2.spots.filter((s) => !r2.found.has(s.id));
  let neg = null;
  for (const s of unclaimed) {
    const px = s.x + LEGENDARY_DISCOVER_R + 0.1;
    if (unclaimed.every((o) => o === s || Math.hypot(px - o.x, s.z - o.z) > LEGENDARY_DISCOVER_R)) {
      neg = { px, pz: s.z };
      break;
    }
  }
  if (neg) {
    check(r2.discover(neg.px, neg.pz) === null, '[4] a touch outside the radius discovers nothing');
  } else {
    info('[4] negative-radius probe skipped — no safe probe point on this seed');
  }

  // Run-scoping (owner ruling): a fresh run with a new seed re-rolls AND clears.
  const r3 = createLegendaryRun({ island, runSeed: runSeedFor(ISLAND_SEED, 1) });
  const rerolled = r3.spots.some(
    (s, i) => `${s.tileX},${s.tileZ}` !== `${r2.spots[i].tileX},${r2.spots[i].tileZ}`,
  );
  check(
    rerolled && Object.values(r3.effects).every((v) => v === false) && r3.chipText === `0/${LEGENDARY_COUNT}`,
    '[4] a fresh run re-rolls the five spots and clears every effect (run-scoped, nothing persisted)',
  );
}

// ---------------------------------------------------------------------------
// [5] Midas Stash (D58): ×1.2 on every credit, ledger conservation holds
// ---------------------------------------------------------------------------
{
  const mk = (coins = START_COINS) => createBuilder({ island, coins });
  const plain = mk();
  plain.credit(10, 'test');
  check(plain.coins === START_COINS + 10, '[5] default builder: credit is byte-identical (mul 1)');

  const midas = mk(100);
  midas.setCreditMul(MIDAS_CREDIT_MUL);
  const before = midas.coins;
  midas.credit(10, 'bounty');
  check(midas.coins === before + 12, `[5] ×${MIDAS_CREDIT_MUL} on a 10-coin bounty → +12 (integer-rounded at source, D30)`);
  midas.credit(5, 'stash');
  check(midas.coins === before + 18, '[5] 5 → +6 (round(6.0))');
  midas.credit(1, 'rock');
  check(midas.coins === before + 19, '[5] 1 → +1 (round(1.2) = 1 — the D56 integer precedent)');
  midas.credit(7, 'dawn:beacon');
  check(midas.coins === before + 27, '[5] 7 → +8 (round(8.4))');

  // The ledger logs the ACTUAL credited amount — G9 conservation under Midas.
  const log = midas.ledgerLog();
  const credited = log.filter((e) => e.kind === 'bounty' || e.kind === 'stash' || e.kind === 'rock' || e.kind === 'dawn:beacon');
  check(
    credited.length === 4 && credited[0].amount === 12 && credited[1].amount === 6 && credited[2].amount === 1 && credited[3].amount === 8,
    '[5] the ledger logs the ACTUAL (post-multiplier) amounts — G9 replays true',
  );
  let run = 100;
  let conserved = true;
  for (const e of log) {
    run += e.kind.startsWith('debit') ? -e.amount : e.amount;
  }
  check(conserved && run === midas.coins, `[5] conservation under the multiplier: start + Σcredits − Σdebits == coins (${run} == ${midas.coins})`);

  midas.setCreditMul(1);
  const c2 = midas.coins;
  midas.credit(10, 'test');
  check(midas.coins === c2 + 10, '[5] setCreditMul(1) restores byte-identical credits');

  // Every credit path funnels through the one chokepoint: no module mutates
  // the live coin balance except the ledger itself (place.js). The scan keys
  // on the bare mutation idiom (coins += / coins -=) — meta records (best.coins)
  // and ledger reads (builder.coins) are not the live balance.
  const files = [
    'src/main.js',
    'src/economy/day.js',
    'src/economy/shop.js',
    'src/economy/meta.js',
    'src/enemies/waves.js',
    'src/enemies/types.js',
    'src/towers/combat.js',
    'src/world/legendaries.js',
  ];
  const stray = [];
  for (const f of files) {
    const src = readSrc(f);
    if (/(^|[^.\w])coins\s*[+\-]=/.test(src)) stray.push(f);
  }
  check(stray.length === 0, `[5] no direct coin mutation outside the ledger — every credit (bounties, stashes, rocks, Beacon dawn) funnels through builder.credit${stray.length ? `: ${stray.join(', ')}` : ''}`);
}

// ---------------------------------------------------------------------------
// [6] Golden Geranium (D58): ×2 damage, multiplicative with the D57 ladder
// ---------------------------------------------------------------------------
{
  const terrainY = (x, z) => island.surfaceY(x, z);
  const plain = createWeaponCore({ terrainY });
  const golden = createWeaponCore({ terrainY, dmgMul: GOLDEN_DMG_MUL });
  let ladderOk = true;
  const rows = [];
  for (const lvl of [1, 2, 3]) {
    plain.setLevel('chatter', lvl);
    golden.setLevel('chatter', lvl);
    const d1 = plain.dmgOf('chatter');
    const d2 = golden.dmgOf('chatter');
    const expect1 = WEAPONS.chatter.dmg * (1 + UPG_DMG_PER_LEVEL * (lvl - 1));
    if (!near(d1, expect1, 1e-9) || d2 !== d1 * GOLDEN_DMG_MUL) ladderOk = false;
    rows.push(`L${lvl}: ${d1.toFixed(1)} → ×${GOLDEN_DMG_MUL} = ${(d2 / d1).toFixed(2)}`);
  }
  check(ladderOk, `[6] golden damage = base × (1 + ${UPG_DMG_PER_LEVEL}·(L−1)) × ${GOLDEN_DMG_MUL} — multiplicative with D57 (${rows.join(' · ')})`);

  golden.setDamageMul(1);
  golden.setLevel('chatter', 2);
  plain.setLevel('chatter', 2);
  check(
    near(golden.dmgOf('chatter'), plain.dmgOf('chatter'), 1e-9),
    '[6] setDamageMul(1) restores the published damage exactly',
  );
  golden.setDamageMul(GOLDEN_DMG_MUL);
  check(
    golden.dmgOf('chatter') === plain.dmgOf('chatter') * GOLDEN_DMG_MUL,
    '[6] setDamageMul re-arms the multiplier on the same core',
  );

  // Splash scales through the same run-scoped multiplier (§4.12).
  const wpnSrc = readSrc('src/player/weapons.js');
  check(
    /splashDmg\s*\*[^;]*dmgMulV/.test(wpnSrc),
    '[6] the splash damage path reads the same multiplier (one chokepoint, D58)',
  );

  // The viewmodel golden state: a REAL light (§4.9 gold, D47 owner law),
  // lazy so the boot census is untouched, MeshBasic skipped, dies with the run.
  const vmSrc = readSrc('src/player/viewmodel.js');
  check(/export function createViewModelLayer/.test(vmSrc) && /setGolden/.test(vmSrc), '[6] the viewmodel exposes setGolden (the skin calls it on discovery)');
  check(/new THREE\.PointLight/.test(vmSrc), '[6] the gold light is a REAL PointLight (D47: real light over ambient-only)');
  check(/0xffd27a/.test(vmSrc), '[6] the gold is the §4.9 accent (0xffd27a)');
  check(
    /function ensureGoldLight/.test(vmSrc) && /if \(on\) ensureGoldLight/.test(vmSrc) && /function removeGoldLight/.test(vmSrc),
    '[6] the light is LAZY — created on discovery, removed on un-gold (the boot light census stays 15, G2)',
  );
  check(/if \(!mat\.emissive\) return/.test(vmSrc), '[6] MeshBasic-family materials are skipped (no emissive channel)');
  check(/destroy[\s\S]*removeGoldLight\(\)/.test(vmSrc), '[6] destroy() removes the light — the golden state dies with the run');
}

// ---------------------------------------------------------------------------
// [7] Red Sky (D59): HP ×2 everywhere, BOUNTIES UNCHANGED, wave table intact
// ---------------------------------------------------------------------------
{
  check(getEnemyHpMul() === 1, '[7] the default multiplier is 1 — published stats, byte-identical');

  // The published baseline, captured BEFORE the multiplier is armed.
  const baseHp = {};
  const baseBounty = {};
  for (const t of ENEMY_TYPES) {
    baseHp[t] = createEnemy(t, 7).hp;
    baseBounty[t] = createEnemy(t, 7).baseBounty;
  }
  const bossWave = (() => {
    for (let n = 1; n <= 40; n++) {
      const b = bossForWave(n);
      if (b) return { n, id: b.name };
    }
    return null;
  })();
  const baseBoss = bossWave ? createBoss(bossWave.id, bossWave.n).hp : null;
  const waveTableBefore = JSON.stringify(waveSchedule(7)) + JSON.stringify(waveSchedule(15));

  setEnemyHpMul(RED_SKY_HP_MUL);
  check(getEnemyHpMul() === RED_SKY_HP_MUL, `[7] setEnemyHpMul(${RED_SKY_HP_MUL}) arms the multiplier`);

  let hpOk = true;
  let bountyOk = true;
  for (const t of ENEMY_TYPES) {
    const e = createEnemy(t, 7);
    if (e.hp !== baseHp[t] * RED_SKY_HP_MUL) hpOk = false;
    if (e.baseBounty !== baseBounty[t]) bountyOk = false;
  }
  check(hpOk, `[7] EVERY enemy type's HP ×${RED_SKY_HP_MUL} at the one creation chokepoint (all ${ENEMY_TYPES.length} types)`);
  check(bountyOk, '[7] BOUNTIES UNCHANGED under Red Sky — the D59 assertion (a self-imposed challenge relic)');

  if (bossWave) {
    const b = createBoss(bossWave.id, bossWave.n);
    check(b.hp === baseBoss * RED_SKY_HP_MUL, `[7] the boss scales too (wave ${bossWave.n} ${bossWave.id}: ${baseBoss} → ${b.hp})`);
  }
  const blob = createEnemy('blob', 4, { hpOverride: 28 });
  check(blob.hp === 56, '[7] the Blob fragments\' published flat 28 doubles too (the hpOverride path scales)');

  check(
    JSON.stringify(waveSchedule(7)) + JSON.stringify(waveSchedule(15)) === waveTableBefore,
    '[7] the wave table is untouched (D59)',
  );

  // The guards + the restore.
  setEnemyHpMul(0);
  check(getEnemyHpMul() === 1, '[7] setEnemyHpMul(0) falls back to 1 (never zero/negative HP)');
  setEnemyHpMul(-2);
  check(getEnemyHpMul() === 1, '[7] setEnemyHpMul(-2) falls back to 1');
  setEnemyHpMul(Number.NaN);
  check(getEnemyHpMul() === 1, '[7] setEnemyHpMul(NaN) falls back to 1');

  setEnemyHpMul(1);
  let restored = true;
  for (const t of ENEMY_TYPES) {
    if (createEnemy(t, 7).hp !== baseHp[t]) restored = false;
  }
  check(restored, '[7] setEnemyHpMul(1) restores the published stats byte-exactly (run-scoped reset)');
}

// ---------------------------------------------------------------------------
// [8] Flower Power (D60): pool, cost, ledger, the converted tower is normal
// ---------------------------------------------------------------------------
{
  const pool = offRoadTowerPool();
  const expectPool = Object.keys(TOWERS).filter((id) => !TOWERS[id].road);
  check(
    pool.length === expectPool.length && pool.every((id) => expectPool.includes(id)),
    `[8] the pool == the non-road TOWERS exactly, data-driven (${pool.join(' · ')} — completes to the published nine when the D54/D55 card lands)`,
  );
  check(
    TOWER_ORDER.filter((id) => TOWERS[id].road).length === Object.keys(TOWERS).length - pool.length,
    '[8] the road towers (barricade, ember_vent — D8) are out of the pool',
  );

  // Uniform + deterministic draws on the run's own stream.
  const run = createLegendaryRun({ island, runSeed: runSeedFor(ISLAND_SEED, 0) });
  const counts = Object.fromEntries(pool.map((id) => [id, 0]));
  const DRAWS = 5000;
  for (let i = 0; i < DRAWS; i++) counts[run.drawTower()]++;
  const mean = DRAWS / pool.length;
  const uniform = pool.every((id) => counts[id] >= mean * 0.8 && counts[id] <= mean * 1.2);
  check(uniform, `[8] draws uniform over the pool (${DRAWS} draws: ${pool.map((id) => `${id} ${counts[id]}`).join(' · ')})`);
  const runB = createLegendaryRun({ island, runSeed: runSeedFor(ISLAND_SEED, 0) });
  const seqA = Array.from({ length: 50 }, () => runB.drawTower());
  const runC = createLegendaryRun({ island, runSeed: runSeedFor(ISLAND_SEED, 0) });
  const seqB = Array.from({ length: 50 }, () => runC.drawTower());
  check(JSON.stringify(seqA) === JSON.stringify(seqB), '[8] the conversion stream is deterministic per run seed (D7)');

  // Cost = 50 % of the drawn tower's L1, integer; Green Thumb reads first.
  let costOk = true;
  for (const id of pool) {
    const l1 = TOWERS[id].costs[0];
    if (conversionCost(id) !== Math.round(Math.round(l1) * CONVERSION_COST_FRACTION)) costOk = false;
    if (conversionCost(id, 0.95) !== Math.round(Math.round(l1 * 0.95) * CONVERSION_COST_FRACTION)) costOk = false;
  }
  check(costOk, '[8] cost = 50 % of the drawn tower\'s L1 (integer half-up; the Green Thumb costMul reads first)');

  // The builder law: costOverride + the debit:flower ledger kind, atomic.
  const drawnId = pool[0];
  const cost = conversionCost(drawnId);
  const b = createBuilder({ island, coins: 1000 });
  const cot = island.meta.cottage;
  let tile = null;
  for (let r = 4; r < 34 && !tile; r += 1) {
    for (let a = 0; a < 32 && !tile; a += 1) {
      const x = Math.round(cot.x + r * Math.cos((a / 32) * Math.PI * 2));
      const z = Math.round(cot.z + r * Math.sin((a / 32) * Math.PI * 2));
      if (b.validityAt(drawnId, x, z).valid) tile = { x, z };
    }
  }
  if (!tile) {
    fail('[8] no valid tile for the conversion test — the island regressed');
  } else {
    const coinsBefore = b.coins;
    const res = b.place(drawnId, tile.x, tile.z, { costOverride: cost, ledgerKind: 'debit:flower' });
    check(
      res.ok && res.cost === cost && b.coins === coinsBefore - cost,
      `[8] the conversion places at exactly ${cost} coins (50 % of the ${TOWERS[drawnId].name} L1 ${TOWERS[drawnId].costs[0]})`,
    );
    const last = b.ledgerLog()[b.ledgerLog().length - 1];
    check(
      last && last.kind === 'debit:flower' && last.amount === cost,
      '[8] the debit is tagged debit:flower for the G9 audit (the ledger kind the task names)',
    );
    // The converted tower IS a normal tower: it upgrades through the hammer path.
    const up = b.upgrade(tile.x, tile.z);
    check(
      up.ok && up.level === 2 && up.cost === TOWERS[drawnId].costs[1],
      `[8] the converted tower levels normally (L1→L2 at the published ${TOWERS[drawnId].costs[1]})`,
    );
    // Atomic failure: insufficient coins move nothing.
    const b2 = createBuilder({ island, coins: cost - 1 });
    const res2 = b2.place(drawnId, tile.x, tile.z, { costOverride: cost, ledgerKind: 'debit:flower' });
    check(
      !res2.ok && res2.reason === 'insufficient_coins' && b2.coins === cost - 1 && b2.towerCount === 0 && b2.ledgerLog().length === 0,
      '[8] a failed conversion is atomic — no coin moves, no tower, no ledger entry',
    );
  }

  // The flower-tile consume/regrow wiring (scatter.js is three-bound — the
  // law lives in its API + main.js's call sites; G11-class stability).
  const scatterSrc = readSrc('src/world/scatter.js');
  check(
    /consumeGlowFlowerAt/.test(scatterSrc) && /regrowGlowFlowers/.test(scatterSrc) && /glowFlowerRecords/.test(scatterSrc),
    '[8] scatter.js exposes the consume/regrow/records API (the flower tile is consumable, D60)',
  );
  const mainSrc = readSrc('src/main.js');
  check(
    /consumeGlowFlowerAt\(rec\.tileX, rec\.tileZ\)/.test(mainSrc),
    '[8] the conversion consumes the flower tile AFTER a successful placement (atomic order)',
  );
  check(
    /regrowGlowFlowers\(\)/.test(mainSrc),
    '[8] a fresh run regrows the consumed flowers (run-scoped consumption)',
  );
}

// ---------------------------------------------------------------------------
// [9] Twin Moon (D58/D32): every call rings 2 waves, stacked into one queue
// ---------------------------------------------------------------------------
{
  const corridor = createCorridor(island);
  const world = {
    cottagePos: { x: corridor.end.x, z: corridor.end.z },
    barricadeAhead: () => null,
    damageBarricade: () => {},
    destroyBarricade: () => {},
    nearestTower: () => null,
    damageTower: () => {},
  };
  const spawned = [];
  const dir = createWaveDirector({
    corridor,
    world,
    onCoin: () => {},
    onLeak: () => {},
    onWaveEnd: () => {},
    onSpawn: (e) => spawned.push(e),
  });

  // The ring law: call rings wave 1, the Twin Moon companion stacks wave 2 —
  // the D32 stacking law merges both into the one t-sorted spawn queue.
  dir.stackWave(1);
  dir.stackWave(2); // ringTwinMoonCompanion(1) — the skin's companion call
  check(
    dir.activeWaves.length === 2 && dir.activeWaves.includes(1) && dir.activeWaves.includes(2),
    `[9] both waves stack into the one queue (activeWaves: ${JSON.stringify(dir.activeWaves)})`,
  );

  for (let i = 0; i < 3600; i++) dir.update(1 / 60); // 60 s of sim — both waves' windows
  const waves = new Set(spawned.map((e) => e.wave));
  check(
    waves.has(1) && waves.has(2) && spawned.length > 0,
    `[9] both waves' mobs spawn through the shared queue (${spawned.length} spawns across waves ${[...waves].sort().join('+')}) — it pays twice naturally (D59: no extra modifier)`,
  );

  // The duplicate-ring guard: the director THROWS on a wave already stacking —
  // main.js's companion never rings it twice (source scan below).
  let threw = false;
  try {
    dir.stackWave(2);
  } catch {
    threw = true;
  }
  check(threw, '[9] stacking a wave twice throws — the companion guard is load-bearing');

  const mainSrc = readSrc('src/main.js');
  check(
    /ringTwinMoonCompanion\(n\)/.test(mainSrc) && /ringTwinMoonCompanion\(ev\.day\)/.test(mainSrc),
    '[9] the ring law covers BOTH call paths: the manual ring (ringWaveOrStack) and the dusk auto-ring',
  );
  const companion = mainSrc.match(/function ringTwinMoonCompanion[\s\S]*?\n}/);
  check(
    companion &&
      /legendaryRun\.effects\.twinMoon/.test(companion[0]) &&
      /activeWaves\.includes\(n2\)/.test(companion[0]) &&
      /stackWave\(n2\)/.test(companion[0]),
    '[9] the companion reads the run-scoped flag and guards the double-ring before stacking',
  );
}

// ---------------------------------------------------------------------------
// [10] spawn-zone FX (D45): lightning + smoke, VISUAL ONLY, zero audio
// ---------------------------------------------------------------------------
{
  const committed = JSON.parse(readFileSync(join(ROOT, 'data', 'island.json'), 'utf8')).meta
    .spawnZone?.fx;
  check(
    committed && JSON.stringify(committed) === JSON.stringify(SPAWN_FX_LAW),
    `[10] SPAWN_FX_LAW == island.json meta.spawnZone.fx (${JSON.stringify(SPAWN_FX_LAW)})`,
  );
  check(SPAWN_FX_LAW.audio === 'none', '[10] the committed FX law carries audio: none (owner: "visual only: lightning flash + smoke, no sound")');

  // ZERO audio nodes — every audio surface source-scanned out of the FX module.
  const fxSrc = readSrc('src/world/spawnfx.js');
  const audioPatterns = {
    AudioContext: /AudioContext/i,
    'webkitAudioContext': /webkitAudio/i,
    createGain: /createGain\b/,
    createOscillator: /createOscillator\b/,
    createBufferSource: /createBufferSource\b/,
    createBiquadFilter: /createBiquad/i,
    createPanner: /createPanner\b/,
    createStereoPanner: /createStereo/i,
    createConvolver: /createConvolver\b/,
    createDelay: /createDelay\b/,
    createDynamicsCompressor: /createDynamics/i,
    createWaveShaper: /createWaveShaper\b/,
    '.play(': /\.play\s*\(/,
    '.connect(': /\.connect\s*\(/,
    'atmosphere import': /atmosphere/i,
    initAudio: /initAudio/,
    oneShots: /oneShot/,
    'audio identifier': /\baudio\b/i,
    'sound identifier': /\bsound\b/i,
  };
  const hits = Object.entries(audioPatterns)
    .filter(([, re]) => re.test(fxSrc))
    .map(([name]) => name);
  check(hits.length === 0, `[10] spawnfx.js carries ZERO audio nodes — no audio API, import or identifier${hits.length ? `: ${hits.join(', ')}` : ''}`);

  // The trigger law keys on the zone: the skin's onSpawn checks the production
  // point against the spawn zone before firing the FX.
  const mainSrc = readSrc('src/main.js');
  const onSpawn = mainSrc.match(/onSpawn: \(e\) => \{[\s\S]*?\n    \},/);
  check(
    onSpawn && /isSpawnZone/.test(onSpawn[0]) && /spawnFx\.trigger/.test(onSpawn[0]),
    '[10] the onSpawn trigger fires only for zone production (the zone is the only source — G3)',
  );
  check(
    /spawnFx\.update\(passDt\)/.test(mainSrc),
    '[10] the FX lives ride the sim clock (frozen = no advance, the D38 law)',
  );
  info('[10] the zone-exclusion laws are G3-owned (path origin inside) and G6-owned (unbuildable mask) — not re-asserted here');
}

// ---------------------------------------------------------------------------
// [11] HUD + popup structure (D58/§1.13/§1.16)
// ---------------------------------------------------------------------------
{
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  for (const id of ['legendhud', 'legendcount', 'legendpopup', 'legendname', 'legendeffect', 'legendconfirm']) {
    check(html.includes(`id="${id}"`), `[11] index.html carries #${id}`);
  }
  check(
    /id="legendpopup" class="overlay"/.test(html) && /<button id="legendconfirm"/.test(html),
    '[11] the popup rides the overlay panel language and the confirm is a real button',
  );

  const mainSrc = readSrc('src/main.js');
  check(/uiMode = 'legendary'/.test(mainSrc), "[11] discovery sets uiMode 'legendary' — the menu-freeze path");
  check(/if \(uiMode === 'game'\) \{\s*\n\s*for \(let s = 0; s < simClock\.speed/.test(mainSrc), '[11] the sim clock steps only in uiMode "game" — the popup freezes the sim (the existing overlay law)');
  check(/if \(uiMode === 'legendary'\) uiMode = 'game'/.test(mainSrc), '[11] Confirm resumes the run');
  check(
    /legendaryRun\.discover\(lpos\.x, lpos\.z\)/.test(mainSrc) && /onLegendaryDiscovered\(hit\)/.test(mainSrc),
    '[11] the loop runs the §1.2 touch discovery every frame',
  );
  check(
    /setCreditMul\(MIDAS_CREDIT_MUL\)/.test(mainSrc) &&
      /setDamageMul\(GOLDEN_DMG_MUL\)/.test(mainSrc) &&
      /setGolden\(true\)/.test(mainSrc) &&
      /setEnemyHpMul\(RED_SKY_HP_MUL\)/.test(mainSrc),
    '[11] all four numeric effects land on their one chokepoint at discovery (Midas/Golden/Red Sky + the golden visuals)',
  );
  check(
    /legendaryRun\.chipText/.test(mainSrc) && /setEnemyHpMul\(1\)/.test(mainSrc),
    '[11] the chip reads the run state; the HP multiplier resets at the run boundary (startRun/destroyRun)',
  );
  check(
    /createLegendaryRun\(\{[\s\S]*?runSeedFor\(island\.meta\.seed \?\? 0, metaState\.runs\)/.test(mainSrc),
    '[11] the run seed derives from the island seed + the banked run counter (runSeedFor — a fresh run re-rolls)',
  );
}

// ---------------------------------------------------------------------------
// [12] collectible tooltip (D71/§1.16) — aim → name + effect
// ---------------------------------------------------------------------------
{
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  check(html.includes('id="legendtip"'), '[12] index.html carries #legendtip (the tooltip element)');

  const mainSrc = readSrc('src/main.js');
  // The aim law: FPS centre-ray primary, TD hover secondary, one raycaster.
  const tipFn = mainSrc.match(/function updateLegendaryTip\(\) \{[\s\S]*?\n\}/);
  check(Boolean(tipFn), '[12] main.js owns updateLegendaryTip — the per-frame aim check');
  if (tipFn) {
    const body = tipFn[0];
    check(
      /setFromCamera\(fps \? CENTER_NDC : mouseNdc, camera\)/.test(body),
      '[12] the ray is the FPS centre-ray (primary) / the TD hover cursor (secondary)',
    );
    check(
      /raycaster\.far = fps \? LEGENDARY_AIM_REACH_M : Infinity/.test(body),
      '[12] the FPS reach is the published LEGENDARY_AIM_REACH_M constant; TD hover unbounded',
    );
    check(
      /intersectObject\(legendaryView\.gemMesh, false\)/.test(body),
      '[12] the ray targets the legendary gem instanced mesh (instanceId → spot)',
    );
    check(
      /LEGENDARIES\[spot\.id\]/.test(body) && /def\.name/.test(body) && /def\.effect/.test(body),
      '[12] the tooltip copy IS the discovery-popup copy — LEGENDARIES name + effect, one source',
    );
    check(
      /legendaryRun\.found\.has\(spot\.id\)/.test(body),
      '[12] a discovered gem never tooltips (the found set guards the zero-scaled instance)',
    );
  }
  // No second string source: the five names live in legendaries.js only.
  // (flower_power excepted: main.js's conversion-failure tip legitimately
  // NAMES the effect — "Flower Power — X costs N coins" — a different
  // string, not the tooltip/popup copy.)
  const dupes = LEGENDARY_ORDER
    .filter((id) => id !== 'flower_power')
    .filter((id) => mainSrc.includes(LEGENDARIES[id].name));
  check(dupes.length === 0, `[12] main.js duplicates no legendary name string (copy stays single-sourced)${dupes.length ? `: ${dupes.join(', ')}` : ''}`);
  check(/updateLegendaryTip\(\);/.test(mainSrc), '[12] the loop runs the tooltip check every frame');
  check(
    /legendTipEl\.hidden = true;[\s\S]{0,120}lastLegendTipId = null;/.test(mainSrc),
    '[12] the tooltip + its guard die with the run (destroyRun — no zombie copy)',
  );

  const viewSrc = readSrc('src/world/legendaryview.js');
  check(/gemMesh: gems/.test(viewSrc), '[12] legendaryview exposes the gem mesh as the aim target');

  // The copy contract itself — every legendary carries a non-empty name +
  // effect (the tooltip and the popup read the same fields).
  const empty = LEGENDARY_ORDER.filter((id) => !LEGENDARIES[id].name || !LEGENDARIES[id].effect);
  check(empty.length === 0, `[12] every legendary carries name + effect text for the tooltip${empty.length ? `: ${empty.join(', ')}` : ''}`);
}

// ---------------------------------------------------------------------------
console.log('');
if (failures > 0) {
  console.log(`G13 COLLECTIBLES: RED — ${failures} failure(s)`);
  process.exit(1);
}
console.log(`G13 COLLECTIBLES: GREEN — placement, scoping, all five effects, conversion, spawn-zone FX + the D71 aim tooltip hold`);
process.exit(0);