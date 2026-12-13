// GERANIUM — the meta layer (SPEC §1.11, §1.12, §4.11, D6/D21; P8).
//
// Three-free: G9 gates the exact code main.js runs. The meta layer owns
// everything that survives a run:
//   - Seeds — the meta currency, earned at run end = waves×10 + coins//100
//     (§1.11/§1.12). The formula is the director's seedsAtDawn hook
//     (enemies/waves.js) re-exported here — ONE implementation, no drift.
//   - the homestead catalog (§1.12, adopted D21): capabilities and
//     conveniences, linear costs, hard level caps (D6).
//   - the localStorage schema (§4.11, key geranium.meta.v1): parse failure
//     or schema mismatch → defaults + console.warn, NEVER a crash (G9).
//     Run state is never persisted — runs are ephemeral; only meta survives.
//
// Storage is injected ({ getItem, setItem } — localStorage satisfies it) so
// the gates drive corrupt-storage fallbacks in plain Node.

import {
  META_STORAGE_KEY,
  META_SCHEMA_VERSION,
  META_UPGRADES,
  META_ORDER,
  START_COINS,
  DUSK_LENGTH_S,
} from '../constants.js';
import { seedsAtDawn } from '../enemies/waves.js';

/** §1.11/§1.12 Seeds formula — the director's dawn hook, single home. */
export const seedsFormula = seedsAtDawn;

/** The §4.11 default state — fresh profile, or the corruption fallback. */
export function defaultMeta() {
  return {
    schema: META_SCHEMA_VERSION,
    seeds: 0,
    upgrades: { purse: 0, roots: 0, hands: 0, thumb: 0, bell: 0, scout: 0 },
    best: { wave: 0, coins: 0 },
    runs: 0,
  };
}

/**
 * Sanitize anything read from storage into a valid §4.11 state.
 * Bounds are enforced HERE and on purchase (§4.11): caps purse 3, roots 2,
 * hands 2, thumb 2, bell 2, scout 1. Non-finite/negative values clamp to 0,
 * over-cap values clamp to the cap, unknown keys drop.
 */
export function sanitizeMeta(raw) {
  const out = defaultMeta();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (Number.isFinite(raw.seeds) && raw.seeds > 0) {
    out.seeds = Math.floor(raw.seeds);
  }
  const up = raw.upgrades;
  if (up && typeof up === 'object') {
    for (const id of META_ORDER) {
      const v = up[id];
      if (Number.isFinite(v) && v > 0) {
        out.upgrades[id] = Math.min(META_UPGRADES[id].cap, Math.floor(v));
      }
    }
  }
  const best = raw.best;
  if (best && typeof best === 'object') {
    if (Number.isFinite(best.wave) && best.wave > 0) out.best.wave = Math.floor(best.wave);
    if (Number.isFinite(best.coins) && best.coins > 0) out.best.coins = Math.floor(best.coins);
  }
  if (Number.isFinite(raw.runs) && raw.runs > 0) out.runs = Math.floor(raw.runs);
  return out;
}

/**
 * Load the meta state from injected storage (§4.11). Parse failure, schema
 * mismatch or a non-object payload → defaults + console.warn, never a throw
 * (G9 corrupt-storage law). A valid state is returned sanitized (bounds on
 * load, §4.11).
 */
export function loadMeta(storage, warn = console.warn) {
  let text = null;
  try {
    text = storage ? storage.getItem(META_STORAGE_KEY) : null;
  } catch (e) {
    warn(`meta: storage read failed (${e.message}) — using defaults`);
    return defaultMeta();
  }
  if (text == null) return defaultMeta(); // first run: no key yet
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    warn(`meta: ${META_STORAGE_KEY} is corrupt (${e.message}) — using defaults`);
    return defaultMeta();
  }
  if (!raw || typeof raw !== 'object' || raw.schema !== META_SCHEMA_VERSION) {
    warn(`meta: ${META_STORAGE_KEY} schema mismatch (got ${raw && raw.schema}, want ${META_SCHEMA_VERSION}) — using defaults`);
    return defaultMeta();
  }
  return sanitizeMeta(raw);
}

