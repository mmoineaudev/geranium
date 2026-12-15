#!/usr/bin/env python3
"""build_b6.py — GERANIUM B6 assets: evil monster factory dressing (D69).

SPEC v2.0 (commit 685dd73), D69 — owner verbatim: "The spawn area should be
more detailed, it should look like an evil monster factory". The D45
stone-and-lava field around the gate/cave mouth gains an evil-industrial
dressing set: smelting vat, pipe runs, chimney, forge-gate dressing,
scaffolding/conveyor dressing + lava-glow ground accents.

Laws honoured:
  §2.2  flat-shaded boxes, material colours ONLY, zero texture maps.
  D45   dressing only — every spawn-zone law stands (integration V3-C keeps
        unbuildable mask, sole spawn source, production FX, walkability).
  D69   sized to the D45 footprint + ~20 % margin: committed zone (island.json
        spawnZone cx=17 cz=192 baseR=17 blobAmp=2.6 -> worst-case radius
        19.6 m, diameter 39.2 m); design envelope 47 m. Largest asset here is
        6.61 m; the 9-piece yard arrangement spans <= 36 m (yard evidence).
  D69   dark palette + lava-glow accents; emissive via MATERIAL COLOUR only
        (zero Light objects — the G14 light census stays <= 13).
  D41/§4.10  two PROPOSED size classes (flagged in B6_evidence.md for the
        owner gate): factory <= 4000 tris / <= 8.0 m (gate_arch precedent)
        for the three structures; factory_prop <= 2500 / <= 3.0 m (the B6
        card's stated prop envelope) for the six dressing pieces. Caps are
        enforced BEFORE export — a violating artifact is never emitted.

Mirrors build_b5.py's harness exactly:
  vox_build.Builder boxes -> join -> bake -> cap check -> GLB ->
  render pair (Cycles CPU 800x600, _a = 3/4, _b = front) -> night render
  (B3/B5 emissive-proof convention, separate `night_render` manifest field)
  -> in-place B6 row population of assets/MANIFEST.json. owner_review is
  never touched (D19 — only the owner's ruling on this card flips it).

Extra evidence renders (NOT in the manifest `renders` field):
  assets/renders/b6_factory_yard.png        — day 3/4 aerial of the whole set
      arranged on a stone field inside the committed zone ring (r = 19.6 m)
      with the +20 % margin ring (r = 23.5 m) — footprint-fit proof.
  assets/renders/b6_factory_yard_night.png  — same scene, night setup: the
      lava-glow accents carry the frame (emissive-readability proof).
Both are rendered raw (labels are added by label_b6_evidence.py, system
python3 + PIL, because Blender's bundled python has no PIL) with anchor
pixel coordinates written to a scratch sidecar JSON.

Run: blender -b --factory-startup -P assets/tools/build_b6.py [-- --only id]
Deterministic: fixed box specs, no RNG. Idempotent (rows re-blessed).
"""
import bpy
import datetime
import hashlib
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from vox_build import Builder, check_caps, export_glb, render_pair  # noqa: E402
from geranium_registry import CAPS, all_entities  # noqa: E402

ASSETS = os.path.dirname(HERE)
MODELS = os.path.join(ASSETS, "models")
RENDERS = os.path.join(ASSETS, "renders")
REVIEWS = os.path.join(ASSETS, "reviews")
BLENDS = os.path.join(ASSETS, "blends")
MANIFEST = os.path.join(ASSETS, "MANIFEST.json")
SCRATCH = "/home/neo/.hermes/profiles/blender/cache/scratch"
for d in (MODELS, RENDERS, REVIEWS, BLENDS, SCRATCH):
    os.makedirs(d, exist_ok=True)

# Every B6 asset carries lava-glow emissive accents -> night-render proof
# for all nine (B3/B5 convention, recorded in `night_render`).
NIGHT_IDS = {"factory_forgegate", "factory_chimney", "factory_vat",
             "factory_pipes", "factory_conveyor", "factory_scaffold",
             "factory_vent", "factory_slagpile", "factory_tank"}

