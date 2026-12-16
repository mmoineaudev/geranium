# V2-M — v2 + v3 TERMINAL ACCEPTANCE (D62, D67–D73)

Assembled 2026-12-16 on branch `v2a-map-redraft`.

| | |
|---|---|
| Acceptance tree | **5c64e2c** (clean; `git status --short` empty) |
| Gate battery run at | **8fbbfbf** — the app tree (src/, index.html, data/, assets/, indices) is byte-identical to 5c64e2c; the only later commit, 5c64e2c, touches `tools/gates/g10_perf.mjs`, which no other gate imports |
| SPEC of truth | SPEC.html v2.0 + D63–D73 (ratified 2026-12-15/16) |
| Owner sign-off | **PENDING** — this document is the package for the playtest |

Commits that closed acceptance-side gaps during this card (both scoped, documented below):
`d572d3b` §4.10 factory caps class (G12 green) · `8fbbfbf` V3-F interior renders committed ·
`5c64e2c` G10 stress-kit assert reads the published roster.

---

## 1. Gate matrix — full §3.1 suite at the acceptance tree

Every row was run in one sequential battery
(`for g in …; do node tools/gates/$g.mjs; done`, log: `V2M-gates.log`, this attachment).

| Gate | Command | Exit | Headline (verbatim from the run) |
|---|---|---|---|
| G1 boot | `node tools/gates/g1_boot.mjs` | **0** | §4.2 rows 1, 2, 3, 15, 27, 30, 45, 60 recompute exactly (SPEC ↔ gate ↔ constants.js) |
| G2 island | `node tools/gates/g2_island.mjs` | **0** | generator hash-stable (committed == 2 fresh runs), 144 chunks greedy 34.8 %, 134 scene draws (+14 bloom), D35 scatter legal + light census unchanged |
| G3 path | `node tools/gates/g3_path.mjs` | **0** | one walkable corridor gate→cottage, road build law exact, D26 sinuosity ≥ 2.0, D29 coverage ≥ 25 % + 4 quadrants, stepped band, D28 flush, D34 mountain off-path, **D67 turn law v3 + river continuity (one walkable ford)** |
| G4 move | `node tools/gates/g4_move.mjs` | **0** | §4.1 accel/coast tick-by-tick, apex v₀²/2g ±5 %, swept solve never tunnels, 10 000-frame containment on the real island, D31 step-up (1 m crossed, 2 m blocks), D17 physical-only map |
| G5 views | `node tools/gates/g5_views.mjs` | **0** | 101 checks: Tab flight 0.4 s, zoom clamps, time stop, D25 help, D27 HUD (10 slots == §4.3 catalog, all tooltips recomputed), D33 grip-axis proof **all 6 weapons incl. the pickaxe**, D35/D43 interior + door-only entry (4 faces block, jump can't clear), D36 tracers, **D49/D50 orbit 20°/85° exact + player body Δ12 meshes hidden in FPS**, **D51/D52 speed x1–x5 both views + TD→FPS reset**, scope chain, range ring, health bars |
| G6 build | `node tools/gates/g6_build.mjs` | **0** | 25 checks: §4.3 catalog exact (ten towers), **10×6 legality matrix**, D55 road law = Barricade only, ledger 1000 ops, D11 time stop, D13 no cap, D31 perpendicular snap on every in-band tile, **D66 cube matrix** |
| G7 waves | `node tools/gates/g7_waves.mjs` | **0** | 54 checks: **D68 router is the default route** (detour == Dijkstra oracle to 1e-9, unobstructed trace == centreline byte for byte over 24 031 frames, S8 hold), §4.5 behaviours 10/10, §4.2 full 1..60 sweep, boss cycle, siege cap, **D32 stacking**, **D51/D52/D53 buttons + 120 s idle auto-trigger + skipDusk**, **D52 determinism x1 vs x3/x4/x5 byte-identical** |
| G8 combat | `node tools/gates/g8_combat.mjs` | **0** | 131 checks: §4.3/§4.4/§4.6 doc↔code (ten towers), DPS ±5 %, **D54 specials** (rail charge tell, persistent VISIBLE burn, doom single target, dart pierce 3/4/5, beacon four mechanics), D14 destruction, Geranium petals, **D57 ×1.50/×2.00 ladder**, D36 3D endpoints, **D64 S1 tool law** |
| G9 econ | `node tools/gates/g9_econ.mjs` | **0** | 39 checks: ledger conservation over 20 days, paid-ammo caps, day-income band 599–1066, ratio band [1.2, 6.8], **D56 ammo 1/2/3/13**, **D64/D65 pickaxe ledger** |
| G11 leak | `node tools/gates/g11_leak.mjs` | **0** | geometries 115→115, textures 15→15, materials 183→183, meshes 422→422, listeners 86→86 over 3 restarts, 0 zombie audio nodes, 0 errors |
| G12 manifest | `node tools/gates/g12_manifest.mjs` | **0** | 89 rows / 89 ready, every row validates (digest, recount, caps, render pair), **owner_review coverage 89/89**, D19 refusal, tamper proof, 10 doc classes == ASSET_CAPS |
| G13 collectibles | `node tools/gates/g13_collectibles.mjs` | **0** | 103 checks: **D58–D60** five run-scoped legendaries + all five effects + flower→turret conversion, **D45 spawn-zone lightning/smoke + zero audio nodes**, **D71 aim tooltip** |
| G14 lighting | `node tools/gates/g14_lighting.mjs` | **0** | bloom chain RenderPass→UnrealBloomPass→OutputPass, MSAA samples 4 on the composer target, bloom 0.85/0.5/0.78 == constants, night census **13 == NIGHT_LIGHT_BUDGET** (12 pool + lantern), lantern a real PointLight 2.60 amber d17 tracking the player, moon 0.354, hemi floor 0.455, **pure black 0.0000 %**, lantern A/B +3.25 mean-lum, bloom A/B +20.01 mean-lum, halo 1 053 932 px |

**13 / 13 GREEN** (G1–G9, G11–G14; G10 is dispatched separately by `./launch.sh perf` per §3.3 and is
reported in §2).

Gate-drift closed during acceptance (not a tolerance change):
`tools/gates/g10_perf.mjs` asserted a frozen **7/7 tower kit** in the wave-15 stress scene; V2-H took
`TOWER_ORDER` to ten (D54/D55), so the row had been RED since that commit. The law is now *one tower
per TOWER_ORDER family, none failed* — read from the same constant the scene places from (verified:
`ok stress scene: 10/10 tower kit placed`).

---

## 2. G10 perf (§3.3, D23 methodology, D73 disclosure)

Full 600 s soak at the acceptance tree, plus a **pre-V3-D baseline** (`618d0ce`, V3-F end) run in the
same hour with the byte-identical gate, per the D73 rule that a load-sensitive verdict must be
attributed against a baseline tree.

| Row | HEAD 5c64e2c (600 s) | Baseline 618d0ce (600 s) | Verdict |
|---|---|---|---|
| ambient p99 | 20.70 / 20.90 (2 attempts) vs floor+slack 19.40 | 20.70 vs 19.10 | RED on **both** trees |
| stress p99 | 20.70 / 21.50 vs 19.20 | 21.30 vs 19.10 | RED on **both** trees |
| dropped frames > 33.4 ms | **0** (max 21.80 ms) | **0** (max 21.70 ms) | GREEN both |
| p50 | **16.70 ms** exactly (vsync-locked) | 16.70 | GREEN both |
| draws | 162 ambient / 198 stress ≤ 260 | 153 / 209 ≤ 260 | GREEN both |
| night lights through the soak | 2 ≤ 13 | 2 ≤ 13 | GREEN both |
| **heap band over 600 s** | **1.220 MB** (series 14.785 → 16.005) | **0.709 MB** (13.816 → 14.525) | **RED at HEAD only** |
| page/console errors | 0 | 0 | GREEN both |

Reading:
- The two p99 rows are **host/harness level today, not a code delta**: the same rows are RED on the
  pre-V3-D baseline in the same hour with values within 0.2–0.6 ms of HEAD, 0 dropped frames and a
  vsync-locked p50. D73's floor+slack criterion carries ~no margin on this box (SPEC D23 published
  the blank-page floor itself at 17.3–17.8 ms against a 16.7 ms budget).
