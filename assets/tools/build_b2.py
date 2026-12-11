#!/usr/bin/env python3
"""build_b2.py — GERANIUM B2 assets: 5 viewmodels + prop kit + pickups (SPEC §4.4/§2.2).

Mirrors build_b1.py's harness exactly:
  vox_build.Builder boxes -> join -> bake transforms -> cap check BEFORE
  export (a violating artifact is never emitted, §2.2/§4.10) -> GLB ->
  render pair (Cycles CPU, 800x600, _a = 3/4, _b = front) -> in-place B2 row
  population of assets/MANIFEST.json. owner_review is never touched (D19).

Style per §4.9: flat-shaded voxel, bright saturated palette, material colours
only (zero image/texture maps). Viewmodels <= 1200 tris / <= 0.6 m each, one
distinct silhouette per weapon (§4.4: Pip pistol, Chatter SMG, Thumper
shotgun, Longlook scoped rifle, Geranium rocket launcher). Props and pickups
<= 600 tris / <= 6.0 m; the three tree silhouettes differ at a glance
(pine = stepped cone, round = blob canopy, palm = curved trunk + fronds).

Run: blender -b --factory-startup --python assets/tools/build_b2.py [-- --only id1 id2]
Deterministic: fixed box specs, no randomness. Idempotent (rows re-blessed).
"""
import bpy
import datetime
import hashlib
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from vox_build import Builder, check_caps, export_glb, render_pair  # noqa: E402
from geranium_registry import CAPS, all_entities  # noqa: E402

ASSETS = os.path.dirname(HERE)
MODELS = os.path.join(ASSETS, "models")
RENDERS = os.path.join(ASSETS, "renders")
BLENDS = os.path.join(ASSETS, "blends")
MANIFEST = os.path.join(ASSETS, "MANIFEST.json")
for d in (MODELS, RENDERS, BLENDS):
    os.makedirs(d, exist_ok=True)

GLOW = 2.0    # emissive strength, small accents (sights, bloom cores)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------
# Viewmodel builders (§4.4). Weapons lie along Y, muzzle toward -Y, metres,
# max dimension <= 0.6 m. Bright palette: steel/charcoal bodies, per-weapon
# accent (amber Pip, amber Chatter, wood Thumper, wood Longlook, pink
# Geranium).
# --------------------------------------------------------------------------
def viewmodel_pip(b):
    """Starter pistol: compact slide, raked grip, amber front sight.
    'Always in the pocket' — the smallest silhouette of the five."""
    b.box(0, 0.05, 0.16, 0.045, 0.20, 0.05, "steel_dark")          # slide
    b.box(0, 0.04, 0.125, 0.04, 0.14, 0.03, "charcoal")            # frame
    b.box(0, 0.115, 0.06, 0.038, 0.05, 0.11, "charcoal", rot=(-15, 0, 0))  # grip
    b.box(0, 0.05, 0.075, 0.012, 0.06, 0.012, "charcoal")          # trigger guard
    b.box(0, 0.045, 0.09, 0.01, 0.015, 0.03, "steel")              # trigger
    b.box(0, -0.055, 0.16, 0.022, 0.025, 0.022, "chassis_black")   # muzzle
    b.box(0, -0.02, 0.192, 0.012, 0.02, 0.014, "amber")            # front sight
    b.box(0, 0.13, 0.19, 0.03, 0.015, 0.012, "charcoal")           # rear sight
    b.box(0, 0.155, 0.17, 0.015, 0.02, 0.025, "steel")             # hammer


