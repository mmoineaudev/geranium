#!/usr/bin/env python3
"""build_b5.py — GERANIUM B5 assets: v2 scatter flowers + lanterns.

SPEC v2.0 (commit 2c09283):
  D44 — new flower models replace the retired grass tufts as the island's
        ground-cover accent (~1 per 80 dry non-path land tiles, owner
        taste-gated). The 3 B3 glow flowers KEEP the 1/1 200 night-light
        role and are untouched by this batch. The 4 new kinds are NON-glow
        (plain materials) — the D35 emissive-only scatter law (zero lights)
        stands. Scale jitter 0.85–1.15 like the B2 kit is applied in the
        game's scatter code (V2-K); the field evidence render reproduces it.
  D46 — lanterns replace the retired D35 campfires: lines flanking the
        corridor + the cottage yard. Emissive-only law stands: the lantern
        glass + halo are EMISSIVE MATERIALS (halo authored as geometry — a
        ring of small emissive boxes — because §2.2/§4.9 forbid texture
        maps, so the "halo decal" of D46 becomes halo geometry). Zero Light
        objects. Night renders prove emissive readability (B3 precedent,
        recorded in the separate `night_render` manifest field).

Class "prop" for all 6 rows → §4.10 props cap 600 tris / 6.0 m, enforced
BEFORE export (a violating artifact is never emitted).

Mirrors build_b3.py's harness exactly:
  vox_build.Builder boxes -> join -> bake -> cap check -> GLB ->
  render pair (Cycles CPU 800x600, _a = 3/4, _b = front) -> in-place B5
  row population of assets/MANIFEST.json. owner_review is never touched
  (D19 — only the owner's ruling on this card flips it).

Extra evidence renders (NOT in the manifest `renders` field):
  assets/renders/b5_flower_field.png     — field arrangement of the 4 new
      kinds + the existing B2 prop_flower, scatter jitter 0.85–1.15.
  assets/reviews/B5_campfire_retirement.png — night montage: retired B3
      campfire vs the new corridor lantern + yard lantern.
Both are rendered raw (labels are added by label_b5_evidence.py, system
python3 + PIL, because Blender's bundled python has no PIL) with anchor
pixel coordinates written to a scratch sidecar JSON.

Run: blender -b --factory-startup -P assets/tools/build_b5.py [-- --only id]
Deterministic: fixed box specs + seeded RNG for the evidence scatter.
Idempotent (rows re-blessed).
"""
import bpy
import datetime
import hashlib
import json
import math
import os
import random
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

# Lanterns are the emissive entities of this batch → night-render proof.
NIGHT_IDS = {"prop_lantern", "prop_lantern_yard"}

# Evidence-render species groups (order = label order in the field sheet).
FIELD_SPECIES = ["prop_flower_daisy", "prop_flower_tulip", "prop_flower_clover",
                 "prop_flower_allium", "prop_flower"]


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------
# D44 flowers — NON-glow, plain materials, distinct silhouettes at a glance.
# Each stays far under the props cap (600 tris = 50 boxes).
# --------------------------------------------------------------------------
def prop_flower_daisy(b):
    """Wide-disc silhouette: flat 8-petal star bloom, white petals, amber
    centre — the lowest, widest flower of the set."""
    b.box(0, 0, 0.16, 0.06, 0.06, 0.32, "leaf_green")               # stem
    b.box(0.14, 0, 0.13, 0.20, 0.08, 0.04, "grass", rot=(0, -20, 15))    # leaf R
    b.box(-0.13, 0.03, 0.20, 0.18, 0.08, 0.04, "grass", rot=(0, 20, -25))  # leaf L
    for i in range(8):
        a = math.radians(45.0 * i)
        b.box(math.cos(a) * 0.15, math.sin(a) * 0.15, 0.34,
              0.17, 0.10, 0.05, "white", rot=(0, 0, math.degrees(a)))  # petals
    b.box(0, 0, 0.36, 0.11, 0.11, 0.08, "amber")                     # centre


