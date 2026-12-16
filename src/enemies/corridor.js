// GERANIUM — the corridor (SPEC §4.8/D8 as amended by D68, §2.3 P5; V3-E).
//
// The single drawn road: gate → cottage, 3 tiles wide (D8). It IS the
// committed centerline polyline — and (D68, the owner's obstruction ruling)
// it is the DEFAULT ground route, not the exclusive one: when the road
// breaks (mined voxels per D65, altered elevation, river conditions) the
// enemy core asks src/enemies/pathfind.js for the shortest walkable detour
// on the LIVE voxel map and rejoins here. With nothing obstructed the trace
// is this polyline, byte for byte — G7 [2] asserts that invariant.
//
// This module owns the geometry of the road, never the routing decision:
// positionAt / projectToCorridor are the committed data, and the D68 router
// reads the same polyline (centerlineTiles / distAt / indexAtDistance) so a
// detour rejoins on the exact arc it left.
//
// Three-free: the gates run this exact code headless against the committed
// island.json.
//
// Two lengths, both committed (tools/gen-island.mjs):
//   authoredLengthM — the official corridor length: the authored waypoint
//     polyline (path.lengthM, 813.1 m — "≈813 m" per §4.1/§4.8 as built,
//     D67 v3 rework / D72; 30 waypoints, sinuosity 2.612× straight, turn law
//     v3 = 8 sharp 74–89° + 11 moderate 32–66° over the as-built relief bands
//     24/19/13/6 m and the 32 m terrain ceiling);
//   lengthM — the 1 m staircase centerline's walking length (the generator's
//     own ±10 % band vs the authored length; diagonal raster steps make the
//     walk slightly longer than the straight waypoint chain — V3-A as built:
//     881.1 m, ratio 1.084).
// Ground units integrate speed against the walking length; progress
// fractions (the Mole's 30 % burrow trigger) are fractions of the walk.

/**
 * Build the corridor from a decoded island (world/island.js).
 * Throws when the committed path graph is missing — the corridor IS the
 * committed data (D3/D7); a bad decode must never pass silently.
 */
export function createCorridor(island) {
  const path = island.path;
  if (!path || !Array.isArray(path.centerline) || path.centerline.length < 2) {
    throw new Error('createCorridor: island.path.centerline missing or too short');
  }
  // Tile coords → world points at tile centres.
  const tiles = path.centerline.map(([x, z]) => [x, z]);
  const pts = path.centerline.map(([x, z]) => ({ x: x + 0.5, z: z + 0.5 }));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  }
  const lengthM = cum[cum.length - 1];
  const authoredLengthM = path.lengthM;
  const start = { x: pts[0].x, z: pts[0].z };
  const end = { x: pts[pts.length - 1].x, z: pts[pts.length - 1].z };

  /** World position + unit travel direction at arc length `dist` (clamped). */
  function positionAt(dist) {
    const d = Math.max(0, Math.min(lengthM, dist));
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[lo + 1];
    const segLen = cum[lo + 1] - cum[lo];
    const t = segLen > 0 ? (d - cum[lo]) / segLen : 0;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const inv = segLen > 0 ? 1 / segLen : 0;
    return {
      x: a.x + dx * t,
      z: a.z + dz * t,
      dirX: dx * inv,
      dirZ: dz * inv,
    };
  }

  /**
   * Nearest point on the polyline to world (x, z):
   * { dist, lateral (signed, right-hand normal of travel), x, z, dirX, dirZ }.
   * Used to project placed structures (Barricades) onto the corridor arc and
   * to measure how far a Sapper has strayed off the road.
   */
  function projectToCorridor(x, z) {
    let best = null;
    let bestD2 = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      let t = len2 > 0 ? ((x - a.x) * abx + (z - a.z) * abz) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < bestD2) {
        bestD2 = d2;
        const segLen = Math.sqrt(len2);
        const inv = segLen > 0 ? 1 / segLen : 0;
        const dirX = abx * inv;
        const dirZ = abz * inv;
        // Signed lateral offset along the right-hand normal of travel.
        const lateral = (x - px) * -dirZ + (z - pz) * dirX;
        best = { dist: cum[i] + segLen * t, lateral, x: px, z: pz, dirX, dirZ };
      }
    }
    return best;
  }

  return {
    lengthM,
    authoredLengthM,
    widthTiles: path.width,
    start,
    end,
    positionAt,
    projectToCorridor,
    // D68 (V3-E): the polyline the router reads. Same committed data, exposed
    // so a detour starts and rejoins ON the arc the unit left.
    /** Centerline tile coords in walk order (gate → cottage). */
    centerlineTiles: () => tiles,
    /** Arc length (m) of centerline vertex i. */
    distAt(i) {
      if (!Number.isFinite(i)) return 0;
      const k = Math.max(0, Math.min(cum.length - 1, i | 0));
      return cum[k];
    },
    /** Index of the centerline vertex at or before arc length d. */
    indexAtDistance(d) {
      if (!(d > 0)) return 0;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cum[mid] <= d) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
    /** Vertex count of the committed centreline. */
    get pointCount() {
      return pts.length;
    },
    /** The decoded map this corridor was built from (D68 live voxel map). */
    island,
  };
}