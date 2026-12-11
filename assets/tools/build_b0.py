"""build_b0.py — GERANIUM batch B0 authoring pipeline (run inside Blender).

blender -b -P assets/tools/build_b0.py -- [flags]
  --only <id> [<id>...]   build only these entities (default: all B0)
  --no-renders            skip render pairs (debug)

Pipeline per entity: build boxes -> join + bake -> measure -> enforce caps
(REFUSES to export on violation) -> export GLB -> 2 renders (3/4 + front,
800x600, Cycles CPU). Then (re)writes assets/MANIFEST.json: built rows
'ready' with sha256/digest, every other §4.10 entity row 'pending'.
owner_review is NEVER flipped here (D19 — owner's taste ruling only).
"""
import hashlib
import json
import os
import sys
import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.dirname(HERE)
REPO = os.path.dirname(ASSETS)
sys.path.insert(0, HERE)

import bpy  # noqa: E402
from vox_build import Builder, check_caps, export_glb, render_pair  # noqa: E402
from geranium_registry import CAPS, all_entities  # noqa: E402

MODELS = os.path.join(ASSETS, "models")
RENDERS = os.path.join(ASSETS, "renders")
os.makedirs(MODELS, exist_ok=True)
os.makedirs(RENDERS, exist_ok=True)

scene = bpy.context.scene


# ================================================================ towers
def _plinth(b, s=1.8, key="rock"):
    b.box(0, 0, 0.15, s, s, 0.3, key)


def build_frost(b, lvl):
    _plinth(b, 1.6 + 0.1 * lvl)
    if lvl == 1:
        b.box(0, 0, 0.85, 0.9, 0.9, 1.1, "ice")
        b.box(0, 0, 1.47, 1.05, 1.05, 0.16, "white")
        b.box(0, 0, 1.66, 1.15, 1.15, 0.22, "ice")
        b.box(0, 0, 1.94, 0.4, 0.4, 0.36, "ice", 1.0)
    elif lvl == 2:
        b.box(0, 0, 1.15, 1.0, 1.0, 1.7, "ice")
        b.box(-0.66, 0, 1.0, 0.26, 0.55, 0.85, "white")
        b.box(0.66, 0, 1.0, 0.26, 0.55, 0.85, "white")
        b.box(0, 0, 2.08, 1.15, 1.15, 0.16, "white")
        b.box(0, 0, 2.3, 1.3, 1.3, 0.28, "ice")
        b.box(0, 0, 2.62, 0.45, 0.45, 0.36, "ice", 1.2)
    else:
        for cx in (-0.62, 0.62):
            for cy in (-0.62, 0.62):
                b.box(cx, cy, 0.95, 0.22, 0.22, 1.3, "white")
        b.box(0, 0, 1.35, 0.95, 0.95, 2.1, "ice")
        b.box(0, 0, 2.47, 1.1, 1.1, 0.16, "white")
        for cx in (-0.62, 0.62):
            for cy in (-0.62, 0.62):
                b.box(cx, cy, 2.72, 0.14, 0.14, 0.42, "ice", 0.8)
        b.box(0, 0, 2.72, 0.55, 0.55, 0.5, "ice", 1.6)


def build_bolt(b, lvl):
    _plinth(b, 1.7 + 0.1 * lvl, "steel_dark")
    if lvl == 1:
        b.box(0, 0, 0.8, 1.3, 1.3, 0.9, "steel")
        b.box(0, -0.95, 0.9, 0.28, 1.1, 0.28, "steel_dark")
        b.box(0, -1.55, 0.9, 0.34, 0.16, 0.34, "amber", 1.5)
        b.box(0, 0.2, 1.31, 0.55, 0.55, 0.12, "steel_dark")
    elif lvl == 2:
        b.box(0, 0, 0.92, 1.4, 1.4, 1.14, "steel")
        for cx in (-0.32, 0.32):
            b.box(cx, -1.05, 1.0, 0.26, 1.3, 0.26, "steel_dark")
            b.box(cx, -1.75, 1.0, 0.32, 0.16, 0.32, "amber", 1.5)
        b.box(-0.95, 0.1, 0.62, 0.42, 0.55, 0.44, "wood_dark")
        b.box(0.95, 0.1, 0.62, 0.42, 0.55, 0.44, "wood_dark")
        b.box(0, 0.45, 1.62, 0.7, 0.14, 0.5, "steel")
    else:
        _plinth(b, 1.8, "steel_dark")
        b.box(0, 0, 1.0, 1.5, 1.5, 1.3, "steel")
        b.box(0, -0.78, 1.0, 1.2, 0.08, 0.3, "amber", 1.8)
        b.box(0, -1.0, 1.1, 0.3, 1.5, 0.3, "steel_dark")
        for cx in (-0.45, 0.45):
            b.box(cx, -0.9, 0.95, 0.24, 1.2, 0.24, "steel_dark")
            b.box(cx, -1.52, 0.95, 0.3, 0.16, 0.3, "amber", 1.5)
        b.box(0, -1.8, 1.1, 0.36, 0.16, 0.36, "amber", 1.8)
        for cx in (-0.85, 0.85):
            b.box(cx, 0.05, 1.35, 0.2, 0.8, 0.7, "steel_dark")
        b.box(0, 0.45, 1.95, 0.1, 0.1, 0.55, "steel_dark")
        b.box(0, 0.45, 2.3, 0.2, 0.2, 0.18, "amber", 2.0)


