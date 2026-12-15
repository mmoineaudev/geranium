# B4 evidence — four new D54 tower families (card t_819ceafa)

**Batch B4 · SPEC v2.0 §4.3 + D54 (spec of truth at 2c09283) · class `tower` · palette `geranium-towers-v1` · needed_by V2-H**

Delivery commits: `8a8d6ef` (12 GLBs + manifest rows + registry + `blends/b4_all.blend` + `tools/build_b4.py`), `7f0fa10` (review sheet), `f995730` (review-sheet layout fix); this doc is committed immediately after `f995730`.
Verified at HEAD `521d7af`: `assets/` byte-identical to `7f0fa10` apart from `f995730` (V2-D/V2-E touched src/ and tools/gates only).

## Per-entity measurements (recomputed from raw GLB files, independent probe — not the validator's report)

| id | tris / 2500 | max dim / 3.0 m | height y / — | sha256 (8) | emissive materials (measured) |
|---|---|---|---|---|---|
| tower_railgun_l1 | 108 | 2.67 | 1.18 | 567bade3 | ice_e f=[0.39,0.79,1.00] s=1.40 |
| tower_railgun_l2 | 144 | 2.89 | 1.54 | 7b024833 | ice_e s=1.50 |
| tower_railgun_l3 | 168 | 2.95 | 1.75 | 92adef32 | ice_e s=1.60 |
| tower_firecannon_l1 | 96 | 2.34 | 1.45 | 3543d742 | amber_e f=[1,0.45,0.06] s=2.0 |
| tower_firecannon_l2 | 144 | 2.58 | 1.66 | cfcac826 | amber_e s=2.0; ember_e f=[1,0.20,0.05] s=1.4 |
| tower_firecannon_l3 | 204 | 2.85 | 1.82 | 96b3742d | amber_e s=2.2; ember_e s=1.5 |
| tower_doomcannon_l1 | 96 | 2.54 | 1.65 | c113f32f | warn_red_e f=[1,0.04,0.03] s=1.8 |
| tower_doomcannon_l2 | 156 | 2.75 | 2.06 | 3d49753e | warn_red_e s=1.9 |
| tower_doomcannon_l3 | 216 | 2.91 | 2.27 | 46ffe286 | warn_red_e s=2.0 |
| tower_dartthrower_l1 | 108 | 1.95 | 1.26 | 3cea168e | pink_e f=[1,0.08,0.37] s=1.8 |
| tower_dartthrower_l2 | 180 | 2.12 | 1.41 | f163ba41 | pink_e s=1.8 |
| tower_dartthrower_l3 | 216 | 2.27 | 1.63 | d0786795 | pink_e s=1.8 |

dims are glTF Y-up file space `[x, y=height, z]`; caps (§4.10/D41, class tower): **tris 96–216 ≤ 2500 ✓ · max dim 1.95–2.95 m ≤ 3.0 m ✓**. Height law L1<L2<L3 per family: railgun 1.18<1.54<1.75 · firecannon 1.45<1.66<1.82 · doomcannon 1.65<2.06<2.27 · dartthrower 1.26<1.41<1.63 — all ✓ (§4.9).

## Design language (build_b4.py, front = −Y per B0 tower convention)

- **Rail Gun** (slot 7, charge-tell hitscan): long thin barrel + emissive ice "charge rails" so the charge tell reads on the mesh; steel chassis, steel_dark plinth. Levels grow barrel length + rail count + height.
- **Fire Cannon** (slot 8, short-range persistent burn): fat short barrel, emissive amber muzzle face, ember fuel tanks flanks/back, charcoal chassis. **Every level ships a `muzzle_anchor` EMPTY node at the muzzle tip** (probe-verified on all 3 GLBs) — the V2-H code-side flame VFX anchor required by the card; the visible flames themselves are V2-H scope (D54 burn-visibility law: "the burn effect should be visible" renders on the burning TARGET, code-side).
- **Doom Cannon** (slot 9, anti-boss slow cannon): huge boxy chassis, fat barrel with wide muzzle bell, warn_red emissive core slits, stabiliser feet/stacks at L2/L3.
- **Dart Thrower** (slot 10, piercing mid-range): horizontal dart drum with emissive pink dart tips poking out the front (magazine silhouette), wood_dark plinth, steel body; levels grow drum + tip count.

## Verification — exact commands + results

1. **Manifest lint (§4.10):** `python3 assets/tools/validate_manifest.py` → **PASS, exit 0** (79 rows: 73 ready, 6 pending; owner_review coverage 61/79). The 6 pending rows are B5 skeletons (flowers/lanterns, next blender-lane batch) appended in `8a8d6ef` so the manifest↔registry row sets stay consistent — **B5 assets are NOT built here**. All 12 B4 rows: ready, owner_review=false (D19).
2. **Independent structural probe** (stdlib glTF chunk parse, `b4_verify.py`): 12/12 GLBs — sha256 + tri counts (index accessor) + dims (POSITION min/max) recomputed from raw files **== manifest**; `images=0 textures=0` on all 12 (§2.2 flat-shaded, material-colour-only, no texture maps); height law ✓; `muzzle_anchor` node present on firecannon l1/l2/l3 ✓.
3. **Render probe:** 24/24 frames 800×600, object coverage 8.6–20.0% (corner-bg subtract, bg ≈ (0.65,0.65,0.66)), none blank/clipped.
4. **Build/render command (reproducible pair — script committed alongside `blends/b4_all.blend`):**
   `blender -b --factory-startup --python assets/tools/build_b4.py [-- --only id]`
   Cycles CPU 32 spp, no denoise, 800×600 (deliberate CPU: GTT shared with the local llama-server), `_a` = 3/4 view, `_b` = front; cap check runs BEFORE export (violating artifact never written); B4 manifest rows populated in place; owner_review never touched (D19).
5. **Review sheet:** `python3 assets/tools/make_b4_review_sheet.py` → `assets/reviews/B4_review_sheet.png` (2400×2810, 12 cells = 4 families × L1–L3, `_a` views, measured labels only: id, tris vs cap, max-dim vs cap, sha prefix, dims). Fix `f995730`: the `7f0fa10` sheet's H formula omitted the per-family 24 px title band — the Dart Thrower row was clipped 40 px and its 3 captions drew off-canvas; regenerated, all 12 cells full 800×600 and all 12 caption bands pixel-probed for text, row-4 cells match source renders (mean abs diff 0.52 = 1 px outline).

## Manifest diff

`8a8d6ef`: `assets/MANIFEST.json` **+337/−1** — 12 B4 rows appended (fields per §4.10: id, class, batch, needed_by=V2-H, file, palette, status, tris, dims_m, sha256, renders [_a,_b], owner_review); registry `_B4_TOWERS` + 12 entity rows (V2-H wires families into TOWER_MODEL_FAMILY: railgun/firecannon/doomcannon/dartthrower, §1.6 play-order slots 7–10); 6 B5 skeleton rows appended as pending.

## Owner gate (D19)

All 12 B4 rows carry `owner_review=false`. Per D19 only the boss review card flips that flag — the reviewer flips the 12 rows to true **only on the owner's verbatim approval** of the renders (sheet above); V2-H consumes the meshes after that flip. Renders for review: `assets/renders/tower_{railgun,firecannon,doomcannon,dartthrower}_l{1,2,3}_{a,b}.png` (24 files) + the sheet.