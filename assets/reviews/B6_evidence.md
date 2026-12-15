# B6 evidence — evil monster factory dressing for the D45 spawn zone (card t_d2f346c4)

**Batch B6 · SPEC v2.0 D69 (spec of truth at 685dd73) · owner verbatim: "The spawn area should be more detailed, it should look like an evil monster factory"**
Classes `factory` (3 structures) + `factory_prop` (6 dressing) — **both PROPOSED, owner-gated below** · palette `geranium-factory-v1` · needed_by V3-C (gamedev integration)
Delivery commit: `f309140` (9 GLBs + 29 renders + yard evidence + review sheet + manifest rows + registry/palette/tools + `blends/b6_all.blend`); this doc is committed immediately after it.

## ⚠ PROPOSED size classes — flagged for the owner gate (D69 requirement)

D69 allows spawn-zone architecture to exceed the prop envelope **if the size classes are proposed and flagged**. This batch proposes two NEW manifest classes in `geranium_registry.py` (the validator reads caps from there):

| class | proposed cap | precedent / rationale | assets |
|---|---|---|---|
| `factory` | **≤ 4000 tris / ≤ 8.0 m** | mirrors the `gate_arch` landmark cap — the only other spawn-zone architecture (D45). The three structures are spawn-zone architecture, not scatter props. | factory_forgegate, factory_chimney, factory_vat |
| `factory_prop` | **≤ 2500 tris / ≤ 3.0 m** | the B6 card's stated prop envelope ("props ≤ 2500 tris, max dim ≤ 3.0 m"). | factory_pipes, factory_conveyor, factory_scaffold, factory_vent, factory_slagpile, factory_tank |

Measured headroom: structures 132–492 tris (cap 4000), max dims 2.80–6.61 m (cap 8.0); dressing 132–324 tris (cap 2500), max dims 1.48–2.95 m (cap 3.0). **Nothing is near either proposed cap** — the owner can tighten the classes at the gate without any rework. If the owner rejects the classes outright, the fallback is the existing `gate_arch`/`prop` rows — noted for the ruling.

## Per-entity measurements (recomputed from raw GLB files — independent probe `assets/tools/probe_b6.py`, NOT the validator's report)

| id | class | tris / cap | max dim / cap | height y | sha256 (8) | emissive materials (measured) |
|---|---|---|---|---|---|---|
| factory_forgegate | factory | 492 / 4000 | 5.90 / 8.0 | 5.50 | 4a5fc188 | lava_e f=[1.00,0.14,0.01] s=2.5 |
| factory_chimney | factory | 264 / 4000 | 6.61 / 8.0 | 6.61 | eaf2215b | lava_e f=[1.00,0.14,0.01] s=2.5 |
| factory_vat | factory | 264 / 4000 | 3.47 / 8.0 | 3.47 | 6f59d251 | lava_e f=[1.00,0.14,0.01] s=3.5 |
| factory_pipes | factory_prop | 216 / 2500 | 2.95 / 3.0 | 1.60 | 40821742 | amber_e f=[1.00,0.45,0.06] s=2.0 |
| factory_conveyor | factory_prop | 168 / 2500 | 2.79 / 3.0 | 1.32 | 40d27a21 | lava_e f=[1.00,0.14,0.01] s=2.5 |
| factory_scaffold | factory_prop | 324 / 2500 | 2.80 / 3.0 | 2.80 | 93de4829 | amber_e f=[1.00,0.45,0.06] s=2.5 |
| factory_vent | factory_prop | 180 / 2500 | 1.53 / 3.0 | 0.86 | b5ade30f | lava_e f=[1.00,0.14,0.01] s=3.5 |
| factory_slagpile | factory_prop | 132 / 2500 | 1.48 / 3.0 | 0.73 | 65e83c22 | lava_e f=[1.00,0.14,0.01] s=2.5 |
| factory_tank | factory_prop | 204 / 2500 | 2.45 / 3.0 | 2.45 | 8a56012b | amber_e f=[1.00,0.45,0.06] s=2.0 |