- **Bloom delta (D61): p99 on−off = +1.30 ms, draws on−off = +14, shipping ON** (baseline: +1.30 ms /
  +6 draws). The stack holds every hard budget: no drop-limit change, draws 198 ≤ 260, lights 2 ≤ 13.
- The **heap band is a real delta at HEAD** (+0.51 MB vs baseline over the same window). It is
  pre-existing relative to V3-D: the V3-E card measured 1.257 MB on 3727d37 and 1.416 MB at its own
  head. Both series crawl (never spike, never monotonic), so this reads as a slow per-frame retention
  of ~0.85 KB/s introduced in the V3-D window, not a runaway. Filed as a follow-up card with these
  numbers — it does not touch any hard budget other than the heap band.

---

## 3. Decision coverage D42–D73 → evidence

| Decision | Where it is proven |
|---|---|
| D42 map redraft + owner layout | G2 + G3 green; layout approval recorded (§4) |
| D43 cottage: interior visible, door-only entry, door faces path | G5 [10a–j]: loop-frame pixel law 33 colours, four faces block, jump cannot clear, real W walk stopped, F admits, trigger aligned to doorYaw |
| D44/D46 flowers replace grass, lantern lines replace campfires | G2 (scatter + B5 census blocks, retirement checks), G11 (draws 422 meshes stable); B4/B5 flips 89/89 |
| D45 spawn zone: stone/lava, sole spawn source, unbuildable, lightning+smoke, zero audio | G13 [10] (FX present, **zero audio nodes**, trigger gated on isSpawnZone), G2 spawn tiles excluded from buildable, G3 path origin inside the zone |
| D47/D48 night: lantern PointLight, raised budget, moon bump, ambient floor | G14: census 13 == budget, lantern intensity 2.60 amber d17 tracking the player, moon 0.354, hemi 0.455, pure black 0.0000 %, lantern A/B +3.25 |
| D49/D50 TD orbit 360°/20–85°, player body | G5 [13a–c]: boot pose bit-exact, clamps 20.000°/85.000° under drag abuse, azimuth free 360°, body Δ12 meshes, hidden in FPS |
| D51/D52/D53 two HUD buttons, speed x1–x5, FPS reset, 120 s idle | G5 [11h–j], G7 [9]–[11] incl. real-clock auto-trigger; determinism x1 vs x3/x4/x5 byte-identical (21 600 fixed steps) |
| D54/D55 four towers, VISIBLE burn, Ember Vent gone, Beacon intact | G8 131 checks (30 §4.3 rows, DPS ±5 %, charge-tell order, burn ticks after exit + refresh-only + flames, doom single target, dart pierce, beacon four); G6 10×6 matrix |
| D56/D57 ammo 1/2/3/13, upgrades +50 %/level | G9 (conservation at the published prices), G8 [10] ladder ×1.50/×2.00 |
| D58/D59/D60 five legendaries, popup, five effects, flower→turret | G13 103 checks (placement/scoping/effects/conversion/popup + seed determinism) |
| D61 bloom + AA | G14 (chain, params, MSAA samples 4, halo 1.05 M px, additive law) + G10 bloom delta (+1.30 ms, +14 draws) |
| D64/D65/D66 pickaxe, felling, mining, cubes | G5 [9] six weapons dot=1.000, G6 [9] cube matrix, G8 [10l] S1 tool law, G9 [11] ledger, probe `tools/probes/v3d_pickaxe.mjs` 13/13 |
| D67 map rework v3 (relief, river, turn law) | G3 (turn law v3 + river continuity + ford), G2 (hash-stable regeneration), probe `v3a_river_continuity.mjs` |
| D68 dynamic rerouting | G7 [2a–f] (router used on obstruction, detour == Dijkstra oracle, byte-identical unobstructed trace, flyers/underground unaffected, S8 hold); probe `v3e_reroute.mjs` 11/11 |
| D69 factory dressing of the spawn zone | G12 green (89/89 incl. the B6 class caps), G2 draws unchanged, probe `v3c_spawn_exit_walkability.mjs` |
| D70a–d (exit discoverability, interior dim, enemy emissive, projectile emission) | G5 [10] enter/exit, G14 (census 13 == 13, interiordim probe), G13 [12] tooltip, G8; probes `v3f_*` all green |
| D71 collectible tooltips on aim | G13 [12] (element/wiring/ray laws, no duplicated copy source) |
| D72 map v3 as built | G2 (relief ceiling 32 m, 144 chunks) + G3 (river/ford/turns) |
| D73 G10 methodology disclosure | §2 (baseline comparison, host context printed every run) |

