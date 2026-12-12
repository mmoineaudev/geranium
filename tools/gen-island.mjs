#!/usr/bin/env node
// GERANIUM — island generator (SPEC §4.8, phase P1 step 1).
//
// Deterministic by law (§4.8): integer-hash PRNG only — NO Math.random, no
// Date.now, no platform entropy. The generator runs ONCE; its output
// data/island.json (RLE voxels + path graph + buildable mask + prop spawn
// zones + landmark placements) is committed. Runs load the file; they never
// regenerate (D3, D7). G2 asserts hash stability across runs.
//
// Usage:
//   node tools/gen-island.mjs              generate + write data/island.json
//   node tools/gen-island.mjs --out PATH   write elsewhere (G2 determinism probe)
//   node tools/gen-island.mjs --quiet      no summary output
//   node tools/gen-island.mjs --ascii      print a coarse height map (debug)
//
// World convention (documented once, used everywhere):
//   - grid 384 × 384 (x, z ∈ [0, 384)), 1 voxel = 1 m (§4.1, D3)
//   - voxel row y occupies world cube [y, y+1); column height h(x,z) ∈ [0,24]
//     = number of solid rows; the column top sits at world y = h.
//   - sea level y = 0 (§4.8); land columns have h ∈ [1, 24] ("terrain y ∈ [1,24]")
//   - pond: bowl floor at h = 0, water surface plane at y = 1 ("water level 1 m")
//   - materials: 0 air · 1 stone · 2 dirt · 3 grass · 4 road · 5 sand
//     (water is a committed mask, never a voxel — §4.9 renders it as a plane)
//   - walker surface: for columns without overhangs the surface is the column
//     top; the gate cave carve is the one overhang feature, so walkers use
//     surfaceY = highest solid row with 3 rows of headroom above it (the
//     tunnel floor inside the cave, the column top everywhere else).
//
// Terrain pipeline (all authored per §4.8 / §5.4 O8, applied in this order):
//   radial terrace bands (6/10/14/18 m + quantized noise)
//   → central hill (170,150) peak 22 m r≈40
//   → sunken valley floor 4 m (the road crosses it flush at 4 m, D28 — was a
//     graded 6 m causeway under D26; D28 lowered it so turrets stay legal)
//   → west cliff ridge framing the gate
//   → pond (90,250) r≈12 apron + bowl
//   → cottage plateau (300,300) flattened 12×12 at 8 m
//   → road corridor grading (3 tiles wide, ≈695 m serpentine, gate→cottage)
//   → gate cave-mouth carve following the road
//   → surface materials, masks (path/water/buildable), prop zones, landmarks.

import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ISLAND_GRID,
  TERRAIN_MAX_Y,
  SEA_LEVEL_Y,
  CORRIDOR_WIDTH_TILES,
  CORRIDOR_LENGTH_M,
} from '../src/constants.js';
import { computeSurfaceY } from '../src/world/island.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DEFAULT = path.join(ROOT, 'data', 'island.json');

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const outArg = (() => {
  const i = argv.indexOf('--out');
  return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : OUT_DEFAULT;
})();
const QUIET = argv.includes('--quiet');
const ASCII = argv.includes('--ascii');

// ---------------------------------------------------------------------------
// Deterministic integer-hash PRNG (§4.8 law). Counter-free pure hashes:
// every draw is hash(lattice cell), no stateful LCG, no float seeding, no
// Math.random. Two runs of this file produce bit-identical output.
// ---------------------------------------------------------------------------

const SEED = 20261210; // fixed authoring seed (D7: the map never re-rolls)

