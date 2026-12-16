// GERANIUM — dynamic rerouting: the D68 amendment of D8 (card V3-E).
//
// D8's corridor is the DEFAULT ground route, not the exclusive one. This
// module owns the "when the road is broken, walk around it" half:
//
//   * a ROAD CACHE over the committed centerline — for every centreline
//     vertex, is the road EDGE still legal on the live voxel map (tile
//     standable + the maxdh ≤ 1 step onto it)? A suffix scan turns that into
//     "first broken vertex from here" in O(1) per unit per frame (≈0.2 ms to
//     build over 750 vertices, invalidated by the live-map revision).
//   * a WALK GRID over the whole 384² live voxel map (surface ≥ 1 m, not
//     water except the authored ford, 2 rows of headroom, and the same slope
//     law between neighbours with no corner-cutting diagonals). ≈5–10 ms, so
//     it is built LAZILY — only when a detour has to be planned.
//   * A* over that grid for a DETOUR around an obstruction, rejoining the
//     committed centerline at the first intact corridor vertex past the break
//     (the owner's "take the shortest path to reach the patch again").
//   * the S8 sealed fallback: when no walkable route exists the ground unit
//     HOLDS at the nearest impassable edge (no wall-breaking in v3) and
//     resumes the moment the map changes again.
//
// CACHING (the perf half of the card, G10): island.revision is bumped by every
// runtime voxel edit (world/island.js removeVoxel), so mining invalidates
// exactly one rebuild of each layer. A detour plan is the only expensive step
// and happens once per unit per obstruction (a 4-tile detour measured 0.1 ms,
// 7 A* nodes; 60 units walking an open road cost 0.04 ms/frame in total).
//
//   Why not a whole-map flow field to the cottage: the field would encode the
//   FREE shortcut the D8 invariant forbids — Dijkstra from the gate to the
//   cottage over the open island measures 351 m against the 881 m corridor
//   (sinuosity 2.6), so a goal field would silently re-route every mob the
//   moment anything was mined. A* to the rejoin tile keeps the committed road
//   the default (G7 [2]: with no obstruction the path is byte-identical to
//   the pre-D68 centreline walk) and pays only for the tiles the detour uses.
//   The fallback route (corridor not rejoinable) is a plain A* to the goal
//   tile over the same cached grid.
//
// Three-free, like the rest of the enemy core: the gates and the browser run
// this exact code.
//
// UNAFFECTED (D68 (c)): flyers (Moth — `stepMoth`) and underground types
// (Mole — its burrow state passes under everything) never consult this module.
// Sapper keeps its own off-road tower seek; only its road run is reroutable.

// ---------------------------------------------------------------------------
// D68 tuning (lives here, not in constants.js: D68 is an enemy-core rule and
// the card keeps the edit surface inside src/enemies/). All of it is policy —
// the published walk laws below are not.
// ---------------------------------------------------------------------------
export const REROUTE = Object.freeze({
  /** Plan once the next broken centerline tile is this close (metres). */
  LOOKAHEAD_M: 1.5,
  /** S8 hold: how far short of the impassable edge a unit stands. */
  HOLD_BACK_M: 0.75,
  /** D68 (a) goal reading: 'goal' = fall back to the shortest route to the
   *  cottage when the corridor ahead cannot be rejoined; 'hold' = S8 only. */
  FALLBACK: 'goal',
  /** S8 default (owner ruling pending, vetoable): a sealed unit HOLDS at the
   *  edge — no wall-breaking in v3. 'pass' restores the pre-D68 walk-through. */
  SEALED_MODE: 'hold',
  /** A* safety cap (a pathological map must not stall a frame). */
  MAX_ASTAR_NODES: 40000,
});

const SQRT2 = Math.SQRT2;
// 8-neighbour steps, cost = metres. Orthogonal first: A* tie-breaking is
// deterministic on this order, which keeps the whole sim reproducible at
// every sim speed (G7 [10]).
const DIRS = Object.freeze([
  [1, 0, 1], [0, 1, 1], [-1, 0, 1], [0, -1, 1],
  [1, 1, SQRT2], [-1, 1, SQRT2], [1, -1, SQRT2], [-1, -1, SQRT2],
]);

// ---------------------------------------------------------------------------
// The walk law (SPEC §4.8 "slope ≤ 30°" as maxdh ≤ 1, D67 S5 ford, G3's
// path-tile law applied island-wide).
// ---------------------------------------------------------------------------

