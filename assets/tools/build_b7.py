#!/usr/bin/env python3
"""build_b7.py — GERANIUM B7: the D64 PICKAXE viewmodel (sixth weapon slot).

Mirrors the B2 harness exactly (vox_build.Builder boxes -> join -> bake ->
cap check BEFORE export -> GLB -> render pair (Cycles CPU, 800x600) ->
in-place MANIFEST row population). `owner_review` is never touched here
(D19: only an owner ruling flips it).

SPEC: D64 (V3-D) — "player should have a pickaxe as additional weapon". A
TOOL, not a firearm: the silhouette is a wooden haft with a steel pick head
(a spike forward, an adze blade to the side) and the §4.9 amber grip ring.
Authored muzzle-toward-Blender-−Y like every B2 viewmodel, so the D33 grip
axis lands on glTF +Z and G5 [9] measures all six weapons.

Cap: viewmodel class — <= 1200 tris / <= 0.6 m max dim (§4.10).

Run: blender -b --factory-startup --python assets/tools/build_b7.py
Deterministic (fixed box specs, no randomness). Idempotent (row re-blessed).
"""
import datetime
import hashlib
import json
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from vox_build import Builder, check_caps, export_glb, render_pair  # noqa: E402
from geranium_registry import CAPS, all_entities  # noqa: E402

ASSETS = os.path.dirname(HERE)
MODELS = os.path.join(ASSETS, "models")
RENDERS = os.path.join(ASSETS, "renders")
BLENDS = os.path.join(ASSETS, "blends")
MANIFEST = os.path.join(ASSETS, "MANIFEST.json")

GLOW = 2.0  # emissive strength, small accents (the B2 convention)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def clear_scene(scene):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)
    for m in list(bpy.data.materials):
        if m.users == 0:
            bpy.data.materials.remove(m)


def viewmodel_pickaxe(b, x_offset=0.0):
    """Pickaxe: haft along Y (grip +Y, head −Y per the B2 muzzle convention).

    Reads at a glance as a tool next to the five guns: wood haft, dark steel
    yoke, a forward pick spike, a side adze blade, a charcoal counterweight,
    and the amber §4.9 accent ring at the grip.
    """
    x = x_offset
    b.box(x, 0.16, 0.0, 0.046, 0.26, 0.046, "wood_dark")     # haft, grip end
    b.box(x, -0.02, 0.0, 0.034, 0.16, 0.046, "wood")         # haft, fore
    b.box(x, 0.10, 0.0, 0.050, 0.016, 0.050, "amber")        # grip ring (§4.9)
    b.box(x, -0.105, 0.0, 0.058, 0.075, 0.052, "steel_dark")  # head yoke
    b.box(x, -0.165, 0.0, 0.030, 0.085, 0.030, "steel")      # pick spike
    b.box(x, -0.207, 0.0, 0.018, 0.028, 0.018, "steel")      # pick tip
    b.box(x + 0.062, -0.105, 0.0, 0.095, 0.024, 0.022, "steel")        # adze blade
    b.box(x - 0.052, -0.105, 0.0, 0.062, 0.032, 0.032, "chassis_black")  # counterweight
    b.box(x, -0.075, 0.030, 0.016, 0.020, 0.014, "amber", GLOW)  # sight dot


def main(argv):
    scene = bpy.context.scene
    ents = {e["id"]: e for e in all_entities()}
    eid = "viewmodel_pickaxe"
    ent = ents[eid]
    os.makedirs(RENDERS, exist_ok=True)

    clear_scene(scene)
    b = Builder(eid)
    viewmodel_pickaxe(b)
    obj, tris, dims = b.finish()
    check_caps(eid, ent["class"], tris, dims, CAPS[ent["class"]])
    glb = os.path.join(MODELS, eid + ".glb")
    export_glb(obj, glb)
    # GLB exports Y-up: file-space dims are (x, z, y) of Blender space.
    dims_glb = [dims[0], dims[2], dims[1]]
    sha = sha256_file(glb)
    print("BUILT %-22s tris=%-4d dims_blender=%s dims_glb=%s"
          % (eid, tris, dims, tuple(dims_glb)), flush=True)
    ra = os.path.join(RENDERS, eid + "_a.png")
    rb = os.path.join(RENDERS, eid + "_b.png")
    render_pair(scene, eid, dims, ra, rb, RENDERS)
    print("  renders: %s %s" % (os.path.basename(ra), os.path.basename(rb)), flush=True)

    with open(MANIFEST) as f:
        man = json.load(f)
    n = 0
    for row in man["entities"]:
        if row["id"] != eid:
            continue
        row.update({
            "status": "ready",
            "tris": tris,
            "dims_m": dims_glb,
            "sha256": sha,
            "renders": ["%s_a.png" % eid, "%s_b.png" % eid],
        })
        n += 1
    tmp = MANIFEST + ".tmp"
    with open(tmp, "w") as f:
        json.dump(man, f, indent=2)
        f.write("\n")
    os.replace(tmp, MANIFEST)
    print("MANIFEST: %d row(s) updated for %s (owner_review untouched — D19)" % (n, eid), flush=True)

    report = {"built": {eid: {"tris": tris, "dims_m": dims_glb, "sha256": sha}},
              "when": str(datetime.datetime.now()), "rows_populated": n}
    out = "/home/neo/.hermes/profiles/blender/cache/scratch/b7_build_report.json"
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)