function hashU32(x) {
  x = x >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

/** Stable lattice value in [0,1) for integer cell (xi, zi). */
function lattice(seed, xi, zi, salt) {
  let h = (seed ^ salt) >>> 0;
  h = (h ^ Math.imul(xi | 0, 0x27d4eb2d)) >>> 0;
  h = (h ^ Math.imul(zi | 0, 0x9e3779b1)) >>> 0;
  return hashU32(h) / 4294967296;
}

/** Smoothstep value noise over integer lattice cells of `scale` metres. */
function valueNoise(seed, x, z, scale, salt) {
  const xf = x / scale;
  const zf = z / scale;
  const xi = Math.floor(xf);
  const zi = Math.floor(zf);
  const tx = xf - xi;
  const tz = zf - zi;
  const u = tx * tx * (3 - 2 * tx);
  const v = tz * tz * (3 - 2 * tz);
  const h00 = lattice(seed, xi, zi, salt);
  const h10 = lattice(seed, xi + 1, zi, salt);
  const h01 = lattice(seed, xi, zi + 1, salt);
  const h11 = lattice(seed, xi + 1, zi + 1, salt);
  return (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v;
}

/** Quantized terrace noise in {-2..+2} metres (coarse lattice → long RLE runs). */
function terraceNoise(x, z) {
  return Math.round((valueNoise(SEED, x, z, 12, 0x7231) - 0.5) * 5);
}

/** Fine detail noise in {-1..+1} metres. */
function detailNoise(x, z, salt = 0x1f) {
  return Math.round((valueNoise(SEED, x, z, 5, salt) - 0.5) * 2.6);
}

// ---------------------------------------------------------------------------
// Authored island constants (§4.8 / §5.4 O8 — owner-adopted coordinates)
// ---------------------------------------------------------------------------

const A = {
  center: [192, 192],
  // terrace bands by radial distance (metres): d' < 75 → 18, < 115 → 14,
  // < 155 → 10, < 185 → 6, beyond → coast falloff to sea.
  bands: [
    [75, 18],
    [115, 14],
    [155, 10],
    [185, 6],
  ],
  coastFalloff: 0.55, // m of height lost per m beyond the last band
  hill: { x: 170, z: 150, peak: 22, r: 40 }, // central hill, sniper nest
  valley: { floor: 4, reach: 30, flatReach: 16, ramp: 0.55 }, // sunken kill-box
  cliff: { x1: 28, z0: 120, z1: 270, top: 16, blendX: 12 }, // west cliffs
  pond: { x: 90, z: 250, r: 12, apronR: 24, apronH: 5, floorR: 11 },
  cottage: { x: 300, z: 300, plateau: 12, height: 8, blend: 3 },
  gate: { x: 8, z: 192 }, // cave mouth, west cliff edge (D9: one gate only)
  // Road waypoints — D26 serpentine: cave mouth → tunnel exit → south sweep
  // → three switchback rows with 90° U-turns → cottage door. Authored length
  // 694.6 m = 2.23× the straight gate→cottage line (sinuosity ≥ 2.0, D26);
  // the first leg (8,192)→(40,198) is the D8 original — the G3 collision
  // wall test keys off the geometry it grades. The generator resamples at 1 m.
  waypoints: [
    [8, 192], // cave mouth (cliff side, floor 10)
    [40, 198], // tunnel exit — cliff base (D8 leg, preserved)
    [56, 296], // south sweep along the west-middle
    [96, 332], // turn onto the south-coast row
    [276, 332], // row A east
    [290, 332], // U1: east → north (two 90° turns)
    [290, 318], // U1 corner → row B west
    [166, 318], // row B west
    [152, 318], // U2: west → north (two 90° turns)
    [152, 304], // U2 corner → row C east
    [292, 304], // row C east
    [300, 300], // cottage door
  ],
  // Road surface profile over arclength s (m) — D28: cave floor 10 m through
  // the tunnel, a 36 m ramp 10 → 4 m just past the exit (same 1:6 steepness
  // as D26, 2 m lower at the bottom), one constant 4 m ground band for the
  // whole serpentine — flush with the valley floor (D28: the 6 m causeway
  // stood 1–2 m "out of the ground" and its 2 m+ faces broke the slope law
  // for path-adjacent tower tiles), then a 22 m grade 4 → 8 m up to the
  // cottage doorstep (plateau stays 8 m). The last key stretches to the real
  // length. Valley floor and hill are untouched terrain (owner: D26/D28).
  profile: [
    [0, 10], // cave floor (tunnel, s ≈ 0–14)
    [18, 10], // hold at the exit lip
    [54, 4], // ramp 10 → 4 m over 36 m (1:6)
    [672.6, 4], // constant 4 m band — valley floor level, flush (D28)
    [694.6, 8], // final grade 4 → 8 m (1:5.5) up to the doorstep
  ],
  // Gate cave mouth: the carve follows the centerline while x ≤ tunnelX,
  // hollowing a 3-wide × headroom-tall tunnel at road height through the
  // cliff. Columns inside the tunnel zone are NOT graded (they keep the
  // cliff column so the tunnel has a ceiling); the carve floor is the road
  // profile height at that arclength.
  cave: { tunnelX: 22, headroom: 4 },
  landmarkFootprints: {
    gate_arch: 2, // Chebyshev radius excluded from buildable/props
    cottage: 3,
  },
  propDensities: {
    // per 64×64 cell: density × eligible tiles, capped
    prop_grass_tuft: { density: 0.03, cap: 40 },
    prop_flower: { density: 0.015, cap: 25 },
    prop_tree_pine: { density: 0.01, cap: 14 },
    prop_tree_round: { density: 0.01, cap: 14 },
    prop_tree_palm: { density: 0.012, cap: 10 },
    prop_rock: { density: 0.01, cap: 12 },
  },
  cell: 64, // prop-zone cell size (6×6 cells over the island)
};

// ---------------------------------------------------------------------------
// Height field
// ---------------------------------------------------------------------------

const N = ISLAND_GRID; // 384
const H = new Uint8Array(N * N); // column heights, 0..24
const idx = (x, z) => z * N + x;
const inB = (x, z) => x >= 0 && x < N && z >= 0 && z < N;
const hAt = (x, z) => H[idx(x, z)];
const setH = (x, z, v) => {
  H[idx(x, z)] = v < 0 ? 0 : v > TERRAIN_MAX_Y ? TERRAIN_MAX_Y : v;
};

function buildBands() {
  const [cx, cz] = A.center;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - cx, z - cz) + terraceNoise(x, z);
      let h = 0;
      if (d < A.bands[0][0]) h = A.bands[0][1];
      else if (d < A.bands[1][0]) h = A.bands[1][1];
      else if (d < A.bands[2][0]) h = A.bands[2][1];
      else if (d < A.bands[3][0]) h = A.bands[3][1];
      else h = Math.max(0, Math.round(A.bands[3][1] - (d - A.bands[3][0]) * A.coastFalloff));
      setH(x, z, h);
    }
  }
}