def viewmodel_chatter(b):
    """SMG: boxy receiver, straight stick mag, wide muzzle brake (the
    6-degree spread cone), wire-ish stock. Amber ejection-port accent."""
    b.box(0, 0.02, 0.15, 0.05, 0.26, 0.06, "steel")                # receiver
    b.box(0, -0.16, 0.15, 0.03, 0.12, 0.03, "steel_dark")          # barrel
    b.box(0, -0.225, 0.15, 0.055, 0.03, 0.055, "chassis_black")    # wide brake
    b.box(0, -0.02, 0.07, 0.03, 0.045, 0.12, "chassis_black")      # stick mag
    b.box(0, 0.10, 0.08, 0.04, 0.045, 0.10, "charcoal", rot=(-18, 0, 0))  # grip
    b.box(0, 0.19, 0.16, 0.035, 0.09, 0.035, "steel_dark")         # stock tube
    b.box(0, 0.235, 0.15, 0.05, 0.02, 0.08, "chassis_black")       # butt plate
    b.box(0, 0.02, 0.19, 0.025, 0.20, 0.015, "steel")              # top rail
    b.box(0.026, 0.0, 0.16, 0.004, 0.05, 0.025, "amber")           # port accent
    b.box(0, -0.08, 0.19, 0.012, 0.02, 0.014, "amber")             # front sight


def viewmodel_thumper(b):
    """Shotgun: over-under barrels, wood pump + stock, bead sight.
    The wide, heavy silhouette — 8-pellet knockback hardware."""
    b.box(0, -0.10, 0.175, 0.055, 0.30, 0.045, "steel_dark")       # top barrel
    b.box(0, -0.10, 0.125, 0.045, 0.28, 0.04, "steel")             # mag tube
    b.box(0, 0.09, 0.15, 0.06, 0.12, 0.07, "wood")                 # receiver
    b.box(0, -0.06, 0.095, 0.06, 0.08, 0.045, "wood_dark")         # pump slide
    b.box(0, 0.19, 0.10, 0.05, 0.14, 0.055, "wood", rot=(-20, 0, 0))  # stock
    b.box(0, -0.245, 0.205, 0.012, 0.012, 0.015, "amber")          # bead sight
    b.box(0.031, 0.09, 0.16, 0.004, 0.08, 0.02, "amber")           # side accent
    b.box(0, 0.255, 0.055, 0.05, 0.025, 0.05, "wood_dark")         # butt pad


def viewmodel_longlook(b):
    """Marksman rifle: long barrel, boxy 4x scope with ice lens, wood
    stock. The longest silhouette of the five (still <= 0.6 m)."""
    b.box(0, -0.17, 0.15, 0.028, 0.26, 0.028, "steel_dark")        # barrel
    b.box(0, -0.305, 0.15, 0.04, 0.04, 0.04, "steel")              # muzzle brake
    b.box(0, 0.02, 0.14, 0.05, 0.18, 0.06, "chassis_slate")        # receiver
    b.box(0, -0.02, 0.205, 0.035, 0.16, 0.035, "chassis_black")    # scope tube
    b.box(0, -0.105, 0.205, 0.05, 0.04, 0.05, "chassis_black")     # objective bell
    b.box(0, 0.065, 0.205, 0.045, 0.03, 0.045, "chassis_black")    # eyepiece
    b.box(0, -0.127, 0.205, 0.036, 0.004, 0.036, "ice")            # lens
    b.box(0, -0.05, 0.175, 0.02, 0.02, 0.025, "steel")             # scope mount f
    b.box(0, 0.03, 0.175, 0.02, 0.02, 0.025, "steel")              # scope mount r
    b.box(0, 0.0, 0.075, 0.035, 0.05, 0.08, "chassis_black")       # magazine
    b.box(0, 0.10, 0.07, 0.04, 0.045, 0.09, "wood_dark", rot=(-18, 0, 0))  # grip
    b.box(0, 0.175, 0.115, 0.05, 0.12, 0.05, "wood", rot=(-12, 0, 0))      # stock


