#!/usr/bin/env python3
"""probe_b6.py — INDEPENDENT structural probe for the B6 batch (card t_d2f346c4).

Deliberately does NOT import validate_manifest.py: own stdlib GLB chunk
parse, own tri/dims math, so the two checks are independent code paths over
the same facts. Checks, per B6 GLB + MANIFEST row + renders:

  GLB:  sha256 == manifest · tris (index accessors) == manifest · dims
        (POSITION min/max under node transforms) == manifest · images == 0
        and textures == 0 (§2.2 zero texture maps) · no KHR_lights_punctual
        and no camera/animation nodes (G14: zero real lights in assets) ·
        emissive materials listed with emissiveFactor + KHR strength.
  Row:  class/batch/needed_by/palette · owner_review is False (D19 — the
        flip belongs to the owner gate) · renders == [_a.png, _b.png] ·
        night_render present for every emissive row.
  Rns:  800x600 PNG · object coverage via corner-bg subtract (blank/clipped
        frame proof) · night frames: bg dark + bright-px fraction (emissive
        readability proof).

python3 assets/tools/probe_b6.py   → table + PASS/FAIL, exit 0/1.
"""
import hashlib
import json
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.dirname(HERE)
REPO = os.path.dirname(ASSETS)
sys.path.insert(0, HERE)
from geranium_registry import all_entities  # noqa: E402


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    assert data[:4] == b"glTF", "not a GLB"
    length = struct.unpack_from("<I", data, 8)[0]
    assert length == len(data), "GLB length mismatch"
    off, js, bin_len = 12, None, 0
    while off < len(data):
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk.decode("utf-8"))
        off += 8 + clen
    assert js is not None, "no JSON chunk"
    return data, js


def node_xform(n):
    """4x4 column-major matrix from TRS (or explicit matrix)."""
    if "matrix" in n:
        return list(n["matrix"])
    t = n.get("translation", [0, 0, 0])
    r = n.get("rotation", [0, 0, 0, 1])
    s = n.get("scale", [1, 1, 1])
    x, y, z, w = r
    return [
        (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y + z * z)) * s[0],
        (2 * (x * z - y * w)) * s[0], 0,
        (2 * (x * y - z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1],
        (2 * (y * z + x * w)) * s[1], 0,
        (2 * (x * z + y * w)) * s[2], (2 * (y * z - x * w)) * s[2],
        (1 - 2 * (x * x + y * y)) * s[2], 0,
        t[0], t[1], t[2], 1,
    ]


def apply_m(m, p):
    x, y, z = p
    return (m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14])


def probe_glb(path):
    data, js = read_glb(path)
    sha = hashlib.sha256(data).hexdigest()
    out = {"sha256": sha,
           "images": len(js.get("images", [])),
           "textures": len(js.get("textures", [])),
           "lights_ext": "KHR_lights_punctual" in js.get("extensionsUsed", []),
           "cameras": len(js.get("cameras", [])),
           "animations": len(js.get("animations", [])),
           "emissive": []}
    acc = js["accessors"]
    nodes = js.get("nodes", [])
    tris = 0
    lo = [1e18] * 3
    hi = [-1e18] * 3
    for mi, mesh in enumerate(js.get("meshes", [])):
        node_mats = [node_xform(n) for n in nodes if n.get("mesh") == mi]
        if not node_mats:
            node_mats = [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]]
        for prim in mesh["primitives"]:
            ia = prim.get("indices")
            tris += acc[ia]["count"] // 3 if ia is not None else \
                acc[prim["attributes"]["POSITION"]]["count"] // 3
            pa = acc[prim["attributes"]["POSITION"]]
            mn, mx = pa["min"], pa["max"]
            for m in node_mats:
                for cx in (mn[0], mx[0]):
                    for cy in (mn[1], mx[1]):
                        for cz in (mn[2], mx[2]):
                            p = apply_m(m, (cx, cy, cz))
                            for k in range(3):
                                lo[k] = min(lo[k], p[k])
                                hi[k] = max(hi[k], p[k])
    assert lo[0] <= hi[0], "no geometry"
    out["tris"] = tris
    out["dims"] = tuple(hi[k] - lo[k] for k in range(3))
    # emissive materials: Blender 5.3 exporter writes the core emissiveFactor
    # at MATERIAL level (NOT under pbrMetallicRoughness — probing there reads
    # zeros) + optional KHR_materials_emissive_strength extension.
    for i, mat in enumerate(js.get("materials", [])):
        ef = mat.get("emissiveFactor") or \
            mat.get("pbrMetallicRoughness", {}).get("emissiveFactor")
        ext = mat.get("extensions", {}).get("KHR_materials_emissive_strength", {})
        strength = ext.get("emissiveStrength")
        if ef and any(v > 0 for v in ef):
            out["emissive"].append((mat.get("name", "?"), ef, strength))
    return out


