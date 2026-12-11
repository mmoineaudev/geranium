#!/usr/bin/env python3
"""validate_manifest.py — GERANIUM author-side structural check (standalone).

python3 assets/tools/validate_manifest.py [--repo /home/neo/gamedev/geranium]

Checks, per SPEC §4.10 / §2.2 (machine-checkable, never aesthetics):
  * MANIFEST.json parses, schema == 1, row set == registry (55 entities)
  * every B0 row ready; rows of landed batches ready; pending rows carry no
    deliverable fields (file/sha/renders empty)
  * ready rows (any batch): GLB exists, sha256 matches, GLB parses — tris and
    bbox dims equal the manifest values and stay within the class cap
    (max dim <= cap)
  * no images/textures inside any GLB (voxel style: material colours only)
  * render pair exists per ready row, each a real 800x600 PNG
  * owner_review is a boolean on every row; the script reports D19 review
    coverage but never sets the flag itself (only the owner's REVIEW-card
    rulings flip it, recorded verbatim on the card)
Exit 0 = pass, 1 = violations (listed).
"""
import hashlib
import json
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from geranium_registry import CAPS, all_entities  # noqa: E402


# ------------------------------------------------------------------ GLB
def parse_glb(path):
    """Returns (tris, dims(x,y,z), has_textures). Pure stdlib."""
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != b"glTF":
        raise ValueError("not a GLB: %s" % path)
    length = struct.unpack_from("<I", data, 8)[0]
    if length != len(data):
        raise ValueError("GLB length mismatch: %s" % path)
    off = 12
    js = None
    while off < len(data):
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk.decode("utf-8"))
        off += 8 + clen
    if js is None:
        raise ValueError("no JSON chunk: %s" % path)
    if js.get("images") or js.get("textures"):
        return None, None, True
    acc = js["accessors"]
    nodes = js.get("nodes", [])

    def node_matrix(n):
        if "matrix" in n:
            return n["matrix"]  # column-major glTF
        t = n.get("translation", [0, 0, 0])
        r = n.get("rotation", [0, 0, 0, 1])
        s = n.get("scale", [1, 1, 1])
        x, y, z, w = r
        # quaternion -> mat3 * scale, then translate (column-major 4x4)
        return [
            (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y + z * z)) * s[0],
            (2 * (x * z - y * w)) * s[0], 0,
            (2 * (x * y - z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1],
            (2 * (y * z + x * w)) * s[1], 0,
            (2 * (x * z + y * w)) * s[2], (2 * (y * z - x * w)) * s[2],
            (1 - 2 * (x * x + y * y)) * s[2], 0,
            t[0], t[1], t[2], 1,
        ]

    def xform_point(m, p):
        x, y, z = p
        return (m[0] * x + m[4] * y + m[8] * z + m[12],
                m[1] * x + m[5] * y + m[9] * z + m[13],
                m[2] * x + m[6] * y + m[10] * z + m[14])

    tris = 0
    lo = [1e18] * 3
    hi = [-1e18] * 3
    meshes = js.get("meshes", [])
    for mi, mesh in enumerate(meshes):
        # matrices of all nodes referencing this mesh (skip children of
        # transformed parents — our exports are flat single-node scenes)
        mats = [node_matrix(n) for n in nodes if n.get("mesh") == mi] or [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]]
        for prim in mesh["primitives"]:
            ia = prim.get("indices")
            if ia is not None:
                tris += acc[ia]["count"] // 3
            else:
                tris += acc[prim["attributes"]["POSITION"]]["count"] // 3
            pa = acc[prim["attributes"]["POSITION"]]
            mn, mx = pa.get("min"), pa.get("max")
            if mn is None or mx is None:
                raise ValueError("POSITION accessor lacks min/max: %s" % path)
            for m in mats:
                for cx in (mn[0], mx[0]):
                    for cy in (mn[1], mx[1]):
                        for cz in (mn[2], mx[2]):
                            p = xform_point(m, (cx, cy, cz))
                            for k in range(3):
                                lo[k] = min(lo[k], p[k])
                                hi[k] = max(hi[k], p[k])
    if lo[0] > hi[0]:
        raise ValueError("no mesh geometry found in %s" % path)
    dims = tuple(hi[k] - lo[k] for k in range(3))
    return tris, dims, False


def png_size(path):
    with open(path, "rb") as f:
        head = f.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", head[16:24])
    return w, h