# Yard evidence layout: (x, y, rot_z_deg, label_height). Spread across the
# committed zone so the ring context is meaningful; the forge gate sits at
# the "cave mouth" edge facing the field. Front = -Y convention.
YARD_LAYOUT = {
    "factory_forgegate": (0.0, -16.0, 0.0, 6.0),
    "factory_chimney":   (-12.0, -10.0, 15.0, 7.1),
    "factory_vat":       (8.0, -10.0, -20.0, 3.9),
    "factory_pipes":     (11.5, -5.5, -35.0, 2.0),
    "factory_tank":      (14.5, 1.0, 10.0, 2.9),
    "factory_conveyor":  (-4.0, -5.0, 25.0, 1.8),
    "factory_scaffold":  (-15.0, 2.0, -10.0, 3.2),
    "factory_vent":      (2.0, 4.0, 12.0, 1.2),
    "factory_slagpile":  (-7.0, 8.0, 30.0, 1.3),
}
YARD_ORDER = ["factory_forgegate", "factory_chimney", "factory_vat",
              "factory_pipes", "factory_tank", "factory_conveyor",
              "factory_scaffold", "factory_vent", "factory_slagpile"]


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------
# STRUCTURES — class "factory" (PROPOSED cap 4000 tris / 8.0 m).
# --------------------------------------------------------------------------
def factory_forgegate(b):
    """Heavy forge-gate frame straddling the cave mouth: twin tapered
    pillars, riveted lintel with an emissive lava sigil, knee braces,
    crown chimneys, glowing threshold groove. Front (-Y) faces the field."""
    for sx in (-2.3, 2.3):
        b.box(sx, 0, 0.25, 1.3, 1.3, 0.5, "stone_dark")                 # base
        b.column(sx, 0, 0.5, 3.8, 0.9, 0.9, "iron_dark", step=0.55)     # shaft
        b.box(sx, 0, 3.95, 1.1, 1.1, 0.3, "iron_mid")                   # capital
        for z in (1.0, 1.9, 2.8):                                        # lava marks
            b.box(sx, -0.47, z, 0.5, 0.06, 0.55, "lava", 2.5)
    # knee braces (inner, 45-ish degrees, XZ plane)
    b.box(1.85, 0, 3.85, 0.16, 0.16, 1.3, "iron_rust", rot=(0, -55, 0))
    b.box(-1.85, 0, 3.85, 0.16, 0.16, 1.3, "iron_rust", rot=(0, 55, 0))
    # lintel
    b.box(0, 0, 4.4, 5.8, 0.8, 0.55, "iron_dark")
    b.box(0, 0, 4.77, 5.2, 0.6, 0.2, "iron_mid")
    for i in range(6):                                                   # rivets
        b.box(-2.25 + i * 0.9, -0.42, 4.4, 0.12, 0.06, 0.12, "iron_rust")
    b.box(0, -0.42, 4.4, 0.9, 0.08, 0.34, "lava", 3.0)                   # sigil
    # crown chimneys
    for sx in (-1.6, 1.6):
        b.box(sx, 0, 5.05, 0.45, 0.45, 0.55, "soot")
        b.box(sx, 0, 5.38, 0.55, 0.55, 0.12, "iron_mid")
        b.box(sx, 0, 5.47, 0.3, 0.3, 0.06, "lava", 3.0)                  # ember crown
    # threshold + glowing groove (flush, walkable)
    b.box(0, 0, 0.06, 5.8, 1.4, 0.12, "stone_dark")
    b.box(0, 0, 0.135, 5.0, 0.16, 0.05, "lava", 2.5)


def factory_chimney(b):
    """Smokestack: brick-dark tapered shaft with iron band rings, soot
    crown, ember firebox door on the front, side pipe stub. ~6.6 m — the
    vertical accent of the field."""
    b.box(0, 0, 0.2, 1.8, 1.8, 0.4, "stone_dark")                        # base
    b.column(0, 0, 0.4, 6.2, 1.5, 1.5, "brick_dark", step=0.475)         # shaft
    for z in (1.6, 3.0, 4.4, 5.8):
        b.box(0, 0, z, 1.62, 1.62, 0.14, "iron_mid")                     # bands
    b.box(0, 0, 6.35, 1.7, 1.7, 0.3, "soot")                             # crown
    b.box(0, 0, 6.55, 1.85, 1.85, 0.12, "iron_dark")                     # rim
    b.box(0, -0.92, 0.72, 0.5, 0.06, 0.44, "lava", 2.5)                  # firebox door
    b.box(0.9, 0.2, 2.4, 0.5, 0.34, 0.34, "iron_rust")                   # side stub


