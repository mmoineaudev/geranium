// GERANIUM — tower FX: the visible projectiles of §4.9 / §2.3 P6 (D20).
//
// The combat core (towers/combat.js) emits one event per shot carrying a §4.9
// visual descriptor; this layer turns events into pooled meshes:
//   bolt_tracer  → stretched emissive tracer line, 0.15 s
//   frost_pulse  → expanding ice ring around the impact, 0.4 s
//   mortar_shell → arcing shell + smoke trail over the 1.2 s flight, then blast
//   arc_chain    → one violet segment mesh per chain jump, 0.2 s
//   rail_charge  → the Rail Gun's growing charge glow at the muzzle (the tell)
//   rail_shot    → hitscan beam + muzzle flash, 0.22 s
//   fire_shell   → lobbed burning shell (arc + flame trail) → fire_impact blast
//   burn_flame   → the flames ON a burning target (owner law: the burn must
//                  be visible — a flame + a spark, re-emitted while it burns)
//   doom_shot    → the Doom Cannon's heavy slug
//   dart_shot    → one piercing dart trail per pierced enemy
//   warden/tk/brood/geranium → shock rings / blasts / root flash
// Persistent fields are registry-driven (not event-driven): the Beacon dome
// exists as long as the structure stands. (D55: the removed ground-fire cell
// is gone with its tower — the Fire Cannon's burn rides the ENEMY instead.)
//
// §4.9 law: every hue is a warning/accent hue — nothing sits in the
// grass/road/rock families; materials are pure emissive (black base +
// emissive colour) so they read at full strength at any light angle (the P5
// skin lesson: emissive renders at ~raw hex, reliable for pixel assertions).
//
// Draw-call note: one mesh per visible effect, pools capped ≤ 64 meshes —
// the §4.9 ≤260-draw budget has room; instancing/merging is the P8 pass.

import * as THREE from 'three';
import { SHOT_VISUALS } from './combat.js';
import { PROJECTILE_EMISSION, MORTAR_TRAIL } from '../constants.js';

// D36 (§4.9): shot meshes are oriented along their 3D direction with a
// quaternion (the +x box axis → the shot direction) — no Euler-order
// ambiguity, no terrain estimates left in the shot path.
const _X_AXIS = new THREE.Vector3(1, 0, 0);
const _shotDir = new THREE.Vector3();

// §4.9 hues — warning/accent families only (P5 skin parity).
const HUE = Object.freeze({
  tracer: 0xffe08a, // bright amber-white
  pulse: 0x9fd8ff, // ice (Frost Revenant core family)
  shell: 0xff8a2a, // orange
  smoke: 0x4a4a52, // dark chassis grey — reads against grass
  chain: 0xc86aff, // violet (moth/phantom trim family)
  dome: 0xffb347, // amber light (§4.9 accent)
  shock: 0xff4838, // red-orange
  blast: 0xffd84a, // yellow flash
  roots: 0xff4fa3, // geranium pink
  charge: 0x9ff0ff, // rail charge tell — cold electric (never a terrain hue)
  beam: 0xd8f6ff, // the hitscan beam itself
  flame: 0xff7a1e, // the burn flames on a target (owner law: VISIBLE)
  spark: 0xffd24a, // the flame's hot spark
  slug: 0xff4838, // Doom slug — the red-orange heavy family
  dart: 0xd8c8ff, // piercing dart — pale violet (grass-safe)
});

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const sphereGeo = new THREE.SphereGeometry(0.5, 10, 8);
const ringGeo = new THREE.RingGeometry(0.82, 1, 28);
const planeGeo = new THREE.PlaneGeometry(1, 1);
const domeGeo = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);

function emissiveMat(hue, opacity = 1, emission = 1) {
  // V2-E fix (D47 night visibility): the color IS the emission for a
  // MeshBasicMaterial (§4.9 readability law — it renders at raw hex
  // regardless of lights). The original 0x000000 base + an inert `emissive`
  // key was a no-op trick (Basic has no emissive channel — three even warns
  // on the unknown key): the shot path masked it because setMat() overwrites
  // the color at use time, but the persistent FIELD mesh (the Beacon dome —
  // created here and never setMat'd) rendered as a translucent BLACK dome
  // over every beacon — the owner's "shadowed items appear to black at
  // night", on the visibility carriers themselves.
  //
  // D70d (owner: "Projectiles, especially the mortar, should emit a little
  // more light"): `emission` scales the color ABOVE 1 — the composer's
  // HalfFloat target carries the HDR value and the bloom pass's luminosity
  // high-pass (threshold BLOOM_THRESHOLD) picks it up. Zero new real lights
  // (S9): emissive output only.
  const mat = new THREE.MeshBasicMaterial({
    color: hue,
    transparent: opacity < 1,
    opacity,
  });
  if (emission !== 1) mat.color.multiplyScalar(emission);
  return mat;
}