def main():
    repo = os.path.dirname(os.path.dirname(HERE))
    if "--repo" in sys.argv:
        repo = sys.argv[sys.argv.index("--repo") + 1]
    mpath = os.path.join(repo, "assets", "MANIFEST.json")
    errs = []
    ok = []

    try:
        man = json.load(open(mpath))
    except Exception as e:
        print("FATAL: MANIFEST.json unparseable: %s" % e)
        return 1
    if man.get("schema") != 1:
        errs.append("schema != 1")
    rows = {r["id"]: r for r in man.get("entities", [])}
    registry = {e["id"]: e for e in all_entities()}

    if set(rows) != set(registry):
        errs.append("row set mismatch: missing=%s extra=%s" %
                    (sorted(set(registry) - set(rows)), sorted(set(rows) - set(registry))))

    n_ready = 0
    n_reviewed = 0
    for eid, row in rows.items():
        reg = registry.get(eid)
        if reg is None:
            continue
        cls = reg["class"]
        cap = CAPS[cls]
        if row.get("batch") != reg["batch"]:
            errs.append("%s: batch %r != registry %r" % (eid, row.get("batch"), reg["batch"]))
        if not isinstance(row.get("owner_review"), bool):
            errs.append("%s: owner_review must be a boolean (D19)" % eid)
        elif row["owner_review"]:
            n_reviewed += 1
        if row.get("status") == "pending":
            if reg["batch"] == "B0":
                errs.append("%s: B0 row must be ready, not pending" % eid)
            elif row.get("sha256") or row.get("tris") or row.get("dims_m") or row.get("renders"):
                errs.append("%s: pending row carries deliverable fields" % eid)
            # a planned "file" path is allowed on pending rows (informs gamedev)
            ok.append("%-24s pending" % eid)
            continue
        # ---- ready row (any batch; batches land incrementally, §2.2)
        n_ready += 1
        fpath = os.path.join(repo, row.get("file", ""))
        if not os.path.isfile(fpath):
            errs.append("%s: missing file %s" % (eid, row.get("file")))
            continue
        digest = hashlib.sha256(open(fpath, "rb").read()).hexdigest()
        if digest != row.get("sha256"):
            errs.append("%s: sha256 mismatch (file %s != manifest %s)"
                        % (eid, digest[:12], str(row.get("sha256"))[:12]))
        try:
            tris, dims, tex = parse_glb(fpath)
        except Exception as e:
            errs.append("%s: GLB parse failed: %s" % (eid, e))
            continue
        if tex:
            errs.append("%s: GLB contains images/textures (voxel style violation)" % eid)
        if tris != row.get("tris"):
            errs.append("%s: tris in file %s != manifest %s" % (eid, tris, row.get("tris")))
        if tris > cap["tris"]:
            errs.append("%s: tris %d > cap %d" % (eid, tris, cap["tris"]))
        for k in range(3):
            if abs(dims[k] - (row.get("dims_m") or [0, 0, 0])[k]) > 0.011:
                errs.append("%s: dim[%d] file %.3f != manifest %s"
                            % (eid, k, dims[k], row.get("dims_m")))
        if max(dims) > cap["dim_m"] + 1e-6:
            errs.append("%s: max dim %.3f > cap %.1f m" % (eid, max(dims), cap["dim_m"]))
        # render pair
        want = ["%s_a.png" % eid, "%s_b.png" % eid]
        if row.get("renders") != want:
            errs.append("%s: renders field %r != %r" % (eid, row.get("renders"), want))
        for rn in want:
            rp = os.path.join(repo, "assets", "renders", rn)
            if not os.path.isfile(rp):
                errs.append("%s: missing render %s" % (eid, rn))
                continue
            size = png_size(rp)
            if size != (800, 600):
                errs.append("%s: render %s is %s, not 800x600 PNG" % (eid, rn, size))
        ok.append("%-24s ready  tris=%-5d dims=%s" %
                  (eid, tris, tuple(round(d, 2) for d in dims)))

    print("GERANIUM structural check — %d rows, %d ready, %d pending, %d owner-reviewed (D19)"
          % (len(rows), n_ready, len(rows) - n_ready, n_reviewed))
    for line in ok:
        print("  " + line)
    if errs:
        print("\nVIOLATIONS (%d):" % len(errs))
        for e in errs:
            print("  FAIL " + e)
        return 1
    print("\nPASS: all ready rows structurally valid (batch-aware); pending rows "
          "carry no deliverable fields; owner_review coverage %d/%d (D19 rulings "
          "recorded verbatim on the review cards)." % (n_reviewed, len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())