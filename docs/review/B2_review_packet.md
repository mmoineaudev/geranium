# GERANIUM B2 review packet — data table

Sheet: `docs/review/B2_review_packet.png` · source: `assets/MANIFEST.json` (B2 rows, read-only) · generator: `docs/review/make_b2_review_packet.py`

Budgets per SPEC §4.10: viewmodels ≤1200 tris / ≤0.6 m; props & pickups ≤600 / ≤6 m (dims cap = max dimension). Renders: 800×600 PNG pair per entity, `_a` = 3/4 view, `_b` = front.

| # | id | class | tris (cap) | dims x×y×z m (max/cap) | sha ok | emissive mats | renders |
|---|----|-------|-----------|--------------------------|--------|---------------|---------|
| 1 | `viewmodel_pip` | viewmodel | 108 / 1200 | 0.045×0.199×0.233 (0.233 / 0.6) | yes | 0 | `viewmodel_pip_a.png`, `viewmodel_pip_b.png` |
| 2 | `viewmodel_chatter` | viewmodel | 120 / 1200 | 0.056×0.188×0.485 (0.485 / 0.6) | yes | 0 | `viewmodel_chatter_a.png`, `viewmodel_chatter_b.png` |
| 3 | `viewmodel_thumper` | viewmodel | 96 / 1200 | 0.063×0.183×0.519 (0.519 / 0.6) | yes | 0 | `viewmodel_thumper_a.png`, `viewmodel_thumper_b.png` |
| 4 | `viewmodel_longlook` | viewmodel | 144 / 1200 | 0.050×0.210×0.564 (0.564 / 0.6) | yes | 0 | `viewmodel_longlook_a.png`, `viewmodel_longlook_b.png` |
| 5 | `viewmodel_geranium` | viewmodel | 120 / 1200 | 0.140×0.260×0.560 (0.560 / 0.6) | yes | 2 | `viewmodel_geranium_a.png`, `viewmodel_geranium_b.png` |
| 6 | `prop_tree_pine` | prop | 84 / 600 | 2.600×4.205×2.600 (4.205 / 6.0) | yes | 0 | `prop_tree_pine_a.png`, `prop_tree_pine_b.png` |
| 7 | `prop_tree_round` | prop | 96 / 600 | 3.050×3.600×2.650 (3.600 / 6.0) | yes | 0 | `prop_tree_round_a.png`, `prop_tree_round_b.png` |
| 8 | `prop_tree_palm` | prop | 180 / 600 | 2.975×4.040×2.910 (4.040 / 6.0) | yes | 0 | `prop_tree_palm_a.png`, `prop_tree_palm_b.png` |
| 9 | `prop_rock` | prop | 72 / 600 | 1.950×1.400×1.425 (1.950 / 6.0) | yes | 0 | `prop_rock_a.png`, `prop_rock_b.png` |
| 10 | `prop_flower` | prop | 108 / 600 | 0.620×0.850×0.475 (0.850 / 6.0) | yes | 0 | `prop_flower_a.png`, `prop_flower_b.png` |
| 11 | `prop_grass_tuft` | prop | 84 / 600 | 0.342×0.482×0.431 (0.482 / 6.0) | yes | 0 | `prop_grass_tuft_a.png`, `prop_grass_tuft_b.png` |
| 12 | `pickup_coin_stash` | pickup | 132 / 600 | 0.920×0.779×0.652 (0.920 / 6.0) | yes | 0 | `pickup_coin_stash_a.png`, `pickup_coin_stash_b.png` |
| 13 | `pickup_buff_swift_roots` | pickup | 84 / 600 | 0.500×0.775×0.565 (0.775 / 6.0) | yes | 1 | `pickup_buff_swift_roots_a.png`, `pickup_buff_swift_roots_b.png` |
| 14 | `pickup_buff_fast_hands` | pickup | 96 / 600 | 0.363×0.540×0.151 (0.540 / 6.0) | yes | 0 | `pickup_buff_fast_hands_a.png`, `pickup_buff_fast_hands_b.png` |
| 15 | `pickup_buff_gold_tooth` | pickup | 72 / 600 | 0.320×0.500×0.280 (0.500 / 6.0) | yes | 0 | `pickup_buff_gold_tooth_a.png`, `pickup_buff_gold_tooth_b.png` |
| 16 | `pickup_buff_extra_magazine` | pickup | 72 / 600 | 0.200×0.490×0.380 (0.490 / 6.0) | yes | 0 | `pickup_buff_extra_magazine_a.png`, `pickup_buff_extra_magazine_b.png` |
| 17 | `pickup_buff_war_bloom` | pickup | 120 / 600 | 0.438×0.840×0.438 (0.840 / 6.0) | yes | 2 | `pickup_buff_war_bloom_a.png`, `pickup_buff_war_bloom_b.png` |