def prop_flower_tulip(b):
    """Vertical silhouette: 4 upright petals tilted inward into a cup,
    geranium pink + amber pip — the classic tulip read."""
    b.box(0, 0, 0.21, 0.07, 0.07, 0.42, "leaf_green")               # stem
    b.box(0.15, 0, 0.16, 0.24, 0.09, 0.05, "grass", rot=(0, -30, 10))    # leaf R
    b.box(-0.14, 0.04, 0.24, 0.22, 0.09, 0.05, "grass", rot=(0, 30, -15))  # leaf L
    for i in range(4):
        a = math.radians(90.0 * i + 45)
        # tilt inward: +ry leans the top toward +X, rz then aims it at the
        # azimuth; +180 flips the lean toward the centre (cup, not star).
        b.box(math.cos(a) * 0.075, math.sin(a) * 0.075, 0.50,
              0.13, 0.13, 0.28, "pink", rot=(0, 12, math.degrees(a) + 180))
    b.box(0, 0, 0.56, 0.08, 0.08, 0.12, "amber")                    # pip


def prop_flower_clover(b):
    """Low-cover silhouette (the literal grass-tuft replacement): three
    ground-hugging trefoil pads + a cream blossom cluster."""
    for pad in range(3):
        pa = math.radians(120.0 * pad + 30)
        cx, cy = math.cos(pa) * 0.13, math.sin(pa) * 0.13
        for lobe in range(3):
            la = math.radians(120.0 * lobe + 90 + pad * 40)
            b.box(cx + math.cos(la) * 0.055, cy + math.sin(la) * 0.055, 0.035,
                  0.09, 0.09, 0.05, "grass" if lobe != 1 else "leaf_green",
                  rot=(0, 0, math.degrees(la)))
    blossoms = ((0.0, 0.02, 0.13), (0.07, -0.04, 0.10), (-0.06, -0.05, 0.11),
                (0.01, 0.09, 0.10))
    for bx, by, bz in blossoms:
        b.box(bx, by, bz, 0.08, 0.08, 0.10, "cream")                # cluster
    b.box(0, 0, 0.19, 0.05, 0.05, 0.05, "amber")                    # top pip


def prop_flower_allium(b):
    """Tall thin stem + pom-pom head (cream core, white satellites) — the
    tallest of the four, a vertical accent in the scatter."""
    b.box(0, 0, 0.36, 0.05, 0.05, 0.72, "leaf_green")               # stem
    b.box(0.13, 0, 0.10, 0.22, 0.07, 0.04, "grass", rot=(0, -35, 20))    # leaf R
    b.box(-0.12, 0.04, 0.16, 0.20, 0.07, 0.04, "grass", rot=(0, 35, -20))  # leaf L
    b.box(0, 0, 0.78, 0.17, 0.17, 0.17, "cream")                    # pom core
    sat_z = (0.06, -0.05, 0.10, -0.08, 0.02, 0.12, -0.02, 0.06)
    for i in range(8):
        a = math.radians(45.0 * i)
        b.box(math.cos(a) * 0.13, math.sin(a) * 0.13, 0.78 + sat_z[i],
              0.07, 0.07, 0.07, "white")                            # satellites


# --------------------------------------------------------------------------
# D46 lanterns — replace the retired campfires. Emissive amber glass +
# emissive halo GEOMETRY (no texture maps, zero Light objects). Corridor
# standard ~2.3 m; cottage-yard short variant ~1.5 m.
# --------------------------------------------------------------------------
def _halo_ring(b, eid, z, radius, box_xy, box_z, n, strength=2.5):
    for i in range(n):
        a = math.radians(360.0 / n * i)
        b.box(math.cos(a) * radius, math.sin(a) * radius, z,
              box_xy, box_xy, box_z, "amber", strength,
              rot=(0, 0, math.degrees(a)))


