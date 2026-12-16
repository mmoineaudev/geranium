# G10 heap soak — attribution evidence (2026-12-16)

G10 grades a GC-forced heap band of ±1.0 MB over a 600 s soak. This directory is
the evidence for the two in-window steps that made that band RED at HEAD, and
for the fix that moved both costs to boot / run start.

## The bar is untouched

`tools/gates/g10_perf.mjs` thresholds are byte-identical: band ±1.0 MB, 600 s
soak, GC-forced sample every 30 s, 21 samples, re-arm each tick, both scenes,
p99 floor+slack 1.5 ms, ceiling 20.9 ms, drop law 33.4 ms. Only `src/` changed.

## What was measured

| tree | harness | band | verdict |
|---|---|---|---|
| HEAD `94fbcbf` (published) | gate, 600 s | **1.220 MB** | RED |
| `618d0ce` (published, same hour) | gate, 600 s | 0.709 MB | GREEN |
| HEAD `94fbcbf` | pinned A/B probe, 300 s | 1.072 MB | — |
| `618d0ce` | pinned A/B probe, 300 s | 1.044 MB | — |

The A/B row is the important one: run through ONE harness on a pinned worktree
pair, the two trees are indistinguishable. The published 1.220 vs 0.709 pair is
**step placement**, not a V3-D regression — both trees carry the same one-time
steps, and whether a step falls inside a given 600 s window decides the band.

## The two steps

1. **Per-enemy-type first draw (~+0.69 MB).** 2 s sampling of the soak
   environment: each newly spawned type lifted the GC-forced heap in one step
   (13.74 → 14.43 MB) together with +4 geometries per type and draws 171 → 198.
   Cause: three compiles a program on the first DRAW of a (material × light
   config) combination, and the geometry upload / VAO binding state / shadow
   (MeshDepthMaterial) variant only exist at first draw. `renderer.compile()`
   alone does not cover the shadow variants (verified: the step survived a
   compile-only warm-up).
2. **FX pool hoarding (~+0.74 MB), late in the window.** Heap-snapshot diff
   across the t=420 s step: +341 `THREE.Mesh`, +341 `MeshBasicMaterial`, +1024
   `Vector3`, +682 `Euler`, +1023 `Matrix4`, +341 `Quaternion`, +341 `Color`.
   Idle pool meshes sit off-scene, so neither the draw-call budget nor the
   scene-mesh count could see them.

## The fix and its effect

`warmPrograms()` (one `renderer.compile` per lighting phase + a 3-frame hidden
instance of every catalogued enemy type), and an FX pool that is prewarmed to a
documented per-kind budget with a hard free-list cap.

| run | band | note |
|---|---|---|
| `g10-fix-run2-green.log` | **0.359 MB** | 16.088 → 16.447 |
| `g10-fix-run4-green.log` | **0.587 MB** | 16.083 → 16.670, includes a run restart |
| `g10-fix-run5-green.log` | **0.356 MB** | 16.083 → 16.439 — second CONSECUTIVE green |
| `g10-fix-run3-red-outlier.log` | 1.216 MB | disclosed: soak started 1.5 MB below the other two (t=0 14.787 vs 16.1-16.2) — the eager FX pool was not resident and the wave-16 burst grew it as on the unfixed tree |

`probe4-step480-burst-before-fx-cap.log` and
`probe4-cap520-burst-absorbed.log` are the same wave burst before and after the
pool fix: 16.03 → 16.84 MB (+0.81) before, 16.47 → 16.57 MB (+0.10) after, with
the burst itself unchanged (fx 12-15 live, +7 materials, +7 meshes).

The two p99 floor+slack rows stay RED on this box under load; they are RED on the
pre-V3-D baseline in the same hour (D23/D73) and the 20.9 ms ceiling was never
breached (19.0-19.4 ms measured). Every other row holds: 0 dropped frames,
draws 162/198 ≤ 260, night lights 2 ≤ 13, 0 page errors.

Reproduce with `node tools/probes/g10_heap_attribution.mjs` (soak environment +
heap/renderer-resource/wave series; it never grades) and
`node tools/gates/g10_perf.mjs` (the bar).
