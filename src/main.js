// GERANIUM — P5 boot + view manager + build system + waves + P8 meta (SPEC
// §2.1, §2.3 P3/P4/P5/P8, §1.5, §4.1/§4.2/§4.5, §1.11/§1.12, §4.11).
//
// The page boots straight into the game's view model: the TD command view —
// a top-down rig over the island centre at max zoom (§1.10) — with Tab flying
// TD ↔ FPS over a 0.4 s interpolated camera flight (§2.3 P3; G5 gates the
// three-free core in view/manager.js, which is the exact code that runs).
//
// Controls (§1.2): TD — WASD/drag pan, wheel zoom clamped 30–120 m;
// FPS — pointer-lock mouse look (the lock rides the Tab keydown gesture);
// P — time stop (§1.10): the sim clock (view/sim-clock.js) freezes while
// camera, UI and the builder stay live; 1–0 arm tower ghosts (ten slots,
// D54/D55), H toggles the
// hammer, LMB places/upgrades, RMB cancels (§1.5, P4); Enter rings the wave
// (§1.2: "ring the wave from anywhere" — P5 wires it to the wave director;
// the 60 s dusk → night flow of D12 lands with P7). G7 gates the three-free
// enemy core in enemies/ (corridor/types/waves/cottage + the skin adapter).
// The P1 overview boot camera and the P2 click-to-activate seam are replaced
// by the view manager.
//
// Budgets honoured (§3.3): DPR ≤ 1.5, Δt ≤ 0.1 s, ≤ 260 draws.

import * as THREE from 'three';
import { buildRiverMesh } from './render/river.js';
import {
  DPR_CAP,
  FRAME_DELTA_CAP_S,
  ISLAND_GRID,
  START_COINS,
  TOWERS,
  TOWER_ORDER,
  TOWER_MODEL_FAMILY,
  TOWER_REBUILD_FRACTION,
  HAMMER_MAX_LEVEL,
  WEAPONS,
  WEAPON_ORDER,
  BUFFS,
  BUFF_ORDER,
  PICKUP_COLLECT_R,
  ROCK_MINE_R,
  SHOP_INTERACT_R,
  LEGENDARY_AIM_REACH_M,
  ENEMIES,
  ENEMY_ORDER,
  BOSSES,
  waveRow,
  // D64/D65/D66 (V3-D): the pickaxe cluster's published numbers.
  CUBE_HEX,
  CUBE_EMISSIVE_MUL,
  CUBE_MAX_PLACED,
  PICKAXE_REACH_M,
  CHUNK_SIZE,
} from './constants.js';
import { decodeIslandData } from './world/island.js';
import { meshAllChunks, meshChunk } from './world/chunk-mesher.js';
import { createPlayerController } from './player/controller.js';
import {
  createViewManager,
  tdMetersPerPixel,
  TD_ZOOM_MAX_M,
  TD_ORBIT_AZ_SENS,
  TD_ORBIT_EL_SENS,
} from './view/manager.js';
import { createSimClock } from './view/sim-clock.js';
import { createPlayerBody } from './view/playerbody.js';
import { createHealthBars } from './view/healthbars.js';
import { KEY_BINDINGS } from './player/keys.js';
import { createBuilder, silhouetteFor } from './build/place.js';
import { barricadeYawAt, snapTile, tileCenter } from './build/ghost.js';
import { createCorridor } from './enemies/corridor.js';
import { createWaveDirector } from './enemies/waves.js';
import { createCottage } from './enemies/cottage.js';
import { createEnemySkin, enemyModelId, bossModelId } from './enemies/skin.js';
import { createStructureWorld } from './towers/structures.js';
import { createTowerCombat, BOLT_RIG } from './towers/combat.js';
import { createTowerFx } from './towers/fx.js';
import { createModelLoader } from './assets/glb-mesh.js';
import { integrateRow } from './assets/loader.js';
// P7: weapons + cottage economy + day loop (§2.3 P7, §4.4, §4.7, D10/D15).
import { createWeaponCore } from './player/weapons.js';
import { createViewModelLayer } from './player/viewmodel.js';
// D64/D65/D66 (V3-D): the pickaxe cluster core — three-free (trees / ground
// voxels / building cubes) plus the cube store + collision wrapper.
import {
  createCubeStore,
  createPickaxe,
  withBuildingCubes,
} from './player/pickaxe.js';
import { createShop } from './economy/shop.js';
import { createDayCycle } from './economy/day.js';
import { createPickupMeshes } from './view/pickups.js';
// P8 mesh integration (§2.3, §4.9/§4.10): the B2 prop kit scatters the
// island's propZones as instanced meshes and owns the builder's propAt
// occupancy (reserved since P4).
import { createProps } from './world/props.js';
// D35 (§1.15) + v2 redraft (D44/D46): the enterable cottage interior (interior
// world + zero-light scene) and the light/ground-cover scatter (lanterns +
// flower fields + glow flowers, emissive-only).
import { createInterior } from './world/interior.js';
// D43 (§1.15): the cottage shell as collision — three-free world wrapper,
// the mover's island gets the walls on top (door-only entry).
import { withCottageWalls } from './world/cottage-walls.js';
import { createScatter } from './world/scatter.js';
import { createFactoryDressing } from './world/factory.js';
import { resolveFactoryPlacements } from './world/factory-layout.js';
// D45/D58–D60 (V2-J): the legendary collectibles — the three-free core (run
// state, placement, effect laws, conversion helpers), the run-level marker
// view, and the spawn-zone production FX (lightning + smoke, VISUAL ONLY,
// zero audio nodes). G13 gates the core headless.
import {
  createLegendaryRun,
  runSeedFor,
  conversionCost,
  LEGENDARIES,
  MIDAS_CREDIT_MUL,
  RED_SKY_HP_MUL,
  GOLDEN_DMG_MUL,
} from './world/legendaries.js';
import { createLegendaryView } from './world/legendaryview.js';
import { createSpawnFx, spawnFxAnchor } from './world/spawnfx.js';
import { setEnemyHpMul } from './enemies/types.js';
import { createAtmosphere } from './render/atmosphere.js';
// D61 (V2-E): the bloom post stack — vendored r186 three examples. The chain
// is RenderPass → UnrealBloomPass → OutputPass; OutputPass applies the
// renderer's tone mapping + sRGB output at the end of the chain (the composer
// renders the scene to a linear HalfFloat target, so without it the frame
// would ship un-converted). Measured against the G10 budgets with the
// auto-disable law on budget break (§4.9, G10/G14).
import { EffectComposer } from '../vendor/three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/three/examples/jsm/postprocessing/OutputPass.js';
import {
  BLOOM_ENABLED, BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD, BLOOM_MSAA_SAMPLES,
} from './constants.js';
// P8: the meta layer (§2.3 P8, §1.11/§1.12, §4.11, D6/D21) — Seeds, the
// homestead catalog, localStorage with corruption fallback, and the run
// lifecycle (pause / homestead / run end / restart). G9 gates the cores.
import {
  META_UPGRADES,
  META_ORDER,
} from './constants.js';
import {
  loadMeta,
  saveMeta,
  buyUpgrade,
  nextCost,
  endRun,
  startingCoins,
  dawnRegenHp,
  towerCostMul,
  duskLengthS,
  scoutShimmer,
} from './economy/meta.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);
// The composer issues several renderer.render() calls per frame (scene + bloom
// mips + output). With info.autoReset on, each call would reset the counters
// and the G10 draw-call probe would only see the LAST pass — so the counters
// are accumulated and reset once per frame at the top of the loop instead
// (the stack itself is built after the scene/camera exist, below).
renderer.info.autoReset = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd0e8); // day sky (§4.9 warm-day placeholder)

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  1200,
);
camera.rotation.order = 'YXZ'; // FPS convention; TD poses arrive as quaternions

// D61 (§4.9): the bloom post stack. The renderer-level antialias:true only
// covers the DEFAULT framebuffer — once the composer renders the scene to an
// offscreen target, MSAA has to come from the target itself, so the composer
// runs on a 4×-multisampled HalfFloat target (the AA verify: G14 asserts the
// samples survive the chain). BLOOM_ENABLED is the shipped default; the
// auto-disable law on budget break flips it (G10 measures the stack every
// run and publishes the delta — §4.9, D61).
let composer = null;
let renderPass = null;
let bloomPass = null;
let bloomEnabled = BLOOM_ENABLED;
if (BLOOM_ENABLED) {
  const cSize = renderer.getSize(new THREE.Vector2());
  const cPr = renderer.getPixelRatio();
  const cW = Math.max(1, Math.floor(cSize.width * cPr));
  const cH = Math.max(1, Math.floor(cSize.height * cPr));
  const bloomRT = new THREE.WebGLRenderTarget(cW, cH, {
    type: THREE.HalfFloatType, samples: BLOOM_MSAA_SAMPLES,
  });
  composer = new EffectComposer(renderer, bloomRT);
  renderPass = new RenderPass(scene, camera);
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(cW, cH), BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD,
  );
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
}

// World state (declared before the view manager: its surfaceY closure reads
// `island` the moment the rig pose is computed).
let island = null;
let chunkMeshes = [];
// The THREE.Mesh objects built from the chunk data — the build-aim raycast
// targets (§1.5). chunkMeshes itself stays the raw meshing output (triCount
// bookkeeping), exactly as P1–P3 left it.
const terrainMeshes = [];
let player = null;
let readyFlag = false;
let meshMs = 0;
let builder = null; // §1.5 build system — created when the island is ready
// D64/D65/D66 (V3-D): the pickaxe cluster. The cube store is ISLAND-LEVEL
// (created at boot, survives run restarts — "changes in the map are
// persisting for the game session"); the pickaxe core is run-scoped (hits +
// inventory) and rebuilt by startRun; cubeMesh is the one emissive
// InstancedMesh every placed cube draws through (S4: zero PointLights).
let cubes = null;
let pickaxe = null;
let cubeMesh = null;
let cubeMat = null;
let pickaxeAim = null; // { target, place, valid } — the FPS pickaxe aim
// P5 wave sim (§2.3): the fixed corridor, the wave director, the cottage and
// the browser skin — all created when the island is ready.
let corridor = null;
let director = null;
let cottage = null;
let enemySkin = null;
let structWorld = null;
let towerCombat = null; // P6: the §4.3 combat core (G8-gated, three-free)
let towerFx = null; // P6: the §4.9 visible-projectile layer
// P6 asset loading (§4.10/D16/D19): the manifest-driven model loader. Created
// in bootIsland from MANIFEST.json; every row it integrates passed the owner
// approval gate (integrateRow throws on owner_review=false — G12).
let modelLoader = null;
let assetManifest = null;
// P8 prop kit (§2.3): island-level scenery — created once in bootIsland,
// never rebuilt by restartRun (§4.11: runs are ephemeral, the island is not).
let props = null;
// D35 (§1.15): island-level light-source scatter + the cottage interior. Both
// built once in bootIsland, never rebuilt by restartRun (props.js law). The
// interior binds a SECOND player controller (spawn/yaw override) so the mover
// gates the room with the exact §4.1 laws; `player` names the active one.
let scatter = null;
// D69 (V3-C): the spawn-zone factory dressing — island-level scenery on the
// props.js law (built once in bootIsland, never rebuilt by restartRun). One
// committed instance per owner-approved B6 manifest row, placed from the
// layout table in world/factory-layout.js; zero lights (emissive accents only).
let factory = null;
let interior = null;
let interiorPlayer = null;
let homePlayer = null; // the island controller — `player` swaps to it on exit
let insideCottage = false;
let lastRenderTarget = 'island'; // 'island' | 'interior' — the loop's last render
// P8: island-level atmosphere (day/night palette, sky, shadows, boids, sway,
// pollen, procedural audio). Created once in bootIsland; persists across runs.
let atmos = null;
// P8 G10: draw calls of the last completed frame — renderer.info.render.calls
// accumulated over ALL passes of the frame (D61: the composer issues several
// renderer.render() calls per frame, so info.autoReset is off and the counters
// are reset once at the top of the loop; this read covers the frame that just
// finished — scene + bloom mips + output).
let lastDrawCalls = 0;
// P7 systems (§2.3 P7): the weapons core + viewmodel layer, the cottage shop,
// the day cycle and the pickup mesh skin. Created in bootIsland; the gates
// (G8 weapons section, G9) drive the three-free cores headless.
let weaponCore = null;
let viewModel = null;
let shop = null;
let dayCycle = null;
let pickupMeshes = null;
let fireHeld = false; // LMB held in FPS view — automatic fire while held
let scoped = false; // Longlook 4× scope held (RMB, FPS only)
const BASE_FOV = 60; // camera's authored fov (§4.4 scope divides it)
let shopOpen = false;
// V2-F: the D50 TD player body + the damage-state health bars — run-level
// view systems (created in startRun, torn down in destroyRun with the rest).
let playerBody = null;
let healthBars = null;
// D58–D60 (V2-J): the legendary collectibles + the D45 spawn-zone FX — run-
// level systems (created in startRun from the run's rolled spots, torn down
// in destroyRun; the FX pool + markers never outlive the run — G11-stable).
let legendaryRun = null;
let legendaryView = null;
let spawnFx = null;
let legendaryPopupOpen = false;

// --- P8 meta + UI state (§2.3 P8, §1.11/§1.12, §4.11) -----------------------
// The meta state is the ONLY persisted thing (§4.11: run state is ephemeral).
// It loads once at boot — corrupt storage falls back to defaults + warn, the
// game never crashes on it (G9 [9g]). uiMode is the overlay state machine:
// 'game' | 'pause' | 'help' | 'homestead' | 'runover' | 'legendary' (D58: the
// discovery popup) — anything but 'game' freezes the sim clock and swallows
// game input (the pause menu, §1.2 Esc row; the D25 help overlay and the
// D58 legendary popup ride the same freeze path).
let metaState = null;
try {
  metaState = loadMeta(typeof localStorage !== 'undefined' ? localStorage : null);
} catch (err) {
  console.warn('GERANIUM: meta load failed outright — defaults', err);
  metaState = { schema: 1, seeds: 0, upgrades: { purse: 0, roots: 0, hands: 0, thumb: 0, bell: 0, scout: 0 }, best: { wave: 0, coins: 0 }, runs: 0 };
}
let uiMode = 'game';
let homesteadFrom = 'pause'; // where the homestead's Back button returns to
let runOver = false; // the current run has ended (cottage fell / quit)
let lastRun = null; // { seeds, total, best, runs, cause } of the run just banked

// View manager (§2.3 P3): boots on the TD command view, island-centred at
// max zoom. The pan target never leaves the island; altitude follows the
// terrain under the rig (§1.4).
const viewManager = createViewManager({
  surfaceY: (x, z) => (island ? island.surfaceY(x, z) : 0),
  bounds: { minX: 0, maxX: ISLAND_GRID, minZ: 0, maxZ: ISLAND_GRID },
  start: { x: ISLAND_GRID / 2, z: ISLAND_GRID / 2, zoom: TD_ZOOM_MAX_M },
});

// Simulation clock (§1.10 time stop): the render loop always runs, the
// simulation runs on this clock. P freezes it — the world systems that
// consume step() land with P5+; camera/UI/build stay on real dt.
const simClock = createSimClock();
const timeStopChip = document.getElementById('timestop');

// P8: the day/night lighting rig (warm sun + moonlit-blue night, soft
// shadows, sky, fog) is owned by src/render/atmosphere.js — created in
// bootIsland once the island meshes exist. The old static hemi+sun pair that
// lived here is gone so there is exactly one light rig (§2.3 P8).

// Water: one plane for pond + open sea, just under the y=1 column tops so it
// never z-fights with beach columns. §4.9 water #5cc8ff.
const waterY = 0.98;
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 900),
  new THREE.MeshLambertMaterial({ color: 0x5cc8ff }),
);
water.rotation.x = -Math.PI / 2;
water.position.set(192, waterY, 192);
water.userData.isWater = true;
scene.add(water);

// V3-A (D67 (b)): the RIVER is not level, so it cannot ride the flat sea plane
// — bootIsland builds its committed ribbon mesh (src/render/river.js) once the
// island data is loaded. One mesh, one draw call, zero lights (§4.9, S9).
let riverMesh = null;

// Shared terrain material: vertex colours carry palette + baked AO (§4.9 —
// no texture maps). One material, 144 geometries → ≤ 1 draw per chunk.
const terrainMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });

// --- build system visuals (§1.5, §2.3 P4) -----------------------------------
// The builder core (src/build/) is three-free and view-agnostic; this block
// is the browser skin: the ghost mesh, the placed-tower meshes (silhouette
// swap per level), the aim raycast (TD = cursor, FPS = crosshair) and the
// cost tooltip. Building works in both views and while time is stopped (D11)
// because the core never reads the sim clock — input events drive it.

/** Feel value: how far the FPS ghost reaches in front of the player (§1.5
 *  "in front of you"); TD aim is unbounded (the cursor owns the map). */
const FPS_BUILD_REACH_M = 12;

const TOWER_COLORS = {
  frost_spire: 0x9fd8ff,
  bolt_turret: 0xffd24a,
  mortar: 0xc98f5a,
  arc_coil: 0x7de8d8,
  barricade: 0xb07941,
  amber_beacon: 0xffb347,
  railgun: 0xbfe9ff,
  firecannon: 0xff8a2a,
  doomcannon: 0xd9402f,
  dartthrower: 0xd8c8ff,
};

const unitBox = new THREE.BoxGeometry(1, 1, 1); // shared; meshes scale it
const ghostMat = new THREE.MeshBasicMaterial({
  color: 0x35d46a,
  transparent: true,
  opacity: 0.45,
  depthWrite: false,
});
const ghostMesh = new THREE.Mesh(unitBox, ghostMat);
ghostMesh.visible = false;
scene.add(ghostMesh);