dims are glTF Y-up file space `[x, y=height, z]`; full sha256 values live in the MANIFEST rows. `lava` = #ff6a1e, `amber` = #ffb347 (§4.9 accent), both linearised. Emission export = material-level `emissiveFactor` + `KHR_materials_emissive_strength` (Blender 5.3 exporter convention — probing under `pbrMetallicRoughness` reads zeros; the probe checks the right place). One emissive material per asset (vox_build caches by key — first strength wins, B0–B5 behaviour).

**All 9 GLBs: `images=0`, `textures=0`** (§2.2 zero texture maps) · **no `KHR_lights_punctual`, no camera/animation nodes** (G14 light census untouched — emissive is material colour only, zero Light objects, per the card and D45/D35 emissive-only law).

## Design language (build_b6.py; front = −Y per B0 convention)

- **factory_forgegate** — heavy forge-gate frame for the cave mouth: twin tapered iron pillars with stacked lava marks, riveted lintel + emissive lava sigil, knee braces, soot crown chimneys with ember tops, flush glowing threshold groove (walkable — V3-C keeps spawn walkability).
- **factory_chimney** — 6.61 m smokestack: brick-dark stepped shaft, iron band rings, soot crown, emissive firebox door, side pipe stub. The vertical accent of the field.
- **factory_vat** — smelting vat centrepiece: stone platform, tapered iron tiers, **emissive lava bath** (s=3.5), rim, front tap dripping into a glowing basin, rear exhaust stack with ember band.
- **factory_pipes** — pipe run on stone sleepers: rust + mid lines, flanges, riser elbow, valve wheel, emissive amber sight-glass ("molten flow").
- **factory_conveyor** — inclined belt on A-frame legs, side rails, head/tail rollers, emissive ember load at the head chute.
- **factory_scaffold** — scaffold tower: poles, 3 brace levels, 2 plank decks, diagonals, guard rails, ember torch on a side pole.
- **factory_vent** — ground ember vent: stone ring, **emissive lava pool** under an iron grate, crooked soot pipe. The lava-glow floor accent.
- **factory_slagpile** — rubble heap with emissive lava veins threading between slag/charcoal chunks.
- **factory_tank** — riveted storage tank: tapered tiers, rust bands, emissive amber pressure gauge, side ladder, pipe stub.

Dark palette per D69 (iron_dark/iron_mid/soot/stone_dark/brick_dark/slag chassis); lava-glow accents stay in the §4.9 warning-hue orange/amber family.

## Footprint fit (D69: "sized to the D45 footprint + ~20 % margin")

Committed extents (data/island.json, current HEAD): `spawnZone` cx=17, cz=192, baseR=17, blobAmp=2.6, organic noise-wobbled disc → worst-case radius **19.6 m** (diameter 39.2 m); 971 tiles, 241 lava; gate landmark at (8,192) inside the zone. Design envelope with +20 % margin: **radius 23.5 m (47 m)**.

- Largest single asset: chimney 6.61 m — 28 % of the 23.5 m margin radius.
- The 9-piece yard arrangement (`assets/renders/b6_factory_yard.png`, day 3/4 aerial) spans ≤ 36 m across the zone ring (r = 19.6 m drawn on the ground, margin ring r = 23.5 m) — **the whole set fits the committed footprint with margin to spare**; the night twin `b6_factory_yard_night.png` shows the lava-glow layout.
- Actual placement is V3-C's job (integration keeps every D45 law: unbuildable mask, sole spawn source, production FX lightning+smoke unchanged, spawn mask + walkability preserved — enemies still emerge from the gate/cave mouth). The assets are free-standing dressing; the forge gate is a frame, not a cave replacement.

## Verification — exact commands + results

