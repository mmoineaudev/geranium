# GERANIUM B1 review packet — data table

Sheet: `docs/review/B1_review_packet.png` (enemies 3/4 · bosses 3/4 · all front) · full-res renders: `assets/renders/<id>_a.png` (3/4) / `<id>_b.png` (front), 800×600 · source: `assets/MANIFEST.json` B1 rows (read-only) · reviewer: boss, card t_0fd4c168, 2026-12-11

Budgets per SPEC §4.10: enemies ≤800 tris / ≤2 m; bosses ≤4000 / ≤8 m (dims cap = max dimension). Readability per §4.9: dark chassis + emissive trim in warning hues (red/orange/violet), never terrain-adjacent hues, unique silhouettes; bosses get emissive cores.

| # | id | tris (cap) | dims x×y(h)×z m (max/cap) | sha256 ok | chassis lum | emissive | renders | owner_review |
|---|----|-----------|---------------------------|-----------|-------------|---------|---------|--------------|
| 1 | `enemy_creepling` | 168 (800) | 0.74×0.95×0.51 (0.95/2.0) | ✓ | 0.053 | red h1° s0.97 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 2 | `enemy_skitter` | 216 (800) | 1.52×0.45×1.03 (1.52/2.0) | ✓ | 0.053 | red h15° s0.99 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 3 | `enemy_boulder` | 96 (800) | 1.32×1.10×1.00 (1.32/2.0) | ✓ | 0.053 | red h15° s0.99 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 4 | `enemy_moth` | 156 (800) | 1.88×0.46×0.91 (1.88/2.0) | ✓ | 0.053 | violet h265° s0.98 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 5 | `enemy_mole` | 120 (800) | 0.66×0.78×1.49 (1.49/2.0) | ✓ | 0.053 | red h15° s0.99 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 6 | `enemy_carapace` | 180 (800) | 1.20×0.80×1.33 (1.33/2.0) | ✓ | 0.053 | violet h265° s0.98 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 7 | `enemy_spore` | 144 (800) | 0.85×1.07×0.85 (1.07/2.0) | ✓ | 0.053 | violet h265° s0.98 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 8 | `enemy_blob` | 120 (800) | 1.02×0.85×0.92 (1.02/2.0) | ✓ | 0.053 | red h356° s0.97 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 9 | `enemy_sapper` | 156 (800) | 0.41×1.17×0.80 (1.17/2.0) | ✓ | 0.053 | red h1° s0.97 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 10 | `enemy_phantom` | 168 (800) | 0.78×1.60×0.53 (1.60/2.0) | ✓ | 0.053 | violet h265° s0.98 ×3 | `_a`+`_b` 800×600 ✓ | false |
| 11 | `boss_warden` | 300 (4000) | 4.50×5.10×2.45 (5.10/8.0) | ✓ | 0.380 | orange/amber h25° s0.94 ×5 | `_a`+`_b` 800×600 ✓ | false |
| 12 | `boss_broodmother` | 264 (4000) | 6.37×3.50×3.44 (6.37/8.0) | ✓ | 0.085 | violet h260° s0.85 ×3.73; magenta/pink h341° s0.92 ×5 | `_a`+`_b` 800×600 ✓ | false |
| 13 | `boss_tunnelking` | 264 (4000) | 4.50×4.75×4.45 (4.75/8.0) | ✓ | 0.954 | red h9° s0.95 ×5 | `_a`+`_b` 800×600 ✓ | false |
| 14 | `boss_frostrevenant` | 372 (4000) | 2.80×6.83×1.40 (6.83/8.0) | ✓ | 0.954 | CYAN h197° s0.84 ×6 | `_a`+`_b` 800×600 ✓ | false |
| 15 | `boss_geranium` | 516 (4000) | 4.56×5.91×4.56 (5.91/8.0) | ✓ | 0.380 | magenta/pink h341° s0.92 ×6 | `_a`+`_b` 800×600 ✓ | false |

## Independent verification (boss, run 13) — 2026-12-11 05:41 CET

- Re-ran full structural check against HEAD `34aba2e` (B1 artifacts committed at `9f02045` + re-renders at `a6a0604`): **15/15 rows PASS** — files exist, sha256 == manifest, tris re-derived from GLB binary == manifest, dims re-derived (node-transformed accessor bounds) == manifest ±0.011, all within §4.10 caps, zero images/textures in any GLB (material colours only), 30/30 renders present, 800×600, all unique (0 duplicate hashes), frames clean (no edge-touching content, centroids centered, coverage 4–24 %).
- Worst-case margins: enemy_moth 1.88 m / 2.0 m cap; boss_frostrevenant 6.83 m / 8.0 m cap; max enemy tris 216 / 800; max boss tris 516 / 4000.
- Vision/structure corroboration (delegated pixel-level pass over all 30 full-res renders + independent re-check): enemy emissive trims all warning-hue and visible; all 5 boss cores visible; one entity per frame, no stray geometry; ΔE ≥ 35 vs grass/road/rock for all enemies (readable at TD zoom); violet trims render pale under tone mapping but hue-correct.

## Flags for the owner ruling (D19 — taste is yours; these are the structural inputs)

1. **boulder ≈ blob silhouette** — the only near-duplicate pair: silhouette IoU **0.83** (3/4 view) at TD-zoom grid (independently reproduced by two methods; next-closest pair 0.66). Both read as a wide rounded lump (§4.5: Boulder is the slow smash tank 1.33×1.10×1.00 m; Blob 1.03×0.85×0.92 m). The other 8 enemies are distinct. Options: approve as-is, or request a redesign of one (e.g. flatter/dripping blob, or angularized boulder).

2. **frostrevenant cyan core** — emissive `warn_ice` hue 197° ≈ water #5cc8ff (terrain palette). §4.9 bans terrain-adjacent hues in the *enemy trim* law; bosses are only required to have emissive cores (no hue family stated), and cyan is thematically the Frost Revenant. Renders show a washed pale-cyan core. Options: approve (boss-core reading of §4.9), or request a warning-hue core (violet would fit an ice boss), which would warrant a numbered ruling if it changes the law.

## Ruling

_Awaiting owner. Record verbatim; on approval flip `owner_review=true` on the 15 B1 rows + commit; on rejection the change request lands on B1 card t_9a0c1603 and flags stay false._