// V2-F (§1.5/§1.10, owner: "hard to evaluate the tower's range when placing
// them"): a range ring under the build ghost — the armed tower's L1 range as
// a flat ring + a faint fill disc, scaled from the §4.3 catalog (the same
// source the tooltip/panel read, never a duplicated number). Visible in both
// views while a ghost is engaged (§1.10: building works in both).
const rangeRingGeo = new THREE.RingGeometry(0.965, 1, 64);
rangeRingGeo.rotateX(-Math.PI / 2); // bake flat onto the XZ plane
const rangeRingMat = new THREE.MeshBasicMaterial({
  color: 0xcfe8cf,
  transparent: true,
  opacity: 0.6,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const rangeDiscGeo = new THREE.CircleGeometry(1, 64);
rangeDiscGeo.rotateX(-Math.PI / 2);
const rangeDiscMat = new THREE.MeshBasicMaterial({
  color: 0x9fd8a0,
  transparent: true,
  opacity: 0.07,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const rangeRing = new THREE.Group();
rangeRing.name = 'rangeRing';
rangeRing.add(new THREE.Mesh(rangeRingGeo, rangeRingMat));
rangeRing.add(new THREE.Mesh(rangeDiscGeo, rangeDiscMat));
rangeRing.visible = false;
scene.add(rangeRing);

const towerMeshes = new Map(); // tileKey → mesh (silhouette = scale + tag)
const raycaster = new THREE.Raycaster();
const CENTER_NDC = new THREE.Vector2(0, 0);
const mouseNdc = new THREE.Vector2(0, 0);

const buildHud = document.getElementById('buildhud');
const buildCoinsEl = document.getElementById('buildcoins');
const buildCountEl = document.getElementById('buildcount');
const buildTipEl = document.getElementById('buildtip');
const scopeOverlayEl = document.getElementById('scopeoverlay'); // V2-F: 4× scope sight
const healthBarsEl = document.getElementById('healthbars'); // V2-F: damage-state HP bars

let aimTile = null; // {x, z} | null — snapped tile under the aim
let aimValid = null; // {valid, reason} | null — ghost validity at aimTile
let aimTower = null; // placed record under the hammer aim, or null
let lastTip = '';
let tipLock = false;
let tipTimer = 0;

const REASON_TEXT = {
  road_restricted: 'road — the Barricade is the only road buildable (D55)',
  path: 'the path is off-limits — owner ruling (D66)',
  path_blocked: 'the path is off-limits — owner ruling (D66)',
  spawn_zone: 'spawn zone — the monster factory (D45)',
  tower: 'tower on that tile',
  floating: 'nothing to build on',
  empty_inventory: 'no cubes — mine the ground first',
  no_tree: 'no tree there',
  no_sink: 'nothing to break',
  water: 'water',
  prop: 'prop in the way',
  slope: 'too steep (slope > 30°)',
  occupied: 'tile occupied',
  not_buildable: 'blocked ground',
  oob: 'off the island',
  insufficient_coins: 'not enough coins',
  no_tower: 'no tower there',
  max_level: 'max level (L3)',
};

function setTip(text) {
  if (tipLock) return;
  if (text === lastTip) return;
  lastTip = text;
  if (!text) {
    buildTipEl.hidden = true;
    return;
  }
  buildTipEl.hidden = false;
  buildTipEl.textContent = text;
}

/**
 * Release a flash-tip lock early (§1.5): build input (arm / hammer / cancel)
 * changes the build context, so a stale flash ('not enough coins', 'max
 * level') must not outlive it — the per-frame aim tip rewrites immediately.
 */
function releaseTipLock() {
  if (!tipLock) return;
  tipLock = false;
  clearTimeout(tipTimer);
  lastTip = '';
}

/** Transient tooltip (placement/upgrade feedback), then the aim tip returns. */
function flashTip(text) {
  tipLock = true;
  lastTip = text;
  buildTipEl.hidden = false;
  buildTipEl.textContent = text;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    tipLock = false;
    lastTip = '';
  }, 1400);
}

// Written only when the text changes (the loop calls it every frame, same
// pattern as the wave HUD) — so coins/tower-count stay fresh from ANY source
// (UI place/upgrade, bounties, dawn income, or an API-driven change), not just
// the click handler. §1.5/D13: a tower count, never a count/cap.
let lastBuildHud = '';
function updateBuildHud() {
  if (!builder) return;
  const n = builder.towerCount;
  const sig = `${builder.coins}|${n}`;
  if (sig === lastBuildHud) return;
  lastBuildHud = sig;
  buildHud.hidden = false;
  buildCoinsEl.textContent = `${builder.coins} coins`;
  buildCountEl.textContent = `${n} tower${n === 1 ? '' : 's'}`;
}

// --- §1.13 (D27): build palette + hover tooltips -------------------------------
// The palette DOM is generated ONCE from the §4.3 catalog (TOWER_ORDER +
// TOWERS) — the same constants source the ghost tooltip reads — so slot
// names/costs and every hover number follow the catalog by construction;
// there are no duplicated numbers anywhere in the UI code.
const paletteEl = document.getElementById('palette');
const paletteTipEl = document.getElementById('palettetip');
const paletteSlots = new Map(); // towerId → slot button

/** Compact number for HUD text (catalog floats: 34 × 2.2 = 74.80000…4). */
const fmtNum = (x) => String(Math.round(x * 100) / 100);

/**
 * Display stats of a tower at a level (1–3), ALL read from the §4.3 catalog:
 *   dps   — dmg × rate per level, plus the Fire Cannon's burn dps (its §4.3
 *           Dmg column is "impact + N/s burn", so the sustained figure is
 *           impact × rate + burn); non-attackers (Barricade, Amber Beacon)
 *           report null.
 *   range — per-level array (every tower publishes a per-level range).
 *   hp    — per-level HP (D14).
 *   upg   — the incremental hammer cost of the NEXT level (costs[level]),
 *           null at L3.
 */
function towerDisplayStats(towerId, level) {
  const t = TOWERS[towerId];
  const c = t.combat;
  const l = Math.max(0, Math.min(HAMMER_MAX_LEVEL - 1, level - 1));
  const dps = c.dmg == null ? null : c.rate == null ? c.dmg[l] : c.dmg[l] * c.rate[l] + (c.burnDps?.[l] ?? 0);
  const range = c.range == null ? null : Array.isArray(c.range) ? c.range[l] : c.range;
  return {
    dps,
    range,
    hp: t.hp[l],
    upg: level >= HAMMER_MAX_LEVEL ? null : t.costs[level],
  };
}

/** The hover-tooltip line: name · cost · DPS · range · HP · upgrade price. */
function paletteTipText(towerId) {
  const t = TOWERS[towerId];
  const s = towerDisplayStats(towerId, 1);
  return (
    `${t.name} — cost ${t.costs[0]} coins · DPS ${s.dps == null ? '—' : fmtNum(s.dps)}` +
    ` · range ${s.range == null ? '—' : `${fmtNum(s.range)} m`} · HP ${s.hp}` +
    ` · upgrade → L2: ${s.upg} coins`
  );
}

function buildPaletteDom() {
  if (!paletteEl) return;
  paletteEl.innerHTML = '';
  TOWER_ORDER.forEach((id, i) => {
    const t = TOWERS[id]; // catalog: name + placement cost
    const b = document.createElement('button');
    b.className = 'pslot';
    b.dataset.tower = id;
    const key = document.createElement('span');
    key.className = 'pslotkey';
    // §1.2 keys 1–0: slot 10 is the `0` key (ten slots, D54/D55).
    key.textContent = String((i + 1) % 10);
    const name = document.createElement('span');
    name.textContent = t.name;
    const cost = document.createElement('span');
    cost.className = 'pslotcost';
    cost.textContent = `${t.costs[0]}`;
    b.append(key, name, cost);
    // Click = arm the ghost (§1.2 keys 1–0 do the same; the slot mirrors it).
    b.addEventListener('click', () => {
      if (!builder) return;
      releaseTipLock();
      builder.arm(id);
      updateBuildHud();
    });
    // Hover tooltip (D27) — populated from the catalog on every enter.
    b.addEventListener('mouseenter', () => {
      paletteTipEl.textContent = paletteTipText(id);
      paletteTipEl.hidden = false;
    });
    b.addEventListener('mouseleave', () => {
      paletteTipEl.hidden = true;
    });
    paletteSlots.set(id, b);
    paletteEl.append(b);
  });
}
buildPaletteDom();

// Per-frame visibility + armed highlight (signature-guarded like every chip).
// The palette is build UI: live in both views and through time stop (D11),
// hidden while an overlay owns the screen (uiMode ≠ 'game').
let lastPaletteSig = '';
function updatePalette() {
  if (!paletteEl) return;
  const show = Boolean(builder) && uiMode === 'game';
  if (!show) {
    paletteTipEl.hidden = true; // no zombie tooltip behind an overlay
  }
  const sig = `${show}|${builder ? builder.ghost.armed : ''}`;
  if (sig === lastPaletteSig) return;
  lastPaletteSig = sig;
  paletteEl.hidden = !show;
  for (const [id, b] of paletteSlots) {
    b.classList.toggle('armed', show && builder.ghost.armed === id);
  }
}

// --- §1.13 (D27): selected-tower panel ------------------------------------------
// Selection feeds: a TD click on a placed tower (build mode disengaged —
// §1.5 keeps LMB for building while engaged) and the hammer aim (existing
// targeting: updateBuildAim's aimTower, both views). The panel closes on
// deselect (click elsewhere, hammer off, tower gone, overlay, run teardown —
// no zombie state, G11 class). Every number reads the §4.3 catalog; the live
// HP/maxHP read the structure world (D14 towers carry HP).
const towerPanelEl = document.getElementById('towerpanel');
const towerPanelNameEl = document.getElementById('towerpanelname');
const towerPanelRowsEl = document.getElementById('towerpanelrows');
let selectedTile = null; // {x, z} — the TD-click selection, or null
let lastPanelSig = '';

function selectTowerAtCursor() {
  if (!builder) return;
  raycaster.setFromCamera(mouseNdc, camera);
  const hits = raycaster.intersectObjects([...towerMeshes.values()], true);
  let rec = null;
  if (hits.length > 0) {
    // Tower meshes are GLB groups — walk up to the tagged root.
    let o = hits[0].object;
    while (o && o.userData.tileKey == null) o = o.parent;
    if (o) {
      const [xs, zs] = o.userData.tileKey.split(',').map(Number);
      rec = builder.towerAt(xs, zs);
    }
  }
  if (!rec) {
    // A click on the tower's tile but grazing the model's geometry still
    // selects it — the same tile-snap semantics the hammer aim uses
    // (updateBuildAim snaps hits[0].point to a tile): raycast the world,
    // snap the hit point, take the tower standing on that tile.
    const world = raycaster.intersectObjects(
      terrainMeshes.concat([...towerMeshes.values()]),
      true,
    );
    if (world.length > 0) {
      const t = snapTile(world[0].point.x, world[0].point.z);
      rec = builder.towerAt(t.x, t.z);
    }
  }
  selectedTile = rec ? { x: rec.x, z: rec.z } : null; // click elsewhere closes
}

const panelRow = (k, v) =>
  `<div class="trow"><span class="tkey">${k}</span><span>${v}</span></div>`;

function updateTowerPanel() {
  if (!towerPanelEl) return;
  let rec = null;
  if (builder && uiMode === 'game') {
    if (builder.ghost.hammer && aimTower) rec = aimTower; // hammer aim (§1.2 H)
    else if (selectedTile) rec = builder.towerAt(selectedTile.x, selectedTile.z);
  }
  if (!rec) {
    lastPanelSig = '';
    towerPanelEl.hidden = true;
    return;
  }
  const t = TOWERS[rec.towerId];
  const s = towerDisplayStats(rec.towerId, rec.level);
  // Live HP from the structure world (s.rec links the placed record).
  const st = structWorld
    ? structWorld.structures().find((x) => x.rec === rec)
    : null;
  const hpText = st ? `${Math.round(st.hp)}/${st.maxHp}` : `${t.hp[rec.level - 1]}`;
  const upgText =
    rec.level >= HAMMER_MAX_LEVEL ? 'max level' : `${s.upg} coins`;
  // Repair cost (§1.5/D14/D21): a destroyed tower's foundation comes back as
  // a rebuild voucher at TOWER_REBUILD_FRACTION of the base cost — the one
  // existing coin-priced restoration path; surfaced, never reinvented.
  const repair = Math.round(t.costs[0] * TOWER_REBUILD_FRACTION);
  const sig = `${rec.towerId}|${rec.level}|${hpText}`;
  if (sig === lastPanelSig) return;
  lastPanelSig = sig;
  towerPanelEl.hidden = false;
  towerPanelNameEl.textContent = `${t.name} — L${rec.level}`;
  towerPanelRowsEl.innerHTML =
    panelRow('DPS', s.dps == null ? '—' : fmtNum(s.dps)) +
    panelRow('Range', s.range == null ? '—' : `${fmtNum(s.range)} m`) +
    panelRow('HP', hpText) +
    panelRow('Upgrade', upgText) +
    panelRow('Repair (rebuild)', `${repair} coins`);
}

// --- P5 wave HUD (§4.1/§4.2) -------------------------------------------------
// Top-right chip: wave state + field count, cottage HP, dawn Seeds. Written
// only when the text changes (the loop calls it every frame).
const waveHud = document.getElementById('wavehud');
const waveInfoEl = document.getElementById('waveinfo');
const cottageHpEl = document.getElementById('cottagehp');
const seedsEl = document.getElementById('seedshud');
let lastWaveHud = '';

function updateWaveHud() {
  if (!director || !cottage || !waveHud) return;
  waveHud.hidden = false;
  if (waveBtnsEl) waveBtnsEl.hidden = false; // D51: the buttons ride the run HUD
  let waveText;
  if (director.wave === 0) waveText = 'Enter — ring the wave';
  else if (director.phase === 'running') {
    // D32: the stack count rides the wave text — "(+2 stacked)" when extra
    // waves ring on top of the base one (owner remark, card t_6d1cccaf).
    const stacks = director.stackCount;
    waveText =
      `Wave ${director.wave} — ${director.enemies.length + director.queue.length} left` +
      (stacks > 0 ? ` (+${stacks} stacked)` : '');
  } else waveText = `Wave ${director.wave} cleared`;
  const cotText = cottage.destroyed
    ? 'Cottage destroyed'
    : `Cottage ${cottage.hp}`;
  // §1.13 (D27): income/seed readout — the seed count (the run's Seeds at
  // dawn, §4.11) plus the day-income the economy module already exposes:
  // day.js's forageEarnedToday (stash + rock coins, Gold Tooth applied;
  // reset every dawn). Existing data only — nothing new is simulated.
  const income = dayCycle ? dayCycle.forageEarnedToday : 0;
  const seedText = `Seeds ${director.seedsAtDawn()} · +${income} coins today`;
  const sig = `${waveText}|${cotText}|${seedText}`;
  if (sig === lastWaveHud) return;
  lastWaveHud = sig;
  waveInfoEl.textContent = waveText;
  cottageHpEl.textContent = cotText;
  seedsEl.textContent = seedText;
}

// --- D38/D52 (§1.2 V row, §1.10): sim-speed indicator + BUTTON ----------------
// "x2"… "x5" beside the wave text — the chip is view-independent DOM, so it
// reads in BOTH views; x1 shows nothing (clean default). Written from the
// real V key path, the HUD speed button, every reset (D52 FPS switch) AND
// every frame (signature-guarded), so a restart can never stale it.
const speedHudEl = document.getElementById('speedhud');
const speedBtnEl = document.getElementById('btnspeed');
let lastSpeedHud = -1;

function updateSpeedHud() {
  const speed = simClock.speed;
  if (speed === lastSpeedHud) return;
  lastSpeedHud = speed;
  if (speedHudEl) {
    if (speed === 1) {
      speedHudEl.hidden = true;
      speedHudEl.textContent = '';
    } else {
      speedHudEl.hidden = false;
      speedHudEl.textContent = `x${speed}`;
    }
  }
  // D52: the BUTTON carries its own state — the multiplier rides the label
  // at x2–x5; at x1 the label reads "Speed" (the clean-default law: the
  // multiplier shows nowhere at x1; the button itself stays visible so the
  // cycle can always be started).
  if (speedBtnEl) speedBtnEl.textContent = speed === 1 ? 'Speed' : `Speed ×${speed}`;
}

// --- D51/D52 (§1.13): the HUD wave buttons ------------------------------------
// View-independent DOM — click-enabled in BOTH views (same law as the chips).
// The buttons run the SAME functions the key path runs (ringWaveOrStack /
// skipDuskNow above, simClock.cycleSpeed for speed) — one law, two entry
// points, nothing to drift. The overlay guard mirrors the key handler.
const waveBtnsEl = document.getElementById('wavebtns');
const btnWaveEl = document.getElementById('btnwave');
const btnDuskEl = document.getElementById('btndusk');

if (btnWaveEl) {
  btnWaveEl.addEventListener('click', () => {
    if (uiMode !== 'game') return; // an overlay owns the screen — inert
    ringWaveOrStack();
  });
}
if (btnDuskEl) {
  btnDuskEl.addEventListener('click', () => {
    if (uiMode !== 'game') return;
    skipDuskNow();
  });
}
if (speedBtnEl) {
  speedBtnEl.addEventListener('click', () => {
    if (uiMode !== 'game') return;
    simClock.cycleSpeed(); // D52: the button cycles the SAME law as V
    updateSpeedHud();
  });
}

// --- §1.13 (D27): next-wave composition preview — ALWAYS visible ---------------
// Icons × counts of the next wave, day included (D27: "not only from dusk
// onward"). The counts are the §4.2 published row (waveRow) — the same
// constants function G1/G7 diff against the document. Wave n = day n (D12);
// D32: while a wave runs (night, or a dusk early-ring) the next one is the
// stacking target — highestWave + 1 — so the preview never lies about a
// stack; with no stack that is day + 1, exactly as before.
const wavePrevEl = document.getElementById('waveprev');
let lastWavePrevSig = '';

/** Chip hue per enemy type — derived from the unlock order (cosmetic only). */
function wavePrevDotColor(type, isBoss) {
  if (isBoss) return 'hsl(350, 85%, 62%)';
  const i = ENEMY_ORDER.indexOf(type);
  return `hsl(${((i < 0 ? 0 : i) * 137) % 360}, 70%, 60%)`;
}

function updateWavePreview() {
  if (!wavePrevEl) return;
  if (!dayCycle) {
    lastWavePrevSig = '';
    wavePrevEl.hidden = true;
    return;
  }
  // D32: the stacking target while a wave runs (highestWave + 1 — day + 1
  // with no stack), today's wave otherwise.
  const n = director && director.phase === 'running' ? director.nextWave : dayCycle.day;
  const row = waveRow(n); // §4.2 published row — constants source
  const parts = [`<span>NEXT — wave ${n}</span>`];
  for (const [type, count] of Object.entries(row.composition)) {
    parts.push(
      `<span class="wprevchip"><span class="wprevdot" style="background:${wavePrevDotColor(type, false)}"></span>` +
        `${type} ×${count}</span>`,
    );
  }
  if (row.boss) {
    parts.push(
      `<span class="wprevchip"><span class="wprevdot" style="background:${wavePrevDotColor(row.boss, true)}"></span>` +
        `${row.boss} ×1</span>`,
    );
  }
  const sig = `${n}|${parts.length}|${row.boss ?? ''}`;
  if (sig === lastWavePrevSig) return;
  lastWavePrevSig = sig;
  wavePrevEl.hidden = false;
  wavePrevEl.innerHTML = parts.join('');
}

// --- D51 (§1.13): the HUD wave buttons — ONE law, two click paths ----------
// The buttons are view-independent DOM (both views, §1.13), but they run the
// EXACT functions the key path runs — no second implementation to drift:
//   Call wave   → ringWaveOrStack() — the Enter equivalent (§1.2/D12/D32)
//   Skip sunset → skipDuskNow()     — ends the remaining dusk (D51)
// The key handler (action === 'callWave') calls ringWaveOrStack() too.

/** §1.2/D12 (P7): Enter rings the BELL — the day ends into the 60 s dusk,
 *  the wave pours in when dusk runs out (day.js owns the flow).
 *  D32 (owner: "Player should be able to stak waves by pressing enter
 *  several times"): at dusk or night Enter instead STACKS the next wave —
 *  it rings immediately on top of the running field (spawn overlap is the
 *  point), the queue is unlimited, and dawn still waits for every stacked
 *  wave to clear (§4.2). Auto serialization is untouched: the dusk_ended
 *  handoff still starts exactly one wave per night (wave n = day n).
 *  D53: every ring here is wave activity — the idle accumulator restarts. */
function ringWaveOrStack() {
  if (!dayCycle || cottage.destroyed) return;
  if (dayCycle.phase === 'day') {
    dayCycle.ringBell(); // ringBell resets the D53 idle timer internally
    updateDayHud();
    return;
  }
  if (dayCycle.phase !== 'dusk' && dayCycle.phase !== 'night') return;
  if (!director) return;
  // Dusk with an empty field rings TODAY's wave early (wave n = day n);
  // once a wave runs — or today's already rung and cleared — the stack
  // continues the sequence at nextWave.
  const n =
    dayCycle.phase === 'dusk' && director.phase !== 'running' && director.wave < dayCycle.day
      ? dayCycle.day
      : director.nextWave;
  director.stackWave(n);
  ringTwinMoonCompanion(n); // D58: Twin Moon — every call rings 2 waves
  dayCycle.noteWaveActivity(); // D53: stacking is wave activity
  updateWaveHud();
  updateDayHud();
  updateWavePreview();
}

/**
 * D58 (Twin Moon, §1.16): "Waves come by 2 — every wave call rings 2 waves
 * instead of 1." The companion rides the D32 stacking law — stackWave merges
 * it into the one t-sorted spawn queue (spawn overlap is the point) — and it
 * pays TWICE NATURALLY: both waves' kills pay their own bounties through the
 * same per-kill law (D59: no extra modifier). Guarded: a companion already
 * stacking (a rapid double-ring) is never rung twice. The flag lives on the
 * run-scoped legendary state; a fresh run without Twin Moon rings one wave.
 */
function ringTwinMoonCompanion(n) {
  if (!legendaryRun || !legendaryRun.effects.twinMoon || !director) return;
  const n2 = n + 1;
  if (director.activeWaves.includes(n2)) return; // already stacking — never twice
  director.stackWave(n2);
}

/** D51 (§1.3): "Skip sunset" — ends the REMAINING dusk immediately,
 *  INDEPENDENT of the wave call (owner: the game "is too slow sometimes").
 *  day.js skipDusk() fires the same dusk_ended handoff the window expiry
 *  runs, so the wave pours in and the auto serialization holds (a wave rung
 *  early during the dusk is never rung twice). Outside the dusk window: a
 *  no-op with a tip — the button never rings a wave by itself. */
function skipDuskNow() {
  if (!dayCycle || cottage.destroyed) return;
  if (dayCycle.phase !== 'dusk') {
    flashTip(dayCycle.phase === 'day' ? 'No sunset yet — the day is still up' : 'The sunset has passed');
    return;
  }
  dayCycle.skipDusk(); // dusk_ended → the skin's guard starts today's wave
  updateDayHud();
  updateWaveHud();
  updateWavePreview();
}

// --- P7 weapon + day HUD, cottage shop (§1.2, §1.11, §4.7) ------------------
// Bottom-left weapon chip (name/level, mag/reserve, reload state), top-center
// day-phase chip, and the cottage shop panel (F near the cottage). All three
// are signature-guarded per-frame writers — fresh from ANY source (shop
// clicks, bounties, foraging, dusk), never just the input handler (the P6
// render-sync lesson).

const weaphud = document.getElementById('weaphud');
const weaponNameEl = document.getElementById('weaponname');
const weaponAmmoEl = document.getElementById('weaponammo');
const weaponHintEl = document.getElementById('weaphint');
const crosshairEl = document.getElementById('crosshair');
let lastWeaponHud = '';

function updateWeaponHud() {
  if (!weaphud || !weaponCore) return;
  // Crosshair: FPS view only, hidden while scoped (the scope replaces it) —
  // set EVERY frame, outside the text signature guard below.
  crosshairEl.hidden = !(viewManager.mode === 'fps' && !scoped);
  const id = weaponCore.current;
  const w = WEAPONS[id];
  const s = weaponCore.stateOf(id);
  const reserve = s.reserve === Infinity ? '∞' : s.reserve;
  // D64 (V3-D): the pickaxe is a TOOL — no magazine, no reserve, nothing to
  // reload. The chip reads its job instead of an ammo count.
  const state = w.tool
    ? 'tool — 5 hits fell a tree · 3 hits break a cube'
    : weaponCore.reloading
      ? 'RELOADING…'
      : s.mag <= 0
        ? 'EMPTY — R'
        : `${s.mag} / ${reserve}`;
  const sig = `${id}|${s.level}|${state}`;
  if (sig === lastWeaponHud) return;
  lastWeaponHud = sig;
  weaphud.hidden = false;
  weaponNameEl.textContent = `${w.name} L${s.level}`;
  weaponAmmoEl.textContent = state;
  // V2-F: the hint only advertises the scope when the CURRENT weapon has it
  // — "RMB scope" next to a Pip read as a broken binding (the owner report).
  // Owning the Longlook but not holding it names the fix instead.
  // D66: the pickaxe's RMB is the cube placement, so its hint says so.
  weaponHintEl.textContent = w.tool
    ? 'LMB swing · RMB place cube · Q cycle'
    : weaponCore.owned.size > 1
      ? id === 'longlook'
        ? 'Q cycle · R reload · RMB scope'
        : weaponCore.owned.has('longlook')
          ? 'Q cycle · R reload · RMB scope = Longlook'
          : 'Q cycle · R reload'
      : 'LMB fire · R reload';
}

const dayhud = document.getElementById('dayhud');
const dayinfoEl = document.getElementById('dayinfo');
let lastDayHud = '';

function updateDayHud() {
  if (!dayhud || !dayCycle) return;
  let text;
  if (dayCycle.phase === 'day') text = `Day ${dayCycle.day} — Enter: ring the bell`;
  else if (dayCycle.phase === 'dusk') text = `DUSK ${Math.ceil(dayCycle.duskT)} s — wave incoming`;
  else text = `NIGHT — wave ${dayCycle.day}`;
  if (text === lastDayHud) return;
  lastDayHud = text;
  dayhud.hidden = false;
  dayinfoEl.textContent = text;
  dayhud.dataset.phase = dayCycle.phase;
}

const shopEl = document.getElementById('shop');
const shopCoinsEl = document.getElementById('shopcoins');
const shopRowsEl = document.getElementById('shoprows');
const shopMsgEl = document.getElementById('shopmsg');

/** §4.4 reason text for shop refusals. */
const SHOP_REASON = {
  insufficient_coins: 'not enough coins',
  already_owned: 'already owned',
  not_owned: 'buy it first',
  no_upgrades: 'Pip has no upgrades (§4.4)',
  max_level: 'max level (L3)',
  reserve_full: 'reserve already full',
  infinite_reserve: 'Pip\u2019s reserve is infinite (§1.7)',
};

/** Rebuild the shop rows from the live quotes sheet (§4.4 numbers). */
function renderShop() {
  if (!shopEl || !shop) return;
  shopCoinsEl.textContent = `${builder.coins} coins`;
  const rows = [];
  for (const q of shop.quotes()) {
    const w = WEAPONS[q.id];
    const reserve = q.reserveCap === Infinity ? '∞' : q.reserveCap;
    let actions = '';
    if (!q.owned) {
      actions += `<button data-act="buy" data-id="${q.id}">Buy — ${q.buyCost}</button>`;
    } else {
      if (q.upgCost != null) actions += `<button data-act="upgrade" data-id="${q.id}">Upgrade L${q.level + 1} — ${q.upgCost}</button>`;
      if (q.resupplyCost != null) actions += `<button data-act="resupply" data-id="${q.id}">Resupply ${q.resupplyRounds} rnd — ${q.resupplyCost}</button>`;
      if (q.upgCost == null && q.resupplyCost == null) actions += '<span class="shopmax">maxed</span>';
    }
    rows.push(
      `<div class="shoprow${q.id === weaponCore.current ? ' equipped' : ''}">` +
        `<div class="shopname">${w.name} <span class="shoplvl">L${q.level}</span></div>` +
        `<div class="shopstats">mag ${q.mag} · reserve ${q.reserve === Infinity ? '∞' : q.reserve}/${reserve} · dmg ${Math.round(weaponCore.dmgOf(q.id))}</div>` +
        `<div class="shopactions">${actions}</div></div>`,
    );
  }
  shopRowsEl.innerHTML = rows.join('');
}

function shopSay(text) {
  if (shopMsgEl) shopMsgEl.textContent = text;
}

// The shop panel stays fresh while open (the player can still forage with it
// open): rebuild only when the quote sheet actually changed — signature-
// guarded like every other per-frame HUD writer.
let lastShopSig = '';
function refreshShopIfChanged() {
  if (!shopOpen || !shop || !weaponCore) return;
  const parts = WEAPON_ORDER.map((id) => {
    const s = weaponCore.stateOf(id);
    return `${id}:${weaponCore.owned.has(id)}:${s.level}:${s.mag}:${s.reserve}`;
  }).join('|');
  const sig = `${builder.coins}|${weaponCore.current}|${parts}`;
  if (sig === lastShopSig) return;
  lastShopSig = sig;
  renderShop();
}

function toggleShop(force) {
  const open = force != null ? force : !shopOpen;
  shopOpen = open && Boolean(shop);
  if (shopEl) shopEl.hidden = !shopOpen;
  if (shopOpen) {
    // V2-F: the shop owns the mouse — FPS pointer lock must not stay on.
    // Measured defect: under lock every click retargets to the canvas, so
    // the Buy/Upgrade/Resupply buttons were unclickable in FPS view (the
    // owner could not buy the Longlook there at all — half the "RMB scope
    // broken" report). Same hygiene as the pause menu; the controller's
    // click-to-regain path is gated on !shopOpen, so the next canvas click
    // after closing re-locks.
    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
    renderShop();
    shopSay('');
  }
}

// Shop clicks (§1.11): every action goes through the shop core → builder
// ledger (G9 conserved); the panel re-renders from the quotes sheet after.
if (shopRowsEl) {
  shopRowsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.dataset.id;
    const act = btn.dataset.act;
    const r =
      act === 'buy' ? shop.buy(id)
      : act === 'upgrade' ? shop.upgrade(id)
      : shop.resupply(id);
    if (r.ok) {
      shopSay(
        act === 'buy' ? `${WEAPONS[id].name} bought`
        : act === 'upgrade' ? `${WEAPONS[id].name} → L${r.level}`
        : `+${r.rounds} rounds`,
      );
      if (act === 'buy' && weaponCore) {
        // V2-F scope root cause: buying a weapon now EQUIPS it. The shop
        // core only owns (§4.4 law — the core stays gate-driven), so the old
        // flow left the current weapon on the Pip after a Longlook purchase:
        // RMB silently no-oped (setScope requires the Longlook) and the owner
        // read the dead binding as "broken". The viewmodel flips with it.
        weaponCore.select(id);
        if (viewModel) viewModel.setWeapon(id);
      }
      updateBuildHud();
    } else {
      shopSay(SHOP_REASON[r.reason] ?? r.reason);
    }
    renderShop();
  });
}
const shopCloseEl = document.getElementById('shopclose');
if (shopCloseEl) shopCloseEl.addEventListener('click', () => toggleShop(false));