def viewmodel_geranium(b):
    """Rocket launcher: fat tube, flared exhaust bell, pink-banded cone
    warhead with amber tip. The boss deleter — bulkiest viewmodel."""
    b.box(0, -0.01, 0.17, 0.11, 0.38, 0.11, "chassis_slate")       # main tube
    b.box(0, 0.205, 0.17, 0.14, 0.06, 0.14, "steel_dark")          # exhaust bell
    b.box(0, -0.10, 0.17, 0.115, 0.03, 0.115, "pink")              # pink band
    b.box(0, -0.235, 0.17, 0.09, 0.06, 0.09, "pink")               # warhead base
    b.box(0, -0.28, 0.17, 0.055, 0.04, 0.055, "petal_light")       # warhead mid
    b.box(0, -0.31, 0.17, 0.03, 0.03, 0.03, "amber", GLOW)         # tip
    b.box(0, 0.08, 0.07, 0.045, 0.05, 0.10, "chassis_black", rot=(-15, 0, 0))  # grip
    b.box(0, -0.12, 0.08, 0.04, 0.04, 0.08, "chassis_black")       # foregrip
    b.box(0, 0.05, 0.245, 0.03, 0.08, 0.03, "steel_dark")          # top sight
    b.box(0, 0.01, 0.268, 0.015, 0.015, 0.015, "pink", GLOW)       # sight dot


# --------------------------------------------------------------------------
# Prop kit (§2.2 B2). <= 600 tris / <= 6.0 m each; three tree silhouettes
# that differ at a glance. Bright saturated palette.
# --------------------------------------------------------------------------
def prop_tree_pine(b):
    """Stepped conical tiers over a short trunk — the classic pine."""
    b.box(0, 0, 0.35, 0.40, 0.40, 0.70, "wood_dark")               # trunk lower
    b.box(0, 0, 0.95, 0.32, 0.32, 0.55, "wood")                    # trunk upper
    b.box(0, 0, 1.55, 2.60, 2.60, 0.90, "leaf_green")              # tier 1
    b.box(0, 0, 2.25, 2.10, 2.10, 0.80, "grass")                   # tier 2
    b.box(0, 0, 2.90, 1.50, 1.50, 0.75, "leaf_green")              # tier 3
    b.box(0, 0, 3.50, 0.90, 0.90, 0.70, "grass")                   # tier 4
    b.box(0, 0, 3.98, 0.40, 0.40, 0.45, "leaf_green")              # tip


def prop_tree_round(b):
    """Blob canopy: overlapping leaf blocks on a single trunk — the
    broadleaf look, rounder and wider than the pine, shorter than it."""
    b.box(0, 0, 0.80, 0.42, 0.42, 1.60, "wood")                    # trunk
    b.box(0.10, 0.06, 1.70, 0.30, 0.30, 0.45, "wood_dark")         # trunk top
    b.box(0, 0, 2.40, 2.20, 2.20, 1.60, "grass")                   # canopy core
    b.box(-0.90, 0.30, 2.10, 1.20, 1.20, 1.00, "leaf_green")       # lobe left
    b.box(0.90, -0.20, 2.20, 1.30, 1.10, 1.10, "leaf_green")       # lobe right
    b.box(0.10, 0, 3.15, 1.30, 1.30, 0.90, "grass")                # crown
    b.box(0.20, -0.85, 2.50, 1.00, 1.00, 0.90, "grass")            # lobe front
    b.box(-0.30, 0.85, 2.60, 0.90, 0.90, 0.80, "leaf_green")       # lobe back


def prop_tree_palm(b):
    """Curved trunk of offset blocks, crown of drooping fronds + nuts —
    the island palm. Tall, narrow, spiky at the top."""
    # offset stacked trunk (lean toward +x/+y)
    b.box(0.00, 0.00, 0.45, 0.34, 0.34, 0.90, "wood_dark")
    b.box(0.10, 0.03, 1.25, 0.31, 0.31, 0.80, "wood")
    b.box(0.20, 0.07, 2.00, 0.29, 0.29, 0.75, "wood_dark")
    b.box(0.28, 0.11, 2.70, 0.27, 0.27, 0.70, "wood")
    b.box(0.34, 0.14, 3.35, 0.25, 0.25, 0.65, "wood_dark")
    # frond crown: 7 blades radiating, drooping (ry>0 tips down), alternating
    cx, cy, cz = 0.38, 0.16, 3.80
    for i in range(7):
        a = math.radians(360.0 * i / 7.0 + 12)
        deg = math.degrees(a)
        col = "grass" if i % 2 == 0 else "leaf_green"
        b.box(cx + math.cos(a) * 0.78, cy + math.sin(a) * 0.78, cz - 0.18,
              1.55, 0.26, 0.09, col, rot=(0, 26, deg))
    b.box(cx, cy, cz + 0.10, 0.34, 0.34, 0.28, "wood_dark")        # crown knot
    b.box(cx + 0.16, cy - 0.10, cz - 0.12, 0.16, 0.16, 0.16, "wood_dark")   # nut
    b.box(cx - 0.14, cy + 0.12, cz - 0.10, 0.15, 0.15, 0.15, "wood")        # nut


