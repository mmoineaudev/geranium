# GERANIUM — Voxel Siege

A voxel tower-defense FPS on one fixed 384×384 island. By day you forage it on foot; by night
the wave comes down the single drawn road and you fight it two ways at once — top-down to command
the defence, first-person to pull the trigger yourself. Endless: the score is the wave you died on.

**The specification is the source of truth:** [`SPEC.html`](SPEC.html) — open it in a browser.
It carries the owner decision log (D1–D40), the published wave/economy tables, the gate registry
and the Blender asset-manifest contract.

## Status

Spec **v1.18 — owner-approved 2026-12-10 (D1–D22); D23–D27 ratified 2026-12-11, D28–D34 ratified 2026-12-12, D35–D40 ratified 2026-12-13**. Pipeline **P0–P8 complete**, B0–B3 assets
shipped, owner taste reviews closed; all committed gates **G1–G12 green**. The repo awaits final
acceptance and the **v1.0.0** tag.

**Wave stacking (D32):** pressing Enter during a wave (or at dusk) rings the next wave immediately
on top of the field — the manual queue is unlimited, the HUD shows the stack count
("Wave 3 — 24 left (+2 stacked)"), and dawn waits for every stacked wave to clear. Auto wave
pacing is unchanged (one wave per night, field-empty gate).

**Viewmodel orientation (D33):** all five weapon viewmodels were authored muzzle-forward in
Blender space but attached to the camera without the matching yaw — every gun pointed at the
player (the owner's "first weapon has its handle reversed"). The view layer now yaws the holder
180°, and G5 [9] proves the grip→muzzle axis of all **six** owned slots — the five guns plus the
D64 pickaxe — against the camera look under the real scene graph (dot = 1.000).

**The pickaxe cluster (D64/D65/D66):** the owner's "player should have a pickaxe as additional
weapon, allowing for cutting a tree in 5 steps, this gives the player 50 coins" ships as a
**sixth owned slot** in the Q cycle — no price, no ammo, no upgrades. **Felling (D64):** five
swings fell a scattered tree; the instance leaves its tile (the D8 build-block frees with it) and
the run ledger pays **+50 coins exactly once** per tree, session-scoped. **Mining (D65):** three
swings break one 1 m ground cube into a **cube inventory** (HUD chip beside the weapon chip);
every land voxel above the water line is mineable, path tiles included (the OOB ruling bars
BUILDING on the path, not mining), water/riverbed refused. The edit is **runtime-only** — the
committed `data/island.json` is byte-identical before and after (the probe hashes it). **Building
cubes (D66):** right-click with the pickaxe in FPS view places one aimed cube, 1 m grid snap,
ghost preview reused from §1.5; legal only where supported (**stacking allowed** — stairs and
shortcuts are the point) and never on the path (owner OOB: "the path should be non buildable"),
water, the spawn zone or a prop/tower tile; mining a placed cube gives it back. Purple and
self-lit by an emissive material + bloom only — **zero real PointLights**, so the G14 census stays
at 13 (S4). RMB stays contextual: cancel ghost/hammer → pickaxe place → Longlook scope → TD orbit.
S1 (flagged default) gives the tool a modest 14-dmg melee swing, one line to veto
(`PICKAXE_DMG = 0`). Probe `tools/probes/v3d_pickaxe.mjs`: 12/12 GREEN in headless chromium.

**Central mountain (D34):** the missing middle landmark is in — a 24 m peak at (202, 204), the
island's visual maximum (the terrain-law ceiling; the hill's 22 m is no longer the top). Rocky
crown (summit disc + 2 m cliff faces + gentle apron, r = 18 m footprint) on off-path terrain: the
whole footprint stays ≈50 m from the road (49.6 m minimum, G3 [9]). The walker-surface law was
lifted to match the published terrain law (the old array-bound cap made the crown read as void) —
proven surgical: exactly 69 tiles change (dead → honest 23/24), every other column byte-identical.

**Cottage interior + light scatter (D35):** the cottage is enterable — F at the door steps into
the decorated B3 interior kit (a second world under the exact §4.1 movement laws; walls clamp at
the published standoffs; the shop stays reachable inside), F at the interior glass door steps
out. The map's missing light sources are in, **emissive-only**: 6 campfires at fixed seeded
anchors along the corridor and 95 glow flowers (1 per 1 200 dry land tiles) — zero new lights;
the census is unchanged (1 hemi + 1 sun + the 12-light pool; G2 [7] asserts it, G5 [10] proves
the interior through the real F path). Class `interior` (≤ 8 000 tris / ≤ 12 m) is formalized in
§4.10 + the loader caps (D41).

**Turret shot linkage + barrel elevation (D36):** the owner's "projectiles from turrets do not
link to enemies, they seem to fire horizontally" was a visual-fidelity gap — shot events carried
2D endpoints and the fx layer *estimated* heights from terrain. Every shot kind now carries true
3D endpoints: muzzle (barrel tip, elevation-aware) → the target's **actual rendered position**
(the mesh layer's own body-centre law — `renderYOf`: hover for Moths, sink for burrowed Moles,
surface + body centre for walkers). The bolt barrel **elevates** toward its target (instant pitch;
the yaw traverse law is untouched) — the committed rig has no pitchable group, so the head
sub-group pitches around the published `BOLT_RIG` trunnion (G8 [11] + G5 [11] assert endpoints,
pitch and the fly law; a rigged barrel group is B3 scope). Gameplay numbers are byte-identical.