/**
 * §4.7 buff mirror: day.js owns the buff STATE (durations, expiry — G9); this
 * applies the effects to the live player/weapons and undoes them on expiry.
 * Gold Tooth (coins) and War Bloom (tower damage) need no mirror — the income
 * multiplier lives in day.js and the combat hook reads activeBuffs per shot.
 */
function applyBuff(buffId, on) {
  const b = BUFFS[buffId];
  if (!b) return;
  if (b.effect === 'move') {
    if (player) player.setSpeedMul(on ? b.mul : 1);
  } else if (b.effect === 'reload') {
    if (weaponCore) weaponCore.setReloadSpeedMul(on ? b.mul : 1);
  } else if (b.effect === 'reserve' && on) {
    // "instantly fills current weapon's reserve to cap"
    if (weaponCore) weaponCore.fillCurrentReserve();
  }
  if (on) flashTip(`Buff — ${b.name}`);
}

/**
 * One trigger pull (§1.2 LMB, FPS view): eye pose + camera direction into the
 * three-free core; the shot event drives the viewmodel FX (D20) and a D10
 * self-knock shoves the player through the movement sweep — never damage.
 */
const _fireDir = new THREE.Vector3();
function tryFire() {
  if (!weaponCore || !player || !director) return;
  const eye = player.getEyePose();
  camera.getWorldDirection(_fireDir);
  const res = weaponCore.fire({
    origin: { x: eye.pos.x, y: eye.pos.y, z: eye.pos.z },
    dir: { x: _fireDir.x, y: _fireDir.y, z: _fireDir.z },
    enemies: director.enemies,
  });
  if (!res.ok) {
    if (res.reason === 'empty' && res.autoReload) updateWeaponHud();
    return;
  }
  viewModel.shotFx(res.event);
  viewModel.kick(res.event.weapon === 'geranium' ? 1.4 : res.event.weapon === 'thumper' ? 1.1 : 0.55);
  // D64/D65/D66 (V3-D): a pickaxe swing is one hit on the aimed WORLD target
  // (tree / ground voxel / placed cube). The weapons core owns the enemy law
  // (S1 melee damage); the pickaxe core owns the world — same swing, same ray.
  if (res.event.kind === 'fps_swing' && pickaxe) {
    afterPickaxeSwing(
      pickaxe.swing({
        origin: res.event.aim.origin,
        dir: res.event.aim.dir,
        reach: res.event.reach,
      }),
    );
  }
  if (res.event.selfKnock) {
    // D10: the Geranium blast is a shove — displacement through the movement
    // sweep, zero damage (there is no player HP to damage, §1.7).
    const sk = res.event.selfKnock;
    player.shove(sk.dirX * sk.m, sk.dirZ * sk.m);
  }
}

/**
 * D35 (§1.15): step through the cottage door. The active player swaps to the
 * interior controller (bound to the interior world — the §4.1 laws gate the
 * room unchanged); the render loop draws the zero-light interior scene while
 * FPS view is live inside. The build ghost is dropped (the island scene is
 * not rendered inside — §1.5 aim is gated in updateBuildAim) and the shop
 * closes with the swap; F at the interior door steps back out (doInteract).
 */
function enterCottage() {
  if (insideCottage || !interior || !interiorPlayer) return;
  insideCottage = true;
  if (builder) {
    builder.cancel();
    releaseTipLock();
    updateBuildHud();
  }
  toggleShop(false);
  setScope(false);
  fireHeld = false;
  player.setEnabled(false);
  // Enabled unconditionally: the loop only steps the controller in FPS view,
  // and a mid-flight entry must land enabled (the Tab handler re-syncs it).
  interiorPlayer.setEnabled(true);
  player = interiorPlayer;
  flashTip('Inside the cottage — F at the door: step out · F: shop');
}

/** D35 (§1.15): step back out — resume the exterior position in place (the
 *  player never moved while inside; they stand at the door they came through). */
function exitCottage() {
  if (!insideCottage) return;
  insideCottage = false;
  interiorPlayer.setEnabled(false);
  player = homePlayer;
  player.setEnabled(viewManager.mode === 'fps');
  flashTip('Outside the cottage — F at the door: step in');
}

/**
 * F interact (§1.2): D35 first — the cottage door (F in the exterior door
 * zone enters; F in the interior door zone steps out). Then the cottage shop
 * when close enough, otherwise mine the nearest rock in reach (§4.7 "F to
 * mine" — one payout per rock per day). Inside the cottage the shop panel
 * (DOM over the run ledger) stays reachable everywhere except the door zone
 * — the published D35 choice: entering must never lock the shop out.
 */
