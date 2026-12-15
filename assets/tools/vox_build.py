"""vox_build.py — bpy helpers for GERANIUM voxel assets (Blender 5.3).

Voxel style per SPEC §4.9: flat-shaded boxes, material colours only, no
texture maps. Every entity is built as axis-aligned boxes, joined into one
mesh, world transforms baked into vertices (so the GLB node is identity and
dims measured here == dims in the file), measured against caps, and only
then exported. Caps are enforced BEFORE the export call: a violating
artifact is never emitted (author-side validation, §2.2 / §4.10).
"""
import math
import os

import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------- palette
# §4.9 law palette + saturated family extras. Hex = sRGB.
PALETTE = {
    "grass":       "#7ddf64",
    "road":        "#c89b6a",
    "rock":        "#9aa7b8",
    "rock_dark":   "#6e7a8a",
    "sand":        "#e8d8a0",
    "water":       "#5cc8ff",
    "pink":        "#ff4fa3",   # geranium accent
    "amber":       "#ffb347",   # amber-light accent
    "wood":        "#a5652f",
    "wood_dark":   "#7a4a26",
    "steel":       "#8fa3b8",
    "steel_dark":  "#4a5361",
    "ice":         "#a8e6ff",
    "white":       "#f4fbff",
    "cream":       "#f7ead0",
    "violet":      "#9a5fe0",
    "violet_dark": "#5f3a96",
    "ember":       "#ff7a3c",
    "ember_deep":  "#e05a2b",
    "cave":        "#2a2e36",
    "glass":       "#bfeaff",
    "charcoal":    "#55504e",
    # §4.9 enemy readability law: dark chassis + warning-hue emissive trims
    # (red/orange/violet family; never terrain-adjacent hues). Added for B1.
    "chassis_black": "#191c22",
    "chassis_dark":  "#262a33",
    "chassis_slate": "#3a4150",
    "chassis_umber": "#3d3226",
    "chassis_plum":  "#3a2440",
    "chassis_green": "#2f4a2c",
    "leaf_green":    "#3f6b3a",
    "petal_light":   "#ff77bb",
    "warn_red":      "#ff3b30",
    "warn_orange":   "#ff8a1e",
    "warn_violet":   "#b026ff",
    "warn_crimson":  "#ff2d55",
    "warn_magenta":  "#e14dff",
    "warn_ice":      "#6fe3ff",
    # B2 additions: bright prop/pickup palette (§4.9 material colours only).
    "gold":          "#ffd23f",
    "gold_dark":     "#c9932a",
    # B6 additions (D69, 2026-12-15): evil monster factory — dark industrial
    # palette + lava-glow accents for the D45 spawn-zone dressing. Dark
    # chassis per the D69 owner finding; the lava/amber emissive accents stay
    # in the §4.9 warning-hue orange family.
    "iron_dark":     "#23262e",
    "iron_mid":      "#3d4350",
    "iron_rust":     "#6e4632",
    "brick_dark":    "#4a2e26",
    "stone_dark":    "#33363e",
    "soot":          "#1c1e24",
    "slag":          "#2a2624",
    "lava":          "#ff6a1e",
}


def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(_srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4))