def factory_vat(b):
    """Smelting vat on a stone platform: tapered iron body tiers, EMISSIVE
    lava bath at the top, rim, front tap + dripping basin, rear exhaust
    stack with an ember band. The molten centrepiece of the field."""
    b.box(0, 0, 0.2, 2.8, 2.4, 0.4, "stone_dark")                        # platform
    for lx in (-0.85, 0.85):
        for ly in (-0.65, 0.65):
            b.box(lx, ly, 0.55, 0.22, 0.22, 0.35, "iron_dark")           # legs
    b.box(0, 0, 1.0, 2.2, 1.9, 0.7, "iron_dark")                         # tier 1
    b.box(0, 0, 1.7, 2.0, 1.7, 0.7, "iron_mid")                          # tier 2
    b.box(0, 0, 2.35, 1.8, 1.5, 0.6, "iron_dark")                        # tier 3
    b.box(0, 0, 1.35, 2.26, 1.96, 0.1, "iron_rust")                      # band 1
    b.box(0, 0, 2.05, 2.06, 1.76, 0.1, "iron_rust")                      # band 2
    b.box(0, 0, 2.62, 1.5, 1.2, 0.12, "lava", 3.5)                       # LAVA BATH
    for sy in (-0.72, 0.72):                                             # rim
        b.box(0, sy, 2.72, 1.9, 0.16, 0.18, "iron_mid")
    for sx in (-0.87, 0.87):
        b.box(sx, 0, 2.72, 0.16, 1.3, 0.18, "iron_mid")
    b.box(0, -1.0, 1.0, 0.24, 0.5, 0.24, "iron_rust")                    # tap
    b.box(0, -1.2, 0.75, 0.18, 0.18, 0.35, "iron_rust")                  # spout
    b.box(0, -1.35, 0.18, 0.6, 0.5, 0.36, "stone_dark")                  # basin
    b.box(0, -1.35, 0.38, 0.3, 0.25, 0.06, "lava", 2.0)                  # drip pool
    b.box(0.55, 0.55, 3.0, 0.42, 0.42, 0.75, "soot")                     # exhaust
    b.box(0.55, 0.55, 3.42, 0.52, 0.52, 0.1, "iron_dark")
    b.box(0.55, 0.55, 3.36, 0.3, 0.3, 0.06, "lava", 2.5)                 # ember band


# --------------------------------------------------------------------------
# DRESSING — class "factory_prop" (PROPOSED cap 2500 tris / 3.0 m).
# --------------------------------------------------------------------------
def factory_pipes(b):
    """Pipe run on stone sleepers: two parallel lines (rust + mid), flange
    rings, a riser elbow at the +X end, a valve wheel, and an EMISSIVE
    amber sight-glass reading 'molten flow'."""
    for xi in (-1.2, 0.0, 1.2):
        b.box(xi, 0, 0.1, 0.4, 0.8, 0.2, "stone_dark")                   # sleepers
    b.box(-0.15, -0.18, 0.42, 2.6, 0.34, 0.34, "iron_rust")              # pipe A
    b.box(0.05, 0.18, 0.82, 2.4, 0.3, 0.3, "iron_mid")                   # pipe B
    for fx in (-1.0, 0.3):
        b.box(fx, -0.18, 0.42, 0.14, 0.44, 0.44, "iron_dark")            # flanges A
    for fx in (-0.8, 0.6):
        b.box(fx, 0.18, 0.82, 0.13, 0.4, 0.4, "iron_dark")               # flanges B
    b.box(1.3, -0.18, 0.95, 0.34, 0.34, 1.0, "iron_rust")                # riser
    b.box(1.3, -0.18, 1.5, 0.4, 0.4, 0.2, "iron_dark")                   # elbow cap
    b.box(-0.3, 0.18, 1.05, 0.16, 0.16, 0.18, "iron_dark")               # valve hub
    b.box(-0.3, 0.18, 1.18, 0.08, 0.08, 0.12, "iron_rust")               # valve stem
    b.box(-0.3, 0.18, 1.26, 0.3, 0.06, 0.05, "iron_rust")                # wheel NS
    b.box(-0.3, 0.18, 1.26, 0.06, 0.3, 0.05, "iron_rust")                # wheel EW
    b.box(0.75, -0.18, 0.42, 0.24, 0.38, 0.24, "amber", 2.0)             # sight glass
    b.box(0.6, -0.18, 0.42, 0.06, 0.42, 0.42, "iron_dark")               # glass frame
    b.box(0.9, -0.18, 0.42, 0.06, 0.42, 0.42, "iron_dark")