function doInteract() {
  if (!dayCycle || !player || !island) return;
  if (insideCottage) {
    if (interior && interior.inInnerDoorZone(player.state.pos)) {
      exitCottage();
      return;
    }
    toggleShop();
    return;
  }
  const pos = player.state.pos;
  if (interior && interior.inExteriorDoorZone(pos)) {
    enterCottage();
    return;
  }
  const cot = island.meta.cottage;
  const cc = tileCenter(cot.x, cot.z);
  if (Math.hypot(pos.x - cc.x, pos.z - cc.z) <= SHOP_INTERACT_R) {
    toggleShop();
    return;
  }
  // D60 (Flower Power): F on a glow flower converts it into ONE RANDOM
  // off-road tower at HALF the money needed — the flower in reach wins over
  // the rock (the legendary-gated law first; the rock stays the fallback).
  if (legendaryRun && legendaryRun.effects.flowerPower && scatter && builder) {
    const conv = nearestGlowFlower(pos);
    if (conv) {
      convertFlower(conv);
      return;
    }
  }
  // Nearest fresh rock in mine reach.
  let best = null;
  let bestD = ROCK_MINE_R;
  for (const p of dayCycle.pickups()) {
    if (p.kind !== 'rock' || p.state !== 'fresh') continue;
    const d = Math.hypot(pos.x - p.x, pos.z - p.z);
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  if (best) {
    const r = dayCycle.mine(best.id, pos);
    if (!r.ok && r.reason !== 'too_far') flashTip(`Rock — ${r.reason}`);
  }
}

// --- D60 (Flower Power): the conversion law ----------------------------------

/** The nearest unconsumed glow flower within the F reach (ROCK_MINE_R law). */
function nearestGlowFlower(pos) {
  let best = null;
  let bestD = ROCK_MINE_R;
  for (const r of scatter.glowFlowerRecords()) {
    if (r.consumed) continue;
    const d = Math.hypot(pos.x - r.x, pos.z - r.z);
    if (d <= bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

/**
 * D60: the conversion — draw ONE uniformly-random off-road tower type from the
 * run's stream, price it at 50 % of its L1 cost (through the builder's priced
 * path — Green Thumb reads first), place it on the flower tile (a normal
 * tower: it levels and repairs normally), consume the flower tile (run-scoped
 * — startRun regrows). Atomic on the ledger: a failed placement moves nothing.
 */
function convertFlower(rec) {
  const drawn = legendaryRun.drawTower();
  const cost = conversionCost(drawn, towerCostMul(metaState));
  const res = builder.place(drawn, rec.tileX, rec.tileZ, {
    costOverride: cost,
    ledgerKind: 'debit:flower',
  });
  if (!res.ok) {
    flashTip(
      res.reason === 'insufficient_coins'
        ? `Flower Power — ${TOWERS[drawn].name} costs ${cost} coins`
        : `Flower Power — ${res.reason}`,
    );
    return;
  }
  scatter.consumeGlowFlowerAt(rec.tileX, rec.tileZ);
  flashTip(`Flower Power — ${TOWERS[drawn].name} for ${cost} coins`);
  updateBuildHud();
}

// --- D58 (§1.13/§1.16): the legendary chip + the discovery popup -------------

const legendHudEl = document.getElementById('legendhud');
const legendCountEl = document.getElementById('legendcount');
const legendPopupEl = document.getElementById('legendpopup');
const legendNameEl = document.getElementById('legendname');
const legendEffectEl = document.getElementById('legendeffect');
const legendConfirmEl = document.getElementById('legendconfirm');
const legendTipEl = document.getElementById('legendtip'); // D71: the aim tooltip
let lastLegendTipId = null; // the tooltip's change guard (spot id or null)
let lastLegendHud = '';
let lastLegendFound = -1; // the count-guard cache twin of lastLegendHud (-1 = no run)

/** The §1.13 chip: legendaries found this run, n/5 (D58). */
function updateLegendaryHud() {
  if (!legendHudEl) return;
  // Guard on the COUNT first — chipText allocates a string, and this runs
  // every frame; the string is only built when the chip actually changes.
  const found = legendaryRun ? legendaryRun.foundCount : -1;
  if (found === lastLegendFound) return;
  lastLegendFound = found;
  const txt = legendaryRun ? legendaryRun.chipText : '';
  lastLegendHud = txt;
  if (legendaryRun) {
    legendHudEl.hidden = false;
    if (legendCountEl) legendCountEl.textContent = txt;
  } else {
    legendHudEl.hidden = true;
  }
}

/**
 * D58: a discovery — apply the run-scoped effect on its one chokepoint, hide
 * the marker, PAUSE the sim and show the popup (name, effect, confirm). The
 * popup rides the menu-freeze path (uiMode 'legendary' — the loop gives the
 * sim 0 dt; same open-side hygiene as the pause menu).
 */
function onLegendaryDiscovered(def) {
  const spotIndex = legendaryRun.spots.indexOf(def.spot);
  if (legendaryView && spotIndex >= 0) legendaryView.markFound(spotIndex);
  if (legendaryRun.effects.midasStash && builder) builder.setCreditMul(MIDAS_CREDIT_MUL);
  if (legendaryRun.effects.goldenGeranium) {
    if (weaponCore) weaponCore.setDamageMul(GOLDEN_DMG_MUL);
    if (viewModel) viewModel.setGolden(true);
  }
  if (legendaryRun.effects.redSky) setEnemyHpMul(RED_SKY_HP_MUL);
  // Twin Moon + Flower Power are flags — the ring law and the F law read them.
  openLegendaryPopup(def);
  updateLegendaryHud();
}

function openLegendaryPopup(def) {
  legendaryPopupOpen = true;
  uiMode = 'legendary'; // the menu-freeze path — the sim stops, render stays live
  fireHeld = false;
  setScope(false);
  toggleShop(false);
  if (document.pointerLockElement && document.exitPointerLock) {
    document.exitPointerLock();
  }
  if (legendNameEl) legendNameEl.textContent = def.name;
  if (legendEffectEl) legendEffectEl.textContent = def.effect;
  if (legendPopupEl) legendPopupEl.hidden = false;
}

/** The confirm button resumes the run (D58: "confirm to resume"). */
function closeLegendaryPopup() {
  legendaryPopupOpen = false;
  if (legendPopupEl) legendPopupEl.hidden = true;
  if (uiMode === 'legendary') uiMode = 'game';
}

if (legendConfirmEl) legendConfirmEl.addEventListener('click', closeLegendaryPopup);

/**
 * D36 (§4.9): the bolt turret's elevating head. The committed rig
 * (tower_bolt_l1/l2/l3.glb) is a single node with the barrel baked into the
 * base primitive — read-only inspection found no pitchable group. The steel
 * head housing and the amber muzzle are separate primitives and pitch
 * together around the published trunnion (BOLT_RIG — the same law the
 * combat core's muzzle endpoint uses). The dark barrel body stays
 * horizontal: a model artifact — a rigged barrel group is B3 scope
 * (t_745d1906). Returns the head group, or null when the rig changed shape
 * (loud, never silent — elevation degrades, shots still link in 3D).
 */
function buildBoltHead(m, level) {
  const rig = BOLT_RIG[level] ?? BOLT_RIG[1];
  let housing = null;
  let muzzle = null;
  for (const child of m.children) {
    if (!child.isMesh || !child.geometry) continue;
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    const bb = child.geometry.boundingBox;
    // Amber muzzle: the rig's only emissive primitive.
    const em = child.material?.emissive;
    if (em && (em.r !== 0 || em.g !== 0 || em.b !== 0)) {
      muzzle = child;
      continue;
    }
    // Head housing: floats above the ground and is centred on the model
    // axis (the base primitive touches y = 0; the wood mounts are off-axis).
    if (bb.min.y > 0.05 && Math.abs(bb.min.x + bb.max.x) < 0.05 && Math.abs(bb.min.z + bb.max.z) < 0.05) {
      housing = child;
    }
  }
  if (!housing || !muzzle) {
    console.error(`[D36] bolt turret L${level}: no pitchable head found in the rig — barrel elevation disabled`);
    return null;
  }
  const head = new THREE.Group();
  head.position.set(0, rig.pivotY, rig.pivotZ);
  for (const part of [housing, muzzle]) {
    part.position.set(0, -rig.pivotY, -rig.pivotZ); // geometry stays in model space
    head.add(part);
  }
  m.add(head);
  return head;
}

/**
 * One mesh per placed tower. §4.10/D16: the mesh is the B0 GLB model for the
 * tower's family+level (loaded through the manifest, cloned so geometry and
 * materials are shared); a missing/unloaded model falls back to the level's
 * silhouette box and logs loudly (a refusal is a bug, never a silent swap).
 * Models are authored foot-at-origin, metre-scaled, so placement is a pure
 * translation to the tile top — no scaling. The barrelled towers (bolt turret,
 * whose §4.3 traverse is tracked) rotate to their aim yaw.
 */
function syncTowerMeshes() {
  const reg = builder.placedRegistry();
  for (const [k, m] of towerMeshes) {
    if (!reg.has(k)) {
      scene.remove(m);
      towerMeshes.delete(k);
    }
  }
  for (const [k, rec] of reg) {
    let m = towerMeshes.get(k);
    const fam = TOWER_MODEL_FAMILY[rec.towerId];
    const modelId = fam ? `tower_${fam}_l${rec.level}` : null;
    const template = modelId && modelLoader ? modelLoader.template(modelId) : null;
    // (Re)build when the mesh is missing or the model changed (an upgrade
    // swaps l1→l2→l3 geometry).
    if (!m || m.userData.modelId !== modelId) {
      if (m) scene.remove(m);
      if (template) {
        m = template.clone(true); // shares geometry + material references
        m.userData.modelId = modelId;
      } else {
        console.error(`[P6] no loaded model for ${modelId ?? rec.towerId} — silhouette fallback`);
        m = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ color: TOWER_COLORS[rec.towerId] ?? 0xcccccc }));
        m.userData.modelId = null;
        m.userData.silhouette = silhouetteFor(rec.towerId, rec.level);
      }
      m.userData.isTower = true; // probe/gate counting (the ghost shares unitBox)
      m.userData.tileKey = k; // D27: TD click-selection maps a hit back to a tile
      // D36 (§4.9): the bolt turret's elevating head rides the clone (an
      // upgrade rebuilds it at the new level's trunnion — BOLT_RIG).
      if (template && rec.towerId === 'bolt_turret') {
        const head = buildBoltHead(m, rec.level);
        if (head) m.userData.boltHead = head;
      }
      towerMeshes.set(k, m);
      scene.add(m);
    }
    const c = tileCenter(rec.x, rec.z);
    if (template) {
      m.scale.set(1, 1, 1);
      m.position.set(c.x, rec.y, c.z);
      if (rec.towerId === 'barricade') {
        // D31: the barricade keeps its snapped placement yaw (blocking axis
        // perpendicular to the local path tangent — ghost.js law); it does
        // not track aim.
        m.rotation.y = rec.yaw ?? 0;
      } else {
        // §4.3 traverse made visible: rotate the barrel to the tracked aim.
        const aim = towerCombat ? towerCombat.aimOf(k) : null;
        m.rotation.y = aim == null ? 0 : Math.PI / 2 - aim;
      }
    } else {
      const sil = m.userData.silhouette;
      m.scale.set(sil.w, sil.h, sil.d);
      m.position.set(c.x, rec.y + sil.h / 2, c.z);
      m.rotation.y = rec.towerId === 'barricade' ? (rec.yaw ?? 0) : 0;
    }
    m.visible = true; // D14: a rebuilt tower's mesh must come back
  }
}

/**
 * Per-frame companion to syncTowerMeshes: the barrelled towers rotate to the
 * combat core's tracked aim (§4.3 "traverse 90°/s" made visible). Meshes are
 * synced on place/upgrade only — the yaw is a cheap per-frame read. Towers
 * without a tracked aim (and silhouette fallbacks) keep their authored
 * orientation. D31: the barricade is exempt — its orientation is the snapped
 * placement yaw (blocking axis perpendicular to the local path tangent), set
 * by syncTowerMeshes and never overwritten here.
 */
function syncTowerAims() {
  const reg = builder.placedRegistry();
  for (const [k, m] of towerMeshes) {
    if (!m.userData.modelId) continue;
    const rec = reg.get(m.userData.tileKey ?? k);
    if (rec && rec.towerId === 'barricade') continue;
    const aim = towerCombat.aimOf(k);
    m.rotation.y = aim == null ? 0 : Math.PI / 2 - aim;
    // D36 (§4.9): the bolt head elevates with the tracked pitch — negative
    // because the models' barrels point +z and three's +rotation.x tips +z
    // down; +pitch (target above) must lift the muzzle.
    if (m.userData.boltHead) m.userData.boltHead.rotation.x = -towerCombat.pitchOf(k);
  }
}

/**
 * Per-frame aim: raycast the active view (TD = cursor, FPS = crosshair) at
 * the terrain + placed towers, snap to the 1 m grid, drive the ghost mesh,
 * its green/red validity and the cost tooltip. View-agnostic core below.
 */
function updateBuildAim() {
  if (!builder || !island) return;
  // D35 (§1.15): inside the cottage the island scene is not rendered — no
  // aim, no ghost, no tip (entering already dropped the ghost).
  if (insideCottage) {
    aimTile = null;
    aimValid = null;
    aimTower = null;
    ghostMesh.visible = false;
    setTip(null);
    return;
  }
  if (!builder.ghost.engaged) {
    aimTile = null;
    aimValid = null;
    aimTower = null;
    ghostMesh.visible = false;
    setTip(null);
    return;
  }
  const targets = terrainMeshes.concat([...towerMeshes.values()]);
  if (viewManager.mode === 'fps') {
    raycaster.setFromCamera(CENTER_NDC, camera);
    raycaster.far = FPS_BUILD_REACH_M;
  } else {
    raycaster.setFromCamera(mouseNdc, camera);
    raycaster.far = Infinity;
  }
  // Recursive: tower meshes are GLB Groups (§4.10) whose geometry lives on
  // child meshes; terrain chunks are flat (recursion is a no-op for them).
  const hits = raycaster.intersectObjects(targets, true);
  if (hits.length === 0) {
    aimTile = null;
    aimValid = null;
    aimTower = null;
    ghostMesh.visible = false;
    setTip(builder.ghost.hammer ? 'Hammer — aim at a tower' : null);
    return;
  }
  const p = hits[0].point;
  const t = snapTile(p.x, p.z);
  aimTile = t;
  if (builder.ghost.hammer) {
    aimTower = builder.towerAt(t.x, t.z);
    aimValid = null;
    ghostMesh.visible = false;
    const rec = aimTower;
    if (!rec) setTip('Hammer — aim at a tower');
    else if (rec.level >= 3) setTip(`${TOWERS[rec.towerId].name} L3 — max level`);
    else {
      const cost = TOWERS[rec.towerId].costs[rec.level];
      setTip(`${TOWERS[rec.towerId].name} L${rec.level} → L${rec.level + 1} — ${cost} coins`);
    }
    return;
  }
  // Ghost armed: green/red validity + cost tooltip (§1.5).
  const v = builder.validityAt(builder.ghost.armed, t.x, t.z);
  aimValid = v;
  aimTower = null;
  const sil = silhouetteFor(builder.ghost.armed, 1);
  ghostMesh.visible = true;
  ghostMesh.scale.set(sil.w, sil.h, sil.d);
  const c = tileCenter(t.x, t.z);
  ghostMesh.position.set(c.x, island.surfaceY(t.x, t.z) + sil.h / 2, c.z);
  // D31: the ghost preview shows the barricade's snapped orientation before
  // commit — blocking axis perpendicular to the local path tangent (same law
  // place.js records). Every other tower previews unrotated.
  ghostMesh.rotation.y =
    builder.ghost.armed === 'barricade' ? barricadeYawAt(island, t.x, t.z) : 0;
  ghostMat.color.setHex(v.valid ? 0x35d46a : 0xe84a4a);
  const name = TOWERS[builder.ghost.armed].name;
  setTip(v.valid ? `${name} — ${TOWERS[builder.ghost.armed].costs[0]} coins` : `${name} — blocked: ${REASON_TEXT[v.reason] ?? v.reason}`);
}

// ---------------------------------------------------------------------------
// D64/D65/D66 (V3-D) — the pickaxe cluster's browser half.
//
// The laws live three-free (player/pickaxe.js); this block owns only the
// scene/game wiring: the one emissive cube mesh (S4: MeshBasicMaterial with
// an HDR colour > 1 — bloom catches it, ZERO PointLights), the FPS pickaxe
// aim (ghost preview reused from §1.5), the chunk remesh after a D65 voxel
// edit, and the HUD counter.
// ---------------------------------------------------------------------------

/** One InstancedMesh for every placed cube — one draw call, no lights (S4). */
function createCubeRenderer() {
  // S4 (flagged default): purple, EMISSIVE — material colour + bloom only.
  // MeshBasicMaterial renders raw hex regardless of lighting, and the ×1.55
  // pushes it over the bloom threshold on the HDR composer target so cubes
  // read self-lit at night; the G14 census never moves (no Light object).
  cubeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(CUBE_HEX) });
  cubeMat.color.multiplyScalar(CUBE_EMISSIVE_MUL);
  cubeMesh = new THREE.InstancedMesh(unitBox, cubeMat, CUBE_MAX_PLACED);
  cubeMesh.count = 0;
  cubeMesh.userData.isBuildingCube = true; // probe/G10 tags
  cubeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cubeMesh.frustumCulled = false; // 1 m cells across the island — cheap, always on
  scene.add(cubeMesh);
  syncCubeMeshes();
}

/** Mirror the D66 cube store into the instanced mesh (place / mine / boot). */
function syncCubeMeshes() {
  if (!cubeMesh || !cubes) return;
  const list = cubes.list();
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < list.length && i < CUBE_MAX_PLACED; i++) {
    const c = list[i];
    pos.set(c.x + 0.5, c.y + 0.5, c.z + 0.5); // the cell's centre (§4.1 cube law)
    m.compose(pos, quat, one);
    cubeMesh.setMatrixAt(i, m);
  }
  cubeMesh.count = Math.min(list.length, CUBE_MAX_PLACED);
  cubeMesh.instanceMatrix.needsUpdate = true;
}

/**
 * D65 (§4.8): remesh the ONE 32×32 chunk a voxel edit touched. The chunk
 * geometry is rebuilt by the same world/chunk-mesher.js the boot path and the
 * gates use — no second meshing law. Cheap (≤ 1 chunk per edit).
 */
function remeshChunkAt(x, z) {
  if (!island) return;
  const cx = Math.floor(x / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  // chunkMeshes holds the plain chunk DATA (world/chunk-mesher.js); the three
  // meshes the boot loop wraps around it live in terrainMeshes (the same list
  // the §1.5 aim raycasts) — that is where the geometry swap lands.
  const mesh = terrainMeshes.find(
    (m2) => m2.userData.chunk?.[0] === cx && m2.userData.chunk?.[1] === cz,
  );
  if (!mesh) return;
  const chunk = meshChunk(island, cx, cz);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(chunk.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(chunk.normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(chunk.colors, 3));
  geo.setIndex(new THREE.BufferAttribute(chunk.indices, 1));
  geo.computeBoundingSphere();
  mesh.geometry.dispose();
  mesh.geometry = geo;
  // collision reads the island voxels live (world/collision.js) — nothing to
  // rebuild there; the aim raycast targets the same Mesh object (terrainMeshes
  // holds it, the geometry swap is enough).
}

/** HUD chip: the D65/D66 building-cube inventory (near the weapon chip). */
const cubeHudEl = document.getElementById('cubeshud');
let lastCubeHud = '';
function updateCubeHud() {
  if (!cubeHudEl || !pickaxe) return;
  const n = pickaxe.inventory;
  const sig = `${n}|${viewManager.mode}`;
  if (sig === lastCubeHud) return;
  lastCubeHud = sig;
  cubeHudEl.hidden = viewManager.mode !== 'fps';
  cubeHudEl.textContent = `Cubes ${n}`;
}

/**
 * D66 aim: with the pickaxe in hand (FPS view), the crosshair resolves the
 * live map through the core's voxel DDA — the cube anchor is the empty cell
 * the ray enters from, previewed by the SAME ghost mesh §1.5 uses (green =
 * placeable, red = blocked). Runs only while no §1.5 ghost/hammer is engaged:
 * build mode owns the ghost, the pickaxe owns it otherwise (one mesh, two
 * laws, never both).
 */
function updatePickaxeAim() {
  if (!pickaxe || !island || !player) return;
  const active =
    viewManager.mode === 'fps' &&
    !insideCottage &&
    weaponCore != null &&
    weaponCore.current === 'pickaxe' &&
    builder != null &&
    !builder.ghost.engaged;
  if (!active) {
    if (pickaxeAim) {
      pickaxeAim = null;
      if (builder && !builder.ghost.engaged) ghostMesh.visible = false;
      setTip(null);
    }
    return;
  }
  const eye = player.getEyePose();
  camera.getWorldDirection(_fireDir);
  const res = pickaxe.aim({
    origin: { x: eye.pos.x, y: eye.pos.y, z: eye.pos.z },
    dir: { x: _fireDir.x, y: _fireDir.y, z: _fireDir.z },
    reach: PICKAXE_REACH_M,
  });
  const cell = res.place; // the cube anchor (never inside the struck cell)
  if (!cell) {
    pickaxeAim = res.target ? { target: res.target, place: null, valid: null } : null;
    ghostMesh.visible = false;
    setTip(pickaxe.inventory > 0 ? 'Pickaxe — aim at a surface to place a cube' : null);
    return;
  }
  const v = pickaxe.validityAt(cell.x, cell.y, cell.z);
  pickaxeAim = { target: res.target, place: cell, valid: v };
  ghostMesh.visible = true;
  ghostMesh.scale.set(1, 1, 1); // the cube is exactly one voxel (§4.8)
  ghostMesh.position.set(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
  ghostMesh.rotation.y = 0;
  const canPlace = v.valid && pickaxe.inventory > 0;
  ghostMat.color.setHex(canPlace ? 0x35d46a : 0xe84a4a);
  if (pickaxe.inventory <= 0) setTip('Pickaxe — no cubes (mine the ground: 3 hits = 1 cube)');
  else if (!v.valid) setTip(`Cube — blocked: ${REASON_TEXT[v.reason] ?? v.reason}`);
  else setTip(`Cube — RMB place · ${pickaxe.inventory} in the pocket`);
}

/** D66 RMB: place one aimed cube from the inventory (atomic). */
function doPlaceCube() {
  if (!pickaxe) return;
  if (!pickaxeAim || !pickaxeAim.place) {
    flashTip('Cube — aim at a surface');
    return;
  }
  const c = pickaxeAim.place;
  const r = pickaxe.placeCube(c.x, c.y, c.z);
  if (r.ok) {
    syncCubeMeshes();
    updateCubeHud();
    flashTip(`Cube placed — ${r.inventory} left`);
  } else {
    flashTip(REASON_TEXT[r.reason] ?? r.reason);
  }
}

/** D64/D65 swing bookkeeping: HUD + FX + remesh, from the core's result. */
function afterPickaxeSwing(res) {
  if (!res) return;
  if (res.fell) {
    flashTip(`Tree felled — +${res.credit} coins`);
    updateBuildHud(); // the +50 landed on the ledger
  } else if (res.broke && res.kind === 'voxel') {
    flashTip(`Ground broken — cube ${res.inventory}`);
    updateCubeHud();
  } else if (res.broke && res.kind === 'cube') {
    flashTip(`Cube recovered — ${res.inventory} in the pocket`);
    updateCubeHud();
  } else if (res.reason) {
    flashTip(REASON_TEXT[res.reason] ?? res.reason);
  }
  if (res.ok) updateCubeHud();
}

/**
 * D70a (§1.15/§1.2): publish the door binding where the ambiguity lives.
 * The enter/exit law was always the ONE interact key (D35, G5 [10]) — the
 * owner's in-test finding ("There is no binding for exiting the house !")
 * was the silent zone + the controls list that omitted it: the help row now
 * carries the law (index.html §1.2) and the zone itself answers — standing
 * in a door trigger, F's meaning shows on the tip line. setTip's discipline
 * stands: a flash tip owns the line while locked; away from a zone the line
 * belongs to updateBuildAim (which clears it inside the cottage).
 */
function updateDoorTip() {
  if (!interior || !player || uiMode !== 'game') return;
  if (insideCottage) {
    if (interior.inInnerDoorZone(player.state.pos)) {
      setTip('F — step out through the glass door');
    }
    return; // away from the trigger: updateBuildAim already cleared the line
  }
  if (interior.inExteriorDoorZone(player.state.pos)) {
    setTip('F — step into the cottage');
  }
}

/**
 * D71 (§1.16): the collectible tooltip — when the aim ray rests on an
 * undiscovered legendary gem, the tip shows the collectible's name + effect
 * (the discovery-popup copy, reused from legendaries.js — never a second
 * string source). FPS centre-ray primary (LEGENDARY_AIM_REACH_M); TD hover
 * is the same ray under the cursor, unbounded (the cheapest faithful
 * reading of "aimed at"). Discovered gems are zero-scaled — the instanced
 * raycast cannot hit them, and the found set guards anyway.
 */
function updateLegendaryTip() {
  if (!legendTipEl) return;
  const hide = () => {
    if (lastLegendTipId !== null) {
      lastLegendTipId = null;
      legendTipEl.hidden = true;
    }
  };
  if (uiMode !== 'game' || !legendaryRun || !legendaryView || insideCottage) {
    hide();
    return;
  }
  const fps = viewManager.mode === 'fps';
  raycaster.setFromCamera(fps ? CENTER_NDC : mouseNdc, camera);
  raycaster.far = fps ? LEGENDARY_AIM_REACH_M : Infinity;
  const hits = raycaster.intersectObject(legendaryView.gemMesh, false);
  const hit = hits.length > 0 ? hits[0] : null;
  const spot = hit ? legendaryRun.spots[hit.instanceId] : null;
  if (!spot || legendaryRun.found.has(spot.id)) {
    hide();
    return;
  }
  if (lastLegendTipId === spot.id) return; // change guard — the DOM writes only on a new gem
  lastLegendTipId = spot.id;
  const def = LEGENDARIES[spot.id]; // the discovery-popup copy — one source
  legendTipEl.textContent = '';
  const nameEl = document.createElement('span');
  nameEl.className = 'lname';
  nameEl.textContent = def.name;
  legendTipEl.appendChild(nameEl);
  legendTipEl.appendChild(document.createTextNode(` — ${def.effect}`));
  legendTipEl.hidden = false;
}

/** LMB while build mode is engaged: place (ghost) or upgrade (hammer). */
function doBuildAction() {
  if (!builder || !aimTile) return;
  if (builder.ghost.hammer) {
    if (!aimTower) return;
    const r = builder.upgrade(aimTower.x, aimTower.z);
    if (r.ok) {
      syncTowerMeshes();
      updateBuildHud();
      flashTip(`L${r.level} — ${r.cost} coins`);
    } else {
      flashTip(REASON_TEXT[r.reason] ?? r.reason);
    }
    return;
  }
  if (builder.ghost.armed) {
    const r = builder.place(builder.ghost.armed, aimTile.x, aimTile.z);
    if (r.ok) {
      syncTowerMeshes();
      updateBuildHud();
      flashTip(`${TOWERS[r.towerId].name} placed — ${r.cost} coins`);
    } else {
      flashTip(REASON_TEXT[r.reason] ?? r.reason);
    }
  }
}

/**
 * Placeholder landmark meshes (P5): the two committed landmarks
 * (island.landmarks) — the gate arch the corridor starts at and the cottage
 * it ends at. The real prop .glb meshes swap in at P8 (B1 manifest); until
 * then boxes mark the ends of the fight.
 */
function addLandmarkMeshes() {
  const gate = island.meta.gate;
  const cot = island.meta.cottage;
  const gc = tileCenter(gate.x, gate.z);
  const gy = island.surfaceY(gate.x, gate.z);
  // v2 redraft (D43): the committed landmark yaws — the cottage door turns
  // to the arriving path (meta.cottage.doorYaw, derived from the final
  // approach leg and committed with the data). The model's door faces +Z at
  // rotY 0; the mesh (and, in interior.js, the exterior door zone) turn by it.
  const gateLm = (island.landmarks ?? []).find((l) => l.kind === 'gate_arch');
  const cotLm = (island.landmarks ?? []).find((l) => l.kind === 'cottage');
  // §4.10/D16: the B0 gate_arch + cottage models (foot-at-origin, metre-
  // scaled). A missing model falls back to the old placeholder box and logs
  // loudly — landmarks are structural, never silently absent.
  const gateTemplate = modelLoader ? modelLoader.template('gate_arch') : null;
  if (gateTemplate) {
    const gateMesh = gateTemplate.clone(true);
    gateMesh.position.set(gc.x, gy, gc.z);
    gateMesh.rotation.y = gateLm?.rotY ?? 0;
    gateMesh.userData.isLandmark = true;
    scene.add(gateMesh);
  } else {
    console.error('[P6] no loaded model for gate_arch — placeholder box');
    const gateMesh = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ color: 0x8a6a4a }));
    gateMesh.scale.set(3, 4, 1);
    gateMesh.position.set(gc.x, gy + 2, gc.z);
    gateMesh.userData.isLandmark = true;
    scene.add(gateMesh);
  }

  const cc = tileCenter(cot.x, cot.z);
  const cy = island.surfaceY(cot.x, cot.z);
  const cotTemplate = modelLoader ? modelLoader.template('cottage') : null;
  if (cotTemplate) {
    const cotMesh = cotTemplate.clone(true);
    cotMesh.position.set(cc.x, cy, cc.z);
    cotMesh.rotation.y = cotLm?.rotY ?? 0; // D43: the door faces the path
    cotMesh.userData.isLandmark = true;
    scene.add(cotMesh);
  } else {
    console.error('[P6] no loaded model for cottage — placeholder boxes');
    const cotBase = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ color: 0xe8d8b8 }));
    cotBase.scale.set(4, 2.5, 4);
    cotBase.position.set(cc.x, cy + 1.25, cc.z);
    cotBase.userData.isLandmark = true;
    scene.add(cotBase);
    const cotRoof = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ color: 0xff4fa3 })); // geranium pink (§4.9)
    cotRoof.scale.set(4.6, 1.2, 4.6);
    cotRoof.position.set(cc.x, cy + 3.1, cc.z);
    cotRoof.userData.isLandmark = true;
    scene.add(cotRoof);
  }
}

