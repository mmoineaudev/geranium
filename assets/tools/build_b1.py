#!/usr/bin/env python3
"""build_b1.py — GERANIUM B1 assets: 10 enemies + 5 bosses (SPEC §4.5/§4.6).

Mirrors build_b0.py's harness exactly:
  vox_build.Builder boxes -> join -> bake transforms -> cap check BEFORE
  export (a violating artifact is never emitted, §2.2/§4.10) -> GLB ->
  render pair (Cycles CPU, 800x600, _a = 3/4, _b = front) -> in-place B1 row
  population of assets/MANIFEST.json. owner_review is never touched (D19).

Style per §4.9: flat-shaded voxel, material colours only; enemies = dark
chassis + warning-hue (red/orange/violet) emissive trim, unique silhouettes;
bosses carry emissive cores.

Run: blender -b --factory-startup --python assets/tools/build_b1.py [-- --only id1 id2]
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

TRIM = 3.0    # emissive strength, enemy warning trims
CORE = 5.0    # emissive strength, boss cores
CORE_HOT = 6.0


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------
# Enemy builders (§4.5, unlock order). All face -Y; metres; base near z=0.
# --------------------------------------------------------------------------
def enemy_creepling(b):
    """The baseline: stubby body, big head, stub legs, red chest trim."""
    for lx in (-0.18, 0.18):
        for ly in (-0.14, 0.14):
            b.box(lx, ly, 0.11, 0.14, 0.14, 0.22, "chassis_black")
    b.box(0, 0, 0.42, 0.52, 0.44, 0.40, "chassis_dark")
    b.box(0, -0.235, 0.46, 0.26, 0.03, 0.09, "warn_red", TRIM)
    b.box(0, -0.02, 0.78, 0.40, 0.36, 0.34, "chassis_dark")
    b.box(0, -0.20, 0.68, 0.30, 0.10, 0.10, "chassis_black")
    for ex in (-0.10, 0.10):
        b.box(ex, -0.21, 0.82, 0.07, 0.03, 0.07, "warn_red", TRIM)
    for ax in (-0.32, 0.32):
        b.box(ax, 0, 0.45, 0.10, 0.12, 0.26, "chassis_black")
    b.box(0, 0.20, 0.62, 0.10, 0.10, 0.14, "chassis_slate")
    b.box(0, 0.22, 0.76, 0.08, 0.08, 0.12, "chassis_slate")


def enemy_skitter(b):
    """Fast low HP: flat wide body, 6 splayed legs, orange dorsal trim."""
    b.box(0, 0, 0.30, 0.55, 0.60, 0.22, "chassis_dark")
    b.box(0, -0.38, 0.26, 0.26, 0.20, 0.18, "chassis_black")
    b.box(0, 0.38, 0.32, 0.34, 0.30, 0.24, "chassis_slate")
    b.box(0, 0, 0.43, 0.16, 0.50, 0.03, "warn_orange", TRIM)
    for ex in (-0.07, 0.07):
        b.box(ex, -0.49, 0.30, 0.05, 0.03, 0.05, "warn_orange", TRIM)
    for side in (-1, 1):
        for i, y in enumerate((-0.25, 0.0, 0.25)):
            ang = -side * (18 + 10 * i)
            b.box(side * 0.45, y, 0.20, 0.55, 0.07, 0.07, "chassis_black",
                  rot=(0, ang, 0))
            b.box(side * 0.72, y, 0.08, 0.08, 0.08, 0.16, "chassis_black")


def enemy_boulder(b):
    """Slow tank: legless rock mass, orange crack trims, cyclops eye."""
    b.box(0, 0, 0.55, 1.10, 0.95, 0.85, "chassis_slate")
    b.box(-0.15, 0.05, 1.00, 0.70, 0.65, 0.45, "chassis_dark")
    b.box(0.45, -0.15, 0.45, 0.55, 0.60, 0.55, "chassis_dark")
    b.box(-0.35, -0.30, 0.35, 0.50, 0.45, 0.45, "chassis_slate")
    b.box(0.10, -0.49, 0.60, 0.50, 0.03, 0.06, "warn_orange", TRIM)
    b.box(-0.30, -0.50, 0.35, 0.06, 0.03, 0.35, "warn_orange", TRIM)
    b.box(0.56, 0.10, 0.75, 0.03, 0.40, 0.06, "warn_orange", TRIM)
    b.box(0.15, -0.50, 0.88, 0.10, 0.03, 0.06, "warn_orange", TRIM)


def enemy_moth(b):
    """Flyer (dives towers): hovering body, broad raised wings, violet trim."""
    b.box(0, 0, 1.15, 0.22, 0.55, 0.20, "chassis_dark")
    b.box(0, -0.33, 1.18, 0.18, 0.16, 0.16, "chassis_black")
    b.box(0, 0.35, 1.05, 0.10, 0.20, 0.10, "chassis_black")
    for ex in (-0.06, 0.06):
        b.box(ex, -0.42, 1.20, 0.05, 0.03, 0.05, "warn_violet", TRIM)
        b.box(ex, -0.40, 1.36, 0.03, 0.03, 0.20, "chassis_black", rot=(-25, 0, 0))
    for side in (-1, 1):
        b.box(side * 0.52, 0.05, 1.24, 0.85, 0.55, 0.05, "chassis_slate",
              rot=(0, side * 14, 0))
        b.box(side * 0.88, 0.05, 1.34, 0.10, 0.50, 0.06, "warn_violet", TRIM,
              rot=(0, side * 14, 0))
        b.box(side * 0.45, -0.12, 1.27, 0.14, 0.14, 0.06, "warn_violet", TRIM,
              rot=(0, side * 14, 0))


def enemy_mole(b):
    """Burrower: leaning body, stepped drill snout with emissive tip."""
    b.box(0, 0.15, 0.45, 0.55, 0.75, 0.50, "chassis_dark")
    b.box(0, -0.35, 0.42, 0.34, 0.30, 0.34, "chassis_slate")
    b.box(0, -0.58, 0.42, 0.22, 0.24, 0.22, "chassis_slate")
    b.box(0, -0.76, 0.42, 0.12, 0.16, 0.12, "warn_orange", TRIM)
    for ex in (-0.16, 0.16):
        b.box(ex, 0.05, 0.78, 0.12, 0.10, 0.16, "chassis_black")
    for ex in (-0.26, 0.26):
        b.box(ex, -0.15, 0.15, 0.14, 0.30, 0.14, "chassis_black")
    b.box(0, 0.55, 0.40, 0.30, 0.20, 0.30, "chassis_black")
    b.box(0, 0.15, 0.72, 0.20, 0.60, 0.03, "warn_orange", TRIM)


def enemy_carapace(b):
    """Frontal armour: tiered dome shell, angled front plate, violet trim."""
    b.box(0, 0, 0.28, 0.70, 1.05, 0.22, "chassis_black")
    b.box(0, 0.05, 0.48, 0.95, 1.15, 0.22, "chassis_slate")
    b.box(0, 0.08, 0.66, 0.75, 0.95, 0.18, "chassis_dark")
    b.box(0, 0.10, 0.80, 0.50, 0.70, 0.14, "chassis_slate")
    b.box(0, -0.55, 0.45, 0.80, 0.16, 0.45, "chassis_dark", rot=(20, 0, 0))
    b.box(0, -0.63, 0.62, 0.70, 0.04, 0.08, "warn_violet", TRIM, rot=(20, 0, 0))
    b.box(0, -0.55, 0.25, 0.28, 0.22, 0.18, "chassis_black")
    for ex in (-0.08, 0.08):
        b.box(ex, -0.66, 0.28, 0.05, 0.03, 0.05, "warn_violet", TRIM)
    for side in (-1, 1):
        for y in (-0.35, 0.0, 0.35):
            b.box(side * 0.45, y, 0.12, 0.30, 0.10, 0.10, "chassis_black")


def enemy_spore(b):
    """Healer: mushroom cap with emissive spots + gill ring, violet family."""
    for ex in (-0.14, 0.14):
        b.box(ex, 0, 0.07, 0.16, 0.22, 0.14, "chassis_black")
    b.box(0, 0, 0.42, 0.26, 0.26, 0.55, "chassis_slate")
    b.box(0, 0, 0.78, 0.85, 0.85, 0.18, "chassis_dark")
    b.box(0, 0, 0.92, 0.65, 0.65, 0.14, "chassis_dark")
    b.box(0, 0, 1.02, 0.40, 0.40, 0.10, "chassis_slate")
    b.box(0, 0, 0.68, 0.60, 0.60, 0.03, "warn_violet", TRIM)
    b.box(0.20, 0.15, 1.00, 0.10, 0.10, 0.06, "warn_violet", TRIM)
    b.box(-0.22, 0.05, 0.94, 0.10, 0.10, 0.06, "warn_violet", TRIM)
    b.box(0.05, -0.25, 0.90, 0.10, 0.10, 0.06, "warn_violet", TRIM)
    for ex in (-0.08, 0.08):
        b.box(ex, -0.14, 0.45, 0.05, 0.03, 0.05, "warn_violet", TRIM)


def enemy_blob(b):
    """Splitter: amorphous mound with drips, crimson face."""
    b.box(0, 0, 0.40, 0.85, 0.75, 0.55, "chassis_dark")
    b.box(-0.35, 0.20, 0.60, 0.40, 0.35, 0.35, "chassis_slate")
    b.box(0.30, -0.15, 0.65, 0.35, 0.40, 0.40, "chassis_dark")
    b.box(0.10, 0.30, 0.30, 0.50, 0.30, 0.30, "chassis_slate")
    b.box(-0.45, -0.20, 0.15, 0.12, 0.12, 0.30, "chassis_black")
    b.box(0.42, 0.25, 0.18, 0.10, 0.10, 0.36, "chassis_black")
    b.box(0.05, -0.42, 0.12, 0.14, 0.10, 0.24, "chassis_black")
    for ex in (-0.15, 0.15):
        b.box(ex, -0.39, 0.52, 0.08, 0.03, 0.08, "warn_crimson", TRIM)
    b.box(0, -0.40, 0.30, 0.25, 0.03, 0.05, "warn_crimson", TRIM)


def enemy_sapper(b):
    """Detonator runner: lean body, arms forward hugging a banded bomb."""
    for ex in (-0.12, 0.12):
        b.box(ex, 0, 0.20, 0.12, 0.14, 0.40, "chassis_black")
    b.box(0, 0.05, 0.68, 0.34, 0.28, 0.50, "chassis_dark")
    b.box(0, 0, 1.05, 0.26, 0.24, 0.24, "chassis_dark")
    for ex in (-0.07, 0.07):
        b.box(ex, -0.13, 1.08, 0.05, 0.03, 0.05, "warn_red", TRIM)
    for ex in (-0.16, 0.16):
        b.box(ex, -0.22, 0.72, 0.09, 0.30, 0.09, "chassis_black", rot=(30, 0, 0))
    b.box(0, -0.44, 0.60, 0.34, 0.34, 0.34, "chassis_black")
    b.box(0, -0.44, 0.60, 0.40, 0.20, 0.20, "warn_red", TRIM)
    b.box(0, -0.44, 0.82, 0.10, 0.10, 0.08, "chassis_slate")
    b.box(0, -0.44, 0.94, 0.04, 0.04, 0.16, "chassis_slate", rot=(0, 0, 20))
    b.box(0.05, -0.44, 1.02, 0.05, 0.05, 0.05, "warn_red", TRIM)


def enemy_phantom(b):
    """Phase-shifter: hovering hooded wraith, tattered hem, violet core."""
    for x, ln in ((-0.28, 0.30), (-0.14, 0.48), (0.0, 0.58), (0.14, 0.48), (0.28, 0.30)):
        b.box(x, 0, 0.80 - ln / 2, 0.10, 0.10, ln, "chassis_dark")
    b.box(0, 0, 0.97, 0.62, 0.50, 0.30, "chassis_dark")
    b.box(0, 0, 1.23, 0.50, 0.42, 0.24, "chassis_slate")
    b.box(0, 0, 1.45, 0.38, 0.34, 0.22, "chassis_dark")
    b.box(0, -0.02, 1.67, 0.42, 0.40, 0.30, "chassis_dark")
    b.box(0, -0.22, 1.71, 0.30, 0.04, 0.10, "warn_violet", TRIM)
    b.box(0, -0.20, 1.63, 0.22, 0.06, 0.16, "chassis_black")
    b.box(0, -0.26, 1.20, 0.14, 0.04, 0.14, "warn_violet", TRIM)
    b.box(-0.34, 0, 1.10, 0.08, 0.10, 0.40, "chassis_black", rot=(0, 0, 12))
    b.box(0.34, 0, 1.10, 0.08, 0.10, 0.40, "chassis_black", rot=(0, 0, -12))


# --------------------------------------------------------------------------
# Boss builders (§4.6, cycle order). Emissive cores; <= 4000 tris / <= 8 m.
# --------------------------------------------------------------------------
def boss_warden(b):
    """Armoured colossus: blocky limbs, shoulder spikes, amber furnace core,
    smash hammer in the right fist."""
    for side in (-1, 1):
        b.box(side * 0.75, 0, 0.30, 0.90, 1.10, 0.60, "steel_dark")
        b.box(side * 0.75, 0, 1.35, 0.70, 0.80, 1.50, "chassis_umber")
        b.box(side * 0.75, -0.35, 1.35, 0.50, 0.15, 0.90, "steel_dark", rot=(8, 0, 0))
        b.box(side * 1.70, 0, 4.15, 1.10, 1.20, 0.90, "rock")
        b.box(side * 1.70, -0.30, 4.75, 0.50, 0.50, 0.50, "steel_dark")
        b.box(side * 1.70, 0, 3.00, 0.60, 0.70, 1.60, "steel_dark")
        b.box(side * 1.70, 0, 1.95, 0.55, 0.60, 0.55, "rock")
    b.box(0, 0, 2.35, 1.90, 1.10, 0.60, "steel_dark")
    b.box(0, 0, 3.35, 2.40, 1.40, 1.50, "steel_dark")
    b.box(0, -0.72, 3.35, 0.90, 0.06, 0.90, "amber", CORE)
    b.box(0, -0.73, 3.95, 1.60, 0.05, 0.14, "amber", CORE)
    b.box(0, -0.10, 4.75, 0.90, 0.90, 0.70, "steel_dark")
    b.box(0, -0.56, 4.78, 0.60, 0.05, 0.18, "amber", CORE)
    for ex in (-0.80, 0.80):
        b.box(ex, 0.75, 4.30, 0.30, 0.30, 0.80, "chassis_umber")
    b.box(1.70, -0.55, 2.10, 0.24, 0.24, 1.50, "chassis_umber", rot=(25, 0, 0))
    b.box(1.70, -1.05, 1.35, 1.00, 1.00, 1.00, "rock")
    b.box(1.70, -1.05, 1.35, 1.06, 0.30, 0.30, "amber", CORE)


def boss_broodmother(b):
    """Hovering insectoid queen: segmented abdomen with violet glow bands,
    raised wings, dangling legs, glowing egg sac."""
    b.box(0, 0.90, 2.60, 1.60, 1.80, 1.40, "chassis_plum")
    b.box(0, 0.95, 3.45, 1.20, 1.40, 0.30, "chassis_plum")
    b.box(0, 0.95, 1.80, 1.80, 1.60, 0.40, "chassis_plum")
    b.box(0, 0.90, 2.60, 1.66, 0.30, 0.30, "violet", CORE)
    for wx in (-0.82, 0.82):
        b.box(wx, 0.95, 2.60, 0.06, 0.50, 0.50, "violet", CORE)
    b.box(0, -0.20, 3.00, 1.30, 1.20, 1.10, "chassis_plum")
    b.box(0, -0.82, 3.00, 0.50, 0.06, 0.50, "pink", CORE)
    b.box(0, -1.05, 2.90, 0.80, 0.70, 0.70, "chassis_plum")
    for ex in (-0.20, 0.20):
        b.box(ex, -1.45, 2.75, 0.12, 0.35, 0.12, "chassis_black", rot=(-20, 0, 0))
    for ex in (-0.22, 0.22):
        b.box(ex, -1.40, 3.05, 0.10, 0.04, 0.10, "pink", CORE)
    for side in (-1, 1):
        b.box(side * 1.90, 0.40, 3.95, 2.60, 1.40, 0.08, "steel_dark",
              rot=(0, side * 28, -side * 12))
        b.box(side * 2.60, 0.40, 4.35, 0.90, 1.20, 0.06, "violet", CORE,
              rot=(0, side * 28, -side * 12))
    for side in (-1, 1):
        for dy in (-0.45, 0.15):
            b.box(side * 0.55, dy, 1.95, 0.14, 0.14, 1.50, "chassis_plum",
                  rot=(6, 0, side * 8))
    b.box(0, 1.20, 1.35, 0.80, 0.60, 0.50, "pink", CORE)


def boss_tunnelking(b):
    """Burrow king: armoured back tiers, stepped crown drill, twin drill
    arms with emissive tips, orange maw + chest core."""
    b.box(0, 0.20, 2.20, 2.60, 2.20, 2.00, "chassis_umber")
    b.box(0, 0.60, 3.45, 2.20, 1.80, 0.40, "rock")
    b.box(0, 0.55, 3.90, 1.70, 1.40, 0.35, "rock")
    b.box(0, 0.50, 4.25, 1.20, 1.00, 0.30, "rock")
    b.box(0, -1.30, 2.60, 1.60, 1.40, 1.20, "chassis_umber")
    b.box(0, -1.60, 3.50, 0.70, 0.70, 0.70, "rock")
    b.box(0, -1.75, 4.10, 0.50, 0.50, 0.50, "rock")
    b.box(0, -1.90, 4.55, 0.30, 0.30, 0.40, "ember", CORE)
    b.box(0, -2.02, 2.40, 0.90, 0.10, 0.35, "ember", CORE)
    for ex in (-0.30, 0.30):
        b.box(ex, -2.05, 2.70, 0.10, 0.10, 0.18, "white")
    b.box(0, -0.98, 2.60, 0.70, 0.08, 0.70, "ember", CORE)
    for side in (-1, 1):
        b.box(side * 1.80, -0.80, 1.80, 0.90, 0.90, 1.20, "rock")
        b.box(side * 1.90, -1.30, 1.15, 0.60, 0.60, 0.80, "rock")
        b.box(side * 2.00, -1.70, 0.65, 0.35, 0.35, 0.50, "ember", CORE)
        b.box(side * 1.00, 0.60, 0.60, 0.80, 0.90, 1.20, "chassis_umber")
    b.box(0, 1.60, 1.60, 0.80, 1.00, 0.80, "chassis_umber")
    b.box(0, 2.10, 1.40, 0.40, 0.50, 0.40, "rock")


def boss_frostrevenant(b):
    """Spectral knight: tiered tattered cloak, bone ribs over an ice core,
    raised hood with ice eyes, frost trim rails."""
    for z, w, d, h in ((4.55, 1.50, 1.00, 1.30), (3.55, 1.90, 1.20, 1.10),
                       (2.55, 2.30, 1.30, 0.90), (1.55, 2.60, 1.40, 0.70)):
        b.box(0, 0, z, w, d, h, "steel_dark")
    for x, ln in ((-1.10, 0.55), (-0.75, 0.85), (-0.40, 0.60), (0.0, 0.95),
                  (0.40, 0.60), (0.75, 0.85), (1.10, 0.55)):
        b.box(x, -0.55, 0.90 - ln / 2, 0.16, 0.16, ln, "chassis_dark")
    b.box(0, 0, 5.35, 1.30, 1.00, 0.90, "steel_dark")
    b.box(0, -0.52, 4.60, 0.55, 0.10, 0.75, "warn_ice", CORE_HOT)
    for i, z in enumerate((4.25, 4.55, 4.85)):
        b.box(0, -0.56, z, 1.05 - 0.12 * i, 0.07, 0.10, "white")
    for side in (-1, 1):
        b.box(side * 1.05, 0, 5.55, 0.70, 0.80, 0.50, "white")
        b.box(side * 1.05, -0.10, 5.95, 0.30, 0.40, 0.40, "steel_dark",
              rot=(0, 0, side * 15))
        b.box(side * 1.10, -0.10, 4.30, 0.35, 0.40, 1.70, "steel_dark")
        b.box(side * 1.10, -0.25, 3.30, 0.30, 0.30, 0.45, "white")
        b.box(side * 0.85, -0.45, 2.60, 0.06, 0.06, 2.20, "warn_ice", CORE)
    b.box(0, -0.05, 6.15, 0.80, 0.80, 0.70, "steel_dark")
    b.box(0, 0.15, 6.55, 0.50, 0.60, 0.45, "steel_dark")
    b.box(0, -0.46, 6.10, 0.40, 0.06, 0.35, "chassis_black")
    for ex in (-0.12, 0.12):
        b.box(ex, -0.50, 6.12, 0.08, 0.04, 0.08, "warn_ice", CORE_HOT)


def boss_geranium(b):
    """The final boss: giant voxel flower in full bloom — 12-petal ring
    (weak points), emissive core + throat, root mound, leaves."""
    b.box(0, 0, 0.30, 2.20, 2.20, 0.60, "chassis_green")
    for i in range(4):
        a = math.radians(45 + 90 * i)
        b.box(math.cos(a) * 1.3, math.sin(a) * 1.3, 0.18, 0.90, 0.22, 0.18,
              "chassis_green", rot=(0, 0, math.degrees(a)))
    b.box(0, 0, 1.00, 0.70, 0.70, 1.00, "chassis_green")
    b.box(0.10, 0.05, 2.00, 0.60, 0.60, 1.00, "chassis_green")
    b.box(-0.05, 0.10, 3.00, 0.55, 0.55, 1.00, "chassis_green")
    b.box(0, 0, 4.00, 0.50, 0.50, 1.00, "chassis_green")
    for side in (-1, 1):
        b.box(side * 1.10, 0, 1.80, 1.60, 0.90, 0.12, "leaf_green",
              rot=(0, -side * 18, side * 25))
        b.box(side * 1.70, side * 0.30, 1.55, 0.50, 0.40, 0.10, "leaf_green",
              rot=(0, -side * 30, side * 25))
    for i in range(4):
        a = math.radians(45 + 90 * i)
        b.box(math.cos(a) * 0.75, math.sin(a) * 0.75, 4.75, 0.55, 0.25, 0.14,
              "chassis_green", rot=(0, 0, math.degrees(a)))
    b.box(0, 0, 5.30, 1.20, 1.20, 0.80, "pink", CORE_HOT)
    b.box(0, 0, 5.78, 0.70, 0.70, 0.26, "petal_light")
    n = 12
    for i in range(n):
        a = 2 * math.pi * i / n
        deg = math.degrees(a)
        col = "pink" if i % 2 == 0 else "petal_light"
        b.box(math.cos(a) * 1.55, math.sin(a) * 1.55, 5.15, 1.40, 0.70, 0.16,
              col, rot=(0, -22, deg))
        b.box(math.cos(a) * 2.15, math.sin(a) * 2.15, 5.42, 0.22, 0.30, 0.14,
              "pink", 2.0, rot=(0, -22, deg))


BUILDERS = {
    "enemy_creepling": enemy_creepling,
    "enemy_skitter": enemy_skitter,
    "enemy_boulder": enemy_boulder,
    "enemy_moth": enemy_moth,
    "enemy_mole": enemy_mole,
    "enemy_carapace": enemy_carapace,
    "enemy_spore": enemy_spore,
    "enemy_blob": enemy_blob,
    "enemy_sapper": enemy_sapper,
    "enemy_phantom": enemy_phantom,
    "boss_warden": boss_warden,
    "boss_broodmother": boss_broodmother,
    "boss_tunnelking": boss_tunnelking,
    "boss_frostrevenant": boss_frostrevenant,
    "boss_geranium": boss_geranium,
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
    order = [e["id"] for e in all_entities() if e["batch"] == "B1"]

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
        print("BUILT %-22s tris=%-5d dims_blender=%s dims_glb=%s"
              % (eid, tris, dims, tuple(results[eid]["dims_m"])), flush=True)
        ra = os.path.join(RENDERS, eid + "_a.png")
        rb = os.path.join(RENDERS, eid + "_b.png")
        render_pair(scene, eid, dims, ra, rb, RENDERS)
        print("  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb)),
              flush=True)

    # ---- manifest: populate B1 rows in place (B0/B2 rows untouched)
    with open(MANIFEST) as f:
        man = json.load(f)
    n = 0
    for row in man["entities"]:
        r = results.get(row["id"])
        if row.get("batch") != "B1" or r is None:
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
    print("MANIFEST: %d B1 row(s) populated, %d/%d ready overall"
          % (n, sum(1 for r in man["entities"] if r["status"] == "ready"),
             len(man["entities"])), flush=True)

    # ---- pass 2: master blend — rebuild every B1 entity laid out in a row
    # (review aid only; nothing is rendered here).
    clear_scene(scene)
    for i, eid in enumerate(order):
        build_entity(eid, x_offset=(i - len(order) / 2.0) * 8.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDS, "b1_all.blend"))
    print("blend saved: assets/blends/b1_all.blend", flush=True)

    report = {"built": results, "when": str(datetime.datetime.now()),
              "rows_populated": n}
    with open("/home/neo/.hermes/profiles/blender/cache/scratch/b1_build_report.json", "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)