# ---------------------------------------------------------------- builder
class Builder:
    """Collects axis-aligned boxes, joins to one mesh, measures, exports."""

    def __init__(self, entity_id):
        self.entity_id = entity_id
        self.mats = {}
        self.objs = []

    def mat(self, key, emissive=0.0):
        """Material by palette key (or raw hex); emissive strength 0 = plain."""
        name = "%s_%s%s" % (self.entity_id, key, "_e" if emissive else "")
        if name in self.mats:
            return self.mats[name]
        hexv = PALETTE.get(key, key) if not key.startswith("#") else key
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        rgb = hex_rgb(hexv)
        b.inputs["Base Color"].default_value = (*rgb, 1.0)
        b.inputs["Roughness"].default_value = 0.85
        b.inputs["Metallic"].default_value = 0.0
        if emissive:
            b.inputs["Emission Color"].default_value = (*rgb, 1.0)
            b.inputs["Emission Strength"].default_value = emissive
        self.mats[name] = m
        return m

    def box(self, x, y, z, sx, sy, sz, matkey, emissive=0.0, rot=(0.0, 0.0, 0.0)):
        """Voxel box: centre (x,y,z), full size (sx,sy,sz) in metres.
        rot = (rx,ry,rz) degrees, applied after scale (T@R@S order) — added
        for B1 (moth wings, geranium petals, drill arms, ...)."""
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(x, y, z))
        o = bpy.context.active_object
        o.scale = (sx, sy, sz)
        if any(rot):
            o.rotation_euler = tuple(math.radians(a) for a in rot)
        o.data.materials.append(self.mat(matkey, emissive))
        self.objs.append(o)
        return o

    def column(self, x, y, z0, z1, sx, sy, matkey, emissive=0.0, step=0.5):
        """Stacked-box column from z0 to z1 (voxel staircase feel)."""
        z = z0
        i = 0
        while z < z1 - 1e-6:
            h = min(step, z1 - z)
            shrink = 0.0 if i % 2 == 0 else 0.06
            self.box(x, y, z + h / 2, sx - shrink, sy - shrink, h, matkey, emissive)
            z += h
            i += 1

    # -- finish ------------------------------------------------------------
    def measure(self):
        """(tris, dims) of the joined mesh in world space. Must be called
        after join+bake, when the object sits at identity transform."""
        import numpy as np
        o = self.objs[0]
        me = o.data
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        n = len(me.vertices)
        co = np.empty(n * 3, dtype=np.float64)
        me.vertices.foreach_get("co", co)
        co = co.reshape(n, 3)
        mn = co.min(axis=0)
        mx = co.max(axis=0)
        dims = tuple(mx - mn)
        return tris, tuple(round(float(d), 3) for d in dims)

    def finish(self):
        """Join all boxes into one mesh, bake transforms, name it.
        Returns (obj, tris, dims)."""
        bpy.ops.object.select_all(action="DESELECT")
        for o in self.objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = self.objs[0]
        bpy.ops.object.join()
        o = bpy.context.active_object
        o.name = self.entity_id
        o.data.name = self.entity_id
        # bake world transform into vertices -> identity node in GLB
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Identity(4)
        bpy.context.view_layer.update()
        tris, dims = self.measure()
        return o, tris, dims

    def clear(self):
        for o in list(bpy.data.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        for me in list(bpy.data.meshes):
            if me.users == 0:
                bpy.data.meshes.remove(me)
        for m in list(bpy.data.materials):
            if m.users == 0:
                bpy.data.materials.remove(m)


def check_caps(entity_id, cls, tris, dims, cap):
    """Author-side refusal: raise BEFORE any file is written."""
    problems = []
    if tris > cap["tris"]:
        problems.append("tris %d > cap %d" % (tris, cap["tris"]))
    if max(dims) > cap["dim_m"] + 1e-6:
        problems.append("max dim %.3f m > cap %.1f m" % (max(dims), cap["dim_m"]))
    if problems:
        raise RuntimeError("CAP VIOLATION %s (%s): %s — artifact refused"
                           % (entity_id, cls, "; ".join(problems)))


def export_glb(obj, path):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True,
        export_yup=True, export_animations=False, export_cameras=False,
        export_lights=False, export_apply=True, export_extras=False,
    )


# ---------------------------------------------------------------- renders
def _fit_camera(scene, center, radius, direction, cam):
    d = radius / math.tan(math.atan2(18.0, 50.0))  # horizontal half-fov, 50 mm
    d_v = radius / math.tan(math.atan2(18.0 * 600.0 / 800.0, 50.0))
    dist = max(d, d_v) * 1.12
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


def render_pair(scene, entity_id, dims, out_a, out_b, workdir):
    """Two 800x600 renders: _a = 3/4 view, _b = front. Cycles CPU."""
    import numpy as np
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

    # lighting: warm-ish sun from front-left + soft ambient world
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
    scene.render.resolution_x = 800
    scene.render.resolution_y = 600
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False

    views = {
        out_a: (0.62, -0.62, 0.48),   # 3/4 from front-right, slightly above
        out_b: (0.0, -1.0, 0.16),     # front, slight elevation
    }
    written = []
    for path, direction in views.items():
        cam_d = bpy.data.cameras.new("cam")
        cam_d.lens = 50
        cam = bpy.data.objects.new("cam", cam_d)
        scene.collection.objects.link(cam)
        tgt = _fit_camera(scene, center, radius, direction, cam)
        base = os.path.join(workdir, os.path.basename(path))
        scene.render.filepath = base + "_"
        bpy.ops.render.render(write_still=True)
        # Blender appends a frame suffix; normalise to the canonical name
        import glob as _glob
        hits = _glob.glob(base + "_*.png")
        if not hits:
            raise RuntimeError("render produced no file for %s" % path)
        os.replace(hits[0], path)
        written.append(path)
        bpy.data.objects.remove(cam, do_unlink=True)
        bpy.data.objects.remove(tgt, do_unlink=True)
        bpy.data.cameras.remove(cam_d)
    bpy.data.objects.remove(sun, do_unlink=True)
    return written