def prop_rock(b):
    """Cluster of angular blocks: one big boulder, slabs and a pebble."""
    b.box(0, 0, 0.55, 1.50, 1.20, 1.10, "rock")                    # boulder
    b.box(-0.20, 0.10, 1.15, 0.90, 0.80, 0.50, "rock_dark")        # top slab
    b.box(0.70, -0.20, 0.35, 0.70, 0.60, 0.70, "rock")             # side rock
    b.box(-0.65, -0.45, 0.25, 0.50, 0.50, 0.50, "rock_dark")       # front rock
    b.box(0.50, 0.45, 0.15, 0.35, 0.30, 0.30, "rock")              # pebble
    b.box(-0.10, 0.55, 0.90, 0.45, 0.35, 0.35, "rock_dark")        # rear chip


def prop_flower(b):
    """One bright geranium-pink bloom: stem, two leaves, 5-petal ring,
    amber centre."""
    b.box(0, 0, 0.35, 0.08, 0.08, 0.70, "leaf_green")              # stem
    b.box(0.16, 0, 0.30, 0.30, 0.10, 0.05, "grass", rot=(0, -25, 20))   # leaf R
    b.box(-0.16, 0.02, 0.42, 0.28, 0.10, 0.05, "grass", rot=(0, 25, -25))  # leaf L
    for i in range(5):
        a = math.radians(72.0 * i + 18)
        deg = math.degrees(a)
        b.box(math.cos(a) * 0.15, math.sin(a) * 0.15, 0.76,
              0.17, 0.17, 0.06, "pink", rot=(0, 0, deg))           # petals
    b.box(0, 0, 0.80, 0.12, 0.12, 0.10, "amber")                   # centre


def prop_grass_tuft(b):
    """Seven thin blades fanned in a small circle, two greens alternating."""
    for i in range(7):
        a = math.radians(360.0 * i / 7.0)
        r = 0.10 if i % 2 == 0 else 0.16
        h = 0.34 + 0.07 * (i % 3)
        tilt = 8 + 4 * (i % 3)
        b.box(math.cos(a) * r, math.sin(a) * r, h / 2,
              0.05, 0.05, h, "grass" if i % 2 == 0 else "leaf_green",
              rot=(tilt * math.sin(a), -tilt * math.cos(a), 0))


# --------------------------------------------------------------------------
# Pickups (§2.2 B2: coin stash + buff meshes). <= 600 tris / <= 6.0 m;
# kept small (game-scale collectibles), base near z=0.
# --------------------------------------------------------------------------
def pickup_coin_stash(b):
    """Open wooden chest with gold bands, coin pile inside, two coins
    spilled on the ground in front."""
    b.box(0, 0, 0.22, 0.70, 0.45, 0.44, "wood")                    # chest body
    b.box(0, -0.235, 0.22, 0.08, 0.02, 0.46, "gold_dark")          # front band
    b.box(0, 0.28, 0.55, 0.70, 0.45, 0.07, "wood", rot=(-65, 0, 0))  # open lid
    b.box(0, 0.30, 0.30, 0.66, 0.05, 0.30, "wood_dark")            # lid inner face
    b.box(-0.15, -0.08, 0.47, 0.16, 0.16, 0.05, "gold")            # coins in
    b.box(0.12, 0.05, 0.47, 0.16, 0.16, 0.05, "gold")
    b.box(0.02, -0.12, 0.52, 0.14, 0.14, 0.05, "gold_dark")
    b.box(-0.05, 0.10, 0.52, 0.13, 0.13, 0.05, "gold")
    b.box(0.05, -0.02, 0.57, 0.12, 0.12, 0.05, "gold")             # top coin
    b.box(0.48, -0.12, 0.03, 0.14, 0.14, 0.05, "gold", rot=(0, 0, 20))   # spill
    b.box(0.40, 0.18, 0.03, 0.13, 0.13, 0.05, "gold", rot=(0, 0, -15))   # spill