def factory_conveyor(b):
    """Inclined conveyor dressing: A-frame legs, rising belt with side
    rails, head/tail rollers, a glowing ember load at the head chute."""
    for xi in (-1.0, 0.9):
        for ly in (-0.35, 0.35):
            b.box(xi, ly, 0.45, 0.14, 0.14, 0.9, "iron_dark")            # legs
        b.box(xi, 0, 0.5, 0.12, 0.8, 0.12, "iron_rust")                  # cross brace
    b.box(0, 0, 0.95, 2.5, 0.5, 0.12, "soot", rot=(0, -10, 0))           # belt
    b.box(1.22, 0, 1.16, 0.2, 0.56, 0.2, "iron_mid", rot=(0, -10, 0))    # head roller
    b.box(-1.22, 0, 0.74, 0.2, 0.56, 0.2, "iron_mid", rot=(0, -10, 0))   # tail roller
    for ry in (-0.28, 0.28):
        b.box(0, ry, 1.02, 2.5, 0.06, 0.16, "iron_rust", rot=(0, -10, 0))  # rails
    b.box(1.3, 0, 1.05, 0.3, 0.4, 0.3, "iron_dark")                      # head chute
    b.box(1.3, 0, 1.22, 0.2, 0.3, 0.06, "lava", 2.5)                     # ember load
    b.box(-1.25, 0, 0.35, 0.16, 0.16, 0.7, "iron_dark")                  # tail post


def factory_scaffold(b):
    """Scaffold tower: four poles, three brace levels, two plank decks,
    diagonal braces, top guard rails, and an ember torch on a side pole."""
    for px in (-0.7, 0.7):
        for py in (-0.5, 0.5):
            b.box(px, py, 1.3, 0.12, 0.12, 2.6, "iron_mid")              # poles
    for z in (0.5, 1.4, 2.3):
        for ry in (-0.5, 0.5):
            b.box(0, ry, z, 1.4, 0.1, 0.1, "iron_rust")                  # FB braces
        for rx in (-0.7, 0.7):
            b.box(rx, 0, z, 0.1, 1.0, 0.1, "iron_rust")                  # side braces
    b.box(0, 0, 1.47, 1.5, 1.1, 0.08, "charcoal")                        # deck 1
    b.box(0, 0, 2.37, 1.5, 1.1, 0.08, "charcoal")                        # deck 2
    b.box(0, -0.5, 0.95, 0.08, 0.08, 1.1, "iron_rust", rot=(0, 38, 0))   # diag F
    b.box(0, 0.5, 0.95, 0.08, 0.08, 1.1, "iron_rust", rot=(0, -38, 0))   # diag B
    b.box(0.7, 0, 0.95, 0.08, 0.08, 1.1, "iron_rust", rot=(38, 0, 0))    # diag side
    for ry in (-0.5, 0.5):
        b.box(0, ry, 2.66, 1.4, 0.08, 0.08, "iron_rust")                 # guard rails
    for rx in (-0.7, 0.7):
        b.box(rx, 0, 2.66, 0.08, 1.0, 0.08, "iron_rust")
    b.box(0.78, -0.5, 2.5, 0.07, 0.07, 0.35, "iron_dark")                # torch pole
    b.box(0.78, -0.5, 2.72, 0.16, 0.16, 0.16, "amber", 2.5)              # ember torch


def factory_vent(b):
    """Ground ember vent: stone ring, EMISSIVE lava pool under an iron
    grate, corner caps, one crooked soot pipe. The lava-glow floor accent."""
    b.box(0, 0.625, 0.2, 1.5, 0.25, 0.4, "stone_dark")                   # ring N
    b.box(0, -0.625, 0.2, 1.5, 0.25, 0.4, "stone_dark")                  # ring S
    b.box(0.625, 0, 0.2, 0.25, 1.0, 0.4, "stone_dark")                   # ring E
    b.box(-0.625, 0, 0.2, 0.25, 1.0, 0.4, "stone_dark")                  # ring W
    b.box(0, 0, 0.16, 1.0, 1.0, 0.2, "lava", 3.5)                        # LAVA POOL
    for yi in (-0.36, -0.12, 0.12, 0.36):
        b.box(0, yi, 0.32, 1.06, 0.09, 0.07, "iron_dark")                # grate bars
    for cx in (-0.62, 0.62):
        for cy in (-0.62, 0.62):
            b.box(cx, cy, 0.44, 0.28, 0.28, 0.08, "iron_dark")           # corner caps
    b.box(0.62, 0.62, 0.6, 0.18, 0.18, 0.3, "soot")                      # crooked pipe
    b.box(0.68, 0.68, 0.78, 0.14, 0.14, 0.12, "soot", rot=(0, 18, 0))