function buildHill() {
  const { x: hx, z: hz, peak, r } = A.hill;
  const base = A.bands[0][1]; // hill rises from the innermost band (18 m)
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - hx, z - hz);
      if (d > r) continue;
      const add = Math.round(Math.pow(1 - d / r, 1.6) * (peak - base));
      if (add > 0) setH(x, z, hAt(x, z) + add);
    }
  }
}

// ---------------------------------------------------------------------------
// Road: authored waypoints → 1 m centerline → exact distance-to-polyline
// ---------------------------------------------------------------------------

let CENTERLINE = []; // [{x, z, s}]
let ROAD_LENGTH = 0;
let SEGMENTS = []; // [{x0, z0, dx, dz, len2, s0, len}]

function resampleWaypoints() {
  const pts = [];
  const wp = A.waypoints;
  for (let i = 0; i < wp.length - 1; i++) {
    const [x0, z0] = wp[i];
    const [x1, z1] = wp[i + 1];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.round(segLen));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      pts.push({ x: Math.round(x0 + (x1 - x0) * t), z: Math.round(z0 + (z1 - z0) * t) });
    }
  }
  pts.push({ x: wp[wp.length - 1][0], z: wp[wp.length - 1][1] }); // exact endpoint
  // Official corridor length = the authored waypoint polyline (D26 "≈695 m,
  // adopted length"); the 1 m staircase centerline below is the output/BFS
  // representation and may run marginally longer (integer rounding).
  ROAD_LENGTH = SEG_LEN_TOTAL();
  CENTERLINE = [];
  let s = 0;
  let prev = null;
  for (const p of pts) {
    if (prev && p.x === prev.x && p.z === prev.z) continue;
    if (prev) s += Math.hypot(p.x - prev.x, p.z - prev.z);
    CENTERLINE.push({ x: p.x, z: p.z, s });
    prev = p;
  }
  SEGMENTS = [];
  let acc = 0;
  for (let i = 0; i < wp.length - 1; i++) {
    const [x0, z0] = wp[i];
    const [x1, z1] = wp[i + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    SEGMENTS.push({ x0, z0, dx, dz, len2: dx * dx + dz * dz, s0: acc, len });
    acc += len;
  }
}

function SEG_LEN_TOTAL() {
  let t = 0;
  const wp = A.waypoints;
  for (let i = 0; i < wp.length - 1; i++) {
    t += Math.hypot(wp[i + 1][0] - wp[i][0], wp[i + 1][1] - wp[i][1]);
  }
  return t;
}

/** Exact Euclidean distance + arclength of the nearest point on the road. */
function roadMetrics(x, z) {
  let best = Infinity;
  let bestS = 0;
  for (const sg of SEGMENTS) {
    let t = ((x - sg.x0) * sg.dx + (z - sg.z0) * sg.dz) / sg.len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = sg.x0 + sg.dx * t;
    const pz = sg.z0 + sg.dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      bestS = sg.s0 + t * sg.len;
    }
  }
  return { d: best, s: bestS };
}

function profileH(s) {
  const pts = A.profile.map((p, i) =>
    i === A.profile.length - 1 ? [ROAD_LENGTH, p[1]] : p,
  );
  if (s <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [s0, h0] = pts[i];
    const [s1, h1] = pts[i + 1];
    if (s <= s1) return h0 + ((s - s0) / (s1 - s0)) * (h1 - h0);
  }
  return pts[pts.length - 1][1];
}

