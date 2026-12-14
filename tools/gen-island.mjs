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
//     · 6 lava (v2 D45 — the spawn-zone field theme; visual-only, solid)
//     (water is a committed mask, never a voxel — §4.9 renders it as a plane)
//   - walker surface: for columns without overhangs the surface is the column
//     top; the gate cave carve is the one overhang feature, so walkers use
//     surfaceY = highest solid row with 3 rows of headroom above it (the
//     tunnel floor inside the cave, the column top everywhere else).
//
// Terrain pipeline (all authored per §4.8 / §5.4 O8, applied in this order):
//   radial terrace bands (6/10/14/18 m + quantized noise)
//   → central hill (170,150) peak 22 m r≈40
//   → central mountain (202,204) peak 24 m r≈18 (D34 — the island's visual
//     maximum; rocky crown with 2 m cliff faces; off-path terrain, the whole
//     footprint stays ≥ 30 m clear of the D29 route centreline)
//   → road-profile valley cut (D29: the cut floor follows the road profile —
//     the corridor embeds flush at every terrace elevation; D28's constant
//     4 m floor was a graded causeway under D26, lowered in D28 so turrets
//     stay legal; the hill influence zone is exempt — peak + flanks untouched)
//   → west cliff ridge framing the gate
//   → pond (90,250) r≈12 apron + bowl
//   → cottage plateau (300,300) flattened 12×12 at 8 m
//   → road corridor grading (3 tiles wide, ≈752 m full-penetration route,
//     gate→cottage; stepped profile over the terraces — D29 machinery, V2-A
//     turny-path geometry: 13 irregular turns, sinuosity 2.416×)
//   → gate cave-mouth carve following the road
//   → surface materials, masks (path/water/buildable), prop zones, landmarks.
//
// v2.0 REDRAFT (D42–D46, owner ruling: "redrafting a map entirely … more
// coherence than just updating the current one"): the committed island data
// is regenerated under the SAME laws (seeded generator, D29 full-penetration
// route, D26/D28 serpentine corridor laws, §4.2 coin model as adopted input —
// D39 precedent) with a NEW feature-aware layout:
//   - spawn zone (D45): a committed stone-and-lava field around the gate —
//     the only enemy source, excluded from the buildable mask, themed with
//     material 6 (lava) veins + pools on stone; production FX (lightning
//     flash + smoke column, visual only, zero audio) is the V2-C spawn
//     integration — meta.spawnZone.fx carries the contract.
//   - cottage door faces the path (D43): meta.cottage.doorYaw is derived
//     from the final approach leg and committed; the runtime turns the
//     landmark (and the exterior door zone) by it. The interior fix is V2-D.
//   - lantern lines (D46): committed anchors flanking the corridor at a
//     published regular interval + a cottage-yard ring, replacing the 6 D35
//     campfire anchors; prop geometry is the B5 batch — placeholders render
//     until then. Campfires are retired (zero current-state references).
//   - flower fields (D44): 1 flower per 80 dry non-path land tiles outside
//     the spawn zone + landmark footprints, committed positions; grass tufts
//     and the old prop_flower zones are retired (the v2 flower batch is B5).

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
  hill: { x: 170, z: 150, peak: 22, r: 40, exemptR: 40 }, // central hill, sniper nest — exemptR: the whole hill influence zone is exempt from the valley cut (D29: peak + flanks stay untouched terrain; the route skirts the foot at 20–22 m)
  // Central mountain (D34). Owner test remark: "the map is missing a mountain
  // in the middle". Position/size ruled against the committed D29 route:
  // (202,204) sits 15.6 m from the island centre (192,192) on the innermost
  // 18 m terrace, 62.8 m from the hill centre (no merge with the hill's
  // add>0 zone, which ends ≈29 m out) and 67.5 m from the nearest D29
  // centreline point — the 18 m-radius footprint therefore stays ≈47 m clear
  // of the road, entirely outside the 30 m valley-cut reach: the mountain is
  // off-path terrain and touches no D26/D28/D29 machinery (route geometry,
  // profile, flush invariant, exception windows all untouched). The crown is
  // an EXACT noise-independent profile (the terrace noise under the peak is
  // +2 — an additive hill-style profile would clamp silently): summit disc
  // d ≤ cragR at 24 m (the terrain-law maximum; the hill's 22 m stops being
  // the visual maximum), a cliff band cragR < d ≤ cliffR dropping the 6 m
  // rise to 1 m (two 2 m faces = the cliff class: unbuildable, prop-less),
  // and an additive 1 m apron cliffR < d ≤ r blending the crown back into
  // the terrace noise with ≤1 m steps (the gentle, walkable class).
  mountain: { x: 202, z: 204, peak: 24, r: 18, cragR: 4, cliffR: 7 },
  // Sunken kill-box (D28). D29: the cut floor no longer is a constant 4 m —
  // it follows the road profile (profileH) so the corridor embeds flush at
  // every terrace elevation instead of trenching 6–14 m through the terraces.
  valley: { reach: 30, flatReach: 16, ramp: 0.55 },
  cliff: { x1: 28, z0: 120, z1: 270, top: 16, blendX: 12 }, // west cliffs
  pond: { x: 90, z: 250, r: 12, apronR: 24, apronH: 5, floorR: 11 },
  cottage: { x: 300, z: 300, plateau: 12, height: 8, blend: 3 },
  gate: { x: 8, z: 192 }, // cave mouth, west cliff edge (D9: one gate only)
  // Spawn zone (D45, proposed at the D42 layout gate): an organic blob
  // around the gate — centre on the cliff-top shelf east of the cave mouth,
  // base radius 17 m with a ±2.6 m noise-wobbled edge (value noise, scale
  // 11 m). Clipped to land (h ≥ 1). The ONLY enemy source: excluded from
  // the buildable mask, the sole spawn origin (G3), themed stone + lava
  // veins/pools (material 6). The gate (8,192) and the path origin sit
  // inside it; the road runs out through it (path tiles stay road).
  spawnZone: { cx: 17, cz: 192, baseR: 17, blobAmp: 2.6, noiseScale: 11, salt: 0x5a1e },
  // Lantern lines (D46, proposed at the D42 layout gate): pairs of lanterns
  // flanking the corridor at a regular 24 m interval (staircase arclength),
  // lateral 3.5–6 m off the centreline (±3 m along-window per attempt),
  // sides alternating; both sides where legal. Excluded: the spawn zone,
  // the cave tunnel (x ≤ 24), path/water, landmark footprints, < 6 m from
  // any committed lantern. Plus a cottage-yard ring: 8 lanterns at r = 6.5 m
  // around the cottage centre (clear of the rotated model corners — the
  // half-diagonal is 6.12 m). Replaces the 6 D35 campfire anchors; campfires
  // are retired. Pure-hash rejection (the generator's determinism law).
  lanterns: {
    spacingM: 24,
    sStart: 36, // first pair just east of the spawn zone (the field reads hostile)
    sEndMargin: 40, // last pairs yield to the cottage-yard ring
    offsetMin: 3.5,
    offsetMax: 6.0,
    alongM: 3.0, // ± slide along the corridor axis per attempt
    attempts: 40, // per side per anchor
    minSpacing: 6, // no two lanterns within this Euclidean distance
    yardR: 6.5,
    yardN: 8,
    salt: 0x1a2b,
  },
  // Flower fields (D44, proposed at the D42 layout gate): N = floor(E / 80)
  // flowers, E = dry non-path land tiles OUTSIDE the spawn zone and OUTSIDE
  // the landmark footprints (flowers do not grow in the lava field or the
  // cottage yard). Positions: pure-hash rejection over E, one flower per
  // tile. Grass tufts + the old prop_flower zones are retired (D44 — the v2
  // flower batch is the B5 asset card; placeholders render until then).
  flowerField: { densityDiv: 80, salt: 0x4f17 },
  // Road waypoints — V2-A TURNY-PATH ITERATION (owner verdict #2, 2026-12-14,
  // verbatim: "I would like the path more turny, but irregular, it should
  // have rounded parts and sharp edges, at least 8 turns"). This supersedes
  // the "gentler curves / ~2.0–2.5 band" direction (verdict #1) as a hard
  // target: the character ask is now distinct, irregular turns with varied
  // curvature — not a uniform meander, not over-smoothed. The 25-waypoint
  // smooth horseshoe (sinuosity 2.427, ONE countable turn) becomes a 22-waypoint
  // turny route with 13 countable turns (≥30° deflection): 4 SHARP (118° north
  // turn at (165,281) — the signature corner; 75° S-curve swing; 73° north-row
  // entry; 72° sweep entry) + 9 rounded (30–56°), irregular in angle AND
  // spacing (legs 17–53 m), with long straights as breather rhythm (cave exit
  // run, south row, north row ~190 m, sweep south run).
  // The D29 full-penetration TOPOLOGY stands (gate→cottage, all four quadrants,
  // ≥25 % coverage, D26 sinuosity floor ≥2.0, single walkable component):
  // cave mouth (8,192) → cliff exit (34,202) → rounded arc around the pond's
  // NE shoulder (76,236)/(94,230)/(108,240) — 17.5 m min from the bowl centre,
  // never through the water → SSE descent (122,273) → ENE straight → SHARP
  // 118° north turn (165,281) → S-curve climb up the west-middle (mountain
  // footprint clearance ≥46.4 m; the whole climb stays ≥42 m from the 22 m
  // hill peak — outside its 40 m valley-cut exemption) → SHARP 73° bend onto
  // the north row (124,120) → ~190 m north row (z ≈ 106–112) → SHARP 72°
  // sweep entry (292,112) → south run down the east side (303,162)/(317,218)/
  // (326,270) → 51° final bend → cottage (300,300).
  // Authored length 752.1 m = 2.416× the 311.33 m straight (D26 ≥2.0; the
  // superseded 2.0–2.5 band is no longer a hard target); coverage 25.6 %
  // (D29 ≥25 %); staircase 808.2 m / authored = 1.075 (G7 ±10 % band);
  // bbox 318 × 194 m. The D8 first leg (8,192)→(34,202) keeps the G3 [4c/4d]
  // / G4 [6d] wall-test region (z 190–205, x 2–32) and the cave carve
  // unchanged. The generator resamples at 1 m; profile keys below are
  // staircase arclengths.
  waypoints: [
    [8, 192],   // cave mouth (cliff side, floor 10)
    [34, 202],  // cliff exit — blend zone x 22–30 — T1 30°
    [50, 222],  // cave-exit run (straight)
    [76, 236],  // T2 47° — pond-arc entry (NE shoulder)
    [94, 230],  // T3 54° — arc around the pond's north side
    [108, 240], // T4 31° — arc exit
    [122, 273], // T5 56° — SSE descent bend
    [165, 281], // T6 SHARP 118° — the signature north turn
    [154, 247], // T7 45° — S-curve 1
    [131, 235], // T8 SHARP 75° — S-curve swing (the climb's hairpin-ish corner)
    [137, 208], // T9 40° — S-curve 2
    [124, 183], // T10 35° — S-curve 3
    [128, 151], // quiet joint — the climb's straight north section
    [124, 120], // T11 SHARP 73° — north-row entry
    [150, 108], // quiet joint
    [200, 106], // north row west-mid (long straight)
    [250, 108], // north row east-mid (long straight)
    [292, 112], // T12 SHARP 72° — sweep entry
    [303, 162], // quiet joint — the sweep's south run
    [317, 218], // quiet joint
    [326, 270], // T13 51° — final bend onto the doorstep
    [300, 300], // cottage door
  ],
  // Road surface profile over STAIRCASE arclength s (m) — V2-A TURNY-PATH
  // re-grade on the D29 stepped-band machinery (owner verdict #2: the path's
  // character changes; the elevation profile follows the new geometry under
  // the same D28/D29 laws — the corridor embeds flush at every terrace
  // elevation, the D28 flush invariant holds). DERIVED, not hand-waved:
  // `node tools/gen-island.mjs --derive-profile` reproduces these keys from
  // the waypoints above (deterministic — integer-hash terrain only):
  //   1. ceiling(s) = min of two natural-terrain (pre-cut) ceilings: (a) the
  //      terrain under the centreline itself, and (b) the EXACT neighbour-ring
  //      ceiling G3 [7] measures on — for every path tile, the max natural
  //      height of its 4-neighbour non-path land tiles, minimised along the
  //      route. The valley cut can only LOWER ground, so a neighbour below the
  //      profile keeps its natural height and becomes an exposed face; the
  //      profile must respect the lowest of them. (The first turny pass pinned
  //      18 m against the 18 m centreline while the west neighbours sat on the
  //      14 m band across the d′ = 75 terrace edge → +4 m faces at the
  //      S-swing; the neighbour-ring ceiling pulls the profile down to 14 m
  //      exactly there.)
  //   2. envelope = the 1:5-Lipschitz infimal convolution of the ceiling
  //      (min over s' of ceiling(s') + 0.2·|s−s'|) — the steepest profile
  //      that never stands above the terrain: ascending grades always start
  //      after the latest rise, descending grades finish before the earliest
  //      drop (cut-side-only by construction).
  //   3. authored pins (the D28/D29 character): the cave floor HOLDS at 10 m
  //      through the tunnel + exit lip (s ≤ 26.7 — the lip faces live inside
  //      the published W1 window), the D28 1:6 ramp 10 → 4 over 36 m (ends at
  //      s = 62.7, inside W1 ≤ 64), then the envelope under a causal cap
  //      4 + 0.2·(s − 62.7) (the killbox release) and the causal doorstep
  //      drop 8 + 0.2·(dToEnd − 4) landing the 8 m plateau;
  //   4. quantized to 0.1 m keys at ≥2 m spacing, section boundaries forced.
  // Character over the new geometry: 10 m cave floor → 1:6 ramp → the 4–6.3 m
  // killbox valley across the pond NE-arc + south row (s ≈ 63–136, the D28
  // killbox character on the low pond/coast ground) → the stepped climb
  // 4 → 14 (1:5) → the 14 m band, dipping back to 14 m across the S-swing
  // where the d′ = 75 terrace edge puts 14 m neighbours beside the 18 m
  // centreline (s ≈ 262–285) → the 18 m band across the central plateau /
  // hill foot west (s ≈ 309–356) → 18 → 14 at the d′ = 75 exit → the 14 m
  // band across the north row (s ≈ 375–549) → 14 → 10 at the d′ = 115 exit →
  // the 10 m band down the east sweep (s ≈ 569–740) → the cottage approach,
  // which clips the d′ = 155 terrace edge and rides the 6 m neighbours with a
  // gentle undulation (s ≈ 740–797) → the final grade up to the 8 m doorstep
  // (s ≈ 797–808, inside the published W2 window). Published transition
  // windows (G3 [7]): W1 cave/ramp [0,64] (the ramp ends at staircase s =
  // 62.7) + W2 cottage approach [staircase−26, end]. The valley cut follows
  // this profile (buildValley), embedding the corridor at every elevation;
  // 0.55/m cut walls (slope law). Max key slope ≈ 0.21 (1:4.8); out-of-window
  // the quantized profile stands ≤ ~0.3 m above the ceiling (chord deviation —
  // far inside the 1 m flush tolerance).
  profile: [
    /* cave floor hold (10 m) through the tunnel + exit lip */
    [0, 10], [26.7, 10], [27.7, 9.8], [30.1, 9.4],
    [32.6, 9], [36, 8.4], [38.8, 7.9], [41.2, 7.5],
    [43.2, 7.2], [46, 6.7], [48, 6.4], [50.5, 6],
    [53.3, 5.5], [55.7, 5.1], [59.1, 4.6], [61.5, 4.2],
    /* the killbox valley — pond NE-arc + south row (D28 character) */
    [62.7, 4], [63.5, 4.1], [65.9, 4.6], [68.4, 5.1],
    [70.8, 5.6], [73.8, 6.2], [76.2, 6.3], [78.6, 5.8],
    [81.6, 5.2], [84, 4.7], [86.4, 4.2], [88.8, 4],
    [101.1, 4.2], [103.5, 4.4], [105.9, 4], [109.3, 4.2],
    [111.3, 4.6], [113.7, 4.8], [116.2, 4.4], [119.6, 4],
    [131.6, 4.2], [134.1, 4.6], [136.5, 5], [141.9, 4.9],
    [144.3, 4.4], [146.7, 4], [148.7, 4.4], [151.1, 4.8],
    [153.5, 5.3], [156, 5.8], [158.4, 6.3], [160.8, 6.8],
    [163.2, 7.2], [166.6, 7.9], [169, 8.4], [171.4, 8.9],
    [173.4, 9.3], [175.9, 9.8], [178.9, 10.4], [182.3, 11.1],
    [185.3, 11.7], [187.7, 12.1], [190.7, 12.7], [194.1, 13.4],
    /* 14 band hold, then the S-swing dips to the 14 m neighbours (d′=75 edge) */
    [197.1, 14], [246.7, 14.2], [249.1, 14.7], [252.1, 15.3],
    [254.5, 15.8], [256.9, 16.3], [260.3, 17], [262.7, 17.4],
    [265.1, 17.9], [267.6, 17.4], [270, 16.9], [272.4, 16.4],
    [274.8, 16], [277.2, 15.5], [279.6, 15], [282.5, 14.4],
    [284.9, 14], [289.3, 14.2], [292.3, 14.8], [294.7, 15.3],
    [297.7, 15.9], [300.1, 16.4], [302.1, 16.8], [304.5, 17.3],
    [306.5, 17.7], [308.9, 18], [356.1, 17.8], [358.6, 17.3],
    [361.6, 16.7], [364.6, 16.1], [367, 15.6], [370, 15],
    [373, 14.4], [375.4, 14], [549.7, 13.9], [552.1, 13.4],
    [555.1, 12.8], [558.1, 12.2], [561.5, 11.6], [563.5, 11.2],
    [565.5, 10.8], [567.5, 10.4], [569.5, 10], [740.1, 9.8],
    /* the cottage approach — rides the 6 m neighbours, climbs the d′=155 edge inside W2 */
    [742.5, 9.3], [744.5, 8.9], [746.5, 8.5], [748.9, 8],
    [750.9, 7.6], [752.9, 7.2], [755.3, 6.8], [757.3, 6.4],
    [759.3, 6], [764.2, 6.2], [767.6, 6.4], [770, 6.9],
    [772, 7.3], [774.4, 6.9], [776.8, 6.4], [779.2, 6],
    [782.7, 6.2], [785.5, 6.8], [787.9, 7.3], [790.3, 7.8],
    [792.7, 8.2], [794.7, 8.6], [797.1, 8.4], [799.6, 8],
    [808.2, 8]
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
    // per 64×64 cell: density × eligible tiles, capped.
    // v2 redraft (D44): prop_grass_tuft + prop_flower are RETIRED — the v2
    // flower batch (~1/80 dry land, committed positions) replaces them as
    // the ground-cover accent; the committed flowerField carries the law.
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

function buildMountain() {
  // D34: the central mountain — the island's visual maximum (24 m, the
  // terrain-law ceiling; the hill's 22 m stops being the top). The crown is
  // an exact, noise-independent profile: the terrace noise under the peak is
  // +2, so an additive hill-style profile would clamp silently at 24 and
  // distort the published numbers. Zones (d = distance from the peak):
  //   d ≤ cragR       summit disc, exactly `peak` (flat rocky top)
  //   d ≤ cliffR      cliff band: peak → 1 m of rise (two 2 m faces = the
  //                   cliff class: unbuildable, prop-less — §4.8 slope law)
  //   d ≤ r           additive apron: 1 m → 0 onto the terrace noise (≤1 m
  //                   steps = the gentle, walkable class)
  // The footprint is ≥ 30 m from the D29 centreline by authoring (measured
  // ≈47 m — asserted in selfCheck), so the valley cut never reaches it and
  // no road machinery (profile, grading, flush invariant, windows) is touched.
  const { x: mx, z: mz, peak, r, cragR, cliffR } = A.mountain;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - mx, z - mz);
      if (d > r) continue;
      if (d <= cragR) {
        setH(x, z, peak);
      } else if (d <= cliffR) {
        // 6 m of rise → 1 m over the band: 24, 22, 21, 19 on the rings
        setH(x, z, Math.round(peak - (peak - 19) * ((d - cragR) / (cliffR - cragR))));
      } else {
        const add = Math.round((r - d) / (r - cliffR)); // 1 → 0 apron
        if (add > 0) setH(x, z, hAt(x, z) + add);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Road: authored waypoints → 1 m centerline → exact distance-to-polyline
// ---------------------------------------------------------------------------

let CENTERLINE = []; // [{x, z, s}]
let ROAD_LENGTH = 0;
let STAIR_LENGTH = 0; // staircase centerline arclength (the grading domain, D29)
let SEGMENTS = []; // [{x0, z0, dx, dz, len2, s0, len}]
// Authored → staircase arclength map (D29): the profile keys and PATH_S live
// on the staircase centerline (the geographic truth the gates measure with);
// roadMetrics projects on the authored waypoint polyline, so each cell's
// authored arclength is converted once through this piecewise-linear map.
let CL_A = []; // authored arclength of each centerline point (non-decreasing)
let CL_C = []; // staircase arclength of each centerline point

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
  // Official corridor length = the authored waypoint polyline (D29 "≈1063 m,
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
  buildStairMap();
}

// D29: authored → staircase arclength conversion. Each centerline point is
// projected on the authored polyline once; the two arclengths are paired and
// interpolated. Within a leg the map is linear to <1 m (1 m resampling), which
// is far below the 20 m+ grade lengths it feeds.
function buildStairMap() {
  CL_A = [];
  CL_C = [];
  for (const p of CENTERLINE) {
    CL_A.push(roadMetrics(p.x, p.z).s);
    CL_C.push(p.s);
  }
  STAIR_LENGTH = CENTERLINE[CENTERLINE.length - 1].s;
}

/** Authored arclength → staircase arclength (piecewise-linear, clamped). */
function stairS(sAuth) {
  const n = CL_A.length;
  if (n === 0) return sAuth;
  if (sAuth <= CL_A[0]) return CL_C[0];
  if (sAuth >= CL_A[n - 1]) return CL_C[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (CL_A[mid] <= sAuth) lo = mid;
    else hi = mid;
  }
  const span = CL_A[hi] - CL_A[lo];
  const t = span > 0 ? (sAuth - CL_A[lo]) / span : 0;
  return CL_C[lo] + t * (CL_C[hi] - CL_C[lo]);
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
  // D29: the profile is keyed on the STAIRCASE arclength (the grading domain —
  // PATH_S, the valley cut and the gates all measure on the centerline); the
  // last key stretches to the real staircase length.
  const pts = A.profile.map((p, i) =>
    i === A.profile.length - 1 ? [STAIR_LENGTH, p[1]] : p,
  );
  if (s <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [s0, h0] = pts[i];
    const [s1, h1] = pts[i + 1];
    if (s <= s1) return h0 + ((s - s0) / (s1 - s0)) * (h1 - h0);
  }
  return pts[pts.length - 1][1];
}

// ---------------------------------------------------------------------------
// --derive-profile: reproduce the committed A.profile keys from the waypoints
// ---------------------------------------------------------------------------
// Provenance tool (the profile is committed DATA; this proves it is derived,
// not hand-waved). Deterministic: integer-hash terrain only, no RNG.
//
//   node tools/gen-island.mjs --derive-profile   prints the keys as JSON.
//
// Method (matches the A.profile comment block):
//   1. ceiling(s) — min of two natural-terrain (pre-cut) ceilings per
//      centreline point: (a) the terrain under the centreline itself, and
//      (b) the EXACT neighbour-ring ceiling G3 [7] measures on — for every
//      path tile, the max natural height of its 4-neighbour non-path land
//      tiles, minimised along the route. The valley cut can only LOWER
//      ground, so a neighbour below the profile keeps its natural height and
//      becomes an exposed face; the profile must respect the lowest of them.
//      Built WITHOUT the valley cut (the cut is downstream of this ceiling).
//   2. envelope — the 1:5-Lipschitz infimal convolution of the ceiling:
//      env(s) = min_s' (ceiling(s') + 0.2·|s − s'|). The steepest profile
//      that never stands above the terrain; ascending grades start after the
//      latest rise, descending grades finish before the earliest drop.
//   3. authored pins (the D28/D29 character): cave floor hold 10 (s ≤ sLip),
//      the D28 1:6 ramp 10 → 4 over 36 m, then min(envelope, causal cap
//      4 + 0.2·(s − sRampEnd), causal doorstep 8 + 0.2·(dToEnd − 4)).
//   4. quantized to 0.1 m keys at ≥2 m spacing, section boundaries forced.
function deriveProfile() {
  // Pre-cut terrain with every feature except the valley cut.
  buildBands();
  resampleWaypoints();
  buildHill();
  buildMountain();
  buildCliff();
  buildPond();
  buildPlateau();
  buildPathMask(); // the D28 flush ceiling is measured on the path mask

  // 1b. EXACT neighbour-ring ceiling — what G3 [7] actually measures. For
  // every path tile, the max natural height of its 4-neighbour non-path land
  // tiles; the profile must never stand above the LOWEST such neighbour along
  // the route (the valley cut can only LOWER ground, so a neighbour below the
  // profile keeps its natural height → an exposed face; the first turny pass
  // pinned 18 m against the 18 m centreline while west neighbours sat on the
  // 14 m band across the d′=75 terrace edge → +4 m faces at the S-swing).
  // min() with the centreline ceiling keeps the road embedded in its column.
  const clCeil = CENTERLINE.map((c) => hAt(c.x, c.z));
  const nbrCeil = new Float64Array(CENTERLINE.length).fill(Infinity);
  const clIdxOf = (s) => {
    let lo = 0;
    let hi = CENTERLINE.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (CENTERLINE[mid].s <= s) lo = mid;
      else hi = mid;
    }
    return s - CENTERLINE[lo].s <= CENTERLINE[hi].s - s ? lo : hi;
  };
  const NB = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      if (!PATH[idx(x, z)]) continue;
      let maxLand = -Infinity;
      for (const [dx, dz] of NB) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        if (PATH[idx(nx, nz)]) continue;
        const h = hAt(nx, nz);
        if (h < 1) continue; // water/sea — G3 skips non-land
        if (h > maxLand) maxLand = h;
      }
      if (maxLand === -Infinity) continue; // path-enclosed: no face to measure
      const j = clIdxOf(PATH_S[idx(x, z)]);
      if (maxLand < nbrCeil[j]) nbrCeil[j] = maxLand;
    }
  }
  const stairLen = CENTERLINE[CENTERLINE.length - 1].s;
  // The neighbour-ring constraint is EXACTLY what G3 [7] measures in-band:
  // outside the two published transition windows (W1 cave/ramp [0,64], W2
  // cottage approach [staircase−26, end]) faces must stay ≤1 m. Inside them
  // the faces are published (the cliff-exit lip; the cottage plateau that
  // flattenPlateau forces to 8 m) and the profile is shaped by the authored
  // pins + the plateau instead — applying the low-band neighbour constraint
  // there would sink the cottage approach below the plateau and break the D29
  // band law (the centreline must track the graded surface within 1 m).
  const W1_MAX = 64;
  const W2_MIN = stairLen - 26;
  const ceil = CENTERLINE.map((c, i) => {
    if (c.s <= W1_MAX || c.s >= W2_MIN) return clCeil[i];
    const adj = nbrCeil[i] === Infinity ? clCeil[i] : nbrCeil[i];
    return Math.min(clCeil[i], adj);
  });

  // 2. infimal convolution (O(n²) — n ≈ 800, instant).
  const env = new Float64Array(CENTERLINE.length);
  for (let i = 0; i < CENTERLINE.length; i++) {
    let m = Infinity;
    for (let j = 0; j < CENTERLINE.length; j++) {
      const v = ceil[j] + 0.2 * Math.abs(CENTERLINE[j].s - CENTERLINE[i].s);
      if (v < m) m = v;
    }
    env[i] = m;
  }

  // 3. authored pins.
  const sLip = CENTERLINE.find((c) => c.x > 30).s; // cliff-exit lip (first x > 30)
  const sRampEnd = sLip + 36; // the D28 1:6 ramp 10 → 4 (ends inside W1 ≤ 64)
  const pinned = new Float64Array(CENTERLINE.length);
  for (let i = 0; i < CENTERLINE.length; i++) {
    const s = CENTERLINE[i].s;
    let p;
    if (s <= sLip) p = 10;
    else if (s <= sRampEnd) p = 10 - 6 * ((s - sLip) / 36);
    else {
      const dToEnd = stairLen - s;
      p = Math.min(env[i], 4 + 0.2 * (s - sRampEnd), 8 + 0.2 * Math.max(0, dToEnd - 4));
    }
    pinned[i] = p;
  }

  // 4. quantize: 0.1 m keys at ≥2 m spacing, boundaries forced.
  const q = (v) => Math.floor(v * 10) / 10;
  const keys = [[0, q(pinned[0])]];
  for (let i = 1; i < CENTERLINE.length; i++) {
    const h = q(pinned[i]);
    const last = keys[keys.length - 1];
    if (h !== last[1] && CENTERLINE[i].s - last[0] >= 2) {
      keys.push([Math.round(CENTERLINE[i].s * 10) / 10, h]);
    }
  }
  const forceAt = (s) => {
    if (keys.some(([ks]) => Math.abs(ks - s) < 0.05)) return;
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < CENTERLINE.length; i++) {
      const d = Math.abs(CENTERLINE[i].s - s);
      if (d < bd) { bd = d; bi = i; }
    }
    keys.push([Math.round(s * 10) / 10, q(pinned[bi])]);
    keys.sort((a, b) => a[0] - b[0]);
  };
  forceAt(sLip);
  forceAt(sRampEnd);
  if (keys[keys.length - 1][0] < stairLen - 0.05) {
    keys.push([Math.round(stairLen * 10) / 10, q(pinned[CENTERLINE.length - 1])]);
  }
  console.log(JSON.stringify(keys));
}