def build_mortar(b, lvl):
    _plinth(b, 2.0 + 0.1 * lvl)
    steps = {1: 3, 2: 4, 3: 5}[lvl]
    bw = {1: 1.1, 2: 1.2, 3: 1.4}[lvl]
    b.box(0, 0.15, 0.35 + (0.8 if lvl < 3 else 0.95) / 2, bw, bw,
          0.8 if lvl < 3 else 0.95, "steel_dark")
    if lvl < 3:
        for i in range(steps):
            b.box(0, -0.15 - i * 0.28, 1.15 + i * 0.32, 0.36, 0.36, 0.34, "steel")
        b.box(0, -0.15 - (steps - 1) * 0.28, 1.15 + steps * 0.32 - 0.12,
              0.46, 0.46, 0.12, "amber", 1.0)
        if lvl == 2:
            b.box(-0.7, 0.15, 0.75, 0.3, 0.7, 0.8, "rock_dark")
            b.box(0.7, 0.15, 0.75, 0.3, 0.7, 0.8, "rock_dark")
    else:
        for cx in (-0.38, 0.38):
            for i in range(steps):
                b.box(cx, -0.1 - i * 0.26, 1.3 + i * 0.3, 0.32, 0.32, 0.32, "steel")
            b.box(cx, -0.1 - (steps - 1) * 0.26, 1.3 + steps * 0.3 - 0.1,
                  0.42, 0.42, 0.12, "amber", 1.2)
        b.box(0, -0.55, 0.85, 1.0, 0.2, 0.35, "amber", 0.8)
        b.box(0, 0.85, 0.9, 1.5, 0.25, 1.1, "rock")


def build_arc(b, lvl):
    _plinth(b, 1.4 + 0.1 * lvl, "steel_dark")
    pole_h = {1: 1.2, 2: 1.6, 3: 1.9}[lvl]
    b.box(0, 0, 0.3 + pole_h / 2, 0.36, 0.36, pole_h, "wood_dark")
    coils = {1: 3, 2: 4, 3: 5}[lvl]
    cw = {1: 0.75, 2: 0.9, 3: 1.0}[lvl]
    for i in range(coils):
        key = "violet" if i % 2 == 0 else "violet_dark"
        b.box(0, 0, 0.55 + i * 0.3, cw, cw, 0.12, key)
    if lvl == 1:
        b.box(0, 0, 0.3 + pole_h + 0.16, 0.32, 0.32, 0.32, "amber", 2.5)
    elif lvl == 2:
        b.box(0, 0, 0.42, 1.05, 1.05, 0.1, "steel")
        b.box(0, 0, 0.3 + pole_h + 0.2, 0.4, 0.4, 0.4, "amber", 2.5)
    else:
        for cx in (-0.55, 0.55):
            b.box(cx, 0, 1.5, 0.1, 0.1, 1.0, "violet", 1.5)
        b.box(0, 0, 2.05, 1.2, 0.1, 0.1, "violet", 1.5)
        z = 0.3 + pole_h
        for s in (0.5, 0.38, 0.26):
            b.box(0, 0, z + 0.12, s, s, 0.24, "amber", 3.0)
            z += 0.24