function buildValley() {
  const { floor, reach, flatReach, ramp } = A.valley;
  for (let z = 0; z < N; z++) {
    for (let x = 28; x < N; x++) {
      const { d } = roadMetrics(x, z);
      if (d >= reach) continue;
      const target =
        floor + Math.max(0, d - flatReach) * ramp + detailNoise(x, z, 0x51) * 0.7;
      const t = Math.round(target);
      if (t < hAt(x, z)) setH(x, z, t);
    }
  }
}

function buildCliff() {
  const { x1, z0, z1, top, blendX } = A.cliff;
  for (let z = z0; z <= z1; z++) {
    for (let x = 0; x <= x1; x++) {
      // weight: 0 at x = x1+2 → 1 at x = blendX, full cliff for x ≤ blendX
      const w = Math.min(1, Math.max(0, (x1 + 2 - x) / (x1 + 2 - blendX)));
      if (w <= 0) continue;
      const cliffH = top + detailNoise(x, z, 0x9c);
      const h = hAt(x, z);
      setH(x, z, Math.round(h + (cliffH - h) * w));
    }
  }
}

function buildPond() {
  const { x: px, z: pz, r, apronR, apronH, floorR } = A.pond;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - px, z - pz);
      if (d <= apronR) {
        // low apron: flatten the terrace around the pond to a basin floor
        const apron = apronH + detailNoise(x, z, 0x33);
        if (apron < hAt(x, z)) setH(x, z, Math.max(0, apron));
      }
      if (d <= r + 2) {
        // bowl: floor 0 inside floorR, sand rim rising to the apron
        let bowl;
        if (d <= floorR) bowl = 0;
        else if (d <= r) bowl = Math.round(((d - floorR) / (r - floorR)) * 2);
        else bowl = 2 + Math.round((d - r) / 2);
        if (bowl < hAt(x, z)) setH(x, z, bowl);
      }
    }
  }
}

function buildPlateau() {
  const { x: cx, z: cz, plateau, height, blend } = A.cottage;
  const half = plateau / 2;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const dc = Math.max(Math.abs(x - cx), Math.abs(z - cz));
      if (dc <= half) {
        setH(x, z, height);
      } else if (dc <= half + blend) {
        const t = (dc - half) / blend;
        setH(x, z, Math.round(height + (hAt(x, z) - height) * t));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Voxel grid + RLE (§4.8: "RLE voxels")
// ---------------------------------------------------------------------------

// rows are (z, y) with y ∈ [0, TERRAIN_MAX_Y); runs run along x.
// A run packs as  mat * 512 + len  (mat ≤ 5, len ≤ 384 → ≤ 3075, one int).
const voxels = new Uint8Array(N * TERRAIN_MAX_Y * N); // [y][z][x]
const vIdx = (y, z, x) => (y * N + z) * N + x;
const solidAt = (x, y, z) =>
  x >= 0 && x < N && y >= 0 && y < TERRAIN_MAX_Y && z >= 0 && z < N &&
  voxels[vIdx(y, z, x)] !== 0;

// Path mask (3 tiles wide around the centerline) + per-tile road metrics.
const PATH = new Uint8Array(N * N);
const PATH_S = new Float64Array(N * N); // arclength of nearest road point
const PATH_LAT = new Uint8Array(N * N); // lateral distance bucket (0..2)

const inTunnelZone = (x, z) => x <= A.cave.tunnelX; // road runs ~east there

function buildPathMask() {
  const reach = CORRIDOR_WIDTH_TILES / 2 + 0.55; // 1.55 → 3 tiles wide on straights
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const { d, s } = roadMetrics(x, z);
      if (d <= reach) {
        PATH[idx(x, z)] = 1;
        PATH_S[idx(x, z)] = s;
        PATH_LAT[idx(x, z)] = Math.min(2, Math.round(d));
      }
    }
  }
}

function gradeRoad() {
  // Cut/fill: path tiles take the profile height; edge tiles bench halfway
  // to the pre-road terrain so the corridor never ends in a cliff lip.
  // Tunnel-zone tiles are skipped — the cave carve hollows them instead,
  // keeping the cliff column above the tunnel as its ceiling.
  const pre = Uint8Array.from(H); // snapshot before grading
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      if (!PATH[i]) continue;
      if (inTunnelZone(x, z)) continue; // cave carve owns these columns
      const s = PATH_S[i];
      const target = profileH(s);
      const lat = PATH_LAT[i];
      let h;
      if (lat === 0) h = target;
      else h = target + (pre[i] - target) * (lat === 1 ? 0.35 : 0.6);
      // D28 shoulder clamp: the graded road never trenches more than 1 m
      // below the road profile. With the band at the valley floor (4 m) the
      // clamp floor is 3 m — the lowest valley-noise tile — so the grading
      // embeds the road flush with the ground instead of walling a causeway
      // (D26's 6 m band over the 4 m floor walled it: 2 m+ faces).
      h = Math.max(target - 1, h);
      setH(x, z, Math.max(1, Math.round(h)));
    }
  }
}