function buildValley() {
  // D29: the cut floor follows the road profile (profileH at the cell's
  // staircase arclength) instead of a constant 4 m — the corridor embeds
  // flush at every terrace elevation (D28's embed-don't-wall principle,
  // generalized) instead of trenching 6–14 m through the terrace risers.
  // The hill influence zone (exemptR) is exempt: peak + flanks stay untouched.
  const { reach, flatReach, ramp } = A.valley;
  const { x: hx, z: hz, exemptR } = A.hill;
  for (let z = 0; z < N; z++) {
    for (let x = 28; x < N; x++) {
      const { d, s } = roadMetrics(x, z);
      if (d >= reach) continue;
      if (Math.hypot(x - hx, z - hz) <= exemptR) continue;
      const target =
        profileH(stairS(s)) +
        Math.max(0, d - flatReach) * ramp +
        detailNoise(x, z, 0x51) * 0.7;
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
// Spawn zone mask (D45): the committed stone-and-lava field around the gate.
const SPAWN = new Uint8Array(N * N);

const inTunnelZone = (x, z) => x <= A.cave.tunnelX; // road runs ~east there

function buildPathMask() {
  const reach = CORRIDOR_WIDTH_TILES / 2 + 0.55; // 1.55 → 3 tiles wide on straights
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const { d, s } = roadMetrics(x, z);
      if (d <= reach) {
        PATH[idx(x, z)] = 1;
        PATH_S[idx(x, z)] = stairS(s); // D29: staircase arclength (grading domain)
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
      // below the road profile. D29 keeps the law on the stepped profile —
      // the valley cut already pulls the ring columns to profile ±1 m, so the
      // grading embeds the road flush at every terrace elevation instead of
      // walling a causeway (D26's 6 m band over the 4 m floor walled it: 2 m+
      // faces broke the slope law for path-adjacent tower tiles).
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

// ---------------------------------------------------------------------------
// Spawn zone (D45) — the committed stone-and-lava field around the gate
// ---------------------------------------------------------------------------

function buildSpawnZone() {
  // Organic blob: d(x,z) ≤ baseR + blobAmp·(noise−0.5)·2, clipped to land.
  // Deterministic by law (integer-hash value noise). The gate (8,192) and the
  // path origin sit inside; the road runs out through it (path tiles stay
  // path — the mask only drives theme + the buildable exclusion).
  const { cx, cz, baseR, blobAmp, noiseScale, salt } = A.spawnZone;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      if (hAt(x, z) < 1) continue; // sea / pond bowl stays out
      const d = Math.hypot(x - cx, z - cz);
      const edge = baseR + blobAmp * (valueNoise(SEED, x, z, noiseScale, salt) - 0.5) * 2;
      if (d <= edge) SPAWN[idx(x, z)] = 1;
    }
  }
}

/** True when a spawn-zone tile's surface is lava (vein or pool, D45 theme). */
function isLavaTile(x, z) {
  const vein = Math.abs(valueNoise(SEED, x, z, 9, 0x4a1) - 0.5);
  const pool = valueNoise(SEED, x, z, 14, 0xd01);
  return vein < 0.055 || pool > 0.82;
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
  if (SPAWN[idx(x, z)]) {
    // D45 stone-and-lava theme: lava veins + pools on field stone. Visual
    // only — lava is a solid voxel like any other (no damage law); the road
    // crossing the field stays road (checked above).
    return isLavaTile(x, z) ? 6 : 1;
  }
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
      if (SPAWN[i]) continue; // D45: the spawn zone is player-unbuildable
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
            if (SPAWN[i]) continue; // D45: the field carries its own theme
            if (landmarkFootprintExcluded(x, z)) continue;
            if (!slopeOk(x, z)) continue;
            const surf = voxels[vIdx(h - 1, z, x)];
            let ok = false;
            switch (kind) {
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
// v2 redraft layout commits (D43/D44/D46): lantern anchors, flower-field
// positions, cottage door yaw. Pure-hash rejection only (the generator's
// determinism law: counter-free pure hashes, every draw a hash of its
// coordinates — two runs are bit-identical).
// ---------------------------------------------------------------------------

/** Pure-hash draw in [0,1) from two integers + a salt (determinism law). */
function hashDraw(salt, a, b) {
  let h = (SEED ^ salt) >>> 0;
  h = (h ^ Math.imul(a | 0, 0x27d4eb2d)) >>> 0;
  h = (h ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
  return hashU32(h) / 4294967296;
}

/** Centerline point (x, z) at staircase arclength s (binary search). */
function centerlineAt(s) {
  const cl = CENTERLINE;
  if (s <= cl[0].s) return cl[0];
  if (s >= cl[cl.length - 1].s) return cl[cl.length - 1];
  let lo = 0;
  let hi = cl.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cl[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const a = cl[lo];
  const b = cl[hi];
  const t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s };
}

function buildLanterns() {
  const L = A.lanterns;
  const anchors = []; // committed tile positions { x, z }
  // Ground legality shared by both the corridor lines and the yard ring:
  // dry, off-path, off-water, outside the spawn zone + footprints, slope-legal.
  const legalGround = (x, z) => {
    if (x < 2 || z < 2 || x > N - 3 || z > N - 3) return false;
    const i = idx(x, z);
    if (PATH[i] || WATER[i] || SPAWN[i]) return false; // off the road / sea / the field
    if (hAt(x, z) < 1) return false;
    if (x <= 24) return false; // the cave tunnel + cliff shelf read hostile
    if (landmarkFootprintExcluded(x, z)) return false;
    if (!slopeOk(x, z)) return false;
    return true;
  };
  // Corridor-only: no two corridor lanterns within minSpacing (the switchback
  // rows run parallel, so a naive lateral offset can land on the next row).
  // The yard ring is EXEMPT — its lanterns are a deliberate ring at ~5 m
  // spacing, and the minSpacing rule exists for the corridor lines, not them.
  const legalCorridor = (x, z) => {
    if (!legalGround(x, z)) return false;
    for (const a of anchors) {
      if (Math.hypot(a.x - x, a.z - z) < L.minSpacing) return false;
    }
    return true;
  };
  const push = (x, z) => anchors.push({ x, z });

  // --- corridor lines: pairs at a regular interval, both sides where legal --
  const sEnd = STAIR_LENGTH - L.sEndMargin;
  let ai = 0;
  for (let s = L.sStart; s <= sEnd; s += L.spacingM, ai++) {
    const p = centerlineAt(s);
    const a = centerlineAt(Math.max(0, s - 0.5));
    const b = centerlineAt(Math.min(STAIR_LENGTH, s + 0.5));
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const tl = Math.hypot(tx, tz) || 1;
    const ux = tx / tl;
    const uz = tz / tl; // unit tangent
    const px = -uz;
    const pz = ux; // left-hand perpendicular
    for (const side of [1, -1]) {
      const salt = (L.salt ^ (side > 0 ? 0x11 : 0x22)) >>> 0;
      let placed = false;
      for (let att = 0; att < L.attempts && !placed; att++) {
        const along = (hashDraw(salt, ai, att) * 2 - 1) * L.alongM;
        const lat = L.offsetMin + hashDraw(salt, ai, att + 8192) * (L.offsetMax - L.offsetMin);
        const wx = p.x + ux * along + px * side * lat;
        const wz = p.z + uz * along + pz * side * lat;
        const txi = Math.floor(wx);
        const tzi = Math.floor(wz);
        if (!legalCorridor(txi, tzi)) continue;
        push(txi, tzi);
        placed = true;
      }
    }
  }

  // --- cottage yard ring: yardN anchors at yardR around the cottage -------
  // The door-approach anchors land on the path (the door faces the path) —
  // the rejection resolves them to the nearest legal ring sample (a small
  // deterministic angle/radius spiral), so the yard keeps its ring shape and
  // the door approach stays clear. Yard lanterns are exempt from the corridor
  // minSpacing rule (a ring is deliberate), but still obey legalGround.
  const cot = A.cottage;
  let yardPlaced = 0;
  for (let k = 0; k < L.yardN; k++) {
    const baseAng = ((k + 0.5) / L.yardN) * Math.PI * 2;
    let placed = false;
    for (let att = 0; att < 24 && !placed; att++) {
      const ring = att % 3; // radius probe: exact, +1, −1
      const da = (Math.floor(att / 3) % 2 === 0 ? 1 : -1) * Math.ceil(Math.floor(att / 6)) * 0.06;
      const ang = baseAng + da;
      const r = L.yardR + (ring === 1 ? 1 : ring === 2 ? -1 : 0);
      const txi = Math.floor(cot.x + Math.cos(ang) * r);
      const tzi = Math.floor(cot.z + Math.sin(ang) * r);
      if (!legalGround(txi, tzi)) continue;
      push(txi, tzi);
      yardPlaced++;
      placed = true;
    }
    if (!placed) console.error(`[D46] yard lantern ${k} found no legal ring spot — skipped`);
  }

  return {
    law:
      `pairs flanking the corridor every ${L.spacingM} m (staircase arclength, s ${L.sStart}..${Math.round(sEnd)}), ` +
      `lateral ${L.offsetMin}–${L.offsetMax} m (±${L.alongM} m along-window), both sides where legal; ` +
      `excluded: spawn zone, cave tunnel x ≤ 24, path/water, landmark footprints, < ${L.minSpacing} m spacing; ` +
      `+ cottage-yard ring: ${yardPlaced}/${L.yardN} anchors at r = ${L.yardR} m, tile-snapped (door-approach anchors resolve off the path, ` +
      `resolution band ≤ 1.75 m; the ring is exempt from the corridor minSpacing rule). ` +
      `Replaces the 6 D35 campfire anchors (D46 — campfires retired).`,
    spacingM: L.spacingM,
    yardR: L.yardR,
    yardN: L.yardN,
    yardPlaced,
    anchors,
    count: anchors.length,
  };
}

function buildFlowerField() {
  const F = A.flowerField;
  // E = eligible tiles: dry non-path land OUTSIDE the spawn zone and OUTSIDE
  // the landmark footprints (published law — flowers do not grow in the lava
  // field or the cottage yard). N = floor(E / densityDiv).
  const ELIG = new Uint8Array(N * N);
  let E = 0;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      if (hAt(x, z) < 1 || PATH[i] || WATER[i] || SPAWN[i]) continue;
      if (landmarkFootprintExcluded(x, z)) continue;
      ELIG[i] = 1;
      E++;
    }
  }
  const count = Math.floor(E / F.densityDiv);
  const positions = [];
  const taken = new Set();
  let a = 0;
  const budget = count * 40; // rejection headroom (40× the target)
  while (positions.length < count && a < budget) {
    const x = Math.floor(hashDraw(F.salt, a, 1) * N);
    const z = Math.floor(hashDraw(F.salt, a, 2) * N);
    a++;
    const i = idx(x, z);
    if (!ELIG[i] || taken.has(i)) continue;
    taken.add(i);
    positions.push([x, z]);
  }
  return {
    law: `1 flower per ${F.densityDiv} dry non-path land tiles outside the spawn zone + landmark footprints (D44); ` +
      `committed positions, pure-hash rejection, one per tile. Grass tufts + the old prop_flower zones retired.`,
    densityDiv: F.densityDiv,
    eligible: E,
    count: positions.length,
    positions,
  };
}

/**
 * Cottage door yaw (D43): the door faces the arriving road — the direction
 * from the cottage toward the waypoint before the doorstep. The model's door
 * faces +Z at rotY = 0 and a Y-rotation maps +Z to (sin θ, cos θ) in (x, z),
 * so θ = atan2(dx, dz) of the approach direction. Committed with the data;
 * the runtime turns the landmark (and the exterior door zone) by it.
 */
function computeDoorYaw() {
  const wp = A.waypoints;
  const prev = wp[wp.length - 2];
  return Math.atan2(prev[0] - A.cottage.x, prev[1] - A.cottage.z);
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
    // D29: the authored stepped road profile, keyed on STAIRCASE arclength
    // (the grading domain — path.lengthM is the authored length; the
    // centerline's cumulative arclength is the staircase length, ≈821 m).
    // G3 [6] verifies the graded centreline rides this profile ±1 m.
    profile: A.profile,
  };
}

// ---------------------------------------------------------------------------
// Generator self-checks — fail loudly rather than commit a broken map
// ---------------------------------------------------------------------------

function selfCheck(lanterns, flowerField, doorYaw) {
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
  // D34 mountain law: the peak is exact, the island maximum, and the whole
  // footprint is off-path terrain — ≥ the valley-cut reach from the D29
  // centreline, holding no path tile.
  const M = A.mountain;
  if (M.peak > TERRAIN_MAX_Y) {
    err(`mountain peak ${M.peak} > terrain law ${TERRAIN_MAX_Y}`);
  }
  if (hAt(M.x, M.z) !== M.peak) {
    err(`mountain peak: got ${hAt(M.x, M.z)}, law says ${M.peak}`);
  }
  let maxH = 0;
  let minRoadD = Infinity;
  let mountainPathTiles = 0;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const h = hAt(x, z);
      if (h > maxH) maxH = h;
      if (Math.hypot(x - M.x, z - M.z) > M.r) continue;
      const { d } = roadMetrics(x, z);
      if (d < minRoadD) minRoadD = d;
      if (PATH[idx(x, z)]) mountainPathTiles++;
    }
  }
  if (maxH !== M.peak) {
    err(`island maximum ${maxH} ≠ mountain peak ${M.peak} (D34: the mountain is the visual maximum)`);
  }
  if (minRoadD < A.valley.reach) {
    err(`mountain footprint reaches ${minRoadD.toFixed(1)} m of the centreline (< ${A.valley.reach} m valley-cut reach — the mountain must stay off-path terrain)`);
  }
  if (mountainPathTiles > 0) {
    err(`${mountainPathTiles} path tile(s) inside the mountain footprint`);
  }
  // corridor length ≈ 756 m (V2-A path redraw; D29 full-penetration topology,
  // band ±10 % — G2/G7 read the same constant)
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

  // --- v2 redraft layout laws (D42–D46) ------------------------------------
  // D45: the spawn zone carries the gate + the path origin, is land-only,
  // holds lava, and is excluded from the buildable mask.
  if (!SPAWN[idx(A.gate.x, A.gate.z)]) {
    err('D45: the gate tile is outside the spawn zone');
  }
  const origin = CENTERLINE[0];
  if (!SPAWN[idx(origin.x, origin.z)]) {
    err('D45: the path origin is outside the spawn zone');
  }
  let spawnTiles = 0;
  let spawnBadLand = 0;
  let spawnBuildable = 0;
  let lavaCount = 0;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      if (!SPAWN[i]) continue;
      spawnTiles++;
      if (hAt(x, z) < 1) spawnBadLand++;
      if (BUILDABLE[i]) spawnBuildable++;
      if (!PATH[i] && isLavaTile(x, z)) lavaCount++;
    }
  }
  if (spawnTiles < 300) err(`D45: spawn zone suspiciously small: ${spawnTiles} tiles`);
  if (spawnBadLand > 0) err(`D45: ${spawnBadLand} spawn-zone tile(s) are not land`);
  if (spawnBuildable > 0) err(`D45: ${spawnBuildable} spawn-zone tile(s) are buildable (must be 0)`);
  if (lavaCount === 0) err('D45: the stone-and-lava field carries no lava tiles');
  // D46: every committed lantern anchor is legal ground (dry, off-path,
  // off-water, outside the spawn zone + footprints, slope-legal). The corridor
  // lines additionally hold ≥ minSpacing between anchors (the yard ring is a
  // deliberate ~5 m ring and is exempt — the split is anchors within 9 m of
  // the cottage centre; the last corridor pair sits ≥ 40 m out by law).
  let badAnchors = 0;
  const corridorAnchors = lanterns.anchors.filter(
    (a) => Math.hypot(a.x - A.cottage.x, a.z - A.cottage.z) > 9,
  );
  for (const a of lanterns.anchors) {
    const i = idx(a.x, a.z);
    if (
      a.x < 2 || a.z < 2 || a.x > N - 3 || a.z > N - 3 ||
      PATH[i] || WATER[i] || SPAWN[i] || hAt(a.x, a.z) < 1 ||
      a.x <= 24 || landmarkFootprintExcluded(a.x, a.z) || !slopeOk(a.x, a.z)
    ) {
      badAnchors++;
      continue;
    }
    if (!corridorAnchors.includes(a)) continue; // yard ring: exempt
    for (const b of corridorAnchors) {
      if (b === a) continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) < A.lanterns.minSpacing - 1e-9) {
        badAnchors++;
        break;
      }
    }
  }
  if (badAnchors > 0) err(`D46: ${badAnchors} illegal lantern anchor(s)`);
  if (lanterns.count < 60) err(`D46: lantern count suspiciously low: ${lanterns.count}`);
  // D44: the flower count is exactly floor(E / 80) over the published
  // eligible set, every position legal, no duplicates.
  let elig2 = 0;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = idx(x, z);
      if (hAt(x, z) < 1 || PATH[i] || WATER[i] || SPAWN[i]) continue;
      if (landmarkFootprintExcluded(x, z)) continue;
      elig2++;
    }
  }
  if (flowerField.count !== Math.floor(elig2 / A.flowerField.densityDiv)) {
    err(`D44: flower count ${flowerField.count} ≠ floor(${elig2}/${A.flowerField.densityDiv})`);
  }
  const seenFlower = new Set();
  let badFlowers = 0;
  for (const [fx, fz] of flowerField.positions) {
    const i = idx(fx, fz);
    const key = `${fx},${fz}`;
    if (
      seenFlower.has(key) || hAt(fx, fz) < 1 || PATH[i] || WATER[i] ||
      SPAWN[i] || landmarkFootprintExcluded(fx, fz)
    ) {
      badFlowers++;
      continue;
    }
    seenFlower.add(key);
  }
  if (badFlowers > 0) err(`D44: ${badFlowers} illegal/duplicate flower position(s)`);
  // D43: the committed door yaw is finite and faces the arriving path.
  if (!Number.isFinite(doorYaw)) {
    err('D43: doorYaw is not finite');
  } else {
    const prev = A.waypoints[A.waypoints.length - 2];
    const want = Math.atan2(prev[0] - A.cottage.x, prev[1] - A.cottage.z);
    if (Math.abs(doorYaw - want) > 1e-9) {
      err(`D43: doorYaw ${doorYaw} ≠ the approach direction ${want}`);
    }
  }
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
  buildMountain();
  buildValley();
  buildCliff();
  buildPond();
  buildPlateau();
  buildPathMask();
  gradeRoad();
  flattenPlateau();
  buildSpawnZone(); // D45 — heights are final here; surfaceMaterial themes it
  fillVoxels(); // surface materials need final heights
  carveCave();
  buildWaterMask();
  buildBuildableMask();
  // v2 redraft layout commits (D43/D44/D46) — need the final masks.
  const lanterns = buildLanterns();
  const flowerField = buildFlowerField();
  const doorYaw = computeDoorYaw();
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

  const errors = selfCheck(lanterns, flowerField, doorYaw);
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
  let lavaTiles = 0;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      if (SPAWN[idx(x, z)] && !PATH[idx(x, z)] && isLavaTile(x, z)) lavaTiles++;
    }
  }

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
      // D34: the central mountain — the island's visual maximum. r = the
      // authored footprint radius; the crown (summit disc + cliff band) is an
      // exact noise-independent profile, the apron additive. Clearance from
      // the D29 centreline is asserted ≥ the valley-cut reach (selfCheck).
      mountain: {
        x: A.mountain.x,
        z: A.mountain.z,
        peak: A.mountain.peak,
        r: A.mountain.r,
        cragR: A.mountain.cragR,
        cliffR: A.mountain.cliffR,
      },
      valley: { floor: 4, profileDriven: true }, // D29: cut floor follows the road profile
      pond: { x: A.pond.x, z: A.pond.z, r: A.pond.r, waterLevelY: 1 },
      gate: { x: A.gate.x, z: A.gate.z },
      // D45: the spawn zone — the committed stone-and-lava field around the
      // gate: the only enemy source, player-unbuildable (excluded from the
      // buildable mask), the sole spawn origin (G3). Shape: an organic blob
      // (noise-wobbled disc) clipped to land. Production FX contract for the
      // V2-C spawn integration: a lightning flash + smoke column per mob
      // production, VISUAL ONLY, zero audio nodes (owner ruling D45).
      spawnZone: {
        ...A.spawnZone,
        shape: 'organic blob (noise-wobbled disc, land-clipped)',
        tiles: count(SPAWN),
        lavaTiles,
        fx: { flash: 'lightning', smoke: 'column', perEvent: 'mob production', audio: 'none' },
      },
      cottage: {
        x: A.cottage.x,
        z: A.cottage.z,
        plateau: A.cottage.plateau,
        height: A.cottage.height,
        // D43: the door faces the arriving path — yaw committed with the data
        // (the model's door faces +Z at rotY 0; the runtime turns the landmark
        // and the exterior door zone by it). radians.
        doorYaw: Math.round(doorYaw * 1e6) / 1e6,
      },
      corridorLengthM: path.lengthM,
      corridorWidthTiles: CORRIDOR_WIDTH_TILES,
      landTiles,
      pathTiles: count(PATH),
      waterTiles: count(WATER),
      buildableTiles: count(BUILDABLE),
      spawnTiles: count(SPAWN),
      // D46: the committed lantern anchors (corridor lines + cottage yard —
      // campfires retired). Placeholder geometry until the B5 batch.
      lanterns,
      // D44: the committed flower-field scatter (positions + density law).
      // Placeholder geometry until the B5 batch; glow flowers keep the
      // runtime 1/1 200 night-light scatter (D35, unchanged).
      flowerField,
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
      spawn: maskToRle(SPAWN), // D45: the stone-and-lava field (unbuildable)
      surfaces: maskToRle(SURF), // walker surface per tile (0..24)
    },
    path,
    landmarks: [
      { kind: 'gate_arch', x: A.gate.x, z: A.gate.z, rotY: 0 },
      { kind: 'cottage', x: A.cottage.x, z: A.cottage.z, rotY: Math.round(doorYaw * 1e6) / 1e6 },
    ],
    propZones,
  };

  return { data, text: JSON.stringify(data) };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