def factory_slagpile(b):
    """Slag heap: rotated rubble chunks in slag/charcoal/chassis tones with
    EMISSIVE lava veins threading between them. Ground scatter accent."""
    b.box(-0.3, 0.1, 0.25, 0.7, 0.6, 0.5, "slag", rot=(0, 0, 12))
    b.box(0.35, -0.15, 0.2, 0.6, 0.55, 0.4, "charcoal", rot=(0, 0, -18))
    b.box(0.0, 0.35, 0.3, 0.5, 0.45, 0.6, "chassis_black", rot=(0, 0, 25))
    b.box(-0.45, -0.35, 0.16, 0.45, 0.4, 0.32, "slag", rot=(0, 0, -8))
    b.box(0.5, 0.3, 0.14, 0.4, 0.4, 0.28, "chassis_black", rot=(0, 0, 30))
    b.box(0.1, -0.45, 0.12, 0.38, 0.35, 0.24, "charcoal", rot=(0, 0, 15))
    b.box(-0.1, 0.0, 0.55, 0.4, 0.35, 0.35, "slag", rot=(0, 0, -22))
    b.box(-0.05, 0.12, 0.42, 0.5, 0.08, 0.06, "lava", 2.5, rot=(0, 0, 10))   # veins
    b.box(0.28, -0.05, 0.3, 0.4, 0.07, 0.05, "lava", 2.5, rot=(0, 0, -14))
    b.box(-0.3, -0.18, 0.26, 0.3, 0.06, 0.05, "lava", 2.5, rot=(0, 0, 6))
    b.box(0.12, 0.28, 0.5, 0.16, 0.1, 0.05, "lava", 2.0)                     # crack


def factory_tank(b):
    """Riveted storage tank on a stone ring: tapered iron tiers with rust
    bands, EMISSIVE amber pressure gauge on the front, side ladder, pipe
    stub. Quiet industrial mass between the structures."""
    b.box(0, 0, 0.15, 1.7, 1.7, 0.3, "stone_dark")                        # base ring
    b.box(0, 0, 0.75, 1.5, 1.5, 0.9, "iron_dark")                         # tier 1
    b.box(0, 0, 1.5, 1.35, 1.35, 0.6, "iron_mid")                         # tier 2
    b.box(0, 0, 1.98, 1.15, 1.15, 0.36, "iron_dark")                      # tier 3
    b.box(0, 0, 1.2, 1.56, 1.56, 0.1, "iron_rust")                        # band 1
    b.box(0, 0, 1.8, 1.41, 1.41, 0.1, "iron_rust")                        # band 2
    b.box(0, 0, 2.24, 0.9, 0.9, 0.16, "iron_rust")                        # cap
    b.box(0, 0, 2.38, 0.3, 0.3, 0.14, "iron_dark")                        # finial
    b.box(0, -0.78, 1.5, 0.26, 0.08, 0.26, "iron_dark")                   # gauge body
    b.box(0, -0.83, 1.5, 0.16, 0.04, 0.16, "amber", 2.0)                  # gauge face
    for ry in (-0.16, 0.16):
        b.box(0.82, ry, 1.2, 0.06, 0.06, 1.8, "iron_rust")                # ladder rails
    for zi in (0.7, 1.1, 1.5, 1.9):
        b.box(0.82, 0, zi, 0.05, 0.38, 0.05, "iron_rust")                 # rungs
    b.box(-0.8, 0, 0.9, 0.3, 0.26, 0.26, "iron_rust")                     # pipe stub