1. **Manifest lint (§4.10):** `python3 assets/tools/validate_manifest.py` → **PASS, exit 0** — 88 rows (79 prior + 9 B6), all ready, owner_review coverage **79/88** (the 9 B6 rows false — D19).
2. **Independent structural probe** (`python3 assets/tools/probe_b6.py`, own stdlib glTF chunk parse — deliberately not the validator's code path): **PASS, exit 0** — 9/9 GLBs sha256 + tris (index accessors) + dims (POSITION min/max) recomputed from raw files **== manifest**; images=0 textures=0; no lights/cameras/animations; emissive lava/amber accents present on all 9; render pairs 800×600; night frames carry bright emissive px (bright-px fraction 0.0011–0.0172, bright-pixel mean lum 172–198/255 vs bg ~10/255); owner_review=false on all rows.
3. **Render probe:** 18/18 day frames 800×600, object coverage 8.1–25.0 % (corner-bg subtract) — none blank/clipped; 9/9 night frames same size with glow (B3/B5 emissive-proof convention).
4. **Build/render command (reproducible pair — script committed alongside `blends/b6_all.blend`):**
   `blender -b --factory-startup --python assets/tools/build_b6.py [-- --only id]`
   Cycles **CPU** 32 spp, no denoise, 800×600 (deliberate CPU: GTT shared with the local llama-server), `_a` = 3/4 view, `_b` = front; cap check runs BEFORE export (violating artifact never written); GLB exports Y-up (manifest dims recorded in file space); B6 manifest rows populated in place; owner_review never touched (D19).
   Measured (this box): per-entity build+export+3 renders 0.77–1.24 s (sum 9.3 s), yard day+night 2.5 s, **peak RSS 380 MiB** (`/usr/bin/time -v`, `--only` re-run; all 9 GLB sha256 verified unchanged across re-runs — deterministic).
5. **Review sheet:** `python3 assets/tools/make_b6_review_sheet.py` → `assets/reviews/B6_review_sheet.png` (2400×2154, 3×3 grid, `_a` views; measured labels only: id, class, tris vs cap, max-dim vs cap, sha prefix, dims, night-render check; group bands state the PROPOSED caps). Yard labels: `python3 assets/tools/label_b6_evidence.py` (raw frames + anchor sidecars from Blender — bundled python has no PIL).

## Manifest diff

`f309140`: `assets/MANIFEST.json` **+198/−0** — 9 B6 rows appended (fields per §4.10: id, class, batch=B6, needed_by=V3-C, file, palette=geranium-factory-v1, status=ready, tris, dims_m, sha256, renders [_a,_b], night_render ×9, owner_review=false). `geranium_registry.py` +30 (2 new CAPS entries, 2 PALETTES entries, 9 rows, docstring); `vox_build.py` +12 (8 B6 palette keys). No other batch's rows touched.

## D45 / D69 law compliance

- D45 laws stand: the set is **dressing only** — no asset blocks the gate/cave mouth concept (the forge gate is a frame the integration places around it); V3-C must keep unbuildable mask, sole spawn origin, lightning+smoke production FX, spawn mask + walkability (the threshold groove and vent pool are flush/ground-hugging for exactly this reason).
- D69: flat-shaded, material-colour-only, zero texture maps ✓ · dark palette + lava-glow accents ✓ · sized to footprint + ~20 % margin ✓ (above) · exact set is a worker proposal under the owner taste gate ✓ (this doc + sheet).
- G14: zero real lights in any asset — the light census stays ≤ 13; glow is emissive material colour only.

## Owner gate (D19)

All 9 B6 rows carry `owner_review=false`. Per D19 only the owner's ruling flips that flag — the review card flips the 9 rows to true **only on the owner's verbatim approval** of `assets/reviews/B6_review_sheet.png` (+ the two yard renders and the `*_night.png` emissive proof). The proposed size classes above are part of the same gate. V3-C consumes the meshes after the flip.