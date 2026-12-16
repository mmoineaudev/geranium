// GERANIUM — the five weapons core (SPEC §1.7, §4.4, D10/D15; P7).
//
// Three-free: G8 gates the exact code main.js runs (and the P7 browser smoke
// drives the same core through the view layer). Owns:
//   - the loadout: owned weapons, the current weapon, per-weapon
//     { level, mag, reserve } (§4.4 stats; upgrades +50 % dmg per level —
//     D57, cottage only — the shop lands levels through setLevel)
//   - firing: rate gating, spread cones (Chatter 6°, Thumper 10° — golden-angle
//     sampling inside the published cone, deterministic, no RNG), hit-scan
//     against enemy hitboxes (§4.4 amber hitbox laws in constants.js),
//     terrain march for ground impacts
//   - the §4.4 signature mechanics: Thumper 8-pellet + 4 m knockback (shoves
//     enemies back along the corridor — "off ledges"; ONE shove per enemy per
//     trigger pull, deferred until every pellet has raycast the pre-knockback
//     field), Longlook pierce 2 + ×2 headshot band (the top 30 % of the
//     hitbox — the §4.9 trim band), Geranium 120 direct + 60 splash r3 +
//     SELF-KNOCKBACK inside 3 m
//   - D10: the Geranium blast is a shove, never damage — there is no player
//     damage path anywhere in this module; the self-knock event carries a
//     direction + distance and NOTHING else (G8 asserts the shape)
//   - ammo (D15): magazines, reloads drawing from reserves, reserve caps,
//     Pip's infinite reserve (§1.7)
//
// Every shot leaves through onEvent as a §4.9-style visual descriptor (the
// player FX pool consumes the same way towers/combat.js feeds towers/fx.js):
// no damage without a visible event.
//
// Conventions: dir is a unit vector {x,y,z}; origin is the shooter's eye;
// enemies are the director's plain objects (x/z/dist/lateral/hp/dead/boss);
// knockback adjusts e.dist and re-derives x/z through the corridor hook so
// the shove lands on screen the same tick.

import {
  WEAPONS,
  WEAPON_ORDER,
  WEAPON_HITBOX,
  UPG_DMG_PER_LEVEL,
} from '../constants.js';
import { damageEnemy } from '../enemies/types.js';

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = 2.399963229728653; // rad — deterministic cone sampling
const TERRAIN_STEP_M = 0.25; // terrain march resolution (ground impacts)

