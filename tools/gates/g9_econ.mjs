// GERANIUM gate G9 — economy: the coin ledger, paid ammo (D15), the day
// income band, buff expiry (SPEC §3.1, §1.6/§1.7/§1.11, §4.7, D12/D15/D21;
// lands with P7).
//
//   node tools/gates/g9_econ.mjs
//
// Pure Node (no browser): drives the game's own economy cores — the exact
// modules main.js runs (src/build/place.js ledger + src/economy/shop.js +
// src/economy/day.js + src/player/weapons.js ammo) — against the committed
// island and the published document:
//   [1] contract: the economy cores stay three-free; the ledger API exists
//   [2] conservation over 20 simulated days: every coin movement replays
//       start + Σ credits − Σ debits == coins after EVERY op; no negative
//       balances; spent/earned cross-check the log
//   [3] paid-ammo caps (D15; D56 prices): resupply never crosses the reserve
//       cap, costs exactly rounds × the §4.4 per-round price (the D56
//       integers: Chatter 1 · Thumper 2 · Longlook 3 · Geranium 13), failed
//       buys move nothing, Pip's reserve is infinite and free
//   [4] day-income band (§1.6/O3/R11): §4.7 counts + ranges and the §4.1
//       day-income row parsed live from SPEC.html; the typical-sweep income
//       curve stays in the published 599–1066 band (D39 re-derivation: the
//       stash term ×10 on the owner order; D30: 90–160 → 108–192) over
//       20 simulated days
//   [5] buff expiry at dusk (§4.7/D12): uncollected buffs fade when the bell
//       rings, "until dusk" buffs end with it, War Bloom ends at dawn, Gold
//       Tooth pays the NEXT day only, dusk is the published 60 s
//   [6] rock law: one payout per rock per day, F-reach distance-checked,
//       rocks repopulate at dawn
//   [7] determinism (D7 extended) + daily re-randomization (D30): the same
//       day number always lays out the same island pickups, AND consecutive
//       days lay out DIFFERENT pickups (loot appears randomly each day)
//   [8] dawn income: the Beacon's +10 lands on the ledger at every dawn
//   [9] meta (P8, §1.11/§1.12/§4.11, D6/D21): the §1.12 catalog diffed live
//       against SPEC.html; the Seeds formula vs §1.12's worked example;
//       purchase caps/atomicity; every effect law (purse/roots/hands/thumb/
//       bell/scout) incl. the builder/day-cycle/cottage/scout wiring; the
//       §4.11 storage contract — corruption fallback, bounds on load and on
//       purchase, run state never persisted
//   [10] economy ratio band (D30, §4.1/§4.2): the §4.2 checkpoint table's
//       derived rows recompute from the constants (reqDPS = EHP/CLEAR_T via
//       waveEHP, availDPS = cumCoins × 44/120 × COVERAGE, ratio = their
//       quotient); every ratio inside [RATIO_BAND_MIN, RATIO_BAND_MAX] =
//       [1.2, 6.8] and the published cells match the recompute exactly —
//       the doc↔code drift alarm the §4.1 row promises ("G7/G9")
//
// The income band is an EXPECTED-VALUE target (§4.1 "Day income target":
// "599–1066 coins typical sweep", D39 re-derivation — the stash term ×10 on
// the owner order; D30: 90–160 → 108–192). Per-day strictness is
// arithmetically impossible under the published per-item ranges: the typical
// 1/4-coverage sweep spans a theoretical [156, 1536] per day (2–3 stashes ×
// [60,480] + 2 rocks × [18,48]) — far wider than the band — so G9 asserts
// the 20-day MEAN inside the published band plus a documented per-day
// envelope [234, 1536] (the published convention: floor = 1.5 × the
// theoretical per-day minimum, ceiling = the theoretical per-day maximum —
// the same convention gives the pre-D30 [60, 200] and the D30 [72, 240]) —
// drift in either direction (too rich / too poor, R11) breaks it.
//
// Exit 0 = GREEN, 1 = RED. Same house style as G1–G8: numbered checks, loud
// failure, no silent passes. P8 lands the meta section [9] (§3.1 gate
// registry: "G9 economy (extended at P8)").

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  START_COINS,
  DUSK_LENGTH_S,
  STASH_COUNT,
  STASH_COIN_MIN,
  STASH_COIN_MAX,
  ROCK_COUNT,
  ROCK_PAYOUT_MIN,
  ROCK_PAYOUT_MAX,
  BUFF_PICKUP_MIN,
  BUFF_PICKUP_MAX,
  BUFFS,
  BUFF_ORDER,
  WEAPONS,
  WEAPON_ORDER,
  BEACON_DAWN_INCOME,
  PICKUP_COLLECT_R,
  ROCK_MINE_R,
  META_STORAGE_KEY,
  META_SCHEMA_VERSION,
  META_UPGRADES,
  META_ORDER,
  DAY_INCOME_MIN,
  DAY_INCOME_MAX,
  RATIO_BAND_MIN,
  RATIO_BAND_MAX,
  CLEAR_T_S,
  DPS_PER_COIN,
  COVERAGE,
  waveEHP,
} from '../../src/constants.js';
import { decodeIslandData } from '../../src/world/island.js';
import { createBuilder } from '../../src/build/place.js';
import { createWeaponCore } from '../../src/player/weapons.js';
import { createShop } from '../../src/economy/shop.js';
import { createDayCycle, daySeed } from '../../src/economy/day.js';
import {
  defaultMeta,
  loadMeta,
  saveMeta,
  sanitizeMeta,
  nextCost,
  buyUpgrade,
  endRun,
  startingCoins,
  dawnRegenHp,
  buildSpeedMul,
  towerCostMul,
  duskLengthS,
  scoutShimmer,
  seedsFormula,
} from '../../src/economy/meta.js';
import { createCottage } from '../../src/enemies/cottage.js';
import { phantomShimmers } from '../../src/enemies/types.js';
import { seedsAtDawn } from '../../src/enemies/waves.js';
import { createPickaxe, createCubeStore } from '../../src/player/pickaxe.js';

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

/** A fresh economy: builder + weapons + shop + day cycle, one world. */
function makeEconomy(coins = START_COINS) {
  const builder = createBuilder({ island, coins });
  const weapons = createWeaponCore({ terrainY: (x, z) => island.surfaceY(x, z) });
  const shop = createShop({ builder, weapons });
  const events = [];
  const dayCycle = createDayCycle({
    island,
    builder,
    onEvent: (ev) => events.push(ev),
  });
  return { builder, weapons, shop, dayCycle, events };
}

/**
 * The conservation invariant, replayed after EVERY coin movement:
 *   start + Σ credits − Σ debits == builder.coins   (every prefix ≥ 0)
 * plus the audit cross-checks: spent == Σ debits, earned == Σ credits.
 * A mis-tagged debit (logged as a credit) breaks the cross-checks; a missing
 * log entry breaks the replay; a negative balance breaks the prefix floor.
 */
function assertConserved(builder, startCoins, where) {
  const log = builder.ledgerLog();
  let run = startCoins;
  let sumDebit = 0;
  let sumCredit = 0;
  for (const e of log) {
    if (!(e.amount > 0)) {
      fail(`conservation: non-positive ledger amount ${e.amount} on "${e.kind}" — ${where}`);
      return false;
    }
    if (e.kind.startsWith('debit:')) {
      run -= e.amount;
      sumDebit += e.amount;
    } else {
      run += e.amount;
      sumCredit += e.amount;
    }
    if (run < 0) {
      fail(`conservation: balance went negative (${run}) after "${e.kind}" — ${where}`);
      return false;
    }
  }
  if (run !== builder.coins) {
    fail(`conservation: replay ${run} ≠ ledger ${builder.coins} — ${where}`);
    return false;
  }
  if (builder.spent !== sumDebit) {
    fail(`conservation: spent ${builder.spent} ≠ Σ debits ${sumDebit} — ${where}`);
    return false;
  }
  if (builder.earned !== sumCredit) {
    fail(`conservation: earned ${builder.earned} ≠ Σ credits ${sumCredit} — ${where}`);
    return false;
  }
  return true;
}

/** Run one day to its end: bell → 60 s dusk → night → dawn(beaconIncome). */
function endDay(e, beaconIncome = BEACON_DAWN_INCOME) {
  const { builder, dayCycle, events } = e;
  const r = dayCycle.ringBell();
  if (!r.ok) return r;
  if (r.duskS !== DUSK_LENGTH_S) fail(`dusk: bell opened a ${r.duskS} s dusk (published ${DUSK_LENGTH_S})`);
  // Dusk burns down, the wave handoff fires, then dawn counts the Beacon.
  let guard = 0;
  while (dayCycle.phase === 'dusk' && guard++ < 1000) dayCycle.update(0.1, null);
  if (dayCycle.phase !== 'night') fail(`dusk: phase ${dayCycle.phase} after the window (want night)`);
  if (!events.some((ev) => ev.kind === 'dusk_ended')) fail('dusk: no dusk_ended event');
  builder.credit(beaconIncome, 'dawn:beacon');
  const d = dayCycle.dawn(beaconIncome);
  if (!d.ok) fail(`dawn: refused (${d.reason})`);
  return d;
}

