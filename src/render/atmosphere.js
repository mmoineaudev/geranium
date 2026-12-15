// src/render/atmosphere.js — P8 atmosphere + procedural audio (§2.3 P8, §4.9).
//
// three-only (browser). Owns the whole day/night look: the lighting rig
// (warm day sun + moonlit-blue night), a gradient sky dome + fog, long soft
// day shadows, the ≤12 amber night lights (Beacon/tower glow are the only
// visibility carriers, §4.9) + the player lantern PointLight (D47 — a REAL
// light carried by the player at night, counted in the census), bird boids
// that scatter on approach, wind sway on the vegetation, pollen drift by day,
// and the non-fatal procedural audio (birds/wind by day, drone/thuds by
// night, one bell at the wave ring).
//
// ISLAND-LEVEL: created once in bootIsland and it persists across run
// restarts (the island persists), so G11's restart cycles see no growth. The
// day cycle it reads is run-level, so it arrives through getters and is
// null-safe before the first run. Determinism (D7): boids + pollen use a
// fixed seed — cosmetic RNG is re-seedable and never gameplay-affecting.
//
// Audio is wrapped non-fatal (§2.3): a blocked or missing AudioContext never
// crashes the game — it just stays silent, and every one-shot node is stopped
// + disconnected so restarts never leave zombie audio nodes (G11).

import * as THREE from 'three';
import {
  LANTERN_COLOR, LANTERN_INTENSITY, LANTERN_DISTANCE, LANTERN_DECAY, LANTERN_HEIGHT,
} from '../constants.js';

// §4.9 palette — bright + saturated, vertex colours, no texture maps.
// D20 amber light #ffb347; geranium pink is the accent elsewhere.
const PAL_DAY = {
  sun: new THREE.Color(0xfff2d9), sunI: 1.5,
  hemiSky: new THREE.Color(0xcfe8ff), hemiGnd: new THREE.Color(0x3a5f3a), hemiI: 0.85,
  skyTop: new THREE.Color(0x4a90d9), skyBot: new THREE.Color(0xc4e6f5),
  fog: new THREE.Color(0xc4e6f5), fogNear: 150, fogFar: 560,
  sunElev: 0.5, // ~29° — long-ish soft day shadows
};
const PAL_DUSK = {
  sun: new THREE.Color(0xff9a5a), sunI: 0.8,
  hemiSky: new THREE.Color(0xffb347), hemiGnd: new THREE.Color(0x2a3a2a), hemiI: 0.5,
  skyTop: new THREE.Color(0x5a5aa0), skyBot: new THREE.Color(0xff9e6a),
  fog: new THREE.Color(0xd98a5a), fogNear: 110, fogFar: 470,
  sunElev: 0.16, // very low — long dramatic shadows through the dusk window
};
const PAL_NIGHT = {
  // D47 (V2-E, published): the moon reads brighter than v1 — sunI 0.22 → 0.34.
  sun: new THREE.Color(0x9fb8ff), sunI: 0.34, // moonlit blue
  // D48 (V2-E, published): the ambient/hemisphere floor raise so unlit items
  // keep minimum readability — hemiI 0.34 → 0.45 (owner eyes on the night
  // screenshots are the final tune; G14 pins these values).
  hemiSky: new THREE.Color(0x24345f), hemiGnd: new THREE.Color(0x0c1424), hemiI: 0.45,
  skyTop: new THREE.Color(0x050a1e), skyBot: new THREE.Color(0x182a4a),
  fog: new THREE.Color(0x0a1228), fogNear: 80, fogFar: 400,
  sunElev: 0.5,
};

const MAX_NIGHT_LIGHTS = 12; // §4.9 / G10 hard cap on dynamic night lights
const BIRDS = 24;
const POLLEN = 220;
const SEED = 0x6e7a11; // fixed cosmetic RNG seed (D7)

