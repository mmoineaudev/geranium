# GERANIUM — Voxel Siege

A voxel tower-defense FPS on one fixed 384×384 island. By day you forage it on foot; by night
the wave comes down the single drawn road and you fight it two ways at once — top-down to command
the defence, first-person to pull the trigger yourself. Endless: the score is the wave you died on.

**The specification is the source of truth:** [`SPEC.html`](SPEC.html) — open it in a browser.
It carries the owner decision log (D1–D20), the published wave/economy tables, the gate registry
and the Blender asset-manifest contract.

## Status

Spec **v1.0 — owner-approved 2026-12-10 (D21)**. Implementation is tracked on the dedicated
kanban board **geranium** (P0–P8 code chain · B0–B2 asset chain · owner taste reviews · final
acceptance). Phase P0 (scaffold) is the first dispatched card; `launch.sh` arrives with it.

## Division of labour

- **SPEC / planning / review** — boss profile (this repo's owner-facing side)
- **All code, integration, gates, testing** — `gamedev` hermes profile
- **3D models, landmarks, renders** — `blender` hermes profile (via `assets/MANIFEST.json`, §4.10 of the spec)

## Running (once P0 lands)

```
./launch.sh          # dev server + play URL
./launch.sh gates    # all verification gates, headless
./launch.sh perf     # frame-time p99 + draw calls
```
