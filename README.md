# GERANIUM — Voxel Siege

A voxel tower-defense FPS on one fixed 384×384 island. By day you forage it on foot; by night
the wave comes down the single drawn road and you fight it two ways at once — top-down to command
the defence, first-person to pull the trigger yourself. Endless: the score is the wave you died on.

**The specification is the source of truth:** [`SPEC.html`](SPEC.html) — open it in a browser.
It carries the owner decision log (D1–D34), the published wave/economy tables, the gate registry
and the Blender asset-manifest contract.

## Status

Spec **v1.12 — owner-approved 2026-12-10 (D1–D22); D23–D27 ratified 2026-12-11, D28–D34 ratified 2026-12-12**. Pipeline **P0–P8 complete**, B0–B2 assets
shipped, owner taste reviews closed; all committed gates **G1–G12 green**. The repo awaits final
acceptance and the **v1.0.0** tag.

**Wave stacking (D32):** pressing Enter during a wave (or at dusk) rings the next wave immediately
on top of the field — the manual queue is unlimited, the HUD shows the stack count
("Wave 3 — 24 left (+2 stacked)"), and dawn waits for every stacked wave to clear. Auto wave
pacing is unchanged (one wave per night, field-empty gate).

**Viewmodel orientation (D33):** all five weapon viewmodels were authored muzzle-forward in
Blender space but attached to the camera without the matching yaw — every gun pointed at the
player (the owner's "first weapon has its handle reversed"). The view layer now yaws the holder
180°, and G5 [9] proves the grip→muzzle axis of all five weapons against the camera look under
the real scene graph (dot = 1.000).

**Central mountain (D34):** the missing middle landmark is in — a 24 m peak at (202, 204), the
island's visual maximum (the terrain-law ceiling; the hill's 22 m is no longer the top). Rocky
crown (summit disc + 2 m cliff faces + gentle apron, r = 18 m footprint) on off-path terrain: the
whole footprint stays ≈50 m from the road (49.6 m minimum, G3 [9]). The walker-surface law was
lifted to match the published terrain law (the old array-bound cap made the crown read as void) —
proven surgical: exactly 69 tiles change (dead → honest 23/24), every other column byte-identical.

## Division of labour

- **SPEC / planning / review** — boss profile (this repo's owner-facing side)
- **All code, integration, gates, testing** — `gamedev` hermes profile
- **3D models, landmarks, renders** — `blender` hermes profile (via `assets/MANIFEST.json`, §4.10 of the spec)

## Running

```
./launch.sh              # dev server (no-store headers) + print the play URL
./launch.sh PORT         # same, on PORT (default 8231; falls forward if busy)
./launch.sh --release    # production build -> dist/
./launch.sh gates        # every verification gate, headless (Part III)
./launch.sh perf         # frame-time p99 + draw-call run, prints CSV path
./launch.sh clean        # remove dist/, logs/, build artefacts
./launch.sh help
```