function flattenPlateau() {
  // The cottage plateau stays flat 12×12 at 8 m even where the road crosses
  // it (the profile meets the plateau at exactly 8 m — §4.8).
  const { x: cx, z: cz, plateau, height } = A.cottage;
  const half = plateau / 2;
  for (let z = cz - half; z <= cz + half; z++) {
    for (let x = cx - half; x <= cx + half; x++) {
      if (inB(x, z)) setH(x, z, height);
    }
  }
}

function fillVoxels() {
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const h = hAt(x, z);
      for (let y = 0; y < h; y++) {
        let m;
        if (y === h - 1) m = surfaceMaterial(x, z);
        else if (y >= h - 3) m = 2; // dirt under the crust
        else m = 1; // stone deep
        voxels[vIdx(y, z, x)] = m;
      }
    }
  }
}

function surfaceMaterial(x, z) {
  if (PATH[idx(x, z)]) return 4; // road
  const h = hAt(x, z);
  if (h <= 2) return 5; // sand: beach + pond rim
  // exposed cliff face → stone
  const neigh = [
    [x + 1, z],
    [x - 1, z],
    [x, z + 1],
    [x, z - 1],
  ];
  for (const [nx, nz] of neigh) {
    if (!inB(nx, nz)) continue;
    if (Math.abs(hAt(nx, nz) - h) >= 2) return 1;
  }
  return 3; // grass
}