BUILDERS = {
    "factory_forgegate": factory_forgegate,
    "factory_chimney": factory_chimney,
    "factory_vat": factory_vat,
    "factory_pipes": factory_pipes,
    "factory_conveyor": factory_conveyor,
    "factory_scaffold": factory_scaffold,
    "factory_vent": factory_vent,
    "factory_slagpile": factory_slagpile,
    "factory_tank": factory_tank,
}


# --------------------------------------------------------------------------
# Shared scene helpers (B5 pattern).
# --------------------------------------------------------------------------
def cleanup_orphans():
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)
    for m in list(bpy.data.materials):
        if m.users == 0:
            bpy.data.materials.remove(m)


def clear_scene(scene):
    for ob in list(scene.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    cleanup_orphans()


def build_entity(eid, x_offset=0.0):
    b = Builder(eid)
    BUILDERS[eid](b)
    obj, tris, dims = b.finish()
    if x_offset:
        obj.location.x = x_offset
        bpy.context.view_layer.update()
    return obj, tris, dims


def _world_bounds(obj):
    import numpy as np
    from mathutils import Vector
    me = obj.data
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    mw = obj.matrix_world
    lo = Vector(co.min(axis=0).tolist())
    hi = Vector(co.max(axis=0).tolist())
    pts = [mw @ Vector((x, y, z))
           for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)]
    l = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    h = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return l, h


def fit_cam(scene, center, radius, direction, cam, res_x, res_y):
    """_fit_camera with the true render aspect (B5 pattern)."""
    d = radius / math.tan(math.atan2(18.0, 50.0))
    d_v = radius / math.tan(math.atan2(18.0 * res_y / res_x, 50.0))
    dist = max(d, d_v) * 1.12
    from mathutils import Vector
    cam.location = Vector(center) + Vector(direction).normalized() * dist
    tgt = bpy.data.objects.new("tgt", None)
    tgt.location = center
    scene.collection.objects.link(tgt)
    c = cam.constraints.new("TRACK_TO")
    c.target = tgt
    c.track_axis = "TRACK_NEGATIVE_Z"
    c.up_axis = "UP_Y"
    scene.camera = cam
    return tgt


def _render_to(scene, out_path, workdir):
    base = os.path.join(workdir, os.path.basename(out_path))
    scene.render.filepath = base + "_"
    bpy.ops.render.render(write_still=True)
    import glob as _glob
    hits = _glob.glob(base + "_*.png")
    if not hits:
        raise RuntimeError("render produced no file for %s" % out_path)
    os.replace(hits[0], out_path)
    return out_path


def day_render_setup(scene, res_x, res_y):
    sun_d = bpy.data.lights.new("sun", type="SUN")
    sun_d.energy = 3.0
    sun_d.angle = math.radians(12)
    sun = bpy.data.objects.new("sun", sun_d)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-30))
    scene.collection.objects.link(sun)
    w = bpy.data.worlds.get("geranium_w") or bpy.data.worlds.new("geranium_w")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.82, 0.84, 0.88, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.55
    scene.world = w
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"          # shared GPU: never contend with llama-server
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    return sun


def night_render_setup(scene, res_x, res_y):
    """B3/B5 night pattern: near-black world + faint moon sun — ONLY emissive
    materials carry the frame (emissive-readability proof)."""
    moon_d = bpy.data.lights.new("moon", type="SUN")
    moon_d.energy = 0.12
    moon_d.color = (0.70, 0.80, 1.0)
    moon_d.angle = math.radians(20)
    moon = bpy.data.objects.new("moon", moon_d)
    moon.rotation_euler = (math.radians(50), 0, math.radians(-30))
    scene.collection.objects.link(moon)
    w = bpy.data.worlds.get("geranium_night") or bpy.data.worlds.new("geranium_night")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.006, 0.008, 0.016, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    scene.world = w
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    return moon


def project(scene, cam, point, res_x, res_y):
    """World point -> pixel coords (y flipped to top-down image space)."""
    from bpy_extras.object_utils import world_to_camera_view
    from mathutils import Vector
    co = world_to_camera_view(scene, cam, Vector(point))
    return [round(co.x * res_x, 1), round((1.0 - co.y) * res_y, 1)]