def build_barricade(b, lvl):
    if lvl == 1:
        b.box(0, 0, 0.12, 2.6, 0.9, 0.25, "rock_dark")
        b.box(0, 0, 0.63, 2.4, 0.4, 0.76, "wood")
        for cx in (-1.1, 1.1):
            b.box(cx, 0, 0.7, 0.26, 0.5, 0.9, "wood_dark")
    elif lvl == 2:
        b.box(0, 0, 0.14, 2.6, 0.95, 0.28, "rock_dark")
        b.box(0, 0, 0.8, 2.4, 0.45, 1.04, "wood")
        b.box(0, 0, 0.85, 2.46, 0.52, 0.16, "steel_dark")
        for cx in (-1.15, 1.15):
            b.box(cx, 0, 0.85, 0.28, 0.55, 1.14, "wood_dark")
        b.box(0, 0, 1.4, 2.5, 0.6, 0.14, "wood")
    else:
        b.box(0, 0, 0.18, 2.6, 1.0, 0.36, "rock")
        b.box(0, 0, 0.85, 2.4, 0.5, 0.98, "wood")
        for cx in (-1.15, 1.15):
            b.box(cx, 0, 0.9, 0.3, 0.6, 1.1, "wood_dark")
        b.box(0, 0, 1.42, 2.5, 0.62, 0.14, "steel_dark")
        for i, cx in enumerate((-1.0, -0.5, 0.0, 0.5, 1.0)):
            h = 0.6 if i == 2 else 0.44
            b.box(cx, 0, 1.49 + h / 2, 0.13, 0.13, h, "steel")
        for cx in (-1.32, 1.32):
            b.box(cx, 0, 0.75, 0.12, 0.7, 0.8, "steel_dark")


def build_beacon(b, lvl):
    _plinth(b, 1.3 + 0.1 * lvl)
    pole_h = {1: 1.2, 2: 1.6, 3: 1.9}[lvl]
    b.box(0, 0, 0.3 + pole_h / 2, 0.3, 0.3, pole_h, "wood")
    lamp = {1: 0.5, 2: 0.6, 3: 0.72}[lvl]
    z = 0.3 + pole_h + lamp * 0.45
    b.box(0, 0, z, lamp, lamp, lamp * 0.9, "amber", 3.0 + 0.5 * lvl)
    if lvl >= 2:
        r = lamp * 0.85
        for dx, dy in ((r, 0), (-r, 0), (0, r), (0, -r)):
            b.box(dx, dy, z, 0.1 if dx else r * 2 + 0.1,
                  0.1 if dy else r * 2 + 0.1, 0.1, "steel")
    roof = lamp + 0.25
    b.box(0, 0, z + lamp * 0.45 + 0.07, roof, roof, 0.14, "wood_dark")
    if lvl == 3:
        b.box(0.32, 0, 0.3 + pole_h - 0.35, 0.55, 0.08, 0.4, "pink")


def build_ember(b, lvl):
    if lvl == 1:
        b.box(0, 0, 0.13, 2.0, 1.2, 0.26, "charcoal")
        for i, cx in enumerate((-0.5, 0, 0.5)):
            b.box(cx, 0, 0.29, 0.3, 0.9, 0.08, "ember", 2.5)
        for cx in (-0.85, 0.85):
            for cy in (-0.45, 0.45):
                b.box(cx, cy, 0.3, 0.16, 0.16, 0.1, "steel_dark")
    elif lvl == 2:
        b.box(0, 0, 0.18, 2.0, 1.2, 0.36, "charcoal")
        for cy in (-0.55, 0.55):
            b.box(0, cy, 0.5, 2.0, 0.16, 0.28, "charcoal")
        for cx in (-0.95, 0.95):
            b.box(cx, 0, 0.5, 0.16, 1.2, 0.28, "charcoal")
        z = 0.36
        for s, h in ((0.7, 0.5), (0.45, 0.4), (0.25, 0.3)):
            b.box(0, 0, z + h / 2, s, s, h, "ember", 2.5)
            z += h
        b.box(0, 0, z + 0.08, 0.16, 0.16, 0.16, "amber", 3.0)
    else:
        b.box(0, 0, 0.2, 2.2, 1.4, 0.4, "charcoal")
        for cy in (-0.65, 0.65):
            b.box(0, cy, 0.58, 2.2, 0.18, 0.36, "charcoal")
        for cx in (-1.05, 1.05):
            b.box(cx, 0, 0.58, 0.18, 1.4, 0.36, "charcoal")
            b.box(cx, 0, 0.42, 0.24, 0.24, 0.1, "ember", 2.5)
        z = 0.4
        for s, h in ((0.9, 0.6), (0.62, 0.5), (0.4, 0.45), (0.22, 0.4)):
            b.box(0, 0, z + h / 2, s, s, h, "ember", 2.8)
            z += h
        b.box(0, 0, z + 0.1, 0.18, 0.18, 0.2, "amber", 3.5)
        for cx in (-0.75, 0.75):
            zz = 0.4
            for s, h in ((0.34, 0.3), (0.2, 0.25)):
                b.box(cx, 0, zz + h / 2, s, s, h, "ember", 2.2)
                zz += h