// deterministic mulberry32 — the boids + pollen must be reproducible (D7)
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Blend two palettes field-by-field into `out` (mutates, no allocation).
function blendInto(out, a, b, t) {
  out.sun.copy(a.sun).lerp(b.sun, t);
  out.sunI = a.sunI + (b.sunI - a.sunI) * t;
  out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
  out.hemiGnd.copy(a.hemiGnd).lerp(b.hemiGnd, t);
  out.hemiI = a.hemiI + (b.hemiI - a.hemiI) * t;
  out.skyTop.copy(a.skyTop).lerp(b.skyTop, t);
  out.skyBot.copy(a.skyBot).lerp(b.skyBot, t);
  out.fog.copy(a.fog).lerp(b.fog, t);
  out.fogNear = a.fogNear + (b.fogNear - a.fogNear) * t;
  out.fogFar = a.fogFar + (b.fogFar - a.fogFar) * t;
  out.sunElev = a.sunElev + (b.sunElev - a.sunElev) * t;
}
function clonePal(p) {
  return {
    sun: p.sun.clone(), sunI: p.sunI, hemiSky: p.hemiSky.clone(), hemiGnd: p.hemiGnd.clone(),
    hemiI: p.hemiI, skyTop: p.skyTop.clone(), skyBot: p.skyBot.clone(), fog: p.fog.clone(),
    fogNear: p.fogNear, fogFar: p.fogFar, sunElev: p.sunElev,
  };
}