def pickup_buff_swift_roots(b):
    """Swift Roots: knot of up-curving roots with two amber speed chevrons."""
    b.box(0, 0, 0.12, 0.50, 0.40, 0.24, "wood_dark")               # root mound
    b.box(0.15, 0.10, 0.45, 0.09, 0.09, 0.50, "wood", rot=(10, 0, -15))
    b.box(-0.18, -0.05, 0.40, 0.08, 0.08, 0.45, "wood", rot=(-12, 0, 18))
    b.box(0.05, -0.15, 0.50, 0.07, 0.07, 0.55, "wood_dark", rot=(15, 0, 5))
    b.box(-0.05, 0.18, 0.42, 0.07, 0.07, 0.48, "wood", rot=(-8, 0, -8))
    b.box(0.10, -0.24, 0.62, 0.24, 0.03, 0.05, "amber", GLOW, rot=(0, 0, 30))
    b.box(0.16, -0.24, 0.72, 0.18, 0.03, 0.04, "amber", GLOW, rot=(0, 0, 30))


def pickup_buff_fast_hands(b):
    """Fast Hands: an open amber work-glove, fingers up, slate cuff."""
    b.box(0, 0, 0.07, 0.24, 0.15, 0.14, "chassis_slate")           # cuff
    b.box(0, 0, 0.155, 0.20, 0.13, 0.03, "amber")                  # cuff trim
    b.box(0, 0, 0.28, 0.28, 0.12, 0.22, "amber")                   # palm
    for fx in (-0.105, -0.035, 0.035, 0.105):
        b.box(fx, 0, 0.46, 0.055, 0.10, 0.16, "amber")             # fingers
    b.box(0.17, 0.02, 0.30, 0.07, 0.09, 0.13, "amber", rot=(0, 0, -30))  # thumb


def pickup_buff_gold_tooth(b):
    """Gold Tooth: a giant molar — white crown, twin cusps, two roots,
    gold band around the neck."""
    b.box(0, 0, 0.30, 0.30, 0.26, 0.24, "white")                   # crown
    b.box(-0.08, 0, 0.45, 0.10, 0.18, 0.08, "white")               # cusp L
    b.box(0.08, 0, 0.45, 0.10, 0.18, 0.08, "white")                # cusp R
    b.box(0, 0, 0.17, 0.32, 0.28, 0.06, "gold")                    # gold band
    b.box(-0.08, 0, 0.07, 0.09, 0.16, 0.16, "cream", rot=(0, 0, -10))   # root L
    b.box(0.08, 0, 0.07, 0.09, 0.16, 0.16, "cream", rot=(0, 0, 10))     # root R


def pickup_buff_extra_magazine(b):
    """Extra Magazine: a spare stick mag, baseplate down, three gold rounds
    visible at the feed lips, amber witness strip."""
    b.box(0, 0, 0.03, 0.20, 0.38, 0.06, "chassis_black")           # baseplate
    b.box(0, 0, 0.24, 0.16, 0.34, 0.36, "chassis_slate")           # mag body
    b.box(0.085, 0, 0.24, 0.005, 0.20, 0.04, "amber")              # witness strip
    b.box(0, -0.10, 0.44, 0.05, 0.05, 0.06, "gold")                # round 1
    b.box(0, 0.00, 0.46, 0.05, 0.05, 0.06, "gold")                 # round 2
    b.box(0, 0.10, 0.44, 0.05, 0.05, 0.06, "gold")                 # round 3