function carveCave() {
  // Gate cave mouth: hollow a 3-wide tunnel at road height through the west
  // cliff, following the centerline while x ≤ cave.tunnelX. Open to the west
  // grid edge. The broken stone arch (B0 landmark) frames the mouth.
  const { headroom } = A.cave;
  for (const c of CENTERLINE) {
    if (c.x > A.cave.tunnelX) break;
    const floor = Math.max(1, Math.round(profileH(c.s)));
    for (let z = c.z - 1; z <= c.z + 1; z++) {
      for (let x = c.x; x <= Math.min(N - 1, c.x + 1); x++) {
        for (let y = floor; y < floor + headroom; y++) {
          voxels[vIdx(y, z, x)] = 0;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Masks: water, buildable, slope law
// ---------------------------------------------------------------------------

const WATER = new Uint8Array(N * N); // pond water surface tiles (h == 0 bowl)

function buildWaterMask() {
  const { x: px, z: pz, apronR } = A.pond;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      if (hAt(x, z) === 0 && Math.hypot(x - px, z - pz) <= apronR) {
        WATER[idx(x, z)] = 1;
      }
    }
  }
}

// Slope law (discrete, §4.8 "slope ≤ 30°"): integer 1 m columns cannot
// express sub-metre slopes, so the law discretizes to "no 2 m+ vertical face
// between adjacent columns" — a 1-voxel step is the maximum climb, a 2 m+
// face is a cliff. This is also what the spec's own graded corridor requires.
const SLOPE_MAX_STEP = 1;

function slopeOk(x, z) {
  const h = hAt(x, z);
  const neigh = [
    [x + 1, z],
    [x - 1, z],
    [x, z + 1],
    [x, z - 1],
  ];
  for (const [nx, nz] of neigh) {
    if (!inB(nx, nz)) return false; // island edge: not inside the island
    if (Math.abs(hAt(nx, nz) - h) > SLOPE_MAX_STEP) return false;
  }
  return true;
}

const BUILDABLE = new Uint8Array(N * N);

function landmarkFootprintExcluded(x, z) {
  for (const [kind, rad] of Object.entries(A.landmarkFootprints)) {
    const lm = kind === 'gate_arch' ? A.gate : A.cottage;
    if (Math.max(Math.abs(x - lm.x), Math.abs(z - lm.z)) <= rad) return true;
  }
  return false;
}

function buildBuildableMask() {
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      if (hAt(x, z) < 1) continue; // sea / pond bowl: not inside the island
      if (WATER[i]) continue;
      if (PATH[i]) continue; // road accepts only Barricade + Ember Vent (D8)
      if (landmarkFootprintExcluded(x, z)) continue;
      if (!slopeOk(x, z)) continue;
      BUILDABLE[i] = 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Prop spawn zones (§4.8: zones committed; instances scatter at runtime with
// the cosmetic seed — §1.1 --seed only re-seeds cosmetic RNG)
// ---------------------------------------------------------------------------

function buildPropZones() {
  const cells = Math.ceil(N / A.cell);
  const zones = [];
  for (const [kind, cfg] of Object.entries(A.propDensities)) {
    for (let cz = 0; cz < cells; cz++) {
      for (let cx = 0; cx < cells; cx++) {
        let eligible = 0;
        for (let z = cz * A.cell; z < Math.min(N, (cz + 1) * A.cell); z++) {
          for (let x = cx * A.cell; x < Math.min(N, (cx + 1) * A.cell); x++) {
            const i = idx(x, z);
            const h = hAt(x, z);
            if (h < 1 || WATER[i] || PATH[i]) continue;
            if (landmarkFootprintExcluded(x, z)) continue;
            if (!slopeOk(x, z)) continue;
            const surf = voxels[vIdx(h - 1, z, x)];
            let ok = false;
            switch (kind) {
              case 'prop_grass_tuft':
                ok = surf === 3;
                break;
              case 'prop_flower':
                ok = surf === 3 && h <= 12; // meadow terraces
                break;
              case 'prop_tree_pine':
                ok = surf === 3 && h >= 14; // upper terraces + hill
                break;
              case 'prop_tree_round':
                ok = surf === 3 && h >= 6 && h <= 13; // mid terraces
                break;
              case 'prop_tree_palm':
                ok = surf === 5 && h <= 3; // beach
                break;
              case 'prop_rock':
                ok = surf === 1 && h >= 8; // rocky ground
                break;
            }
            if (ok) eligible++;
          }
        }
        const count = Math.min(cfg.cap, Math.round(eligible * cfg.density));
        if (count > 0) {
          zones.push({
            kind,
            x0: cx * A.cell,
            z0: cz * A.cell,
            x1: Math.min(N, (cx + 1) * A.cell) - 1,
            z1: Math.min(N, (cz + 1) * A.cell) - 1,
            count,
          });
        }
      }
    }
  }
  return zones;
}

// ---------------------------------------------------------------------------
// Path graph output (§4.8: committed as node positions; enemies follow
// node-to-node). Nodes = authored waypoints snapped to the centerline.
// ---------------------------------------------------------------------------

function surfaceYAt(x, z) {
  return computeSurfaceY(voxels, N, TERRAIN_MAX_Y, x, z);
}

function buildPathGraph() {
  const nodes = [];
  for (const [wx, wz] of A.waypoints) {
    let best = CENTERLINE[0];
    let bestD = Infinity;
    for (const c of CENTERLINE) {
      const d = Math.hypot(c.x - wx, c.z - wz);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    nodes.push({ x: best.x, z: best.z, y: surfaceYAt(best.x, best.z) });
  }
  return {
    width: CORRIDOR_WIDTH_TILES,
    lengthM: Math.round(ROAD_LENGTH * 10) / 10,
    nodes,
    centerline: CENTERLINE.map((c) => [c.x, c.z]),
  };
}

// ---------------------------------------------------------------------------
// Generator self-checks — fail loudly rather than commit a broken map
// ---------------------------------------------------------------------------

function selfCheck() {
  const errors = [];
  const err = (m) => errors.push(m);

  // terrain law
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const h = hAt(x, z);
      if (h !== 0 && (h < 1 || h > TERRAIN_MAX_Y)) {
        err(`height out of law at ${x},${z}: ${h}`);
        break;
      }
    }
  }
  // hill peak
  if (hAt(A.hill.x, A.hill.z) !== A.hill.peak) {
    err(`hill peak: got ${hAt(A.hill.x, A.hill.z)}, law says ${A.hill.peak}`);
  }
  // corridor length ≈ 695 m (D26 adopted; band ±10 %)
  if (Math.abs(ROAD_LENGTH - CORRIDOR_LENGTH_M) > CORRIDOR_LENGTH_M * 0.1) {
    err(`corridor length ${ROAD_LENGTH} m outside ±10 % of ${CORRIDOR_LENGTH_M} m`);
  }
  // centerline traversable: consecutive tiles 1-step apart, surface steps ≤ 1
  for (let i = 1; i < CENTERLINE.length; i++) {
    const a = CENTERLINE[i - 1];
    const b = CENTERLINE[i];
    const cheb = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    if (cheb !== 1) err(`centerline not 1-step at ${i}: ${cheb}`);
    if (Math.abs(surfaceYAt(a.x, a.z) - surfaceYAt(b.x, b.z)) > SLOPE_MAX_STEP) {
      err(`centerline surface step > ${SLOPE_MAX_STEP} at ${i}`);
    }
  }
  // every path tile standable (surface ≥ 1, not water)
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      if (PATH[i] && (surfaceYAt(x, z) < 1 || WATER[i])) {
        err(`path tile not standable at ${x},${z}`);
        break;
      }
    }
  }
  // buildable ∩ path = ∅ (D8 mask law)
  for (let i = 0; i < N * N; i++) {
    if (BUILDABLE[i] && PATH[i]) {
      err('buildable mask overlaps path tile');
      break;
    }
  }
  // gate + cottage tiles exist and are road
  if (!PATH[idx(A.gate.x, A.gate.z)]) err('gate tile is not a path tile');
  if (!PATH[idx(A.cottage.x, A.cottage.z)]) err('cottage tile is not a path tile');
  // cave carved: tunnel voxels along the centerline are air
  for (const c of CENTERLINE) {
    if (c.x > A.cave.tunnelX) break;
    const floor = Math.max(1, Math.round(profileH(c.s)));
    for (let z = c.z - 1; z <= c.z + 1; z++) {
      for (let y = floor; y < floor + A.cave.headroom; y++) {
        if (solidAt(c.x, y, z)) {
          err(`cave not carved at ${c.x},${y},${z}`);
          z = 999;
          break;
        }
      }
    }
  }
  // pond water exists
  let waterTiles = 0;
  for (let i = 0; i < N * N; i++) waterTiles += WATER[i];
  if (waterTiles < 100) err(`pond water tiles suspiciously low: ${waterTiles}`);
  // cottage plateau flat 12×12 at 8 m
  let plateauOk = true;
  for (let dz = -6; dz <= 6 && plateauOk; dz++) {
    for (let dx = -6; dx <= 6; dx++) {
      if (hAt(A.cottage.x + dx, A.cottage.z + dz) !== A.cottage.height) {
        plateauOk = false;
        break;
      }
    }
  }
  if (!plateauOk) err('cottage plateau not flat at 8 m');
  return errors;
}

// ---------------------------------------------------------------------------
// RLE encoders (runs pack as mat*512 + len)
// ---------------------------------------------------------------------------

function voxelsToRle() {
  // Row order MUST match the decoder's flat layout vIdx = (y*grid + z)*grid + x:
  // y-major, z-minor, runs along x. (A z-major encoder once shipped here and
  // transposed the decode — G2's surfaces-mask cross-check caught it.)
  const runs = [];
  for (let y = 0; y < TERRAIN_MAX_Y; y++) {
    for (let z = 0; z < N; z++) {
      let runMat = -1;
      let runLen = 0;
      for (let x = 0; x <= N; x++) {
        const m = x < N ? voxels[vIdx(y, z, x)] : -2;
        if (m === runMat) {
          runLen++;
        } else {
          if (runMat >= 0) runs.push(runMat * 512 + runLen);
          runMat = m;
          runLen = 1;
        }
      }
    }
  }
  return runs;
}

function maskToRle(mask) {
  const runs = [];
  for (let z = 0; z < N; z++) {
    let runMat = -1;
    let runLen = 0;
    for (let x = 0; x <= N; x++) {
      const m = x < N ? mask[idx(x, z)] : -2;
      if (m === runMat) {
        runLen++;
      } else {
        if (runMat >= 0) runs.push(runMat * 512 + runLen);
        runMat = m;
        runLen = 1;
      }
    }
  }
  return runs;
}

// ---------------------------------------------------------------------------
// Assemble
// ---------------------------------------------------------------------------

function generate() {
  buildBands();
  resampleWaypoints();
  buildHill();
  buildValley();
  buildCliff();
  buildPond();
  buildPlateau();
  buildPathMask();
  gradeRoad();
  flattenPlateau();
  fillVoxels(); // surface materials need final heights
  carveCave();
  buildWaterMask();
  buildBuildableMask();
  // Walker-surface mask (committed): tunnel floors inside the cave carve,
  // column tops everywhere else. G3 cross-checks it against the voxel recompute.
  const SURF = new Uint8Array(N * N);
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      SURF[idx(x, z)] = computeSurfaceY(voxels, N, TERRAIN_MAX_Y, x, z);
    }
  }
  const propZones = buildPropZones();
  const path = buildPathGraph();

  const errors = selfCheck();
  if (errors.length) {
    console.error('gen-island: SELF-CHECK FAILED');
    for (const e of errors.slice(0, 20)) console.error('  ✗ ' + e);
    process.exit(1);
  }

  const count = (m) => {
    let n = 0;
    for (let i = 0; i < N * N; i++) if (m[i]) n++;
    return n;
  };
  let landTiles = 0;
  for (let i = 0; i < N * N; i++) if (hAt(i % N, Math.floor(i / N)) >= 1) landTiles++;

  const data = {
    schema: 1,
    meta: {
      generator: 'tools/gen-island.mjs',
      seed: SEED,
      grid: N,
      seaLevel: SEA_LEVEL_Y,
      terrainMinY: 1,
      terrainMaxY: TERRAIN_MAX_Y,
      voxelSizeM: 1,
      // D8 mask law, committed with the data (G3 asserts it):
      roadPlaceable: ['barricade', 'ember_vent'],
      slopeLaw: 'maxdh<=1', // discrete form of §4.8 "slope ≤ 30°" (see header)
      hill: { x: A.hill.x, z: A.hill.z, peak: A.hill.peak, r: A.hill.r },
      valley: { floor: A.valley.floor },
      pond: { x: A.pond.x, z: A.pond.z, r: A.pond.r, waterLevelY: 1 },
      gate: { x: A.gate.x, z: A.gate.z },
      cottage: {
        x: A.cottage.x,
        z: A.cottage.z,
        plateau: A.cottage.plateau,
        height: A.cottage.height,
      },
      corridorLengthM: path.lengthM,
      corridorWidthTiles: CORRIDOR_WIDTH_TILES,
      landTiles,
      pathTiles: count(PATH),
      waterTiles: count(WATER),
      buildableTiles: count(BUILDABLE),
    },
    voxels: {
      encoding: 'rle',
      pack: 'mat*512+len',
      dims: [N, TERRAIN_MAX_Y, N], // rows (y, z), runs along x, y ∈ [0, 24)
      rowOrder: 'y-major, z-minor', // matches decoder vIdx = (y*grid+z)*grid+x
      runs: voxelsToRle(),
    },
    masks: {
      encoding: 'rle',
      pack: 'mat*512+len',
      dims: [N, N],
      path: maskToRle(PATH),
      water: maskToRle(WATER),
      buildable: maskToRle(BUILDABLE),
      surfaces: maskToRle(SURF), // walker surface per tile (0..24)
    },
    path,
    landmarks: [
      { kind: 'gate_arch', x: A.gate.x, z: A.gate.z, rotY: 0 },
      { kind: 'cottage', x: A.cottage.x, z: A.cottage.z, rotY: 0 },
    ],
    propZones,
  };

  return { data, text: JSON.stringify(data) };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const { data, text } = generate();
mkdirSync(path.dirname(outArg), { recursive: true });
writeFileSync(outArg, text);

if (ASCII) {
  // coarse debug view: 96 × 48 downsample. '~' water · '.' road · ' ' sea ·
  // ',' sand · '-' 6m · '+' 8-11 · '%' 12-15 · '#' 16-19 · '^' 20+
  const rows = 48;
  const cols = 96;
  let out = '';
  for (let rz = 0; rz < rows; rz++) {
    let line = '';
    for (let rx = 0; rx < cols; rx++) {
      const x = Math.floor((rx + 0.5) * (N / cols));
      const z = Math.floor((rz + 0.5) * (N / rows));
      const i = idx(x, z);
      let ch;
      if (WATER[i]) ch = '~';
      else if (PATH[i]) ch = '.';
      else if (hAt(x, z) === 0) ch = ' ';
      else if (hAt(x, z) <= 2) ch = ',';
      else if (hAt(x, z) >= 20) ch = '^';
      else {
        const h = hAt(x, z);
        ch = h >= 16 ? '#' : h >= 12 ? '%' : h >= 8 ? '+' : '-';
      }
      line += ch;
    }
    out += line + '\n';
  }
  console.log(out);
}

if (!QUIET) {
  const m = data.meta;
  console.log('gen-island: wrote ' + path.relative(ROOT, outArg));
  console.log(
    `  grid ${m.grid}×${m.grid} · land ${m.landTiles} tiles · void(sea+pond) ${N * N - m.landTiles}`,
  );
  console.log(
    `  corridor ${m.corridorLengthM} m · path tiles ${m.pathTiles} · buildable ${m.buildableTiles} · water ${m.waterTiles}`,
  );
  console.log(
    `  voxel RLE runs ${data.voxels.runs.length} · file ${(text.length / 1024).toFixed(0)} KiB`,
  );
  console.log(
    `  prop zones ${data.propZones.length} · landmarks ${data.landmarks.length}`,
  );
  console.log(
    `  hill peak ${hAt(A.hill.x, A.hill.z)} m @ (${A.hill.x},${A.hill.z}) · gate @ (${A.gate.x},${A.gate.z}) surface=${surfaceYAt(A.gate.x, A.gate.z)}`,
  );
}