# --------------------------------------------------------------------------
# Evidence render: factory yard arrangement (D69 footprint-fit proof).
# The whole set on a stone field inside the committed zone ring (r = 19.6 m,
# island.json spawnZone baseR 17 + blobAmp 2.6) with the +20 % margin ring
# (r = 23.5 m). Built once, rendered day, then re-lit night (same objects).
# Raw frames stay in scratch; label_b6_evidence.py draws the labels.
# --------------------------------------------------------------------------
def render_factory_yard(scene):
    clear_scene(scene)
    res_x, res_y = 1600, 900

    # stone field (render context only — not an exported asset)
    g = Builder("_yard_ground")
    g.box(0, 0, -0.1, 50.0, 50.0, 0.2, "stone_dark")
    # committed zone ring r=19.6 (worst-case D45 blob extent)
    for i in range(36):
        a = math.radians(10.0 * i)
        g.box(math.cos(a) * 19.6, math.sin(a) * 19.6, 0.03, 1.0, 0.3, 0.06,
              "rock_dark", rot=(0, 0, math.degrees(a)))
    # +20 % margin ring r=23.5 (design envelope)
    for i in range(44):
        a = math.radians(360.0 / 44.0 * i)
        g.box(math.cos(a) * 23.5, math.sin(a) * 23.5, 0.03, 1.1, 0.26, 0.06,
              "chassis_slate", rot=(0, 0, math.degrees(a)))
    # lava seams across the field (the D45 stone-and-lava ground read)
    g.box(6.0, -4.0, 0.02, 9.0, 0.5, 0.04, "lava", 2.0, rot=(0, 0, 18))
    g.box(-8.0, 6.0, 0.02, 0.5, 7.0, 0.04, "lava", 2.0, rot=(0, 0, -12))
    g.box(2.0, 10.0, 0.02, 6.0, 0.4, 0.04, "lava", 2.0, rot=(0, 0, 40))
    g.finish()

    # the nine assets, placed per YARD_LAYOUT (built fresh, no GLB import —
    # deterministic; prototypes never linger because each is placed directly)
    for eid in YARD_ORDER:
        x, y, rz, h = YARD_LAYOUT[eid]
        obj, _, _ = build_entity(eid)
        obj.location = (x, y, 0)
        obj.rotation_euler = (0, 0, math.radians(rz))
    bpy.context.view_layer.update()

    sun = day_render_setup(scene, res_x, res_y)
    cam_d = bpy.data.cameras.new("cam")
    cam_d.lens = 50
    cam = bpy.data.objects.new("cam", cam_d)
    scene.collection.objects.link(cam)
    tgt = fit_cam(scene, (0, -1.0, 1.0), 27.0, (0.42, -0.78, 0.55), cam, res_x, res_y)

    raw_day = os.path.join(SCRATCH, "b6_yard_day_raw.png")
    _render_to(scene, raw_day, SCRATCH)

    label_anchors = {}
    for eid in YARD_ORDER:
        x, y, rz, h = YARD_LAYOUT[eid]
        label_anchors[eid] = project(scene, cam, (x, y, h), res_x, res_y)
    with open(os.path.join(SCRATCH, "b6_yard_anchors.json"), "w") as f:
        json.dump({"res": [res_x, res_y], "anchors": label_anchors,
                   "zone_r": 19.6, "margin_r": 23.5}, f, indent=1)

    # night pass: same objects, night lighting (emissive-readability proof)
    bpy.data.objects.remove(sun, do_unlink=True)
    moon = night_render_setup(scene, res_x, res_y)
    raw_night = os.path.join(SCRATCH, "b6_yard_night_raw.png")
    _render_to(scene, raw_night, SCRATCH)

    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(tgt, do_unlink=True)
    bpy.data.cameras.remove(cam_d)
    bpy.data.objects.remove(moon, do_unlink=True)
    return raw_day, raw_night


