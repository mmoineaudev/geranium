#!/usr/bin/env python3
"""build_b4.py — GERANIUM B4 assets: the four new D54 tower families.

SPEC v2.0 (commit 2c09283) D54: four new towers adopted at the owner-approved
§4.3 table — Rail Gun (charge-tell hitscan sniper), Fire Cannon (short-range
persistent burn, successor of the Ember Vent per D55), Doom Cannon (single
target anti-boss cannon), Dart Thrower (piercing mid-range darts).

Same harness as build_b3.py:
  vox_build.Builder boxes -> join -> bake transforms -> cap check BEFORE
  export (tower cap 2500 tris / 3.0 m, §4.10/D41) -> GLB -> render pair
  (Cycles CPU, 800x600, _a = 3/4, _b = front) -> in-place B4 row population
  of assets/MANIFEST.json. owner_review is never touched (D19).

Family design language (front = -Y, matching the B0 tower convention):
  Rail Gun    — long thin barrel with emissive ice "charge rails" (the
                charge-tell reads on the mesh), steel chassis, steel_dark
                plinth. Levels grow barrel length + rail count + height.
  Fire Cannon — fat short barrel with an emissive amber muzzle face,
                ember_deep fuel tanks on the flanks/back, charcoal chassis.
                Each level carries a `muzzle_anchor` EMPTY node at the muzzle
                tip (V2-H renders the code-side flame VFX from it).
  Doom Cannon — enormous slow cannon: huge boxy chassis, fat barrel with a
                wide muzzle bell, warn_red emissive core slits, stabiliser
                feet/stacks at higher levels. Charcoal/steel_dark.
  Dart Thrower— horizontal dart drum with emissive pink dart tips poking
                out the front (magazine silhouette), wood_dark plinth,
                steel body. Levels grow the drum + tip count.

Forward-span budget: plinth + gun together must stay <= 3.0 m (tower cap),
so the mass lives in cross-section and height, not barrel length.

Height law (§4.9): heights climb monotonically L1 < L2 < L3 within each
family — asserted in main() before any manifest row is written.

Manifest bookkeeping (boss note 2026-12-15, shared worktree):
  The registry carries B5 skeleton rows (v2 scatter flowers + lanterns,
  D44/D46 — the NEXT blender-lane batch). validate_manifest.py hard-fails a
  manifest<->registry row-set mismatch, so this driver also appends the B5
  rows to MANIFEST.json as PENDING (no deliverable fields). B5 assets are
  NOT built here; the V2-C worker populates those rows.

Run: blender -b --factory-startup --python assets/tools/build_b4.py [-- --only id]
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


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _plinth(b, s, key="steel_dark"):
    b.box(0, 0, 0.15, s, s, 0.3, key)


# --------------------------------------------------------------------------
# Rail Gun — charge-tell hitscan sniper. Long barrel + emissive ice rails.
# --------------------------------------------------------------------------
def build_railgun(b, lvl):
    _plinth(b, 1.6 + 0.1 * lvl)
    if lvl == 1:
        b.box(0, 0, 0.62, 0.95, 0.95, 0.64, "steel")                # turret base
        b.box(0, 0, 1.06, 0.70, 0.70, 0.24, "steel_dark")            # turret cap
        b.box(0, -0.70, 0.78, 0.16, 2.00, 0.16, "steel_dark")        # barrel
        for cx in (-0.11, 0.11):                                     # charge rails
            b.box(cx, -0.65, 0.78, 0.04, 1.80, 0.06, "ice", 1.4)
        b.box(0, -1.76, 0.78, 0.22, 0.12, 0.22, "steel")             # muzzle
        b.box(0, 0.45, 0.85, 0.40, 0.30, 0.40, "steel_dark")         # charge cell
        b.box(0, 0.62, 0.85, 0.12, 0.06, 0.12, "ice", 1.6)           # cell tip
    elif lvl == 2:
        b.box(0, 0, 0.70, 1.05, 1.05, 0.80, "steel")
        b.box(0, 0, 1.24, 0.80, 0.80, 0.28, "steel_dark")
        b.box(0, -0.75, 0.85, 0.18, 2.20, 0.18, "steel_dark")        # barrel
        for cx in (-0.12, 0.12):
            b.box(cx, -0.70, 0.85, 0.04, 2.00, 0.06, "ice", 1.5)
        for cx in (-0.58, 0.58):                                     # side capacitors
            b.box(cx, 0.10, 0.95, 0.28, 0.50, 0.50, "steel_dark")
            b.box(cx, -0.17, 0.95, 0.14, 0.06, 0.14, "ice", 1.6)
        b.box(0, -1.92, 0.85, 0.26, 0.14, 0.26, "steel")             # muzzle brake
        b.box(0, 0.10, 1.46, 0.16, 0.16, 0.16, "steel_dark")         # sight
    else:
        b.box(0, 0, 0.78, 1.20, 1.20, 0.96, "steel")
        for cx in (-0.78, 0.78):                                     # shoulder plates
            b.box(cx, 0.10, 1.00, 0.24, 0.70, 0.50, "steel")
        b.box(0, 0, 1.42, 0.90, 0.90, 0.32, "steel_dark")
        b.box(0, -0.75, 0.95, 0.20, 2.20, 0.20, "steel_dark")        # barrel
        for cx in (-0.14, 0.14):
            b.box(cx, -0.70, 0.95, 0.04, 2.00, 0.07, "ice", 1.6)     # rails
        for cy in (-1.35, -0.45):                                    # charge coil rings
            b.box(0, cy, 0.95, 0.36, 0.12, 0.36, "ice", 1.2)
        b.box(0, -1.92, 0.95, 0.30, 0.16, 0.30, "steel")             # muzzle brake
        b.box(0, 0.50, 1.00, 0.44, 0.34, 0.44, "steel_dark")         # charge cell
        b.box(0, 0.69, 1.00, 0.14, 0.06, 0.14, "ice", 1.8)
        b.box(0, 0.10, 1.66, 0.18, 0.18, 0.18, "steel_dark")         # sight


# --------------------------------------------------------------------------
# Fire Cannon — short-range persistent burn. Fat barrel, amber muzzle face,
# ember fuel tanks. muzzle_anchor empty delivered for the V2-H flame VFX.
# --------------------------------------------------------------------------
MUZZLE_ANCHORS = {          # Blender-space (x, y, z), just outside the muzzle face
    "tower_firecannon_l1": (0.0, -1.52, 0.80),
    "tower_firecannon_l2": (0.0, -1.71, 0.90),
    "tower_firecannon_l3": (0.0, -1.93, 1.00),
}


def build_firecannon(b, lvl):
    _plinth(b, 1.6 + 0.1 * lvl, "charcoal")
    if lvl == 1:
        b.box(0, 0, 0.75, 1.00, 1.00, 0.90, "chassis_slate")         # body
        b.box(0, -0.85, 0.80, 0.40, 1.00, 0.40, "charcoal")          # fat short barrel
        b.box(0, -1.40, 0.80, 0.50, 0.14, 0.50, "ember_deep")        # muzzle ring
        b.box(0, -1.46, 0.80, 0.28, 0.06, 0.28, "amber", 2.0)        # muzzle face (glow)
        b.box(0.70, 0.15, 0.70, 0.30, 0.60, 0.70, "ember_deep")      # fuel tank
        b.box(0.70, -0.18, 0.85, 0.10, 0.06, 0.10, "amber", 1.5)     # gauge dot
        b.box(0, 0.35, 1.30, 0.22, 0.22, 0.30, "charcoal")           # pressure stack
    elif lvl == 2:
        b.box(0, 0, 0.80, 1.10, 1.10, 1.00, "chassis_slate")
        b.box(0, -0.95, 0.90, 0.44, 1.20, 0.44, "charcoal")
        b.box(0, -1.58, 0.90, 0.56, 0.16, 0.56, "ember_deep")
        b.box(0, -1.65, 0.90, 0.32, 0.06, 0.32, "amber", 2.0)
        for cx in (-0.78, 0.78):                                     # twin tanks
            b.box(cx, 0.15, 0.80, 0.30, 0.65, 0.75, "ember_deep")
            b.box(cx, -0.20, 0.95, 0.10, 0.06, 0.10, "amber", 1.5)
        b.box(0, -1.30, 0.55, 0.14, 0.14, 0.10, "amber", 1.8)        # pilot flame pod
        b.box(0, 0.40, 1.42, 0.24, 0.24, 0.36, "charcoal")
        b.box(0, 0.40, 1.62, 0.14, 0.14, 0.08, "ember", 1.4)         # stack heat glow
    else:
        b.box(0, 0, 0.85, 1.20, 1.20, 1.10, "chassis_slate")
        b.box(0, -0.62, 0.60, 1.30, 0.16, 0.30, "steel_dark")        # stabiliser brace
        b.box(0, -1.05, 1.00, 0.48, 1.40, 0.48, "charcoal")
        b.box(0, -1.80, 1.00, 0.62, 0.18, 0.62, "ember_deep")
        b.box(0, -1.87, 1.00, 0.36, 0.06, 0.36, "amber", 2.2)
        for cx in (-0.86, 0.86):                                     # twin tanks
            b.box(cx, 0.15, 0.85, 0.32, 0.70, 0.85, "ember_deep")
            b.box(cx, -0.22, 1.00, 0.10, 0.06, 0.10, "amber", 1.5)
        b.box(0, 0.72, 0.95, 0.40, 0.34, 0.70, "ember_deep")         # rear tank
        b.box(0, -1.45, 0.68, 0.16, 0.16, 0.12, "amber", 2.0)        # pilot flame pod
        for cx in (-0.35, 0.35):                                     # pressure stacks
            b.box(cx, 0.45, 1.55, 0.20, 0.20, 0.40, "charcoal")
            b.box(cx, 0.45, 1.78, 0.12, 0.12, 0.08, "ember", 1.5)
        b.box(0, -0.62, 1.44, 1.24, 0.10, 0.10, "ember", 1.2)        # heat band


# --------------------------------------------------------------------------
# Doom Cannon — single-target anti-boss cannon. Enormous chassis + barrel.
# --------------------------------------------------------------------------
def build_doomcannon(b, lvl):
    _plinth(b, 1.7 + 0.1 * lvl, "steel_dark")
    if lvl == 1:
        b.box(0, 0, 0.85, 1.40, 1.40, 1.10, "chassis_slate")         # huge body
        b.box(0, -0.80, 0.95, 0.55, 1.30, 0.55, "charcoal")          # fat barrel
        b.box(0, -1.53, 0.95, 0.78, 0.22, 0.78, "steel_dark")        # muzzle bell
        b.box(0, -0.73, 1.05, 0.30, 0.06, 0.30, "warn_red", 1.8)     # core slit (front)
        for cx in (-0.82, 0.82):                                     # recoil struts
            b.box(cx, -0.35, 0.75, 0.22, 0.90, 0.22, "steel_dark")
        b.box(0, 0.50, 1.50, 0.30, 0.30, 0.30, "charcoal")           # breech block
    elif lvl == 2:
        b.box(0, 0, 0.90, 1.50, 1.50, 1.20, "chassis_slate")
        b.box(0, -0.88, 1.00, 0.62, 1.45, 0.62, "charcoal")
        b.box(0, -1.68, 1.00, 0.86, 0.24, 0.86, "steel_dark")        # bell
        b.box(0, -1.50, 1.00, 0.70, 0.10, 0.70, "steel_dark")        # second bell ring
        b.box(0, -0.78, 1.15, 0.34, 0.06, 0.34, "warn_red", 1.9)
        b.box(0, -0.80, 1.42, 1.54, 0.10, 0.10, "warn_red", 1.2)     # body band
        for cx in (-0.90, 0.90):                                     # ammo blocks
            b.box(cx, 0.20, 0.95, 0.30, 0.70, 0.60, "steel_dark")
        for cx in (-0.40, 0.40):                                     # exhaust stacks
            b.box(cx, 0.55, 1.75, 0.20, 0.20, 0.50, "charcoal")
            b.box(cx, 0.55, 2.02, 0.12, 0.12, 0.08, "warn_red", 1.4)
    else:
        b.box(0, 0, 0.95, 1.60, 1.60, 1.30, "chassis_slate")
        for cx in (-0.95, 0.95):                                     # armour shoulders
            b.box(cx, 0.10, 1.25, 0.30, 1.00, 0.70, "steel_dark")
        for cx in (-0.70, 0.70):                                     # stabiliser feet
            for cy in (-0.70, 0.70):
                b.box(cx, cy, 0.42, 0.26, 0.26, 0.24, "steel_dark")
        b.box(0, -0.90, 1.05, 0.70, 1.60, 0.70, "charcoal")          # enormous barrel
        b.box(0, -1.78, 1.05, 0.95, 0.26, 0.95, "steel_dark")        # huge bell
        b.box(0, -1.58, 1.05, 0.80, 0.12, 0.80, "steel_dark")
        b.box(0, -0.83, 1.25, 0.38, 0.06, 0.38, "warn_red", 2.0)     # core slit
        b.box(0, -0.85, 1.72, 1.64, 0.12, 0.12, "warn_red", 1.3)     # body band
        for cx in (-0.45, 0.45):                                     # twin exhausts
            b.box(cx, 0.60, 1.90, 0.24, 0.24, 0.60, "charcoal")
            b.box(cx, 0.60, 2.22, 0.14, 0.14, 0.10, "warn_red", 1.5)
        b.box(0, 0.55, 1.72, 0.50, 0.40, 0.30, "steel_dark")         # breech block


# --------------------------------------------------------------------------
# Dart Thrower — piercing mid-range darts. Horizontal drum magazine with
# emissive pink dart tips.
# --------------------------------------------------------------------------
def build_dartthrower(b, lvl):
    _plinth(b, 1.6 + 0.1 * lvl, "wood_dark")
    if lvl == 1:
        b.box(0, 0, 0.70, 0.70, 0.70, 0.80, "steel")                 # slim body
        b.box(0, -0.55, 0.85, 0.60, 0.50, 0.60, "steel_dark")        # dart drum
        for cx in (-0.16, 0.16):                                     # dart tips out front
            for cz in (0.72, 0.98):
                b.box(cx, -0.86, cz, 0.05, 0.18, 0.05, "pink", 1.8)
        b.box(0, -0.95, 0.85, 0.20, 0.30, 0.20, "charcoal")          # throwing arm
        b.box(0, 0.30, 1.18, 0.16, 0.16, 0.16, "steel_dark")         # rear sight
    elif lvl == 2:
        b.box(0, 0, 0.75, 0.80, 0.80, 0.90, "steel")
        b.box(0, -0.60, 0.90, 0.75, 0.60, 0.75, "steel_dark")        # bigger drum
        for cx in (-0.22, 0.0, 0.22):
            for cz in (0.72, 1.06):
                b.box(cx, -0.96, cz, 0.05, 0.20, 0.05, "pink", 1.8)
        for cx in (-0.52, 0.52):                                     # side mag strips
            b.box(cx, 0.05, 0.85, 0.16, 0.55, 0.45, "charcoal")
            b.box(cx, -0.24, 0.85, 0.10, 0.06, 0.10, "pink", 1.6)
        b.box(0, -1.05, 0.90, 0.24, 0.34, 0.24, "charcoal")          # throwing arm
        b.box(0, 0.32, 1.32, 0.18, 0.18, 0.18, "steel_dark")
    else:
        b.box(0, 0, 0.80, 0.90, 0.90, 1.00, "steel")
        b.box(0, -0.65, 0.95, 0.95, 0.70, 0.90, "steel_dark")        # big drum
        for cx in (-0.30, -0.10, 0.10, 0.30):
            b.box(cx, -1.06, 0.95, 0.05, 0.22, 0.05, "pink", 1.8)    # front tip row
        for cx in (-0.25, 0.0, 0.25):                                # top rack row
            b.box(cx, -0.65, 1.44, 0.05, 0.05, 0.16, "pink", 1.6)
        for cx in (-0.62, 0.62):                                     # side mags
            b.box(cx, 0.05, 0.90, 0.18, 0.60, 0.55, "charcoal")
            b.box(cx, -0.28, 0.90, 0.12, 0.06, 0.12, "pink", 1.6)
        for cx in (-0.18, 0.18):                                     # twin arms
            b.box(cx, -1.15, 0.95, 0.16, 0.34, 0.16, "charcoal")
        b.box(0, 0.38, 1.42, 0.22, 0.22, 0.22, "steel_dark")         # sight
        b.box(0, 0.38, 1.58, 0.10, 0.10, 0.10, "pink", 1.4)          # sight dot


BUILDERS = {
    "tower_railgun_l1": lambda b: build_railgun(b, 1),
    "tower_railgun_l2": lambda b: build_railgun(b, 2),
    "tower_railgun_l3": lambda b: build_railgun(b, 3),
    "tower_firecannon_l1": lambda b: build_firecannon(b, 1),
    "tower_firecannon_l2": lambda b: build_firecannon(b, 2),
    "tower_firecannon_l3": lambda b: build_firecannon(b, 3),
    "tower_doomcannon_l1": lambda b: build_doomcannon(b, 1),
    "tower_doomcannon_l2": lambda b: build_doomcannon(b, 2),
    "tower_doomcannon_l3": lambda b: build_doomcannon(b, 3),
    "tower_dartthrower_l1": lambda b: build_dartthrower(b, 1),
    "tower_dartthrower_l2": lambda b: build_dartthrower(b, 2),
    "tower_dartthrower_l3": lambda b: build_dartthrower(b, 3),
}


def export_glb_with_anchor(obj, anchor, path):
    """GLB export of the mesh + its muzzle_anchor empty node (V2-H contract
    for the Fire Cannon flame VFX). The empty carries no mesh, so the
    validator's tri/dim parsing is unaffected."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    if anchor is not None:
        anchor.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True,
        export_yup=True, export_animations=False, export_cameras=False,
        export_lights=False, export_apply=True, export_extras=False,
    )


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
    anchor = None
    if eid in MUZZLE_ANCHORS:
        ax, ay, az = MUZZLE_ANCHORS[eid]
        anchor = bpy.data.objects.new("muzzle_anchor", None)
        anchor.empty_display_type = "PLAIN_AXES"
        anchor.empty_display_size = 0.2
        anchor.location = (ax + x_offset, ay, az)
        bpy.context.scene.collection.objects.link(anchor)
    if x_offset:
        obj.location.x = x_offset
        bpy.context.view_layer.update()
    return obj, tris, dims, anchor