async function bootIsland() {
  const bootOverlay = document.getElementById('boot');
  try {
    const res = await fetch('data/island.json');
    if (!res.ok) throw new Error(`island.json fetch failed: HTTP ${res.status}`);
    const json = await res.json();
    island = decodeIslandData(json);
    // D66 (V3-D): the building-cube store is ISLAND-LEVEL — created once at
    // boot so placed cubes survive run restarts inside the session, and a
    // fresh boot (page reload) is pristine because data/island.json is never
    // rewritten.
    cubes = createCubeStore();

    // P6 asset loading (§4.10/D16/D19): MANIFEST.json is the ONLY asset
    // contract — every model the game shows resolves through it, and the
    // loader integrates a row only when owner_review=true (integrateRow
    // throws otherwise; G12 proves the refusal). The id list below is
    // DERIVED from the tower catalog, never a hardcoded file list.
    const manRes = await fetch('assets/MANIFEST.json');
    if (!manRes.ok) throw new Error(`MANIFEST.json fetch failed: HTTP ${manRes.status}`);
    assetManifest = await manRes.json();
    modelLoader = createModelLoader({
      fetchBytes: async (rel) => {
        const r = await fetch(rel);
        if (!r.ok) throw new Error(`${rel} fetch failed: HTTP ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      },
      approve: (id) => integrateRow(assetManifest, id),
    });
    const wanted = [];
    for (const id of TOWER_ORDER) {
      const fam = TOWER_MODEL_FAMILY[id];
      for (let lvl = 1; lvl <= 3; lvl++) wanted.push(`tower_${fam}_l${lvl}`);
    }
    wanted.push('cottage', 'gate_arch'); // the two landmarks (§4.10 caps)
    // P7 (§2.3): the five B2 viewmodels + the §4.7 pickup models — ids
    // DERIVED from the weapon/buff catalogs, never a hardcoded file list.
    // Every row is owner-approved (B2 ruling 2026-12-11); the loader refuses
    // anything else (D19), so a flipped row fails loudly here.
    for (const id of WEAPON_ORDER) wanted.push(`viewmodel_${id}`);
    wanted.push('pickup_coin_stash', 'prop_rock');
    for (const b of BUFF_ORDER) wanted.push(`pickup_buff_${b}`);
    // P8 mesh integration (§2.3): the B1 enemy/boss models + the B2 prop kit.
    // Ids DERIVED from the enemy/boss catalogs and the island's own
    // propZones — never a hardcoded file list (same law as the P6 block).
    for (const type of Object.keys(ENEMIES)) wanted.push(enemyModelId(type));
    for (const bossId of Object.keys(BOSSES)) wanted.push(bossModelId(bossId));
    for (const kind of new Set((island.propZones ?? []).map((z) => z.kind))) wanted.push(kind);
    // D35 (§1.15) + v2 redraft (D46): the cottage interior kit; the glow
    // flower list is DERIVED from the manifest (id prefix) so new approved
    // variants load automatically — never a hardcoded file list (same law).
    // The campfire model is no longer requested — campfires are RETIRED
    // (D46: lanterns replace them; the manifest row stays owner-approved but
    // unused, like any retired batch row).
    wanted.push('cottage_interior');
    // D69 (V3-C): the spawn-zone factory dressing — every owner-approved B6
    // row is loaded (DERIVED from the manifest batch, never a hardcoded file
    // list). The layout table places one instance per row.
    const b6Rows = assetManifest.entities.filter((e) => e.batch === 'B6');
    for (const row of b6Rows) wanted.push(row.id);
    const d35FlowerKinds = assetManifest.entities
      .filter((e) => e.id.startsWith('prop_flower_glow'))
      .map((e) => e.id);
    for (const id of d35FlowerKinds) wanted.push(id);
    // D44/D46 (V2-K): the B5 ground-cover batch — the flower field kinds and
    // the two lantern silhouettes, DERIVED from the manifest batch (never a
    // hardcoded file list, same law as every block above). The grass tuft and
    // campfire rows stay in the manifest as retired lineage and are NOT
    // requested (D44/D46: grass tufts retired, campfires retired).
    const b5FlowerKinds = assetManifest.entities
      .filter((e) => e.batch === 'B5' && e.id.startsWith('prop_flower_') && !e.id.startsWith('prop_flower_glow'))
      .map((e) => e.id);
    const b5LanternKinds = assetManifest.entities
      .filter((e) => e.batch === 'B5' && e.id.startsWith('prop_lantern'))
      .map((e) => e.id);
    for (const id of b5FlowerKinds) wanted.push(id);
    for (const id of b5LanternKinds) wanted.push(id);
    // the tall corridor post + the small cottage-yard lamp (both owner-approved)
    const lanternKind = b5LanternKinds.includes('prop_lantern') ? 'prop_lantern' : b5LanternKinds[0];
    const yardLanternKind = b5LanternKinds.includes('prop_lantern_yard')
      ? 'prop_lantern_yard'
      : lanternKind;
    const loaded = await Promise.allSettled(wanted.map((id) => modelLoader.load(id)));
    for (let i = 0; i < loaded.length; i++) {
      if (loaded[i].status === 'rejected') {
        // Loud, never silent: a refused/missing row is a bug — the
        // silhouette/placeholder fallback keeps the game playable meanwhile.
        console.error(`[P6] model ${wanted[i]} failed to load:`, loaded[i].reason);
      }
    }
    console.log(`GERANIUM: ${modelLoader.loadedIds().length}/${wanted.length} manifest models loaded (B0 towers + landmarks, B1 enemies, B2 props/viewmodels/pickups)`);

    const t0 = performance.now();
    chunkMeshes = meshAllChunks(island);
    meshMs = Math.round(performance.now() - t0);
    terrainMeshes.length = 0;
    for (const chunk of chunkMeshes) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(chunk.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(chunk.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(chunk.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(chunk.indices, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, terrainMaterial);
      mesh.userData.isChunkMesh = true;
      mesh.userData.chunk = [chunk.cx, chunk.cz];
      scene.add(mesh);
      terrainMeshes.push(mesh); // build-aim raycast targets (§1.5)
    }
    // V3-A (D67 (b)): the river ribbon (mountain → sea). Built from the
    // COMMITTED course + derived water surface (meta.river), island-level like
    // the terrain — it persists across run restarts (G11 sees no growth).
    riverMesh = buildRiverMesh(island.meta.river);
    scene.add(riverMesh);
    // D66 (V3-D): the building-cube renderer — one emissive InstancedMesh,
    // island-level (cubes persist across run restarts inside the session).
    createCubeRenderer();
    // D35 cottage interior (§1.15): the interior world + zero-light scene,
    // and the second player controller bound to it (door spawn, facing into
    // the room). Built BEFORE the home controller — the D43 doorstep spawn
    // derives from the interior's door zone. Built once; `player` swaps to
    // the interior controller on entry (enterCottage).
    interior = createInterior({ island, modelLoader });
    interiorPlayer = createPlayerController({
      camera,
      dom: renderer.domElement,
      island: interior.world,
      spawn: interior.enterSpawn,
      yaw: interior.enterYaw,
      canRequestLock: () => !shopOpen, // V2-F: the shop panel owns the mouse
    });
    interiorPlayer.setEnabled(false);
    // The FPS controller — inert until the view manager puts us in FPS view
    // (P3: Tab; the P2 click-to-activate seam is gone).
    // D43 (§1.15) door-only entry: the mover walks the island world WRAPPED
    // with the cottage shell as solid cells (interior.js withCottageWalls) —
    // the walls block, the door zone (F) is the only way in/out. The spawn
    // moves off the cottage centre — the shell now occupies it — to the
    // doorstep: the door-zone centre pushed 0.6 m out along the door normal
    // (clear of the wall cells, still inside the trigger zone), facing the
    // gate as before (the corridor stays straight ahead).
    const zone = interior.exteriorDoorZone;
    const doorNrmX = Math.sin(interior.exteriorDoor.yaw);
    const doorNrmZ = Math.cos(interior.exteriorDoor.yaw);
    const spawnX = zone.cx + doorNrmX * 0.6;
    const spawnZ = zone.cz + doorNrmZ * 0.6;
    const gateMeta = island.meta.gate;
    const playerWorld = withCottageWalls(withBuildingCubes(island, cubes));
    player = createPlayerController({
      camera,
      dom: renderer.domElement,
      island: playerWorld,
      spawn: {
        x: spawnX,
        // PLAYER_HALF.y + 0.05 — the spawn settle drops the rest.
        y: island.surfaceY(Math.floor(spawnX), Math.floor(spawnZ)) + 0.95,
        z: spawnZ,
      },
      yaw: Math.atan2(-(gateMeta.x - spawnX), -(gateMeta.z - spawnZ)),
      canRequestLock: () => !shopOpen, // V2-F: the shop panel owns the mouse
    });
    homePlayer = player; // the island controller — exit swaps `player` back
    addLandmarkMeshes();
    // The prop kit (§2.3): island-level scenery, built once — deterministic
    // scatter (fixed seed), instanced per kind × material group, and the
    // real propAt occupancy for the builder (reserved since P4).
    // D69 (V3-C): the factory dressing pads are computed BEFORE the prop kit
    // so trees never grow through a structure (props.js clearPads).
    const factoryDims = Object.fromEntries(b6Rows.map((r) => [r.id, r.dims_m]));
    const factoryPads = resolveFactoryPlacements(island, factoryDims).map((p) => p.pad);
    props = createProps({ scene, island, modelLoader, clearPads: factoryPads });
    // v2 redraft (D44/D46, §1.15): lanterns + flower fields + glow flowers —
    // island-level scenery on the props.js pattern, EMISSIVE-ONLY: zero lights
    // added (G2 asserts the census). The lantern anchors + flower positions
    // are COMMITTED with the island data (meta.lanterns / meta.flowerField —
    // deterministic, published at the D42 layout gate); the glow flowers keep
    // the D35 runtime density scatter (1/1 200). Lantern tiles join the
    // builder's propAt occupancy (flowers stay walkable decoration).
    scatter = createScatter({
      scene,
      island,
      modelLoader,
      glowFlowerKinds: d35FlowerKinds, // D35: 1/1 200 night lights (unchanged)
      flowerFieldKinds: b5FlowerKinds, // D44: the B5 flowers replace the grass tufts
      lanternKind, // D46: the B5 corridor post
      yardLanternKind, // D46: the B5 cottage-yard lamp
      propAt: props ? props.propAt : null,
    });
    // D69 (V3-C): the factory dressing in the D45 spawn zone. Island-level
    // scenery (props.js law), built AFTER the props so the shadow-tagging
    // traverse in atmosphere (below) sees it, and BEFORE the run systems: it
    // is part of the island, never part of a run. Emissive-only — the G14
    // light census does not move.
    factory = createFactoryDressing({
      scene,
      island,
      modelLoader,
      dims: factoryDims,
    });
    // (the D35 interior world + its controller are built above, before the
    // home controller — the doorstep spawn derives from the door zone)
    // P8 atmosphere (§2.3): island-level day/night look + procedural audio.
    // Created after the island meshes exist so its shadow-tagging + wind-sway
    // traverse finds the terrain chunks, landmarks and prop instanced meshes.
    // dayCycle/structWorld are run-level and still null here — the getters are
    // null-safe and default to the day palette until the first run starts.
    atmos = createAtmosphere({
      scene, island, renderer,
      getDayCycle: () => dayCycle,
      getPlayerPos: () => (player ? player.state.pos : null),
      getLights: () => (structWorld ? structWorld.lights() : []),
    });
    // The run-level systems (§1.5 build, §2.3 waves/economy, P7 weapons/day,
    // P8 meta effects) — created here on first boot and by restartRun() on
    // every later run (§4.11: runs are ephemeral, only meta survives).
    startRun();
    // §3.3 G10 stress scene (dev/test hook): ?setup=wave15 boots straight
    // into the wave-15 stress state through the REAL game APIs — setup
    // funds, a full tower kit on legal tiles near the corridor, and the
    // wave-15 spawn. Gates and smokes drive it; the player path never
    // reads this parameter.
    if (new URLSearchParams(location.search).get('setup') === 'wave15') {
      setupWave15Scene();
    }
    readyFlag = true;
    if (bootOverlay) bootOverlay.remove();
    console.log(
      `GERANIUM: island ready — ${chunkMeshes.length} chunks, ` +
        `${chunkMeshes.reduce((a, c) => a + c.triCount, 0).toLocaleString()} tris, ` +
        `meshed in ${meshMs} ms, ${props ? props.total : 0} props placed, ` +
        `${factory ? factory.placements.length : 0} factory structures in the spawn zone ` +
        `(${factory ? factory.drawCalls : 0} draws)`,
    );
  } catch (err) {
    readyFlag = false;
    if (bootOverlay) {
      bootOverlay.textContent = `GERANIUM — island failed to load: ${err.message}`;
    }
    console.error('GERANIUM: island boot failed', err);
  }
}

// --- P8 run lifecycle (§2.3 P8, §1.11/§1.12, §4.11) --------------------------
// startRun creates every run-level system; destroyRun tears them down;
// restartRun is the "New run" path from the run-over/homestead screens. The
// island-level scene (terrain, water, landmarks, the prop kit, the sky rig)
// persists across runs — only the run systems rebuild, and every view layer
// releases its scene ownership on the way out (shared geometry throughout,
// so G11's three restart cycles hold memory within ±2 %).

function startRun() {
  // §1.12 meta effects that apply at run start: the purse raises the starting
  // ledger, Green Thumb discounts every tower price, Bell Ringer lengthens
  // the dusk window. Deep Roots and Scout's Eyes read the live state instead
  // (every dawn / every frame) — buying them mid-homestead applies at once.
  builder = createBuilder({
    island,
    coins: startingCoins(metaState),
    costMul: towerCostMul(metaState),
    // P8: trees block their tile (§1.5); v2 redraft (D46): lantern tiles join
    // the occupancy (flowers stay walkable decoration — scatter.js law).
    propAt:
      props || scatter
        ? (x, z) => Boolean((props && props.propAt(x, z)) || (scatter && scatter.propAt(x, z)))
        : null,
  });
  updateBuildHud();
  // The P5 wave sim (§2.3): the fixed corridor over the committed centerline
  // (D8), the wave director on the §4.1 laws, the cottage as the leak
  // target, and the structure world adapter over the builder registry.
  // Bounties land on builder.credit() — the coin-credit integration point
  // P4 reserved (§1.11).
  corridor = createCorridor(island);
  cottage = createCottage();
  structWorld = createStructureWorld({
    island,
    corridor,
    builder,
    onStructureGone: (key) => {
      const m = towerMeshes.get(key);
      if (m) m.visible = false; // destroyed: hidden; the builder keeps a ruin voucher (D14)
    },
  });
  director = createWaveDirector({
    corridor,
    world: structWorld,
    // D45 (§4.12): the spawn-zone production FX — EVERY mob the zone produces
    // fires a lightning flash + smoke column at the gate (the cave mouth, the
    // zone's production point). VISUAL ONLY, zero audio nodes (owner ruling).
    // The zone check keys on the production point: queue spawns land at the
    // corridor start (inside the zone); Blob fragments and boss summons spawn
    // mid-corridor (outside) and never trigger it — the zone is the only
    // source (G3), so the FX fire exactly on zone production.
    onSpawn: (e) => {
      if (!spawnFx) return;
      if (island.isSpawnZone && !island.isSpawnZone(Math.floor(e.x), Math.floor(e.z))) return;
      const a = spawnFxAnchor(island);
      spawnFx.trigger(a.x, a.y, a.z);
    },
    onCoin: (n) => {
      builder.credit(n, 'bounty'); // §1.11 economy feed (P4 hook)
      updateBuildHud();
    },
    onLeak: (_e, _dmg) => {
      cottage.applySiege(_dmg);
      updateWaveHud();
    },
    onWaveEnd: () => {
      // Dawn (§1.3): bounties already landed per kill; the Beacon income +
      // Barricade repairs are counted here, then the day cycle repopulates
      // the island and advances the counter. A destroyed cottage ends the
      // run — no dawn after it.
      if (!cottage.destroyed && dayCycle) {
        // D32: a wave rung early during dusk (stacked) can clear before
        // dusk_ended flips the cycle to night — the field is clear, so run
        // the dusk window out now (its guard sees today's wave already rung
        // and stays silent) and hand off to dawn as usual. D51: the same
        // "end the dusk now" law the Skip sunset button runs — one method.
        if (dayCycle.phase === 'dusk') dayCycle.skipDusk();
        const beaconIncome = structWorld.dawn();
        if (beaconIncome > 0) {
          builder.credit(beaconIncome, 'dawn:beacon');
          updateBuildHud();
        }
        dayCycle.dawn(beaconIncome);
        // Deep Roots (§1.12): the cottage self-repairs at every dawn — the
        // one repair path §4.1 allows, and only with the meta upgrade.
        const healed = cottage.repair(dawnRegenHp(metaState));
        if (healed > 0) flashTip(`Deep Roots — cottage +${healed} HP`);
      }
      updateWaveHud();
    },
  });
  // --- P7 systems (§2.3 P7, §4.4, §4.7, D10/D15) --------------------------
  // The weapons core is three-free (G8 gates it); the browser skin feeds it
  // the eye pose + the director's field and consumes its shot events.
  weaponCore = createWeaponCore({
    terrainY: (x, z) => island.surfaceY(x, z),
    corridor,
  });
  // D64/D65/D66 (V3-D): the pickaxe core. World edits land on the live island
  // (runtime only — the committed data/island.json is never touched), the coin
  // credit goes through the run's ledger (G9 conservation), and every terrain
  // change remeshes exactly the one chunk it touched.
  pickaxe = createPickaxe({
    island,
    cubes,
    propAt: props ? props.propAt : null,
    towerAt: (x, z) => builder.towerAt(x, z),
    fellTree: props ? (x, z) => props.fellTree(x, z) : null,
    removeVoxel: (x, y, z) => island.removeVoxel(x, y, z),
    credit: (n, kind) => builder.credit(n, kind),
    onTerrainChange: (x, z) => {
      remeshChunkAt(x, z);
      syncCubeMeshes();
      updateCubeHud();
    },
  });
  updateCubeHud();
  shop = createShop({ builder, weapons: weaponCore });
  dayCycle = createDayCycle({
    island,
    builder,
    duskLengthS: duskLengthS(metaState), // Bell Ringer (§1.12): 60/75/90 s
    onEvent: (ev) => {
      if (ev.kind === 'stash' || ev.kind === 'rock') {
        updateBuildHud(); // coins moved through the ledger
        if (ev.kind === 'rock') flashTip(`Mined — +${ev.coins} coins`);
      } else if (ev.kind === 'buff') {
        applyBuff(ev.buffId, true);
      } else if (ev.kind === 'buff_expired') {
        applyBuff(ev.buffId, false);
      } else if (ev.kind === 'idle_triggered') {
        // D53: 120 s of day with no wave activity — the cycle ends on its
        // own. day.js already rung the bell (the NORMAL dusk runs, then the
        // wave); the tip is the player-facing explanation.
        flashTip('No wave activity — the day ends on its own');
      } else if (ev.kind === 'dusk_ended') {
        // D12: dusk over → the wave pours in (wave n = day n). D32: a wave
        // rung early during dusk is never rung twice — the guard keys off
        // the base wave, so a night that stacked past today's number stays
        // quiet and the auto pacing (one wave per night) is unchanged.
        if (!cottage.destroyed && director.phase !== 'running' && director.wave < ev.day) {
          director.startWave(ev.day);
          ringTwinMoonCompanion(ev.day); // D58: the auto-ring rings 2 under Twin Moon
          dayCycle.noteWaveActivity(); // D53: the auto wave start is activity too
        }
      }
    },
  });
  viewModel = createViewModelLayer({ scene, camera, modelLoader });
  viewModel.setWeapon(weaponCore.current);
  pickupMeshes = createPickupMeshes({ scene, island, modelLoader });
  enemySkin = createEnemySkin({ scene, island, lightsProvider: () => structWorld.lights(), modelLoader });
  // V2-F presence (§1.10, D50 + owner report): the TD player body and the
  // damage-state health bars — run-level view systems, torn down with the
  // rest below. The body is procedural (no asset loads); the bars ride the
  // static #healthbars container.
  playerBody = createPlayerBody();
  scene.add(playerBody.group);
  if (healthBarsEl) healthBars = createHealthBars(healthBarsEl);
  // P6 tower combat (§2.3): the three-free core emits one event per shot
  // (§4.3 stats, D14 destruction via the structure world); the FX layer
  // turns events into the §4.9 visible meshes (D20). Combat runs BEFORE
  // the director so kills resolve on the same tick.
  towerFx = createTowerFx({ scene, island, structures: structWorld });
  towerCombat = createTowerCombat({
    structures: structWorld,
    onEvent: (ev) => towerFx.onEvent(ev),
    // D36 (§4.9): shot events are 3D — the target endpoint is the enemy's
    // rendered body centre, straight from the skin's placement law (one law,
    // two readers: the mesh draws the enemy at this y, the tracer ends on it).
    targetYOf: (e) => enemySkin.renderYOf(e),
    // §4.7 War Bloom: towers within 4 tiles of the cottage +15 % damage for
    // one night (day.js owns the state; default null keeps G8's bare DPS).
    dmgMulAt: (x, z) => {
      if (!dayCycle || !dayCycle.activeBuffs.war_bloom) return 1;
      const cot = island.meta.cottage;
      return Math.hypot(x - cot.x, z - cot.z) <= BUFFS.war_bloom.radiusM
        ? BUFFS.war_bloom.mul
        : 1;
    },
  });
  // --- D58–D60 (V2-J): the legendary collectibles + the D45 spawn FX ---------
  // Run-scoped by construction (owner ruling): the run seed derives from the
  // island's seed + the banked run counter (runSeedFor — deterministic per run
  // index, DIFFERENT per run: a fresh run re-rolls the five spots), the state
  // starts with every effect OFF, and destroyRun tears the whole system down.
  // The D59 Red Sky multiplier + the flower consumption reset here too — the
  // run-scoped laws never leak across runs (G13 [13c]/[13j]).
  setEnemyHpMul(1);
  if (scatter) scatter.regrowGlowFlowers();
  legendaryRun = createLegendaryRun({
    island,
    runSeed: runSeedFor(island.meta.seed ?? 0, metaState.runs),
    propAt:
      props || scatter
        ? (x, z) => Boolean((props && props.propAt(x, z)) || (scatter && scatter.propAt(x, z)))
        : null,
  });
  legendaryView = createLegendaryView({ scene, spots: legendaryRun.spots });
  spawnFx = createSpawnFx({ scene, island });
  updateLegendaryHud();
  // Fresh HUD signatures — every chip re-renders from the new run.
  lastBuildHud = '';
  lastWaveHud = '';
  lastWeaponHud = '';
  lastDayHud = '';
  lastShopSig = '';
  runOver = false;
  lastRun = null;
  simClock.start(); // a new run never inherits the last one's time stop
  if (timeStopChip) timeStopChip.hidden = true;
  updateWaveHud();
  updateWeaponHud();
  updateDayHud();
}

/**
 * Tear the run down: tower meshes leave the scene (template clones — shared
 * geometry, no dispose), every view layer releases its pools/meshes, and the
 * run systems null out. The island-level scene persists.
 */
function destroyRun() {
  // §3.3: drop any in-flight warm instance (its meshes are outside the skin's
  // pools) and re-arm the warm-up for the next run's fresh skin instance.
  if (enemySkin && enemySkin.unwarm) enemySkin.unwarm();
  warmFramesLeft = 0;
  warmKey = '';
  for (const m of towerMeshes.values()) scene.remove(m);
  towerMeshes.clear();
  if (enemySkin) enemySkin.destroy();
  if (pickupMeshes) pickupMeshes.destroy();
  if (viewModel) viewModel.destroy();
  if (towerFx) towerFx.destroy();
  // V2-F: the presence layer dies with the run (no zombie body/bars across
  // the restart cycles — the G11-class rule the HUD teardown below follows).
  if (playerBody) playerBody.dispose();
  if (healthBars) healthBars.dispose();
  playerBody = null;
  healthBars = null;
  // D45/D58–D60 (V2-J): the legendary markers + the spawn-zone FX die with
  // the run (G11-stable), the run-scoped collectible state goes with them,
  // and the D59 Red Sky multiplier resets — no effect, spot or FX ever leaks
  // across the restart cycles (G13 [13j] gates the reset points).
  if (legendaryView) legendaryView.destroy();
  if (spawnFx) spawnFx.destroy();
  legendaryView = null;
  spawnFx = null;
  legendaryRun = null;
  setEnemyHpMul(1);
  closeLegendaryPopup();
  if (legendHudEl) legendHudEl.hidden = true;
  lastLegendHud = '';
  lastLegendFound = -1; // the guard cache resets with the run (a 0-found death must not blind the next run's chip)
  if (legendTipEl) legendTipEl.hidden = true; // D71: the aim tooltip dies with the run (no zombie gem copy)
  lastLegendTipId = null;
  rangeRing.visible = false;
  enemySkin = null;
  pickupMeshes = null;
  viewModel = null;
  towerFx = null;
  // Input + aim state resets with the run.
  fireHeld = false;
  setScope(false);
  toggleShop(false);
  releaseTipLock();
  setTip(null);
  aimTile = null;
  aimValid = null;
  aimTower = null;
  ghostMesh.visible = false;
  // §1.13 (D27): the selected-tower panel + palette tooltip die with the run
  // — no zombie state across the restart cycles (G11 class).
  selectedTile = null;
  lastPanelSig = '';
  if (towerPanelEl) towerPanelEl.hidden = true;
  if (paletteTipEl) paletteTipEl.hidden = true;
  lastPaletteSig = '';
  lastWavePrevSig = '';
  if (wavePrevEl) wavePrevEl.hidden = true;
  // D51: the wave buttons die with the run — no zombie HUD across restarts.
  if (waveBtnsEl) waveBtnsEl.hidden = true;
  structWorld = null;
  towerCombat = null;
  director = null;
  cottage = null;
  corridor = null;
  builder = null;
  weaponCore = null;
  shop = null;
  dayCycle = null;
}

/** The "New run" path (§4.11: runs are ephemeral) — full teardown + rebuild. */
function restartRun() {
  // D35 (§1.15): a restart always lands outside — the interior swap is
  // island-level state, so leave it cleanly before the run systems rebuild.
  if (insideCottage) exitCottage();
  destroyRun();
  startRun();
  uiMode = 'game';
  if (pauseEl) pauseEl.hidden = true;
  if (homesteadEl) homesteadEl.hidden = true;
  if (runoverEl) runoverEl.hidden = true;
}

// --- §3.3 G10 stress scene (dev/test hook, ?setup=wave15) --------------------
// Boots straight into the wave-15 stress state through the REAL game APIs:
// setup funds on the ledger, the full 7-family tower kit on legal tiles
// around the corridor midpoint, then director.startWave(15). Nothing here
// fakes a state the game cannot reach — the perf gate measures real frames
// of a real (extreme) run. rearmStressWave() lets a long soak re-arm the
// wave after the kit clears it; it drives the same public APIs.
let setupInfo = null;

function findTowerSpot(family, sx, sz, maxR = 24) {
  // Ring-spiral outward from the seed; place() is atomic, so failed
  // candidates mutate nothing and the first ok wins. One structure per tile
  // is enforced by the game core itself — classifyTile checks 'overlap'
  // before 'path' (CR t_bac04472, pinned by G6 [7]) — so an occupied tile
  // simply fails place() and the spiral moves on. The harness used to keep
  // its own setupUsedTiles set to work around the path-tile overwrite bug;
  // that workaround is obsolete and was removed with the fix.
  for (let r = 0; r <= maxR; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = Math.floor(sx) + dx;
        const z = Math.floor(sz) + dz;
        const res = builder.place(family, x, z);
        if (res.ok) {
          return { x, z, cost: res.cost };
        }
      }
    }
  }
  return null;
}

function setupWave15Scene() {
  if (!builder || !director || !corridor) return;
  setupInfo = { armed: true, wave: 15, towersPlaced: [], towersFailed: [] };
  builder.credit(100000, 'setup:wave15'); // test funds — the ledger stays conserved
  const mid = corridor.positionAt(corridor.lengthM * 0.5);
  for (const family of TOWER_ORDER) {
    const spot = findTowerSpot(family, mid.x, mid.z);
    if (spot) setupInfo.towersPlaced.push({ family, ...spot });
    else setupInfo.towersFailed.push(family);
  }
  director.startWave(15);
  updateWaveHud();
  updateBuildHud();
  console.log(
    `[setup] wave-15 stress scene: ${setupInfo.towersPlaced.length}/${TOWER_ORDER.length} towers, wave running`,
  );
}

/** G10 soak re-arm: re-spawn wave 15 (+ a fresh run if the cottage fell).
 *  Harness-only surface — drives the same public APIs the player path uses. */
function rearmStressWave() {
  if (runOver || !director || !cottage || cottage.destroyed) {
    if (runOver || cottage?.destroyed) {
      restartRun(); // fresh economy/cottage/director (§4.11 run lifecycle)
      setupWave15Scene();
      return true;
    }
    return false;
  }
  if (director.phase === 'running') return false;
  cottage.repair(1e9); // top the siege damage up (capped at max HP)
  director.startWave(15);
  return true;
}

/**
 * Bank a finished run (§1.11/§1.12): Seeds = waves×10 + coins//100 land on
 * the persisted balance, the run-over screen takes over. Called when the
 * cottage falls (the loop watches for it) and when the player quits from the
 * pause menu — both end the run, both bank what was earned.
 */
function endRunNow(cause) {
  if (runOver) return;
  runOver = true;
  // The run-over screen owns the screen from here: the sim freezes and game
  // input is swallowed exactly like the pause menu (§1.10 "pause freezes the
  // world" — the run IS paused, permanently, until the player chooses).
  uiMode = 'runover';
  if (pauseEl) pauseEl.hidden = true;
  if (homesteadEl) homesteadEl.hidden = true;
  const waves = director ? director.cleared : 0;
  const coins = builder ? builder.earned : 0;
  const banked = endRun(metaState, { wavesSurvived: waves, coinsEarned: coins });
  lastRun = { ...banked, cause, waves, coins };
  saveMeta(typeof localStorage !== 'undefined' ? localStorage : null, metaState);
  showRunOver();
}

// --- P8 overlay UI (§1.2 Esc row, §1.12 homestead) ---------------------------
const pauseEl = document.getElementById('pause');
const pauseResumeEl = document.getElementById('pauseresume');
const pauseHomeEl = document.getElementById('pausehome');
const pauseQuitEl = document.getElementById('pausequit');
const homesteadEl = document.getElementById('homestead');
const homeSeedsEl = document.getElementById('homeseeds');
const homeBestEl = document.getElementById('homebest');
const homeRowsEl = document.getElementById('homerows');
const homeMsgEl = document.getElementById('homemsg');
const homeBackEl = document.getElementById('homeback');
const homeNewRunEl = document.getElementById('homenewrun');
const runoverEl = document.getElementById('runover');
const runoverTitleEl = document.getElementById('runovertitle');
const runoverScoreEl = document.getElementById('runoverscore');
const runoverHomeEl = document.getElementById('runoverhome');
const runoverNewEl = document.getElementById('runovernew');
const helpEl = document.getElementById('help'); // §1.2 (D25): F1 help overlay

/**
 * Esc (§1.2): the pause menu — resume, homestead, quit run. Opening it takes
 * the mouse and freezes the world (the loop gives the sim 0 dt while any
 * overlay owns the screen); closing hands everything back.
 */
function togglePause(force) {
  const want = force != null ? force : uiMode === 'game';
  if (want && uiMode !== 'game') return; // an overlay already owns the screen
  if (!want && uiMode !== 'pause') return;
  uiMode = want ? 'pause' : 'game';
  if (pauseEl) pauseEl.hidden = !want;
  if (want) {
    fireHeld = false;
    setScope(false);
    toggleShop(false);
    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }
}

/**
 * F1 (§1.2, D25): the help overlay — lists every control binding. It rides
 * the SAME menu-freeze path as the pause menu: the loop gives the sim 0 dt
 * while any overlay owns the screen (uiMode !== 'game'), render stays live —
 * reading the controls mid-wave must not get you killed. F1 or Esc closes
 * it; Esc precedence: help open → Esc closes help first, else the pause
 * menu. Same open-side hygiene as the pause menu (held trigger, scope and
 * shop dropped; pointer lock released so Esc reaches the page).
 */
function toggleHelp(force) {
  const want = force != null ? force : uiMode === 'game';
  if (want && uiMode !== 'game') return; // an overlay already owns the screen
  if (!want && uiMode !== 'help') return;
  uiMode = want ? 'help' : 'game';
  if (helpEl) helpEl.hidden = !want;
  if (want) {
    fireHeld = false;
    setScope(false);
    toggleShop(false);
    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }
}

/** Rebuild the homestead rows from the live meta state (§1.12 catalog). */
function renderHomestead() {
  if (!homesteadEl) return;
  homeSeedsEl.textContent = `${metaState.seeds} Seeds`;
  homeBestEl.textContent =
    `best — wave ${metaState.best.wave} · ${metaState.best.coins} coins` +
    ` · ${metaState.runs} run${metaState.runs === 1 ? '' : 's'}`;
  const rows = [];
  for (const id of META_ORDER) {
    const u = META_UPGRADES[id];
    const lv = metaState.upgrades[id] ?? 0;
    const maxed = lv >= u.cap;
    const cost = maxed ? null : u.costs[lv];
    const pips = '●'.repeat(lv) + '○'.repeat(u.cap - lv);
    const afford = cost != null && metaState.seeds >= cost;
    rows.push(
      `<div class="shoprow">` +
        `<div class="shopname">${u.name} <span class="shoplvl">${pips}</span></div>` +
        `<div class="shopstats">${u.text}</div>` +
        `<div class="shopactions">${
          maxed
            ? '<span class="shopmax">maxed</span>'
            : `<button data-buy="${id}"${afford ? '' : ' disabled'}>Buy — ${cost} Seeds</button>`
        }</div>` +
        `</div>`,
    );
  }
  homeRowsEl.innerHTML = rows.join('');
  // "New run" only between runs — mid-run the exit is the pause menu's Quit.
  if (homeNewRunEl) homeNewRunEl.hidden = !runOver;
}

function homeSay(text) {
  if (homeMsgEl) homeMsgEl.textContent = text;
}

function openHomestead() {
  homesteadFrom = uiMode === 'runover' ? 'runover' : 'pause';
  uiMode = 'homestead';
  if (pauseEl) pauseEl.hidden = true;
  if (runoverEl) runoverEl.hidden = true;
  renderHomestead();
  homeSay('');
  if (homesteadEl) homesteadEl.hidden = false;
}

function closeHomestead() {
  if (homesteadEl) homesteadEl.hidden = true;
  uiMode = homesteadFrom;
  if (uiMode === 'pause') {
    if (pauseEl) pauseEl.hidden = false;
  } else if (uiMode === 'runover') {
    showRunOver(); // the run-over screen re-takes the screen
  }
}

function showRunOver() {
  if (!runoverEl || !lastRun) return;
  runoverTitleEl.textContent = lastRun.cause === 'quit' ? 'Run abandoned' : 'The cottage fell';
  runoverScoreEl.textContent =
    `wave ${lastRun.waves} · ${lastRun.coins} coins earned · +${lastRun.seeds} Seeds` +
    ` (balance ${lastRun.total})`;
  runoverEl.hidden = false;
}

// Overlay buttons — every action goes through the lifecycle functions above.
if (pauseResumeEl) pauseResumeEl.addEventListener('click', () => togglePause(false));
if (pauseHomeEl) pauseHomeEl.addEventListener('click', openHomestead);
if (pauseQuitEl) {
  pauseQuitEl.addEventListener('click', () => {
    togglePause(false);
    endRunNow('quit');
  });
}
if (homeRowsEl) {
  homeRowsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-buy]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.buy;
    const r = buyUpgrade(metaState, id);
    if (r.ok) {
      saveMeta(typeof localStorage !== 'undefined' ? localStorage : null, metaState);
      homeSay(`${META_UPGRADES[id].name} → L${r.level} — ${r.cost} Seeds`);
      renderHomestead();
    } else {
      homeSay(
        r.reason === 'insufficient_seeds' ? 'not enough Seeds'
        : r.reason === 'maxed' ? 'maxed'
        : r.reason,
      );
    }
  });
}
if (homeBackEl) homeBackEl.addEventListener('click', closeHomestead);
if (homeNewRunEl) homeNewRunEl.addEventListener('click', () => restartRun());
if (runoverHomeEl) runoverHomeEl.addEventListener('click', openHomestead);
if (runoverNewEl) runoverNewEl.addEventListener('click', () => restartRun());

bootIsland();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) composer.setSize(window.innerWidth, window.innerHeight); // D61: the post chain follows the viewport
});

// --- input (§1.2) -----------------------------------------------------------

// Tab: view toggle, edge-triggered through the one physical-code map. The
// controller's own listener preventDefaults the bound code so focus never
// steals it; pointer lock wants a user gesture, so the request rides this
// keydown when the flight heads to FPS (mouse look live mid-flight, §1.10).
// P: time stop (§1.10) — the sim clock freezes, camera/UI/build stay live.
// 1–0 / H: build palette + hammer (§1.2/§1.5, P4) — the builder is live in
// both views and through time stop (D11); it never reads the sim clock.
window.addEventListener('keydown', (e) => {
  const action = KEY_BINDINGS[e.code];
  if (action === undefined) return;
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  if (action === 'pause') {
    // §1.2 Esc: the pause menu — resume, homestead, quit run. Esc also backs
    // out of the homestead; the run-over screen owns its own choice. Esc
    // precedence (D25): help open → Esc closes help first.
    e.preventDefault();
    if (uiMode === 'help') toggleHelp(false);
    else if (uiMode === 'homestead') closeHomestead();
    else if (uiMode === 'pause') togglePause(false);
    else if (uiMode === 'game') togglePause(true);
    return;
  }
  if (action === 'toggleHelp') {
    // §1.2 (D25): F1 toggles the help overlay — in BOTH views, from gameplay
    // or from the open overlay (the browser's own F1 help is suppressed by
    // the preventDefault above + the controller's bound-code guard). While
    // another overlay owns the screen F1 is inert — same guard as the pause.
    e.preventDefault();
    if (uiMode === 'help') toggleHelp(false);
    else if (uiMode === 'game') toggleHelp(true);
    return;
  }
  // P8 + D25: an overlay owns the screen — pause, help, homestead and
  // run-over swallow every game key (the world is frozen behind them;
  // §1.2 Esc row). F1/Esc were handled above, before this gate.
  if (uiMode !== 'game') return;
  if (action === 'toggleView') {
    e.preventDefault();
    // P7: leaving/entering FPS drops the scope + held trigger; the shop is a
    // cottage-side panel — it closes with the view that opened it.
    setScope(false);
    fireHeld = false;
    viewManager.toggleView();
    if (viewManager.mode !== 'fps') toggleShop(false);
    if (!player) return;
    if (viewManager.mode === 'transition' && viewManager.transitionTo === 'fps') {
      player.setEnabled(true);
      // D52 (§1.2 V row — owner ruling): switching TD → FPS resets the sim
      // speed to x1 ("switching to fps view puts it back to 1"). The cycle
      // law itself is untouched; the FPS→TD direction keeps the multiplier.
      simClock.resetSpeed();
      updateSpeedHud();
    } else {
      player.setEnabled(false);
    }
  } else if (action === 'toggleTimeStop') {
    e.preventDefault();
    simClock.toggle();
    if (timeStopChip) timeStopChip.hidden = !simClock.stopped;
  } else if (action === 'cycleSpeed') {
    // D38/D52 (§1.2 V row, §1.10): V cycles the sim speed
    // x1 → x2 → x3 → x4 → x5 → x1 (D52 amends D38's three-step cycle).
    // Fixed-tick substeps — the loop runs N steps per frame, never a
    // multiplied dt (the tick laws + determinism stay valid at EVERY N).
    // P / overlays keep precedence: a frozen clock takes 0 steps at any
    // multiplier, so the freeze always wins while it holds.
    e.preventDefault();
    simClock.cycleSpeed();
    updateSpeedHud();
  } else if (/^arm\d+$/.test(action)) {
    e.preventDefault();
    if (builder) {
      releaseTipLock();
      builder.arm(TOWER_ORDER[Number(action.slice(3)) - 1]);
      updateBuildHud();
    }
  } else if (action === 'hammer') {
    e.preventDefault();
    if (builder) {
      releaseTipLock();
      builder.toggleHammer();
      updateBuildHud();
    }
  } else if (action === 'callWave') {
    e.preventDefault();
    ringWaveOrStack();
  } else if (action === 'reload') {
    // §1.2 (P7): R reloads — draws from the reserve (D15).
    e.preventDefault();
    if (weaponCore && viewManager.mode === 'fps') weaponCore.reload();
  } else if (action === 'cycleWeapon') {
    // §1.2 (P7): Q cycles owned weapons (the wheel does the same in FPS).
    e.preventDefault();
    if (weaponCore && viewManager.mode === 'fps') {
      weaponCore.cycle(1);
      viewModel.setWeapon(weaponCore.current);
    }
  } else if (action === 'interact') {
    // §1.2 (P7): F interact — cottage shop (§1.11) / mine rock (§4.7).
    e.preventDefault();
    doInteract();
  }
});

// Wheel: TD zoom, clamped 30–120 m inside the manager (§1.10). In FPS view
// the wheel cycles owned weapons (§1.2, P7), so TD only zooms.
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    if (uiMode !== 'game') return; // P8: overlays own the screen
    if (viewManager.mode === 'td') {
      e.preventDefault();
      viewManager.wheel(e.deltaY / 100);
    } else if (weaponCore) {
      e.preventDefault();
      weaponCore.cycle(e.deltaY > 0 ? 1 : -1);
      viewModel.setWeapon(weaponCore.current);
    }
  },
  { passive: false },
);

/**
 * Longlook 4× scope (§4.4, §1.2): RMB held in FPS view with the Longlook in
 * hand divides the camera fov; the viewmodel hides while scoped. Any other
 * weapon (or leaving FPS view) drops the scope. V2-F: the scope sight
 * overlay (#scopeoverlay — vignette + reticle) rides the same switch, so the
 * zoom is unmistakable; the caller gates the "can scope" check (the mousedown
 * handler gives feedback when the current weapon cannot).
 */
function setScope(on) {
  const want = Boolean(on) && weaponCore != null && weaponCore.current === 'longlook';
  if (want === scoped) return;
  scoped = want;
  camera.fov = want ? BASE_FOV / WEAPONS.longlook.scopeX : BASE_FOV;
  camera.updateProjectionMatrix();
  if (viewModel) viewModel.setScoped(want);
  if (scopeOverlayEl) scopeOverlayEl.classList.toggle('on', want && viewManager.mode === 'fps');
}

// Drag: grab-the-map pan in TD view (§1.2). Pixels convert to ground metres
// through the camera's own frustum (tdMetersPerPixel — G5-checked). While
// build mode is engaged (§1.5), LMB is the build action instead — the ghost
// never drags the map; RMB cancels ghost/hammer (§1.2). In FPS view (P7) LMB
// fires the weapon (held = automatic fire at the §4.4 rate) and RMB scopes.
// D49 (§1.2 Mouse row): RMB DRAG in TD orbits the rig — free azimuth 360°,
// elevation clamped 20–85° in the manager; the scope stays FPS-only, so the
// two RMB roles never collide (the view gate decides which view is live).
let dragging = false;
let orbiting = false;
let lastX = 0;
let lastY = 0;
let lastOrbitX = 0;
let lastOrbitY = 0;
renderer.domElement.addEventListener('mousedown', (e) => {
  if (uiMode !== 'game') return; // P8: overlays own the screen — no fire/drag/build
  if (e.button === 0) {
    if (builder && builder.ghost.engaged) {
      doBuildAction();
      return;
    }
    if (viewManager.mode === 'td') {
      // §1.13 (D27): TD click on a placed tower selects it (build mode is
      // disengaged here — while engaged, LMB stays the build action above);
      // a click elsewhere deselects and the panel closes.
      selectTowerAtCursor();
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    } else if (!shopOpen) {
      fireHeld = true;
      tryFire();
    }
  } else if (e.button === 2) {
    if (builder && builder.ghost.engaged) {
      releaseTipLock();
      builder.cancel();
      updateBuildHud();
    } else if (viewManager.mode === 'fps') {
      // §4.4 scope — with the V2-F feedback law: the old binding no-oped
      // silently whenever the current weapon was not the Longlook (the owner
      // bought it and RMB "did nothing" — the shop never equipped it either;
      // both halves are fixed). Feedback now names the fix.
      // D66 (V3-D) — RMB is CONTEXTUAL: with the pickaxe in hand it places
      // one aimed building cube from the inventory. Every other weapon law is
      // byte-identical (the Longlook still scopes; the pickaxe has no scope,
      // so the two can never collide — §1.2 RMB row).
      if (weaponCore && weaponCore.current === 'pickaxe') {
        doPlaceCube();
      } else if (weaponCore && weaponCore.current === 'longlook') {
        setScope(true);
      } else if (weaponCore && weaponCore.owned.has('longlook')) {
        flashTip('4× scope — equip the Longlook (Q)');
      } else if (weaponCore) {
        flashTip('4× scope — the Longlook, at the cottage shop');
      }
    } else if (viewManager.mode === 'td') {
      // D49: RMB hold-drag orbits the TD rig.
      orbiting = true;
      lastOrbitX = e.clientX;
      lastOrbitY = e.clientY;
    }
  }
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) fireHeld = false;
  if (e.button === 2) setScope(false);
});

// Cursor NDC for the TD build aim (§1.5: the ghost follows the cursor).
renderer.domElement.addEventListener('mousemove', (e) => {
  const r = renderer.domElement.getBoundingClientRect();
  mouseNdc.set(
    ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1,
    -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1,
  );
});
window.addEventListener('mousemove', (e) => {
  if (orbiting) {
    // D49: RMB drag orbits — drag right swings the rig so the world follows
    // the cursor (the pan's grab-the-map law, rotated), drag up lifts the
    // camera toward top-down. Sensitivity + signs are feel values; the
    // clamps are the law (manager.orbitBy: elevation 20–85°, azimuth free).
    viewManager.orbitBy(
      -(e.clientX - lastOrbitX) * TD_ORBIT_AZ_SENS,
      -(e.clientY - lastOrbitY) * TD_ORBIT_EL_SENS,
    );
    lastOrbitX = e.clientX;
    lastOrbitY = e.clientY;
    return; // the orbit consumes the move — no drag-pan under it
  }
  if (!dragging) return;
  const mpp = tdMetersPerPixel(
    viewManager.zoom,
    camera.fov,
    renderer.domElement.clientHeight || 1,
  );
  viewManager.dragPan(e.clientX - lastX, e.clientY - lastY, mpp);
  lastX = e.clientX;
  lastY = e.clientY;
});
window.addEventListener('mouseup', (e) => {
  dragging = false;
  if (e.button === 2) orbiting = false;
});
window.addEventListener('blur', () => {
  dragging = false;
  orbiting = false;
  setScope(false); // a held RMB must not survive a window switch — the stuck
  // scope was the other half of "broken": blur ate the mouseup, and the fov
  // stayed divided with no way back except another RMB cycle.
});

// Read-only probe hook so browser gates can assert boot/view state (§ house
// rule: ship the debug hook from the first draft). Tests read; never write.
window.GERANIUM = {
  renderer,
  scene,
  camera,
  phase: 'P8',
  get ready() {
    return readyFlag;
  },
  get island() {
    return island;
  },
  get chunkMeshes() {
    return chunkMeshes;
  },
  // D65 (V3-D): the terrain MESH list (chunkMeshes holds the raw chunk data) —
  // the voxel-mining probe asserts the chunk was really remeshed.
  get terrainMeshes() {
    return terrainMeshes;
  },
  // V3-A (D67 (b)): the river ribbon mesh (G2/G3 probes + the render harness).
  get riverMesh() {
    return riverMesh;
  },
  get waterMesh() {
    return water;
  },
  get meshMs() {
    return meshMs;
  },
  get player() {
    return player;
  },
  get view() {
    return viewManager;
  },
  get viewMode() {
    return viewManager.mode;
  },
  // V2-F presence probes (read-only; the gates read/measure the scene objects
  // these return — the D50 draw-call delta, the bar counts, the range ring).
  get playerBody() {
    return playerBody;
  },
  get healthBars() {
    return healthBars;
  },
  get rangeRing() {
    return rangeRing;
  },
  get zoom() {
    return viewManager.zoom;
  },
  get renderFrames() {
    return frames;
  },
  // D38 sim-speed probes (read-only; G5 [12] asserts the tick ratio, the
  // HUD indicator and the P-precedence through these + the real key path;
  // simTick/simTime/timeStopped already existed for the time-stop probes).
  get simSpeed() {
    return simClock.speed;
  },
  get frameDtSum() {
    return frameDtSum; // accumulated real dt — the tick-ratio denominator
  },
  get simTick() {
    return simClock.tick;
  },
  get simTime() {
    return simClock.simTime;
  },
  get timeStopped() {
    return simClock.stopped;
  },
  // P4 build system probes (read-only; browser gates assert these).
  get builder() {
    return builder;
  },
  get buildArmed() {
    return builder ? builder.ghost.armed : null;
  },
  get buildHammer() {
    return builder ? builder.ghost.hammer : false;
  },
  get buildCoins() {
    return builder ? builder.coins : null;
  },
  get buildCount() {
    return builder ? builder.towerCount : 0;
  },
  get aimTile() {
    return aimTile;
  },
  get aimValid() {
    return aimValid ? aimValid.valid : null;
  },
  get aimReason() {
    return aimValid ? aimValid.reason : null;
  },
  get aimTowerTile() {
    return aimTower ? [aimTower.x, aimTower.z] : null;
  },
  get ghostMesh() {
    return ghostMesh;
  },
  // P5 wave-sim probes (read-only; browser gates assert these).
  get director() {
    return director;
  },
  // P6 combat probes (read-only; browser gates assert these).
  get structWorld() {
    return structWorld;
  },
  get towerCombat() {
    return towerCombat;
  },
  get towerFx() {
    return towerFx;
  },
  get corridor() {
    return corridor;
  },
  get wave() {
    return director ? director.wave : 0;
  },
  get wavePhase() {
    return director ? director.phase : 'idle';
  },
  get enemiesAlive() {
    return director ? director.enemies.length : 0;
  },
  get enemySnapshot() {
    return director
      ? director.enemies.map((e) => ({
          uid: e.uid,
          type: e.boss ? `boss:${e.bossId}` : e.type,
          x: e.x,
          z: e.z,
          dist: e.dist,
          hp: e.hp,
          state: e.state,
        }))
      : [];
  },
  get enemyMeshCount() {
    return enemySkin ? enemySkin.meshCount : 0;
  },
  // D36 (§4.9): the enemy skin instance — G5 [11] asserts the tracer
  // endpoint against renderYOf, the body-centre law the combat core
  // consumes (one law, two readers).
  get enemySkin() {
    return enemySkin;
  },
  // P8 mesh-integration probes (read-only; the browser smoke asserts the B1
  // enemies render as instanced GLBs and the B2 prop kit actually placed).
  get propsPlaced() {
    return props ? props.total : 0;
  },
  get propsByKind() {
    return props ? props.byKind() : {};
  },
  get propAt() {
    return props ? props.propAt : null; // tree occupancy (D35 probes: scatter rule)
  },
  // D64/D65/D66 (V3-D) probes (read-only): the pickaxe core owns the target
  // law, the cube store the live registry; the probes drive the SAME swing /
  // placement functions the player path runs.
  get pickaxeCore() {
    return pickaxe;
  },
  get cubeStore() {
    return cubes;
  },
  get cubeMesh() {
    return cubeMesh;
  },
  get cubeCount() {
    return cubes ? cubes.size : 0;
  },
  get cubeInventory() {
    return pickaxe ? pickaxe.inventory : 0;
  },
  get pickaxeAimCell() {
    return pickaxeAim && pickaxeAim.place ? { ...pickaxeAim.place } : null;
  },
  get treesRemaining() {
    return props ? props.treesRemaining : 0;
  },
  get felledTrees() {
    return props ? [...props.felledTiles()] : [];
  },
  // D35 (§1.15) probes (read-only; G2 asserts the scatter + light census,
  // G5 [10] drives the interior through the real F path).
  get inside() {
    return insideCottage;
  },
  get renderTarget() {
    return lastRenderTarget;
  },
  get interior() {
    if (!interior) return null;
    return {
      scene: interior.scene, // G5 [10d]: render + readback in one task (blank-frame law)
      grid: interior.world.grid,
      maxY: interior.world.maxY,
      kitMeshes: interior.kitMeshes,
      lightCount: interior.lightCount(), // D35 law: 0 — emissive-only (§1.15/§4.9)
      exteriorDoor: { ...interior.exteriorDoor },
      exteriorDoorZone: { ...interior.exteriorDoorZone },
      innerDoorZone: { ...interior.innerDoorZone },
    };
  },
  get scatter() {
    if (!scatter) return null;
    return {
      // v2 redraft (D44/D46): campfires retired — lanterns + the committed
      // flower field + the D35 glow flowers (unchanged law). B5 meshes from
      // V2-C; the corridor/yard split is the committed < 9 m law (G2 [2b]).
      lanterns: scatter.lanterns,
      corridorLanterns: scatter.corridorLanterns,
      yardLanterns: scatter.yardLanterns,
      flowers: scatter.flowers,
      flowerByKind: scatter.flowerByKind(),
      glowFlowers: scatter.glowFlowers,
      dryLandTiles: scatter.dryLandTiles,
      targetGlowFlowers: scatter.targetGlowFlowers,
      byKind: scatter.byKind(),
      meshCount: scatter.meshCount,
      // D60 (V2-J): the glow-flower records — the Flower Power conversion
      // targets + the consume/regrow law, read-only probe surface (the gates
      // measure through these, the same law as every other getter above).
      glowFlowerRecords: scatter.glowFlowerRecords,
    };
  },
  get instancedEnemyTypes() {
    return enemySkin ? enemySkin.instancedIds() : [];
  },
  // P8 atmosphere probes (§2.3): read-only state for the browser smoke and
  // the G10/G11 gates. ringBell/initAudio are the only mutators and both are
  // idempotent/no-op-safe (the bell is also fired automatically at dusk).
  // V2-E (D47/D48): the lantern probe + the harness-only setLantern A/B
  // toggle (G14 pixel proof — never a player path), and the published
  // moon/hemi intensities at the current palette state.
  get atmos() {
    if (!atmos) return null;
    return {
      phase: atmos.phase,
      daylight: atmos.daylight,
      fog: scene.fog ? `#${scene.fog.color.getHexString()}` : null,
      audioState: atmos.audioState,
      nightLights: atmos.lightCount(),
      birds: atmos.birdCount(),
      pollen: atmos.pollenCount(),
      sway: atmos.swayCount(),
      shadowEnabled: atmos.shadowEnabled(),
      shadowCasters: atmos.shadowCasters(),
      lantern: atmos.lantern(),
      setLantern: (on) => atmos.setLantern(on),
      moonIntensity: atmos.moonIntensity(),
      hemiIntensity: atmos.hemiIntensity(),
      ringBell: () => atmos.ringBell(),
      initAudio: () => atmos.initAudio(),
      oneShots: atmos.oneShotNodes(),
    };
  },
  // D61 (V2-E) bloom post-stack probe (G14/G10): the shipped default, the
  // live state, the pass chain, and the MSAA state of the composer target.
  // setBloomEnabled is the harness toggle G10 uses to measure the stack delta
  // (the auto-disable law on budget break) — not a player path.
  get bloom() {
    return {
      shippingDefault: BLOOM_ENABLED,
      enabled: bloomEnabled,
      stack: Boolean(composer && renderPass && bloomPass),
      passes: composer ? composer.passes.map((p) => p.constructor.name) : [],
      msaaSamples: composer ? composer.renderTarget1.samples : 0,
      rendererAA: true, // antialias:true at the renderer level (§4.9 AA verify)
      strength: bloomPass ? bloomPass.strength : null,
      radius: bloomPass ? bloomPass.radius : null,
      threshold: bloomPass ? bloomPass.threshold : null,
    };
  },
  setBloomEnabled(on) {
    bloomEnabled = Boolean(on);
  },
  // D61 harness render helper: runs the loop's EXACT render path (composer
  // when enabled, direct otherwise) so probes and the render tools read back
  // what the player sees. A bare renderer.render() would bypass the post
  // stack — anything that re-renders manually MUST use this.
  renderSceneNow(scn) {
    const s = scn || (insideCottage && viewManager.mode === 'fps' && interior ? interior.scene : scene);
    if (s !== scene) camera.updateMatrixWorld(true);
    renderer.info.reset();
    if (composer && bloomEnabled) {
      renderPass.scene = s;
      composer.render(0);
    } else {
      renderer.render(s, camera);
    }
    lastDrawCalls = renderer.info.render.calls;
  },
  // §3.3 G10: draw calls of the last completed frame (renderer.info.render.calls).
  get drawCalls() {
    return lastDrawCalls;
  },
  // §3.3 G11: live resource counts for the leak gate. geometries/textures are
  // the GPU-side counters three keeps; materials/meshes come from a scene walk
  // (unique material uuids — instanced kits share materials on purpose).
  get diag() {
    const mats = new Set();
    let meshes = 0;
    scene.traverse((o) => {
      if (o.isMesh || o.isPoints || o.isLine) {
        meshes++;
        const m = o.material;
        if (Array.isArray(m)) m.forEach((x) => mats.add(x.uuid));
        else if (m) mats.add(m.uuid);
      }
    });
    return {
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      materials: mats.size,
      meshes,
    };
  },
  // §3.3 G10 stress-scene surface (?setup=wave15): what the hook built, and
  // the harness-only re-arm for long soaks. Read-only apart from rearmStress,
  // which drives the real run APIs — see setupWave15Scene's contract.
  get setupScene() {
    return setupInfo;
  },
  rearmStress() {
    return rearmStressWave();
  },
  get cottageHp() {
    return cottage ? cottage.hp : null;
  },
  get cottageDestroyed() {
    return cottage ? cottage.destroyed : null;
  },
  get seeds() {
    return director ? director.seedsAtDawn() : 0;
  },
  get structures() {
    return structWorld ? structWorld.structures() : [];
  },
  // P6 asset loading (§4.10/D16/D19): manifest stats + which B0 models the
  // loader integrated (browser smoke asserts the tower models are real GLBs,
  // not silhouette fallbacks).
  get assetManifest() {
    return assetManifest
      ? { schema: assetManifest.schema, rows: assetManifest.entities.length }
      : null;
  },
  get loadedModels() {
    return modelLoader ? modelLoader.loadedIds() : [];
  },
  get towerModelCount() {
    let n = 0;
    for (const m of towerMeshes.values()) if (m.userData.modelId) n++;
    return n;
  },
  // P7 weapons/economy/day probes (read-only; gates + browser smoke assert).
  get weaponCore() {
    return weaponCore;
  },
  get shop() {
    return shop;
  },
  get shopOpen() {
    return shopOpen; // D35 [10f]: the shop panel stays reachable inside
  },
  // V2-F: the shop's own open/close function — the gates drive the REAL buy
  // click path through it (the auto-equip fix lives in the click handler, so
  // a probe that only calls shop.buy() would miss it).
  get toggleShop() {
    return toggleShop;
  },
  get dayCycle() {
    return dayCycle;
  },
  get dayPhase() {
    return dayCycle ? dayCycle.phase : null;
  },
  get dayNumber() {
    return dayCycle ? dayCycle.day : 0;
  },
  get duskT() {
    return dayCycle ? dayCycle.duskT : 0;
  },
  get currentWeapon() {
    return weaponCore ? weaponCore.current : null;
  },
  get weaponState() {
    if (!weaponCore) return null;
    const s = weaponCore.stateOf(weaponCore.current);
    return { level: s.level, mag: s.mag, reserve: s.reserve, owned: [...weaponCore.owned] };
  },
  get scoped() {
    return scoped;
  },
  get pickupMeshCount() {
    return pickupMeshes ? pickupMeshes.meshCount() : 0;
  },
  get viewmodelMeshCount() {
    return viewModel ? viewModel.meshCount() : 0;
  },
  get shopOpen() {
    return shopOpen;
  },
  get forageToday() {
    return dayCycle
      ? { base: dayCycle.forageBaseToday, earned: dayCycle.forageEarnedToday }
      : null;
  },
  get earned() {
    return builder ? builder.earned : 0;
  },
  // P8 meta/run-lifecycle probes (read-only; G9 [9i] asserts the wiring and
  // G11 drives the restart cycles through the real overlay buttons).
  get metaState() {
    return metaState
      ? { ...metaState, upgrades: { ...metaState.upgrades }, best: { ...metaState.best } }
      : null;
  },
  get seedsBanked() {
    return metaState ? metaState.seeds : 0;
  },
  get uiMode() {
    return uiMode;
  },
  get runOver() {
    return runOver;
  },
  get lastRun() {
    return lastRun;
  },
  get cottage() {
    return cottage;
  },
};

// --- V2-F presence layer (§1.10, D49/D50 + the owner's readability report) --
// Three view-side readers of the live state, one per frame — they read, they
// never simulate:
//   1. the D50 player body — a low-poly figure with the lantern at the
//      player's map position, TD view only (in FPS the viewmodel IS the
//      body, and the camera sits inside the figure's head);
//   2. the placement range ring — the armed tower's L1 range (the §4.3
//      catalog, the same source the tooltip/panel read) flat under the aim
//      tile, both views while the ghost is engaged (§1.10: building works
//      in both);
//   3. the damage-state health bars — mobs + bosses + towers with
//      0 < hp < maxHp, TD view only (§1.10 lists HP bars under the TD view;
//      the owner report extends the law to towers, which boss smashes and
//      Sapper detonations damage, D14). A bar appears once the entity takes
//      damage and hides at full HP / death.
function updatePresence() {
  const mode = viewManager.mode;
  if (playerBody && player) {
    playerBody.update(player.state.pos, player.yaw);
    playerBody.setVisible(mode !== 'fps');
  }
  if (rangeRing) {
    const engaged = Boolean(builder && builder.ghost.engaged && builder.ghost.armed);
    // Single source: the SAME catalog reader the ghost tooltip uses
    // (towerDisplayStats → t.combat.range). Reading the catalog directly
    // missed the combat block and silently hid the ring for every tower.
    const range = engaged ? towerDisplayStats(builder.ghost.armed, 1).range : null;
    if (engaged && range != null && aimTile && island) {
      rangeRing.position.set(
        aimTile.x + 0.5,
        island.surfaceY(aimTile.x, aimTile.z) + 0.06,
        aimTile.z + 0.5,
      );
      rangeRing.scale.set(range, 1, range);
      rangeRing.visible = true;
    } else {
      rangeRing.visible = false;
    }
  }
  if (healthBars) {
    const show = mode !== 'fps' && director && !runOver;
    if (!show) {
      healthBars.setVisible(false);
    } else {
      const entries = [];
      for (const e of director.enemies) {
        if (!(e.hp > 0) || !(e.maxHp > 0) || e.hp >= e.maxHp) continue;
        const y = enemySkin ? enemySkin.renderYOf(e) : 0;
        entries.push({
          x: e.x,
          y: y + (e.boss ? 1.5 : 0.7),
          z: e.z,
          hp: e.hp,
          maxHp: e.maxHp,
          kind: e.boss ? 'boss' : 'mob',
        });
      }
      if (structWorld && island) {
        for (const s of structWorld.structures()) {
          if (s.broken || !(s.hp > 0) || !(s.maxHp > 0) || s.hp >= s.maxHp) continue;
          entries.push({
            x: s.x,
            y: island.surfaceY(Math.floor(s.x), Math.floor(s.z)) + 2.1,
            z: s.z,
            hp: s.hp,
            maxHp: s.maxHp,
            kind: 'tower',
          });
        }
      }
      healthBars.setVisible(entries.length > 0);
      if (entries.length > 0) healthBars.update(entries, camera, renderer);
    }
  }
}

// --- §3.3 heap gate: explicit SHADER-PROGRAM WARM-UP (G10 soak) --------------
// The live-heap band G10 grades (±1.0 MB over the soak) is a LIVE-heap band:
// anything that becomes permanently live inside the window counts as growth.
// three compiles a shader program the FIRST time a (material × light-config)
// combination is drawn — each compile parks a program, its uniform structs,
// uniform locations and shader-source strings in the live heap for the rest
// of the page's life. Measured on the wave-15 soak (2026-12-16, 2 s sampling):
// the first appearance of each enemy type lifted the GC-forced heap in one
// 4-geometry step (13.74 → 14.43 MB, +0.69 MB, draws 171 → 198) — a one-time
// cost that landed INSIDE the soak window purely because the wave spawns its
// types one at a time.
//
// The cost is legitimate and one-time, so it belongs to BOOT/run start, not to
// the soak: this warms every material currently in the scene at the first
// frame it can (renderer.compile traverses ALL objects, not just visible ones,
// so the eagerly-built, still-empty InstancedMeshes for every enemy type and
// boss are covered) and re-warms after each lighting-config change (the
// program cache key carries the light counts + shadow config, so dusk/night
// variants are distinct programs). Nothing is allocated per frame: the key
// short-circuits to one comparison.
let warmKey = '';
let warmStats = { count: 0, last: '' };
let warmFramesLeft = 0; // frames the skin's warm instance stays drawn
function warmPrograms() {
  if (!renderer || !scene || !camera) return;
  // One warm pass per (lighting phase × interior/exterior): the first one waits
  // for the boot frames to settle so the run's real content (enemy kit, towers)
  // is in the scene — a warm over a half-built scene would warm the wrong set.
  if (warmStats.count === 0 && frames <= 90) return;
  const key = `${dayCycle ? dayCycle.phase : 'nophase'}|${insideCottage ? 'in' : 'out'}`;
  if (key === warmKey) return;
  warmKey = key;
  const mats = renderer.compile(scene, camera);
  // A program alone is not the whole first-draw cost: the geometry upload, the
  // VAO binding state and the shadow (MeshDepthMaterial) variant only exist
  // once the type is actually DRAWN. Draw one hidden instance of every
  // catalogued enemy type for the next few frames (applied just before the
  // render, after the skin's own per-frame sync, and retired right after it).
  warmFramesLeft = 3;
  warmStats = { count: warmStats.count + 1, last: key };
  if (typeof console !== 'undefined') console.log(`[warm] ${key}: ${mats ? mats.size : '?'} materials prepared (${warmStats.count} warm pass(es) this page)`);
}
/** Retire the warm instance once its frames have been rendered. */
function endWarmup() {
  if (warmFramesLeft <= 0) return;
  if (--warmFramesLeft === 0 && enemySkin && enemySkin.unwarm) enemySkin.unwarm();
}

// --- main loop ---------------------------------------------------------------
let lastMs = performance.now();
let frames = 0;
let frameDtSum = 0; // D38 probe: accumulated real dt (the tick-ratio denominator)
renderer.setAnimationLoop((nowMs) => {
  const dt = Math.min((nowMs - lastMs) / 1000, FRAME_DELTA_CAP_S);
  lastMs = nowMs;
  frames++;
  frameDtSum += dt;
  // D61: one info reset per frame — the composer's passes accumulate into the
  // same counters (autoReset off), so the G10 draw-call probe sees the whole
  // frame, not just the last pass.
  renderer.info.reset();

  // The simulation clock: 0 while time is stopped (§1.10) OR while an
  // overlay owns the screen (P8 pause/homestead/run-over + D25 help — the
  // world freezes behind it). Camera, UI and build stay on real dt (§1.10).
  //
  // D38 — FIXED-TICK SUBSTEPS: at xN the loop runs N simulation steps per
  // render frame (each step = one simClock.step(dt): tick +1, simTime +=
  // dt). NO dt multiplication: the 60/120 tick laws, determinism (same seed
  // + same step sequence as x1) and every tick-counting gate stay valid;
  // render interpolation is untouched. Time stop + overlays keep
  // precedence: a frozen clock returns 0, the batch ends at 0 steps, and
  // the frozen frame keeps its old single 0-dt pass below.
  let simDt = 0;
  let simSteps = 0;
  if (uiMode === 'game') {
    for (let s = 0; s < simClock.speed; s++) {
      const stepped = simClock.step(dt);
      if (stepped === 0) break; // frozen (P / overlay) — precedence holds
      simDt += stepped;
      simSteps++;
    }
  }
  // One 0-dt pass while frozen (simSteps = 0) — every frozen-frame side
  // effect stays byte-identical to the pre-D38 loop.
  const simPasses = simSteps > 0 ? simSteps : 1;
  const passDt = simSteps > 0 ? dt : 0;

  // TD pan from the held WASD keys (§1.2: WASD pans in TD view).
  if (viewManager.mode === 'td' && player) {
    const k = player.keyState;
    const fwd = (k.forward ? 1 : 0) - (k.back ? 1 : 0);
    const strafe = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    if (fwd !== 0 || strafe !== 0) viewManager.pan(fwd, strafe, dt);
  }

  // The camera flight runs on real time — §1.10: the camera stays live
  // through time stop (the sim clock lands with the time-stop step).
  viewManager.update(dt);
  const mode = viewManager.mode;

  // The builder drives the camera in FPS view; the view manager owns it in
  // TD + transitions. The player simulates only in FPS view (in TD, WASD
  // belongs to the camera — §1.2).
  if (player && mode === 'fps') {
    // D38: whole-sim scaling — the player rides the sim speed too: N fixed
    // steps per frame while the sim runs. Frozen frames keep the old single
    // real-dt pass (the controller has moved through time stop since P3 —
    // D38 does not touch that law; P keeps precedence while frozen).
    const playerPasses = simSteps > 0 ? simSteps : 1;
    for (let s = 0; s < playerPasses; s++) player.update(dt);
  }
  if (player) {
    const eye = player.getEyePose();
    viewManager.setFpsPose(eye.pos, eye.quat); // flights target live shoulders
  }
  if (mode !== 'fps') {
    const pose = viewManager.getPose();
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.quaternion.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
  }

  // Build aim runs on real time in every view (§1.5/§1.10): the ghost, its
  // green/red validity and the cost tooltip follow the active camera —
  // TD cursor or FPS crosshair — through time stop included (D11).
  updateBuildAim();
  updatePickaxeAim(); // D66: the pickaxe's cube ghost while it is in hand
  updateDoorTip(); // D70a: the door trigger answers with F's meaning (§1.15)
  updateLegendaryTip(); // D71: the collectible tooltip under the aim ray (§1.16)
  updateBuildHud(); // coins/tower-count fresh from any source (signature-guarded)
  updateCubeHud(); // D65/D66: the building-cube inventory chip
  updatePalette(); // §1.13 (D27): palette visibility + armed highlight
  updateTowerPanel(); // §1.13 (D27): selected-tower panel (TD click / hammer aim)
  updatePresence(); // V2-F: D50 body + range ring + damage-state HP bars
  warmPrograms(); // §3.3: one-time shader-program cost lands here (boot / phase change), never inside the soak

  // The P5/P6 wave sim (§2.3): structures sync from the builder registry,
  // the tower combat core fires (D20 events → FX meshes), the director
  // integrates the field on the sim clock (frozen = 0 dt), then the skin
  // mirrors entity state into placeholder meshes.
  if (director) {
    structWorld.sync();
    // D38: the combat + director + fx integrations run once per sim
    // substep — fixed tick, never a multiplied dt. passDt is dt while the
    // sim runs and 0 on the frozen pass (the old single-call path); the
    // intra-tick order is unchanged (combat fires on the tick's state,
    // then the director moves the field, then the fx layer advances its
    // sim-time lives — a tracer's visual life scales with sim time, D38).
    for (let s = 0; s < simPasses; s++) {
      towerCombat.update(passDt, director.enemies);
      director.update(passDt);
      towerFx.sync(passDt);
      if (spawnFx) spawnFx.update(passDt); // D45: the FX lives ride the sim clock (D38 law)
    }
    // §3.3 heap contract: the browser consumes shot events through the
    // onEvent callback (towerFx), so the core's pull queue is dead weight
    // here — drain it every frame. Undrained, `pending` retained every
    // event ever emitted (~1.5 KB/s of combat): the G10 soak's reproduced
    // tail drift (CR t_eb4d96b3). The gates consume via drainEvents().
    towerCombat.drainEvents();
    // Registry-driven mesh diff-sync: place/upgrade/destroy/rebuild from ANY
    // path (UI click, API, ruin rebuild) land on screen through one source of
    // truth. Cheap — geometry only rebuilds when the modelId changes.
    syncTowerMeshes();
    syncTowerAims(); // §4.3 traverse made visible (per-frame yaw read)
    // P8 (§1.12): the skin reads the night + Scout's Eyes context — phantoms
    // hide at night unless lit, and shimmer faintly with the meta upgrade.
    enemySkin.sync(director, viewManager.mode, {
      isNight: Boolean(dayCycle && dayCycle.phase === 'night'),
      scout: scoutShimmer(metaState),
    });
    updateWaveHud();
    updateWavePreview(); // §1.13 (D27): next-wave preview, always visible (D27)
    // §1.11 run end (P8): the cottage falling ends the run — bank the Seeds
    // and freeze the world behind the run-over screen (the loop is the only
    // watcher; the pause menu's Quit banks through the same path).
    if (!runOver && cottage.destroyed) endRunNow('cottage');
  }

  // P7 (§2.3): weapons + day loop + shop. The weapon core runs on the sim
  // clock (time stop freezes reloads/rates); the day cycle too; held LMB
  // keeps firing at the §4.4 rate while the trigger is down (FPS view only,
  // never while the shop panel or a build ghost owns the mouse).
  // D38: both ride the fixed-tick substeps — N passes of dt per frame.
  if (weaponCore) {
    for (let s = 0; s < simPasses; s++) weaponCore.update(passDt);
  }
  if (dayCycle && player) {
    for (let s = 0; s < simPasses; s++) dayCycle.update(passDt, player.state.pos);
  }
  if (fireHeld && mode === 'fps' && !shopOpen && !(builder && builder.ghost.engaged)) {
    tryFire();
  }
  if (viewModel) {
    viewModel.setVisible(mode === 'fps');
    viewModel.sync(dt);
  }
  if (pickupMeshes && dayCycle) pickupMeshes.sync(dayCycle, dt);
  // D58 (V2-J): legendary discovery — the §1.2 touch law ("pickup collect is
  // automatic on touch", the PICKUP_COLLECT_R radius): walking onto one of the
  // run's five spots claims it, PAUSES the sim (the popup rides the menu-
  // freeze path — uiMode 'legendary') and shows name + effect + confirm.
  if (uiMode === 'game' && legendaryRun && player) {
    const lpos = player.state.pos;
    const hit = legendaryRun.discover(lpos.x, lpos.z);
    if (hit) onLegendaryDiscovered(hit);
  }
  if (legendaryView) legendaryView.sync(dt); // real time — render dressing (D25 law)
  updateLegendaryHud();
  updateWeaponHud();
  updateDayHud();
  updateSpeedHud(); // D38: sim-speed chip — fresh from ANY source (V, restart)
  refreshShopIfChanged();

  // P8 atmosphere (§2.3): day/night palette, sky, soft shadows, bird boids,
  // wind sway, pollen + procedural audio. Runs on the sim clock so it freezes
  // behind the pause/homestead/run-over overlays (§1.10) and animates with the
  // world during play; null-safe before the first run (day palette).
  // D38: the atmosphere rides the sim clock too — N passes per frame while
  // the sim runs, one 0-dt pass while frozen (it freezes behind the
  // pause/homestead/run-over overlays exactly as before).
  if (atmos) {
    for (let s = 0; s < simPasses; s++) atmos.update(passDt, player ? player.state.pos : null);
  }

  // D35 (§1.15): inside + FPS view renders the zero-light interior scene;
  // everywhere else (island, TD, transitions, inside-in-TD) the island scene
  // renders — the wave sim keeps living behind the cottage door.
  const renderScene = insideCottage && mode === 'fps' && interior ? interior.scene : scene;
  lastRenderTarget = renderScene === scene ? 'island' : 'interior';
  // D43 root cause (the owner's "it is invisible", 2026-12-14): the camera
  // rides as a CHILD of the island scene (viewmodel.js scene.add(camera) —
  // the weapon viewmodel renders as a camera child), and three's render()
  // only auto-updates a PARENTLESS camera's matrixWorld (`camera.parent ===
  // null && camera.matrixWorldAutoUpdate`, three.module.js:17704). The
  // island scene — the camera's parent — is not rendered inside the cottage,
  // so the camera's matrixWorld stayed frozen at the last island pose: the
  // interior scene rendered from island coordinates, the kit sat ~300 m
  // outside the frustum, and every interior frame was background-only (the
  // flat navy the owner saw). G5 [10d] masked it by snapping
  // updateMatrixWorld(true) before its readback; the loop's own frame is the
  // law now — [10d] reads it first. Refresh the camera for any scene the
  // camera does not belong to (the pose itself is already live — the active
  // controller wrote it this frame).
  if (renderScene !== scene) camera.updateMatrixWorld(true);
  // §3.3: the warm instance (if any) is drawn with this frame — applied after
  // the sim/HUD phase so the skin's own sync cannot zero it first.
  if (warmFramesLeft > 0 && enemySkin && enemySkin.warm) enemySkin.warm();
  // D61: the bloom stack renders through the composer when enabled — the
  // island↔interior swap rides the same chain (RenderPass.scene swap), so the
  // post effects follow whichever world is on screen.
  if (composer && bloomEnabled) {
    renderPass.scene = renderScene;
    composer.render(dt);
  } else {
    renderer.render(renderScene, camera);
  }
  lastDrawCalls = renderer.info.render.calls; // G10 probe — all passes of this frame (autoReset off)
  endWarmup(); // §3.3: retire the warm instance after its frames were rendered
  if (frames === 1) {
    const overlay = document.getElementById('boot');
    if (overlay && readyFlag) overlay.remove();
  }
});

console.log(`GERANIUM: boot OK — P5 views + time stop + build + waves + P7 weapons/economy/day loop + P8 meta/homestead/run lifecycle + B1/B2 mesh integration (three r${THREE.REVISION})`);