export function createTowerFx({ scene, island, structures }) {
  const pool = new Map(); // kind → free meshes (Map: acquire/release use get/set)
  const active = []; // { mesh, kind, life, maxLife, data }
  const fields = new Map(); // structure key → { cell|dome meshes }
  let fieldTime = 0;
  let trailLive = 0; // D70d: live decay-trail puffs (the MORTAR_TRAIL.cap gate)

  // ---------------------------------------------------------------- pool budget
  // §3.3 heap contract (G10 soak, 2026-12-16): the pool used to grow on demand
  // and keep EVERY mesh it ever needed at a peak concurrency — a one-time cost
  // that landed minutes into a soak as a single +0.7 MB step (heap-snapshot
  // diff across the step: +341 THREE.Mesh, +341 MeshBasicMaterial, +1024
  // Vector3, +682 Euler, +1023 Matrix4, +341 Quaternion — i.e. the pooled FX
  // meshes themselves, invisible to the draw-call count because idle pool
  // meshes sit off-scene). They are a legitimate one-time cache, so they are
  // now allocated EAGERLY when the run's FX layer is built, and the free list
  // is hard-capped: a release beyond the budget disposes the mesh's material
  // and drops the mesh (geometry is module-level and shared — never disposed),
  // so the pool can never grow inside a graded window again.
  const POOL_BUDGET = 24; // free meshes kept per kind (the observed 600 s peak was ≤ 24/kind)
  const BUDGETS = Object.freeze({ trail: MORTAR_TRAIL.cap, charge: 8, dome: 4 });
  const budgetOf = (kind) => BUDGETS[kind] ?? POOL_BUDGET;

  // Pooled geometry per FX kind (the D54 kinds ride the same shared geos).
  const GEO_KIND = Object.freeze({
    tracer: 'box', beam: 'box', slug: 'box', dart: 'box', chain: 'box',
    blast: 'sphere', shell: 'sphere', roots: 'sphere', trail: 'sphere',
    charge: 'sphere', flame: 'sphere', spark: 'sphere', doomflash: 'sphere',
    pulse: 'ring', shock: 'ring',
  });
  const GEO = Object.freeze({
    box: boxGeo, sphere: sphereGeo, ring: ringGeo, plane: planeGeo,
  });

  function acquire(kind) {
    const bucket = pool.get(kind) ?? [];
    let m = bucket.pop();
    if (!m) {
      const geo = GEO[GEO_KIND[kind] ?? 'plane'];
      // Material created with the mesh (setMat only recolours an existing one),
      // so the prewarm below also banks the per-kind material + its program.
      m = new THREE.Mesh(geo, emissiveMat(0xffffff, 1));
      m.userData.isTowerFx = true; // probe/gate counting
      m.userData.fxKind = kind;
    }
    return m;
  }

  /** Allocate the pool's budget eagerly — the one-time cache belongs to run start. */
  function prewarm() {
    for (const kind of Object.keys(GEO_KIND)) {
      let bucket = pool.get(kind);
      if (!bucket) { bucket = []; pool.set(kind, bucket); }
      while (bucket.length < budgetOf(kind)) {
        const geo = GEO[GEO_KIND[kind] ?? 'plane'];
        const m = new THREE.Mesh(geo, emissiveMat(0xffffff, 1));
        m.userData.isTowerFx = true;
        m.userData.fxKind = kind;
        m.visible = false;
        bucket.push(m);
      }
    }
  }
  prewarm();

  function release(a) {
    a.mesh.visible = false;
    scene.remove(a.mesh);
    if (a.kind === 'trail') trailLive--; // D70d: the cap tracks live puffs
    let bucket = pool.get(a.kind);
    if (!bucket) { bucket = []; pool.set(a.kind, bucket); }
    if (bucket.length >= budgetOf(a.kind)) {
      // Over budget (a heavier volley than any measured soak): drop it rather
      // than hoard it. The per-mesh material goes; the geometry is shared.
      if (a.mesh.material) { a.mesh.material.dispose(); a.mesh.material = null; }
      return;
    }
    bucket.push(a.mesh);
  }

  function setMat(mesh, kind, hue, opacity, emission = 1) {
    if (!mesh.material) mesh.material = emissiveMat(hue, opacity, emission);
    mesh.material.opacity = opacity;
    mesh.material.transparent = opacity < 1;
    mesh.material.color.setHex(hue); // basic material: color = raw emission
    if (emission !== 1) mesh.material.color.multiplyScalar(emission); // D70d: HDR emission > 1 (bloom carrier)
    mesh.material.needsUpdate = true;
  }

  function surfY(x, z) {
    // Integer-indexed loader contract (P5 lesson): floor before surfaceY.
    return island.surfaceY(Math.floor(x), Math.floor(z));
  }

  /**
   * One oriented emissive LINE between two 3D points — the shared body of
   * every straight-shot visual: tracers, the rail beam, the doom slug, the
   * piercing dart trails, the arc chain's jump segments. §4.9: emissive only,
   * one mesh per line, pooled.
   */
  function spawnLine(kind, hue, from, to, thickness, lifeS, { fade = true, emission = 1 } = {}) {
    const m = acquire(kind);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    m.scale.set(Math.max(len, 0.2), thickness, thickness);
    m.position.set((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    m.quaternion.identity();
    if (len > 1e-6) {
      _shotDir.set(dx / len, dy / len, dz / len);
      m.quaternion.setFromUnitVectors(_X_AXIS, _shotDir);
    }
    setMat(m, kind, hue, 1, emission);
    m.visible = true;
    scene.add(m);
    active.push({ mesh: m, kind, life: lifeS, maxLife: lifeS, fade });
    return m;
  }

  /** One event from the combat core → pooled meshes. */
  function onEvent(ev) {
    const vis = SHOT_VISUALS[ev.kind];
    if (!vis) return; // field/boss events without a descriptor: no-op
    switch (ev.kind) {
      case 'bolt_tracer': {
        const m = acquire('tracer');
        // D36 (§4.9): the event carries 3D endpoints — muzzle → target body
        // centre — and the tracer spans them exactly. The old terrain-height
        // estimates (surfY + 1.3 / + 0.5) are gone: on the flat island they
        // rendered every tracer horizontal and detached from anything that
        // was not at terrain level (the owner's D36 remark).
        const dx = ev.to.x - ev.from.x;
        const dy = ev.to.y - ev.from.y;
        const dz = ev.to.z - ev.from.z;
        const len = Math.hypot(dx, dy, dz);
        m.scale.set(Math.max(len, 0.2), 0.07, 0.07);
        m.position.set((ev.from.x + ev.to.x) / 2, (ev.from.y + ev.to.y) / 2, (ev.from.z + ev.to.z) / 2);
        if (len > 1e-6) {
          _shotDir.set(dx / len, dy / len, dz / len);
          m.quaternion.setFromUnitVectors(_X_AXIS, _shotDir);
        }
        setMat(m, 'tracer', HUE.tracer, 1, PROJECTILE_EMISSION.tracer); // D70d: the tracer glows (bloom carrier)
        m.visible = true;
        scene.add(m);
        active.push({ mesh: m, kind: 'tracer', life: vis.lifeS, maxLife: vis.lifeS, fade: true });
        break;
      }
      case 'frost_pulse': {
        const m = acquire('pulse');
        m.rotation.x = -Math.PI / 2;
        // D36 (§4.9): the ring centres on the target's rendered y (the event
        // always carries it — the provider contract is total; the surfY term
        // below is the one defensive fallback left in the shot path, for a
        // contract-violating event that would otherwise render NaN).
        const ry = Number.isFinite(ev.to.y) ? ev.to.y : surfY(ev.to.x, ev.to.z) + 0.15;
        m.position.set(ev.to.x, ry, ev.to.z);
        m.scale.setScalar(0.3);
        setMat(m, 'pulse', HUE.pulse, 0.9);
        m.visible = true;
        scene.add(m);
        active.push({ mesh: m, kind: 'pulse', life: vis.lifeS, maxLife: vis.lifeS, r: ev.aoeR ?? 2 });
        break;
      }
      case 'mortar_shell':
      case 'fire_shell': {
        // D54: the Fire Cannon's burning shell rides the same arc/trail path —
        // its shorter flight is the event's own flightS (constants.shellS).
        const m = acquire('shell');
        m.scale.setScalar(ev.kind === 'fire_shell' ? 0.26 : 0.3);
        // D70d (owner: "Projectiles, especially the mortar, should emit a
        // little more light"): the shell carries HDR emission — the bloom
        // pass picks it up — and drops a decay trail along its arc (sync()).
        setMat(m, 'shell', HUE.shell, 1, PROJECTILE_EMISSION.shell);
        m.visible = true;
        scene.add(m);
        active.push({
          mesh: m, kind: 'shell', life: vis.lifeS, maxLife: vis.lifeS,
          from: ev.from, to: ev.to,
          // D36 (§4.9): the arc spans muzzle → target position in 3D.
          y0: ev.from.y,
          y1: ev.to.y,
          trail: null,
          trailT: 0, // D70d: the trail-puff clock (sim time — frozen with P)
        });
        break;
      }
      case 'mortar_impact':
      case 'fire_impact': {
        const m = acquire('blast');
        m.position.set(ev.at.x, surfY(ev.at.x, ev.at.z) + 0.3, ev.at.z);
        m.scale.setScalar(0.4);
        setMat(m, 'blast', HUE.blast, 1);
        m.visible = true;
        scene.add(m);
        active.push({ mesh: m, kind: 'blast', life: vis.lifeS, maxLife: vis.lifeS, r: ev.r ?? 2.5 });
        break;
      }
      case 'arc_chain': {
        // One segment mesh per jump — the §4.9 "chain segments" read.
        for (const seg of ev.segs ?? []) {
          const m = acquire('chain');
          // D36 (§4.9): segments span the endpoints' actual rendered y
          // (coil discharge → body centre → body centre ...), 3D-oriented.
          const dx = seg.to.x - seg.from.x;
          const dy = seg.to.y - seg.from.y;
          const dz = seg.to.z - seg.from.z;
          const len = Math.hypot(dx, dy, dz);
          m.scale.set(Math.max(len, 0.2), 0.06, 0.06);
          m.position.set((seg.from.x + seg.to.x) / 2, (seg.from.y + seg.to.y) / 2, (seg.from.z + seg.to.z) / 2);
          if (len > 1e-6) {
            _shotDir.set(dx / len, dy / len, dz / len);
            m.quaternion.setFromUnitVectors(_X_AXIS, _shotDir);
          }
          setMat(m, 'chain', HUE.chain, 1);
          m.visible = true;
          scene.add(m);
          active.push({ mesh: m, kind: 'chain', life: vis.lifeS, maxLife: vis.lifeS, fade: true });
        }
        break;
      }
      case 'rail_charge': {
        // D54 — the VISIBLE charge tell: a bright glow that grows at the
        // muzzle for the whole charge window before the hitscan fires.
        const m = acquire('charge');
        m.position.set(ev.from.x, ev.from.y, ev.from.z);
        m.scale.setScalar(0.12);
        setMat(m, 'charge', HUE.charge, 0.5, 1.6); // HDR: the tell blooms
        m.visible = true;
        scene.add(m);
        const life = ev.chargeS ?? vis.lifeS;
        active.push({ mesh: m, kind: 'charge', life, maxLife: life });
        break;
      }
      case 'rail_shot': {
        // D54 — the discharge: a thick beam from the muzzle to the body
        // centre plus the muzzle flash (2 meshes, §4.9).
        spawnLine('beam', HUE.beam, ev.from, ev.to, 0.14, ev.lifeS ?? vis.lifeS, {
          emission: PROJECTILE_EMISSION.tracer,
        });
        const f = acquire('doomflash');
        f.position.set(ev.from.x, ev.from.y, ev.from.z);
        f.scale.setScalar(0.45);
        setMat(f, 'doomflash', HUE.beam, 0.9, PROJECTILE_EMISSION.tracer);
        f.visible = true;
        scene.add(f);
        active.push({ mesh: f, kind: 'blast', life: 0.14, maxLife: 0.14, r: 0.7 });
        break;
      }
      case 'burn_flame': {
        // BURN VISIBILITY IS AN OWNER LAW (2026-12-14): the flames render on
        // the burning TARGET — a flame body + a hot spark, re-emitted by
        // the combat core for as long as the status lives.
        const at = ev.at;
        const flame = acquire('flame');
        flame.position.set(at.x, at.y + 0.35, at.z);
        flame.scale.setScalar(0.45);
        setMat(flame, 'flame', HUE.flame, 0.9, PROJECTILE_EMISSION.shell);
        flame.visible = true;
        scene.add(flame);
        active.push({ mesh: flame, kind: 'blast', life: vis.lifeS, maxLife: vis.lifeS, r: 0.6 });
        const spark = acquire('spark');
        spark.position.set(at.x + 0.18, at.y + 0.62, at.z - 0.12);
        spark.scale.setScalar(0.16);
        setMat(spark, 'spark', HUE.spark, 1, PROJECTILE_EMISSION.tracer);
        spark.visible = true;
        scene.add(spark);
        active.push({ mesh: spark, kind: 'blast', life: 0.4, maxLife: 0.4, r: 0.25 });
        break;
      }
      case 'doom_shot': {
        // D54 — the boss deleter's slug: one heavy red-orange round.
        spawnLine('slug', HUE.slug, ev.from, ev.to, 0.42, vis.lifeS, {
          emission: PROJECTILE_EMISSION.shell,
        });
        break;
      }
      case 'dart_shot': {
        // D54 — piercing darts: one thin trail per pierced enemy, along the
        // same line (the §4.9 "piercing dart trails" read).
        for (const seg of ev.segs ?? []) {
          spawnLine('dart', HUE.dart, seg.from, seg.to, 0.07, vis.lifeS);
        }
        break;
      }
      case 'warden_smash':
      case 'tk_slam': {
        const m = acquire('shock');
        m.rotation.x = -Math.PI / 2;
        m.position.set(ev.at.x, surfY(ev.at.x, ev.at.z) + 0.12, ev.at.z);
        m.scale.setScalar(0.4);
        setMat(m, 'shock', HUE.shock, 0.95);
        m.visible = true;
        scene.add(m);
        active.push({ mesh: m, kind: 'shock', life: vis.lifeS, maxLife: vis.lifeS, r: ev.r ?? 2 });
        break;
      }
      case 'brood_bomb': {
        const m = acquire('blast');
        m.position.set(ev.at.x, surfY(ev.at.x, ev.at.z) + 0.6, ev.at.z);
        m.scale.setScalar(0.5);
        setMat(m, 'blast', HUE.shock, 1);
        m.visible = true;
        scene.add(m);
        active.push({ mesh: m, kind: 'blast', life: vis.lifeS, maxLife: vis.lifeS, r: 2 });
        break;
      }
      case 'geranium_grab': {
        const m = acquire('roots');
        m.rotation.x = -Math.PI / 2;
        m.position.set(ev.at.x, surfY(ev.at.x, ev.at.z) + 0.1, ev.at.z);
        m.scale.setScalar(0.5);
        setMat(m, 'roots', HUE.roots, 0.95);
        m.visible = true;
        scene.add(m);
        active.push({ mesh: m, kind: 'roots', life: vis.lifeS, maxLife: vis.lifeS, r: 1.4 });
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------
  // Persistent fields (registry-driven): the Beacon dome. (D55: the removed
  // tower's ground-fire cell is gone — the Fire Cannon's burn rides the enemy
  // and is drawn by the burn_flame events.)
  // ------------------------------------------------------------------

  function syncFields() {
    const live = new Set();
    for (const s of structures.structures()) {
      live.add(s.key);
      let f = fields.get(s.key);
      if (!f && !s.broken && s.hp > 0) {
        if (s.towerId === 'amber_beacon') {
          const m = new THREE.Mesh(domeGeo, emissiveMat(HUE.dome, 0.22));
          m.userData.isTowerFx = true;
          m.userData.fxKind = 'dome';
          scene.add(m);
          f = { dome: m };
          fields.set(s.key, f);
        }
      }
      if (!f) continue;
      const y = surfY(s.x, s.z);
      if (f.dome) {
        f.dome.position.set(s.x, y, s.z);
        f.dome.scale.setScalar(1.15);
      }
      if (s.broken || s.hp <= 0) {
        // Destroyed: drop the field mesh (the structure world owns the rest).
        if (f.dome) { scene.remove(f.dome); }
        fields.delete(s.key);
      }
    }
    for (const key of [...fields.keys()]) {
      if (!live.has(key)) {
        const f = fields.get(key);
        if (f.dome) scene.remove(f.dome);
        fields.delete(key);
      }
    }
  }

  /** One decay-trail puff (D70d): pooled, emissive, decays over its life. */
  function spawnTrail(x, y, z) {
    const m = acquire('trail');
    m.position.set(x, y, z);
    m.scale.setScalar(0.16);
    setMat(m, 'trail', HUE.shell, 0.55, PROJECTILE_EMISSION.trail);
    m.visible = true;
    scene.add(m);
    trailLive++;
    active.push({
      mesh: m, kind: 'trail', life: MORTAR_TRAIL.lifeS, maxLife: MORTAR_TRAIL.lifeS,
      fade: true, baseOpacity: 0.55,
    });
  }

  /** Advance every live effect by simDt (0 while time is stopped — frozen). */
  function sync(simDt) {
    fieldTime += Math.max(simDt, 0);
    for (let i = active.length - 1; i >= 0; i--) {
      const a = active[i];
      a.life -= simDt;
      if (a.life <= 0) {
        release(a);
        active.splice(i, 1);
        continue;
      }
      const t = 1 - a.life / a.maxLife; // 0 → 1 over the life
      if (a.kind === 'shell') {
        // Parabolic arc over the published 1.2 s flight (§4.3).
        const x = a.from.x + (a.to.x - a.from.x) * t;
        const z = a.from.z + (a.to.z - a.from.z) * t;
        const y = a.y0 + (a.y1 - a.y0) * t + 4.5 * 4 * t * (1 - t);
        a.mesh.position.set(x, y, z);
        // D70d: the decay trail — one emissive puff per interval along the
        // arc (sim time: it freezes with P like every FX life). The cap keeps
        // the §4.9 draw budget bounded; a volley shares the pooled puffs.
        a.trailT += Math.max(simDt, 0);
        if (a.trailT >= MORTAR_TRAIL.intervalS) {
          a.trailT = 0;
          if (trailLive < MORTAR_TRAIL.cap) spawnTrail(x, y, z);
        }
      } else if (a.kind === 'charge') {
        // D54: the rail charge tell advances from a spark to a full glow.
        a.mesh.scale.setScalar(0.12 + 0.5 * t);
        a.mesh.material.opacity = 0.45 + 0.55 * t;
      } else if (a.kind === 'pulse' || a.kind === 'shock' || a.kind === 'blast' || a.kind === 'roots') {
        const r = (a.r ?? 2) * (0.25 + 0.75 * t);
        a.mesh.scale.setScalar(Math.max(r, 0.05));
        a.mesh.material.opacity = Math.max(0, 1 - t);
      } else if (a.fade) {
        a.mesh.material.opacity = Math.max(0, (a.baseOpacity ?? 1) * (1 - t * t));
      }
    }
    syncFields();
  }

  /** Probe read (browser smoke): visible FX mesh count in the scene. */
  function meshCount() {
    let n = active.length;
    for (const f of fields.values()) n += f.dome ? 1 : 0;
    return n;
  }

  /**
   * Tear down for a run restart (P8 §2.3): every active, field and pooled
   * mesh leaves the scene. Geometry is shared module-level and materials are
   * per-mesh (created once, bounded by the pool cap) — nothing to dispose,
   * G11-stable.
   */
  function destroy() {
    for (const a of active) scene.remove(a.mesh);
    active.length = 0;
    trailLive = 0; // D70d: the pooled puffs left with the run
    for (const f of fields.values()) {
      if (f.dome) scene.remove(f.dome);
    }
    fields.clear();
    for (const bucket of pool.values()) {
      for (const m of bucket) {
        scene.remove(m); // pooled meshes sit off-scene; belt-and-braces
        if (m.material) m.material.dispose(); // per-mesh material (geometry is shared)
      }
    }
    pool.clear();
  }

  return { onEvent, sync, meshCount, destroy };
}