# --------------------------------------------------------------------------
def main(argv):
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    only = None
    if "--only" in args:
        only = {a for a in args[args.index("--only") + 1:] if not a.startswith("--")}

    scene = bpy.context.scene
    ents = {e["id"]: e for e in all_entities()}
    order = [e["id"] for e in all_entities() if e["batch"] == "B6"]

    # ---- pass 1: deliverables. Each entity built, exported and rendered
    # in an otherwise-empty scene (factory-cube / stray-entity proof).
    results = {}
    timings = {}
    for eid in order:
        if only is not None and eid not in only:
            continue
        ent = ents[eid]
        t0 = time.perf_counter()
        clear_scene(scene)
        obj, tris, dims = build_entity(eid)
        check_caps(eid, ent["class"], tris, dims, CAPS[ent["class"]])
        glb = os.path.join(MODELS, eid + ".glb")
        export_glb(obj, glb)
        # GLB exports Y-up: file-space dims are (x, z, y) of Blender space.
        results[eid] = {"tris": tris,
                        "dims_m": [dims[0], dims[2], dims[1]],
                        "sha256": sha256_file(glb)}
        print("BUILT %-22s tris=%-5d dims_blender=%s dims_glb=%s"
              % (eid, tris, dims, tuple(results[eid]["dims_m"])), flush=True)
        ra = os.path.join(RENDERS, eid + "_a.png")
        rb = os.path.join(RENDERS, eid + "_b.png")
        render_pair(scene, eid, dims, ra, rb, RENDERS)
        line = "  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb))
        if eid in NIGHT_IDS:
            rn = os.path.join(RENDERS, eid + "_night.png")
            clear_scene(scene)
            build_entity(eid)
            o = bpy.data.objects[eid]
            l, h = _world_bounds(o)
            center = (l + h) / 2
            radius = (h - l).length / 2
            moon = night_render_setup(scene, 800, 600)
            cam_d = bpy.data.cameras.new("cam")
            cam_d.lens = 50
            cam = bpy.data.objects.new("cam", cam_d)
            scene.collection.objects.link(cam)
            tgt = fit_cam(scene, center, radius, (0.62, -0.62, 0.48), cam, 800, 600)
            _render_to(scene, rn, RENDERS)
            bpy.data.objects.remove(cam, do_unlink=True)
            bpy.data.objects.remove(tgt, do_unlink=True)
            bpy.data.cameras.remove(cam_d)
            bpy.data.objects.remove(moon, do_unlink=True)
            line += " + night: %s" % os.path.basename(rn)
            results[eid]["night_render"] = os.path.basename(rn)
        print(line, flush=True)
        timings[eid] = round(time.perf_counter() - t0, 2)

    # ---- manifest: populate the B6 skeleton rows in place. Every other
    # batch's rows are untouched; owner_review is never set here (D19).
    with open(MANIFEST) as f:
        man = json.load(f)
    have = {r["id"] for r in man["entities"]}
    added = 0
    for e in all_entities():
        if e["batch"] == "B6" and e["id"] not in have:
            man["entities"].append(dict(e))
            added += 1
    n = 0
    for row in man["entities"]:
        r = results.get(row["id"])
        if row.get("batch") != "B6" or r is None:
            continue
        row.update({
            "status": "ready", "tris": r["tris"], "dims_m": r["dims_m"],
            "sha256": r["sha256"],
            "renders": ["%s_a.png" % row["id"], "%s_b.png" % row["id"]],
            "owner_review": False,
        })
        if "night_render" in r:
            row["night_render"] = r["night_render"]
        n += 1
    tmp = MANIFEST + ".tmp"
    with open(tmp, "w") as f:
        json.dump(man, f, indent=2)
        f.write("\n")
    os.replace(tmp, MANIFEST)
    print("MANIFEST: +%d skeleton rows, %d B6 row(s) populated, %d/%d ready overall"
          % (added, n, sum(1 for r in man["entities"] if r["status"] == "ready"),
             len(man["entities"])), flush=True)

    # ---- evidence render (only when the full batch ran). Raw frames stay
    # in scratch; the labeler writes the final PNGs into the repo tree.
    yard_day = yard_night = None
    if only is None:
        t0 = time.perf_counter()
        yard_day, yard_night = render_factory_yard(scene)
        print("YARD renders: %s + %s (%.1fs)"
              % (yard_day, yard_night, time.perf_counter() - t0), flush=True)

    # ---- pass 3: master blend — rebuild every B6 entity laid out in a row
    # (review aid only; nothing is rendered here).
    clear_scene(scene)
    for i, eid in enumerate(order):
        build_entity(eid, x_offset=(i - (len(order) - 1) / 2.0) * 4.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDS, "b6_all.blend"))
    print("blend saved: assets/blends/b6_all.blend", flush=True)

    report = {"built": results, "timings_s": timings,
              "rows_populated": n, "skeleton_added": added,
              "yard_day_raw": yard_day, "yard_night_raw": yard_night,
              "when": str(datetime.datetime.now())}
    with open(os.path.join(SCRATCH, "b6_build_report.json"), "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)