function norm3(v) {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function cross3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/** Rodrigues rotation of `dir` by `th` rad around unit axis `axis`. */
function rotateAxis(dir, axis, th) {
  const c = Math.cos(th);
  const s = Math.sin(th);
  const k = cross3(axis, dir);
  const kd = axis.x * dir.x + axis.y * dir.y + axis.z * dir.z;
  return {
    x: dir.x * c + k.x * s + axis.x * kd * (1 - c),
    y: dir.y * c + k.y * s + axis.y * kd * (1 - c),
    z: dir.z * c + k.z * s + axis.z * kd * (1 - c),
  };
}

/**
 * Pellet directions for one trigger pull. n = 1 or cone 0° → the aim itself.
 * Otherwise the pellets tile the published cone (full angle, degrees) on an
 * area-uniform golden-angle spiral — deterministic, order-stable, and the
 * first pellet sits closest to the aim (the gate measures the cone half-angle).
 */
export function samplePellets(dir, n, coneDeg) {
  if (n <= 1 || coneDeg <= 0) return [dir];
  const d = norm3(dir);
  const ref = Math.abs(d.y) < 0.99 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const right = norm3(cross3(d, ref));
  const up = norm3(cross3(right, d));
  const half = ((coneDeg / 2) * Math.PI) / 180;
  const out = [];
  for (let i = 0; i < n; i++) {
    const frac = Math.sqrt((i + 0.5) / n); // area-uniform inside the cone disk
    const axis = {
      x: right.x * Math.cos(i * GOLDEN_ANGLE) + up.x * Math.sin(i * GOLDEN_ANGLE),
      y: right.y * Math.cos(i * GOLDEN_ANGLE) + up.y * Math.sin(i * GOLDEN_ANGLE),
      z: right.z * Math.cos(i * GOLDEN_ANGLE) + up.z * Math.sin(i * GOLDEN_ANGLE),
    };
    out.push(rotateAxis(d, norm3(axis), half * frac));
  }
  return out;
}

/**
 * Ray vs enemy cylinder hitbox. Returns { t, x, y, z, headshot } for the
 * first intersection whose y lands inside the hitbox, or null. The headshot
 * band is the top headBandFrac of the box (§4.4 amber law = the §4.9 trim).
 */
export function rayHitEnemy(origin, dir, e, surfaceY, maxT) {
  const hb = WEAPON_HITBOX;
  const r = e.boss ? hb.bossR : hb.regularR;
  const h = e.boss ? hb.bossH : hb.regularH;
  const feetY = surfaceY ? surfaceY(Math.floor(e.x), Math.floor(e.z)) : 0;
  const fx = origin.x - e.x;
  const fz = origin.z - e.z;
  const a = dir.x * dir.x + dir.z * dir.z;
  if (a < 1e-12) return null; // straight-down/up rays miss vertical cylinders
  const b = 2 * (fx * dir.x + fz * dir.z);
  const c = fx * fx + fz * fz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t0 = (-b - sq) / (2 * a);
  let t1 = (-b + sq) / (2 * a);
  if (t1 < 0 || t0 > maxT) return null;
  t0 = Math.max(0, t0);
  t1 = Math.min(maxT, t1);
  const y0 = origin.y + dir.y * t0;
  const y1 = origin.y + dir.y * t1;
  const yLo = feetY;
  const yHi = feetY + h;
  if (Math.max(y0, y1) < yLo || Math.min(y0, y1) > yHi) return null; // over/under
  // Entry t where the ray's y first lands inside the band.
  let tHit;
  if (y0 >= yLo && y0 <= yHi) tHit = t0;
  else if (y1 >= yLo && y1 <= yHi) tHit = t1;
  else {
    const bnd = y0 < yLo ? yLo : yHi;
    const tB = (bnd - origin.y) / (dir.y || 1e-12);
    tHit = Math.max(t0, Math.min(t1, tB));
  }
  const y = origin.y + dir.y * tHit;
  return {
    t: tHit,
    x: origin.x + dir.x * tHit,
    y,
    z: origin.z + dir.z * tHit,
    headshot: y >= yHi - h * hb.headBandFrac,
  };
}

/**
 * Terrain march: first t where the ray dips to/below the walker surface.
 * Returns { t, x, y, z } or null (ray stays above the island the whole way).
 */
export function rayHitTerrain(origin, dir, terrainY, maxT) {
  if (!terrainY) return null;
  const steps = Math.ceil(maxT / TERRAIN_STEP_M);
  let prevAbove = true;
  for (let i = 1; i <= steps; i++) {
    const t = (i * maxT) / steps;
    const x = origin.x + dir.x * t;
    const y = origin.y + dir.y * t;
    const z = origin.z + dir.z * t;
    const sy = terrainY(Math.floor(x), Math.floor(z));
    const above = y > sy;
    if (!above && prevAbove) {
      // Bisect one step for a surface-tight impact point.
      let lo = t - maxT / steps;
      let hi = t;
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) / 2;
        const my = origin.y + dir.y * mid;
        const msy = terrainY(
          Math.floor(origin.x + dir.x * mid),
          Math.floor(origin.z + dir.z * mid),
        );
        if (my > msy) lo = mid;
        else hi = mid;
      }
      const tf = (lo + hi) / 2;
      return {
        t: tf,
        x: origin.x + dir.x * tf,
        y: origin.y + dir.y * tf,
        z: origin.z + dir.z * tf,
      };
    }
    prevAbove = above;
  }
  return null;
}

