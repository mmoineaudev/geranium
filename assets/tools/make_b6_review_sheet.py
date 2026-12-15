#!/usr/bin/env python3
"""make_b6_review_sheet.py — B6 owner taste-review sheet (D69).

3x3 grid of the nine factory-dressing assets (_a 3/4-view renders, 800x600),
grouped: row 1 = structures (class factory, PROPOSED cap 4000 tris / 8.0 m),
rows 2-3 = dressing (class factory_prop, PROPOSED cap 2500 tris / 3.0 m).
Labels carry measured facts only (id, class, tris vs cap, max-dim vs cap,
sha prefix, dims, night-render check) — no taste. The PROPOSED size classes
are flagged in the header for the owner gate (D69 / B6_evidence.md).

python3 assets/tools/make_b6_review_sheet.py   (needs PIL; no bpy)
Writes assets/reviews/B6_review_sheet.png.
"""
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.dirname(HERE)
REPO = os.path.dirname(ASSETS)
RENDERS = os.path.join(ASSETS, "renders")
OUT = os.path.join(ASSETS, "reviews", "B6_review_sheet.png")
os.makedirs(os.path.dirname(OUT), exist_ok=True)

man = json.load(open(os.path.join(ASSETS, "MANIFEST.json")))
rows = {r["id"]: r for r in man["entities"]}

CAPS = {"factory": (4000, 8.0), "factory_prop": (2500, 3.0)}
GROUPS = [
    ("STRUCTURES — class factory · PROPOSED cap 4000 tris / 8.0 m (gate_arch landmark precedent — owner gate, D69)",
     ["factory_forgegate", "factory_chimney", "factory_vat"]),
    ("DRESSING — class factory_prop · PROPOSED cap 2500 tris / 3.0 m (B6 card envelope — owner gate, D69)",
     ["factory_pipes", "factory_conveyor", "factory_scaffold"]),
    (None,
     ["factory_vent", "factory_slagpile", "factory_tank"]),
]

CW, CH, LABEL = 800, 600, 56
TITLE = 30
HEADER = 118
W = 3 * CW
n_groups = len([g for g, _ in GROUPS if g])
H = HEADER + n_groups * TITLE + 3 * (CH + LABEL) + 8
sheet = Image.new("RGB", (W, H), (20, 21, 25))
d = ImageDraw.Draw(sheet)
d.text((16, 12), "GERANIUM B6 — evil monster factory dressing for the D45 spawn zone (SPEC v2.0 D69) — _a 3/4 views, 800x600, Cycles CPU 32spp",
       fill=(235, 238, 242))
d.text((16, 42), "owner verbatim: “The spawn area should be more detailed, it should look like an evil monster factory” · flat-shaded, material colours only, zero textures (§2.2)",
       fill=(160, 168, 178))
d.text((16, 64), "dark palette + lava-glow accents, emissive via material colour only — zero Light objects (G14 census untouched) · night renders in assets/renders/*_night.png",
       fill=(160, 168, 178))
d.text((16, 86), "size classes PROPOSED for this owner gate (flagged in assets/reviews/B6_evidence.md) · sized to the D45 footprint + ~20 % margin (zone r 19.6 m, envelope r 23.5 m) · owner_review=false until the ruling (D19)",
       fill=(255, 205, 130))

y = HEADER
for title, ids in GROUPS:
    if title:
        d.text((16, y + 6), title, fill=(255, 210, 120))
        y += TITLE
    for col, eid in enumerate(ids):
        r = rows[eid]
        img = Image.open(os.path.join(RENDERS, eid + "_a.png")).convert("RGB")
        assert img.size == (CW, CH), (eid, img.size)
        x0 = col * CW
        sheet.paste(img, (x0, y))
        d.rectangle([x0, y, x0 + CW - 1, y + CH - 1], outline=(70, 76, 86))
        cap = CAPS[r["class"]]
        maxdim = max(r["dims_m"])
        ok = "OK" if r["tris"] <= cap[0] and maxdim <= cap[1] else "OVER"
        d.text((x0 + 10, y + CH + 6),
               "%s  [%s]  tris %d/%d  maxdim %.2f/%.1f m  sha %s  %s"
               % (eid, r["class"], r["tris"], cap[0], maxdim, cap[1],
                  r["sha256"][:8], ok),
               fill=(220, 224, 230))
        d.text((x0 + 10, y + CH + 28),
               "dims %s (glTF Y-up [x,y=height,z])  night: %s"
               % ([round(v, 2) for v in r["dims_m"]], r.get("night_render", "-")),
               fill=(150, 158, 168))
    y += CH + LABEL

sheet.save(OUT)
print("wrote %s (%dx%d, %.1f MB)" % (OUT, W, H, os.path.getsize(OUT) / 1e6))