def pickup_buff_war_bloom(b):
    """War Bloom: an armoured flower bud — thorny stem, slate-green sepal
    plates, glowing pink core and amber pip."""
    b.box(0, 0, 0.30, 0.09, 0.09, 0.60, "leaf_green")              # stem
    b.box(0.07, 0.02, 0.22, 0.05, 0.05, 0.09, "chassis_green", rot=(0, 0, -30))
    b.box(-0.07, -0.02, 0.38, 0.05, 0.05, 0.09, "chassis_green", rot=(0, 0, 30))
    b.box(0.02, -0.07, 0.50, 0.05, 0.05, 0.08, "chassis_green", rot=(30, 0, 0))
    b.box(0, 0, 0.68, 0.22, 0.22, 0.20, "pink", GLOW)              # bud core
    for i in range(4):
        a = math.radians(90.0 * i + 45)
        deg = math.degrees(a)
        b.box(math.cos(a) * 0.17, math.sin(a) * 0.17, 0.66,
              0.09, 0.19, 0.24, "leaf_green", rot=(0, 0, deg))     # sepal plates
    b.box(0, 0, 0.81, 0.08, 0.08, 0.06, "amber", GLOW)             # amber pip


BUILDERS = {
    "viewmodel_pip": viewmodel_pip,
    "viewmodel_chatter": viewmodel_chatter,
    "viewmodel_thumper": viewmodel_thumper,
    "viewmodel_longlook": viewmodel_longlook,
    "viewmodel_geranium": viewmodel_geranium,
    "prop_tree_pine": prop_tree_pine,
    "prop_tree_round": prop_tree_round,
    "prop_tree_palm": prop_tree_palm,
    "prop_rock": prop_rock,
    "prop_flower": prop_flower,
    "prop_grass_tuft": prop_grass_tuft,
    "pickup_coin_stash": pickup_coin_stash,
    "pickup_buff_swift_roots": pickup_buff_swift_roots,
    "pickup_buff_fast_hands": pickup_buff_fast_hands,
    "pickup_buff_gold_tooth": pickup_buff_gold_tooth,
    "pickup_buff_extra_magazine": pickup_buff_extra_magazine,
    "pickup_buff_war_bloom": pickup_buff_war_bloom,
}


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
    order = [e["id"] for e in all_entities() if e["batch"] == "B2"]

    # ---- pass 1: deliverables. Each entity is built, exported and rendered
    # in an otherwise-empty scene (a stray factory cube or a previously parked
    # entity would contaminate the frame).
    results = {}
    for eid in order:
        if only is not None and eid not in only:
            continue
        ent = ents[eid]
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
        print("  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb)),
              flush=True)

    # ---- manifest: populate B2 rows in place (B0/B1 rows untouched)
    with open(MANIFEST) as f:
        man = json.load(f)
    n = 0
    for row in man["entities"]:
        r = results.get(row["id"])
        if row.get("batch") != "B2" or r is None:
            continue
        row.update({
            "status": "ready", "tris": r["tris"], "dims_m": r["dims_m"],
            "sha256": r["sha256"],
            "renders": ["%s_a.png" % row["id"], "%s_b.png" % row["id"]],
            "owner_review": False,
        })
        n += 1
    tmp = MANIFEST + ".tmp"
    with open(tmp, "w") as f:
        json.dump(man, f, indent=2)
        f.write("\n")
    os.replace(tmp, MANIFEST)
    print("MANIFEST: %d B2 row(s) populated, %d/%d ready overall"
          % (n, sum(1 for r in man["entities"] if r["status"] == "ready"),
             len(man["entities"])), flush=True)

    # ---- pass 2: master blend — rebuild every B2 entity laid out in a row
    # (review aid only; nothing is rendered here).
    clear_scene(scene)
    for i, eid in enumerate(order):
        build_entity(eid, x_offset=(i - len(order) / 2.0) * 8.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDS, "b2_all.blend"))
    print("blend saved: assets/blends/b2_all.blend", flush=True)

    report = {"built": results, "when": str(datetime.datetime.now()),
              "rows_populated": n}
    with open("/home/neo/.hermes/profiles/blender/cache/scratch/b2_build_report.json", "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)