/**
 * Create the weapons core.
 * opts:
 *   onEvent(ev)   — one visual descriptor per trigger pull (FX pool)
 *   terrainY(x,z) — walker surface (island.surfaceY); null = flat y = 0
 *   corridor      — { positionAt(dist) } — knockback re-derives x/z (optional)
 *   dmgMul        — run-scoped damage multiplier (default 1 — byte-identical;
 *                   the Golden Geranium legendary lands it at 2, D58/§4.12:
 *                   ×2 on owned weapons' damage, MULTIPLICATIVE with the D57
 *                   upgrade law — G13 [13f])
 */
export function createWeaponCore({ onEvent = null, terrainY = null, corridor = null, dmgMul = 1 } = {}) {
  // D64 (V3-D): the pickaxe is the SIXTH owned slot and it is a TOOL — owned
  // from the first frame with no purchase price and no ammo ("player should
  // have a pickaxe as additional weapon"). Pip stays the starting weapon; Q
  // cycles to the pickaxe like any other owned slot (G5 [9] proves all six).
  const owned = new Set(['pip', 'pickaxe']);
  let current = 'pip';
  let dmgMulV = Number.isFinite(dmgMul) && dmgMul > 0 ? dmgMul : 1; // D58: Golden Geranium
  const loadout = new Map(); // weaponId → { level, mag, reserve }
  for (const id of WEAPON_ORDER) {
    const w = WEAPONS[id];
    loadout.set(id, { level: 1, mag: w.mag, reserve: w.reserveCap });
  }
  let cooldown = 0; // trigger-rate gate (s)
  let reloadT = 0; // seconds left of the current reload
  let reloadTotal = 0;
  let reloadSpeedMul = 1; // Fast Hands buff (§4.7: +15 % reload speed)
  let clock = 0;

  function stateOf(id) {
    return loadout.get(id) ?? null;
  }

  /** Effective per-projectile damage at the weapon's level (§4.4 upgrade law).
   *  D58 (Golden Geranium): the run-scoped ×2 reads here — the one chokepoint
   *  every direct hit passes — MULTIPLICATIVE with the D57 upgrade law
   *  (base × (1 + 0.5·(L−1)) × mul; G13 [13f]). Default 1 is byte-identical. */
  function dmgOf(id) {
    const w = WEAPONS[id];
    const s = loadout.get(id);
    return w.dmg * (1 + UPG_DMG_PER_LEVEL * (s.level - 1)) * dmgMulV;
  }

  /** D58 (Golden Geranium): set the run-scoped damage multiplier on discovery. */
  function setDamageMul(m) {
    dmgMulV = Number.isFinite(m) && m > 0 ? m : 1;
  }

  function knockEnemy(e, m) {
    // §1.7: knockback shoves the enemy back along its corridor arc — the
    // "shove off ledges" mechanic. dist clamps at the gate (0); x/z re-derive
    // through the corridor hook so the shove lands the same tick.
    e.dist = Math.max(0, (e.dist ?? 0) - m);
    if (corridor && typeof corridor.positionAt === 'function') {
      const p = corridor.positionAt(e.dist);
      const nx = -p.dirZ;
      const nz = p.dirX;
      const lat = e.lateral ?? 0;
      e.x = p.x + nx * lat;
      e.z = p.z + nz * lat;
    }
  }

  /**
   * One trigger pull. Gated by the rate cooldown, the magazine and the reload
   * state; an empty magazine auto-starts a reload (§1.2 R also reloads).
   * @returns {{ok: true, event} | {ok: false, reason, autoReload?}}
   */
  function fire({ origin, dir, enemies }) {
    if (reloadT > 0) return { ok: false, reason: 'reloading' };
    if (cooldown > 1e-6) return { ok: false, reason: 'cooldown' };
    const w = WEAPONS[current];
    const s = loadout.get(current);
    if (s.mag <= 0) {
      const started = startReload();
      return { ok: false, reason: 'empty', autoReload: started };
    }
    s.mag -= 1;
    cooldown = 1 / w.rate;
    // D64 (V3-D): the pickaxe is a TOOL — one swing resolves a melee hit on
    // an enemy inside the reach (S1 flagged default: PICKAXE_DMG damage; veto
    // ⇒ dmg 0 and the swing still lands, so the world target law is intact).
    // World targets (trees / ground voxels / placed cubes) are the pickaxe
    // core's business (player/pickaxe.js) — the core only owns the enemy law.
    if (w.tool) {
      const event = toolSwing({ origin, dir, enemies });
      return { ok: true, event };
    }

    const dmgBase = dmgOf(current);
    const range = WEAPON_HITBOX.rangeM;
    const pellets = samplePellets(dir, w.pellets, w.spreadDeg);
    const maxHits = w.pierce != null ? 1 + w.pierce : 1; // <amber> first + 2 pierces
    const pelletEvents = [];
    const knockbacks = [];
    const knockSet = new Map(); // uid → enemy — one shove per trigger pull (§1.7)
    let directDamage = 0;
    let firstImpact = null; // Geranium rocket impact (enemy or terrain)

    for (const pd of pellets) {
      const d = norm3(pd);
      // Enemy hits along this ray, sorted by distance.
      const hits = [];
      for (const e of enemies) {
        if (!e || e.dead) continue;
        const h = rayHitEnemy(origin, d, e, terrainY, range);
        if (h) hits.push({ e, h });
      }
      hits.sort((p, q) => p.h.t - q.h.t);
      const terrain = rayHitTerrain(origin, d, terrainY, range);
      const terrainT = terrain ? terrain.t : Infinity;

      let end = { x: origin.x + d.x * range, y: origin.y + d.y * range, z: origin.z + d.z * range };
      let hitUid = null;
      let headshot = false;

      if (current === 'geranium') {
        // Rocket: nearest impact — enemy body or terrain. Direct dmg + splash.
        const first = hits.length > 0 && hits[0].h.t <= terrainT ? hits[0] : null;
        const impact = first ? first.h : terrain;
        if (impact) {
          end = { x: impact.x, y: impact.y, z: impact.z };
          firstImpact = impact;
          if (first) {
            const dmg = dmgBase * (first.h.headshot && w.headshotMul ? w.headshotMul : 1);
            directDamage += damageEnemy(first.e, dmg, origin, 'fps');
            hitUid = first.e.uid;
            headshot = first.h.headshot;
          }
        }
      } else {
        let taken = 0;
        for (const { e, h } of hits) {
          if (taken >= maxHits) break;
          if (h.t > terrainT) break; // terrain blocks the shot first
          taken++;
          const dmg = dmgBase * (h.headshot && w.headshotMul ? w.headshotMul : 1);
          directDamage += damageEnemy(e, dmg, origin, 'fps');
          if (w.knockbackM) {
            // Deferred: every pellet of one trigger pull raycasts against the
            // pre-knockback field (a shotgun blast lands at once — applying
            // the shove mid-loop would walk the target out of the remaining
            // pellets' path). One shove per enemy per pull, applied after.
            knockSet.set(e.uid, e);
          }
          if (taken === 1) {
            end = { x: h.x, y: h.y, z: h.z };
            hitUid = e.uid;
            headshot = h.headshot;
          }
        }
        if (taken === 0 && terrain) end = { x: terrain.x, y: terrain.y, z: terrain.z };
      }
      pelletEvents.push({ to: end, hitUid, headshot });
    }

    // Deferred knockback (§1.7): one 4 m shove per enemy hit by this pull —
    // not one per pellet (8 × 4 m would be a 32 m teleport, and the moving
    // target would dodge its own blast's remaining pellets).
    for (const e of knockSet.values()) {
      knockEnemy(e, w.knockbackM);
      knockbacks.push({ uid: e.uid, m: w.knockbackM });
    }

    // Geranium splash + self-knockback (§4.4 note, D10). Splash lands on a
    // real impact only (enemy or terrain); the self-knock is a SHOVE — the
    // event carries direction + distance and no damage field of any kind.
    let splash = null;
    let selfKnock = null;
    if (current === 'geranium' && firstImpact) {
      const sr = w.splashR;
      // D58: the splash reads the same run-scoped multiplier as dmgOf (§4.12:
      // ×2 on owned weapons' damage output — splash included).
      const sdmg = w.splashDmg * (1 + UPG_DMG_PER_LEVEL * (s.level - 1)) * dmgMulV;
      for (const e of enemies) {
        if (!e || e.dead) continue;
        if (Math.hypot(e.x - firstImpact.x, e.z - firstImpact.z) > sr) continue;
        damageEnemy(e, sdmg, origin, 'fps'); // splash: no facing, source = muzzle
      }
      splash = { at: { x: firstImpact.x, y: firstImpact.y, z: firstImpact.z }, r: sr, dmg: sdmg };
      const pdx = origin.x - firstImpact.x;
      const pdz = origin.z - firstImpact.z;
      const pd = Math.hypot(pdx, pdz);
      if (pd <= w.selfKnockR) {
        const inv = pd > 1e-6 ? 1 / pd : 0;
        selfKnock = {
          dirX: pd > 1e-6 ? pdx * inv : 0,
          dirZ: pd > 1e-6 ? pdz * inv : 0,
          m: w.selfKnockM,
        };
      }
    }

    const event = {
      kind: 'fps_shot',
      weapon: current,
      level: s.level,
      from: { x: origin.x, y: origin.y, z: origin.z },
      pellets: pelletEvents,
      knockbacks,
      splash,
      selfKnock, // D10: { dirX, dirZ, m } — never a damage field
      directDamage,
      t: clock,
    };
    if (onEvent) onEvent(event);
    return { ok: true, event };
  }

  /**
   * D64/S1: one TOOL swing (the pickaxe). A melee hit on the nearest enemy
   * inside the tool's reach along the aim ray — no spread, no pierce, no
   * knockback, no splash (a tool never shoves, D10 stays a Geranium law).
   * The event keeps the same shape as a shot so the FX layer and G8 read one
   * contract; `kind: 'fps_swing'` tells the renderer it is a swing.
   */
  function toolSwing({ origin, dir, enemies }) {
    const w = WEAPONS[current];
    const s = loadout.get(current);
    const d = norm3(dir);
    const reach = w.reachM ?? WEAPON_HITBOX.rangeM;
    const dmgBase = dmgOf(current);
    let best = null;
    for (const e of enemies) {
      if (!e || e.dead) continue;
      const h = rayHitEnemy(origin, d, e, terrainY, reach);
      if (h && (!best || h.t < best.h.t)) best = { e, h };
    }
    let directDamage = 0;
    let hitUid = null;
    let headshot = false;
    let end = {
      x: origin.x + d.x * reach,
      y: origin.y + d.y * reach,
      z: origin.z + d.z * reach,
    };
    if (best) {
      directDamage = damageEnemy(best.e, dmgBase, origin, 'fps');
      hitUid = best.e.uid;
      headshot = best.h.headshot;
      end = { x: best.h.x, y: best.h.y, z: best.h.z };
    }
    const event = {
      kind: 'fps_swing',
      weapon: current,
      level: s.level,
      from: { x: origin.x, y: origin.y, z: origin.z },
      aim: { origin: { ...origin }, dir: { x: d.x, y: d.y, z: d.z } },
      reach,
      to: end,
      // Kept for the shared FX/event contract (one pellet = the swing).
      pellets: [{ to: end, hitUid, headshot }],
      knockbacks: [],
      splash: null,
      selfKnock: null, // D10: a swing is never a blast
      directDamage,
      t: clock,
    };
    if (onEvent) onEvent(event);
    return event;
  }

  /** Begin a reload (draws from the reserve on completion). Fast Hands divides. */
  function startReload() {
    const w = WEAPONS[current];
    const s = loadout.get(current);
    if (reloadT > 0 || s.mag >= w.mag) return false;
    if (w.reserveCap !== Infinity && s.reserve <= 0) return false; // dry reserve
    reloadTotal = w.reloadS / reloadSpeedMul;
    reloadT = reloadTotal;
    return true;
  }

  function reload() {
    return { ok: startReload(), reloading: reloadT > 0 };
  }

  /** Advance rate/reload timers by dt sim-seconds. */
  function update(dt) {
    if (!(dt > 0)) return;
    clock += dt;
    if (cooldown > 0) cooldown = Math.max(0, cooldown - dt);
    if (reloadT > 0) {
      reloadT -= dt;
      if (reloadT <= 0) {
        reloadT = 0;
        const w = WEAPONS[current];
        const s = loadout.get(current);
        if (w.reserveCap === Infinity) {
          s.mag = w.mag; // Pip: infinite reserve (§1.7)
        } else {
          const need = w.mag - s.mag;
          const take = Math.min(need, s.reserve);
          s.mag += take;
          s.reserve -= take;
        }
      }
    }
  }

  /** Q / wheel (§1.2): cycle owned weapons; a reload in flight is lost. */
  function cycle(dir) {
    const list = WEAPON_ORDER.filter((id) => owned.has(id));
    if (list.length <= 1) return current;
    const i = list.indexOf(current);
    current = list[(i + (dir >= 0 ? 1 : list.length - 1)) % list.length];
    reloadT = 0; // switching drops the magazine in progress (§4.4 feel)
    return current;
  }

  function select(id) {
    if (!owned.has(id) || !WEAPONS[id]) return false;
    current = id;
    reloadT = 0;
    return true;
  }

  // --- shop / buff hooks (P7 cottage + §4.7) --------------------------------
  function own(id) {
    if (!WEAPONS[id]) return false;
    owned.add(id);
    return true;
  }

  function setLevel(id, level) {
    const s = loadout.get(id);
    if (!s) return false;
    s.level = Math.max(1, Math.min(3, level));
    return true;
  }

  /** Resupply (D15): add rounds up to the reserve cap; returns the rounds added. */
  function addReserve(id, qty) {
    const w = WEAPONS[id];
    const s = loadout.get(id);
    if (!s || w.reserveCap === Infinity) return 0;
    const room = w.reserveCap - s.reserve;
    const add = Math.max(0, Math.min(qty, room));
    s.reserve += add;
    return add;
  }

  /** Extra Magazine (§4.7): "instantly fills current weapon's reserve to cap". */
  function fillCurrentReserve() {
    const w = WEAPONS[current];
    const s = loadout.get(current);
    if (w.reserveCap === Infinity) return s.reserve;
    s.reserve = w.reserveCap;
    return s.reserve;
  }

  function setReloadSpeedMul(m) {
    reloadSpeedMul = m > 0 ? m : 1;
  }

  return {
    fire,
    reload,
    update,
    cycle,
    select,
    own,
    setLevel,
    addReserve,
    fillCurrentReserve,
    setReloadSpeedMul,
    setDamageMul,
    stateOf,
    dmgOf,
    get current() {
      return current;
    },
    get owned() {
      return owned;
    },
    get reloading() {
      return reloadT > 0;
    },
    get reloadProgress() {
      return reloadTotal > 0 ? 1 - reloadT / reloadTotal : 1;
    },
    get ready() {
      return cooldown <= 1e-6 && reloadT <= 0;
    },
    /** Probe read (G8/G9): the weapon's live loadout state. */
    state: stateOf,
  };
}