**Sprint speed doubled (D37):** the owner's "please double the sprint speed" (literal ×2
reading — the alternative, 2× walk = 8.0 m/s, was offered; veto window open) ships as
`SPRINT_SPEED_MPS` 6.0 → 12.0 m/s. Everything else in the §4.1 movement law is unchanged —
walk 4.0, accel 40, friction 12, jump v₀ 7.0 (D24), auto-step 1.0 m (D31) — and the Swift Roots
+10 % multiplier still applies on top. The swept solver holds at the new speed: 0.2 m/frame at
60 Hz, 1.2 m/frame at the Δt cap (G4 [6] no-tunnel wall green, containment 0 violations on both
seeds). G4 [1] parses the §4.1 row, so the spec row and the constant moved in the same commit.

**Game speed setting (D38, amended D52):** the owner's "the game is too slow, it would deserve a speed setting
(x2, x5)" ships as a **V** key cycling the whole simulation (physical `KeyV`,
AZERTY-safe via `event.code`, D17). D52 extends the cycle x1 → x2 → x5 → x1 to
**x1 → x2 → x3 → x4 → x5 → x1**, adds a HUD **Speed** button that cycles the same law in both
views, and the owner ruling "switching to fps view puts it back to 1": **TD → FPS resets the
multiplier to x1**. Implementation law: **fixed-tick substeps** — at xN the loop
runs N simulation steps per render frame, never a multiplied dt, so the 60/120 tick laws,
determinism and every tick-counting gate stay valid at EVERY N (G5 [12d]: x1 vs x3/x4/x5 land
byte-identical states on the real wave core; G7 [10] re-proves x3/x4). Whole-sim scaling per the ruling: player, enemies, wave director, day/dusk
timers and projectile visual lives all ride sim time (a 0.15 s tracer lives 0.03 s real at x5 —
published, not clamped). Time stop keeps precedence at any multiplier; the HUD shows "x2"…"x5"
beside the wave text in both views, x1 shows nothing. G5 [12] asserts the cycle, the exact tick
ratio in both views (Δtick = N×frames, ΔsimTime = N×Δreal), P-precedence, the button path and the
FPS-switch reset; determinism. x5
stress probe (wave-15 scene, 60 s, re-armed at the phase boundary): 0 dropped frames, p99 19.6 ms
(vs the x1 baseline's 20.2 — no degradation under 5× sim load), heap band 0.18 MB; published
caveat: at x5 the wave clears mid-phase (sim time runs 5× faster), so phase-B field density ends
lower — the per-frame sim load stays exactly 5× (tick ratio 5.0000 under load). The x1
double-soak baseline stays with the boss per D23.

**Chest money ×10 (D39):** the owner's "chest money should be x10" ships as
`STASH_COIN_MIN/MAX` 6 → 60 and 48 → 480 (×10 on the committed D30 values; ×10 of the original
base 5–40 would be 50–400 — within rounding distance, 60–480 takes it). Counts, daily
randomization and the determinism laws are untouched — the owner said *chest*, so rocks and buffs
stay put. The day-income band is a per-item-value contract, so it re-derives: the typical 1/4-
coverage sweep expectation moves 133.5 → 741 coins/day, the §4.1 band **108–192 → 599–1066**, and
G9 [4]'s documented per-day envelope **[72, 240] → [234, 1536]** under the same published
convention that produced the old values (20-day deterministic draws: mean 833.75, per-day
[300, 1401]). Grounding verdict: the §4.2 cumCoins table is an **adopted input** — G9 [10] reads it
as such, and no derivation from the published income constants reproduces it — so the table and the
ratio band [1.2, 6.8] are **unchanged**; the ×10 forage surplus rides on top of the baseline model
by design (a full stash sweep alone: 600–4800 coins/day).

**Start at 200 coins (D40):** the owner's "approve the start at 200 coin" ships as `START_COINS`
50 → 200 (×4). The Homestead Purse stacks on top, unchanged: starting coins = 200 + 100 × purse
level — effective start at purse L3 = **500**. Grounding verdict (D39's reused): the §4.2 cumCoins
table is an adopted input and the grant is **not** a term of the model — G9 [10] recomputes every
derived row from the cells plus the wave constants alone, D30 scaled the column ×1.2 while the
runtime grant stayed 50, and no published derivation reproduces any cell — so the table and the
ratio band [1.2, 6.8] are **unchanged**; the +150 starting surplus rides on top of the baseline
model by design, the same framing as the D39 forage surplus.

**HUD wave pacing (D51/D53):** the owner's "the Enter shortcut is obscure" ships as TWO HUD
buttons (owner chose two over one combined), view-independent DOM, click-enabled in both views:
**Call wave** — the Enter equivalent (rings the bell at day, D12; stacks the next wave at
dusk/night, D32) — and **Skip sunset** — ends the remaining dusk immediately, INDEPENDENT of the
wave call (owner: the game "is too slow sometimes"). **Auto-trigger (D53):** DAY_LENGTH_S stays
240 (owner correction: "let's keep 240"); a separate `IDLE_TRIGGER_S` = 120 s timer accumulates
during the DAY phase only and resets on any wave activity — when it fires the cycle ends on its
own: the NORMAL 60 s dusk runs (no skip on auto-trigger — owner ruling), then the wave. The idle
timer is the floor of the day, the bell the ceiling. G7 [9]/[11] gate the timer law, the reset law
and the real click paths.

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