/** The committed ford tiles — the ONE authored walkable wet crossing. */
function fordSetOf(island) {
  const ford = island.meta && island.meta.river && island.meta.river.ford;
  const set = new Set();
  if (ford && Array.isArray(ford.tiles)) for (const [x, z] of ford.tiles) set.add(x + ',' + z);
  return set;
}

/** Is one tile standable on the live map? (surface, water/ford, headroom) */
function tileWalkable(island, fordSet, x, z) {
  const y = island.surfaceY(x, z);
  if (y < 1) return 0; // sea / void
  if (island.isWater(x, z) && !fordSet.has(x + ',' + z)) return 0;
  if (island.matAt(x, y, z) !== 0 || island.matAt(x, y + 1, z) !== 0) return 0; // no headroom
  return 1;
}

// ---------------------------------------------------------------------------
// Min-heap over flat pair arrays (f, value). Preallocated per navigator so a
// plan never allocates: the open list is at most the tile count.
// ---------------------------------------------------------------------------
class MinHeap {
  constructor(capacity) {
    this.f = new Float64Array(capacity);
    this.v = new Int32Array(capacity);
    this.n = 0;
  }

  get size() {
    return this.n;
  }

  push(f, v) {
    let i = this.n++;
    this.f[i] = f;
    this.v[i] = v;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.f[p] <= this.f[i]) break;
      this.swap(p, i);
      i = p;
    }
  }

  pop() {
    const topF = this.f[0];
    const topV = this.v[0];
    const n = --this.n;
    if (n > 0) {
      this.f[0] = this.f[n];
      this.v[0] = this.v[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const m = r < n && this.f[r] < this.f[l] ? r : l;
        if (this.f[i] <= this.f[m]) break;
        this.swap(i, m);
        i = m;
      }
    }
    return [topF, topV];
  }

  swap(a, b) {
    const f = this.f[a];
    this.f[a] = this.f[b];
    this.f[b] = f;
    const v = this.v[a];
    this.v[a] = this.v[b];
    this.v[b] = v;
  }
}

/** Full island walk grid for one live-map revision (the expensive layer). */
function buildWalkGrid(island, extraBlocked) {
  const grid = island.grid;
  const cells = grid * grid;
  const walk = new Uint8Array(cells);
  const surface = new Int16Array(cells);
  const fordSet = fordSetOf(island);
  let count = 0;
  for (let z = 0; z < grid; z++) {
    for (let x = 0; x < grid; x++) {
      const i = z * grid + x;
      surface[i] = island.surfaceY(x, z);
      if (!tileWalkable(island, fordSet, x, z)) continue;
      walk[i] = 1;
      count++;
    }
  }
  if (extraBlocked) {
    for (const [x, z] of extraBlocked) {
      if (x < 0 || z < 0 || x >= grid || z >= grid) continue;
      const i = z * grid + x;
      if (walk[i]) {
        walk[i] = 0;
        count--;
      }
    }
  }
  return { walk, surface, grid, cells, walkable: count };
}

/**
 * Create the navigator for one corridor over one decoded island.
 * opts:
 *   island, corridor — required (corridor carries `island` when produced by
 *                      createCorridor, so waves.js wires itself)
 *   extraBlocked     — optional [[x,z],…] overlay (test hook and, later, the
 *                      D66 building cubes); toggled by setBlocked/clearBlocked
 */