---

## 4. Owner approval record (all already flipped)

| Gate | Owner ruling (verbatim) | Source | Flip |
|---|---|---|---|
| V2-A layout (D42) | "approved" — 2026-12-15 00:12 CET | t_8db70678, comment 94 | — |
| V3-A map rework v3 (D72) | "Approved, it looks better, please go on" — 2026-12-16 | t_30c1895a | — |
| B4 tower meshes (taste) | "B4 is approved" — 2026-12-15 | t_819ceafa | 12 rows false→true, `34ab3b5`, validator 73/79 |
| B5 flowers + lanterns (taste) | "B5 approved" — 2026-12-15 | t_6400c0bc | 6 rows false→true, `50ca260`, validator 79/79 |
| V2-E night lighting + bloom | renders + values approved (moon 0.34, hemi floor 0.45, budget 13, bloom 0.85/0.5/0.78, no SMAA) | t_3a36f917 | — |

Today: `python3 assets/tools/validate_manifest.py` → **PASS, 89 rows, owner_review coverage 89/89**.

### Awaiting owner eyes in the playtest (renders on disk, not yet ruled on)

- `docs/renders/v2f/` — 9 renders: TD orbit/body, health bars, range ring, scope overlay (V2-F).
- `docs/renders/v3c/` — 8 day/night renders of the D69 factory dressing (26 instances).
- `docs/renders/v3f/` — 2 renders: interior dim before/after (D70b comfort), committed in this card.
- Boss-core brightness after the D70c −40 % dim (V3-F) — screenshots in the V3-F handoff.