def prop_lantern(b):
    """Corridor standard: stone base + steel-dark post + EMISSIVE amber
    glass + emissive halo ring + cap/finial. ~2.35 m tall."""
    b.box(0, 0, 0.05, 0.72, 0.72, 0.10, "rock")                     # base slab
    b.box(0, 0, 0.16, 0.50, 0.50, 0.12, "rock_dark")                # base step
    b.box(0, 0, 0.42, 0.30, 0.30, 0.40, "steel_dark")               # plinth
    b.box(0, 0, 1.07, 0.16, 0.16, 0.90, "steel_dark")               # post
    b.box(0, 0, 1.55, 0.36, 0.36, 0.06, "steel")                    # collar
    b.box(0, 0, 1.82, 0.44, 0.44, 0.48, "amber", 3.0)               # glass
    _halo_ring(b, "prop_lantern", 1.82, 0.42, 0.12, 0.22, 8)        # halo ring
    b.box(0, 0, 2.10, 0.58, 0.58, 0.08, "steel_dark")               # cap
    b.box(0, 0, 2.18, 0.32, 0.32, 0.08, "steel_dark")               # cap top
    b.box(0, 0, 2.28, 0.08, 0.08, 0.14, "steel")                    # finial


def prop_lantern_yard(b):
    """Cottage-yard short variant: wood post + smaller emissive glass +
    halo ring + wood cap. ~1.5 m — yard-ring variety per D46."""
    b.box(0, 0, 0.05, 0.52, 0.52, 0.10, "rock")                     # base
    b.box(0, 0, 0.53, 0.14, 0.14, 0.76, "wood")                     # post
    b.box(0, 0, 0.94, 0.22, 0.22, 0.06, "wood_dark")                # post cap
    b.box(0, 0, 1.15, 0.32, 0.32, 0.36, "amber", 3.0)               # glass
    _halo_ring(b, "prop_lantern_yard", 1.15, 0.30, 0.09, 0.16, 6)   # halo ring
    b.box(0, 0, 1.37, 0.42, 0.42, 0.07, "wood_dark")                # cap
    b.box(0, 0, 1.45, 0.07, 0.07, 0.09, "wood")                     # finial


BUILDERS = {
    "prop_flower_daisy": prop_flower_daisy,
    "prop_flower_tulip": prop_flower_tulip,
    "prop_flower_clover": prop_flower_clover,
    "prop_flower_allium": prop_flower_allium,
    "prop_lantern": prop_lantern,
    "prop_lantern_yard": prop_lantern_yard,
}


# --------------------------------------------------------------------------
# Shared scene helpers (B3 pattern).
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
    lo = Vector((co.min(axis=0) - 0).tolist())
    hi = Vector((co.max(axis=0)).tolist())
    # transform corners cheaply: object may carry location/scale (evidence)
    pts = [mw @ Vector((x, y, z))
           for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)]
    l = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    h = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return l, h


def fit_cam(scene, center, radius, direction, cam, res_x, res_y):
    """_fit_camera with the true render aspect (B3's hardcodes 4:3)."""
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


def day_render_setup(scene, res_x=1600, res_y=900):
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