/** Persist the state (§4.11 shape, exactly). Write failures warn, never throw. */
export function saveMeta(storage, state, warn = console.warn) {
  try {
    storage.setItem(META_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    warn(`meta: storage write failed (${e.message}) — progress lives in this session only`);
    return false;
  }
}

/** The Seeds price of the NEXT level of `id`, or null when maxed. */
export function nextCost(state, id) {
  const u = META_UPGRADES[id];
  if (!u) return null;
  const level = state.upgrades[id] ?? 0;
  if (level >= u.cap) return null;
  return u.costs[level];
}

/**
 * Buy one level of a homestead upgrade (§1.12). Mutates `state` on success
 * and returns { ok, reason?, cost?, level? }; a refusal moves nothing
 * (atomicity — the G9 ledger style, Seeds side).
 */
export function buyUpgrade(state, id) {
  const u = META_UPGRADES[id];
  if (!u) return { ok: false, reason: 'unknown_upgrade' };
  const level = state.upgrades[id] ?? 0;
  if (level >= u.cap) return { ok: false, reason: 'maxed', level };
  const cost = u.costs[level];
  if (state.seeds < cost) return { ok: false, reason: 'insufficient_seeds', cost, level };
  state.seeds -= cost;
  state.upgrades[id] = level + 1;
  return { ok: true, cost, level: level + 1 };
}

/**
 * Bank a finished run (§1.11/§1.12): Seeds = waves×10 + coins//100 land on
 * the balance, the best record and the run counter update. Mutates `state`;
 * the caller persists. `coinsEarned` is the run's TOTAL credits (foraging +
 * bounties + dawn — §1.11 "coins_earned"), not the leftover balance.
 */
export function endRun(state, { wavesSurvived = 0, coinsEarned = 0 } = {}) {
  const earned = seedsFormula(wavesSurvived, coinsEarned);
  state.seeds += earned;
  state.runs += 1;
  if (wavesSurvived > state.best.wave) state.best.wave = wavesSurvived;
  if (coinsEarned > state.best.coins) state.best.coins = coinsEarned;
  return { seeds: earned, total: state.seeds, best: { ...state.best }, runs: state.runs };
}

// --- effect laws (§1.12 "Effect per level") ---------------------------------
// Every effect reads the persisted state at the moment it applies: purse and
// thumb at run start (the builder is built then), roots at every dawn, bell
// at run start (the day cycle is built then), scout live (the visibility rule
// reads it per frame). Hands speeds the build stamp — the multiplier is
// published here; the stamp animation it drives is the render phase's.

/** §1.11 starting coins: 200 + 100/level (purse; D40 base 50 → 200). */
export function startingCoins(state) {
  return START_COINS + META_UPGRADES.purse.perLevel * (state.upgrades.purse ?? 0);
}

/** §1.12 Deep Roots: cottage self-repairs +5 HP/level at every dawn. */
export function dawnRegenHp(state) {
  return META_UPGRADES.roots.perLevel * (state.upgrades.roots ?? 0);
}

/** §1.12 Quick Hands: placement 25 % / 50 % faster → speed multiplier. */
export function buildSpeedMul(state) {
  return 1 + META_UPGRADES.hands.perLevel * (state.upgrades.hands ?? 0);
}

/** §1.12 Green Thumb: towers cost 5 % / 10 % less → cost multiplier. */
export function towerCostMul(state) {
  return 1 - META_UPGRADES.thumb.perLevel * (state.upgrades.thumb ?? 0);
}

/** §1.12 Bell Ringer: dusk 60 s → 75 s / 90 s. */
export function duskLengthS(state) {
  return DUSK_LENGTH_S + META_UPGRADES.bell.perLevel * (state.upgrades.bell ?? 0);
}

/** §1.12 Scout's Eyes: Phantoms shimmer faintly even unlit (cap 1). */
export function scoutShimmer(state) {
  return (state.upgrades.scout ?? 0) >= 1;
}