// ---------------------------------------------------------------------------
// [1] Contract — the economy cores are three-free; the ledger API exists.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  for (const f of ['src/economy/shop.js', 'src/economy/day.js', 'src/economy/meta.js', 'src/player/weapons.js', 'src/build/place.js']) {
    const src = stripComments(readFileSync(join(ROOT, f), 'utf8'));
    if (/from\s+'three'|require\(['"]three['"]\)|import\s+THREE/.test(src)) {
      bad++;
      fail(`three-free: ${f} imports three`);
    }
  }
  const e = makeEconomy();
  for (const m of ['credit', 'debit']) {
    if (typeof e.builder[m] !== 'function') { bad++; fail(`ledger API: builder.${m} missing`); }
  }
  if (typeof e.builder.ledgerLog !== 'function') { bad++; fail('ledger API: builder.ledgerLog missing'); }
  if (typeof e.builder.spent !== 'number' || typeof e.builder.earned !== 'number') {
    bad++; fail('ledger API: builder.spent/earned getters missing');
  }
  for (const m of ['buy', 'upgrade', 'resupply', 'quotes']) {
    if (typeof e.shop[m] !== 'function') { bad++; fail(`shop API: shop.${m} missing`); }
  }
  for (const m of ['update', 'ringBell', 'mine', 'dawn', 'pickups']) {
    if (typeof e.dayCycle[m] !== 'function') { bad++; fail(`day API: dayCycle.${m} missing`); }
  }
  if (bad === 0) ok('contract: shop/day/weapons/place are three-free; ledger + shop + day APIs complete');
}