# ============================================================ landmarks
def build_cottage(b):
    # stone plinth + plaster walls (footprint ~9.6 x 7.6, front = -Y)
    b.box(0, 0, 0.2, 9.6, 7.6, 0.4, "rock")
    b.box(0, 0, 1.7, 9.0, 7.0, 2.6, "cream")
    for cx in (-4.4, 4.4):
        for cy in (-3.4, 3.4):
            b.box(cx, cy, 1.7, 0.36, 0.36, 2.6, "wood_dark")
    b.box(0, 0, 3.05, 9.2, 7.2, 0.18, "wood")
    # stepped gable roof, ridge along X, geranium-pink
    for i in range(5):
        z = 3.14 + i * 0.34
        yy = 3.55 - i * 0.71
        for sgn in (-1, 1):
            b.box(0, sgn * yy, z, 9.8, 0.95, 0.34, "pink")
    b.box(0, 0, 3.14 + 5 * 0.34, 10.0, 1.0, 0.26, "pink")
    # stepped gable fill at both ends
    for i in range(4):
        w = 6.2 - i * 1.5
        for sx in (-4.55, 4.55):
            b.box(sx, 0, 3.31 + i * 0.34, 0.26, w, 0.34, "cream")
    # chimney with ember glow
    b.box(2.8, 1.0, 4.3, 0.8, 0.8, 2.6, "rock_dark")
    b.box(2.8, 1.0, 5.7, 1.0, 1.0, 0.2, "rock")
    b.box(2.8, 1.0, 5.62, 0.4, 0.4, 0.1, "ember", 1.5)
    # door + frame + knob + step
    b.box(0, -3.55, 1.5, 1.4, 0.26, 2.2, "wood")
    b.box(0, -3.7, 1.33, 1.0, 0.12, 1.86, "wood_dark")
    b.box(0.32, -3.78, 1.3, 0.12, 0.1, 0.12, "amber", 1.0)
    b.box(0, -3.95, 0.49, 1.7, 0.55, 0.18, "rock")
    # porch posts + stepped awning
    for cx in (-0.95, 0.95):
        b.box(cx, -4.0, 1.35, 0.22, 0.22, 1.9, "wood")
    b.box(0, -3.9, 2.4, 2.7, 1.25, 0.16, "pink")
    b.box(0, -3.75, 2.58, 2.3, 0.85, 0.16, "pink")
    # front windows with flower boxes
    for cx in (-2.7, 2.7):
        b.box(cx, -3.56, 1.95, 1.1, 0.18, 1.1, "white")
        b.box(cx, -3.62, 1.95, 0.85, 0.1, 0.85, "glass", 0.35)
        b.box(cx, -3.66, 1.95, 0.08, 0.06, 0.85, "white")
        b.box(cx, -3.66, 1.95, 0.85, 0.06, 0.08, "white")
        b.box(cx, -3.68, 1.28, 1.1, 0.3, 0.26, "wood")
        for j, fk in enumerate(("pink", "amber", "pink")):
            b.box(cx - 0.32 + j * 0.32, -3.7, 1.5, 0.18, 0.18, 0.18, fk)
    # side windows
    for sx in (-4.56, 4.56):
        b.box(sx, 0.6, 1.95, 0.18, 1.1, 1.1, "white")
        b.box(sx * 1.01, 0.6, 1.95, 0.1, 0.85, 0.85, "glass", 0.35)
    # bell on a post beside the door (spec §4.8: shop + bell)
    b.box(2.3, -4.3, 1.35, 0.28, 0.28, 1.9, "wood_dark")
    b.box(2.3, -4.55, 2.28, 0.2, 0.75, 0.16, "wood_dark")
    b.box(2.3, -4.8, 2.0, 0.45, 0.45, 0.42, "amber", 1.5)
    b.box(2.3, -4.8, 2.26, 0.3, 0.3, 0.14, "amber", 1.5)
    b.box(2.3, -4.8, 1.74, 0.08, 0.08, 0.14, "steel_dark")
    # barrel + crate against the west wall
    b.box(-4.95, -1.2, 0.72, 0.55, 0.55, 0.64, "wood")
    b.box(-4.95, 0.4, 0.7, 0.62, 0.62, 0.6, "wood_dark")
    # flower bed along the front plinth
    for j, fk in enumerate(("pink", "amber", "grass", "pink", "amber", "grass")):
        b.box(-3.4 + j * 1.35, -4.05, 0.52, 0.3, 0.3, 0.24, fk)


