#!/usr/bin/env python3
"""make_b4_review_sheet.py — B4 owner taste-review sheet (one row per tower
family, L1/L2/L3 columns, _a 3/4-view renders). Labels carry measured facts
only (id, tris vs cap, max-dim vs cap, sha prefix) — no taste.

python3 assets/tools/make_b4_review_sheet.py   (needs PIL; no bpy)
Writes assets/reviews/B4_review_sheet.png.
"""
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.dirname(HERE)
REPO = os.path.dirname(ASSETS)
RENDERS = os.path.join(ASSETS, "renders")
OUT = os.path.join(ASSETS, "reviews", "B4_review_sheet.png")
os.makedirs(os.path.dirname(OUT), exist_ok=True)

FAMILIES = [
    ("railgun", "Rail Gun — charge-tell hitscan (ice rails)"),
    ("firecannon", "Fire Cannon — burn, muzzle+fuel tanks (muzzle_anchor node)"),
    ("doomcannon", "Doom Cannon — anti-boss heavy cannon"),
    ("dartthrower", "Dart Thrower — drum magazine, piercing darts"),
]

man = json.load(open(os.path.join(ASSETS, "MANIFEST.json")))
rows = {r["id"]: r for r in man["entities"]}
CAP = (2500, 3.0)

CW, CH, LABEL = 800, 600, 56          # cell + label band
TITLE = 24                            # per-family amber title band (loop advances y by this too)
HEADER = 90
W = 3 * CW
H = HEADER + len(FAMILIES) * (TITLE + CH + LABEL)
sheet = Image.new("RGB", (W, H), (24, 26, 30))
d = ImageDraw.Draw(sheet)
d.text((16, 14), "GERANIUM B4 — four new D54 towers (SPEC v2.0 §4.3) — _a 3/4 views, 800x600, Cycles CPU 32spp",
       fill=(235, 238, 242))
d.text((16, 44), "L1 -> L3 left to right · tower cap %d tris / %.1f m (§4.10/D41) · flat-shaded, material colours only, no textures" % CAP,
       fill=(160, 168, 178))
d.text((16, 66), "commit 8a8d6ef · validator PASS (79 rows) · owner_review pending (D19 taste gate)",
       fill=(160, 168, 178))

y = HEADER
for fam, title in FAMILIES:
    d.text((16, y + 8), title, fill=(255, 210, 120))
    y += TITLE
    for lvl in (1, 2, 3):
        eid = "tower_%s_l%d" % (fam, lvl)
        r = rows[eid]
        img = Image.open(os.path.join(RENDERS, eid + "_a.png")).convert("RGB")
        assert img.size == (CW, CH), (eid, img.size)
        sheet.paste(img, ((lvl - 1) * CW, y))
        d.rectangle([((lvl - 1) * CW, y), ((lvl - 1) * CW + CW - 1, y + CH - 1)],
                    outline=(70, 76, 86))
        maxdim = max(r["dims_m"])
        cap_ok = "OK" if r["tris"] <= CAP[0] and maxdim <= CAP[1] else "OVER"
        d.text(((lvl - 1) * CW + 10, y + CH + 6),
               "%s  tris %d/%d  maxdim %.2f/%.1f m  sha %s  %s"
               % (eid, r["tris"], CAP[0], maxdim, CAP[1], r["sha256"][:8], cap_ok),
               fill=(220, 224, 230))
        d.text(((lvl - 1) * CW + 10, y + CH + 28),
               "dims %s (glTF Y-up [x,y=height,z])" % [round(v, 2) for v in r["dims_m"]],
               fill=(150, 158, 168))
    y += CH + LABEL

sheet.save(OUT)
print("wrote %s (%dx%d, %.1f MB)" % (OUT, W, H, os.path.getsize(OUT) / 1e6))