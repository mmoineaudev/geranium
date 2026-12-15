// GERANIUM — damage-state health bars (V2-F, owner report).
//
//   "Health bars: mobs, bosses AND towers — appearing once they receive
//   damage." §1.10 already promises the TD view "shows enemy HP bars"; this
//   module is that law for mobs + bosses (the director's enemy list) AND for
//   towers (damageable via boss smashes / Sapper detonations, D14 —
//   src/towers/structures.js carries hp/maxHp).
//
// DOM overlay, TD view only (§1.10 lists HP bars under the TD view; FPS has
// hit markers + damage numbers). A bar exists for an entity with
// 0 < hp < maxHp — full-HP entities show nothing, so the bar "appears once
// they receive damage" and disappears on death/destruction. Bars are pooled
// (the field can hold ~60 entities; the pool grows on demand, capped).
//
// Browser module (uses three for the projection only). The caller supplies
// the already-lifted world point per entity (skin.js renderYOf + a headroom
// offset) — this module never guesses heights.

import * as THREE from 'three';

const MAX_BARS = 160; // field cap headroom; growth is on demand, never unbounded

export function createHealthBars(rootEl) {
  const pool = [];
  const vWorld = new THREE.Vector3();
  const vView = new THREE.Vector3();

  function makeBar() {
    const el = document.createElement('div');
    el.className = 'hbar hbar-mob';
    el.style.display = 'none';
    const fill = document.createElement('div');
    fill.className = 'hbarfill';
    el.appendChild(fill);
    rootEl.appendChild(el);
    return { el, fill, kind: 'mob', used: false };
  }

  function acquire() {
    for (const b of pool) {
      if (!b.used) return b;
    }
    if (pool.length >= MAX_BARS) return null;
    const b = makeBar();
    pool.push(b);
    return b;
  }

  /**
   * Place one bar per entry. entries: [{x, y, z, hp, maxHp, kind}] with
   * kind ∈ 'mob' | 'boss' | 'tower' — the caller already filtered to the
   * damaged-and-alive set. camera + renderer drive the world→screen
   * projection; the matrix is refreshed here so a same-frame camera move is
   * never projected stale (the pose lands this frame, the bars read it).
   * @returns the number of bars placed
   */
  function update(entries, camera, renderer) {
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const w = renderer.domElement.clientWidth || 1;
    const h = renderer.domElement.clientHeight || 1;

    for (const b of pool) b.used = false; // the used set rebuilds every frame
    let used = 0;
    for (const e of entries) {
      if (used >= MAX_BARS) break;
      vWorld.set(e.x, e.y, e.z);
      // Behind the camera (or inside the near plane): no bar — projecting a
      // behind-point mirrors it through the screen center and would read as
      // a bar floating over unrelated terrain.
      const vz = vView.copy(vWorld).applyMatrix4(camera.matrixWorldInverse).z;
      if (vz > -camera.near) continue;
      vWorld.project(camera);
      const sx = ((vWorld.x + 1) / 2) * w;
      const sy = ((1 - vWorld.y) / 2) * h;
      // Off-screen (with a margin — a bar half-clipped at the edge reads as
      // a glitch): skip, the slot stays free for an on-screen entity.
      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;

      const b = acquire();
      if (!b) break;
      b.used = true;
      used++;
      const kind = e.kind === 'boss' || e.kind === 'tower' ? e.kind : 'mob';
      if (b.kind !== kind) {
        b.el.className = `hbar hbar-${kind}`;
        b.kind = kind;
      }
      b.el.style.display = 'block';
      b.el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
      const frac = Math.max(0, Math.min(1, e.hp / e.maxHp));
      b.fill.style.width = `${(frac * 100).toFixed(1)}%`;
    }

    for (const b of pool) {
      if (!b.used && b.el.style.display !== 'none') b.el.style.display = 'none';
    }
    return used;
  }

  function setVisible(v) {
    rootEl.hidden = !v;
    if (!v) {
      for (const b of pool) {
        b.used = false;
        b.el.style.display = 'none';
      }
    }
  }

  /** Live bar count (probe hook for the gates). */
  function count() {
    return pool.reduce((n, b) => n + (b.used ? 1 : 0), 0);
  }

  function dispose() {
    for (const b of pool) b.el.remove();
    pool.length = 0;
    rootEl.hidden = true;
  }

  return { update, setVisible, count, dispose, poolSize: () => pool.length };
}