export function createAtmosphere({ scene, island, renderer, getDayCycle, getPlayerPos, getLights, onBell }) {
  const rnd = mulberry32(SEED);
  const center = { x: island?.meta?.cottage ? 192 : 192, z: 192 };

  // ---------------------------------------------------------------- lighting
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x3a5f3a, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2d9, 1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 200;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // ------------------------------------------------------------- sky + fog
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: PAL_DAY.skyTop.clone() }, uBot: { value: PAL_DAY.skyBot.clone() } },
    vertexShader: `varying float vH; void main(){ vH = normalize(position).y;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uTop; uniform vec3 uBot; varying float vH;
      void main(){ float h = smoothstep(-0.12, 0.45, vH);
      gl_FragColor = vec4(mix(uBot, uTop, h), 1.0); }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(600, 20, 12), skyMat);
  sky.position.set(center.x, 0, center.z);
  sky.renderOrder = -10;
  scene.add(sky);
  scene.fog = new THREE.Fog(PAL_DAY.fog.getHex(), PAL_DAY.fogNear, PAL_DAY.fogFar);

  // ------------------------------------------------- night light pool (≤12)
  const nightLights = [];
  for (let i = 0; i < MAX_NIGHT_LIGHTS; i++) {
    const pl = new THREE.PointLight(0xffb347, 0, 14, 1.6); // amber, §4.9
    pl.visible = false;
    scene.add(pl);
    nightLights.push(pl);
  }

  // ------------------------------------------------- player lantern (D47)
  // A REAL PointLight carried by the player at night (owner: shadowed items
  // "appear to black"; most gameplay is at night). Counts against the
  // night-light budget (§4.9) — the measured census is the 12-light pool +
  // this light = NIGHT_LIGHT_BUDGET 13 (D47). Island scene only: the cottage
  // interior stays zero-light (D35 law — it renders its own emissive kit).
  const lantern = new THREE.PointLight(LANTERN_COLOR, 0, LANTERN_DISTANCE, LANTERN_DECAY);
  lantern.visible = false;
  scene.add(lantern);
  let lanternForcedOff = false; // harness toggle (G14 A/B pixel proof) — never a player path

  // ------------------------------------------------------------- bird boids
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, 0, 0.22, -0.36, 0.09, -0.12, 0, 0, -0.18, // left wing
    0, 0, 0.22, 0, 0, -0.18, 0.36, 0.09, -0.12, // right wing
  ]), 3));
  birdGeo.computeVertexNormals();
  const birdMat = new THREE.MeshBasicMaterial({ color: 0x1c2430, side: THREE.DoubleSide });
  const birds = new THREE.InstancedMesh(birdGeo, birdMat, BIRDS);
  birds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  birds.frustumCulled = false;
  scene.add(birds);
  const boid = [];
  for (let i = 0; i < BIRDS; i++) {
    boid.push({
      x: center.x + (rnd() - 0.5) * 160, y: 14 + rnd() * 14, z: center.z + (rnd() - 0.5) * 160,
      vx: (rnd() - 0.5) * 4, vy: 0, vz: (rnd() - 0.5) * 4,
    });
  }

  // ---------------------------------------------------------- pollen drift
  const polPos = new Float32Array(POLLEN * 3);
  const polVel = new Float32Array(POLLEN * 3);
  for (let i = 0; i < POLLEN; i++) {
    polPos[i * 3] = 40 + rnd() * 304;
    polPos[i * 3 + 1] = 2 + rnd() * 16;
    polPos[i * 3 + 2] = 40 + rnd() * 304;
    polVel[i * 3] = (rnd() - 0.5) * 0.3;
    polVel[i * 3 + 1] = 0.12 + rnd() * 0.2;
    polVel[i * 3 + 2] = (rnd() - 0.5) * 0.3;
  }
  const polGeo = new THREE.BufferGeometry();
  polGeo.setAttribute('position', new THREE.BufferAttribute(polPos, 3));
  const polMat = new THREE.PointsMaterial({
    color: 0xfff6cf, size: 0.16, transparent: true, opacity: 0.7,
    sizeAttenuation: true, depthWrite: false,
  });
  const pollen = new THREE.Points(polGeo, polMat);
  pollen.frustumCulled = false;
  scene.add(pollen);

  // ------------------------------------------------------ wind sway (shader)
  // One shared time uniform; per-material amplitude + height from the bbox.
  const windTime = { value: 0 };
  let swayCount = 0;
  let shadowCasters = 0;
  scene.traverse((o) => {
    // Shadow wiring — atmosphere owns shadows, so it tags the casters and
    // receivers here rather than reaching into every mesh factory: terrain
    // chunks receive, landmarks cast+receive, trees (props) already cast.
    if (o.userData.isChunkMesh) { o.receiveShadow = true; return; }
    if (o.userData.isLandmark) {
      o.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; shadowCasters++; } });
      return;
    }
    if (!o.isInstancedMesh || !o.userData.isProp) return;
    if (o.castShadow) shadowCasters++;
    const mat = o.material;
    if (!mat || mat.__wind) return;
    mat.__wind = true;
    o.geometry.computeBoundingBox();
    const h = Math.max(0.2, o.geometry.boundingBox.max.y);
    const amp = o.userData.propKind.startsWith('prop_tree') ? 0.06 : 0.05;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windTime; // shared reference
      shader.uniforms.uWindAmp = { value: amp };
      shader.uniforms.uWindHeight = { value: h };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>',
          '#include <common>\nuniform float uTime;\nuniform float uWindAmp;\nuniform float uWindHeight;')
        .replace('#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 wOff = instanceMatrix[3].xyz;
          #else
            vec3 wOff = vec3(0.0);
          #endif
          float wPhase = uTime * 1.6 + wOff.x * 0.45 + wOff.z * 0.45;
          float wAmp = uWindAmp * smoothstep(0.0, uWindHeight, position.y);
          transformed.x += sin(wPhase) * wAmp;
          transformed.z += cos(wPhase * 0.83) * wAmp * 0.6;`);
    };
    mat.customProgramCacheKey = () => 'geranium-windsway';
    mat.needsUpdate = true;
    swayCount++;
  });

  // ------------------------------------------------- procedural audio (P8)
  // Wrapped non-fatal: a blocked/missing AudioContext stays silent, never
  // crashes (§2.3). One persistent island-level graph → no zombie nodes on
  // restart (G11); every one-shot osc is stopped + disconnected on ended.
  let audio = null; // { ctx, master, windG, birdG, droneG, thudG, nextChirp, nextThud }
  let audioState = 'pending';
  let liveOneShots = 0; // osc+gain pairs in flight — G11 asserts this returns to 0
  function initAudio() {
    if (audio || audioState !== 'pending') return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { audioState = 'none'; return; }
      const ctx = new AC();
      const master = ctx.createGain();
      master.gain.value = 0.4;
      master.connect(ctx.destination);
      // wind — looped noise through a lowpass
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buf; noise.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
      const windG = ctx.createGain(); windG.gain.value = 0.0;
      noise.connect(lp); lp.connect(windG); windG.connect(master);
      noise.start();
      // drone — low sine, night
      const drone = ctx.createOscillator(); drone.type = 'sine'; drone.frequency.value = 55;
      const droneG = ctx.createGain(); droneG.gain.value = 0.0;
      drone.connect(droneG); droneG.connect(master); drone.start();
      audio = { ctx, master, windG, birdG: ctx.createGain(), droneG, thudG: ctx.createGain(), nextChirp: 0, nextThud: 0 };
      audio.birdG.connect(master); audio.thudG.connect(master);
      audioState = 'on';
      // resume on the first user gesture (autoplay policy)
      const unlock = () => { if (audio && audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {}); };
      document.addEventListener('pointerdown', unlock, { once: false });
      document.addEventListener('keydown', unlock, { once: false });
    } catch (e) {
      console.warn('GERANIUM: audio unavailable, continuing silent —', e && e.message);
      audio = null;
      audioState = 'blocked';
    }
  }
  // Boot the audio graph on the first user gesture (autoplay policy). The
  // graph is island-level and persistent; initAudio is idempotent and stays
  // non-fatal — a blocked context just keeps the game silent (§2.3).
  const bootAudio = () => initAudio();
  document.addEventListener('pointerdown', bootAudio, { once: true });
  document.addEventListener('keydown', bootAudio, { once: true });

  function blip(type, f0, f1, dur, gain, dest) {
    if (!audio) return;
    try {
      const { ctx } = audio;
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), ctx.currentTime + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      o.connect(g); g.connect(dest || audio.master);
      o.start(); o.stop(ctx.currentTime + dur);
      liveOneShots++;
      o.onended = () => { liveOneShots--; o.disconnect(); g.disconnect(); }; // no zombie nodes (G11)
    } catch (e) { /* silent */ }
  }
  function ringBell() {
    if (!audio) return;
    blip('sine', 660, 655, 1.6, 0.5);
    blip('sine', 1320, 1310, 1.1, 0.18);
  }

  // --------------------------------------------------------------- state
  const cur = clonePal(PAL_DAY);
  const tgt = clonePal(PAL_DAY);
  const sunDir = new THREE.Vector3(); // hoisted — zero per-frame allocation (§3.3)
  let elapsed = 0;
  let prevPhase = 'day';
  let daylight = 1; // 1 = full day, 0 = full night (continuous over dusk)
  const dummy = new THREE.Object3D();

  function update(dt, playerPos) {
    elapsed += dt;
    windTime.value = elapsed;

    // --- day-cycle read (null-safe before the first run) ---
    const dc = typeof getDayCycle === 'function' ? getDayCycle() : null;
    const phase = dc ? dc.phase : 'day';
    let L = 1; // daylight parameter
    if (phase === 'night') L = 0;
    else if (phase === 'dusk' && dc) L = Math.max(0, Math.min(1, dc.duskT / Math.max(1, dc.duskLengthS)));
    daylight = L;
    // target = continuous day↔dusk↔night blend over the dusk window
    if (L > 0.5) blendInto(tgt, PAL_DUSK, PAL_DAY, (L - 0.5) * 2);
    else blendInto(tgt, PAL_NIGHT, PAL_DUSK, L * 2);
    // smooth toward the target (also softens the instant dawn snap)
    const k = Math.min(1, dt * 2.5);
    blendInto(cur, cur, tgt, k);

    // --- apply the palette ---
    hemi.color.copy(cur.hemiSky); hemi.groundColor.copy(cur.hemiGnd); hemi.intensity = cur.hemiI;
    sun.color.copy(cur.sun); sun.intensity = cur.sunI;
    skyMat.uniforms.uTop.value.copy(cur.skyTop);
    skyMat.uniforms.uBot.value.copy(cur.skyBot);
    scene.fog.color.copy(cur.fog); scene.fog.near = cur.fogNear; scene.fog.far = cur.fogFar;

    // --- sun + shadow follow the player (long soft shadows near the camera) ---
    const pp = (typeof getPlayerPos === 'function' ? getPlayerPos() : null) || playerPos || center;
    const px = pp.x !== undefined ? pp.x : center.x;
    const pz = pp.z !== undefined ? pp.z : center.z;
    const py = (pp.y !== undefined ? pp.y : 0);
    const az = 0.8; // fixed azimuth
    sunDir.set(Math.cos(az) * Math.cos(cur.sunElev), Math.sin(cur.sunElev), Math.sin(az) * Math.cos(cur.sunElev));
    sun.position.set(px + sunDir.x * 90, py + sunDir.y * 90, pz + sunDir.z * 90);
    sun.target.position.set(px, py, pz);
    sun.target.updateMatrixWorld();

    // --- night lights: amber glow at Beacons, capped at 12 (§4.9/G10) ---
    // Day skips the structures query entirely (no per-frame allocation, and
    // day visibility is the directional + hemisphere rig alone — §3.3).
    const night = 1 - L;
    const lights = night > 0.05 ? ((typeof getLights === 'function' ? getLights() : null) || []) : [];
    for (let i = 0; i < nightLights.length; i++) {
      const pl = nightLights[i];
      if (i < lights.length && night > 0.05) {
        const b = lights[i];
        pl.position.set(b.x, (island.surfaceY(Math.floor(b.x), Math.floor(b.z)) || 0) + 2.2, b.z);
        pl.intensity = 2.2 * night;
        pl.distance = Math.max(8, b.r || 8);
        pl.visible = true;
      } else {
        pl.visible = false;
        pl.intensity = 0;
      }
    }

    // --- player lantern: follows the player, night-only (D47) ---
    // px/py/pz are the player pose computed above (the sun-follow block).
    // Intensity scales with the night factor like the pool — the lantern
    // eases in over the dusk window instead of snapping on.
    const wantLantern = night > 0.05 && !lanternForcedOff;
    lantern.visible = wantLantern;
    lantern.intensity = wantLantern ? LANTERN_INTENSITY * night : 0;
    if (wantLantern) lantern.position.set(px, py + LANTERN_HEIGHT, pz);

    // --- pollen: drift by day, fade out at night ---
    polMat.opacity = 0.7 * L;
    pollen.visible = polMat.opacity > 0.02;
    if (pollen.visible) {
      const arr = polGeo.attributes.position.array;
      for (let i = 0; i < POLLEN; i++) {
        const j = i * 3;
        arr[j] += polVel[j] * dt + Math.sin(elapsed * 0.5 + i) * 0.002;
        arr[j + 1] += polVel[j + 1] * dt;
        arr[j + 2] += polVel[j + 2] * dt + Math.cos(elapsed * 0.5 + i) * 0.002;
        if (arr[j + 1] > 20) arr[j + 1] = 2; // wrap to the ground band
        if (arr[j] < 30) arr[j] = 350; else if (arr[j] > 350) arr[j] = 30;
        if (arr[j + 2] < 30) arr[j + 2] = 350; else if (arr[j + 2] > 350) arr[j + 2] = 30;
      }
      polGeo.attributes.position.needsUpdate = true;
    }

    // --- birds: boids + scatter on approach (§4.9 "scatter within 8 m") ---
    let cx = 0, cy = 0, cz = 0, ax = 0, az2 = 0, ay = 0;
    for (const b of boid) { cx += b.x; cy += b.y; cz += b.z; ax += b.vx; ay += b.vy; az2 += b.vz; }
    cx /= BIRDS; cy /= BIRDS; cz /= BIRDS; ax /= BIRDS; ay /= BIRDS; az2 /= BIRDS;
    for (let i = 0; i < BIRDS; i++) {
      const b = boid[i];
      let fx = 0, fy = 0, fz = 0;
      // cohesion toward the flock centre + alignment with the mean velocity
      fx += (cx - b.x) * 0.012 + (ax - b.vx) * 0.05;
      fy += (cy + 6 - b.y) * 0.01;
      fz += (cz - b.z) * 0.012 + (az2 - b.vz) * 0.05;
      // separation from close neighbours
      for (let j = 0; j < BIRDS; j++) {
        if (j === i) continue;
        const o = boid[j];
        const dx = b.x - o.x, dy = b.y - o.y, dz = b.z - o.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 9 && d2 > 0.001) { const inv = 1 / d2; fx += dx * inv * 0.6; fy += dy * inv * 0.3; fz += dz * inv * 0.6; }
      }
      // scatter: flee the player within 8 m
      if (playerPos) {
        const dx = b.x - playerPos.x, dz = b.z - playerPos.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < 8 && d > 0.01) { const s = (8 - d) * 1.4 / d; fx += dx * s; fz += dz * s; fy += 1.2; }
      }
      b.vx += fx * dt * 8; b.vy += fy * dt * 8; b.vz += fz * dt * 8;
      // clamp speed + keep them aloft over the island
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
      const maxSp = playerPos && Math.hypot(b.x - playerPos.x, b.z - playerPos.z) < 8 ? 14 : 6;
      if (sp > maxSp) { const s = maxSp / sp; b.vx *= s; b.vy *= s; b.vz *= s; }
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.y < 10) { b.y = 10; b.vy = Math.abs(b.vy); }
      if (b.y > 34) { b.y = 34; b.vy = -Math.abs(b.vy); }
      if (b.x < 20 || b.x > 364) b.vx *= -1;
      if (b.z < 20 || b.z > 364) b.vz *= -1;
      dummy.position.set(b.x, b.y, b.z);
      dummy.lookAt(b.x + b.vx, b.y + b.vy, b.z + b.vz);
      dummy.updateMatrix();
      birds.setMatrixAt(i, dummy.matrix);
    }
    birds.instanceMatrix.needsUpdate = true;

    // --- one bell at the wave ring (day → dusk transition) ---
    if (phase === 'dusk' && prevPhase !== 'dusk') {
      ringBell();
      if (typeof onBell === 'function') onBell();
    }
    prevPhase = phase;

    // --- audio day/night mix + scheduled one-shots ---
    if (audio) {
      audio.windG.gain.value = 0.05 + 0.1 * L;
      audio.droneG.gain.value = 0.12 * (1 - L);
      audio.birdG.gain.value = 0.5 * L;
      audio.thudG.gain.value = 0.5 * (1 - L);
      if (L > 0.4 && elapsed > audio.nextChirp) { // daytime birdsong
        blip('sine', 1800 + Math.random() * 1600, 2600 + Math.random() * 1200, 0.12, 0.12, audio.birdG);
        audio.nextChirp = elapsed + 0.4 + Math.random() * 2.2;
      }
      if (L < 0.5 && elapsed > audio.nextThud) { // night thuds
        blip('sine', 70, 38, 0.3, 0.4, audio.thudG);
        audio.nextThud = elapsed + 1.5 + Math.random() * 4;
      }
    }
  }

  function destroy() {
    document.removeEventListener('pointerdown', bootAudio);
    document.removeEventListener('keydown', bootAudio);
    if (audio) {
      try { audio.ctx.close(); } catch (e) { /* silent */ }
      audio = null;
    }
    scene.remove(hemi, sun, sun.target, sky, birds, pollen, lantern, ...nightLights);
    birdGeo.dispose(); birdMat.dispose(); polGeo.dispose(); polMat.dispose(); skyMat.dispose(); sky.geometry.dispose();
    birds.dispose();
  }

  return {
    update,
    destroy,
    ringBell,
    initAudio,
    get audioState() { return audioState; },
    get daylight() { return daylight; },
    get phase() { const dc = typeof getDayCycle === 'function' ? getDayCycle() : null; return dc ? dc.phase : 'day'; },
    lightCount: () => nightLights.filter((l) => l.visible).length + (lantern.visible ? 1 : 0),
    // D47 lantern probe (G14): the census counts the lantern — read-only
    // state + the harness-only A/B toggle (setLantern), never a player path.
    lantern: () => ({
      isPointLight: lantern.isPointLight === true,
      visible: lantern.visible,
      intensity: lantern.intensity,
      x: lantern.position.x, y: lantern.position.y, z: lantern.position.z,
      color: `#${lantern.color.getHexString()}`,
      distance: lantern.distance,
      height: LANTERN_HEIGHT,
    }),
    setLantern: (on) => { lanternForcedOff = !on; },
    // D47/D48 published values at the CURRENT palette state (G14 pins them
    // at full night): the moon directional intensity + the hemisphere floor.
    moonIntensity: () => cur.sunI,
    hemiIntensity: () => cur.hemiI,
    birdCount: () => BIRDS,
    pollenCount: () => (pollen.visible ? POLLEN : 0),
    swayCount: () => swayCount,
    oneShotNodes: () => liveOneShots,
    shadowEnabled: () => renderer.shadowMap.enabled && sun.castShadow,
    shadowCasters: () => shadowCasters,
  };
}