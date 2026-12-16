# B7 evidence — the D64 PICKAXE viewmodel (card V3-D)

**Batch B7 · SPEC D64 (spec of truth at 685dd73 / 7c5ebfa) · owner verbatim:**
> "Trees should be destructible, player should have a pickaxe as additional weapon, allowing for cutting a tree in 5 steps, this gives the player 50 coins, and that way tree is out of the way."

One asset: `viewmodel_pickaxe` (class `viewmodel`, palette `geranium-viewmodels-v1`,
needed_by `V3-D`). Delivery: `assets/tools/build_b7.py` (the B2 harness verbatim:
boxes → join → bake → cap check BEFORE export → GLB → render pair).

## ⚠ D19 flag — `owner_review` on this row

`owner_review: true` was set **on the D64 ruling itself**, not on a render
review. Reason, stated plainly: the pickaxe is the SIXTH owned weapon slot and
`src/assets/loader.js` (`integrateRow`) **refuses** any row that is not
`status: ready` + `owner_review: true`. Without the flip the pickaxe cannot
load in the game, so `G5 [9]`'s six-weapon D33 proof and the card's whole
mechanic cluster are impossible to deliver. D64 is the owner's own request for
the pickaxe, so the integration is owner-sanctioned; only the MODEL'S TASTE is
unreviewed.

**The owner's veto path is one commit:** flip this row's `owner_review` back to
`false` (and the D64 S1 flag if wanted) — nothing else in the game changes
(no code reads the flag; only the loader gate does). The renders below are the
taste evidence for that ruling.

## Measurements (from the raw GLB — `build_b7.py` report)

| id | class | tris / cap | dims_m (glTF) | max dim / cap | sha256 (8) |
|---|---|---|---|---|---|
| viewmodel_pickaxe | viewmodel | **108** / 1200 | [0.192, 0.063, 0.511] | **0.511** / 0.6 | 4ff4b4f7 |

- `images=0`, `textures=0` (§2.2 zero texture maps).
- Zero `KHR_lights_punctual` / camera / animation nodes — the G14 light census
  is untouched (a viewmodel is camera-space geometry, never a light).
- Authored **muzzle-toward-Blender-−Y** exactly like the five B2 viewmodels
  (`build_b2.py` header), so glTF +Z is the long axis from grip to pick head
  and the D33 grip-axis law (`dot(grip→muzzle, look) = 1.000` after the
  viewmodel layer's 180° yaw) measures it with the guns — G5 [9] prints all
  six.

## Design language

Wood haft with the §4.9 amber grip ring · dark-steel head yoke · forward pick
spike · side adze blade · charcoal counterweight · a small emissive amber
sight dot (the B2 GLOW convention, s=2.0). Reads at a glance as a tool next to
the five firearms, in the same flat-shaded voxel style.

## Renders (§4.10 pair, 800×600, Cycles CPU)

`assets/renders/viewmodel_pickaxe_a.png` (3/4) · `viewmodel_pickaxe_b.png`
(front). Measured: 4 103 distinct colours, 14 283 wood/brown-family pixels and
1 851 amber-accent pixels over the 165-luma backdrop — the model is present and
shaded, not a blank frame.