def build_gate_arch(b):
    # path slab through the gate
    b.box(0, 0, 0.08, 7.2, 2.8, 0.16, "sand")
    # cave mouth (dark recess between the pillars)
    b.box(0, 0.45, 1.9, 2.9, 1.0, 3.2, "cave")
    # LEFT pillar — intact, stepped rock stack
    left = [(0.5, 2.0, 2.2, 1.0, "rock", -2.6, 0.0),
            (1.5, 1.8, 2.0, 1.0, "rock_dark", -2.55, 0.06),
            (2.5, 1.7, 1.9, 1.0, "rock", -2.66, -0.05),
            (3.5, 1.6, 1.8, 1.0, "rock_dark", -2.6, 0.08),
            (4.5, 1.5, 1.7, 1.0, "rock", -2.55, -0.03)]
    for z, sx, sy, sz, key, x, y in left:
        b.box(x, y, z, sx, sy, sz, key)
    b.box(-2.6, 0, 5.25, 1.8, 2.0, 0.5, "rock_dark")  # springing cap
    # RIGHT pillar — broken: jagged stubs instead of a full stack
    right = [(0.5, 2.0, 2.2, 1.0, "rock", 2.6, 0.0),
             (1.4, 1.8, 2.0, 0.9, "rock_dark", 2.65, -0.06),
             (2.3, 1.7, 1.9, 0.9, "rock", 2.58, 0.05),
             (3.15, 1.6, 1.7, 0.8, "rock_dark", 2.62, 0.0)]
    for z, sx, sy, sz, key, x, y in right:
        b.box(x, y, z, sx, sy, sz, key)
    b.box(2.25, 0.1, 3.85, 0.9, 1.1, 0.7, "rock")     # jagged stub A
    b.box(3.05, -0.2, 3.75, 0.7, 0.9, 0.5, "rock_dark")  # jagged stub B
    # arch: stepped voussoirs from the left cap, ending broken past mid-span
    arch = [(-1.85, 5.75, 1.05, 1.8, 0.55, "rock"),
            (-1.2, 6.05, 0.95, 1.7, 0.55, "rock_dark"),
            (-0.55, 6.3, 0.9, 1.7, 0.55, "rock"),
            (0.12, 6.52, 0.9, 1.8, 0.6, "sand"),       # keystone
            (0.82, 6.68, 0.85, 1.7, 0.55, "rock_dark")]  # dangling end
    for x, z, sx, sy, sz, key in arch:
        b.box(x, 0, z, sx, sy, sz, key)
    # rubble from the broken side
    rubble = [(1.4, -0.9, 0.7, "rock"), (2.1, 0.7, 0.55, "rock_dark"),
              (2.8, -0.5, 0.8, "rock"), (3.4, 0.5, 0.6, "rock_dark"),
              (1.8, 0.2, 0.45, "rock"), (3.0, 1.0, 0.5, "rock"),
              (2.4, -1.1, 0.5, "rock_dark"), (3.5, -0.9, 0.4, "rock")]
    for x, y, s, key in rubble:
        b.box(x, y, s * 0.4, s, s * 0.9, s * 0.8, key)
    # lantern hanging from the arch
    b.box(-0.55, -0.3, 5.7, 0.06, 0.06, 0.5, "steel_dark")
    b.box(-0.55, -0.3, 5.3, 0.36, 0.36, 0.36, "amber", 2.5)
    # geranium flowers growing in the cracks of the old stone
    for x, y, z in ((-1.72, -0.5, 2.1), (-1.75, 0.45, 3.3), (-1.7, -0.15, 4.4)):
        b.box(x, y, z, 0.22, 0.22, 0.22, "pink")