export function createNavigator({ island, corridor, extraBlocked = null } = {}) {
  if (!island) throw new Error('createNavigator: island required');
  if (!corridor) throw new Error('createNavigator: corridor required');

  const grid = island.grid;
  const cells = grid * grid;
  const cl = corridor.centerlineTiles();
  const n = cl.length;
  const fordSet = fordSetOf(island);

  let blockedOverlay = extraBlocked ? extraBlocked.map((t) => [t[0], t[1]]) : null;
  let overlaySet = blockedOverlay ? new Set(blockedOverlay.map(([x, z]) => x + ',' + z)) : null;

  let road = null; // cheap centreline obstruction cache (the per-frame path)
  let cache = null; // full island walk grid (built only when a plan needs it)
  // One generation counter across both layers: bumps on every rebuild, so an
  // S8 hold re-arms after a live-map edit OR an overlay change.
  let generation = 0;

  const stats = {
    roadBuilds: 0,
    roadMs: 0,
    gridBuilds: 0,
    gridMs: 0,
    searches: 0,
    plans: 0,
    holds: 0,
    cacheHits: 0,
  };

  // A* scratch (one per navigator — a plan never allocates)
  const gScore = new Float64Array(cells);
  const stamp = new Int32Array(cells);
  const parent = new Int32Array(cells);
  const heap = new MinHeap(cells + 1);
  let gen = 0;

  const idx = (x, z) => z * grid + x;

  // -------------------------------------------------------------------------
  // Layer 1 — the road cache: ONE pass over the committed centerline.
  // -------------------------------------------------------------------------
  function ensureRoad() {
    const revision = island.revision | 0;
    if (road && road.revision === revision) {
      stats.cacheHits++;
      return road;
    }
    const t0 = performance.now();
    const walk = new Uint8Array(n);
    const surface = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const [x, z] = cl[i];
      surface[i] = island.surfaceY(x, z);
      walk[i] = tileWalkable(island, fordSet, x, z) && !(overlaySet && overlaySet.has(x + ',' + z)) ? 1 : 0;
    }
    // edgeOk[i] = the road can be walked INTO vertex i: the tile is standable
    // AND the step from its predecessor respects maxdh ≤ 1. That is how a
    // mined column (surface drops 2 m+) breaks the road even though the tile
    // alone still reads "land, dry, open sky".
    const edgeOk = new Uint8Array(n);
    const blockedFrom = new Int32Array(n + 1);
    blockedFrom[n] = n;
    for (let i = 0; i < n; i++) {
      let ok = walk[i] === 1;
      if (ok && i > 0) ok = Math.abs(surface[i] - surface[i - 1]) <= 1;
      edgeOk[i] = ok ? 1 : 0;
    }
    for (let i = n - 1; i >= 0; i--) blockedFrom[i] = edgeOk[i] ? blockedFrom[i + 1] : i;
    const ms = performance.now() - t0;
    stats.roadBuilds++;
    stats.roadMs += ms;
    generation++;
    road = { generation, revision, walk, surface, edgeOk, blockedFrom, ms };
    return road;
  }

  // -------------------------------------------------------------------------
  // Layer 2 — the full walk grid (lazy: only a plan needs it).
  // -------------------------------------------------------------------------
  function ensureCache() {
    const revision = island.revision | 0;
    if (cache && cache.revision === revision) return cache;
    const t0 = performance.now();
    const built = buildWalkGrid(island, blockedOverlay);
    const ms = performance.now() - t0;
    stats.gridBuilds++;
    stats.gridMs += ms;
    generation++;
    cache = { generation, revision, ...built, ms };
    return cache;
  }

  /** Legal step from cell i to (x+dx, z+dz) under the published walk laws. */
  function stepOk(walk, surface, i, x, z, dx, dz) {
    const nx = x + dx;
    const nz = z + dz;
    if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) return -1;
    const ni = idx(nx, nz);
    if (!walk[ni]) return -1;
    if (Math.abs(surface[ni] - surface[i]) > 1) return -1;
    if (dx !== 0 && dz !== 0) {
      // No corner-cutting: both orthogonal neighbours must be walkable at a
      // legal step height from here too.
      const a = idx(x + dx, z);
      const b = idx(x, z + dz);
      if (!walk[a] || !walk[b]) return -1;
      if (Math.abs(surface[a] - surface[i]) > 1) return -1;
      if (Math.abs(surface[b] - surface[i]) > 1) return -1;
    }
    return ni;
  }

  /** Octile distance in metres — admissible and consistent. */
  function heuristic(ax, az, bx, bz) {
    const dx = Math.abs(ax - bx);
    const dz = Math.abs(az - bz);
    return dx + dz + (SQRT2 - 2) * Math.min(dx, dz);
  }

  /**
   * A* from tile (sx,sz) to tile (gx,gz) on the CURRENT walk grid.
   * Returns { tiles: [[x,z],…] (start excluded), cost (metres), nodes } or
   * null when no route exists. Deterministic: fixed direction order, equal-f
   * nodes pop in push order.
   */
  function search(sx, sz, gx, gz) {
    const c = ensureCache();
    const { walk, surface } = c;
    if (sx < 0 || sz < 0 || sx >= grid || sz >= grid) return null;
    if (gx < 0 || gz < 0 || gx >= grid || gz >= grid) return null;
    const s = idx(sx, sz);
    const goal = idx(gx, gz);
    if (!walk[s] || !walk[goal]) return null;
    gen++;
    stats.searches++;
    heap.n = 0;
    stamp[s] = gen;
    gScore[s] = 0;
    parent[s] = -1;
    heap.push(heuristic(sx, sz, gx, gz), s);
    let nodes = 0;
    while (heap.size > 0) {
      const [, cur] = heap.pop();
      if (cur === goal) break;
      const cx = cur % grid;
      const cz = (cur / grid) | 0;
      nodes++;
      if (nodes > REROUTE.MAX_ASTAR_NODES) break;
      const base = gScore[cur];
      for (const [dx, dz, w] of DIRS) {
        const ni = stepOk(walk, surface, cur, cx, cz, dx, dz);
        if (ni < 0) continue;
        const nd = base + w;
        if (stamp[ni] === gen && nd >= gScore[ni]) continue;
        stamp[ni] = gen;
        gScore[ni] = nd;
        parent[ni] = cur;
        heap.push(nd + heuristic(ni % grid, (ni / grid) | 0, gx, gz), ni);
      }
      if (nodes > REROUTE.MAX_ASTAR_NODES) break;
    }
    if (stamp[goal] !== gen || !Number.isFinite(gScore[goal])) return null;
    const tiles = [];
    let cur = goal;
    while (cur !== s && cur !== -1) {
      tiles.push([cur % grid, (cur / grid) | 0]);
      cur = parent[cur];
    }
    if (cur !== s) return null;
    tiles.reverse();
    return { tiles, cost: gScore[goal], nodes };
  }

  /**
   * The tile a plan may start from. Normally the unit's own tile; when the
   * unit is standing on a tile that is no longer standable (a second mine
   * opened under it) the search starts from the nearest walkable neighbour,
   * so a unit can always walk OUT of a hole it just made (DIRS order keeps
   * the choice deterministic).
   */
  function startTileFor(sx, sz) {
    const c = ensureCache();
    if (sx < 0 || sz < 0 || sx >= grid || sz >= grid) return [sx, sz];
    if (c.walk[idx(sx, sz)]) return [sx, sz];
    for (const [dx, dz] of DIRS) {
      const nx = sx + dx;
      const nz = sz + dz;
      if (nx < 0 || nz < 0 || nx >= grid || nz >= grid) continue;
      if (c.walk[idx(nx, nz)]) return [nx, nz];
    }
    return [sx, sz];
  }

  /**
   * Index of the first broken road edge at or after the unit's own position,
   * or `n` when the road ahead is open. ALLOCATION-FREE on the warm road
   * cache: this is the per-frame query (60 units × 60 fps), so it returns a
   * number, not an object (G10 grades the heap).
   */
  function brokenIndex(e) {
    const c = ensureRoad();
    return c.blockedFrom[corridor.indexAtDistance(e.dist)];
  }

  /**
   * The obstruction ahead of `e` on the committed centerline, or null.
   * { index, tile, dist } — for the plan path, the gates and the probes.
   */
  function blockedAhead(e) {
    const j = brokenIndex(e);
    if (j >= n) return null;
    return { index: j, tile: [cl[j][0], cl[j][1]], dist: corridor.distAt(j) };
  }

  /**
   * First centerline vertex strictly after `from` whose road edge is intact
   * again — the rejoin point (the far side of the break, not the break's own
   * exit tile). -1 when the road never recovers.
   */
  function rejoinAfter(from) {
    const c = ensureRoad();
    for (let k = from + 1; k < n; k++) if (c.edgeOk[k]) return k;
    return -1;
  }

  /**
   * Plan the route a blocked ground unit should take, from its live position.
   * Returns:
   *   { kind:'detour', start, tiles, cost, targetIndex, targetTile, targetDist }
   *       — around the break, rejoining the road at the first intact vertex;
   *   { kind:'goal', start, tiles, cost }
   *       — the corridor ahead cannot be rejoined, so the shortest walkable
   *         path to the cottage (D68 (a): "the same goal"), only while
   *         REROUTE.FALLBACK === 'goal';
   *   { kind:'hold', atIndex }
   *       — S8: no walkable route at all.
   */
  function plan(e) {
    stats.plans++;
    const bi = brokenIndex(e);
    if (bi >= n) return null;
    const block = { index: bi };
    const [sx, sz] = startTileFor(Math.floor(e.x), Math.floor(e.z));
    const rejoin = rejoinAfter(block.index);
    if (rejoin >= 0) {
      const [tx, tz] = cl[rejoin];
      const found = search(sx, sz, tx, tz);
      if (found) {
        return {
          kind: 'detour',
          start: [sx, sz],
          tiles: found.tiles,
          cost: found.cost,
          targetIndex: rejoin,
          targetTile: [tx, tz],
          targetDist: corridor.distAt(rejoin),
          blockedIndex: block.index,
          nodes: found.nodes,
        };
      }
    }
    if (REROUTE.FALLBACK === 'goal') {
      const goal = island.meta.cottage;
      const found = search(sx, sz, goal.x, goal.z);
      if (found) {
        return {
          kind: 'goal',
          start: [sx, sz],
          tiles: found.tiles,
          cost: found.cost,
          blockedIndex: block.index,
          nodes: found.nodes,
        };
      }
    }
    return { kind: 'hold', atIndex: block.index, blockedIndex: block.index };
  }

  /** Pin the unit at the nearest impassable edge (S8 hold). */
  function hold(e, atIndex) {
    stats.holds++;
    const edge = Math.max(0, corridor.distAt(atIndex) - REROUTE.HOLD_BACK_M);
    if (e.dist < edge) e.dist = edge; // step up to the edge, never past it
    const p = corridor.positionAt(e.dist);
    e.x = p.x + -p.dirZ * e.lateral;
    e.z = p.z + p.dirX * e.lateral;
    e.dirX = p.dirX;
    e.dirZ = p.dirZ;
    e.route = null;
    e.hold = { generation: road ? road.generation : -1, revision: island.revision | 0, atIndex };
  }

  function startRoute(e, p) {
    e.hold = null;
    e.route = {
      kind: p.kind,
      start: p.start ?? [Math.floor(e.x), Math.floor(e.z)],
      tiles: p.tiles,
      i: 0,
      cost: p.cost,
      targetDist: p.kind === 'detour' ? p.targetDist : null,
      blockedIndex: p.blockedIndex,
    };
    // The published plan (probes + G7 read it): the tiles the unit will walk.
    e.route.published = p.tiles.map(([x, z]) => [x, z]);
  }

  /** Walk along the route by `step` metres; completes it when reached. */
  function steer(e, step, corr) {
    const route = e.route;
    let left = step;
    let guard = 0;
    while (left > 0 && route.i < route.tiles.length && guard++ < 4096) {
      const [tx, tz] = route.tiles[route.i];
      const wx = tx + 0.5;
      const wz = tz + 0.5;
      const dx = wx - e.x;
      const dz = wz - e.z;
      const d = Math.hypot(dx, dz);
      if (d <= 1e-9) {
        route.i++;
        continue;
      }
      if (d <= left) {
        e.x = wx;
        e.z = wz;
        left -= d;
        route.i++;
        // Road progress is re-derived from the live position at each waypoint
        // (barricade arcs, HUD progress, blob splits read it); a detour never
        // claims more than the arc it rejoins at.
        const pr = corr.projectToCorridor(e.x, e.z);
        e.dist = route.kind === 'detour' ? Math.max(e.dist, Math.min(pr.dist, route.targetDist)) : pr.dist;
      } else {
        e.x += (dx / d) * left;
        e.z += (dz / d) * left;
        e.dirX = dx / d;
        e.dirZ = dz / d;
        left = 0;
      }
    }
    if (route.i >= route.tiles.length) {
      e.route = null;
      if (route.kind === 'goal') {
        e.dist = corr.lengthM; // reached the cottage → siege leak
        return true;
      }
      e.dist = route.targetDist;
      const p = corr.positionAt(e.dist);
      e.dirX = p.dirX;
      e.dirZ = p.dirZ;
      // The rejoin point is a centerline tile centre: the unit lands back in
      // the lane it was walking (lateral 0 unless a spread was authored).
      e.x = p.x + -p.dirZ * e.lateral;
      e.z = p.z + p.dirX * e.lateral;
    }
    return true;
  }

  /**
   * Drive one ground unit for a frame, D68 style. Returns TRUE when this
   * module owned the frame (the unit is detouring or holding), FALSE to let
   * the normal committed-centerline walk run — the unobstructed default.
   *
   * The detour steers from the unit's LIVE position toward the next waypoint
   * (never from a cached origin), so knockback and slows compose with it.
   */
  function drive(e, dt, ctx, speedIn) {
    const { corridor: corr } = ctx;
    // types.js passes effectiveSpeed(e) so the speed law has ONE home; the
    // local product is the fallback for direct probe calls.
    const speed = speedIn ?? e.speed * (1 + e.slowPct) * e.speedMul;

    // ---- holding (S8) -----------------------------------------------------
    if (e.hold) {
      const gen2 = road ? road.generation : -1;
      if (e.hold.generation !== gen2) {
        // The map changed (a live edit or a seal lifting): re-plan the same
        // unit — the edge may have opened.
        e.hold = null;
        const replan = plan(e);
        if (!replan) return false; // road is clear again → normal walk
        if (replan.kind === 'hold') {
          if (REROUTE.SEALED_MODE !== 'hold') return false;
          hold(e, replan.atIndex);
          return true;
        }
        startRoute(e, replan);
        return steer(e, speed * dt, corr);
      }
      return true; // still sealed: stand at the edge, no progress
    }

    // ---- detouring --------------------------------------------------------
    if (e.route) {
      // A route that is itself re-obstructed (a second hole, a placed cube)
      // falls back to a fresh plan — the same law on the live grid.
      const c = ensureCache();
      // Stale = the route no longer satisfies the walk law: a waypoint is
      // unwalkable, or the step onto it broke maxdh <= 1 (a second mine can
      // drop a waypoint 2 m without making the tile itself unstandable).
      let stale = false;
      let px = Math.floor(e.x);
      let pz = Math.floor(e.z);
      let ps = c.surface[idx(Math.min(grid - 1, Math.max(0, px)), Math.min(grid - 1, Math.max(0, pz)))];
      for (let k = e.route.i; k < e.route.tiles.length; k++) {
        const [tx, tz] = e.route.tiles[k];
        const ci = idx(tx, tz);
        if (!c.walk[ci] || Math.abs(c.surface[ci] - ps) > 1) {
          stale = true;
          break;
        }
        ps = c.surface[ci];
      }
      if (stale) {
        e.route = null;
        const replan = plan(e);
        if (!replan) return false;
        if (replan.kind === 'hold') {
          if (REROUTE.SEALED_MODE !== 'hold') return false;
          hold(e, replan.atIndex);
          return true;
        }
        startRoute(e, replan);
      }
      return steer(e, speed * dt, corr);
    }

    // ---- default road walk: only a nearby break changes anything ----------
    // Allocation-free hot path: one array read per unit per frame.
    const bi = brokenIndex(e);
    if (bi >= n) return false;
    if (corridor.distAt(bi) - e.dist > REROUTE.LOOKAHEAD_M) return false;
    const p = plan(e);
    if (!p) return false;
    if (p.kind === 'hold') {
      if (REROUTE.SEALED_MODE !== 'hold') return false; // vetoed: walk on (pre-D68)
      hold(e, p.atIndex);
      return true;
    }
    startRoute(e, p);
    return steer(e, speed * dt, corr);
  }

  return {
    /** The full walk grid (built lazily; rebuilt on every live-map edit). */
    get gridSpec() {
      return ensureCache();
    },
    /** The cheap centreline obstruction cache. */
    get roadSpec() {
      return ensureRoad();
    },
    /** Live-map revision both caches are keyed on. */
    get revision() {
      return island.revision | 0;
    },
    get stats() {
      return { ...stats };
    },
    /** Search API (the gate's oracle comparison drives the same grid). */
    search,
    blockedAhead,
    rejoinAfter,
    plan,
    drive,
    /** Toggle the extra-blocked overlay (S8 tests; reserved for D66 cubes). */
    setBlocked(tiles) {
      blockedOverlay = tiles ? tiles.map((t) => [t[0], t[1]]) : null;
      overlaySet = blockedOverlay ? new Set(blockedOverlay.map(([x, z]) => x + ',' + z)) : null;
      road = null;
      cache = null;
      generation++;
    },
    clearBlocked() {
      blockedOverlay = null;
      overlaySet = null;
      road = null;
      cache = null;
      generation++;
    },
    /** Walkable test on the current walk grid (gates/probes). */
    walkableAt(x, z) {
      const c = ensureCache();
      if (x < 0 || z < 0 || x >= grid || z >= grid) return false;
      return c.walk[idx(x, z)] === 1;
    },
  };
}