def main(argv):
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    only = None
    if "--only" in args:
        only = {a for a in args[args.index("--only") + 1:] if not a.startswith("--")}

    scene = bpy.context.scene
    ents = {e["id"]: e for e in all_entities()}
    order = [e["id"] for e in all_entities() if e["batch"] == "B4"]

    # ---- pass 1: deliverables
    results = {}
    timings = {}
    heights = {}
    for eid in order:
        if only is not None and eid not in only:
            continue
        ent = ents[eid]
        t0 = time.perf_counter()
        clear_scene(scene)
        obj, tris, dims, anchor = build_entity(eid)
        check_caps(eid, ent["class"], tris, dims, CAPS[ent["class"]])
        heights[eid] = dims[2]
        glb = os.path.join(MODELS, eid + ".glb")
        export_glb_with_anchor(obj, anchor, glb)
        # GLB exports Y-up: file-space dims are (x, z, y) of Blender space.
        results[eid] = {"tris": tris,
                        "dims_m": [dims[0], dims[2], dims[1]],
                        "sha256": sha256_file(glb)}
        if anchor is not None:
            results[eid]["muzzle_anchor"] = list(MUZZLE_ANCHORS[eid])
        print("BUILT %-26s tris=%-5d dims_blender=%s dims_glb=%s%s"
              % (eid, tris, dims, tuple(results[eid]["dims_m"]),
                 "  +muzzle_anchor" if anchor is not None else ""), flush=True)
        ra = os.path.join(RENDERS, eid + "_a.png")
        rb = os.path.join(RENDERS, eid + "_b.png")
        render_pair(scene, eid, dims, ra, rb, RENDERS)
        print("  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb)), flush=True)
        timings[eid] = round(time.perf_counter() - t0, 2)

    # ---- height law (§4.9): L1 < L2 < L3 per family (Blender-space z)
    fams = {}
    for eid, h in heights.items():
        fams.setdefault(eid.rsplit("_l", 1)[0], {})[int(eid.rsplit("_l", 1)[1])] = h
    for fam, lv in sorted(fams.items()):
        if len(lv) == 3:
            hs = [lv[1], lv[2], lv[3]]
            assert hs[0] < hs[1] < hs[2], \
                "height law violated for %s: %s" % (fam, hs)
            print("HEIGHT LAW %s: %.2f < %.2f < %.2f  OK" % (fam, *hs), flush=True)

    # ---- manifest: append missing B4 (ready) + B5 (pending skeleton) rows,
    # populate the built B4 rows in place. B0-B3 rows untouched.
    with open(MANIFEST) as f:
        man = json.load(f)
    have = {r["id"] for r in man["entities"]}
    added = 0
    for e in all_entities():
        if e["batch"] in ("B4", "B5") and e["id"] not in have:
            man["entities"].append(dict(e))
            added += 1
    n = 0
    for row in man["entities"]:
        r = results.get(row["id"])
        if row.get("batch") != "B4" or r is None:
            continue
        row.update({
            "status": "ready", "tris": r["tris"], "dims_m": r["dims_m"],
            "sha256": r["sha256"],
            "renders": ["%s_a.png" % row["id"], "%s_b.png" % row["id"]],
            "owner_review": False,
        })
        n += 1
    man["spec"] = "SPEC.html v2.0 §4.3/§4.10 (D41, D54)"
    tmp = MANIFEST + ".tmp"
    with open(tmp, "w") as f:
        json.dump(man, f, indent=2)
        f.write("\n")
    os.replace(tmp, MANIFEST)
    print("MANIFEST: +%d skeleton rows (B4 ready + B5 pending), %d B4 row(s) populated, "
          "%d/%d ready overall"
          % (added, n, sum(1 for r in man["entities"] if r["status"] == "ready"),
             len(man["entities"])), flush=True)

    # ---- pass 2: master blend (review aid; not rendered)
    clear_scene(scene)
    for i, eid in enumerate(order):
        build_entity(eid, x_offset=(i - (len(order) - 1) / 2.0) * 6.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDS, "b4_all.blend"))
    print("blend saved: assets/blends/b4_all.blend", flush=True)

    report = {"built": results, "timings_s": timings, "heights_blender": heights,
              "rows_populated": n, "skeleton_added": added,
              "when": str(datetime.datetime.now())}
    with open("/home/neo/.hermes/profiles/blender/cache/scratch/b4_build_report.json", "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)