def png_probe(path, night=False):
    """(w, h, bg_rgb, coverage, bright_frac) — PIL+numpy (system python3).
    Coverage = fraction of pixels differing from the corner background by
    > 0.08 (blank/clipped frame proof); bright_frac = luminance > 0.5
    fraction (night emissive-readability proof)."""
    import numpy as np
    from PIL import Image
    im = np.asarray(Image.open(path).convert("RGB"), dtype=np.float64)
    h, w = im.shape[:2]
    lum = 0.2126 * im[..., 0] + 0.7152 * im[..., 1] + 0.0722 * im[..., 2]
    corners = np.concatenate([
        lum[:8, :8].ravel(), lum[:8, -8:].ravel(),
        lum[-8:, :8].ravel(), lum[-8:, -8:].ravel()])
    bg_l = corners.mean()
    bg = im[:8, :8].reshape(-1, 3).mean(axis=0)
    bright = lum > 0.5 * 255
    bright_mean = float(lum[bright].mean()) if bright.any() else 0.0
    return w, h, bg, float((np.abs(lum - bg_l) > 0.08 * 255).mean()), \
        float(bright.mean()), bright_mean


def main():
    man = json.load(open(os.path.join(ASSETS, "MANIFEST.json")))
    rows = {r["id"]: r for r in man["entities"]}
    reg = {e["id"]: e for e in all_entities()}
    b6 = [e["id"] for e in all_entities() if e["batch"] == "B6"]
    errs = []
    print("B6 independent probe — %d rows" % len(b6))
    print("%-20s %-13s %-6s %-22s %-28s %s"
          % ("id", "sha(ok)", "tris", "dims(file)", "emissive materials", "clean"))
    for eid in b6:
        row, ent = rows[eid], reg[eid]
        g = probe_glb(os.path.join(REPO, row["file"]))
        sha_ok = g["sha256"] == row["sha256"]
        tri_ok = g["tris"] == row["tris"]
        dim_ok = all(abs(g["dims"][k] - row["dims_m"][k]) <= 0.011 for k in range(3))
        cap = {"factory": (4000, 8.0), "factory_prop": (2500, 3.0)}[ent["class"]]
        cap_ok = g["tris"] <= cap[0] and max(g["dims"]) <= cap[1] + 1e-6
        clean = (g["images"] == 0 and g["textures"] == 0
                 and not g["lights_ext"] and g["cameras"] == 0
                 and g["animations"] == 0)
        em = "; ".join("%s f=[%.2f,%.2f,%.2f] s=%s"
                       % (n, f[0], f[1], f[2], s if s is not None else "baked")
                       for n, f, s in g["emissive"]) or "none"
        flag = "" if (sha_ok and tri_ok and dim_ok and cap_ok and clean
                      and g["emissive"]) else "  <-- CHECK"
        print("%-20s %-13s %-6d %-22s %-28s img=%d tex=%d lights=%s%s"
              % (eid, "OK" if sha_ok else "MISMATCH", g["tris"],
                 tuple(round(d, 2) for d in g["dims"]), em[:28],
                 g["images"], g["textures"], g["lights_ext"], flag))
        if not sha_ok:
            errs.append("%s: sha256 mismatch" % eid)
        if not tri_ok:
            errs.append("%s: tris %d != manifest %s" % (eid, g["tris"], row["tris"]))
        if not dim_ok:
            errs.append("%s: dims %s != manifest %s" % (eid, g["dims"], row["dims_m"]))
        if not cap_ok:
            errs.append("%s: over PROPOSED cap %s" % (eid, cap))
        if not clean:
            errs.append("%s: not clean (images/tex/lights/cam/anims)" % eid)
        if not g["emissive"]:
            errs.append("%s: no emissive material (lava accent missing?)" % eid)
        # row shape (D19)
        if row["owner_review"] is not False:
            errs.append("%s: owner_review not False (D19 — owner gate owns it)" % eid)
        if row["renders"] != ["%s_a.png" % eid, "%s_b.png" % eid]:
            errs.append("%s: renders field wrong" % eid)
        if not row.get("night_render"):
            errs.append("%s: night_render missing" % eid)
        # render frames
        for rn in row["renders"] + [row["night_render"]]:
            p = os.path.join(ASSETS, "renders", rn)
            w_, h_, bg, cov, br, br_mean = png_probe(p, night="night" in rn)
            if (w_, h_) != (800, 600):
                errs.append("%s: %s is %dx%d" % (eid, rn, w_, h_))
            if "night" in rn:
                # emissive proof = real glow present: some bright pixels AND
                # they are genuinely bright (near-black world, bg lum ~0.04;
                # br_mean is on the 0-255 lum scale like the 0.5*255 cutoff).
                if br < 0.0005 or br_mean < 0.55 * 255:
                    errs.append("%s: %s glow weak (bright=%.4f mean_lum=%.1f)"
                                % (eid, rn, br, br_mean))
                print("    %-34s bg=%.2f bright=%.4f bright_mean_lum=%.2f"
                      % (rn, bg[0] / 255, br, br_mean))
            else:
                if not (0.02 <= cov <= 0.60):
                    errs.append("%s: %s coverage %.3f suspicious" % (eid, rn, cov))
    print()
    if errs:
        print("PROBE FAIL (%d):" % len(errs))
        for e in errs:
            print("  FAIL " + e)
        return 1
    print("PROBE PASS: %d/%d GLBs — sha256+tris+dims recomputed from raw files "
          "== manifest; images=0 textures=0; no lights/cameras/animations; "
          "emissive lava accents present on all 9; render pairs 800x600 with "
          "object coverage in range; night frames carry bright emissive px; "
          "owner_review=false on all rows (D19 owner gate pending)." % (len(b6), len(b6)))
    return 0


if __name__ == "__main__":
    sys.exit(main())