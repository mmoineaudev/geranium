# V2-A Island Layout Proposal (D42–D46)

**Status:** published for the D42 layout gate; the layout it describes is COMMITTED
on branch `v2a-map-redraft` (HEAD `9020829`, `data/island.json`, G2 + G3 GREEN).
Final owner approval of the verdict-#2 geometry is pending on the parent card
(t_8db70678, blocked needs_input). Every number below was verified against the
committed data file — see §7 Verification.

**Basis.** Owner ruling D42 (SPEC §5.1, verbatim): *"The map space is still
underused, i would suggest redrafting a map entirely, it might lead to more
coherence than just updating the current one."* The island is regenerated under
the EXISTING laws only (SPEC §1.4, §4.8 v2-redraft clause): no new generation
law is invented anywhere in this proposal.

**Citations.** § = SPEC.html v2.0 sections; D-n = §5.1 decision log; G-n =
§3.1 gate registry. Commit hashes: `2c09283` (pre-redraft baseline),
`96d57a0` (initial redraft), `162d751`/`9875d15` (owner verdict #1 gentle-curve
redraw), `2ab5180`/`9020829` (owner verdict #2 turny-path iteration — FINAL).

**Path lineage (context for every path-following number below).** The corridor
geometry iterated twice on owner verdicts AFTER the initial redraft:
sinuosity 3.413 (`96d57a0`) → 2.427 (verdict #1, "gentler curves", `162d751`)
→ **2.416 (verdict #2, "more turny, but irregular … at least 8 turns",
`2ab5180` — final)**. All committed counts in this document are the FINAL
verdict-#2 values. Note: the SPEC §1.4/§4.8 prose still publishes the
pre-redraft D29 route figures (1062.7 m / 3.41×); D42's "sinuosity published
at regeneration" clause re-publishes them here — the prose sync belongs to the
integration card, not this proposal.

---

## 1. Spawn zone (D45; §1.4, §4.8, §4.12)

**Shape + size (the D45 publication the §4.12 law defers to this gate).**
An **organic noise-wobbled disc (blob)**: centre **(17, 192)**, base radius
**17 m**, edge wobbled **±2.6 m** by value noise (scale 11 m, salt `0x5a1e`),
clipped to land (h ≥ 1). Committed size: **971 tiles** (`masks.spawn`,
verified by RLE decode). The generator constants live in
`tools/gen-island.mjs` (`A.spawnZone`).

**Position relative to the gate.** The gate — cave mouth + broken stone arch,
west cliff edge **(8, 192)** (§4.8, D9: one gate only) — stands **inside** the
zone; the **path origin is inside** the zone (G3 v2 amendment: "path origin
inside the spawn zone"); the road runs out through the field (path tiles stay
road). The zone centre sits on the cliff-top shelf east of the cave mouth.

**Stone-and-lava theme.** Surface **material 6** (lava, `#ff6a2a` — §4.9
bright+saturated palette law) in **241 veins/pool tiles**, solid and
visual-only (no damage law); field stone elsewhere.

**Player-unbuildable exclusion — how it is expressed in the buildable mask.**
The generator excludes every SPAWN tile from the buildable mask at generation
time (§4.8 buildable-mask law: "the spawn zone is excluded from the mask
(D45)"). Committed and verified: `masks.buildable ∩ masks.spawn = 0` tiles;
buildable total **110 404**. Runtime reads the committed mask, never
re-derives it: `src/world/island.js` decodes `masks.spawn` (required field —
load throws if missing) and exposes `isSpawnZone(x, z)` / `maskAt('spawn')`;
`src/build/ghost.js` validity comes from the committed masks (§3.1 code map).
Gates: G6 asserts spawn-zone exclusion in the 10×6 legality matrix; G13
asserts sole-spawn-source + zero-audio (v2 amendment, §3.1).

**Mob-production → FX hook (visual only, ZERO audio).** Owner ruling verbatim
(§4.12): *"visual only: lightning flash + smoke, no sound"*. Law: **each time
the zone produces a mob**, it emits a **lightning flash + a smoke column** at
the production point (§1.3, §1.4, §4.8, §4.12). The data contract is
committed: `meta.spawnZone.fx = { flash: 'lightning', smoke: 'column',
perEvent: 'mob production', audio: 'none' }`. The hook fires at the wave
director's mob-production point, which is the path origin inside the zone —
there is no other production site. Runtime emission (the actual flash/smoke
rendering) is the V2-C spawn-integration card's scope; the map card commits
the zone, the mask and the FX contract only.

**Sole enemy source.** The zone is the ONLY enemy source on the map (§1.3:
enemies "pour from the single fixed spawn zone"; §4.12: "the only source of
enemies … the sole spawn origin (G3)"). No other spawn point exists in the
committed data; G3 (path origin inside the zone) and G13 (sole-source
assertion) enforce it.

---

## 2. Cottage placement + door orientation (D43; §1.4, §1.15)

**Placement — UNCHANGED.** SE plateau **(300, 300)**, flattened **12 × 12 at
8 m** (§4.8 cottage law; Blender landmark). Owner verdict #1 ruled the
cottage position stays; verdict #2 re-affirmed it.

**Door orientation law.** The exterior door **faces the arriving path** and is
the **only entrance** (D43, §1.4, §1.15). The yaw is DERIVED, not hand-picked:
`meta.cottage.doorYaw` = the direction of the final approach leg of the
committed route; the generator's `selfCheck` enforces `doorYaw == approach
direction` to 1e-9. Committed value: **2.427502 rad = 139.1°** (final
verdict-#2 geometry). Lineage of the derivation: 156.8° (initial redraft
`96d57a0`) → 143.1° (verdict #1) → **139.1°** (verdict #2) — the yaw
recomputes mechanically whenever the route geometry changes, which is why it
is a law and not a constant.

**What turns with it.** The landmark `rotY`, the exterior door panel and the
entry zone all rotate together (`interior.js` oriented zone); G5 [10c]/[10g]
follow the oriented door zone.

**Out of scope here (explicit).** The D43 interior clauses — the wall-clipping
fix and the owner-reported interior-invisibility diagnosis ("it is invisible",
2026-12-14, with before/after evidence) — belong to card **V2-D**, not to the
layout proposal or the map card.

---

## 3. Lantern line law (D46; §1.15, §4.8)

**The law (spacing formula).** Lanterns replace the 6 D35 campfire anchors
(campfires RETIRED — zero current-state references remain, §1.15/D46).
Two anchor groups:

1. **Corridor lines — pairs flanking the corridor at a regular interval:**

   - Interval **S = 24 m** of staircase arclength; anchor windows at
     **s = 36, 60, 84, … , stairLength − 40** (`sStart = 36` — the first pair
     sits just east of the spawn zone, which reads hostile; `sEndMargin = 40`
     — the last pairs yield to the cottage-yard ring).
   - Per window, **both sides where legal**. Each side: lateral offset uniform
     in **[3.5, 6.0] m** from the centreline, **±3.0 m** slide along the
     corridor axis per attempt, **40 attempts** per side, pure-hash rejection
     (salt `0x1a2b`) — the generator's determinism law (§4.8).
   - Ground legality (shared with the yard ring): dry (h ≥ 1), off path /
     water, **outside the spawn zone** and landmark footprints, **not in the
     cave tunnel (x ≤ 24)**, slope-legal, and **≥ 6 m** from any committed
     corridor lantern (`minSpacing = 6` — corridor-only; parallel switchback
     rows need it).
   - Constants: `tools/gen-island.mjs` `A.lanterns` = { spacingM: 24,
     sStart: 36, sEndMargin: 40, offsetMin: 3.5, offsetMax: 6.0, alongM: 3.0,
     attempts: 40, minSpacing: 6, yardR: 6.5, yardN: 8, salt: 0x1a2b }.

2. **Cottage yard ring.** **8 anchors at r = 6.5 m** around the cottage
   centre (6.5 m clears the rotated model corners — the half-diagonal is
   6.12 m). The door-approach anchors land on the path (the door faces the
   path), so a deterministic angle/radius spiral (band ≤ 1.75 m) resolves them
   to the nearest legal ring sample — the yard keeps its ring shape and the
   door approach stays clear. The ring is **exempt from the corridor
   minSpacing rule** (a deliberate ring at ~5 m spacing) but still obeys the
   ground-legality predicate.

**Expected committed count for the new map: 69 anchors** = **61 corridor +
8/8 yard** (`meta.lanterns.count = 69`, `yardPlaced = 8`; verified by decoding
the anchor list against the cottage radius).

**Build interaction.** Lantern tiles **block building** (committed runtime
behaviour); the campfire-era blocking retires with the campfires (§1.15:
"Campfire tiles no longer block building" refers to the retired campfire
tiles).

**Prop geometry — B5, placeholders only.** Current placeholders: dark-wood
pole + amber head. The B5 batch owns the real prop (emissive glass + halo
decal); the **emissive-only scatter law stands** — the scatter adds zero
lights, census unchanged (1 hemisphere + 1 sun + night-light pool; interior 0;
G2 [7], §1.15, §4.9).

---

## 4. Flower scatter law (D44; §1.15, §4.8)

**Density law + expected committed count.** Grass tufts are RETIRED (D44: the
grass "is currently not looking that good"); the v2 flower batch replaces them
as the ground-cover accent at **~1 flower per 80 dry non-path land tiles**
(§1.4, §1.15, §4.8).

- **Formula:** N = floor(E / 80), where **E** = dry non-path land tiles
  **outside the spawn zone AND outside the landmark footprints** (flowers do
  not grow in the lava field or the cottage yard).
- **Committed values (final geometry):** E = **114 843** → **N = 1 435**
  flowers (1 per 80.4 eligible tiles; density 1/80). Positions committed at
  `meta.flowerField.positions` (1 435 entries, tile-snapped, one per tile).
- **Deterministic scatter method:** **pure integer-hash rejection** over E
  (salt `0x4f17`) — the generator's determinism law (§4.8: integer-hash PRNG
  only, no Math.random). The scatter is seeded off the island's own seed; D7
  fixes the island for every run, so the scatter is fixed too — exactly like
  the glow flowers and the prop kit (§1.15).
- **Dry/non-path predicate:** dry = land column h ≥ 1, not water, not path;
  then outside `masks.spawn` and outside landmark footprints.
- **Behaviour:** walkable decoration — never blocks building; scale jitter
  **0.85–1.15** (the B2-kit law, §1.15).

**Glow flowers — UNCHANGED (D35).** They keep the **1 per 1 200** night-light
role (§1.15): on the committed island's 115 734 dry non-path land tiles
(118 831 land − 3 097 path) that is **96** glow flowers. The Flower Power
legendary (§1.16, D60) gives them their gameplay use.

**Prop geometry — B5, placeholders only.** Current placeholders: instanced
quads. The B5 batch owns the real flower models (owner taste gate); kinds
uniform over the manifest-derived glow list where applicable (§1.15).

---

## 5. KEPT unchanged (explicit confirmation)

Per D42 and the card constraints, the redraft stays inside the existing laws:

1. **Seeded generator** — integer-hash PRNG only, generator runs once
   (`tools/gen-island.mjs` → `data/island.json`, committed), runs load the
   file and never regenerate (D3, D7, §4.8). G2 asserts hash stability:
   committed == 2 fresh regenerations.
2. **D29 full-penetration route** — gate → cottage across the whole island,
   all four quadrants used, ≥ 25 % of map cells within 25 m of the centreline
   (committed: **25.6 %**), single walkable component. Route stats republished
   at regeneration (D42 clause): **752.1 m authored / 808.2 m staircase,
   sinuosity 2.416×** the 311.3 m straight (D26 floor ≥ 2.0 ✓), staircase
   ratio 1.087 inside the G7 ±10 % band. Turn character per owner verdict #2:
   **13 countable turns (≥ 30° deflection) = 4 sharp (118°/75°/73°/72°) +
   9 rounded (30–56°)**, irregular legs 17–53 m.
3. **D26/D28 serpentine corridor laws** — 3-tile-wide corridor; stepped
   terrain-following band riding the committed profile within ±1 m (embed-
   don't-wall, D28); the D28 flush invariant holds by construction (G3 [7]:
   **0 of 1 271** in-band tiles > 1 m above adjacent ground); valley kill-box;
   profile derived (not hand-authored) with the two-ceiling model outside the
   published transition windows W1 [0, 64] / W2 [stair−26, end].
4. **Terrain laws** — 384 × 384 @ 1 m (D3), terrace bands 6/10/14/18 m,
   central hill 22 m @ (170, 150), central mountain 24 m @ (202, 204) (D34 —
   visual maximum; committed clearance 46.7 m from the route), pond (90, 250)
   r ≈ 12, west cliffs framing the gate, walker-surface law (§4.8).
5. **§4.2 coin model as adopted input (D39 precedent)** — the redraft touches
   no economy term; the table and ratio band are unchanged (D42 row: "The
   §4.2 coin model stays an adopted input (D39 precedent)").
6. **Build laws** — D8/D55: road accepts the Barricade only; spawn zone
   unbuildable (D45); slope ≤ 30° (maxdh ≤ 1); no tower cap (D13).
7. **Emissive-only scatter law + light census** — zero scatter lights added;
   census unchanged (G2 [7]); the D47/D48 player-lantern + night-readability
   amendments are untouched by the map card.
8. **Map-coupled gates re-run on the new data** — G2 + G3 GREEN at `9020829`
   (G2 [2b] asserts the committed D42–D46 layout laws: spawn-mask counts +
   gate/origin inside + buildable-excluded + solid-confined lava; lantern
   anchor legality + corridor spacing + 8/8 yard ring; flower-field density +
   position legality; door yaw faces the path; G2 [7] scatter + light census;
   G3: origin inside the zone + D29 route laws re-proved).

---

## 6. Downstream consumption

- **t_5bb918e8** (island.js generator redraft) consumes this document as its
  committed target.
- **B5** (flowers + lanterns asset batch) owns the prop geometry behind the
  committed anchor/position datasets — placeholders only until then.
- **B6** (spawn-zone field assets) owns the field visuals behind the committed
  mask + `meta.spawnZone.fx` contract.
- **V2-C spawn integration** owns the runtime emission of the lightning-flash
  + smoke FX (visual only, zero audio nodes — G13 asserts).
- **V2-D** owns the D43 interior clauses (wall clipping, interior
  invisibility) — out of scope here.

## 7. Verification (how the numbers above were checked)

All counts decoded directly from the committed `data/island.json`
(RLE masks, pack `mat*512 + len`, dims 384×384):

| quantity | value | source |
|---|---|---|
| spawn tiles | 971 | `masks.spawn` decode |
| buildable ∩ spawn | 0 | mask decode |
| buildable tiles | 110 404 | `masks.buildable` decode = `meta.buildableTiles` |
| lava tiles | 241 | `meta.spawnZone.lavaTiles` |
| lantern anchors | 69 (61 corridor + 8 yard) | `meta.lanterns.count` / anchor list vs cottage radius |
| flower positions | 1 435 | `meta.flowerField.positions` length |
| flower eligible tiles | 114 843 | `meta.flowerField.eligible` (floor(/80) = 1 435) |
| cottage door yaw | 2.427502 rad (139.1°) | `meta.cottage.doorYaw` |
| path length | 752.1 m authored, 22 nodes | `meta.corridorLengthM`, `path.nodes` |
| land / path / water tiles | 118 831 / 3 097 / 401 | `meta` |

Gate state at `9020829`: **G2 GREEN, G3 GREEN** (delivery record: parent card
t_8db70678, run-81 comment); full suite 11/12 GREEN (`g8_combat` RED is the
pre-existing SPEC↔constants tower drift, out of map scope). Generator
determinism: committed data == fresh regenerations (sha256-stable, G2).