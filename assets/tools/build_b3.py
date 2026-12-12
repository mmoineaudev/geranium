#!/usr/bin/env python3
"""build_b3.py — GERANIUM B3 assets: cottage interior kit + luminescent props.

Owner test remarks 2026-12-12: "the inside of the house should be decorated"
+ "a few light sources (luminescent flowers, campfires)".

Mirrors build_b2.py's harness exactly:
  vox_build.Builder boxes -> join -> bake transforms -> cap check BEFORE
  export (a violating artifact is never emitted, §2.2/§4.10) -> GLB ->
  render pair (Cycles CPU, 800x600, _a = 3/4, _b = front) -> in-place B3 row
  population of assets/MANIFEST.json. owner_review is never touched (D19 —
  only the REVIEW-B3 card flips it on the owner's verbatim ruling).

Design ruling (this card): the interior is a SEPARATE room-scale asset
(`cottage_interior`, class "interior", cottage cap 8000 tris / 12 m) instead
of modifying the owner-approved cottage shell (that row is owner_review=true;
rebuilding it would change its sha256 and force a re-review). The kit is a
furnished one-room interior: floor + wall liners + table, chair, shelf,
weapon rack (five weapon silhouettes), lantern, rug, bed.

Luminescent props (class "prop", cap 600 tris / 6 m): three glow-flower
variants + two campfire variants, EMISSIVE materials (petals/flames) so they
read bright by day AND glow at night. Each glow entity additionally gets a
NIGHT render (near-black world + faint moon sun) proving emissive readability;
it is recorded in a separate `night_render` manifest field — the validator's
`renders` field stays exactly [_a.png, _b.png] (validator never relaxed).

Run: blender -b --factory-startup --python assets/tools/build_b3.py [-- --only id1 id2]
Deterministic: fixed box specs, no randomness. Idempotent (rows re-blessed).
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
from vox_build import Builder, check_caps, export_glb, render_pair, _fit_camera  # noqa: E402
from geranium_registry import CAPS, all_entities  # noqa: E402

ASSETS = os.path.dirname(HERE)
MODELS = os.path.join(ASSETS, "models")
RENDERS = os.path.join(ASSETS, "renders")
BLENDS = os.path.join(ASSETS, "blends")
MANIFEST = os.path.join(ASSETS, "MANIFEST.json")
for d in (MODELS, RENDERS, BLENDS):
    os.makedirs(d, exist_ok=True)

# Entities that additionally get a night render (emissive readability proof).
NIGHT_IDS = {
    "prop_flower_glow_pink", "prop_flower_glow_amber", "prop_flower_glow_violet",
    "prop_campfire", "prop_campfire_pit",
}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------
# Cottage interior kit — furnished one-room interior. Room: interior
# 8.4 x 6.4 m (x in [-4.2, 4.2], y in [-3.2, 3.2]), floor top z=0, front
# (entry, -Y) left OPEN so renders look into the room (matches the cottage's
# front = -Y convention). Bright palette per §4.9; the lantern is emissive
# (owner asked for light sources inside too).
# --------------------------------------------------------------------------
def _rack_weapon_pip(b, x):
    """Pip — starter pistol silhouette hung muzzle-up (back wall, faces -Y)."""
    b.box(x, 3.03, 1.80, 0.06, 0.07, 0.55, "steel_dark")            # slide
    b.box(x + 0.09, 3.03, 1.48, 0.05, 0.06, 0.28, "charcoal")       # grip
    b.box(x, 3.03, 2.09, 0.04, 0.04, 0.08, "amber", 1.5)            # sight dot


def _rack_weapon_chatter(b, x):
    """Chatter — SMG: boxy receiver, stick mag offset, stock tube above."""
    b.box(x, 3.03, 1.70, 0.09, 0.07, 0.60, "steel")                 # receiver
    b.box(x + 0.08, 3.03, 1.30, 0.05, 0.06, 0.30, "chassis_black")  # stick mag
    b.box(x, 3.03, 2.12, 0.05, 0.05, 0.26, "steel_dark")            # stock tube


def _rack_weapon_thumper(b, x):
    """Thumper — shotgun: long barrel slab, wood pump + stock."""
    b.box(x, 3.03, 1.75, 0.08, 0.06, 0.90, "steel_dark")            # barrels
    b.box(x + 0.07, 3.03, 1.48, 0.06, 0.06, 0.32, "wood")           # pump
    b.box(x, 3.03, 1.12, 0.08, 0.06, 0.38, "wood", rot=(10, 0, 0))  # stock


def _rack_weapon_longlook(b, x):
    """Longlook — marksman rifle: longest silhouette + boxy scope, ice lens."""
    b.box(x, 3.03, 1.80, 0.05, 0.05, 1.00, "steel_dark")            # barrel
    b.box(x - 0.09, 3.03, 1.70, 0.06, 0.06, 0.30, "chassis_black")  # scope
    b.box(x - 0.09, 2.99, 1.80, 0.05, 0.04, 0.05, "ice", 1.0)       # lens
    b.box(x, 3.03, 1.12, 0.06, 0.07, 0.40, "wood_dark")             # stock


def _rack_weapon_geranium(b, x):
    """Geranium — rocket launcher: fat tube, pink band, amber tip glow."""
    b.box(x, 3.03, 1.70, 0.11, 0.11, 0.80, "chassis_slate")         # tube
    b.box(x, 3.03, 1.95, 0.13, 0.13, 0.12, "pink")                  # pink band
    b.box(x, 3.03, 1.25, 0.14, 0.14, 0.15, "steel_dark")            # exhaust bell
    b.box(x, 3.03, 2.14, 0.06, 0.06, 0.10, "amber", 1.5)            # tip glow


def build_cottage_interior(b):
    # ---- floor: wood slab + plank grooves
    b.box(0, 0, -0.06, 8.8, 6.8, 0.12, "wood")
    for gx in (-3.6, -2.4, -1.2, 0.0, 1.2, 2.4, 3.6):
        b.box(gx, 0, 0.006, 0.05, 6.7, 0.012, "wood_dark")
    # ---- wall liners: back + two sides (front stays open = entry)
    b.box(0, 3.3, 1.45, 8.8, 0.2, 2.9, "cream")                   # back wall
    b.box(-4.3, 0, 1.45, 0.2, 6.8, 2.9, "cream")                  # left wall
    b.box(4.3, 0, 1.45, 0.2, 6.8, 2.9, "cream")                   # right wall
    for cx in (-4.3, 4.3):                                        # corner posts
        for cy in (-3.3, 3.3):
            b.box(cx, cy, 1.475, 0.26, 0.26, 2.95, "wood_dark")
    # baseboards
    b.box(0, 3.16, 0.25, 8.5, 0.1, 0.5, "wood")
    b.box(-4.16, 0, 0.25, 0.1, 6.5, 0.5, "wood")
    b.box(4.16, 0, 0.25, 0.1, 6.5, 0.5, "wood")
    # ---- top beam ring + cross beams (lantern hangs from the middle one)
    b.box(0, -3.3, 2.99, 8.9, 0.26, 0.18, "wood_dark")
    b.box(0, 3.3, 2.99, 8.9, 0.26, 0.18, "wood_dark")
    b.box(-4.3, 0, 2.99, 0.26, 6.9, 0.18, "wood_dark")
    b.box(4.3, 0, 2.99, 0.26, 6.9, 0.18, "wood_dark")
    for cx in (-2.0, 0.0, 2.0):
        b.box(cx, 0, 2.9, 0.2, 6.6, 0.16, "wood_dark")
    # ---- window on the back wall (daylight glass, faint emission)
    b.box(0.2, 3.22, 1.85, 1.3, 0.14, 1.2, "white")               # frame
    b.box(0.2, 3.18, 1.85, 1.0, 0.08, 0.9, "glass", 0.4)          # glass
    b.box(0.2, 3.14, 1.85, 0.06, 0.06, 0.9, "white")              # muntin v
    b.box(0.2, 3.14, 1.85, 1.0, 0.06, 0.06, "white")              # muntin h
    # ---- bed, back-left corner (headboard against the back wall)
    b.box(-3.0, 2.05, 0.25, 1.8, 2.3, 0.3, "wood")                # frame
    b.box(-3.0, 3.08, 0.75, 1.8, 0.16, 1.2, "wood_dark")          # headboard
    b.box(-3.0, 1.0, 0.45, 1.8, 0.12, 0.6, "wood_dark")           # footboard
    b.box(-3.0, 2.0, 0.48, 1.6, 2.0, 0.18, "white")               # mattress
    b.box(-3.0, 1.6, 0.54, 1.66, 1.3, 0.12, "pink")               # blanket
    b.box(-3.0, 2.75, 0.60, 0.95, 0.45, 0.14, "cream")            # pillow
    # ---- shelf, back-right corner (bright books + box + potted sprout)
    b.box(2.4, 3.02, 1.0, 0.12, 0.4, 2.0, "wood_dark")            # upright L
    b.box(3.8, 3.02, 1.0, 0.12, 0.4, 2.0, "wood_dark")            # upright R
    for sz in (0.45, 1.05, 1.65):
        b.box(3.1, 3.02, sz, 1.5, 0.4, 0.08, "wood")              # shelf boards
    for i, col in enumerate(("pink", "amber", "grass", "violet")):
        b.box(2.6 + i * 0.24, 3.02, 0.72, 0.16, 0.3, 0.45, col)   # book row
    b.box(3.5, 3.02, 1.25, 0.4, 0.3, 0.32, "steel")               # storage box
    b.box(2.7, 3.02, 1.13, 0.5, 0.3, 0.08, "violet")              # flat book 1
    b.box(2.72, 3.02, 1.21, 0.46, 0.28, 0.08, "amber")            # flat book 2
    b.box(3.1, 3.02, 1.83, 0.3, 0.3, 0.28, "pink")                # pot
    b.box(3.1, 3.02, 2.05, 0.18, 0.18, 0.22, "grass")             # sprout
    # ---- weapon rack on the back wall (between window and shelf): the five
    # weapon silhouettes face -Y, i.e. straight into both review cameras.
    b.box(1.58, 3.13, 1.35, 1.35, 0.1, 1.7, "wood_dark")           # backboard
    b.box(1.58, 3.06, 2.12, 1.4, 0.08, 0.1, "wood")                # top rail
    b.box(1.58, 3.06, 0.58, 1.4, 0.08, 0.1, "wood")                # bottom rail
    _rack_weapon_pip(b, 1.05)
    _rack_weapon_chatter(b, 1.32)
    _rack_weapon_thumper(b, 1.58)
    _rack_weapon_longlook(b, 1.85)
    _rack_weapon_geranium(b, 2.12)
    # ---- table (centre, under the lantern) + mug + map + book
    b.box(0, -0.9, 0.73, 1.9, 1.1, 0.1, "wood")                   # top
    for lx in (-0.8, 0.8):
        for ly in (-1.3, -0.5):
            b.box(lx, ly, 0.34, 0.12, 0.12, 0.68, "wood_dark")    # legs
    b.box(-0.5, -0.7, 0.84, 0.14, 0.14, 0.12, "amber")            # mug
    b.box(0.4, -1.0, 0.80, 0.5, 0.35, 0.03, "white")              # map
    b.box(0.1, -0.6, 0.81, 0.25, 0.18, 0.05, "violet")            # book
    # ---- chair at the table (facing it), pink cushion
    b.box(0, -2.0, 0.44, 0.6, 0.6, 0.08, "wood")                  # seat
    for lx in (-0.24, 0.24):
        for ly in (-2.24, -1.76):
            b.box(lx, ly, 0.20, 0.08, 0.08, 0.4, "wood_dark")     # legs
    b.box(0, -2.28, 0.80, 0.6, 0.1, 0.8, "wood_dark")             # backrest
    b.box(0, -2.0, 0.50, 0.5, 0.5, 0.06, "pink")                  # cushion
    # ---- rug under table + chair (three-tone)
    b.box(0, -1.2, 0.015, 3.2, 2.6, 0.03, "pink")
    b.box(0, -1.2, 0.035, 2.5, 1.9, 0.02, "cream")
    b.box(0, -1.2, 0.050, 1.2, 0.9, 0.02, "amber")
    # ---- lantern hanging from the middle cross beam (EMISSIVE light source)
    b.box(0, -0.9, 2.60, 0.05, 0.05, 0.45, "steel_dark")          # chain
    b.box(0, -0.9, 2.35, 0.46, 0.46, 0.08, "steel_dark")          # cap
    b.box(0, -0.9, 2.10, 0.36, 0.36, 0.42, "amber", 3.0)          # glowing body
    b.box(0, -0.9, 1.86, 0.40, 0.40, 0.06, "steel_dark")          # base
    # ---- barrel + crate near the entry (warmth, echoes the cottage exterior)
    b.box(-3.3, -2.3, 0.40, 0.62, 0.62, 0.80, "wood")             # barrel
    b.box(-3.3, -2.3, 0.62, 0.66, 0.66, 0.08, "steel_dark")       # band top
    b.box(-3.3, -2.3, 0.18, 0.66, 0.66, 0.08, "steel_dark")       # band bottom
    b.box(-2.4, -2.7, 0.28, 0.56, 0.56, 0.56, "wood_dark")        # crate
    b.box(-2.4, -2.7, 0.56, 0.60, 0.60, 0.06, "wood")             # crate trim


# --------------------------------------------------------------------------
# Luminescent props (§4.10 props cap: <= 600 tris / <= 6.0 m each).
# Emissive petals/flames: readable bright by day, glowing at night (the
# night render proves it). Distinct silhouettes per variant.
# --------------------------------------------------------------------------
def prop_flower_glow_pink(b):
    """Glow geranium: the classic 5-petal bloom, EMISSIVE pink petals +
    amber core — the B2 prop_flower rewritten as a light source."""
    b.box(0, 0, 0.35, 0.08, 0.08, 0.70, "leaf_green")             # stem
    b.box(0.16, 0, 0.30, 0.30, 0.10, 0.05, "grass", rot=(0, -25, 20))    # leaf R
    b.box(-0.16, 0.02, 0.42, 0.28, 0.10, 0.05, "grass", rot=(0, 25, -25))  # leaf L
    for i in range(5):
        a = math.radians(72.0 * i + 18)
        b.box(math.cos(a) * 0.15, math.sin(a) * 0.15, 0.76,
              0.17, 0.17, 0.06, "pink", 3.0, rot=(0, 0, math.degrees(a)))  # petals
    b.box(0, 0, 0.80, 0.12, 0.12, 0.10, "amber", 4.0)             # glowing centre


def prop_flower_glow_amber(b):
    """Amber trumpet: tall stem, three UP-ANGLED emissive petals forming a
    trumpet — the vertical silhouette among the flowers."""
    b.box(0, 0, 0.55, 0.09, 0.09, 1.10, "leaf_green")             # tall stem
    b.box(0.18, 0, 0.18, 0.36, 0.12, 0.06, "grass", rot=(0, -35, 15))    # leaf R
    b.box(-0.18, 0.04, 0.26, 0.34, 0.12, 0.06, "grass", rot=(0, 35, -20))  # leaf L
    for i in range(3):
        a = math.radians(120.0 * i + 30)
        b.box(math.cos(a) * 0.10, math.sin(a) * 0.10, 1.16,
              0.13, 0.13, 0.42, "amber", 3.0,
              rot=(0, -18, math.degrees(a)))                      # up-tilted petals
    b.box(0, 0, 1.32, 0.10, 0.10, 0.16, "ember", 4.0)             # glowing pip


def prop_flower_glow_violet(b):
    """Violet cluster: three branching stems, each tipped with a small
    four-petal emissive bloom — the multi-head silhouette."""
    b.box(0, 0, 0.30, 0.08, 0.08, 0.60, "leaf_green")             # main stem
    b.box(0.14, 0.05, 0.52, 0.06, 0.06, 0.42, "leaf_green", rot=(8, -14, 0))   # branch R
    b.box(-0.13, -0.06, 0.46, 0.06, 0.06, 0.36, "leaf_green", rot=(-10, 12, 0))  # branch L
    b.box(0.14, 0.10, 0.16, 0.26, 0.10, 0.05, "grass", rot=(0, -20, 30))       # leaf R
    b.box(-0.14, -0.10, 0.22, 0.24, 0.10, 0.05, "grass", rot=(0, 20, -30))     # leaf L
    heads = ((0.0, 0.0, 0.72), (0.26, 0.10, 0.80), (-0.24, -0.12, 0.70))
    for hx, hy, hz in heads:
        b.box(hx, hy, hz, 0.11, 0.11, 0.11, "violet", 3.5)        # glowing core
        for i in range(4):
            a = math.radians(90.0 * i + 45)
            b.box(hx + math.cos(a) * 0.10, hy + math.sin(a) * 0.10, hz,
                  0.09, 0.09, 0.05, "violet", 2.5,
                  rot=(0, 0, math.degrees(a)))                    # petals
    b.box(0, 0, 0.86, 0.06, 0.06, 0.08, "amber", 3.0)             # top pip


def prop_campfire(b):
    """Campfire — log-pile variant: stone ring, three crossed logs, stepped
    EMISSIVE flame stack, two sparks. Compact silhouette."""
    b.box(0, 0, 0.02, 1.3, 1.3, 0.04, "charcoal")                 # scorched ground
    for i in range(6):
        a = math.radians(60.0 * i + 10)
        b.box(math.cos(a) * 0.72, math.sin(a) * 0.72, 0.12,
              0.30, 0.30, 0.24, "rock" if i % 2 == 0 else "rock_dark",
              rot=(0, 0, math.degrees(a)))                        # stone ring
    b.box(0, 0, 0.16, 1.05, 0.16, 0.16, "wood_dark")              # log 1
    b.box(0, 0, 0.22, 1.00, 0.15, 0.15, "wood", rot=(12, 0, 60))  # log 2
    b.box(0, 0, 0.22, 1.00, 0.15, 0.15, "wood_dark", rot=(-12, 0, 120))  # log 3
    b.box(0, 0, 0.14, 0.60, 0.60, 0.16, "ember", 2.0)             # ember bed
    b.box(0, 0, 0.42, 0.50, 0.50, 0.42, "ember", 2.8)             # flame tier 1
    b.box(0.03, -0.02, 0.76, 0.34, 0.34, 0.32, "ember_deep", 3.0)  # flame tier 2
    b.box(-0.02, 0.02, 1.02, 0.20, 0.20, 0.24, "amber", 3.5)      # flame tip
    b.box(0.20, 0.10, 1.25, 0.07, 0.07, 0.07, "amber", 4.0)       # spark 1
    b.box(-0.15, -0.12, 1.35, 0.06, 0.06, 0.06, "ember", 4.0)     # spark 2


def prop_campfire_pit(b):
    """Campfire — stone-pit variant: wide ten-stone pit, tall EMISSIVE flame
    stack, tripod + hanging pot over the fire, two seat logs. Wider and
    taller than the log-pile fire; the tripod is the giveaway silhouette."""
    b.box(0, 0, 0.05, 1.5, 1.5, 0.10, "charcoal")                 # pit bed
    for i in range(10):
        a = math.radians(36.0 * i)
        b.box(math.cos(a) * 0.95, math.sin(a) * 0.95, 0.13,
              0.34, 0.30, 0.26, "rock" if i % 2 == 0 else "rock_dark",
              rot=(0, 0, math.degrees(a) + 15))                   # stone ring
    b.box(0, 0, 0.35, 0.72, 0.72, 0.50, "ember", 2.6)             # flame tier 1
    b.box(0.04, -0.03, 0.78, 0.52, 0.52, 0.42, "ember_deep", 2.9)  # flame tier 2
    b.box(-0.03, 0.03, 1.14, 0.36, 0.36, 0.34, "ember", 3.2)      # flame tier 3
    b.box(0.02, 0, 1.40, 0.20, 0.20, 0.22, "amber", 3.8)          # flame tip
    for az in (30, 150, 270):                                     # tripod poles
        a = math.radians(az)
        b.box(math.cos(a) * 0.45, math.sin(a) * 0.45, 1.05,
              0.09, 0.09, 2.25, "wood_dark", rot=(0, -19, az + 180))
    b.box(0, 0, 1.92, 0.04, 0.04, 0.34, "steel_dark")             # chain
    b.box(0, 0, 1.66, 0.44, 0.44, 0.06, "steel_dark")             # pot rim
    b.box(0, 0, 1.52, 0.40, 0.40, 0.26, "charcoal")               # pot
    b.box(1.35, 0.35, 0.14, 0.90, 0.24, 0.24, "wood_dark", rot=(0, 0, 25))   # seat log 1
    b.box(-1.25, -0.55, 0.12, 0.80, 0.22, 0.22, "wood", rot=(0, 0, -40))     # seat log 2


BUILDERS = {
    "cottage_interior": build_cottage_interior,
    "prop_flower_glow_pink": prop_flower_glow_pink,
    "prop_flower_glow_amber": prop_flower_glow_amber,
    "prop_flower_glow_violet": prop_flower_glow_violet,
    "prop_campfire": prop_campfire,
    "prop_campfire_pit": prop_campfire_pit,
}


# --------------------------------------------------------------------------
# Night render: near-black world + faint moon sun, so ONLY the emissive
# materials carry the frame — the emissive-readability proof the card asks
# for. Same 3/4 camera as the _a day view, 800x600, Cycles CPU.
# --------------------------------------------------------------------------
def render_night(scene, entity_id, dims, out_path, workdir):
    import numpy as np
    from mathutils import Vector
    o = bpy.data.objects[entity_id]
    me = o.data
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    lo = Vector(co.min(axis=0).tolist())
    hi = Vector(co.max(axis=0).tolist())
    center = (lo + hi) / 2
    radius = (hi - lo).length / 2

    w = bpy.data.worlds.get("geranium_night") or bpy.data.worlds.new("geranium_night")
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.006, 0.008, 0.016, 1)   # near-black night
    bg.inputs[1].default_value = 1.0
    scene.world = w

    moon_d = bpy.data.lights.new("moon", type="SUN")
    moon_d.energy = 0.12
    moon_d.color = (0.70, 0.80, 1.0)
    moon_d.angle = math.radians(20)
    moon = bpy.data.objects.new("moon", moon_d)
    moon.rotation_euler = (math.radians(50), 0, math.radians(-30))
    scene.collection.objects.link(moon)

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"          # shared GPU: never contend with llama-server
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 800
    scene.render.resolution_y = 600
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False

    cam_d = bpy.data.cameras.new("cam")
    cam_d.lens = 50
    cam = bpy.data.objects.new("cam", cam_d)
    scene.collection.objects.link(cam)
    tgt = _fit_camera(scene, center, radius, (0.62, -0.62, 0.48), cam)
    base = os.path.join(workdir, os.path.basename(out_path))
    scene.render.filepath = base + "_"
    bpy.ops.render.render(write_still=True)
    import glob as _glob
    hits = _glob.glob(base + "_*.png")
    if not hits:
        raise RuntimeError("night render produced no file for %s" % out_path)
    os.replace(hits[0], out_path)
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(tgt, do_unlink=True)
    bpy.data.cameras.remove(cam_d)
    bpy.data.objects.remove(moon, do_unlink=True)
    return [out_path]


def cleanup_orphans():
    """Drop orphaned mesh/material data (kept entities stay alive)."""
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)
    for m in list(bpy.data.materials):
        if m.users == 0:
            bpy.data.materials.remove(m)


def clear_scene(scene):
    """Remove every object (factory Cube/Light/Camera included) and purge
    orphan data, so each render sees exactly one entity."""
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


def main(argv):
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    only = None
    if "--only" in args:
        only = {a for a in args[args.index("--only") + 1:] if not a.startswith("--")}

    scene = bpy.context.scene
    ents = {e["id"]: e for e in all_entities()}
    order = [e["id"] for e in all_entities() if e["batch"] == "B3"]

    # ---- pass 1: deliverables. Each entity is built, exported and rendered
    # in an otherwise-empty scene (a stray factory cube or a previously parked
    # entity would contaminate the frame).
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
        print("BUILT %-26s tris=%-5d dims_blender=%s dims_glb=%s"
              % (eid, tris, dims, tuple(results[eid]["dims_m"])), flush=True)
        ra = os.path.join(RENDERS, eid + "_a.png")
        rb = os.path.join(RENDERS, eid + "_b.png")
        render_pair(scene, eid, dims, ra, rb, RENDERS)
        line = "  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb))
        if eid in NIGHT_IDS:
            rn = os.path.join(RENDERS, eid + "_night.png")
            render_night(scene, eid, dims, rn, RENDERS)
            line += " + night: %s" % os.path.basename(rn)
            results[eid]["night_render"] = os.path.basename(rn)
        print(line, flush=True)
        timings[eid] = round(time.perf_counter() - t0, 2)

    # ---- manifest: append any missing B3 skeleton rows (first B3 run), then
    # populate the built rows in place. B0/B1/B2 rows are untouched.
    with open(MANIFEST) as f:
        man = json.load(f)
    have = {r["id"] for r in man["entities"]}
    added = 0
    for e in all_entities():
        if e["batch"] == "B3" and e["id"] not in have:
            man["entities"].append(dict(e))
            added += 1
    n = 0
    for row in man["entities"]:
        r = results.get(row["id"])
        if row.get("batch") != "B3" or r is None:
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
    print("MANIFEST: +%d skeleton rows, %d B3 row(s) populated, %d/%d ready overall"
          % (added, n, sum(1 for r in man["entities"] if r["status"] == "ready"),
             len(man["entities"])), flush=True)

    # ---- pass 2: master blend — rebuild every B3 entity laid out in a row
    # (review aid only; nothing is rendered here).
    clear_scene(scene)
    for i, eid in enumerate(order):
        build_entity(eid, x_offset=(i - (len(order) - 1) / 2.0) * 10.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDS, "b3_all.blend"))
    print("blend saved: assets/blends/b3_all.blend", flush=True)

    report = {"built": results, "timings_s": timings,
              "rows_populated": n, "skeleton_added": added,
              "when": str(datetime.datetime.now())}
    with open("/home/neo/.hermes/profiles/blender/cache/scratch/b3_build_report.json", "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)