// ---------------------------------------------------------------------------
// [2] Conservation over 20 simulated days — foraging + shop + tower spends,
//     every movement replayed against the invariant.
// ---------------------------------------------------------------------------
{
  const e = makeEconomy();
  const { builder, weapons, shop, dayCycle } = e;
  let ops = 0;
  let bad = 0;
  // One cheap tower sink on a road-legal tile (barricade, §4.3): the ledger
  // must conserve tower spends too, not just shop spends.
  let towerTile = null;
  for (let z = 1; z < island.grid - 1 && !towerTile; z++) {
    for (let x = 1; x < island.grid - 1 && !towerTile; x++) {
      if (builder.validityAt('barricade', x, z).valid) towerTile = [x, z];
    }
  }

  for (let day = 1; day <= 20; day++) {
    // Forage sweep — the same documented policy as [4] (typical sweep ≈ 1/4
    // of the day's pickups; stashes are walked over, rocks are mined with F).
    const pk = dayCycle.pickups().filter((p) => p.kind !== 'buff');
    let i = 0;
    for (const p of pk) {
      if (i % 4 === day % 4) {
        if (p.kind === 'stash') dayCycle.update(0.016, { x: p.x, z: p.z });
        else dayCycle.mine(p.id, { x: p.x, z: p.z });
        ops++;
        if (!assertConserved(builder, START_COINS, `day ${day} forage`)) bad++;
      }
      i++;
    }
    // Shop policy (deterministic): buy the next unowned weapon, upgrade the
    // first upgradeable owned weapon, resupply when the reserve dips.
    for (const id of WEAPON_ORDER) {
      if (id === 'pip') continue; // the free starter
      if (!weapons.owned.has(id)) {
        const r = shop.buy(id);
        ops++;
        if (r.ok && !assertConserved(builder, START_COINS, `day ${day} buy ${id}`)) bad++;
        if (r.ok) {
          weapons.select(id); // equip it — the resupply policy below needs a real weapon
          break; // one buy per day keeps the curve sane
        }
      }
    }
    for (const id of WEAPON_ORDER) {
      if (!weapons.owned.has(id) || !WEAPONS[id].upgCosts) continue;
      if (weapons.stateOf(id).level < 3) {
        const r = shop.upgrade(id);
        ops++;
        if (r.ok && !assertConserved(builder, START_COINS, `day ${day} upgrade ${id}`)) bad++;
        break; // one upgrade per day
      }
    }
    const cur = weapons.current;
    if (weapons.owned.has(cur) && WEAPONS[cur].reserveCap !== Infinity) {
      const s = weapons.stateOf(cur);
      if (s.reserve < WEAPONS[cur].reserveCap) {
        // Burn a few rounds first so there is something to buy.
        s.reserve = Math.max(0, s.reserve - 10);
        const r = shop.resupply(cur);
        ops++;
        if (r.ok && !assertConserved(builder, START_COINS, `day ${day} resupply ${cur}`)) bad++;
      }
    }
    // Tower sink: day 1 place, day 6 upgrade (if affordable).
    if (day === 1 && towerTile) {
      const r = builder.place('barricade', towerTile[0], towerTile[1]);
      ops++;
      if (r.ok && !assertConserved(builder, START_COINS, 'day 1 place')) bad++;
    }
    if (day === 6 && towerTile) {
      const r = builder.upgrade(towerTile[0], towerTile[1]);
      ops++;
      if (r.ok && !assertConserved(builder, START_COINS, 'day 6 upgrade')) bad++;
    }
    endDay(e);
    ops++;
    if (!assertConserved(builder, START_COINS, `day ${day} dawn`)) bad++;
  }

  if (bad === 0) {
    ok(`conservation: 20 days / ${ops} ledger ops — start + Σ credits − Σ debits == coins after every op, no negative balance`);
    ok(`ledger audit: ${builder.ledgerLog().length} entries — earned ${builder.earned} (Σ credits), spent ${builder.spent} (Σ debits), final ${builder.coins} coins`);
  }
  check(bad === 0, bad === 0 ? 'G9 [2] conservation GREEN' : `conservation: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [3] Paid-ammo caps (D15) + shop atomicity.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };
  const e = makeEconomy(10000);
  const { builder, weapons, shop } = e;
  const log0 = builder.ledgerLog().length;
  builder.credit(0, 'noop'); // non-positive credits must not touch the ledger
  if (builder.ledgerLog().length !== log0 || builder.coins !== 10000) {
    bBad('ledger: credit(0) moved coins or logged an entry');
  }

  // Pip: the free starter — owned from boot, never charged, no upgrade row,
  // no resupply (infinite reserve, §1.7).
  if (!weapons.owned.has('pip')) bBad('shop: Pip is not owned from boot (§1.7)');
  if (shop.upgrade('pip').reason !== 'no_upgrades') bBad('shop: Pip upgrade accepted (§4.4 "—")');
  const pipRes = shop.resupply('pip');
  if (pipRes.ok || pipRes.reason !== 'infinite_reserve') bBad(`shop: Pip resupply ${JSON.stringify(pipRes)}`);
  if (builder.coins !== 10000) bBad('shop: Pip interactions moved coins');
  const pipLog = builder.ledgerLog().length;
  shop.buy('pip'); // already owned → refused, no entry
  if (builder.ledgerLog().length !== pipLog) bBad('shop: refused buy logged a ledger entry');

  // Buy + upgrade chain at the §4.4 prices.
  const buy = shop.buy('chatter');
  if (!buy.ok || buy.cost !== 150) bBad(`shop: chatter buy ${JSON.stringify(buy)}`);
  const up1 = shop.upgrade('chatter');
  if (!up1.ok || up1.cost !== 200 || up1.level !== 2) bBad(`shop: chatter L2 ${JSON.stringify(up1)} (want cost 200, level 2)`);
  const up2 = shop.upgrade('chatter');
  if (!up2.ok || up2.cost !== 350 || up2.level !== 3) bBad(`shop: chatter L3 ${JSON.stringify(up2)} (want cost 350, level 3)`);
  const up3 = shop.upgrade('chatter');
  if (up3.ok || up3.reason !== 'max_level') bBad(`shop: L4 accepted (${JSON.stringify(up3)})`);
  if (!assertConserved(builder, 10000, 'shop chain')) bad++;

  // Resupply: never past the reserve cap; cost == rounds × §4.4 ¢/rnd.
  weapons.stateOf('chatter').reserve = 100; // room = 50 (cap 150)
  const coins0 = builder.coins;
  const rs = shop.resupply('chatter', 9999); // cap always wins
  if (!rs.ok || rs.rounds !== 50) bBad(`resupply: ${rs.rounds} rounds (want 50 — the cap)`);
  else if (rs.cost !== 50 * WEAPONS.chatter.ammoCPerRound) bBad(`resupply: cost ${rs.cost} ≠ 50 × ${WEAPONS.chatter.ammoCPerRound}`);
  else if (weapons.stateOf('chatter').reserve !== WEAPONS.chatter.reserveCap) bBad('resupply: reserve past the cap');
  else if (builder.coins !== coins0 - rs.cost) bBad('resupply: coins moved wrong');
  else if (!assertConserved(builder, 10000, 'resupply')) bad++;
  if (shop.resupply('chatter').reason !== 'reserve_full') bBad('resupply: full reserve accepted a purchase');

  // Partial resupply at the exact per-round price.
  weapons.stateOf('thumper').reserve = 0;
  shop.buy('thumper');
  const rp = shop.resupply('thumper', 20);
  if (!rp.ok || rp.rounds !== 20 || rp.cost !== 20 * WEAPONS.thumper.ammoCPerRound) {
    bBad(`resupply: partial ${JSON.stringify(rp)} (want 20 rounds × ${WEAPONS.thumper.ammoCPerRound})`);
  } else if (!assertConserved(builder, 10000, 'partial resupply')) bad++;

  // Atomicity: a failed purchase moves NOTHING (coins, ownership, levels, log).
  const poor = makeEconomy(10);
  const pLog = poor.builder.ledgerLog().length;
  const rBuy = poor.shop.buy('geranium'); // 500 ≫ 10
  if (rBuy.ok || rBuy.reason !== 'insufficient_coins') bBad(`atomicity: poor buy ${JSON.stringify(rBuy)}`);
  else if (poor.weapons.owned.has('geranium')) bBad('atomicity: failed buy granted ownership');
  else if (poor.builder.coins !== 10) bBad('atomicity: failed buy moved coins');
  else if (poor.builder.ledgerLog().length !== pLog) bBad('atomicity: failed buy logged an entry');
  else if (poor.builder.debit(999999) !== false || poor.builder.coins !== 10) bBad('atomicity: debit past the balance moved coins');
  else ok('atomicity (D15): insufficient coins refuses — no coins, ownership, level or ledger entry moves; balances never go negative');

  if (bad === 0) ok('shop law: §4.4 prices (D56 ammo 1/2/3/13), +50 % upgrade chain to L3 then max (D57), resupply capped at the reserve cap at the published ¢/rnd, Pip free/∞');
  check(bad === 0, bad === 0 ? 'G9 [3] paid-ammo caps GREEN' : `resupply caps: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [4] Day-income band — §4.7 counts/ranges parsed live, 20-day sweep in band.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };

  // §4.7 published text (id="buffs" … id="islandlaw").
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const i = spec.indexOf('id="buffs"');
  const j = spec.indexOf('id="islandlaw"');
  if (i < 0 || j < 0 || j <= i) {
    bBad('SPEC.html: §4.7 section (id="buffs") not found');
  } else {
    const text = spec.slice(i, j).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const mStash = text.match(/(\d+) coin stashes \((\d+)[–-](\d+)/);
    const mRock = text.match(/(\d+) mineable rocks \((\d+)[–-](\d+)/);
    const mBuff = text.match(/(\d+)[–-](\d+) buff pickups/);
    if (!mStash || !mRock || !mBuff) {
      bBad(`§4.7 parse: stashes/rocks/buffs counts not found in the published text`);
    } else {
      const doc = {
        stashCount: +mStash[1], stashMin: +mStash[2], stashMax: +mStash[3],
        rockCount: +mRock[1], rockMin: +mRock[2], rockMax: +mRock[3],
        buffMin: +mBuff[1], buffMax: +mBuff[2],
      };
      const diffs = [];
      if (STASH_COUNT !== doc.stashCount) diffs.push(`STASH_COUNT ${STASH_COUNT} ≠ ${doc.stashCount}`);
      if (STASH_COIN_MIN !== doc.stashMin || STASH_COIN_MAX !== doc.stashMax) diffs.push(`stash range ${STASH_COIN_MIN}–${STASH_COIN_MAX} ≠ ${doc.stashMin}–${doc.stashMax}`);
      if (ROCK_COUNT !== doc.rockCount) diffs.push(`ROCK_COUNT ${ROCK_COUNT} ≠ ${doc.rockCount}`);
      if (ROCK_PAYOUT_MIN !== doc.rockMin || ROCK_PAYOUT_MAX !== doc.rockMax) diffs.push(`rock range ${ROCK_PAYOUT_MIN}–${ROCK_PAYOUT_MAX} ≠ ${doc.rockMin}–${doc.rockMax}`);
      if (BUFF_PICKUP_MIN !== doc.buffMin || BUFF_PICKUP_MAX !== doc.buffMax) diffs.push(`buff pickup range ${BUFF_PICKUP_MIN}–${BUFF_PICKUP_MAX} ≠ ${doc.buffMin}–${doc.buffMax}`);
      if (diffs.length) { for (const d of diffs) bBad(`§4.7 doc↔code drift: ${d}`); }
      else ok(`§4.7 doc↔code: ${doc.stashCount} stashes (${doc.stashMin}–${doc.stashMax}), ${doc.rockCount} rocks (${doc.rockMin}–${doc.rockMax}), ${doc.buffMin}–${doc.buffMax} buffs — constants.js matches the published text`);
    }
  }

  // §4.1 "Day income target" row ↔ DAY_INCOME_MIN/MAX (D30 drift alarm).
  {
    const sec = spec.slice(spec.indexOf('<h2 id="constants">'), spec.indexOf('<h2 id="wavestable">'));
    const m = sec.match(/Day income target<\/td><td>(\d+)–(\d+) coins/);
    if (!m) {
      bBad('§4.1 parse: "Day income target" row not found');
    } else if (+m[1] !== DAY_INCOME_MIN || +m[2] !== DAY_INCOME_MAX) {
      bBad(`§4.1 doc↔code drift: day income ${m[1]}–${m[2]} ≠ constants ${DAY_INCOME_MIN}–${DAY_INCOME_MAX}`);
    } else {
      ok(`§4.1 doc↔code: day income target ${m[1]}–${m[2]} == DAY_INCOME_MIN/MAX (D30 band)`);
    }
  }

  // 20 simulated days, typical sweep = 1/4 coverage (documented above).
  const e = makeEconomy();
  const { builder, dayCycle } = e;
  const incomes = [];
  let rangeBad = 0;
  let countBad = 0;
  for (let day = 1; day <= 20; day++) {
    const pk = dayCycle.pickups();
    const stashes = pk.filter((p) => p.kind === 'stash');
    const rocks = pk.filter((p) => p.kind === 'rock');
    const buffs = pk.filter((p) => p.kind === 'buff');
    if (stashes.length !== STASH_COUNT || rocks.length !== ROCK_COUNT) {
      countBad++;
      bBad(`day ${day}: ${stashes.length} stashes / ${rocks.length} rocks (want ${STASH_COUNT}/${ROCK_COUNT})`);
    }
    if (buffs.length < BUFF_PICKUP_MIN || buffs.length > BUFF_PICKUP_MAX) {
      countBad++;
      bBad(`day ${day}: ${buffs.length} buff pickups outside ${BUFF_PICKUP_MIN}–${BUFF_PICKUP_MAX}`);
    }
    for (const p of stashes) {
      if (p.value < STASH_COIN_MIN || p.value > STASH_COIN_MAX) {
        rangeBad++;
        bBad(`day ${day}: stash value ${p.value} outside ${STASH_COIN_MIN}–${STASH_COIN_MAX}`);
      }
    }
    for (const p of rocks) {
      if (p.value < ROCK_PAYOUT_MIN || p.value > ROCK_PAYOUT_MAX) {
        rangeBad++;
        bBad(`day ${day}: rock payout ${p.value} outside ${ROCK_PAYOUT_MIN}–${ROCK_PAYOUT_MAX}`);
      }
    }
    // The sweep: collect every 4th non-buff pickup (buffs are [5]'s subject).
    let k = 0;
    for (const p of pk) {
      if (p.kind !== 'buff' && k % 4 === day % 4) {
        if (p.kind === 'stash') dayCycle.update(0.016, { x: p.x, z: p.z });
        else dayCycle.mine(p.id, { x: p.x, z: p.z });
      }
      if (p.kind !== 'buff') k++;
    }
    incomes.push(dayCycle.forageEarnedToday);
    if (dayCycle.forageEarnedToday !== dayCycle.forageBaseToday) {
      bBad(`day ${day}: Gold Tooth multiplier active without a Gold Tooth pickup`);
    }
    endDay(e, 0); // no Beacon in the income sim — foraging only
  }
  if (countBad === 0 && rangeBad === 0) {
    ok(`pickup counts: 20 days × (${STASH_COUNT} stashes, ${ROCK_COUNT} rocks, ${BUFF_PICKUP_MIN}–${BUFF_PICKUP_MAX} buffs), every value inside the published ranges`);
  }
  const mean = incomes.reduce((a, b) => a + b, 0) / incomes.length;
  const min = Math.min(...incomes);
  const max = Math.max(...incomes);
  // Documented per-day envelope (D39 re-derivation): floor = 1.5 × the
  // theoretical per-day minimum (2×60 + 2×18 = 156 → 234), ceiling = the
  // theoretical per-day maximum (3×480 + 2×48 = 1536) — the published
  // convention (it gives the pre-D30 [60, 200] and the D30 [72, 240]).
  const ENV_MIN = 234;
  const ENV_MAX = 1536;
  if (!(mean >= DAY_INCOME_MIN && mean <= DAY_INCOME_MAX)) {
    bBad(`income band: 20-day mean ${mean.toFixed(1)} outside the published ${DAY_INCOME_MIN}–${DAY_INCOME_MAX} (§4.1 row, D39)`);
  }
  if (min < ENV_MIN || max > ENV_MAX) {
    bBad(`income envelope: day range [${min}, ${max}] outside the documented [${ENV_MIN}, ${ENV_MAX}] envelope`);
  }
  if (bad === 0) {
    ok(`income band: 20-day typical sweep (1/4 coverage) — mean ${mean.toFixed(1)} ∈ [${DAY_INCOME_MIN}, ${DAY_INCOME_MAX}], per-day [${min}, ${max}] ⊂ [${ENV_MIN}, ${ENV_MAX}] envelope`);
  }
  check(bad === 0, bad === 0 ? 'G9 [4] day-income band GREEN' : `income band: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [5] Buff expiry at dusk (§4.7/D12) + the five buff laws.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };

  // Helper: advance to the first day that spawns `buffId` (collecting
  // nothing), returning the cycle + the pickup. Buff types are drawn without
  // replacement, 3–5 of five per day — every type lands within a few days.
  function findBuffDay(buffId, maxDay = 30) {
    const e = makeEconomy();
    for (let day = 1; day <= maxDay; day++) {
      const p = e.dayCycle.pickups().find((q) => q.kind === 'buff' && q.buffId === buffId);
      if (p) return { e, pickup: p, day };
      endDay(e, 0);
    }
    return null;
  }
  function collectBuff(e, pickup) {
    e.dayCycle.update(0.016, { x: pickup.x, z: pickup.z });
  }

  // (a) Uncollected buffs fade when the bell rings (§1.3/§4.7).
  {
    const e = makeEconomy();
    const fresh = e.dayCycle.pickups().filter((p) => p.kind === 'buff' && p.state === 'fresh');
    const r = e.dayCycle.ringBell();
    if (!r.ok) bBad(`buff fade: bell refused (${r.reason})`);
    else if (r.faded !== fresh.length) bBad(`buff fade: ${r.faded} faded ≠ ${fresh.length} uncollected`);
    else if (fresh.some((p) => p.state !== 'faded')) bBad('buff fade: an uncollected buff survived the bell');
    else if (!e.events.filter((ev) => ev.kind === 'buff_faded').length) bBad('buff fade: no buff_faded events');
    else ok(`buff fade: bell rings → all ${fresh.length} uncollected buffs fade (buff_faded events), dusk opens at ${r.duskS} s`);
  }

  // (b) Dusk length = the published 60 s; dusk_ended hands over to night.
  {
    const e = makeEconomy();
    e.dayCycle.ringBell();
    if (Math.abs(e.dayCycle.duskT - DUSK_LENGTH_S) > 1e-9) bBad(`dusk: duskT ${e.dayCycle.duskT} ≠ ${DUSK_LENGTH_S}`);
    e.dayCycle.update(DUSK_LENGTH_S - 0.5, null);
    if (e.dayCycle.phase !== 'dusk') bBad('dusk: ended early');
    e.dayCycle.update(1.0, null);
    if (e.dayCycle.phase !== 'night') bBad(`dusk: phase ${e.dayCycle.phase} after ${DUSK_LENGTH_S} s (want night)`);
    else if (!e.events.some((ev) => ev.kind === 'dusk_ended')) bBad('dusk: no dusk_ended event');
    else ok(`dusk: ${DUSK_LENGTH_S} s window exactly — then dusk_ended (the skin starts the wave, D12)`);
  }

  // (c) "Until dusk" buffs (Swift Roots / Fast Hands) end when dusk starts.
  {
    const f = findBuffDay('swift_roots');
    if (!f) bBad('buffs: Swift Roots never spawned in 30 days');
    else {
      const { e, pickup } = f;
      collectBuff(e, pickup);
      if (!e.dayCycle.activeBuffs.swift_roots) bBad('buffs: Swift Roots not active after collection');
      e.events.length = 0;
      e.dayCycle.ringBell();
      if (e.dayCycle.activeBuffs.swift_roots) bBad('buffs: Swift Roots survived the dusk start');
      else if (!e.events.some((ev) => ev.kind === 'buff_expired' && ev.buffId === 'swift_roots')) {
        bBad('buffs: no buff_expired event for Swift Roots at dusk');
      } else ok('until-dusk buffs: Swift Roots collected → active → end exactly when the bell rings (buff_expired)');
    }
  }

  // (d) War Bloom ("one night") survives the night, ends at dawn.
  {
    const f = findBuffDay('war_bloom');
    if (!f) bBad('buffs: War Bloom never spawned in 30 days');
    else {
      const { e, pickup } = f;
      collectBuff(e, pickup);
      if (!e.dayCycle.activeBuffs.war_bloom) bBad('buffs: War Bloom not active after collection');
      e.dayCycle.ringBell();
      let guard = 0;
      while (e.dayCycle.phase === 'dusk' && guard++ < 1000) e.dayCycle.update(0.1, null);
      if (!e.dayCycle.activeBuffs.war_bloom) bBad('buffs: War Bloom ended before dawn ("one night")');
      e.events.length = 0;
      e.dayCycle.dawn(0);
      if (e.dayCycle.activeBuffs.war_bloom) bBad('buffs: War Bloom survived the dawn');
      else if (!e.events.some((ev) => ev.kind === 'buff_expired' && ev.buffId === 'war_bloom')) {
        bBad('buffs: no buff_expired event for War Bloom at dawn');
      } else ok('War Bloom: one night — active through dusk + night, ends at dawn (buff_expired)');
    }
  }

  // (e) Gold Tooth ("next day"): the multiplier lands on the FOLLOWING day's
  //     foraging only, then expires.
  {
    const f = findBuffDay('gold_tooth');
    if (!f) bBad('buffs: Gold Tooth never spawned in 30 days');
    else {
      const { e, pickup, day } = f;
      collectBuff(e, pickup);
      // The law is NEXT day: on the pickup day itself the multiplier is NOT
      // active yet (gold_tooth_day === day + 1).
      if (e.dayCycle.activeBuffs.goldToothActive) bBad('buffs: Gold Tooth active on its own day (law: NEXT day)');
      endDay(e, 0); // → day + 1, the multiplier day
      if (!e.dayCycle.activeBuffs.goldToothActive) bBad('buffs: Gold Tooth not active on the next day');
      else {
        // Collect one stash on the multiplier day: coins == round(value × 1.25).
        const stash = e.dayCycle.pickups().find((p) => p.kind === 'stash' && p.state === 'fresh');
        const coins0 = e.builder.coins;
        e.dayCycle.update(0.016, { x: stash.x, z: stash.z });
        const gained = e.builder.coins - coins0;
        const want = Math.round(stash.value * BUFFS.gold_tooth.mul);
        if (gained !== want) bBad(`Gold Tooth: stash ${stash.value} paid ${gained} ≠ ${want} (×1.25)`);
        else {
          endDay(e, 0); // → day + 2: the tooth's day has passed
          if (e.dayCycle.activeBuffs.goldToothActive) bBad('Gold Tooth: still active two days later');
          else if (!e.events.some((ev) => ev.kind === 'buff_expired' && ev.buffId === 'gold_tooth')) {
            bBad('Gold Tooth: no buff_expired event');
          } else ok(`Gold Tooth: ×1.25 lands on the next day only (stash ${stash.value} → ${gained}), expires after (buff_expired)`);
        }
      }
    }
  }

  // (f) Extra Magazine: instant fill of the current weapon's reserve to cap.
  {
    const f = findBuffDay('extra_magazine');
    if (!f) bBad('buffs: Extra Magazine never spawned in 30 days');
    else {
      const { e, pickup } = f;
      e.weapons.own('chatter');
      e.weapons.select('chatter');
      e.weapons.stateOf('chatter').reserve = 10; // drained — the pickup refills
      collectBuff(e, pickup);
      if (!e.events.some((ev) => ev.kind === 'buff' && ev.buffId === 'extra_magazine')) {
        bBad('extra magazine: no buff event');
      } else {
        // The skin applies the effect (main.js applyBuff → fillCurrentReserve);
        // the core law: fill lands exactly on the cap.
        e.weapons.fillCurrentReserve();
        if (e.weapons.stateOf('chatter').reserve !== WEAPONS.chatter.reserveCap) {
          bBad('extra magazine: fill did not land on the reserve cap');
        } else ok('Extra Magazine: instant fill to the reserve cap (event + core fill law)');
      }
    }
  }

  check(bad === 0, bad === 0 ? 'G9 [5] buff expiry GREEN' : `buffs: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [6] Rock law: one payout per rock per day, reach-checked, dawn repopulate.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };
  const e = makeEconomy();
  const { builder, dayCycle } = e;
  const rock = dayCycle.pickups().find((p) => p.kind === 'rock' && p.state === 'fresh');
  // Reach law: mining from too far pays nothing.
  const far = dayCycle.mine(rock.id, { x: rock.x + ROCK_MINE_R + 5, z: rock.z });
  if (far.ok || far.reason !== 'too_far') bBad(`rock reach: ${JSON.stringify(far)} (want too_far beyond ${ROCK_MINE_R} m)`);
  const coins0 = builder.coins;
  const r1 = dayCycle.mine(rock.id, { x: rock.x, z: rock.z });
  if (!r1.ok) bBad(`rock: first mine refused (${r1.reason})`);
  else if (builder.coins - coins0 !== r1.coins) bBad('rock: payout ≠ credited coins');
  else if (r1.coins < ROCK_PAYOUT_MIN || r1.coins > ROCK_PAYOUT_MAX) bBad(`rock: payout ${r1.coins} outside ${ROCK_PAYOUT_MIN}–${ROCK_PAYOUT_MAX}`);
  else {
    const coins1 = builder.coins;
    const r2 = dayCycle.mine(rock.id, { x: rock.x, z: rock.z });
    if (r2.ok || r2.reason !== 'already_mined') bBad(`rock: second mine ${JSON.stringify(r2)} (one payout per rock per day)`);
    else if (builder.coins !== coins1) bBad('rock: re-mine moved coins');
    else if (!assertConserved(builder, START_COINS, 'rock mine')) bad++;
    else {
      endDay(e, 0);
      const freshRocks = dayCycle.pickups().filter((p) => p.kind === 'rock' && p.state === 'fresh');
      if (freshRocks.length !== ROCK_COUNT) bBad(`rock dawn: ${freshRocks.length} fresh rocks after dawn (want ${ROCK_COUNT})`);
      else ok(`rock law: reach-checked (${ROCK_MINE_R} m), ${r1.coins} coins one payout, re-mine refused, dawn repopulates ${ROCK_COUNT} rocks`);
    }
  }
  check(bad === 0, bad === 0 ? 'G9 [6] rock law GREEN' : `rocks: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [7] Determinism (D7 extended) + daily re-randomization (D30): the same day
//     number lays out the same pickups — two independent cycles must agree
//     exactly — AND consecutive days must lay out DIFFERENT positions (the
//     owner order: loot appears randomly each day; the day number seeds the
//     mulberry32 stream, so day 2's dawn never re-uses day 1's layout).
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const a = makeEconomy();
  const b = makeEconomy();
  const layout = (e) =>
    e.dayCycle.pickups()
      .map((p) => `${p.kind}:${p.x}:${p.z}:${p.value ?? ''}:${p.buffId ?? ''}`)
      .sort()
      .join('|');
  const sigA = [];
  const sigB = [];
  for (let day = 1; day <= 5; day++) {
    sigA.push(layout(a));
    sigB.push(layout(b));
    endDay(a, 0);
    endDay(b, 0);
  }
  if (sigA.join('#') !== sigB.join('#')) {
    bad++;
    fail('determinism: two cycles diverged — pickup layouts differ');
  }
  // D30: consecutive days differ — full layout AND position set (a day that
  // re-used the previous day's positions with new values would violate the
  // owner order "loot appears randomly each day").
  for (let d = 0; d < 4; d++) {
    if (sigA[d] === sigA[d + 1]) { bad++; fail(`daily randomization: day ${d + 2} re-used day ${d + 1}'s layout`); }
  }
  {
    const posSig = (e) => e.dayCycle.pickups().map((p) => `${p.x},${p.z}`).sort().join('|');
    const c = makeEconomy();
    let prev = posSig(c);
    for (let day = 2; day <= 5; day++) {
      endDay(c, 0);
      const cur = posSig(c);
      if (cur === prev) { bad++; fail(`daily randomization: day ${day} position set == day ${day - 1}'s`); }
      prev = cur;
    }
  }
  if (daySeed(3) !== daySeed(3) || daySeed(3) === daySeed(4)) {
    bad++;
    fail('determinism: daySeed unstable or colliding across days');
  }
  if (bad === 0) ok(`determinism + daily randomization: 5 days × two independent cycles — identical layouts day-for-day (D7); 4 consecutive-day pairs all differ in positions (D30 "loot appears randomly each day")`);
  check(bad === 0, bad === 0 ? 'G9 [7] determinism + daily randomization GREEN' : `determinism: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [8] Dawn income: the Beacon's +10 per dawn lands on the ledger (D30: 8 → 10).
// ---------------------------------------------------------------------------
{
  let bad = 0;
  if (BEACON_DAWN_INCOME !== 10) { bad++; fail(`dawn income: BEACON_DAWN_INCOME ${BEACON_DAWN_INCOME} ≠ 10 (§1.6/§1.11, D30)`); }
  const e = makeEconomy();
  e.dayCycle.ringBell();
  let guard = 0;
  while (e.dayCycle.phase === 'dusk' && guard++ < 1000) e.dayCycle.update(0.1, null);
  const coins0 = e.builder.coins;
  e.builder.credit(BEACON_DAWN_INCOME, 'dawn:beacon');
  e.dayCycle.dawn(BEACON_DAWN_INCOME);
  const ev = e.events.find((x) => x.kind === 'dawn');
  if (e.builder.coins - coins0 !== BEACON_DAWN_INCOME) { bad++; fail('dawn income: Beacon credit did not land'); }
  else if (!ev || ev.beaconIncome !== BEACON_DAWN_INCOME) { bad++; fail('dawn income: dawn event does not carry the Beacon income'); }
  else if (!assertConserved(e.builder, START_COINS, 'dawn beacon')) bad++;
  else if (bad === 0) ok(`dawn income: +${BEACON_DAWN_INCOME} Beacon coins per dawn land on the ledger (dawn:beacon), conserved`);
  check(bad === 0, bad === 0 ? 'G9 [8] dawn income GREEN' : `dawn: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [9] Meta — Seeds, the homestead catalog, localStorage (P8; §1.11/§1.12,
// §4.11, D6/D21). The catalog is diffed against §1.12 parsed live from
// SPEC.html (doc↔code, G6/G8 style); the formula against §1.12's worked
// example; storage against the §4.11 contract.
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');
  const metaSec = spec.slice(spec.indexOf('id="meta"'), spec.indexOf('id="hud"'));
  const storeSec = spec.slice(spec.indexOf('id="storage"'), spec.indexOf('id="decisions"'));
  const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&times;/g, '×').trim();

  // -- [9a] contract: the meta core is three-free ---------------------------
  {
    const src = stripComments(readFileSync(join(ROOT, 'src/economy/meta.js'), 'utf8'));
    if (/from\s+'three'|require\(['"]three['"]\)|import\s+THREE/.test(src)) {
      bad++; fail('meta: src/economy/meta.js imports three');
    }
  }

  // -- [9b] catalog doc↔code: §1.12 table vs META_UPGRADES (D21) ------------
  {
    const rows = [...metaSec.matchAll(/<tr><td>([^<]+)<\/td><td>([^<]+)<\/td><td>(\d+)<\/td><td>([\d\s\/]+)<\/td><\/tr>/g)]
      .map((m) => ({
        name: unesc(m[1]),
        effect: unesc(m[2]),
        cap: Number(m[3]),
        costs: m[4].split('/').map((s) => Number(s.trim())),
      }));
    if (rows.length !== META_ORDER.length) {
      bad++; fail(`§1.12: doc lists ${rows.length} upgrades, code has ${META_ORDER.length}`);
    }
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    for (const id of META_ORDER) {
      const u = META_UPGRADES[id];
      const row = byName[u.name];
      if (!row) { bad++; fail(`§1.12: doc has no "${u.name}" row (code has it)`); continue; }
      if (row.cap !== u.cap) { bad++; fail(`§1.12 ${u.name}: cap doc ${row.cap} ≠ code ${u.cap} (D6 hard caps)`); }
      if (row.costs.length !== u.cap) {
        bad++; fail(`§1.12 ${u.name}: ${row.costs.length} published costs for cap ${u.cap} (linear, one per level)`);
      }
      for (let i = 0; i < Math.min(row.costs.length, u.costs.length); i++) {
        if (row.costs[i] !== u.costs[i]) {
          bad++; fail(`§1.12 ${u.name}: level ${i + 1} cost doc ${row.costs[i]} ≠ code ${u.costs[i]}`);
        }
      }
      // effect numerics, parsed from the published effect text
      let per = null;
      if (u.effect === 'startCoins') { const m = row.effect.match(/^\+(\d+) starting coins/); per = m ? Number(m[1]) : null; }
      else if (u.effect === 'dawnRegen') { const m = row.effect.match(/\+(\d+) HP/); per = m ? Number(m[1]) : null; }
      else if (u.effect === 'buildSpeed') { const m = row.effect.match(/(\d+) % \/ (\d+) %/); per = m ? Number(m[1]) / 100 : null; }
      else if (u.effect === 'towerCost') { const m = row.effect.match(/(\d+) % \/ (\d+) %/); per = m ? Number(m[1]) / 100 : null; }
      else if (u.effect === 'duskExtend') {
        const m = row.effect.match(/(\d+) s → (\d+) s \/ (\d+) s/);
        if (!m) { bad++; fail(`§1.12 ${u.name}: cannot parse dusk window "${row.effect}"`); }
        else {
          if (Number(m[1]) !== DUSK_LENGTH_S) { bad++; fail(`§1.12 ${u.name}: doc dusk base ${m[1]} ≠ published ${DUSK_LENGTH_S} s`); }
          per = (Number(m[3]) - Number(m[1])) / u.cap; // even steps: 60 → 75 → 90
        }
      }
      if (per !== null && Math.abs(per - u.perLevel) > 1e-9) {
        bad++; fail(`§1.12 ${u.name}: effect per level doc ${per} ≠ code ${u.perLevel}`);
      }
    }
    if (bad === 0) ok(`§1.12 catalog: ${rows.length} rows — names, caps, linear costs and effect numerics all match META_UPGRADES (D21)`);
  }

  // -- [9c] §4.11 schema contract: key, version, upgrade keys ---------------
  {
    const keyM = storeSec.match(/key:\s*([\w.]+)/);
    if (!keyM || keyM[1] !== META_STORAGE_KEY) {
      bad++; fail(`§4.11: storage key doc "${keyM && keyM[1]}" ≠ code "${META_STORAGE_KEY}"`);
    }
    const schemaM = storeSec.match(/"schema":\s*(\d+)/);
    if (!schemaM || Number(schemaM[1]) !== META_SCHEMA_VERSION) {
      bad++; fail(`§4.11: schema version doc ${schemaM && schemaM[1]} ≠ code ${META_SCHEMA_VERSION}`);
    }
    const upM = storeSec.match(/"upgrades":\s*\{([^}]*)\}/);
    if (!upM) { bad++; fail('§4.11: no upgrades object in the schema block'); }
    else {
      const docKeys = [...upM[1].matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
      const codeKeys = [...META_ORDER].sort();
      if (docKeys.join(',') !== codeKeys.join(',')) {
        bad++; fail(`§4.11: upgrade keys doc [${docKeys}] ≠ code [${codeKeys}]`);
      }
      // every schema key must start at 0 (a fresh profile owns nothing)
      const zeros = [...upM[1].matchAll(/"(\w+)":\s*(\d+)/g)];
      for (const z of zeros) {
        if (Number(z[2]) !== 0) { bad++; fail(`§4.11: schema shows ${z[1]}: ${z[2]} — a fresh profile must start at 0`); }
      }
    }
    if (bad === 0) ok(`§4.11 schema: key ${META_STORAGE_KEY}, version ${META_SCHEMA_VERSION}, keys ${META_ORDER.join('/')} — all zeroed at birth`);
  }

  // -- [9d] Seeds formula (§1.11/§1.12) vs the worked example ---------------
  {
    if (seedsFormula !== seedsAtDawn) { bad++; fail('seeds: formula is not the director\'s seedsAtDawn (single implementation)'); }
    const exM = metaSec.match(/(\d+)×10 \+ (\d+) = (\d+)/);
    if (!exM) { bad++; fail('§1.12: worked example "waves×10 + coins/100 = Seeds" not found in the doc'); }
    else {
      const [w, coinsPart, result] = [Number(exM[1]), Number(exM[2]), Number(exM[3])];
      // the example is anchored on "wave 6, ≈900 coins earned"
      const anchor = metaSec.match(/wave (\d+), ≈(\d+) coins earned/);
      const coins = anchor ? Number(anchor[2]) : coinsPart * 100;
      if (seedsFormula(w, coins) !== result) {
        bad++; fail(`§1.12 example: formula(${w}, ${coins}) = ${seedsFormula(w, coins)}, doc says ${result}`);
      }
      if (coinsPart !== Math.floor(coins / 100)) {
        bad++; fail(`§1.12 example: coins/100 term ${coinsPart} ≠ floor(${coins}/100) = ${Math.floor(coins / 100)}`);
      }
    }
    // law probes: floor, zero, monotonicity in both terms
    if (seedsFormula(0, 0) !== 0) { bad++; fail('seeds: formula(0,0) ≠ 0'); }
    if (seedsFormula(1, 99) !== 10 || seedsFormula(1, 100) !== 11) { bad++; fail('seeds: coins/100 must floor (1,99)→10, (1,100)→11'); }
    if (seedsFormula(3, 0) !== 30) { bad++; fail('seeds: formula(3,0) ≠ 30'); }
    for (let w = 0; w < 30; w++) {
      if (seedsFormula(w + 1, 500) <= seedsFormula(w, 500)) { bad++; fail(`seeds: not monotonic in waves at ${w}`); break; }
    }
    for (let c = 0; c < 5000; c += 250) {
      if (seedsFormula(5, c + 250) < seedsFormula(5, c)) { bad++; fail(`seeds: not monotonic in coins at ${c}`); break; }
    }
    if (bad === 0) ok('seeds formula: waves×10 + coins//100 — §1.12 worked example (69), floor law, monotonic both terms, single implementation');
  }

  // -- [9e] purchase mechanics: caps (D6), atomicity, conservation ----------
  {
    // a fresh profile owns nothing and cannot buy
    let m = defaultMeta();
    let r = buyUpgrade(m, 'purse');
    if (r.ok || r.reason !== 'insufficient_seeds' || m.seeds !== 0 || m.upgrades.purse !== 0) {
      bad++; fail('purchase: fresh profile bought or moved state');
    }
    // full ladder: every upgrade to cap, Seeds conserved exactly
    m = defaultMeta();
    const start = 100_000;
    m.seeds = start;
    let totalCost = 0;
    for (const id of META_ORDER) {
      const u = META_UPGRADES[id];
      for (const c of u.costs) totalCost += c;
      let level = 0;
      while (nextCost(m, id) !== null) {
        const before = m.seeds;
        const rb = buyUpgrade(m, id);
        if (!rb.ok) { bad++; fail(`purchase: ${id} level ${level + 1} refused (${rb.reason}) with ${before} Seeds`); break; }
        if (rb.cost !== u.costs[level]) { bad++; fail(`purchase: ${id} charged ${rb.cost}, catalog says ${u.costs[level]}`); }
        if (m.seeds !== before - rb.cost) { bad++; fail(`purchase: ${id} Seeds moved ${before - m.seeds}, cost ${rb.cost}`); }
        level++;
      }
      if (m.upgrades[id] !== u.cap) { bad++; fail(`purchase: ${id} reached level ${m.upgrades[id]}, cap ${u.cap} (D6)`); }
      if (buyUpgrade(m, id).reason !== 'maxed') { bad++; fail(`purchase: ${id} buyable past cap ${u.cap}`); }
    }
    if (m.seeds !== start - totalCost) {
      bad++; fail(`purchase: ledger not conserved — ${start} − ${totalCost} ≠ ${m.seeds} Seeds left`);
    }
    // atomic refusal mid-ladder: nothing moves on a refusal
    m = defaultMeta();
    m.seeds = 150;
    r = buyUpgrade(m, 'purse');
    if (!r.ok || m.seeds !== 0 || m.upgrades.purse !== 1) { bad++; fail('purchase: first purse level did not land'); }
    r = buyUpgrade(m, 'purse');
    if (r.ok || r.reason !== 'insufficient_seeds' || m.seeds !== 0 || m.upgrades.purse !== 1) {
      bad++; fail('purchase: refused buy moved Seeds or level (atomicity)');
    }
    if (buyUpgrade(m, 'no_such').reason !== 'unknown_upgrade') { bad++; fail('purchase: unknown id accepted'); }
    if (bad === 0) ok(`purchase laws: caps enforced (D6), exact catalog costs, atomic refusals, ${totalCost} Seeds fully spent — conserved`);
  }

  // -- [9f] effect laws (§1.12 "Effect per level") + wiring -----------------
  {
    const mk = (over = {}) => {
      const m = defaultMeta();
      Object.assign(m.upgrades, over);
      return m;
    };
    // purse → starting coins (200 base — D40; +100/level)
    for (let lv = 0; lv <= 3; lv++) {
      if (startingCoins(mk({ purse: lv })) !== START_COINS + 100 * lv) { bad++; fail(`purse: level ${lv} starting coins wrong`); }
    }
    // roots → dawn self-repair, capped at max HP, dead cottage stays dead
    for (let lv = 0; lv <= 2; lv++) {
      if (dawnRegenHp(mk({ roots: lv })) !== 5 * lv) { bad++; fail(`roots: level ${lv} regen wrong`); }
    }
    {
      const c = createCottage({ hp: 100 });
      c.applySiege(30);
      if (c.repair(5) !== 5 || c.hp !== 75) { bad++; fail('roots: repair(5) did not restore 5 HP'); }
      if (c.repair(1000) !== 25 || c.hp !== 100) { bad++; fail('roots: repair past max HP over-healed'); }
      c.applySiege(100);
      if (c.repair(10) !== 0 || c.hp !== 0) { bad++; fail('roots: repair healed a destroyed cottage'); }
    }
    // hands → build speed multiplier (25 % / 50 %)
    for (let lv = 0; lv <= 2; lv++) {
      if (!near(buildSpeedMul(mk({ hands: lv })), 1 + 0.25 * lv, 1e-9)) { bad++; fail(`hands: level ${lv} multiplier wrong`); }
    }
    // thumb → tower cost multiplier (5 % / 10 % less) — wired through the builder
    for (let lv = 0; lv <= 2; lv++) {
      if (!near(towerCostMul(mk({ thumb: lv })), 1 - 0.05 * lv, 1e-9)) { bad++; fail(`thumb: level ${lv} multiplier wrong`); }
    }
    {
      const b = createBuilder({ island, coins: 1000, costMul: towerCostMul(mk({ thumb: 2 })) });
      // find the first tile the builder itself calls legal, then compare prices
      let tile = null;
      for (let z = 2; z < 382 && !tile; z += 2) {
        for (let x = 2; x < 382 && !tile; x += 2) {
          if (b.validityAt('barricade', x, z).valid) tile = [x, z];
        }
      }
      if (!tile) { bad++; fail('thumb: no legal tile found to price'); }
      else {
        const base = createBuilder({ island, coins: 1000 });
        const plain = base.placeCost('barricade', tile[0], tile[1]);
        const discounted = b.placeCost('barricade', tile[0], tile[1]);
        if (discounted !== Math.round(plain * 0.9)) {
          bad++; fail(`thumb: barricade ${plain} → ${discounted}, want ${Math.round(plain * 0.9)}`);
        }
        const r = b.place('barricade', tile[0], tile[1]);
        if (!r.ok || r.cost !== discounted) { bad++; fail(`thumb: placement charged ${r.cost}, priced ${discounted}`); }
        if (!assertConserved(b, 1000, 'thumb discounted place')) bad++;
      }
    }
    // bell → dusk window (60 → 75 / 90 s), wired through the day cycle
    for (let lv = 0; lv <= 2; lv++) {
      if (duskLengthS(mk({ bell: lv })) !== DUSK_LENGTH_S + 15 * lv) { bad++; fail(`bell: level ${lv} dusk length wrong`); }
    }
    {
      const e = makeEconomy();
      if (e.dayCycle.duskLengthS !== DUSK_LENGTH_S) { bad++; fail('bell: default cycle dusk ≠ 60 s'); }
      const r = e.dayCycle.ringBell();
      if (r.duskS !== DUSK_LENGTH_S) { bad++; fail('bell: default bell opened the wrong window'); }
    }
    {
      const builder = createBuilder({ island, coins: START_COINS });
      const dayCycle = createDayCycle({ island, builder, duskLengthS: duskLengthS(mk({ bell: 1 })) });
      if (dayCycle.duskLengthS !== 75) { bad++; fail('bell: upgraded cycle did not take 75 s'); }
      const r = dayCycle.ringBell();
      if (r.duskS !== 75) { bad++; fail('bell: upgraded bell opened the wrong window'); }
    }
    // scout → phantom shimmer, wired through the visibility rule
    if (scoutShimmer(mk({ scout: 0 })) !== false || scoutShimmer(mk({ scout: 1 })) !== true) {
      bad++; fail('scout: shimmer flag wrong');
    }
    {
      const phantom = { type: 'phantom', x: 10, z: 10 };
      const lit = [{ x: 10, z: 10, r: 8 }];
      const dark = [];
      const base = { viewMode: 'fps', isNight: true };
      if (!phantomShimmers(phantom, { ...base, lights: dark, scout: true })) { bad++; fail('scout: unlit night phantom should shimmer'); }
      if (phantomShimmers(phantom, { ...base, lights: dark, scout: false })) { bad++; fail('scout: phantom shimmers without the upgrade'); }
      if (phantomShimmers(phantom, { ...base, lights: lit, scout: true })) { bad++; fail('scout: lit phantom should be fully visible, not shimmer'); }
      if (phantomShimmers(phantom, { viewMode: 'td', isNight: true, lights: dark, scout: true })) { bad++; fail('scout: TD already sees phantoms — no shimmer rule'); }
      if (phantomShimmers(phantom, { viewMode: 'fps', isNight: false, lights: dark, scout: true })) { bad++; fail('scout: day is no rule — no shimmer'); }
    }
    if (bad === 0) ok('effect laws: purse/roots/hands/thumb/bell/scout all per §1.12 — builder, day cycle, cottage repair and phantom shimmer wired');
  }

  // -- [9g] storage (§4.11): corruption fallback, bounds, round-trip --------
  {
    const memStore = (seedValue = null) => {
      const map = new Map();
      if (seedValue !== null) map.set(META_STORAGE_KEY, seedValue);
      return {
        map,
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
      };
    };
    const warns = [];
    const warn = (m) => warns.push(String(m));
    // first run: no key → defaults, no warning
    warns.length = 0;
    let m = loadMeta(memStore(), warn);
    if (m.seeds !== 0 || m.runs !== 0 || warns.length !== 0) { bad++; fail('storage: first run did not load clean defaults silently'); }
    // corrupt JSON → defaults + warn, never a throw
    warns.length = 0;
    m = loadMeta(memStore('{not json'), warn);
    if (m.seeds !== 0 || m.upgrades.purse !== 0 || warns.length === 0) { bad++; fail('storage: corrupt JSON did not fall back to defaults with a warning'); }
    // schema mismatch → defaults + warn
    warns.length = 0;
    m = loadMeta(memStore(JSON.stringify({ schema: 999, seeds: 5000 })), warn);
    if (m.seeds !== 0 || warns.length === 0) { bad++; fail('storage: schema mismatch did not fall back'); }
    // non-object payload → defaults + warn
    warns.length = 0;
    m = loadMeta(memStore('"just a string"'), warn);
    if (m.seeds !== 0 || warns.length === 0) { bad++; fail('storage: non-object payload did not fall back'); }
    // throwing storage → defaults, no crash
    warns.length = 0;
    m = loadMeta({ getItem: () => { throw new Error('quota'); } }, warn);
    if (m.seeds !== 0) { bad++; fail('storage: throwing getItem crashed the load'); }
    // bounds on load (§4.11): negatives clamp to 0, over-cap clamps to cap,
    // unknown keys drop, fractional values floor
    m = loadMeta(memStore(JSON.stringify({
      schema: META_SCHEMA_VERSION,
      seeds: -50,
      upgrades: { purse: 99, scout: 7, roots: 1.9, bogus: 5 },
      best: { wave: -3, coins: NaN },
      runs: -1,
    })), warn);
    if (m.seeds !== 0) { bad++; fail('storage: negative seeds did not clamp to 0'); }
    if (m.upgrades.purse !== 3) { bad++; fail('storage: purse 99 did not clamp to cap 3'); }
    if (m.upgrades.scout !== 1) { bad++; fail('storage: scout 7 did not clamp to cap 1'); }
    if (m.upgrades.roots !== 1) { bad++; fail('storage: roots 1.9 did not floor to 1'); }
    if ('bogus' in m.upgrades) { bad++; fail('storage: unknown upgrade key survived'); }
    if (m.best.wave !== 0 || m.best.coins !== 0 || m.runs !== 0) { bad++; fail('storage: negative best/runs did not clamp'); }
    // round-trip: save → load is identical, and the persisted shape is §4.11
    const st = memStore();
    m = defaultMeta();
    m.seeds = 420; m.upgrades.purse = 2; m.upgrades.scout = 1; m.best = { wave: 7, coins: 900 }; m.runs = 3;
    if (!saveMeta(st, m)) { bad++; fail('storage: saveMeta reported failure on a healthy store'); }
    const back = loadMeta(st, warn);
    if (JSON.stringify(back) !== JSON.stringify(m)) { bad++; fail('storage: round-trip changed the state'); }
    const persisted = JSON.parse(st.map.get(META_STORAGE_KEY));
    const keys = Object.keys(persisted).sort().join(',');
    if (keys !== 'best,runs,schema,seeds,upgrades') { bad++; fail(`storage: persisted keys [${keys}] ≠ §4.11 shape`); }
    if (persisted.schema !== META_SCHEMA_VERSION) { bad++; fail('storage: persisted schema version wrong'); }
    // run state is NEVER persisted (§4.11): no hp/wave/coins fields
    for (const runKey of ['hp', 'coins', 'wave', 'day', 'towers']) {
      if (runKey in persisted || (persisted.upgrades && runKey in persisted.upgrades)) {
        bad++; fail(`storage: run state "${runKey}" leaked into the persisted meta`);
      }
    }
    // write failure warns, never throws
    warns.length = 0;
    const wrote = saveMeta({ setItem: () => { throw new Error('quota'); } }, defaultMeta(), warn);
    if (wrote !== false || warns.length === 0) { bad++; fail('storage: write failure did not warn-and-false'); }
    if (bad === 0) ok('storage: §4.11 contract — corrupt/mismatched/throwing storage falls back to defaults + warn; bounds on load; round-trip exact; run state never persisted');
  }

  // -- [9h] endRun: Seeds bank, best record, run counter --------------------
  {
    let m = defaultMeta();
    m.seeds = 100;
    const r = endRun(m, { wavesSurvived: 6, coinsEarned: 900 });
    if (r.seeds !== 69) { bad++; fail(`endRun: wave-6 run earned ${r.seeds} Seeds, §1.12 says 69`); }
    if (m.seeds !== 169) { bad++; fail(`endRun: balance ${m.seeds} ≠ 100 + 69`); }
    if (m.runs !== 1 || m.best.wave !== 6 || m.best.coins !== 900) { bad++; fail('endRun: best/runs did not update'); }
    // a worse run never lowers the record
    endRun(m, { wavesSurvived: 2, coinsEarned: 100 });
    if (m.best.wave !== 6 || m.best.coins !== 900 || m.runs !== 2) { bad++; fail('endRun: best record regressed on a worse run'); }
    if (m.seeds !== 169 + 21) { bad++; fail('endRun: second run Seeds wrong (2×10 + 100//100 = 21)'); }
    if (bad === 0) ok('endRun: Seeds = waves×10 + coins//100 banked, best record monotonic, run counter ticks');
  }

  // -- [9i] UI contract: the homestead/pause/run-end wiring exists ----------
  {
    const main = readFileSync(join(ROOT, 'src/main.js'), 'utf8');
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const need = [
      [/'\.\/economy\/meta\.js'/, 'main.js imports economy/meta.js'],
      [/loadMeta\(/, 'main.js loads meta from storage'],
      [/saveMeta\(/, 'main.js persists meta'],
      [/endRun\(/, 'main.js banks the run at its end'],
      [/startingCoins\(/, 'main.js applies the purse to the starting ledger'],
      [/towerCostMul\(/, 'main.js applies Green Thumb to tower costs'],
      [/duskLengthS\(/, 'main.js applies Bell Ringer to the dusk window'],
      [/dawnRegenHp\(/, 'main.js applies Deep Roots at dawn'],
      [/scoutShimmer\(/, 'main.js applies Scout\'s Eyes to phantom visibility'],
      [/restartRun|newRun|startNewRun/, 'main.js exposes a run restart'],
    ];
    for (const [re, label] of need) {
      if (!re.test(main)) { bad++; fail(`UI contract: ${label} — missing`); }
    }
    for (const id of ['pause', 'homestead', 'runover']) {
      if (!new RegExp(`id="${id}"`).test(html)) { bad++; fail(`UI contract: index.html has no #${id} overlay`); }
    }
    if (bad === 0) ok('UI contract: meta wired into main.js (load/save/bank/effects/restart) + pause/homestead/run-end overlays in index.html');
  }

  check(bad === 0, bad === 0 ? 'G9 [9] meta GREEN (catalog §1.12, formula §1.11, caps D6, storage §4.11)' : `meta: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [10] Economy ratio band (D30, §4.1/§4.2) — the §4.2 checkpoint table's
//      derived rows recompute from the constants, every ratio stays inside
//      the published band, and the §4.1 band row matches RATIO_BAND_MIN/MAX.
//      Model: reqDPS(n) = waveEHP(n) / CLEAR_T_S (the EHP law is unchanged —
//      D30 moved coins, not HP); availDPS(n) = cumCoins(n) × DPS_PER_COIN ×
//      COVERAGE; ratio = availDPS/reqDPS. cumCoins is the published model
//      input (D30: ×1.2 on every coin source, integer-rounded at source);
//      D40: START_COINS 200 is NOT a term of this model — the start surplus
//      rides on top of the baseline (branch 2, the D39 forage verdict reused).
//      Integer cells round half-up-ish via Math.round, ratios to 2 decimals —
//      the published table's own convention (verified against the pre-D30
//      rows: 5.61 = round2(140 × 0.1283…/3.2), etc.).
// ---------------------------------------------------------------------------
{
  let bad = 0;
  const bBad = (msg) => { bad++; fail(msg); };
  const spec = readFileSync(join(ROOT, 'SPEC.html'), 'utf8');

  // §4.1 band row ↔ RATIO_BAND_MIN/MAX.
  {
    const m = spec.match(/Economy ratio band<\/td><td>[^<]*<strong>\[([\d.]+), ([\d.]+)\]<\/strong>/);
    if (!m) bBad('§4.1 parse: "Economy ratio band" row not found');
    else if (+m[1] !== RATIO_BAND_MIN || +m[2] !== RATIO_BAND_MAX) {
      bBad(`§4.1 doc↔code drift: ratio band [${m[1]}, ${m[2]}] ≠ constants [${RATIO_BAND_MIN}, ${RATIO_BAND_MAX}]`);
    } else ok(`§4.1 doc↔code: ratio band [${m[1]}, ${m[2]}] == RATIO_BAND_MIN/MAX (D30: 6.0 → 6.8)`);
  }

  // §4.2 checkpoint table: derived rows recompute + band assertion.
  const i = spec.indexOf('<p><strong>Economy checkpoints</strong>');
  const j = spec.indexOf('<h2 id="towertable">');
  if (i < 0 || j < 0 || j <= i) {
    bBad('SPEC.html: §4.2 economy checkpoint block not found');
  } else {
    const block = spec.slice(i, j);
    const cellsOf = (label) => {
      const m = block.match(new RegExp(`<tr><td>${label}</td>([\\s\\S]*?)</tr>`));
      if (!m) return null;
      return [...m[1].matchAll(/<td>([\s\S]*?)<\/td>/g)]
        .map((c) => c[1].replace(/<[^>]+>/g, '').trim());
    };
    const waveM = block.match(/<tr><th>wave<\/th>([\s\S]*?)<\/tr>/);
    const waves = waveM ? [...waveM[1].matchAll(/<th>(\d+)<\/th>/g)].map((m) => +m[1]) : [];
    const rows = {
      cumCoins: cellsOf('cumCoins'),
      reqDPS: cellsOf('reqDPS'),
      availDPS: cellsOf('availDPS'),
      ratio: cellsOf('ratio'),
    };
    if (!waves.length || Object.values(rows).some((r) => !r || r.length !== waves.length)) {
      bBad('§4.2 checkpoint table: wave header or cumCoins/reqDPS/availDPS/ratio rows not parseable');
    } else {
      const intOf = (s) => Number.parseInt(s.replace(/[^\d]/g, ''), 10); // '1 639' → 1639
      const r2 = (x) => Math.round(x * 100) / 100;
      let minR = Infinity; let maxR = -Infinity; let minW = 0; let maxW = 0;
      let cellBad = 0;
      for (let k = 0; k < waves.length; k++) {
        const n = waves[k];
        const cum = intOf(rows.cumCoins[k]);
        const reqExact = waveEHP(n) / CLEAR_T_S;
        const availExact = cum * DPS_PER_COIN * COVERAGE;
        const ratioExact = availExact / reqExact;
        if (intOf(rows.reqDPS[k]) !== Math.round(reqExact)) {
          cellBad++; bBad(`§4.2 wave ${n}: reqDPS cell ${rows.reqDPS[k]} ≠ round(${waveEHP(n)}/${CLEAR_T_S}) = ${Math.round(reqExact)}`);
        }
        if (intOf(rows.availDPS[k]) !== Math.round(availExact)) {
          cellBad++; bBad(`§4.2 wave ${n}: availDPS cell ${rows.availDPS[k]} ≠ round(${cum} × 44/120 × ${COVERAGE}) = ${Math.round(availExact)}`);
        }
        if (Math.abs(Number.parseFloat(rows.ratio[k]) - r2(ratioExact)) > 1e-9) {
          cellBad++; bBad(`§4.2 wave ${n}: ratio cell ${rows.ratio[k]} ≠ ${r2(ratioExact).toFixed(2)} (recompute)`);
        }
        if (!(ratioExact >= RATIO_BAND_MIN && ratioExact <= RATIO_BAND_MAX)) {
          bBad(`§4.2 wave ${n}: ratio ${ratioExact.toFixed(2)} outside [${RATIO_BAND_MIN}, ${RATIO_BAND_MAX}]`);
        }
        if (ratioExact < minR) { minR = ratioExact; minW = n; }
        if (ratioExact > maxR) { maxR = ratioExact; maxW = n; }
      }
      if (cellBad === 0 && bad === 0) {
        ok(`§4.2 economy checkpoints: ${waves.length} waves recompute from constants (reqDPS = EHP/${CLEAR_T_S}, availDPS = cumCoins × 44/120 × ${COVERAGE}) — ratios [min ${minR.toFixed(2)} @ wave ${minW}, max ${maxR.toFixed(2)} @ wave ${maxW}] all inside [${RATIO_BAND_MIN}, ${RATIO_BAND_MAX}] (D30 band)`);
      }
    }
  }
  check(bad === 0, bad === 0 ? 'G9 [10] economy ratio band GREEN' : `ratio band: ${bad} violation(s)`);
}

// ---------------------------------------------------------------------------
// [11] D64/D65 (V3-D) — the pickaxe cluster's ledger law. Tree felling credits
//      TREE_FELL_COINS exactly ONCE per tree (G9 conservation: the credit lands
//      through builder.credit, so the replay invariant holds); mining ground
//      and placing/recovering building cubes move NO coins at all.
// ---------------------------------------------------------------------------
{
  const { TREE_FELL_HITS, TREE_FELL_COINS, VOXEL_BREAK_HITS } = await import('../../src/constants.js');
  const bad = [];
  const grid = island.grid;
  // A land tile that is not path/water/spawn (a tree/surface fixture).
  let tile = null;
  for (let z = 30; z < grid - 1 && !tile; z++) {
    for (let x = 1; x < grid - 1; x++) {
      if (!island.isPath(x, z) && !island.isWater(x, z) && !island.isSpawnZone(x, z) && island.heightAt(x, z) >= 2) {
        tile = [x, z];
        break;
      }
    }
  }
  const start = 1000;
  const builder = createBuilder({ island, coins: start });
  const cubes = createCubeStore();
  const tree = new Set([`${tile[0]},${tile[1]}`]);
  const pick = createPickaxe({
    island,
    cubes,
    propAt: (x, z) => tree.has(`${x},${z}`),
    fellTree: (x, z) => (tree.delete(`${x},${z}`) ? { ok: true, kind: 'fixture' } : { ok: false, reason: 'no_tree' }),
    removeVoxel: (x, y, z) => island.removeVoxel(x, y, z),
    credit: (n, kind) => builder.credit(n, kind),
  });
  const surf = island.surfaceY(tile[0], tile[1]);
  const treeRay = [
    { x: tile[0] + 0.5 - 2.0, y: surf + 0.6, z: tile[1] + 0.5 }, // origin
    { x: 1, y: 0, z: 0 }, // dir
  ];
  let felled = null;
  let hits = 0;
  for (let i = 0; i < TREE_FELL_HITS; i++) {
    const r = pick.swing({ origin: treeRay[0], dir: treeRay[1] });
    if (r.kind === 'tree') hits = r.hits;
    if (r.fell) break;
  }
  felled = pick.events().filter((e) => e.kind === 'fell');
  if (hits !== TREE_FELL_HITS) bad.push(`felling: hit count ${hits} ≠ ${TREE_FELL_HITS}`);
  if (felled.length !== 1) bad.push(`felling: ${felled.length} fell events (want 1)`);
  if (builder.coins !== start + TREE_FELL_COINS) bad.push(`felling: coins ${builder.coins} ≠ ${start} + ${TREE_FELL_COINS}`);
  // Swing 10 more times on the (now empty) tile: the tree is gone, so no
  // second credit is possible — one-time per tree.
  for (let i = 0; i < 10; i++) pick.swing({ origin: treeRay[0], dir: treeRay[1] });
  if (builder.coins !== start + TREE_FELL_COINS) {
    bad.push(`felling: repeat swings credited again (coins ${builder.coins})`);
  }
  if (builder.ledgerLog().filter((e) => e.kind === 'credit:tree').length !== 1) {
    bad.push('felling: ledger carries more than one credit:tree entry');
  }
  // D65: mining ground moves no coins; the cube lands in the inventory.
  const coinsAfterFell = builder.coins;
  const downOrigin = { x: tile[0] + 0.5, y: island.surfaceY(tile[0], tile[1]) + 2.0, z: tile[1] + 0.5 };
  let broke = null;
  for (let i = 0; i < VOXEL_BREAK_HITS; i++) {
    broke = pick.swing({ origin: downOrigin, dir: { x: 0, y: -1, z: 0 } });
  }
  if (!(broke && broke.kind === 'voxel' && broke.broke)) bad.push('mining: 3 swings did not break a ground voxel');
  if (pick.inventory !== 1) bad.push(`mining: inventory ${pick.inventory} ≠ 1`);
  if (builder.coins !== coinsAfterFell) bad.push(`mining: coins moved (${builder.coins} ≠ ${coinsAfterFell})`);
  // D66: placing the cube moves no coins and decrements the inventory.
  const s2 = island.surfaceY(tile[0], tile[1]);
  const placed = pick.placeCube(tile[0], s2, tile[1]);
  if (!placed.ok) bad.push(`placement: cube refused (${placed.reason})`);
  if (pick.inventory !== 0) bad.push(`placement: inventory ${pick.inventory} ≠ 0 after placing`);
  if (builder.coins !== coinsAfterFell) bad.push(`placement: coins moved (${builder.coins} ≠ ${coinsAfterFell})`);
  // Conservation replay across everything the cluster did.
  const sumC = builder.ledgerLog().filter((e) => e.kind.startsWith('credit')).reduce((a, e) => a + e.amount, 0);
  const sumD = builder.ledgerLog().filter((e) => e.kind.startsWith('debit')).reduce((a, e) => a + e.amount, 0);
  if (start + sumC - sumD !== builder.coins) bad.push(`conservation: start+Σcredits−Σdebits ${start + sumC - sumD} ≠ coins ${builder.coins}`);
  if (bad.length > 0) {
    fail(`[11] pickaxe ledger: ${bad.join(' | ')}`);
  } else {
    ok(
      `[11] D64/D65 ledger: 5 hits fell the tree (+${TREE_FELL_COINS} exactly once, one credit:tree entry; 10 repeat swings pay nothing), ` +
        `3 hits break a ground voxel (inventory +1, zero coins), placement consumes the cube (zero coins) — conservation holds (${builder.coins} coins)`,
    );
  }
  check(bad.length === 0, bad.length === 0 ? 'G9 [11] pickaxe cluster GREEN' : `pickaxe cluster: ${bad.length} violation(s)`);
}

// ---------------------------------------------------------------------------
console.log('');
if (failures === 0) {
  console.log('G9: GREEN — ledger conservation (20 days), paid-ammo caps (D15), day-income band 599–1066 (D39), buff dusk expiry, rock law, determinism + daily-random loot, dawn income, ratio band [1.2, 6.8], meta (§1.11/§1.12/§4.11)');
  process.exit(0);
} else {
  console.log(`G9: RED (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(1);
}