---

## 5. Render inventory (54 committed PNGs)

`v2a-map-redraft/` 7 (map, corridor lanterns, cottage approach, gate, day/night overviews, spawn zone) ·
`v2e/` 5 (night + bloom A/B) · `v2f/` 9 · `v2g/` 2 (HUD buttons TD+FPS) · `v2k/` 12 (flowers, lanterns,
yard, aerial day/night) · `v3a/` 9 (relief, river source/ford/mouth, three turns, day/night) ·
`v3c/` 8 (factory field/mouth/road/aerial × day/night) · `v3f/` 2 (interior dim).

---

## 6. Playtest handoff

    ./launch.sh              # serves on 8231, prints the play URL
    ./launch.sh gates        # the 13-gate suite above (G10 is not in it by design, §3.3)
    ./launch.sh perf         # G10 soak on its own

The §3.4 manual checklist in SPEC.html is the script for the sign-off; every numeric law behind it is
already asserted by the matrix in §1. The owner's judgement is needed on exactly these taste points:
night readability (D48), interior comfort (D70b), boss-core brightness (D70c), factory composition
(D69), TD orbit feel (D49) and the v2 cosmetic batch.

## 7. Open items carried out of acceptance

1. **G10 heap band** — 1.220 MB at HEAD vs 0.709 MB on the pre-V3-D baseline (600 s, same protocol).
   Follow-up card filed; no other hard budget is affected.
2. **G10 p99 rows** — RED on both trees in the same hour (D23/D73 load-sensitive criterion, 0 dropped
   frames, p50 vsync-locked); no code delta attributable.