BUILDERS = {
    "cottage": build_cottage,
    "gate_arch": build_gate_arch,
    "tower_frost_l1": lambda b: build_frost(b, 1),
    "tower_frost_l2": lambda b: build_frost(b, 2),
    "tower_frost_l3": lambda b: build_frost(b, 3),
    "tower_bolt_l1": lambda b: build_bolt(b, 1),
    "tower_bolt_l2": lambda b: build_bolt(b, 2),
    "tower_bolt_l3": lambda b: build_bolt(b, 3),
    "tower_mortar_l1": lambda b: build_mortar(b, 1),
    "tower_mortar_l2": lambda b: build_mortar(b, 2),
    "tower_mortar_l3": lambda b: build_mortar(b, 3),
    "tower_arc_l1": lambda b: build_arc(b, 1),
    "tower_arc_l2": lambda b: build_arc(b, 2),
    "tower_arc_l3": lambda b: build_arc(b, 3),
    "tower_barricade_l1": lambda b: build_barricade(b, 1),
    "tower_barricade_l2": lambda b: build_barricade(b, 2),
    "tower_barricade_l3": lambda b: build_barricade(b, 3),
    "tower_beacon_l1": lambda b: build_beacon(b, 1),
    "tower_beacon_l2": lambda b: build_beacon(b, 2),
    "tower_beacon_l3": lambda b: build_beacon(b, 3),
    "tower_ember_l1": lambda b: build_ember(b, 1),
    "tower_ember_l2": lambda b: build_ember(b, 2),
    "tower_ember_l3": lambda b: build_ember(b, 3),
}


# ================================================================ driver
def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(argv):
    only = None
    do_renders = True
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    if "--only" in args:
        only = set(args[args.index("--only") + 1:])
        only = {a for a in only if not a.startswith("--")}
    if "--no-renders" in args:
        do_renders = False

    entities = {e["id"]: e for e in all_entities()}
    ids = [i for i in BUILDERS if i in entities and (only is None or i in only)]
    results = {}
    for eid in sorted(ids, key=lambda i: [e["id"] for e in all_entities()].index(i)):
        ent = entities[eid]
        b = Builder(eid)
        b.clear()
        BUILDERS[eid](b)
        obj, tris, dims = b.finish()
        check_caps(eid, ent["class"], tris, dims, CAPS[ent["class"]])
        glb = os.path.join(MODELS, eid + ".glb")
        export_glb(obj, glb)
        # GLB is exported Y-up: file-space dims are (x, z, y) of Blender space.
        # Record file-space dims so the manifest matches what a consumer sees.
        results[eid] = {"tris": tris,
                        "dims_m": [dims[0], dims[2], dims[1]],
                        "sha256": sha256_file(glb)}
        print("BUILT %-22s tris=%-5d dims_blender=%s dims_glb=%s"
              % (eid, tris, dims, tuple(results[eid]["dims_m"])), flush=True)
        if do_renders:
            ra = os.path.join(RENDERS, eid + "_a.png")
            rb = os.path.join(RENDERS, eid + "_b.png")
            render_pair(scene, eid, dims, ra, rb, RENDERS)
            print("  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb)),
                  flush=True)
        b.clear()

    # ---- manifest: merge built rows into the full skeleton
    mpath = os.path.join(ASSETS, "MANIFEST.json")
    man = {"schema": 1,
           "generated": str(datetime.date.today()),
           "generated_by": "blender profile / assets/tools/build_b0.py",
           "spec": "SPEC.html v1.0 §4.10 (D16, D19, D21)",
           "dims_space": "glTF Y-up: [x, y=height, z], metres",
           "entities": all_entities()}
    if os.path.exists(mpath):
        try:
            old = json.load(open(mpath))
            byid = {r["id"]: r for r in old.get("entities", [])}
            for row in man["entities"]:
                if row["id"] in byid and byid[row["id"]].get("status") == "ready" \
                        and row["id"] not in results:
                    row.update(byid[row["id"]])
        except Exception as e:  # keep the skeleton authoritative on parse issues
            print("WARN: existing manifest not merged:", e)
    for row in man["entities"]:
        r = results.get(row["id"])
        if r:
            row.update({
                "status": "ready", "tris": r["tris"], "dims_m": r["dims_m"],
                "sha256": r["sha256"],
                "renders": ["%s_a.png" % row["id"], "%s_b.png" % row["id"]],
                "owner_review": False,
            })
    tmp = mpath + ".tmp"
    with open(tmp, "w") as f:
        json.dump(man, f, indent=2)
        f.write("\n")
    os.replace(tmp, mpath)
    print("MANIFEST written: %d rows, %d ready" %
          (len(man["entities"]), sum(1 for r in man["entities"] if r["status"] == "ready")))

    report = {"built": results, "renders": do_renders,
              "when": str(datetime.datetime.now())}
    rp = os.environ.get("HERMES_KANBAN_WORKSPACE", "/tmp")
    with open("/home/neo/.hermes/profiles/blender/cache/scratch/b0_build_report.json", "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)