if (argv.includes('--derive-profile')) {
  // Provenance tool: print the profile keys derived from the waypoints and
  // exit — never writes the island file.
  deriveProfile();
} else {
  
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
        else if (SPAWN[i]) {
          // v2 D45: the stone-and-lava field — 'L' lava surface, ':' field stone
          ch = voxels[vIdx(Math.max(0, hAt(x, z) - 1), z, x)] === 6 ? 'L' : ':';
        } else if (hAt(x, z) <= 2) ch = ',';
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
    {
      // D34: publish the mountain numbers with every run.
      const M = A.mountain;
      let minRoadD = Infinity;
      for (let z = 0; z < N; z++) {
        for (let x = 0; x < N; x++) {
          if (Math.hypot(x - M.x, z - M.z) > M.r) continue;
          const { d } = roadMetrics(x, z);
          if (d < minRoadD) minRoadD = d;
        }
      }
      console.log(
        `  mountain peak ${hAt(M.x, M.z)} m @ (${M.x},${M.z}) · footprint r=${M.r} m (crag r≤${M.cragR}, cliff r≤${M.cliffR}) · min clearance to the D29 centreline ${minRoadD.toFixed(1)} m`,
      );
    }
    // v2 redraft (D42–D46): publish the layout-gate stats with every run.
    {
      const SZ = A.spawnZone;
      const lan = m.lanterns;
      const flo = m.flowerField;
      console.log(
        `  spawn zone: ${m.spawnTiles} tiles · organic blob @ (${SZ.cx},${SZ.cz}) r=${SZ.baseR}±${SZ.blobAmp} m · lava tiles ${m.spawnZone.lavaTiles} · gate + path origin inside · buildable-excluded`,
      );
      console.log(
        `  lanterns: ${lan.count} anchors · pairs every ${lan.spacingM} m flanking the corridor + ${lan.yardPlaced}/${lan.yardN} cottage-yard ring (r=${lan.yardR} m) · campfires retired (D46)`,
      );
      console.log(
        `  flower field: ${flo.count} flowers · 1/${flo.densityDiv} over ${flo.eligible} eligible dry non-path tiles (D44) · grass tufts + old flower zones retired`,
      );
      console.log(
        `  cottage door: yaw ${m.cottage.doorYaw} rad (${((m.cottage.doorYaw * 180) / Math.PI).toFixed(1)}°) — faces the arriving path (D43)`,
      );
    }
  }
}