def night_render_setup(scene, res_x=1600, res_y=700):
    """B3 night pattern: near-black world + faint moon sun — ONLY emissive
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
# Evidence render 1: flower field arrangement (D44 scatter preview).
# 5 species x 5 instances, seeded scatter, scale jitter 0.85–1.15 (the
# committed game-side law), on a grass field with a road strip for context.
# Raw render + anchor sidecar; label_b5_evidence.py draws the labels.
# --------------------------------------------------------------------------
def render_flower_field(scene, order):
    clear_scene(scene)
    if os.environ.get("B5_DEBUG_SCENE"):
        print("DBG after clear_scene: %d objects: %s"
              % (len(scene.objects), sorted(o.name for o in scene.objects)), flush=True)
    rng = random.Random(20261215)          # seeded: deterministic scatter
    res_x, res_y = 1600, 900

    # ground + road strip (render context only — not an exported asset)
    g = Builder("_field_ground")
    g.box(0, 0, -0.03, 17.0, 11.0, 0.06, "grass")
    g.box(0, 3.4, 0.005, 17.0, 2.0, 0.02, "road")
    g.box(-3.0, -2.0, 0.005, 3.0, 1.6, 0.02, "sand")
    ground, _, _ = g.finish()

    # the existing B2 prop_flower, imported from its committed GLB (the
    # owner-approved reference bloom the new kinds scatter alongside).
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, "prop_flower.glb"))
    if os.environ.get("B5_DEBUG_SCENE"):
        print("DBG after gltf import: %d objects: %s"
              % (len(scene.objects), sorted(o.name for o in scene.objects)), flush=True)
    legacy = [o for o in scene.objects if o.name.startswith("prop_flower")]

    species_obj = {}
    for eid in FIELD_SPECIES:             # the 4 new kinds only (prop_flower
        if eid == "prop_flower":          # comes from the GLB import above;
            continue                      # lanterns must NOT enter the field)
        obj, _, _ = build_entity(eid)
        species_obj[eid] = obj
    species_obj["prop_flower"] = legacy[0] if legacy else None

    anchors = {}
    head_z = {"prop_flower_daisy": 0.40, "prop_flower_tulip": 0.62,
              "prop_flower_clover": 0.24, "prop_flower_allium": 0.90,
              "prop_flower": 0.75}
    for si, eid in enumerate(FIELD_SPECIES):
        proto = species_obj[eid]
        if proto is None:
            continue
        pts = []
        for k in range(5):
            # instance copy (shared mesh data, own transform) — one object
            # per scatter slot, like the game's InstancedMesh placement.
            obj = proto.copy()
            scene.collection.objects.link(obj)
            # row-major band per species, jittered; avoid the road strip
            x = -6.4 + si * 3.2 + rng.uniform(-1.1, 1.1)
            y = -3.6 + (k % 3) * 1.9 + rng.uniform(-0.5, 0.5)
            s = rng.uniform(0.85, 1.15)    # committed scatter jitter law
            obj.location = (x, y, 0)
            obj.scale = (s, s, s)
            obj.rotation_euler = (0, 0, rng.uniform(0, 2 * math.pi))
            pts.append((x, y, head_z[eid] * s))
        anchors[eid] = pts
        # the prototype object itself sits at the origin (frame centre) —
        # hide it so only the scattered copies render.
        proto.hide_render = True
    bpy.context.view_layer.update()

    sun = day_render_setup(scene, res_x, res_y)
    if os.environ.get("B5_DEBUG_SCENE"):
        for ob in scene.objects:
            print("SCENE_OBJ %-28s loc=(%.2f,%.2f,%.2f) scale=(%.2f,%.2f,%.2f) hide=%s"
                  % (ob.name, ob.location.x, ob.location.y, ob.location.z,
                     ob.scale.x, ob.scale.y, ob.scale.z, ob.hide_render),
                  flush=True)
    cam_d = bpy.data.cameras.new("cam")
    cam_d.lens = 50
    cam = bpy.data.objects.new("cam", cam_d)
    scene.collection.objects.link(cam)
    tgt = fit_cam(scene, (0, -0.8, 0.3), 4.6, (0.42, -0.88, 0.52), cam, res_x, res_y)
    raw = os.path.join(SCRATCH, "b5_field_raw.png")
    _render_to(scene, raw, SCRATCH)

    # label anchors: mean of each species' instance heads -> pixel
    label_anchors = {}
    for eid, pts in anchors.items():
        mx = sum(p[0] for p in pts) / len(pts)
        my = sum(p[1] for p in pts) / len(pts)
        mz = sum(p[2] for p in pts) / len(pts)
        label_anchors[eid] = project(scene, cam, (mx, my, mz), res_x, res_y)
    with open(os.path.join(SCRATCH, "b5_field_anchors.json"), "w") as f:
        json.dump({"res": [res_x, res_y], "anchors": label_anchors}, f, indent=1)

    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(tgt, do_unlink=True)
    bpy.data.cameras.remove(cam_d)
    bpy.data.objects.remove(sun, do_unlink=True)
    return raw


# --------------------------------------------------------------------------
# Evidence render 2: campfire-retirement montage (D46). The retired B3
# campfire (its committed GLB) beside the two new lantern GLBs, at night —
# the emissive replacement reads against the near-black world.
# --------------------------------------------------------------------------
def render_campfire_retirement(scene, order):
    clear_scene(scene)
    res_x, res_y = 1600, 700

    g = Builder("_montage_ground")
    g.box(0, 0, -0.03, 12.0, 4.0, 0.06, "grass")
    g.finish()

    slots = {"prop_campfire": -3.2, "prop_lantern": 0.0, "prop_lantern_yard": 2.8}
    imported = []
    for eid, x in slots.items():
        path = os.path.join(MODELS, eid + ".glb")
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        new = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
        for o in new:
            o.location.x += x
        imported.extend(new)
    bpy.context.view_layer.update()

    moon = night_render_setup(scene, res_x, res_y)
    cam_d = bpy.data.cameras.new("cam")
    cam_d.lens = 50
    cam = bpy.data.objects.new("cam", cam_d)
    scene.collection.objects.link(cam)
    tgt = fit_cam(scene, (0, 0, 1.0), 2.7, (0.30, -0.92, 0.30), cam, res_x, res_y)
    raw = os.path.join(SCRATCH, "b5_montage_raw.png")
    _render_to(scene, raw, SCRATCH)

    label_anchors = {
        "prop_campfire": project(scene, cam, (-3.2, 0, 1.6), res_x, res_y),
        "prop_lantern": project(scene, cam, (0.0, 0, 2.45), res_x, res_y),
        "prop_lantern_yard": project(scene, cam, (2.8, 0, 1.6), res_x, res_y),
    }
    with open(os.path.join(SCRATCH, "b5_montage_anchors.json"), "w") as f:
        json.dump({"res": [res_x, res_y], "anchors": label_anchors}, f, indent=1)

    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(tgt, do_unlink=True)
    bpy.data.cameras.remove(cam_d)
    bpy.data.objects.remove(moon, do_unlink=True)
    return raw


# --------------------------------------------------------------------------
def main(argv):
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    only = None
    if "--only" in args:
        only = {a for a in args[args.index("--only") + 1:] if not a.startswith("--")}

    scene = bpy.context.scene
    ents = {e["id"]: e for e in all_entities()}
    order = [e["id"] for e in all_entities() if e["batch"] == "B5"]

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
            # B3 night pattern inline (same world/moon/camera convention).
            clear_scene(scene)
            build_entity(eid)
            from mathutils import Vector
            import numpy as np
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

    # ---- manifest: populate the B5 skeleton rows in place. Every other
    # batch's rows are untouched; owner_review is never set here (D19).
    with open(MANIFEST) as f:
        man = json.load(f)
    have = {r["id"] for r in man["entities"]}
    added = 0
    for e in all_entities():
        if e["batch"] == "B5" and e["id"] not in have:
            man["entities"].append(dict(e))
            added += 1
    n = 0
    for row in man["entities"]:
        r = results.get(row["id"])
        if row.get("batch") != "B5" or r is None:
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
    print("MANIFEST: +%d skeleton rows, %d B5 row(s) populated, %d/%d ready overall"
          % (added, n, sum(1 for r in man["entities"] if r["status"] == "ready"),
             len(man["entities"])), flush=True)

    # ---- evidence renders (only when the full batch ran). Raw frames stay
    # in scratch; the labeler writes the final PNGs into the repo tree.
    field_png = montage_png = None
    if only is None:
        t0 = time.perf_counter()
        field_png = render_flower_field(scene, order)
        print("FIELD render: %s (%.1fs)" % (field_png, time.perf_counter() - t0),
              flush=True)
        t0 = time.perf_counter()
        montage_png = render_campfire_retirement(scene, order)
        print("MONTAGE render: %s (%.1fs)" % (montage_png, time.perf_counter() - t0),
              flush=True)

    # ---- pass 3: master blend — rebuild every B5 entity laid out in a row
    # (review aid only; nothing is rendered here).
    clear_scene(scene)
    for i, eid in enumerate(order):
        build_entity(eid, x_offset=(i - (len(order) - 1) / 2.0) * 4.0)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDS, "b5_all.blend"))
    print("blend saved: assets/blends/b5_all.blend", flush=True)

    report = {"built": results, "timings_s": timings,
              "rows_populated": n, "skeleton_added": added,
              "field_raw": field_png, "montage_raw": montage_png,
              "when": str(datetime.datetime.now())}
    with open(os.path.join(SCRATCH, "b5_build_report.json"), "w") as f:
        json.dump(report, f, indent=2)


if __name__ == "__main__":
    main(sys.argv)