## Per-asset captions (factual, no taste judgement)

- **`viewmodel_pip`** — Shortest of the 5 viewmodels (max dim 0.233 m vs 0.6 m cap); narrowest cross-section (0.045 m). 5 materials, no emissive. Steel/charcoal/chassis-black + amber accent.
- **`viewmodel_chatter`** — Long receiver/barrel (z 0.485 m). 5 materials, no emissive; same steel/charcoal/chassis-black + amber family as pip/thumper.
- **`viewmodel_thumper`** — Two-tone wood + steel read (wood/wood_dark materials present). Max dim 0.519 m; no emissive.
- **`viewmodel_longlook`** — Longest viewmodel (0.564 m — closest to the 0.6 m cap of the five). 7 materials (most in batch): adds ice-blue accent + dark wood. No emissive.
- **`viewmodel_geranium`** — Only viewmodel with emissive materials (pink_e + amber_e, strength 2). Widest cross-section (x 0.14 m). Pink petal read vs the steel family.
- **`prop_tree_pine`** — Tallest tree (4.205 m) on a square 2.6 x 2.6 m base — conical silhouette. Grass + leaf-green + wood materials.
- **`prop_tree_round`** — Shortest tree (3.6 m) with the widest crown footprint (3.05 x 2.65 m) — round silhouette. Same leaf/grass/wood palette as pine.
- **`prop_tree_palm`** — Mid-height tree (4.04 m), highest tri count of the trees (180 — frond geometry); asymmetric footprint 2.975 x 2.91 m.
- **`prop_rock`** — Only prop without vegetation: two-tone rock/rock_dark only. 1.95 x 1.4 x 1.425 m.
- **`prop_flower`** — Pink + amber bloom on green stem/leaf (0.85 m tall). 4 materials.
- **`prop_grass_tuft`** — Smallest prop (max 0.482 m); two green materials only — lowest material count in the prop kit.
- **`pickup_coin_stash`** — Largest pickup (0.92 m). Wood chest + gold/gold_dark coins — gold keys first appear here in B2.
- **`pickup_buff_swift_roots`** — Wood root clump + emissive amber (amber_e, strength 2) — one of 3 emissive assets in the batch.
- **`pickup_buff_fast_hands`** — Fewest materials in the batch (2: slate chassis + amber). Flattest pickup (z-depth 0.151 m).
- **`pickup_buff_gold_tooth`** — White/cream/gold only — no chassis materials. Tooth silhouette 0.32 x 0.5 x 0.28 m.
- **`pickup_buff_extra_magazine`** — Chassis black/slate + amber + gold. Smallest buff pickup (max 0.49 m).
- **`pickup_buff_war_bloom`** — Two emissive materials (pink_e + amber_e, strength 2) on green chassis/leaf. Symmetric 0.438 x 0.438 m footprint.

## Batch-level checks

- sha256 of every GLB re-computed and matches the manifest row (17/17).
- Tri counts re-parsed from GLB index accessors match the manifest (17/17).
- All rows within §4.10 caps; no GLB contains images or textures (§4.9 material-colours-only).
- Tree silhouettes differ by height: pine 4.205 m > palm 4.04 m > round 3.6 m; footprints also differ (square 2.6 vs wide 3.05×2.65 vs asymmetric 2.975×2.91).
- Emissive materials appear on exactly 3 assets: viewmodel_geranium (2), pickup_buff_swift_roots (1), pickup_buff_war_bloom (2).
- Scale reference: viewmodel max dims 0.233–0.564 m (all under the 0.6 m first-person cap); props 0.482–4.205 m; pickups 0.49–0.92 m.
